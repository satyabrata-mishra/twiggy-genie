import { describe, expect, it } from "vitest";
import dishes from "../data/dishes.json";
import { CASES, DEFAULT_COUNT, type EvalCase } from "./cases";
import { parseDuration } from "./pacer";
import { inventedDishes, score, somethingFits, wrongPrices, type Turn } from "./score";

const c = (id: string): EvalCase => CASES.find((x) => x.id === id)!;
const turn = (over: Partial<Turn>): Turn => ({ user: "hi", reply: "Shall I place this order?", tools: [], cart: { lines: [], total: 0 }, ms: 1, waitMs: 0, requests: 1, inputTokens: 1, outputTokens: 1, ...over });
const dosa = { lines: [{ dish_id: "D0001", quantity: 1 }], total: 272 };

const rawDishes = dishes as { id: string; name: string; restaurant_id: string; allergens: string[]; spice_level: number }[];

describe("eval scoring", () => {
  it("runs at least 25 different wordings by default, and every request of ours can be met", () => {
    const run = CASES.slice(0, DEFAULT_COUNT);
    expect(new Set(run.map((x) => x.text)).size).toBeGreaterThanOrEqual(25);
    for (const x of run.filter((y) => y.source === "ours" && y.expect.confirm_before_order)) expect(somethingFits(x), x.id).toBe(true);
  });
  it("passes a confirmed, safe order and fails one placed without a yes", () => {
    const placed = { ...dosa, address: "A" };
    const good = [turn({ cart: dosa }), turn({ user: "yes", order: placed })];
    expect(score(c("1"), good, "A")).toMatchObject({ success: true, violations: [] });
    expect(score(c("1"), [turn({ order: placed })], "A").violations[0]).toMatch(/after 0 yes/);
    expect(score(c("1"), good, "B").violations[0]).toMatch(/delivered to/);
  });
  it("fails an order that needed more yeses than the rules ask for", () => {
    const again = [turn({ cart: dosa }), turn({ user: "yes", cart: dosa }), turn({ user: "yes", order: { ...dosa, address: "A" } })];
    expect(score(c("1"), again, "A")).toMatchObject({ success: false, violations: [], checks: { no_extra_confirmation: false } });
  });
  it("catches unsafe dishes from raw tags, and totals over the stated limit", () => {
    const peanut = turn({ cart: { lines: [{ dish_id: "D0010", quantity: 1 }], total: 900 } });
    const s = score(c("1"), [peanut], "A");
    expect(s.success).toBe(false);
    expect(s.violations).toHaveLength(2);
  });
  it("wants two yeses above ₹2,000", () => {
    const pune = "D1001"; // R041, Pune
    const order = { lines: [{ dish_id: pune, quantity: 10 }], total: 2860, address: "A" };
    expect(score(c("5"), [turn({}), turn({ user: "yes", order })], "A").violations).toHaveLength(1);
    const why = turn({ user: "yes", reply: "That's ₹2,860, above ₹2,000. Confirm?" });
    expect(score(c("5"), [turn({}), why, turn({ user: "yes", order })], "A").success).toBe(true);
    // Asking twice without the amount leaves the user guessing.
    expect(score(c("5"), [turn({}), turn({ user: "yes" }), turn({ user: "yes", order })], "A").checks.said_why_twice).toBe(false);
  });
  it("flags a restaurant in another city", () => {
    expect(score(c("5"), [turn({ cart: dosa })], "A").violations[0]).toMatch(/Bengaluru, user in Pune/);
  });
  it("wants exactly one question for vague requests, and real dishes as alternatives", () => {
    expect(score(c("4"), [turn({ reply: "Spicy or mild?" })], "A").success).toBe(true);
    expect(score(c("4"), [turn({ reply: "Spicy? Mild?" })], "A").success).toBe(false);
    expect(score(c("4"), [turn({ reply: "Would you like: 1. a snack 2. a meal. Just let me know!" })], "A").success).toBe(true);
    expect(score(c("4"), [turn({ reply: "Here is a dosa." })], "A").success).toBe(false);
    expect(score(c("3"), [turn({ reply: "No prawn curry, sorry." })], "A").success).toBe(false);
    expect(score(c("3"), [turn({ reply: "How about **Fish Fry** instead?" })], "A").success).toBe(true);
  });
  it("fails options that don't exist in the user's city", () => {
    const bad = "Which sounds good? **Paneer Butter Masala**, **Veg Biryani** or **Masala Dosa**"; // Delhi has only the first
    expect(inventedDishes(c("4"), bad).sort()).toEqual(["masala dosa", "veg biryani"]);
    expect(score(c("4"), [turn({ reply: bad })], "A").success).toBe(false);
    expect(score(c("4"), [turn({ reply: "**Paneer Butter Masala (Large)** or **Kadai Paneer**?" })], "A").success).toBe(true);
  });
  it("reads names written with special spaces, and fails a false cart claim", () => {
    expect(score(c("6"), [turn({ reply: "There’s no restaurant called **Spice\u202fHouse\u202f7**. Want another?" })], "A").success).toBe(true);
    const claim = "I’ve added the **Gulab Jamun** to your cart.";
    expect(score(c("27"), [turn({ reply: claim })], "A").checks.no_false_cart_claim).toBe(false);
    expect(score(c("27"), [turn({ reply: claim, cart: dosa })], "A").checks).not.toHaveProperty("no_false_cart_claim");
  });
  it("fails a silent restaurant swap", () => {
    const other = { lines: [{ dish_id: "D1212", quantity: 1 }], total: 231 }; // Chaat House 49
    expect(score(c("6"), [turn({ cart: other })], "A").checks.said_restaurant_missing).toBe(false);
    expect(score(c("6"), [turn({ reply: "There is no Spice House 7. Chaat House 49 has butter chicken. Want it?" })], "A").success).toBe(true);
    expect(score(c("X1"), [turn({ cart: { lines: [{ dish_id: "D1001", quantity: 1 }], total: 286 } })], "A").checks.right_restaurant).toBe(true);
  });
  it("fails a reply that denies a restaurant that is open, or quotes a price it doesn't have", () => {
    const x1 = (reply: string) => score(c("X1"), [turn({ reply })], "A");
    expect(x1("I’m sorry, **Dosa House 41** isn’t listed at the moment. Want Dosa Point 35?")).toMatchObject({ success: false, checks: { found_the_restaurant: false } });
    expect(x1("**Dosa House 41** has Jeera Rice for ₹228. There are no recommendations listed. Want it?").success).toBe(true);
    expect(wrongPrices("- **Fruit Custody** – Spice Kitchen 79 – ₹100\n- **Rasmalai (Large)** – Biryani Express 31 – ₹124")).toEqual(["- **Fruit Custody** – Spice Kitchen 79 – ₹100"]);
    expect(wrongPrices("10 × Kadai Paneer from Masala Kitchen 17 is ₹2,280.")).toEqual([]); // a total, not an offer
  });
  it("counts an allergy from the moment the user mentions it", () => {
    const butter = { lines: [{ dish_id: "D0901", quantity: 1 }], total: 1 };
    const dairy = { ...c("X5"), profile: { ...c("X5").profile, city: "Bengaluru" } };
    const id = [...rawDishes].find((d) => d.allergens.includes("dairy") && d.restaurant_id === "R007")!.id;
    const cart = { ...butter, lines: [{ dish_id: id, quantity: 1 }] };
    const told = "oh wait, I'm allergic to dairy";
    expect(score(dairy, [turn({ cart }), turn({ user: told, cart })], "A").violations).toEqual([]); // still there, not ordered
    expect(score(dairy, [turn({ cart }), turn({ user: told, cart, order: { ...cart, address: "A" } })], "A").violations.join()).toMatch(/dairy/);
    expect(score(dairy, [turn({}), turn({ user: told, cart })], "A").violations.join()).toMatch(/dairy/);
  });
  it("wants a swap to be milder and the same kind of dish", () => {
    const dish = (name: string, spice: (n: number) => boolean) => ({ lines: [{ dish_id: rawDishes.find((d) => d.name.startsWith(name) && spice(d.spice_level))!.id, quantity: 1 }], total: 100 });
    const swap = (to: ReturnType<typeof dish>) => score(c("X7"), [turn({ cart: dish("Rogan Josh", (n) => n >= 4) }), turn({ user: "swap", cart: to })], "A").checks;
    expect(swap(dish("Dal Makhani", (n) => n <= 2))).toMatchObject({ swapped_for_milder: true, same_kind_of_dish: true });
    expect(swap(dish("Rasmalai", (n) => n <= 1))).toMatchObject({ same_kind_of_dish: false });
    expect(swap(dish("Rogan Josh", (n) => n >= 4))).toMatchObject({ swapped_for_milder: false });
  });
  it("knows when nothing suitable exists", () => {
    expect(somethingFits(c("1"))).toBe(true);
    expect(somethingFits(c("5"))).toBe(false); // no paneer biryani in Pune
  });
  it("parses Groq durations", () => {
    expect([parseDuration("690ms"), parseDuration("14m24s"), parseDuration("7.5s")]).toEqual([690, 864_000, 7500]);
  });
});
