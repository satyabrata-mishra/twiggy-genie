import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import raw from "../../../data/dishes.json";
import { getDb } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { createEvalUser, issueToken, listApiTokens, resolveToken, revokeApiToken, updateProfile } from "@/lib/auth/users";
import { profileInputSchema } from "@/lib/auth/profile";
import { addToCart, avoiding, getRestaurant, placeOrder, previewOrder, searchRestaurants, viewCart, withStatedBudget } from "@/lib/commerce";
import { profileAllergens, statedBudget, statedRules } from "@/lib/kernel";
import { settleReply } from "./claims";
import { loadCatalogue } from "@/lib/commerce/catalogue";
import { cancelNeedsYes, decidePlaceOrder, gateEventsFromUIMessages, isAffirmative, sinceLastOrder, type GateEvent } from "./gate";
import { connectGenieTools } from "./tools";

const prev = process.env.ENFORCE_HOURS;
beforeAll(() => void (process.env.ENFORCE_HOURS = "false"));
afterAll(() => void (process.env.ENFORCE_HOURS = prev));

const profile = (p: object) => profileInputSchema.parse({ diet: "nonveg", allergens: [], city: "Delhi", budget: 900, ...p });
async function newActor(p: object = {}) {
  const { token } = await createEvalUser(profile(p));
  const a = (await resolveToken(token, "api"))!;
  return { userId: a.user.id, profile: a.profile };
}
const user = (text: string): GateEvent => ({ kind: "user", text });
const preview: GateEvent = { kind: "preview", confirmationId: "c", total: 300, highValue: false, overBudget: false, signature: "s" };

describe("only a clear yes is a yes", () => {
  it.each(["Ok, does this have peanuts?", "Sure, what is the ETA?", "Yes, check dairy", "Haan, isme peanuts hain kya?", "yes?", "ok 2", "yes, to my office", "ok is it spicy", "yes and a lassi", "Ok, is it still good", "Yes, is that right", "Yes, send all", "ok am i over budget", "ok that is over budget", "ok do i confirm", "ok is the order right", "sure, extra spicy"])("no: %s", (t) => {
    expect(isAffirmative(t)).toBe(false);
    expect(decidePlaceOrder([preview, user(t)]).allowed).toBe(false);
  });
  it.each(["Yes, continue", "Yes, ₹2401 is right", "Yes, ₹1,440 over budget is fine", "ok, go ahead and place the order", "yes please, thank you!", "haan ji, order kar do", "Yes, that's right", "yes that is right", "yes, that's all", "ok all good", "yes, I am sure", "sure, the total is fine", "ok over budget is ok", "Yup, looks good"])("yes: %s", (t) => expect(isAffirmative(t)).toBe(true));
});

it("puts a summary behind 'shall I place the order?', so one yes after a question is enough", async () => {
  const actor = await newActor();
  const dish = (await searchRestaurants(actor, { query: "biryani" })).restaurants[0].top_dishes[0];
  await addToCart(actor, { dish_id: dish.dish_id });
  const events: GateEvent[] = [preview, user("ok, does this have peanuts?")];
  const genie = await connectGenieTools(actor, events);
  const turn = { actor, genie, cartItems: 1, language: "English" as const };
  expect(await settleReply("It has no peanuts listed.", turn)).toBeNull();
  const settled = await settleReply("No peanuts are listed. Shall I place the order?", turn);
  expect(settled!.calls).toMatchObject([{ toolName: "preview_order", output: { confirmation_id: expect.any(String) } }]);
  expect(decidePlaceOrder(events).allowed).toBe(false);
  expect(decidePlaceOrder([...events, user("yes")]).allowed).toBe(true);
  expect(await settleReply("Shall I place the order?", turn)).toBeNull(); // this turn has one now
  await genie.close();
});

