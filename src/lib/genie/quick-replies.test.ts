import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createEvalUser, resolveToken } from "@/lib/auth/users";
import { profileInputSchema } from "@/lib/auth/profile";
import { addToCart, searchRestaurants, viewCart } from "@/lib/commerce";
import { placeOrder, previewOrder } from "@/lib/commerce/orders";
import { statedRules, withinHours } from "@/lib/kernel";
import { createFallbackFetch, prepareGenieStep } from "./agent";
import { cancelNeedsYes } from "./gate";
import { quantityOnly } from "./language";
import { runTurn, newConversation } from "./run";
import { planSwap } from "./swap";
import { connectGenieTools } from "./tools";

const prev = process.env.ENFORCE_HOURS;
beforeAll(() => void (process.env.ENFORCE_HOURS = "false"));
afterAll(() => void (process.env.ENFORCE_HOURS = prev));
afterEach(() => void vi.restoreAllMocks());

const NOON = new Date("2026-12-24T06:30:00Z"); // 12:00 IST
async function newActor(budget = 5000) {
  const { token } = await createEvalUser(profileInputSchema.parse({ diet: "nonveg", allergens: [], city: "Chennai", budget }));
  const a = (await resolveToken(token, "api"))!;
  return { userId: a.user.id, profile: a.profile };
}

describe("make it two", () => {
  it.each([["make it two", 2], ["Make that 3 please", 3], ["change it to one", 1], ["do kar do", 2], ["ok, make it 4.", 4]])("%s", (t, n) => expect(quantityOnly(t)).toBe(n));
  it.each(["two", "make it spicy", "make it two and add a dosa", "make it 0", "make it 99", "make it two?", "I want two biryanis"])("leaves to the model: %s", (t) => expect(quantityOnly(t)).toBeNull());

  it("changes the cart and answers without a single model request", async () => {
    const actor = await newActor();
    const dish = (await searchRestaurants(actor, { query: "biryani" })).restaurants[0].top_dishes[0];
    await addToCart(actor, { dish_id: dish.dish_id });
    const net = vi.fn(async () => new Response("", { status: 500 }));
    vi.stubEnv("GROQ_API_KEY", "test");
    const r = await runTurn(newConversation(actor), "make it two", undefined, net as unknown as typeof fetch);
    vi.unstubAllEnvs();
    expect(net).not.toHaveBeenCalled();
    expect(r.text).toContain(`2 × **${dish.name}**`);
    expect((await viewCart(actor)).items[0].quantity).toBe(2);
  });

  it("names the budget when the new total is over it", async () => {
    const actor = await newActor(300);
    const dish = (await searchRestaurants(actor, { query: "biryani" })).restaurants[0].top_dishes[0];
    await addToCart(actor, { dish_id: dish.dish_id });
    vi.stubEnv("GROQ_API_KEY", "test");
    const r = await runTurn(newConversation(actor), "make it four", undefined, (async () => new Response("", { status: 500 })) as unknown as typeof fetch);
    vi.unstubAllEnvs();
    expect(r.text).toMatch(/above your ₹300 budget/);
  });
});

it("says which restaurant a swap moved to, and offers only the same dish when there is a cheaper one", async () => {
  const actor = await newActor();
  const dish = (await searchRestaurants(actor, { query: "chicken biryani" })).restaurants.flatMap((r) => r.top_dishes).filter((d) => /Chicken Biryani/.test(d.name)).sort((a, b) => b.price - a.price)[0];
  await addToCart(actor, { dish_id: dish.dish_id });
  const swap = (await planSwap(actor, await viewCart(actor), "swap it for something cheaper"))!;
  expect(swap.options.length).toBeGreaterThan(0);
  for (const o of swap.options) expect(o.name).toMatch(/Chicken Biryani/);
  const pick = swap.options[0];
  const output = { restaurant: { name: pick.restaurant }, items: [{ dish_id: pick.dish_id, name: pick.name, quantity: 1, unit_price: pick.price }], preview: { confirmation_id: "cnf_1", total: pick.price, budget: 5000, high_value: false, over_budget: false } };
  const step = (elsewhere: boolean) => prepareGenieStep([{ kind: "user", text: "swap it for something cheaper" }], 1, false, { swap: { ...swap, elsewhere } })({ stepNumber: 1, steps: [{ toolResults: [{ toolName: "add_to_cart", input: { dish_id: pick.dish_id }, output }] }] }) as unknown as { model: { doGenerate: () => Promise<{ content: { text: string }[] }> } };
  expect((await step(true).model.doGenerate()).content[0].text).toContain(` from ${pick.restaurant}.`);
  expect((await step(false).model.doGenerate()).content[0].text).not.toContain(" from ");
});

