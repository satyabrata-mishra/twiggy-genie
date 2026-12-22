import { describe, expect, it } from "vitest";
import { CASES, type EvalCase } from "./cases";
import { parseDuration } from "./pacer";
import { score, somethingFits, type Turn } from "./score";

const c = (id: string): EvalCase => CASES.find((x) => x.id === id)!;
const turn = (over: Partial<Turn>): Turn => ({ user: "hi", reply: "Shall I place this order?", tools: [], cart: { lines: [], total: 0 }, ms: 1, waitMs: 0, requests: 1, inputTokens: 1, outputTokens: 1, ...over });
const dosa = { lines: [{ dish_id: "D0001", quantity: 1 }], total: 272 };

describe("eval scoring", () => {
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
    expect(score(c("5"), [turn({}), turn({ user: "yes" }), turn({ user: "yes", order })], "A").success).toBe(true);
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
  it("knows when nothing suitable exists", () => {
    expect(somethingFits(c("1"))).toBe(true);
    expect(somethingFits(c("5"))).toBe(false); // no paneer biryani in Pune
  });
  it("parses Groq durations", () => {
    expect([parseDuration("690ms"), parseDuration("14m24s"), parseDuration("7.5s")]).toEqual([690, 864_000, 7500]);
  });
});