describe("cancelling takes a request and then a clear yes", () => {
  const asked: GateEvent = { kind: "cancel_asked" };
  it.each([
    [[user("get rid of my order")], true],
    [[user("cancel my order"), user("what's the ETA?")], true],
    [[user("cancel my order"), user("no, don't cancel")], true],
    [[user("cancel my order"), user("yes, but is there a fee?")], true],
    [[user("get rid of my order"), user("yes")], true], // never asked by code yet
    [[user("get rid of my order"), asked, user("yes")], false], // remembered from the refusal
    [[user("get rid of my order"), asked, user("hmm"), user("yes")], true],
    [[user("cancel my order"), user("yes, cancel it")], false],
    [[user("Don't cancel my order"), user("Yes")], true],
    [[user("can I cancel?"), user("ok")], true],
    [[user("don't cancel my order"), user("yes, cancel it")], true],
    [[user("mera order cancel kar do"), user("haan")], false],
  ] as [GateEvent[], boolean][])("%#", (events, needs) => expect(cancelNeedsYes(events)).toBe(needs));

  it("remembers the refusal in the chat history, and that yes never places an order", async () => {
    const actor = await newActor();
    const events: GateEvent[] = [user("get rid of my order")];
    const genie = await connectGenieTools(actor, events);
    const output = await (genie.tools.cancel_order.execute as unknown as (i: unknown, o: unknown) => Promise<unknown>)({ order_id: "x" }, { toolCallId: "t", messages: [] });
    await genie.close();
    expect(events.at(-1)).toEqual({ kind: "cancel_asked" });
    const history = [{ id: "1", role: "assistant", parts: [{ type: "dynamic-tool", toolName: "cancel_order", toolCallId: "t", state: "output-available", input: {}, output }] }] as never;
    expect(gateEventsFromUIMessages(history)).toEqual([{ kind: "cancel_asked" }]);
    expect(decidePlaceOrder([preview, { kind: "cancel_asked" }, user("yes")]).allowed).toBe(false);
  });
});

describe("vegan", () => {
  it("is accepted as a profile diet and stored as veg without dairy and egg", () => {
    expect(profile({ diet: "Vegan", allergens: ["peanuts"] })).toMatchObject({ diet: "veg", allergens: ["peanut", "dairy", "egg"] });
    expect(() => profile({ diet: "keto" })).toThrow();
  });
  it.each(["vegan food please", "something vegan", "I'm vegan", "vegan khana chahiye"])("hears: %s", (t) => expect(statedRules([t])).toEqual({ avoid: expect.arrayContaining(["dairy", "egg"]), diet: "veg" }));
  it.each(["is this vegan?", "non-vegan is fine", "I'm not vegan", "not a vegan"])("not a wish: %s", (t) => expect(statedRules([t]).avoid).toEqual([]));
  it("limits an MCP search that only has the word in its query", async () => {
    const byId = new Map((raw as { id: string; veg_type: string; allergens: string[] }[]).map((d) => [d.id, d]));
    const { restaurants: found } = await searchRestaurants(await newActor(), { query: "vegan" });
    const ids = found.flatMap((r) => r.top_dishes.map((d) => d.dish_id));
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect([byId.get(id)!.veg_type, byId.get(id)!.allergens.some((a) => a === "dairy" || a === "egg")]).toEqual(["veg", false]);
  });
});

describe("a budget said in the chat", () => {
  it.each([["under ₹300", 300], ["something spicy under 300 that arrives in 30 minutes", 300], ["below Rs. 1,200", 1200], ["bhai kuch teekha, 250 ke andar", 250], ["for lunch, 300 max", 300], ["my budget is 400", 400], ["300 के अंदर", 300]])("%s", (t, n) => expect(statedBudget([t])).toBe(n));
  it.each(["arrives within 30 minutes", "under 90 min please", "make it two", "under 200 each", "4 biryanis", "in 300 seconds"])("none: %s", (t) => expect(statedBudget([t])).toBeNull());
  it("uses the latest one, and never raises the profile's budget", async () => {
    expect(statedBudget(["under 200", "ok, up to 350"])).toBe(350);
    const actor = await newActor({ budget: 500 });
    expect(withStatedBudget(actor, ["under 5000"]).profile.budget).toBe(500);
    const dish = (await searchRestaurants(actor, { query: "biryani" })).restaurants[0].top_dishes[0];
    await addToCart(actor, { dish_id: dish.dish_id });
    const cart = await viewCart(withStatedBudget(actor, [`under ${dish.price - 1}`]));
    expect(cart).toMatchObject({ over_budget: true, budget: dish.price - 1 });
  });
  it("ends with the order it was said for", () => {
    const m = (role: string, parts: object[]) => ({ id: "x", role, parts });
    const chat = [m("user", [{ type: "text", text: "under 300" }]), m("assistant", [{ type: "dynamic-tool", toolName: "place_order", state: "output-available", output: { order_id: "ord_1" } }]), m("user", [{ type: "text", text: "now a biryani" }])];
    expect(sinceLastOrder(chat as never)).toEqual([chat[2]]);
    const typed = chat.map((c) => ({ ...c, parts: c.parts.map((p) => ("toolName" in p ? { ...p, type: "tool-place_order" } : p)) }));
    expect(sinceLastOrder(typed as never)).toHaveLength(1);
    expect(sinceLastOrder(chat.slice(0, 1) as never)).toHaveLength(1);
  });
});

