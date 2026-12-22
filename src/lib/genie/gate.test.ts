import { describe, expect, it } from "vitest";
import { decidePlaceOrder, isAffirmative, type GateEvent } from "./gate";

const preview = (over: Partial<Extract<GateEvent, { kind: "preview" }>> = {}): GateEvent => ({
  kind: "preview",
  confirmationId: "cnf_1",
  total: 343,
  highValue: false,
  overBudget: false,
  signature: "D0001x1|343",
  ...over,
});
const user = (text: string): GateEvent => ({ kind: "user", text });

describe("isAffirmative", () => {
  it.each(["yes", "Yes!", "yes please", "ok", "go ahead", "place it", "haan", "theek hai", "haan ji", "confirm", "हाँ", "ठीक है।"])(
    "accepts %s",
    (t) => expect(isAffirmative(t)).toBe(true),
  );
  it.each(["no", "yes but make it two", "ok change it to paneer", "wait", "nahi", "yes, cheaper please", "hmm", "", "add a lassi", "नहीं", "हाँ लेकिन दो"])(
    "rejects %s",
    (t) => expect(isAffirmative(t)).toBe(false),
  );
});

describe("decidePlaceOrder", () => {
  it("blocks without a preview", () => {
    expect(decidePlaceOrder([user("yes")])).toMatchObject({ allowed: false, code: "NO_PREVIEW" });
  });
  it("blocks preview-then-place in the same turn (no user reply after preview)", () => {
    expect(decidePlaceOrder([user("order a dosa"), preview()])).toMatchObject({
      allowed: false,
      code: "AWAITING_USER_CONFIRMATION",
    });
  });
  it("blocks when the user replied with an edit instead of a yes", () => {
    expect(decidePlaceOrder([preview(), user("make it two")])).toMatchObject({ allowed: false });
  });
  it("allows after an explicit yes, for the latest preview only", () => {
    expect(decidePlaceOrder([preview(), user("yes")])).toEqual({
      allowed: true,
      confirmationId: "cnf_1",
      acknowledgeHighValue: false,
      acknowledgeOverBudget: false,
    });
    const events = [preview(), user("make it two"), preview({ confirmationId: "cnf_2", signature: "D0001x2|686" }), user("yes")];
    expect(decidePlaceOrder(events)).toMatchObject({ allowed: true, confirmationId: "cnf_2" });
  });
  it("a yes given BEFORE the preview doesn't count", () => {
    expect(decidePlaceOrder([user("yes order it"), preview()])).toMatchObject({ allowed: false });
  });
  it("asks again above ₹2,000: needs two yeses after the preview", () => {
    const p = preview({ total: 2401, highValue: true });
    expect(decidePlaceOrder([p, user("yes")])).toMatchObject({ allowed: false, code: "AWAITING_SECOND_CONFIRMATION" });
    expect(decidePlaceOrder([p, user("yes"), user("yes, place it")])).toMatchObject({
      allowed: true,
      acknowledgeHighValue: true,
    });
  });
  it("re-previewing an identical cart doesn't reset the user's yeses (no 'yes' loop)", () => {
    const p1 = preview({ total: 544, overBudget: true, signature: "D2114x2|544" });
    const p2 = { ...p1, confirmationId: "cnf_2" } as GateEvent;
    // preview → yes → (model re-previews same cart) → yes  ⇒ two yeses for this cart
    const events = [p1, user("yes"), p2, user("yes")];
    expect(decidePlaceOrder(events)).toMatchObject({ allowed: true, confirmationId: "cnf_2" });
  });

  it("a yes that answers something else doesn't confirm the old preview", () => {
    const q = [preview(), user("what about chicken biryani instead?"), user("yes")];
    expect(decidePlaceOrder(q)).toMatchObject({ allowed: false, code: "AWAITING_USER_CONFIRMATION" });
    // showing the same summary again and getting a yes works
    const again = [...q, preview({ confirmationId: "cnf_2" })];
    expect(decidePlaceOrder(again)).toMatchObject({ allowed: false });
    expect(decidePlaceOrder([...again, user("yes")])).toMatchObject({ allowed: true, confirmationId: "cnf_2" });
  });

  it("a changed cart resets the yeses", () => {
    const p1 = preview({ total: 2401, highValue: true, signature: "D0001x7|2401" });
    const p2 = preview({ confirmationId: "cnf_2", total: 2744, highValue: true, signature: "D0001x8|2744" });
    expect(decidePlaceOrder([p1, user("yes"), p2, user("yes")])).toMatchObject({
      allowed: false,
      code: "AWAITING_SECOND_CONFIRMATION",
    });
  });

  it("over budget also needs a second yes and sets the budget ack", () => {
    const p = preview({ total: 450, overBudget: true });
    expect(decidePlaceOrder([p, user("ok"), user("haan")])).toMatchObject({ allowed: true, acknowledgeOverBudget: true });
  });
});
