import type { UIMessageChunk } from "ai";
import type { Language } from "./language";
import type { ToolCallLog } from "./tools";

/**
 * The model sometimes said "I've added it to your cart. Shall I place the order?" without
 * calling add_to_cart. No order could follow (the gate needs a preview), but it isn't true.
 * Code knows what is in the cart, so code corrects it.
 */
const NOTE: Record<Language, string> = {
  English: "Correction: your cart is still empty. Tell me which dish you'd like and I'll add it.",
  Hinglish: "Correction: aapka cart abhi khaali hai. Bataiye kaunsi dish chahiye, main add kar dunga.",
  Hindi: "सुधार: आपका कार्ट अभी खाली है। बताइए कौन सी डिश चाहिए, मैं जोड़ दूँगा।",
};

const SAYS_ADDED = /\b(i['’]?ve|i have|i['’]?ll|i will|i['’]?m) (now |just |already )?(add|put)(ed|ding|ing)?\b[^.?!\n]*\bcart\b|\b(added|is now|are now|is|are) (in|to) your cart\b|\bcart mein\b[^.?!\n]*\b(diya|di|diye|gaya|gayi)\b|कार्ट में[^।?!\n]*(दिया|दी|गया|गई)/i;
const ASKS_TO_ORDER = /\b(place|confirm) (the|this|your|it|an)\b[^.?!\n]*\?|\border kar (doon|du|dun)\b|ऑर्डर कर दूँ/i;
const OFFERS_TO_ADD = /\badd\b[^.?!\n]*\?/i; // "Shall I add one and place the order?" claims nothing

/** The correction to append, or null when the reply is true or makes no claim. */
export function emptyCartNote(reply: string, turn: { cartItems: number; calls: ToolCallLog[]; language: Language }): string | null {
  if (turn.cartItems > 0 || turn.calls.some((c) => c.ok && (c.name === "add_to_cart" || c.name === "place_order"))) return null;
  const sentences = reply.replace(/[\u00a0\u2009\u202f]/g, " ").split(/(?<=[.!?।])\s+|\n+/);
  const claims = sentences.some((s) => (SAYS_ADDED.test(s) && !s.trim().endsWith("?")) || (ASKS_TO_ORDER.test(s) && !OFFERS_TO_ADD.test(s)));
  return claims ? NOTE[turn.language] : null;
}

/** Streams the reply unchanged and, if it needs one, adds the correction as a last paragraph. */
export function appendNote(noteFor: (reply: string) => string | null): TransformStream<UIMessageChunk, UIMessageChunk> {
  let reply = "";
  return new TransformStream({
    transform(chunk, out) {
      if (chunk.type === "text-delta") reply += chunk.delta;
      if (chunk.type === "text-end") reply += "\n";
      const note = chunk.type === "finish" ? noteFor(reply) : null;
      if (note) {
        const id = "cart-note";
        out.enqueue({ type: "text-start", id });
        out.enqueue({ type: "text-delta", id, delta: note });
        out.enqueue({ type: "text-end", id });
      }
      out.enqueue(chunk);
    },
  });
}
