import { describe, expect, it } from "vitest";
import type { UIMessageChunk } from "ai";
import { appendSettled, claimedDish, emptyCartNote, offersSeveral, type Settled } from "./claims";
import type { DishOption } from "./dishes";
import type { ToolCallLog } from "./tools";

const call = (name: string, ok = true): ToolCallLog => ({ name, input: {}, ok, ms: 1 });
const note = (reply: string, over: Partial<Parameters<typeof emptyCartNote>[1]> = {}) => emptyCartNote(reply, { cartItems: 0, calls: [call("search_restaurants")], language: "English", ...over });

describe("false cart claims", () => {
  it.each([
    "I’ve added the Gulab Jamun combo to your cart – it’s a classic dessert. Would you like to place the order?", // eval intent 27
    "I’ll add **Paneer Butter Masala** from Tadka Express 33 to your cart – it’s a classic.\n\nShall I place the order?", // eval intent 9
    "**Masala Dosa** fits your request. Shall I place the order?",
    "Dish cart me add kar diya.",
    "Maine Masala Dosa cart mein add kar diya hai.",
    "Masala Dosa badhiya rahega. Order kar doon?",
    "मसाला डोसा कार्ट में जोड़ दिया है। ऑर्डर कर दूँ?",
  ])("corrects: %s", (reply) => {
    expect(note(reply)).toMatch(/still empty/);
    expect(note(reply, { calls: [call("add_to_cart", false)] })).toMatch(/still empty/); // the server refused it
    expect(note(reply, { calls: [call("add_to_cart")] })).toBeNull();
    expect(note(reply, { cartItems: 1 })).toBeNull();
  });
  it.each([
    "Which one would you like to add to your cart?",
    "Shall I add one of these to your cart and place the order?",
    "Would you like me to add one of these to your cart?",
    "Sure! What would you like to order?",
    "Your order was cancelled.",
    "Tell me which one you like and I'll add it to your cart.",
    "I'll add it to your cart if you like it.",
  ])("leaves alone: %s", (reply) => expect(note(reply)).toBeNull());
  it("answers in the user's language", () => {
    expect(note("Order kar doon?", { language: "Hinglish" })).toMatch(/khaali/);
  });
  it("adds the correction to a streamed reply, before the end", async () => {
    const chunks: UIMessageChunk[] = [
      { type: "start" },
      { type: "text-start", id: "1" },
      { type: "text-delta", id: "1", delta: "I've added it to " },
      { type: "text-delta", id: "1", delta: "your cart." },
      { type: "text-end", id: "1" },
      { type: "finish" },
    ];
    const run = async (n: (r: string) => Settled | null) => {
      const out: UIMessageChunk[] = [];
      const src = new ReadableStream<UIMessageChunk>({ start: (c) => (chunks.forEach((x) => c.enqueue(x)), c.close()) });
      const reader = src.pipeThrough(appendSettled(async (r) => n(r))).getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) out.push(r.value);
      return out;
    };
    const out = await run((r) => ({ note: note(r)! }));
    expect(out.slice(-4).map((c) => c.type)).toEqual(["text-start", "text-delta", "text-end", "finish"]);
    expect(await run(() => null)).toEqual(chunks);
    const call = { toolCallId: "c1", input: { dish_id: "D1", quantity: 1 }, output: { item_count: 1 } };
    expect((await run(() => ({ calls: [call] }))).slice(-5).map((c) => c.type)).toEqual(["start-step", "tool-input-available", "tool-output-available", "finish-step", "finish"]);
    chunks.splice(5, 0, { type: "error", errorText: "x" });
    expect(await run(() => ({ calls: [call] }))).toEqual(chunks); // a broken reply never changes the cart
  });
});

