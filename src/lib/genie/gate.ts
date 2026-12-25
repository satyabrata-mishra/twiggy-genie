/**
 * Genie's order gate — decided in CODE, not by the model.
 *
 * The model may *ask* to call place_order whenever it likes; this gate decides
 * whether that call is allowed, from the conversation itself:
 *
 *  1. There must be a preview_order result in the conversation. The gate itself supplies
 *     the latest preview's confirmation_id, so an id the model made up is never used.
 *  2. The user's reply to that preview must be an explicit "yes". Any other message in
 *     between (an edit, a question, a new idea) means the summary must be shown again.
 *  3. If the total is above ₹2,000 or above the user's budget, the user must have
 *     confirmed TWICE after the preview ("asks again"), so Genie has to restate
 *     the amount and get a second yes.
 *
 * A model that previews and places in the same turn, or treats "hmm, ok but
 * cheaper?" as consent, is blocked. Only when the gate passes does Genie set the
 * server's acknowledge_* flags — the model never sets them itself.
 */

import type { UIMessage } from "ai";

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
    }
  /** Genie tried to cancel and was told to ask the user first. */
  | { kind: "cancel_asked" };

export type GateDecision =
  | { allowed: true; confirmationId: string; acknowledgeHighValue: boolean; acknowledgeOverBudget: boolean }
  | { allowed: false; code: "NO_PREVIEW" | "AWAITING_USER_CONFIRMATION" | "AWAITING_SECOND_CONFIRMATION"; message: string };

const YES =
  /^(yes|yeah|yea|yep|yup|y|sure|ok|okay|k|confirm|confirmed|go ahead|go for it|place it|place the order|place order|order it|do it|please do|proceed|sounds good|perfect|correct|haan|han|haa|ha|ji|ji haan|haan ji|theek hai|thik hai|thik h|chalo|kar do|order kar do|bilkul|done)\b/i;
/**
 * Everything a yes may contain. One word outside this list and it isn't a yes: "ok, does this have
 * peanuts?" and "yes, check dairy" once counted, and could have placed an order. When in doubt
 * Genie asks again, which costs the user one tap.
 */
const YES_WORDS = new Set(
  ("yes yeah yea yep yup y sure ok okay k confirm confirmed go ahead for it place the this that that's my order do please proceed sounds looks good great perfect correct right fine is " +
    "over budget amount total i am i'm im want to now thanks thank you genie absolutely definitely of course send book done continue and " +
    "haan han haa ha ji theek thik hai h chalo kar karo kardo do de dijiye bilkul bhai yaar mangwa mangao bhej").split(" "),
);
/**
 * Questions made only of those words, since speech-to-text often leaves out the "?": "is that right",
 * "am I over budget", "do I confirm". "That's right" and "₹300 is fine" say it the other way round.
 */
