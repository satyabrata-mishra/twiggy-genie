import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import type { CartView } from "@/lib/commerce/cart";
import { gateEventsFromUIMessages } from "@/lib/genie/agent";
import { decidePlaceOrder } from "@/lib/genie/gate";
import { buttonTurn, matchesCart, pendingPreview, summaryIn, upToDate, type Preview } from "./confirmation";
import { isRoutine, toYou, userMessage } from "./user-copy";

const preview = { confirmation_id: "cnf_1", total: 272, restaurant: { restaurant_id: "R1" }, items: [{ dish_id: "D1", quantity: 1 }] } as unknown as Preview;
const first = { preview, second: false };
const cart = (quantity: number, total: number) =>
  ({ total, restaurant: { restaurant_id: "R1" }, items: quantity ? [{ dish_id: "D1", quantity }] : [] }) as unknown as CartView;
const genie = (id: string, ...outputs: unknown[]) =>
  ({ id, role: "assistant", parts: outputs.map((output) => ({ type: "dynamic-tool", state: "output-available", output })) }) as unknown as UIMessage;
const user = (id: string) => ({ id, role: "user", parts: [{ type: "text", text: "yes" }] }) as UIMessage;

describe("pendingPreview", () => {
  it("finds the summary after a cart change or a preview", () => {
    expect(pendingPreview([genie("a", { preview })])).toEqual(first);
    expect(pendingPreview([genie("a", preview)])).toEqual(first);
  });
  it("uses the earlier summary while the gate waits for a second yes", () => {
    expect(pendingPreview([genie("a", { preview }), user("u"), genie("b", { error: { code: "AWAITING_SECOND_CONFIRMATION" } })])).toEqual({ preview, second: true });
  });
  it("ignores delivery updates that arrive after the summary", () => {
    expect(pendingPreview([genie("a", { preview }), genie("status-1")])).toEqual(first);
  });
  it("is empty once the user replied or the order went through", () => {
    expect(pendingPreview([genie("a", { preview }), user("u")])).toBeNull();
    expect(pendingPreview([genie("a", { preview }), user("u"), genie("b", { order_id: "ord_1" })])).toBeNull();
  });
});

describe("summaryIn", () => {
  const step = (toolName: string, output: unknown) => ({ type: "dynamic-tool", state: "output-available", toolName, output });
  const reply = (...parts: unknown[]) => ({ id: "a", role: "assistant", parts }) as unknown as UIMessage;
  const dish = (dish_id: string) => ({ dish_id, name: dish_id, price: 100, eta_minutes: 20 });
  const search = step("search_restaurants", {
    restaurants: [
      { name: "One", is_open: true, top_dishes: [dish("D1"), dish("D2")] },
      { name: "Closed", is_open: false, top_dishes: [dish("D3")] },
      { name: "Two", is_open: true, top_dishes: [dish("D4"), dish("D5")] },
    ],
  });
  const added = step("add_to_cart", { items: [{ safe_because: ["vegetarian", "no tree_nut"] }, { safe_because: ["vegetarian"] }], preview });

  it("takes checks every dish shares, and other open dishes from the search", () => {
    const s = summaryIn(reply(search, added));
    expect(s?.checks).toEqual(["vegetarian"]);
    expect(s?.alternatives.map((a) => a.dish_id)).toEqual(["D2", "D4"]);
  });
  it("offers no swaps when the cart holds several dishes", () => {
    const two = { ...preview, items: [...preview.items, { dish_id: "D9", quantity: 1 }] };
    expect(summaryIn(reply(search, step("add_to_cart", { items: [], preview: two })))?.alternatives).toEqual([]);
  });
  it("is empty once the cart was emptied or the order placed", () => {
    expect(summaryIn(reply(added, step("add_to_cart", { items: [] })))).toBeNull();
    expect(summaryIn(reply(step("place_order", { order_id: "ord_1" })))).toBeNull();
    expect(summaryIn(reply(added, step("add_to_cart", { error: { code: "NOT_FOUND" } })))?.preview).toEqual(preview);
  });
});

describe("buttonTurn", () => {
  const cartView = { items: [{ safe_because: ["vegetarian"] }] } as unknown as CartView;
  it.each(["add_to_cart", "view_cart"] as const)("%s shows a card that still needs a yes", (tool) => {
    const turn = buttonTurn("Swap it for A from B", tool, cartView, preview);
    expect(summaryIn(turn[1])).toMatchObject({ preview: { confirmation_id: "cnf_1" }, checks: ["vegetarian"] });
    expect(pendingPreview(turn)).toMatchObject({ second: false });
    expect(decidePlaceOrder(gateEventsFromUIMessages(turn)).allowed).toBe(false);
    expect(decidePlaceOrder(gateEventsFromUIMessages([...turn, user("u")]))).toMatchObject({ allowed: true, confirmationId: "cnf_1" });
  });
});

describe("matchesCart", () => {
  it("is true only for the exact cart in the summary", () => {
    expect(matchesCart(preview, cart(1, 272))).toBe(true);
    expect(matchesCart(preview, cart(2, 544))).toBe(false);
    expect(matchesCart(preview, cart(1, 300))).toBe(false);
    expect(matchesCart(preview, cart(0, 0))).toBe(false);
  });
});

describe("upToDate", () => {
  const p = { ...preview, delivery_address: "Home", budget: 400 } as Preview;
  const c = { ...cart(1, 272), warnings: [] } as CartView;
  it("fails when the address, budget or food rules changed after the summary", () => {
    expect(upToDate(p, c, { address: "Home", budget: 400 })).toBe(true);
    expect(upToDate(p, c, { address: "Office", budget: 400 })).toBe(false);
    expect(upToDate(p, c, { address: "Home", budget: 200 })).toBe(false);
    const unsafe = { ...c, items: [{ ...c.items[0], name: "Satay" }], warnings: ["Remove unsafe items before ordering: Satay."] } as CartView;
    expect(upToDate(p, unsafe, { address: "Home", budget: 400 })).toBe(false);
  });
});

describe("user copy", () => {
  it("never shows instructions written for the model", () => {
    const text = userMessage({ code: "CART_CHANGED", message: "The cart changed after preview. Call preview_order again and re-confirm with the user." });
    expect(text).not.toMatch(/preview_order|the user/);
    expect(isRoutine("CART_CHANGED")).toBe(true);
    expect(isRoutine("ALLERGEN_CONFLICT")).toBe(false);
  });
  it("gives the reason a dish was refused", () => {
    expect(userMessage({ code: "ALLERGEN_CONFLICT", message: "", violations: [{ message: "Satay contains peanut, which the user is allergic to." }] })).toBe(
      "Satay contains peanut, which you're allergic to.",
    );
  });
  it("rewrites cart warnings", () => {
    expect(toYou("Total ₹544 is over the user's budget of ₹400.")).toBe("Total ₹544 is over your budget of ₹400.");
    expect(toYou("Delivery takes about 90 minutes. Tell the user.")).toBe("Delivery takes about 90 minutes.");
  });
});