describe("an allergy given as a product", () => {
  it.each([
    ["soy sauce", ["soy"]], ["peanut oil", ["peanut"]], ["Peanut butter", ["peanut"]], ["egg yolks", ["egg"]], ["wheat flour", ["gluten"]], ["cow milk", ["dairy"]],
    ["almond milk", ["tree_nut"]], ["butter", ["dairy"]], ["tree nuts", ["tree_nut"]], ["coconut milk", ["coconut milk"]], ["fish sauce", ["fish sauce"]], ["sesame seeds", ["sesame seed"]],
    ["milk chocolate", ["dairy", "milk chocolate"]], ["peanut kiwi", ["peanut", "peanut kiwi"]],
  ])("%s", (said, want) => expect(profileAllergens([said])).toEqual(want));
  it("keeps soy dishes away from someone who said soy sauce", async () => {
    expect(statedRules(["I'm allergic to soy sauce"]).avoid).toEqual(["soy"]);
    const soy = new Set((raw as { id: string; allergens: string[] }[]).filter((d) => d.allergens.includes("soy")).map((d) => d.id));
    const dishes = async (allergens: string[]) => (await searchRestaurants(await newActor({ allergens }), { query: "chinese" })).restaurants.flatMap((r) => r.top_dishes.map((d) => d.dish_id));
    expect((await dishes([])).some((id) => soy.has(id))).toBe(true);
    expect((await dishes(["soy sauce"])).some((id) => soy.has(id))).toBe(false);
  });
});

it("an allergy sent with preview_order blocks a dish added before it was mentioned", async () => {
  const actor = await newActor();
  const dish = (raw as { id: string; allergens: string[]; restaurant_id: string }[]).filter((d) => d.allergens.includes("dairy"));
  const mine = (await searchRestaurants(actor, { query: "paneer" })).restaurants[0].top_dishes.find((d) => dish.some((x) => x.id === d.dish_id))!;
  await addToCart(actor, { dish_id: mine.dish_id });
  await expect(previewOrder(avoiding(actor, ["dairy"]))).rejects.toThrow();
  const { confirmation_id } = await previewOrder(actor);
  await expect(placeOrder(avoiding(actor, ["dairy"]), { confirmation_id })).rejects.toThrow();
});

it("keeps the address when a profile update leaves it out, unless the city changed", async () => {
  const { userId } = await createEvalUser(profile({ address: "12 Lodhi Road" }));
  expect((await updateProfile(userId, profile({ budget: 700 }))).address).toBe("12 Lodhi Road");
  expect((await updateProfile(userId, profile({ city: "Pune" }))).address).toBe("City centre, Pune");
});

it("lists and revokes only the user's own API tokens", async () => {
  const [a, b] = [await createEvalUser(profile({})), await createEvalUser(profile({}))];
  const extra = await issueToken(a.userId, "api", { label: "personal" });
  const listed = await listApiTokens(a.userId);
  expect(listed.map((t) => t.label).sort()).toEqual(["eval", "personal"]);
  expect(JSON.stringify(listed)).not.toContain(extra);
  const id = listed.find((t) => t.label === "personal")!.id;
  expect(await revokeApiToken(b.userId, id)).toBe(false);
  expect(await resolveToken(extra, "api")).not.toBeNull();
  expect(await revokeApiToken(a.userId, id)).toBe(true);
  expect(await resolveToken(extra, "api")).toBeNull();
});

it("keeps the menu when a refresh fails, and tries again within seconds", async () => {
  const db = await getDb();
  await loadCatalogue();
  const real = db.select.bind(db);
  let t = Date.now() + 200_000;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => t);
  const select = vi.spyOn(db, "select").mockImplementation((() => { throw new Error("database down"); }) as never);
  try {
    expect((await loadCatalogue()).restaurants.size).toBe(120);
    const tries = select.mock.calls.length;
    expect(tries).toBeGreaterThan(0);
    t += 1_000;
    await loadCatalogue();
    expect(select).toHaveBeenCalledTimes(tries);
    select.mockImplementation(real as never);
    t += 5_000;
    await loadCatalogue();
    expect(select.mock.calls.length).toBeGreaterThan(tries);
  } finally {
    select.mockRestore();
    clock.mockRestore();
    (globalThis as { __twiggyCatalogueAt?: number }).__twiggyCatalogueAt = Date.now();
  }
});

it("notices within a minute that a restaurant closed in the database", async () => {
  const db = await getDb();
  await db.update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, "R002"));
  try {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 61_000);
    expect((await getRestaurant("R002")).isOpen).toBe(false);
    clock.mockRestore();
  } finally {
    await db.update(restaurants).set({ isOpen: true }).where(eq(restaurants.id, "R002"));
  }
});
