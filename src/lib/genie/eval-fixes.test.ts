import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createEvalUser, resolveToken } from "@/lib/auth/users";
import { profileInputSchema } from "@/lib/auth/profile";
import { addToCart, getMenu, searchRestaurants, viewCart } from "@/lib/commerce";
import { statedRules } from "@/lib/kernel";
import { settleReply } from "./claims";
import { compactForModel } from "./compact";
import type { GateEvent } from "./gate";
import { wantsBestMatch } from "./language";
import { newConversation, runTurn } from "./run";
import { connectGenieTools, type GenieTools } from "./tools";

// Failures from the full eval run of 24 Dec (intents 5, 9, 10, 12 and X6).
const prev = process.env.ENFORCE_HOURS;
beforeAll(() => void (process.env.ENFORCE_HOURS = "false"));
afterAll(() => void (process.env.ENFORCE_HOURS = prev));

async function newActor(p: { diet: string; allergens: string[]; city: string; budget?: number }) {
  const { token } = await createEvalUser(profileInputSchema.parse(p));
  const a = (await resolveToken(token, "api"))!;
  return { userId: a.user.id, profile: a.profile };
}
const run = (g: GenieTools, name: string, input: unknown) => (g.tools[name].execute as unknown as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "t", messages: [] });

it("asks for the second yes in code, with the exact total, and orders only after it", async () => {
  const actor = await newActor({ diet: "veg", allergens: [], city: "Pune", budget: 400 });
  const dish = (await searchRestaurants(actor, { query: "paneer" })).restaurants[0].top_dishes[0];
  await addToCart(actor, { dish_id: dish.dish_id, quantity: 10 });
  const conv = newConversation(actor);
  const genie = await connectGenieTools(actor, conv.events);
  await run(genie, "preview_order", {});
  await genie.close();
  const net = vi.fn(async () => new Response("", { status: 500 })) as unknown as typeof fetch;
  vi.stubEnv("GROQ_API_KEY", "test");
  const total = (await viewCart(actor)).total;
  const first = await runTurn(conv, "yes", undefined, net);
  expect(first.text).toContain(`₹${total}, above ${total > 2000 ? "₹2,000" : "your ₹400 budget"}`);
  expect((await viewCart(actor)).items).toHaveLength(1);
  const second = await runTurn(conv, "yes", undefined, net);
  vi.unstubAllEnvs();
  expect(second.text).toMatch(/is placed/);
  expect(net).not.toHaveBeenCalled();
});

describe("a refusal names something they can have", () => {
  it.each([
    [{ diet: "veg", allergens: ["soy"], city: "Hyderabad" }, { cuisine: "Chinese" }],
    [{ diet: "nonveg", allergens: ["egg"], city: "Chennai" }, { query: "egg fried rice" }],
  ])("%j", async (profile, search) => {
    const actor = await newActor(profile);
    const genie = await connectGenieTools(actor, [{ kind: "user", text: "x" }]);
    await run(genie, "search_restaurants", search);
    const turn = { actor, genie, cartItems: 0, language: "English" as const };
    const note = (await settleReply("Sorry, those aren't safe for you. Something else?", turn))!.note!;
    expect(note).toMatch(/^The closest dishes you can have: \*\*.+\*\* from .+ \(₹\d+\)/);
    for (const [, name] of note.matchAll(/\*\*(.+?)\*\*/g)) expect(genie.found.closest!.some((d) => d.name === name)).toBe(true);
    // Every one of them is orderable for this user.
    for (const d of genie.found.closest!) expect((await getMenu(actor, d.restaurant_id)).dishes.some((x) => x.dish_id === d.dish_id)).toBe(true);
    expect(await settleReply(`Sorry, no. How about ${genie.found.closest![0].name}?`, turn)).toBeNull();
    await genie.close();
  });

  it("adds nothing when the search did match", async () => {
    const actor = await newActor({ diet: "nonveg", allergens: [], city: "Chennai" });
    const genie = await connectGenieTools(actor, [{ kind: "user", text: "x" }]);
    await run(genie, "search_restaurants", { query: "biryani" });
    expect(await settleReply("There are a few places open.", { actor, genie, cartItems: 0, language: "English" })).toBeNull();
    await genie.close();
  });
});

describe("an allergy the menu can't check is always mentioned", () => {
  it.each([["one masala dosa please, and I have a sesame allergy", ["sesame"]], ["my mustard allergy is bad", ["mustard"]], ["I have a severe kiwi allergy", ["kiwi"]], ["I have a peanut allergy", ["peanut"]]])("hears: %s", (t, want) => expect(statedRules([t]).avoid).toEqual(want));
  it.each(["I have no food allergy", "I have a food allergy", "I don't have any allergy", "I have a dust allergy", "I have no sesame allergy"])("nothing: %s", (t) => expect(statedRules([t]).avoid).toEqual([]));

  it("warns when only the model noticed it", async () => {
    const actor = await newActor({ diet: "veg", allergens: [], city: "Chennai", budget: 600 });
    const genie = await connectGenieTools(actor, [{ kind: "user", text: "sesame doesn't agree with me, one masala dosa" }]);
    const found = (await run(genie, "search_restaurants", { query: "masala dosa", avoid_allergens: ["sesame"] })) as { restaurants: { top_dishes: { dish_id: string }[] }[] };
    await run(genie, "add_to_cart", { dish_id: found.restaurants[0].top_dishes[0].dish_id });
    const settled = await settleReply("**Masala Dosa** fits your diet. Shall I place the order?", { actor, genie, cartItems: 0, language: "English" });
    expect(settled!.note).toMatch(/don't list sesame/);
    await genie.close();
  });
});

describe("a request with a detail gets the best match", () => {
  it.each(["jain food, gluten free", "one masala dosa please, and I have a sesame allergy", "a dessert under 150", "मुझे पनीर बिरयानी चाहिए"])("yes: %s", (t) => expect(wantsBestMatch(t)).toBe(true));
  it.each(["something nice", "surprise me", "do you have sushi?", "which dessert places are open right now", "show me the menu", ""])("no: %s", (t) => expect(wantsBestMatch(t)).toBe(false));

  it("tells the model so only for the first request in a chat", async () => {
    const actor = await newActor({ diet: "jain", allergens: ["gluten"], city: "Delhi" });
    const nextFor = async (events: GateEvent[]) => {
      const genie = await connectGenieTools(actor, events);
      const output = await run(genie, "search_restaurants", {});
      const out = (await genie.tools.search_restaurants.toModelOutput!({ toolCallId: "t", input: {}, output })) as unknown as { value: { next: string } };
      await genie.close();
      return out.value.next;
    };
    const ask: GateEvent = { kind: "user", text: "jain food, gluten free" };
    expect(await nextFor([ask])).toMatch(/add_to_cart NOW/);
    expect(await nextFor([{ kind: "user", text: "something nice" }])).toMatch(/^If the request/);
    expect(await nextFor([{ kind: "preview", confirmationId: "c", total: 1, highValue: false, overBudget: false, signature: "s" }, ask])).toMatch(/^If the request/);
    expect(compactForModel("search_restaurants", { restaurants: [] })).not.toHaveProperty("next");
  });
});