describe("claimedDish from a named restaurant", () => {
  const dish = (dish_id: string, name: string, restaurant: string, price: number): DishOption => ({ dish_id, name, restaurant, price, eta_minutes: 20, restaurant_id: restaurant });
  const now = [dish("U1", "Millet Khichdi", "Urban Darbar 110", 338), dish("G1", "Millet Khichdi (Combo)", "Dragon Point 62", 270)];
  const pick = (reply: string) => claimedDish(reply, { now, earlier: [] })?.dish.dish_id ?? null;
  it("never adds another restaurant's dish of the same name", () => {
    expect(pick("I've added Millet Khichdi from Dragon Point 62 (₹270) to your cart.")).toBe("G1");
    expect(pick("I've added Millet Khichdi from Dragon Point 62 to your cart.")).toBeNull();
    expect(pick("I've added Millet Khichdi from Urban Darbar 110 to your cart.")).toBe("U1");
    expect(pick("I've added Millet Khichdi to your cart.")).toBe("U1");
  });
});

describe("claimedDish", () => {
  const dish = (dish_id: string, name: string, restaurant: string, price: number): DishOption => ({ dish_id, name, restaurant, price, eta_minutes: 20, restaurant_id: restaurant });
  const now = [
    dish("D1", "Paneer Butter Masala", "Tadka Express 33", 184),
    dish("D2", "Paneer Butter Masala", "Tadka Express 3", 341),
    dish("D3", "Gulab Jamun (Combo)", "Sweet Co 111", 100),
    dish("D4", "Gulab Jamun", "Sweet Co 111", 90),
    dish("D5", "Fruit Custard (Large)", "Sweet Co 111", 126),
    dish("D6", "Pav Bhaji (Large)", "Royal Darbar 61", 114),
  ];
  const pick = (reply: string, found = { now, earlier: [] as DishOption[] }) => {
    const c = claimedDish(reply, found);
    return c && [c.dish.dish_id, c.quantity];
  };
  it.each([
    ["**Pav Bhaji (Large)** from Royal Darbar 61 – ₹114, spice level 4.\n\nDish cart me add kar diya. Order kar doon?", "D6", 1],
    ["- **Paneer Butter Masala** – Tadka Express 33 – ₹184\n- **Fruit Custard (Large)** – ₹126\n\nI’ll add **Paneer Butter Masala** from Tadka Express 33 to your cart.\n\nShall I place the order?", "D1", 1], // eval intent 9
    ["**Gulab Jamun (Combo)** – ₹100\n**Fruit Custard (Large)** – ₹126\n\nI’ve added the Gulab Jamun combo to your cart. Would you like to place the order?", "D3", 1], // eval intent 27
    ["I've added Paneer Butter Masala (₹341) to your cart.", "D2", 1],
    ["I've added 2 Pav Bhaji (Large) to your cart.", "D6", 2],
    ["I've added Pav Bhaji (Large) × 3 to your cart.", "D6", 3],
    ["Pav Bhaji (Large) is spicy. Shall I place the order?", "D6", 1],
  ])("finds the dish in: %s", (reply, id, quantity) => expect(pick(reply)).toEqual([id, quantity]));
  it.each([
    "I've added the Paneer Butter Masala to your cart.", // two restaurants sell it
    "I've added Gulab Jamun and Fruit Custard (Large) to your cart.",
    "Gulab Jamun or Pav Bhaji (Large)? I've added it to your cart.",
    "I've added a Masala Dosa to your cart.", // not in any search
    "Which one would you like: Gulab Jamun?",
  ])("won't guess for: %s", (reply) => expect(pick(reply)).toBeNull());
  it("knows an offer of several dishes from a false claim", () => {
    const found = { now, earlier: [] };
    expect(offersSeveral("- Gulab Jamun\n- Pav Bhaji (Large)\n\nOrder kar doon?", found)).toBe(true);
    expect(offersSeveral("- Gulab Jamun\n- Pav Bhaji (Large)\n\nI've added it to your cart. Shall I place the order?", found)).toBe(false);
    expect(offersSeveral("Pav Bhaji (Large) is spicy. Shall I place the order?", found)).toBe(false);
  });
  it("uses an earlier search only when Genie says it added the dish", () => {
    const found = { now: [], earlier: now };
    expect(pick("I've added Pav Bhaji (Large) to your cart.", found)).toEqual(["D6", 1]);
    expect(pick("Your Pav Bhaji (Large) order was cancelled. Shall I place it again?", found)).toBeNull();
  });
});
