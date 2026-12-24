import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import raw from "../../../data/dishes.json";
import places from "../../../data/restaurants.json";
import { statedRules } from "@/lib/kernel";
import { createEvalUser, resolveToken } from "@/lib/auth/users";
import { profileInputSchema } from "@/lib/auth/profile";
import { addToCart, viewCart } from "@/lib/commerce";
import { allergenCorrection } from "./allergen-claims";
import { createFallbackFetch, prepareGenieStep } from "./agent";
import { avoidedSoFar } from "./gate";
import { planSwap } from "./swap";
const prev = process.env.ENFORCE_HOURS;
beforeAll(() => void (process.env.ENFORCE_HOURS = "false"));
afterAll(() => void (process.env.ENFORCE_HOURS = prev));
describe("stated", () => {
  it.each([
    ["milk gives me hives. get me a butter chicken", ["dairy"]], ["dairy makes me sick", ["dairy"]], ["nuts can kill me", ["peanut", "tree_nut"]],
    ["I can't digest milk", ["dairy"]], ["I react badly to nuts", ["peanut", "tree_nut"]], ["I have coeliac disease", ["gluten"]],
    ["allergies: dairy, soy", ["dairy", "soy"]], ["mujhe moongfali se allergy hai", ["peanut"]],
    ["मुझे दूध से एलर्जी है, 400 के अंदर कुछ खाना दो", ["dairy"]], ["मुझे मूंगफली और अंडे से एलर्जी है", ["egg", "peanut"]], ["मुझे अंडा से एलर्जी है", ["egg"]],
  ])("%s", (m, w) => expect(statedRules([m]).avoid.sort()).toEqual(w));
  it.each(["paneer makes me happy", "I'm not coeliac", "मुझे दूध से एलर्जी नहीं है", "मुझे पनीर दो", "allergies: none", "egg biryani makes my day", "मुझे पनीर चाहिए"])("nothing: %s", (m) => expect(statedRules([m]).avoid).toEqual([]));
});
describe("claims", () => {
  const f = (s: string) => allergenCorrection(s, raw as never, "English");
  it("negated", () => { expect(f("Sorry, Butter Chicken can't be made without milk and it's unsafe for you.")).toBeNull(); expect(f("Dal Makhani isn't safe for your dairy allergy.")).toBeNull(); expect(f("Masala Dosa is safe for your dairy allergy.")).toBeNull(); });
  it("still corrects", () => { expect(f("Dal Makhani is made without dairy.")).toMatch(/Correction/); expect(f("Pav Bhaji is safe for your dairy allergy.")).toMatch(/Correction/); });
});
it("cheaper swap keeps the same dish", async () => {
  const at = (n: string) => (places as { id: string; name: string }[]).find((p) => p.name === n)!.id;
  const old = (raw as { id: string; name: string; price: number; restaurant_id: string }[]).find((d) => d.restaurant_id === at("Desi House 12") && d.name === "Hyderabadi Chicken Biryani (Regular)" && d.price === 272)!;
  const { token } = await createEvalUser(profileInputSchema.parse({ diet: "nonveg", allergens: ["shellfish"], city: "Chennai", budget: 600 }));
  const a = (await resolveToken(token, "api"))!; const actor = { userId: a.user.id, profile: a.profile };
  await addToCart(actor, { dish_id: old.id });
  const s = await planSwap(actor, await viewCart(actor), "actually swap it for something cheaper");
  expect(s!.options[0].name).toMatch(/^Hyderabadi Chicken Biryani/); expect(s!.options[0].price).toBeLessThan(272);
});
it("waits at most the budget per turn", async () => {
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("", { status: 429, headers: { "retry-after": "0.4" } }));
  const f = createFallbackFetch(1000); const t = Date.now();
  for (let i = 0; i < 4; i++) await f("https://x.test", { method: "POST", body: JSON.stringify({ model: "main" }) });
  const ms = Date.now() - t; spy.mockRestore(); expect(ms).toBeLessThan(1100);
});
it("cancel reply by code", () => {
  const step = prepareGenieStep([{ kind: "user", text: "yes cancel" }], 0)({ stepNumber: 1, steps: [{ toolResults: [{ toolName: "cancel_order", output: { status: "CANCELLED", restaurant: { name: "Sweet Kitchen 36" } } }] }] });
  expect((step as { model: { modelId: string } }).model.modelId).toBe("order-gate");
});
it("remembers", () => expect(avoidedSoFar([{ id: "1", role: "assistant", parts: [{ type: "dynamic-tool", toolName: "search_restaurants", toolCallId: "a", state: "output-available", input: { avoid_allergens: ["milk"] }, output: {} }] }] as never)).toEqual(["milk"]));
