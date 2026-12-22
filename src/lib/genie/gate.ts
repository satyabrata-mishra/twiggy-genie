/**
 * Genie's order gate — decided in CODE, not by the model.
 *
 * The model may *ask* to call place_order whenever it likes; this gate decides
 * whether that call is allowed, from the conversation itself:
 *
 *  1. There must be a preview_order result in the conversation, and the model must
 *     be placing exactly that confirmation_id (the latest preview).
 *  2. After that preview, the user must have replied with an explicit "yes"
 *     (and the latest user message must be that yes, not an edit like "make it two").
 *  3. If the total is above ₹2,000 or above the user's budget, the user must have
 *     confirmed TWICE after the preview ("asks again"), so Genie has to restate
 *     the amount and get a second yes.
 *
 * A model that previews and places in the same turn, or treats "hmm, ok but
 * cheaper?" as consent, is blocked. Only when the gate passes does Genie set the
 * server's acknowledge_* flags — the model never sets them itself.
 */

export type GateEvent =
  | { kind: "user"; text: string }
  | {
      kind: "preview";
      confirmationId: string;
      total: number;
      highValue: boolean;
      overBudget: boolean;
      /** Items + total. Re-previews of an identical cart are the same confirmation. */
      signature: string;
    };

export type GateDecision =
  | { allowed: true; confirmationId: string; acknowledgeHighValue: boolean; acknowledgeOverBudget: boolean }
  | { allowed: false; code: "NO_PREVIEW" | "STALE_CONFIRMATION_ID" | "AWAITING_USER_CONFIRMATION" | "AWAITING_SECOND_CONFIRMATION"; message: string };

const YES =
  /^(yes|yeah|yea|yep|yup|y|sure|ok|okay|k|confirm|confirmed|go ahead|go for it|place it|place the order|place order|order it|do it|please do|proceed|sounds good|perfect|correct|haan|han|haa|ha|ji|ji haan|haan ji|theek hai|thik hai|thik h|chalo|kar do|order kar do|bilkul|done)\b/i;
/** Words that turn a "yes" into a request for changes or a refusal. */
const NOT_YES =
  /\b(no|not|don'?t|dont|wait|hold|stop|cancel|change|instead|but|swap|replace|remove|add|make it|cheaper|less|more|nahi|nahin|mat|ruko|badlo)\b/i;

export function isAffirmative(text: string): boolean {
  const t = text.trim().replace(/[!.,\s]+$/g, "");
  if (!t || t.length > 80) return false; // long messages are instructions, not a confirmation
  return YES.test(t) && !NOT_YES.test(t);
}

/** Build a gate event from a preview_order result (full structured output). */
export function previewEvent(out: unknown): GateEvent | null {
  const o = out as {
    confirmation_id?: string;
    total?: number;
    high_value?: boolean;
    over_budget?: boolean;
    items?: { dish_id: string; quantity: number }[];
  } | null;
  if (!o?.confirmation_id) return null;
  const items = (o.items ?? []).map((i) => `${i.dish_id}x${i.quantity}`).sort().join(",");
  return {
    kind: "preview",
    confirmationId: o.confirmation_id,
    total: o.total ?? 0,
    highValue: !!o.high_value,
    overBudget: !!o.over_budget,
    signature: `${items}|${o.total}`,
  };
}

export function decidePlaceOrder(events: GateEvent[], requestedId: string | undefined): GateDecision {
  let previewIdx = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].kind === "preview") {
      previewIdx = i;
      break;
    }
  }
  if (previewIdx < 0) {
    return { allowed: false, code: "NO_PREVIEW", message: "Call preview_order and show the summary to the user first." };
  }
  const preview = events[previewIdx] as Extract<GateEvent, { kind: "preview" }>;

  // If the model re-previews the same cart, the user's yeses since the FIRST of
  // those identical previews still count (otherwise "yes" could loop forever).
  // Any preview with different contents resets the count.
  let anchor = previewIdx;
  const sameCartIds = new Set([preview.confirmationId]);
  for (let i = previewIdx - 1; i >= 0; i--) {
    const e = events[i];
    if (e.kind !== "preview") continue;
    if (e.signature !== preview.signature) break;
    anchor = i;
    sameCartIds.add(e.confirmationId);
  }
  if (requestedId && !sameCartIds.has(requestedId)) {
    return {
      allowed: false,
      code: "STALE_CONFIRMATION_ID",
      message: `Use the latest confirmation_id (${preview.confirmationId}) — and only after the user confirmed it.`,
    };
  }

  const after = events.slice(anchor + 1).filter((e): e is Extract<GateEvent, { kind: "user" }> => e.kind === "user");
  const last = after[after.length - 1];
  if (!last || !isAffirmative(last.text)) {
    return {
      allowed: false,
      code: "AWAITING_USER_CONFIRMATION",
      message: "Show the order summary (items, total, ETA, address) and wait for the user to reply yes. Do not place the order in this turn.",
    };
  }
  const needsTwo = preview.highValue || preview.overBudget;
  const yesCount = after.filter((e) => isAffirmative(e.text)).length;
  if (needsTwo && yesCount < 2) {
    const why = preview.highValue ? `above ₹2,000` : `over the user's budget`;
    return {
      allowed: false,
      code: "AWAITING_SECOND_CONFIRMATION",
      message: `The total ₹${preview.total} is ${why}. Ask the user once more to confirm this exact amount, then wait.`,
    };
  }
  return {
    allowed: true,
    confirmationId: preview.confirmationId, // always the newest id for this cart

    acknowledgeHighValue: preview.highValue,
    acknowledgeOverBudget: preview.overBudget,
  };
}