const ASKS = /(?<!\b(?:that|this|it|total|amount|budget|order) |₹ )\bis\b|(?<!\bi )\bam\b|\bdo i\b|\bover (?:the |my )?budget\b(?! is (?:fine|ok|okay|good|right)\b)/;
const normal = (t: string) => t.toLowerCase().replace(/[’‘]/g, "'").replace(/₹\s?\d[\d,]*/g, "₹").replace(/[\s,.!–—-]+/g, " ").replace(/\b(?:that's all|all (?:good|right|set))\b/g, "ok").trim();
const onlyYesWords = (t: string) =>
  !ASKS.test(normal(t)) && normal(t).replaceAll("₹", " ").split(/[\s,.!–—-]+/).filter(Boolean).every((w) => YES_WORDS.has(w));

/** Speech-to-text may write Hindi in Devanagari. (\b doesn't work there, so match whole words.) */
const HINDI_YES = /^(हाँ|हां|हा|जी|जी हाँ|जी हां|हाँ जी|हां जी|ठीक है|बिल्कुल|कर दो|ऑर्डर कर दो)$/;

export const userTexts = (events: GateEvent[]) => events.flatMap((e) => (e.kind === "user" ? [e.text] : []));

export function isAffirmative(text: string): boolean {
  const t = text.trim().replace(/[!.,।\s]+$/g, "");
  if (!t || t.length > 80) return false; // long messages are instructions, not a confirmation
  if (HINDI_YES.test(t)) return true;
  return YES.test(t) && onlyYesWords(t);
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

export function decidePlaceOrder(events: GateEvent[]): GateDecision {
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

  // Walk back over the unbroken run of yeses and previews of this cart. A yes counts only
  // inside that run: after "what about biryani?", a "yes" answers that question, not the
  // old preview. Re-previewing the same cart keeps earlier yeses, so "yes" can't loop.
  let runStart = -1; // the earliest preview in the run
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.kind === "preview") {
      if (e.signature !== preview.signature) break;
      runStart = i;
    } else if (e.kind === "cancel_asked" || !isAffirmative(e.text)) break; // a yes after that answers the cancel question
  }
  const yesCount = runStart < 0 ? 0 : events.slice(runStart + 1).filter((e) => e.kind === "user").length;
  if (yesCount === 0) {
    return {
      allowed: false,
      code: "AWAITING_USER_CONFIRMATION",
      message: "Call preview_order if the summary isn't in your last message. The app shows it as a card. Ask whether to place the order and wait for the user to reply yes. Do not place the order in this turn.",
    };
  }
  const needsTwo = preview.highValue || preview.overBudget;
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

type Part = { type: string; text?: string; toolName?: string; state?: string; output?: unknown };

const toolOf = (p: Part) => (p.type === "dynamic-tool" ? p.toolName : p.type.startsWith("tool-") ? p.type.slice(5) : undefined);

/** Rebuild the gate's event log (user turns + previews) from the chat history. */
export function gateEventsFromUIMessages(messages: UIMessage[]): GateEvent[] {
  const events: GateEvent[] = [];
  for (const m of messages) {
    const parts = m.parts as Part[];
    if (m.role === "user") {
      const text = parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join(" ").trim();
      if (text) events.push({ kind: "user", text });
      continue;
    }
    for (const p of parts) {
      const name = toolOf(p);
      if (p.state !== "output-available") continue;
      if (name === "cancel_order" && (p.output as { error?: { code?: string } })?.error?.code === "CANCEL_NEEDS_YES") events.push({ kind: "cancel_asked" });
      // Previews arrive from preview_order, or attached to a cart change.
      const out = name === "preview_order" ? p.output : name === "add_to_cart" ? (p.output as { preview?: unknown })?.preview : null;
      const ev = previewEvent(out);
      if (ev) events.push(ev);
    }
  }
  return events;
}

const CANCELS = /\bcancel|रद्द|कैंसिल|कैंसल/i;
const KEEP = /[?]|\b(?:no|not|don'?t|dont|never|wait|keep|nahi|nahin|mat|ruko)\b|नहीं|मत|रुको/i;
/** "Don't cancel my order" and "can I cancel?" aren't requests to cancel. */
const wantsCancel = (text: string) => CANCELS.test(text) && !KEEP.test(text);
/**
 * Cancelling can't be undone, so it takes a request and then a yes. Anything unclear is refused, and
 * Genie asks. That refusal is remembered (cancel_asked), so the next yes works in any wording or language.
 */
export function cancelNeedsYes(events: GateEvent[]): boolean {
  const users = events.flatMap((e, i) => (e.kind === "user" ? [{ text: e.text.replace(/[’‘]/g, "'"), i }] : []));
  const [before, last] = [users.at(-2), users.at(-1)];
  if (!before || !last) return true;
  const asked = wantsCancel(before.text) || events.slice(before.i, last.i).some((e) => e.kind === "cancel_asked");
  const agrees = isAffirmative(last.text) || wantsCancel(last.text);
  return !(asked && agrees);
}

/** Allergens the model noticed and passed to a tool earlier in this chat. They stay on for the rest of it. */
export function avoidedSoFar(messages: UIMessage[]): string[] {
  const inputs = messages.flatMap((m) => (m.role === "assistant" ? (m.parts as { input?: { avoid_allergens?: unknown } }[]) : [])).map((p) => p.input?.avoid_allergens);
  return [...new Set(inputs.flatMap((a) => (Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : [])))].slice(0, 20);
}

/** "Under ₹300" was about the order it was said for, not the next one. */
export function sinceLastOrder(messages: UIMessage[]): UIMessage[] {
  const placed = messages.findLastIndex((m) => (m.parts as Part[]).some((p) => toolOf(p) === "place_order" && !!(p.output as { order_id?: string } | undefined)?.order_id));
  return messages.slice(placed + 1);
}
