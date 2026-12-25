import { afterAll, beforeAll, expect, it } from "vitest";
import { buttonTurn, pendingPreview, summaryIn } from "@/components/confirmation";
import { profileInputSchema } from "@/lib/auth/profile";
import { createEvalUser, getProfile } from "@/lib/auth/users";
import { addToCart, avoiding, placeOrder, previewOrder, viewCart, withStatedRules, type Actor } from "@/lib/commerce";
import { getDb } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { decidePlaceOrder, gateEventsFromUIMessages } from "@/lib/genie/gate";
import raw from "../../../data/dishes.json";
import { eq } from "drizzle-orm";
import { reorder } from "./reorder";

const prev = process.env.ENFORCE_HOURS;
beforeAll(() => void (process.env.ENFORCE_HOURS = "false"));
afterAll(() => void (process.env.ENFORCE_HOURS = prev));

const all = raw as { id: string; restaurant_id: string; veg_type: string; allergens: string[]; price: number }[];
const hasDairy = (d: (typeof all)[number]) => d.allergens.includes("dairy");
// A restaurant with both kinds of dish.
const dairy = all.find((d) => hasDairy(d) && all.some((o) => o.restaurant_id === d.restaurant_id && !hasDairy(o)))!;
const from = all.filter((d) => d.restaurant_id === dairy.restaurant_id);
const plain = from.find((d) => !hasDairy(d))!;

async function newActor(): Promise<Actor> {
  const db = await getDb();
  const [r] = await db.select().from(restaurants).where(eq(restaurants.id, from[0].restaurant_id));
  const { userId } = await createEvalUser(profileInputSchema.parse({ diet: "nonveg", allergens: [], city: r.city, budget: 5000 }));
  return { userId, profile: (await getProfile(userId))! };
}
async function ordered() {
  const actor = await newActor();
  await addToCart(actor, { dish_id: dairy.id, quantity: 2 });
  await addToCart(actor, { dish_id: plain.id, quantity: 1 });
  const p = await previewOrder(actor);
  const yes = { confirmation_id: p.confirmation_id, acknowledge_high_value: true, acknowledge_over_budget: true };
  const order = await placeOrder(actor, yes).catch(() => placeOrder(actor, yes)); // above ₹2,000 it takes two
  return { actor, order };
}
const inCart = async (a: Actor) => (await viewCart(a)).items.map((i) => [i.dish_id, i.quantity]);

it("puts the same dishes and quantities back, replacing the cart, without ordering", async () => {
  const { actor, order } = await ordered();
  await addToCart(actor, { dish_id: plain.id, quantity: 5 });
  const cart = await reorder(actor, order.order_id);
  expect(cart.items.map((i) => [i.dish_id, i.quantity]).sort()).toEqual([[dairy.id, 2], [plain.id, 1]].sort());
  expect(cart.total).toBe(2 * dairy.price + plain.price);
  // The button's turn in the chat shows the order card, and nothing can be placed without a yes.
  const chat = buttonTurn(`Order again from ${order.restaurant.name}: 2 × x`, "add_to_cart", cart, await previewOrder(actor));
  expect(pendingPreview(chat)).not.toBeNull();
  expect(summaryIn(chat[1])).not.toBeNull();
  expect(decidePlaceOrder(gateEventsFromUIMessages(chat)).allowed).toBe(false);
});

it("refuses the whole order when one dish no longer fits, and leaves the cart alone", async () => {
  const { actor, order } = await ordered();
  await addToCart(actor, { dish_id: plain.id, quantity: 3 });
  const before = await inCart(actor);
  const allergic = { ...actor, profile: { ...actor.profile, allergens: ["dairy"] } };
  for (const a of [allergic, avoiding(actor, ["milk"]), withStatedRules(actor, ["I'm allergic to dairy"])])
    await expect(reorder(a, order.order_id)).rejects.toMatchObject({ code: "ALLERGEN_CONFLICT", details: { violations: [expect.objectContaining({ allergens: ["dairy"] })] } });
  expect(await inCart(actor)).toEqual(before);
});

it("refuses a closed restaurant, another city and someone else's order", async () => {
  const { actor, order } = await ordered();
  const db = await getDb();
  await expect(reorder(await newActor(), order.order_id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(reorder({ ...actor, profile: { ...actor.profile, city: "Nowhere" } }, order.order_id)).rejects.toMatchObject({ code: "OUT_OF_AREA" });
  const g = globalThis as { __twiggyCatalogueAt?: number };
  await db.update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, from[0].restaurant_id));
  g.__twiggyCatalogueAt = 0;
  try {
    await expect(reorder(actor, order.order_id)).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
    expect(await inCart(actor)).toEqual([]);
  } finally {
    await db.update(restaurants).set({ isOpen: true }).where(eq(restaurants.id, from[0].restaurant_id));
    g.__twiggyCatalogueAt = 0;
  }
});