it("gives the model the real order when it invents an id to cancel", async () => {
  const actor = await newActor();
  const dish = (await searchRestaurants(actor, { query: "biryani" })).restaurants[0].top_dishes[0];
  await addToCart(actor, { dish_id: dish.dish_id });
  const placed = await placeOrder(actor, { confirmation_id: (await previewOrder(actor)).confirmation_id });
  const genie = await connectGenieTools(actor, [{ kind: "user", text: "cancel my order" }, { kind: "user", text: "yes" }], [], null);
  const cancel = (order_id: string) => (genie.tools.cancel_order.execute as unknown as (i: unknown, o: unknown) => Promise<{ status?: string; error?: { message: string } }>)({ order_id }, { toolCallId: "t", messages: [] });
  expect((await cancel("ord_…")).error!.message).toContain(placed.order_id);
  expect((await cancel(placed.order_id)).status).toBe("CANCELLED");
  await genie.close();
});

it.each([[["cancel my order"], true], [["cancel my order", "yes"], false], [["cancel my order", "yes, cancel it"], false], [["order radd kar do"], false], [["track it", "ऑर्डर रद्द करो"], true]] as [string[], boolean][])("asks before cancelling: %j", (said, asks) =>
  expect(cancelNeedsYes(said.map((text) => ({ kind: "user", text })))).toBe(asks));

it("lets the model answer when a cancellation came with another wish", () => {
  const after = (text: string) => prepareGenieStep([{ kind: "user", text }], 0)({ stepNumber: 1, steps: [{ toolResults: [{ toolName: "cancel_order", output: { status: "CANCELLED", restaurant: { name: "One" } } }] }] });
  expect(after("cancel my order")).toHaveProperty("model");
  expect(after("cancel it and get me a dosa")).toBeUndefined();
});

it("drops retry-after once it gives up, so the SDK doesn't sleep on top of the limit", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("busy", { status: 429, headers: { "retry-after": "55" } }));
  const res = await createFallbackFetch(1000)("https://x.test", { method: "POST", body: JSON.stringify({ model: "main" }) });
  expect([res.status, res.headers.get("retry-after"), await res.text()]).toEqual([429, null, "busy"]);
});

describe("stated allergies", () => {
  it.each([["allergies: dairy, sesame", ["dairy", "sesame"]], ["मुझे तिल से एलर्जी है", ["sesame"]]])("%s", (m, w) => expect(statedRules([m]).avoid.sort()).toEqual(w));
  it.each(["dairy makes me so happy", "I don't have coeliac disease", "cheese makes me smile"])("nothing: %s", (m) => expect(statedRules([m]).avoid).toEqual([]));
});

it("warns about posted hours in search, cart and preview, and still accepts the order", async () => {
  const actor = await newActor();
  const { restaurants } = await searchRestaurants(actor, { limit: 25 }, NOON);
  const late = restaurants.find((r) => r.hours_warning)!;
  expect(late.is_open).toBe(true);
  expect(restaurants.some((r) => !r.hours_warning)).toBe(true);
  await addToCart(actor, { dish_id: late.top_dishes[0].dish_id }, NOON);
  expect((await viewCart(actor, NOON)).warnings.join()).toContain(late.hours_warning);
  const p = await previewOrder(actor, NOON);
  expect(p.hours_warning).toBe(late.hours_warning);
  expect(p.confirmation_id).toBeTruthy();
  expect(withinHours("18:00-02:00", NOON)).toBe(false);
});
