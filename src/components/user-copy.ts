/**
 * Server messages are written for the AI model ("Call preview_order again…") and are part of the
 * MCP contract, so they stay as they are. This is what a person sees instead.
 */
export type ServerError = {
  code: string;
  message: string;
  status?: string;
  violations?: { message: string }[];
  unsafe_items?: { reasons: string[] }[];
};

const COPY: Record<string, string> = {
  CART_CHANGED: "Your cart changed, so the order needs a new summary",
  CONFIRMATION_EXPIRED: "That summary expired, so the order needs a new one",
  CONFIRMATION_INVALID: "The order needs a new summary first",
  CONFIRMATION_REQUIRED: "The order needs a new summary first",
  NO_PREVIEW: "The order needs a summary first",
  HIGH_VALUE_ACK_REQUIRED: "This is a large order, so it needs one more yes",
  OVER_BUDGET_ACK_REQUIRED: "This is over your budget, so it needs one more yes",
  CONFIRMATION_USED: "This order was already placed",
  CART_EMPTY: "Your cart is empty",
  CART_RESTAURANT_CONFLICT: "Your cart already has dishes from another restaurant",
  OUT_OF_AREA: "That restaurant doesn't deliver to your city",
  RESTAURANT_UNAVAILABLE: "That restaurant isn't available, so you choose another",
  NOT_FOUND: "Couldn't find that one",
};

/** Ordinary steps on the way to an order, not failures. */
const ROUTINE = new Set([
  "CART_RESTAURANT_CONFLICT",
  "CART_CHANGED",
  "CONFIRMATION_EXPIRED",
  "CONFIRMATION_INVALID",
  "CONFIRMATION_REQUIRED",
  "NO_PREVIEW",
  "HIGH_VALUE_ACK_REQUIRED",
  "OVER_BUDGET_ACK_REQUIRED",
  "RESTAURANT_UNAVAILABLE",
]);
export const isRoutine = (code: string) => code.startsWith("AWAITING") || ROUTINE.has(code);

/** "which the user is allergic to" → "which you're allergic to" */
export const toYou = (text: string) =>
  text
    .replace(/\s*Tell the user\./g, "")
    .replaceAll("the user's", "your")
    .replaceAll("the user is", "you're")
    .replaceAll("the user must", "you must");

/** Null when there is no better wording than the caller's own. */
export function userMessage(e: ServerError): string | null {
  if (e.code.startsWith("AWAITING")) return "Held the order until you confirm";
  if (e.code === "DIET_CONFLICT" || e.code === "ALLERGEN_CONFLICT") {
    const reasons = e.violations?.map((v) => v.message) ?? e.unsafe_items?.flatMap((u) => u.reasons) ?? [];
    return reasons.length ? toYou(reasons.join(" ")) : "That dish doesn't fit your diet or allergies";
  }
  if (e.code === "RESTAURANT_CLOSED") return e.message;
  if (e.code === "CANNOT_CANCEL") return e.status === "CANCELLED" ? "This order is already cancelled" : "It's too late to cancel this order";
  return COPY[e.code] ?? null;
}
