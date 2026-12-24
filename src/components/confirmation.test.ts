import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import type { CartView } from "@/lib/commerce/cart";
import { decidePlaceOrder, gateEventsFromUIMessages, isAffirmative } from "@/lib/genie/gate";
import { buttonTurn, matchesCart, pendingPreview, type Preview, summaryIn, swapCost, toolRunning, outOfArea, unfinished, upToDate, withoutHalfSentence, yesTo } from "./confirmation";
import { chatError, OFFLINE } from "./api";
import { isRoutine, tidyReply, toYou, userMessage, withoutIds } from "./user-copy";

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
  it("knows the next yes places the order, even if Genie showed the summary again", () => {
    const over = { ...preview, over_budget: true } as Preview;
    const shown = (id: string, confirmation_id: string) =>
      ({ id, role: "assistant", parts: [{ type: "dynamic-tool", state: "output-available", toolName: "preview_order", output: { ...over, confirmation_id } }] }) as unknown as UIMessage;
    expect(pendingPreview([shown("a", "cnf_1")])?.second).toBe(false);
    expect(pendingPreview([shown("a", "cnf_1"), user("u"), shown("b", "cnf_2")])?.second).toBe(true);
    const no = { id: "n", role: "user", parts: [{ type: "text", text: "what about biryani?" }] } as UIMessage;
    expect(pendingPreview([shown("a", "cnf_1"), user("u"), no, shown("b", "cnf_2")])?.second).toBe(false);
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
  it("never swaps a meal for a dessert, or a dessert for a meal", () => {
    const mixed = step("search_restaurants", {
      restaurants: [
        { name: "Dosa Place", cuisine: "South Indian", is_open: true, top_dishes: [dish("D1")] },
        { name: "Sweet Place", cuisine: "Desserts", is_open: true, top_dishes: [dish("D2"), dish("D3")] },
        { name: "Wok Place", cuisine: "Chinese", is_open: true, top_dishes: [dish("D4")] },
      ],
    });
    const swapsFor = (dish_id: string, name: string) =>
      summaryIn(reply(mixed, step("add_to_cart", { items: [], preview: { ...preview, restaurant: { name }, items: [{ dish_id, quantity: 1 }] } })))?.alternatives.map((a) => a.dish_id);
    expect(swapsFor("D1", "Dosa Place")).toEqual(["D4"]);
    expect(swapsFor("D2", "Sweet Place")).toEqual(["D3"]);
  });
  it("offers two different dishes before the same one from elsewhere", () => {
    const named = (dish_id: string, name: string) => ({ ...dish(dish_id), name });
    const swaps = (last: object[]) =>
      summaryIn(reply(step("search_restaurants", { restaurants: [{ name: "One", is_open: true, top_dishes: [named("D7", "Vada")] }, { name: "Two", is_open: true, top_dishes: [named("D8", "Vada"), ...last] }] }), added))?.alternatives.map((a) => a.dish_id);
    expect(swaps([named("D9", "Upma")])).toEqual(["D7", "D9"]);
    expect(swaps([])).toEqual(["D7", "D8"]);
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
  it("says a restaurant in another city can't deliver, without the days it would take", () => {
    const warning = "Dragon Point 62 is in Mumbai, not Delhi. Delivery takes about 3456 minutes. Tell the user.";
    expect(toYou(warning)).toBe("Dragon Point 62 is in Mumbai and doesn't deliver to Delhi.");
    expect(outOfArea({ warnings: [warning] } as unknown as CartView)).toBe(true);
    expect(outOfArea({ warnings: ["Total ₹544 is over the user's budget of ₹400."] } as unknown as CartView)).toBe(false);
  });
  it("shows the answer, not the thinking before it", () => {
    expect(tidyReply("Dosa. Order kar doon?\n\n</think>\n\nDosa. Order kar doon?")).toBe("Dosa. Order kar doon?");
    expect(tidyReply("<think>They want dosa</think>\nHere you go")).toBe("Here you go");
    expect(tidyReply("<think>They want do")).toBe("");
    expect(tidyReply("Here you go\n</thi")).toBe("Here you go\n");
    expect(tidyReply("Here you go\n</think>")).toBe("Here you go\n"); // nothing follows: this was the answer
    expect(tidyReply("I think 5 < 6 is fine")).toBe("I think 5 < 6 is fine");
  });
  it("rewrites cart warnings", () => {
    expect(toYou("Total ₹544 is over the user's budget of ₹400.")).toBe("Total ₹544 is over your budget of ₹400.");
    expect(toYou("Total is above ₹2000; the user must confirm this amount explicitly.")).toBe("This order is above ₹2000, so Genie will ask you to confirm it twice.");
    expect(toYou("Delivery takes about 90 minutes. Tell the user.")).toBe("Delivery takes about 90 minutes.");
  });
});

describe("answering the card while Genie is still writing", () => {
  const message = (parts: unknown[]) => ({ id: "a", role: "assistant", parts }) as unknown as UIMessage;
  it("waits for a tool that is still running", () => {
    const tool = (state: string) => message([{ type: "dynamic-tool", toolName: "add_to_cart", state }]);
    expect(["input-streaming", "input-available", "output-available"].map((s) => toolRunning(tool(s)))).toEqual([true, true, false]);
  });
  it("drops only the half-written sentence", () => {
    const text = (t: string, state: string) => withoutHalfSentence(message([{ type: "text", text: t, state }])).parts[0];
    expect(text("**Kadai Pane", "streaming")).toMatchObject({ text: "" });
    expect(text("A rich curry. Shall I pl", "streaming")).toMatchObject({ text: "A rich curry." });
    expect(text("No full stop", "done")).toMatchObject({ text: "No full stop" });
  });
});

describe("yesTo", () => {
  const order = (total: number, budget: number) => ({ ...preview, total, budget, over_budget: total > budget, high_value: total > 2000 }) as Preview;
  it("only promises to place the order when that yes places it", () => {
    expect(yesTo({ preview: order(272, 400), second: false }).label).toBe("Yes, place it · ₹272");
    expect(yesTo({ preview: order(544, 400), second: false }).label).toBe("Continue · ₹544");
    expect(yesTo({ preview: order(2401, 5000), second: false }).label).toBe("Continue · ₹2401");
  });
  it("sends the words on the second button, and the gate takes every message as a yes", () => {
    const second = [order(544, 400), order(2401, 5000)].map((p) => yesTo({ preview: p, second: true }));
    expect(second.map((y) => y.says)).toEqual(["Yes, ₹144 over budget is fine", "Yes, ₹2401 is right"]);
    expect(second.every((y) => y.says === y.label)).toBe(true);
    for (const y of [...second, yesTo({ preview: order(272, 400), second: false }), yesTo({ preview: order(544, 400), second: false })]) expect(isAffirmative(y.says)).toBe(true);
  });
});

describe("unfinished", () => {
  const reply = (...parts: unknown[]) => ({ id: "r", role: "assistant", parts }) as unknown as UIMessage;
  const text = { type: "text", text: "Here" };
  const tool = (toolName: string) => ({ type: "dynamic-tool", toolName, state: "output-available", output: {} });
  it("notices a message without a reply, also after a reload", () => {
    expect(unfinished([user("u")], null)).toEqual({ retry: true });
    expect(unfinished([user("u"), reply()], null)).toEqual({ retry: true });
    expect(unfinished([user("u"), genie("status-1")], null)).toEqual({ retry: true });
  });
  it("is quiet for a finished reply and an empty chat", () => {
    expect(unfinished([user("u"), reply(text)], null)).toBeNull();
    expect(unfinished([], "r")).toBeNull();
  });
  it("doesn't offer to repeat a stopped reply that already changed the cart", () => {
    expect(unfinished([user("u"), reply(tool("search_restaurants"), text)], "r")).toEqual({ retry: true });
    expect(unfinished([user("u"), reply(tool("add_to_cart"))], "r")).toEqual({ retry: false });
  });
});

describe("withoutIds", () => {
  it.each([
    ["I’ve added **Masala Dosa (Large) (D2118)** from Sweet Corner 85.", "I’ve added **Masala Dosa (Large)** from Sweet Corner 85."],
    ["Masala Dosa [dish id: D2118] is spicy.", "Masala Dosa is spicy."],
    ["- `D2118`: Masala Dosa", "- Masala Dosa"],
    ["- **D2118** – Masala Dosa", "- Masala Dosa"],
    ["Masala Dosa (`D2118`)", "Masala Dosa"],
    ["Masala Dosa D2118 from Dosa House 41", "Masala Dosa from Dosa House 41"],
    ["Masala Dosa (D21", "Masala Dosa"], // still arriving
  ])("hides ids: %s", (raw, shown) => expect(withoutIds(raw)).toBe(shown));
  it.each(["Masala Dosa (Large) from Dosa House 41, ₹272 (25 min).", "Paneer - spicy (level 4)", "**A** **B**", "Order ID: ord_SdRWl1mRtl0k"])("leaves alone: %s", (t) => expect(withoutIds(t)).toBe(t));
});

it("repairs an English word that starts with a Hindi letter", () => {
  expect(tidyReply("पrawn करी सुरक्षित नहीं है")).toBe("prawn करी सुरक्षित नहीं है");
  expect(tidyReply("प्रॉन करी, Fish Fry और घर")).toBe("प्रॉन करी, Fish Fry और घर");
});

describe("swapCost", () => {
  it("warns when the same quantity of the other dish goes over budget", () => {
    const p = { budget: 400, delivery_fee: 0, items: [{ quantity: 2 }] } as Preview;
    expect(swapCost(p, { price: 200 })).toBeNull();
    expect(swapCost(p, { price: 210 })).toBe("₹20 over your ₹400 budget");
  });
});

describe("chatError", () => {
  it("says so when the login has ended", () => {
    expect(chatError(new Error('{"error":{"code":"UNAUTHORIZED","message":"Sign in to chat with Genie."}}'))).toMatch(/logged out/);
  });
  it("names a lost connection, in every browser's words", () => {
    for (const m of ["Failed to fetch", "network error", "Load failed", "NetworkError when attempting to fetch resource."]) expect(chatError(new TypeError(m))).toBe(OFFLINE);
  });
  it("keeps Genie's own messages and hides everything else", () => {
    expect(chatError(new Error("Genie has hit its model limit"))).toBe("Genie has hit its model limit");
    expect(chatError(new TypeError("x is undefined"))).toMatch(/^Genie couldn't finish/);
  });
});
