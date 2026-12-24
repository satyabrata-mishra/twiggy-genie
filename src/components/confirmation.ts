import type { UIMessage } from "ai";
import type { CartView } from "@/lib/commerce/cart";
import type { DishView } from "@/lib/commerce/catalogue";
import type { previewOrder } from "@/lib/commerce/orders";
import { decidePlaceOrder, gateEventsFromUIMessages } from "@/lib/genie/gate";
import type { ToolPart } from "./tool-trace";

export type Preview = Awaited<ReturnType<typeof previewOrder>>;
/** `second`: the gate already took one yes and needs another for this amount. */
export type Pending = { preview: Preview; second: boolean };
export type Alternative = Pick<DishView, "dish_id" | "name" | "price" | "eta_minutes"> & { restaurant: string };
/** An order summary as the chat shows it. Everything comes from tool results, not from the model's text. */
export type Summary = { preview: Preview; checks: string[]; alternatives: Alternative[] };

export const finishedTools = (m: UIMessage) => (m.parts as ToolPart[]).filter((p) => p.type === "dynamic-tool" && p.state === "output-available");

/** Delivery updates pushed by the server, shown in the chat as messages. */
export const isStatusUpdate = (m: UIMessage) => m.id.startsWith("status-");

function previewIn(output: unknown): Preview | null {
  const o = output as (Partial<Preview> & { preview?: Partial<Preview> }) | undefined;
  if (o?.confirmation_id) return o as Preview;
  return o?.preview?.confirmation_id ? (o.preview as Preview) : null;
}

/** The order summary Genie is waiting for a yes on, or null when nothing is waiting. */
export function pendingPreview(all: UIMessage[]): Pending | null {
  const chat = all.filter((m) => !isStatusUpdate(m));
  const last = chat.at(-1);
  if (last?.role !== "assistant") return null;
  const output = finishedTools(last).at(-1)?.output;
  const direct = previewIn(output);
  if (direct) {
    // Genie may show the summary again after the first yes. The gate still counts that yes, so
    // ask the gate what one more would do rather than going by which tool Genie called.
    const placesNext = decidePlaceOrder([...gateEventsFromUIMessages(chat), { kind: "user", text: "yes" }]).allowed;
    return { preview: direct, second: placesNext && !!(direct.high_value || direct.over_budget) };
  }
  // The gate held the order: the summary is an earlier one.
  const code = (output as { error?: { code: string } } | undefined)?.error?.code;
  if (!code?.startsWith("AWAITING")) return null;
  const preview = chat.flatMap(finishedTools).map((p) => previewIn(p.output)).filter((p) => p !== null).at(-1);
  return preview ? { preview, second: code === "AWAITING_SECOND_CONFIRMATION" } : null;
}

/**
 * A message that never got its reply, or a reply the user stopped (`stoppedId`). `retry` is false once
 * the reply changed the cart or placed an order: asking again could do it twice.
 */
export function unfinished(all: UIMessage[], stoppedId: string | null): { retry: boolean } | null {
  const last = all.filter((m) => !isStatusUpdate(m)).at(-1);
  if (!last) return null;
  const empty = last.role === "user" || !last.parts.some((p) => p.type === "dynamic-tool" || (p.type === "text" && p.text));
  if (!empty && last.id !== stoppedId) return null;
  const did = last.role === "assistant" && (last.parts as ToolPart[]).some((p) => p.type === "dynamic-tool" && (p.toolName === "add_to_cart" || p.toolName === "place_order"));
  return { retry: !did };
}

/** A reply that was cut short keeps its whole sentences, not the half-written one. */
export const withoutHalfSentence = (m: UIMessage): UIMessage => ({
  ...m,
  parts: m.parts.map((p) => (p.type === "text" && p.state === "streaming" ? { ...p, text: p.text.replace(/[^.!?।\n]*$/, ""), state: "done" as const } : p)),
});

/** True while a tool is still running, so the order on screen may be about to change. */
export const toolRunning = (m: UIMessage | undefined) => !!m && (m.parts as ToolPart[]).some((p) => p.type === "dynamic-tool" && p.state.startsWith("input-"));

/**
 * The yes button, and the message a tap sends. When the gate will ask again, the first button
 * must not promise to place the order. Every message has to read as a yes to the gate.
 */
export function yesTo({ preview: p, second }: Pending): { label: string; says: string } {
  if (!second) return p.high_value || p.over_budget ? { label: `Continue · ₹${p.total}`, says: "Yes, continue" } : { label: `Yes, place it · ₹${p.total}`, says: "Yes, place it" };
  // Same order as the gate: the large-order rule is the one it asks about first.
  const words = p.high_value ? `Yes, ₹${p.total} is right` : `Yes, ₹${p.total - p.budget} over budget is fine`;
  return { label: words, says: words };
}

/** What to know before a swap: the same quantity of the other dish may go over budget. */
export function swapCost(p: Pick<Preview, "budget" | "items" | "delivery_fee">, to: { price: number }): string | null {
  const over = to.price * (p.items[0]?.quantity ?? 1) + p.delivery_fee - p.budget;
  return over > 0 ? `₹${over} over your ₹${p.budget} budget` : null;
}

