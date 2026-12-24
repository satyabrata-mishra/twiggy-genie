import { withoutThinking } from "@/lib/genie/thinking";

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

export const LOGGED_OUT = "You've been logged out. Log in to carry on with this chat.";

const COPY: Record<string, string> = {
  UNAUTHORIZED: LOGGED_OUT,
  CART_CHANGED: "Your cart changed, so the order needs a new summary",
  CONFIRMATION_EXPIRED: "That summary expired, so the order needs a new one",
  CONFIRMATION_INVALID: "The order needs a new summary first",
  CONFIRMATION_REQUIRED: "The order needs a new summary first",
  NO_PREVIEW: "The order needs a summary first",
  HIGH_VALUE_ACK_REQUIRED: "This is a large order, so it needs one more yes",
  OVER_BUDGET_ACK_REQUIRED: "This is over your budget, so it needs one more yes",
  CONFIRMATION_USED: "This order was already placed",
  CANCEL_NEEDS_YES: "Cancelling can't be undone, so it needs your yes",
  SWAP_ADD_FIRST: "The new dish goes in before the old one comes out",
  SWAP_DOESNT_FIT: "That dish doesn't fit the swap, so Genie picks another",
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
  "CANCEL_NEEDS_YES",
  "SWAP_ADD_FIRST",
  "SWAP_DOESNT_FIT",
]);
export const isRoutine = (code: string) => code.startsWith("AWAITING") || ROUTINE.has(code);

/** "which the user is allergic to" → "which you're allergic to" */
export const toYou = (text: string) =>
  text
    .replace(/\s*Tell the user(?: before they confirm)?\./g, "")
    .replace(/^(.+) is in (.+), not (.+)\. Delivery takes about \d+ minutes\.$/, "$1 is in $2 and doesn't deliver to $3.")
    .replace(/^Total is above (₹\d+); the user must confirm this amount explicitly\.$/, "This order is above $1, so Genie will ask you to confirm it twice.")
    .replaceAll("the user's", "your")
    .replaceAll("the user is", "you're")
    .replaceAll("the user must", "you must");

const ID = "`?(?:D\\d{4}|R\\d{3}|cnf_[\\w-]+)`?";
const ID_PATTERNS = [
  new RegExp(`\\s*[([]\\s*(?:dish |restaurant )?(?:id)?:?\\s*${ID}\\s*[)\\]]`, "gi"), // "Masala Dosa (D2118)"
  new RegExp(`(?:\\*\\*${ID}\\*\\*|(?<!\\w)${ID})\\s*[:–—-]\\s+`, "g"), // "D2118: Masala Dosa"
  new RegExp(`\\s+${ID}(?!\\w)`, "g"), // "Masala Dosa D2118"
  /\s*[([](?:[DR]\d{0,4})?$/, // one that is still being written
];

/** Genie is told not to write dish ids, but sometimes does. They mean nothing to a person. */
export const withoutIds = (text: string) => ID_PATTERNS.reduce((t, p) => t.replace(p, ""), text);

const LETTERS: Record<string, string> = { क: "k", ग: "g", च: "ch", ज: "j", ट: "t", ड: "d", त: "t", द: "d", न: "n", प: "p", फ: "f", ब: "b", म: "m", र: "r", ल: "l", व: "v", श: "sh", स: "s", ह: "h" };

/** Genie's words as a person should see them: no thinking, no ids, and no English word that starts with one Hindi letter ("पrawn"). */
export const tidyReply = (text: string) => withoutIds(withoutThinking(text)).replace(/(?<![\u0900-\u097F])([\u0915-\u0939])(?=[a-z]{2})/g, (c) => LETTERS[c] ?? c);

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
