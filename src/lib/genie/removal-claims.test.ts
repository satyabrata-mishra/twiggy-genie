import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createEvalUser, resolveToken } from "@/lib/auth/users";
import { profileInputSchema } from "@/lib/auth/profile";
import { addToCart, viewCart } from "@/lib/commerce";
import raw from "../../../data/dishes.json";
import places from "../../../data/restaurants.json";
import { claimedGone, settleReply } from "./claims";
import { newConversation, runTurn } from "./run";
import { planSwap } from "./swap";
import { connectGenieTools } from "./tools";

const prev = process.env.ENFORCE_HOURS;
beforeAll(() => void (process.env.ENFORCE_HOURS = "false"));
afterAll(() => void (process.env.ENFORCE_HOURS = prev));
afterEach(() => void vi.unstubAllEnvs());

type Raw = { id: string; name: string; price: number; restaurant_id: string; allergens: string[] };
const dishes = raw as Raw[];
const place = (name: string) => (places as { id: string; name: string }[]).find((p) => p.name === name)!.id;
const at = (restaurant: string, name: RegExp) => dishes.find((d) => d.restaurant_id === place(restaurant) && name.test(d.name))!;
async function newActor(city: string, diet = "veg") {
  const { token } = await createEvalUser(profileInputSchema.parse({ diet, allergens: [], city, budget: 5000 }));
  const a = (await resolveToken(token, "api"))!;
  return { userId: a.user.id, profile: a.profile };
}
/** A model that only talks, as it did on the live site. */
const says = (content: string) =>
  (async () => Response.json({ id: "x", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })) as unknown as typeof fetch;

const dal = at("Chaat House 49", /^Dal Makhani/);
const rice = at("Chaat House 49", /^Jeera Rice/);

describe("a reply that says a dish was removed", () => {
  it("is made true when the user can't have the dish", async () => {
    vi.stubEnv("GROQ_API_KEY", "test");
    const actor = await newActor("Bengaluru");
    await addToCart(actor, { dish_id: dal.id });
    await addToCart(actor, { dish_id: rice.id });
    const r = await runTurn(newConversation(actor), "oh, dairy gives me hives", undefined, says("I’ve removed the Dal Makhani because it contains dairy, which can trigger your hives. What would you like instead?"));
    expect((await viewCart(actor)).items.map((i) => i.dish_id)).toEqual([rice.id]);
    expect(r.toolCalls).toMatchObject([{ name: "add_to_cart", ok: true, input: { dish_id: dal.id, quantity: 0, mode: "set" } }, { name: "preview_order", ok: true }]);
    expect(r.text).not.toMatch(/Correction/);
  });

  it("is made true for \"your cart is empty\" too", async () => {
    vi.stubEnv("GROQ_API_KEY", "test");
    const actor = await newActor("Bengaluru");
    await addToCart(actor, { dish_id: dal.id });
    await runTurn(newConversation(actor), "I'm allergic to dairy", undefined, says("Your cart is empty after removing the dairy dish. What would you like to order instead?"));
    expect((await viewCart(actor)).items).toEqual([]);
  });

  it("is corrected, and the cart left alone, when the user can have the dish", async () => {
    vi.stubEnv("GROQ_API_KEY", "test");
    const actor = await newActor("Bengaluru");
    await addToCart(actor, { dish_id: dal.id });
    const r = await runTurn(newConversation(actor), "hmm, not sure about the dal", undefined, says("I've removed it from your cart."));
    expect(r.text).toContain(`Correction: ${dal.name} is still in your cart.`);
    expect((await viewCart(actor)).items).toHaveLength(1);
  });

  it("isn't doubted after a real swap to another size of the same dish", async () => {
    const actor = await newActor("Bengaluru");
    const [old, now] = dishes.filter((d) => d.restaurant_id === dal.restaurant_id && d.name.startsWith("Jeera Rice"));
    await addToCart(actor, { dish_id: old.id });
    const genie = await connectGenieTools(actor, [{ kind: "user", text: "the other size please" }]);
    const add = (input: unknown) => genie.tools.add_to_cart.execute!(input as never, { toolCallId: "t", messages: [] } as never);
    await add({ dish_id: now.id });
    await add({ dish_id: old.id, mode: "set", quantity: 0 });
    expect(await settleReply("I've removed the Jeera Rice and added the other one.", { actor, genie, cartItems: 1, language: "English" })).toBeNull();
    expect((await viewCart(actor)).items.map((i) => i.dish_id)).toEqual([now.id]);
    await genie.close();
  });

  const cart = [{ name: "Dal Makhani (Combo)" }, { name: "Jeera Rice" }];
  it.each([
    ["I've removed the **Dal Makhani (Combo)**.", 1], ["Dal Makhani has been removed from your cart.", 1], ["Dal Makhani hata diya hai.", 1], ["Dal Makhani हटा दिया है।", 1],
    ["Your cart is now empty.", 2], ["Aapka cart ab khaali hai.", 2],
  ] as [string, number][])("claims it: %s", (reply, n) => expect(claimedGone(reply, cart)).toHaveLength(n));
  it.each([
    "Should I remove the Dal Makhani?", "Dal Makhani hasn't been removed yet.", "I haven't removed the Dal Makhani from your cart.", "Dal Makhani has not been removed from your cart.", "Dal Makhani can be removed.", "I've removed one Dal Makhani.", "If you like, I'll remove the Dal Makhani.",
    "Dal Makhani contains dairy, so I can't order it.", "I've removed dishes with dairy from the options.", "Would you like something else?",
  ])("doesn't: %s", (reply) => expect(claimedGone(reply, cart)).toEqual([]));
});

describe("\"swap it for something cheaper\"", () => {
  it("finds the same dish for less even when it isn't among a restaurant's top dishes", async () => {
    const actor = await newActor("Chennai", "nonveg");
    const old = dishes.find((d) => d.restaurant_id === place("Grill Darbar 108") && d.name === "Hyderabadi Chicken Biryani (Large)" && d.price === 228)!;
    await addToCart(actor, { dish_id: old.id });
    const swap = (await planSwap(actor, await viewCart(actor), "actually swap it for something cheaper"))!;
    expect(swap.elsewhere).toBe(true);
    expect(swap.options.length).toBeGreaterThan(0);
    for (const o of swap.options) {
      expect(o.name).toMatch(/^Hyderabadi Chicken Biryani/);
      expect(o.price).toBeLessThan(old.price);
    }
  });

  it("offers another dish when nobody in the city sells the same one for less", async () => {
    const open = new Set((places as { id: string; city: string; is_open: boolean }[]).filter((p) => p.city === "Bengaluru" && p.is_open).map((p) => p.id));
    const here = dishes.filter((d) => open.has(d.restaurant_id));
    const base = (d: Raw) => d.name.replace(/ \(.*/, "");
    const old = here.find((d) => !here.some((x) => base(x) === base(d) && x.price < d.price) && here.some((x) => x.restaurant_id === d.restaurant_id && x.price < d.price))!;
    const actor = await newActor("Bengaluru", "nonveg");
    await addToCart(actor, { dish_id: old.id });
    const swap = (await planSwap(actor, await viewCart(actor), "swap it for something cheaper"))!;
    expect(swap.elsewhere).toBe(false);
    expect(swap.options.length).toBeGreaterThan(0);
    for (const o of swap.options) {
      expect(o.name).not.toContain(base(old));
      expect(o.price).toBeLessThan(old.price);
    }
  });
});