const lines = (items: { dish_id: string; quantity: number }[]) => items.map((i) => `${i.dish_id}x${i.quantity}`).sort().join();

/** False once the cart was edited after the summary. The server refuses such an order too. */
export const matchesCart = (p: Pick<Preview, "total" | "items"> & { restaurant: { restaurant_id: string } }, cart: CartView) =>
  p.total === cart.total && p.restaurant.restaurant_id === cart.restaurant?.restaurant_id && lines(p.items) === lines(cart.items);

/** Dishes in the cart that a profile change has made off-limits. The server names them in one warning. */
export function brokenItems(cart: CartView | null) {
  const warning = cart?.warnings.find((w) => w.startsWith("Remove unsafe items"));
  return warning ? cart!.items.filter((i) => warning.includes(i.name)) : [];
}

/** The cart is from a restaurant in another city, for example after the user moved. MCP clients may order that; people can't want it. */
export const outOfArea = (cart: CartView | null) => !!cart?.warnings.some((w) => /^.+ is in .+, not .+\. Delivery takes about/.test(w));

/** A summary may use a lower budget than the profile: "under ₹300" said in the chat. False once the cart or the profile no longer agrees with the summary, so nobody confirms old details. */
export const upToDate = (p: Preview, cart: CartView, profile: { address: string; budget: number }) =>
  matchesCart(p, cart) && p.delivery_address === profile.address && p.budget <= profile.budget && !brokenItems(cart).length && !outOfArea(cart);

/** Diet and allergy checks that hold for every dish in the cart. */
export const sharedChecks = (items: { safe_because: string[] }[]) =>
  (items[0]?.safe_because ?? []).filter((r) => items.every((i) => i.safe_because.includes(r))).map((r) => r.replace("_", " "));

type SearchOutput = { restaurants?: { name: string; cuisine: string; is_open: boolean; top_dishes: DishView[] }[] };

/**
 * Up to two other dishes from the search behind this pick, from different restaurants when possible.
 * A dessert is never offered in place of a meal, or a meal in place of a dessert.
 */
function alternativesTo(preview: Preview, search: SearchOutput | null): Alternative[] {
  if (!search?.restaurants || preview.items.length !== 1) return [];
  const chosen = preview.items[0];
  const isDessert = (r?: { cuisine: string }) => r?.cuisine === "Desserts";
  const from = search.restaurants.find((r) => r.name === preview.restaurant.name);
  const byRestaurant = search.restaurants
    .filter((r) => r.is_open && (!from || isDessert(r) === isDessert(from)))
    .map((r) => r.top_dishes.filter((d) => d.dish_id !== chosen.dish_id).map((d) => ({ dish_id: d.dish_id, name: d.name, price: d.price, eta_minutes: d.eta_minutes, restaurant: r.name })));
  const all = [...byRestaurant.flatMap((d) => d.slice(0, 1)), ...byRestaurant.flatMap((d) => d.slice(1))];
  // Two different dishes if there are any. The same dish from elsewhere comes after them.
  const different = all.filter((d, i) => all.findIndex((x) => x.name === d.name) === i);
  return [...different, ...all.filter((d) => !different.includes(d))].slice(0, 2);
}

/** The order summary one reply ended with, or null. */
export function summaryIn(m: UIMessage): Summary | null {
  let preview: Preview | null = null;
  let checks: string[] = [];
  let search: SearchOutput | null = null;
  for (const p of finishedTools(m)) {
    if (p.toolName === "search_restaurants") search = p.output as SearchOutput;
    const cart = p.output as Partial<CartView>;
    if ((p.toolName === "add_to_cart" || p.toolName === "view_cart") && cart.items) checks = sharedChecks(cart.items);
    const found = previewIn(p.output);
    if (found) preview = found; else if (p.toolName === "add_to_cart" && !(p.output as { error?: unknown }).error) preview = null; // the cart was emptied
    else if (p.toolName === "place_order" && (p.output as { order_id?: string }).order_id) preview = null;
  }
  return preview && { preview, checks, alternatives: alternativesTo(preview, search) };
}

/** A button press and its result, in the same shape as a turn that went through the model. */
export function buttonTurn(text: string, tool: "add_to_cart" | "view_cart", cart: CartView, preview: Preview): UIMessage[] {
  const id = preview.confirmation_id;
  const step = (toolName: string, output: unknown) => ({ type: "dynamic-tool" as const, toolCallId: `${toolName}_${id}`, toolName, state: "output-available" as const, input: {}, output });
  return [
    { id: `ask-${id}`, role: "user", parts: [{ type: "text", text }] },
    { id: `card-${id}`, role: "assistant", parts: tool === "add_to_cart" ? [step(tool, { ...cart, preview })] : [step(tool, cart), step("preview_order", preview)] },
  ];
}

/** Read aloud before Genie's own words, which no longer repeat the amounts. */
export const spokenSummary = (p: Preview) => `${p.items.map((i) => `${i.name} × ${i.quantity}`).join(", ")}. ₹${p.total}, ${p.eta_minutes} minutes`;
