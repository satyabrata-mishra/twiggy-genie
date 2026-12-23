/**
 * Which language to answer in, decided in code. Told only to "reply in the user's
 * language", the models understood Hinglish but usually answered in English.
 */
export type Language = "English" | "Hinglish" | "Hindi";

export const LANGUAGE_RULE: Record<Language, string> = {
  English: "English.",
  Hinglish: 'Hinglish: Hindi in Roman script mixed with everyday English words, in every reply, also after a bare "Yes, place it". Never Devanagari. This changes only the wording: still call the same tools, and ask "Order kar doon?" only after add_to_cart returned a preview. Keep dish names and numbers as they are.',
  Hindi: 'Hindi in Devanagari script, in every reply, also after a bare "Yes, place it". This changes only the wording: still call the same tools, and ask "ऑर्डर कर दूँ?" only after add_to_cart returned a preview. Keep dish names and numbers as they are.',
};

// Common Hindi words that aren't English words. "do", "me", "main" and "hot" are left out on purpose.
const HINGLISH =
  /\b(kuch|kuchh|hai|hain|chahiye|khana|khaana|mujhe|mera|meri|haan|nahi|nahin|karo|kardo|kya|kahan|kitna|kitne|jaldi|halka|teekha|tikha|accha|acha|theek|thik|bhook|aur|wala|wali|sasta|bhej|bhejo|mangwa|mangao|chalo|bhai|yaar|liye)\b/i;

/** Sent by the app's own buttons, always in English, so they say nothing about the user's language. */
const BUTTON = /^(Swap it for .+ from .+|I'll take the .+ from .+|No, don't order yet|Show me the order summary)$/;

export function replyLanguage(userMessages: string[]): Language {
  // A bare "yes" or "ok" says nothing, so fall back to the message before it.
  for (const text of userMessages.filter((t) => !BUTTON.test(t)).slice(-3).reverse()) {
    if (/[\u0900-\u097F]/.test(text)) return "Hindi";
    if (HINGLISH.test(text)) return "Hinglish";
    if (text.trim().split(/\s+/).length > 3) return "English";
  }
  return "English";
}
