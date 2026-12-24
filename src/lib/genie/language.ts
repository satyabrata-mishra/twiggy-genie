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

/** Written by code as soon as an order is placed. */
export const ORDER_PLACED: Record<Language, (restaurant: string, minutes: number) => string> = {
  English: (r, m) => `Your order from ${r} is placed. It should arrive in about ${m} minutes.`,
  Hinglish: (r, m) => `Order ho gaya! ${r} se aapka khana lagbhag ${m} minute mein pahunch jayega.`,
  Hindi: (r, m) => `ऑर्डर हो गया! ${r} से आपका खाना लगभग ${m} मिनट में पहुँच जाएगा।`,
};

/** Written by code as soon as an order is cancelled. */
export const ORDER_CANCELLED: Record<Language, (restaurant: string) => string> = {
  English: (r) => `Your order from ${r} is cancelled.`,
  Hinglish: (r) => `${r} wala order cancel ho gaya.`,
  Hindi: (r) => `${r} का ऑर्डर रद्द हो गया।`,
};

type CartChange = { name: string; quantity: number; price: number; /** The dish that was swapped out. */ instead: string | null; /** Set when the swap moved to another restaurant. */ from: string | null; total: number; /** The limit the total is above, if any: the user must know why Genie asks twice. */ over: string | null };
/** Written by code after "make it two" or a swap. */
export const CART_CHANGED: Record<Language, (c: CartChange) => string> = {
  English: (c) => `${c.instead ? `I've swapped **${c.instead}** for **${c.name}** (₹${c.price})${c.from ? ` from ${c.from}` : ""}.` : `That's now ${c.quantity} × **${c.name}**.`}${c.over ? ` The total is ₹${c.total}, above ${c.over === "₹2,000" ? c.over : `your ${c.over} budget`}.` : ""} Shall I place the order?`,
  Hinglish: (c) => `${c.instead ? `**${c.instead}** ki jagah ${c.from ? `${c.from} se ` : ""}**${c.name}** (₹${c.price}) rakh diya.` : `Ab ${c.quantity} × **${c.name}** ho gaya.`}${c.over ? ` Total ₹${c.total} hai, jo ${c.over === "₹2,000" ? c.over : `aapke ${c.over} budget`} se zyada hai.` : ""} Order kar doon?`,
  Hindi: (c) => `${c.instead ? `**${c.instead}** की जगह ${c.from ? `${c.from} से ` : ""}**${c.name}** (₹${c.price}) रख दिया।` : `अब ${c.quantity} × **${c.name}** हो गया।`}${c.over ? ` कुल ₹${c.total} है, जो ${c.over === "₹2,000" ? c.over : `आपके ${c.over} बजट`} से ज़्यादा है।` : ""} ऑर्डर कर दूँ?`,
};

const NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ek: 1, do: 2, teen: 3, char: 4 };
const N = `(${Object.keys(NUMBERS).join("|")}|\\d{1,2})`;
const QUANTITY = new RegExp(`^(?:(?:actually|ok|okay|yes but|no)[, ]+)*(?:please )?(?:(?:make (?:it|that)|change (?:it|that) to) ${N}|${N} kar do)(?: please| instead)?[.!]?$`, "i");
/** "Make it two" and nothing else, or null. A bare "two" may mean the second option. */
export function quantityOnly(text: string): number | null {
  const m = QUANTITY.exec(text.trim());
  const said = (m?.[1] ?? m?.[2])?.toLowerCase();
  const n = said ? (NUMBERS[said] ?? Number(said)) : 0;
  return n >= 1 && n <= 20 ? n : null;
}

/** Written by code when an order needs a second yes. A model once asked for ₹2,861 when the total was ₹2,860. */
export const SECOND_YES: Record<Language, (total: number, over: string) => string> = {
  English: (t, o) => `The total is ₹${t}, above ${o === "₹2,000" ? o : `your ${o} budget`}. Do you still want me to place this order?`,
  Hinglish: (t, o) => `Total ₹${t} hai, jo ${o === "₹2,000" ? o : `aapke ${o} budget`} se zyada hai. Phir bhi order kar doon?`,
  Hindi: (t, o) => `कुल ₹${t} है, जो ${o === "₹2,000" ? o : `आपके ${o} बजट`} से ज़्यादा है। फिर भी ऑर्डर कर दूँ?`,
};

/** What the "Not yet" button sends, and the answer. Code writes it: a backup model answered a Hinglish chat in English. */
export const NOT_YET = "No, don't order yet";
export const NOT_ORDERED: Record<Language, string> = {
  English: "Okay, I haven't placed this order. Your cart is still here. Want to change something?",
  Hinglish: "Theek hai, order nahi kiya. Aapka cart waisa hi hai. Kuch badalna hai?",
  Hindi: "ठीक है, ऑर्डर नहीं किया। आपका कार्ट वैसा ही है। कुछ बदलना है?",
};

// Common Hindi words that aren't English words. "do", "me", "main" and "hot" are left out on purpose.
const HINGLISH =
  /\b(kuch|kuchh|hai|hain|chahiye|khana|khaana|mujhe|mera|meri|haan|nahi|nahin|karo|kardo|kya|kahan|kitna|kitne|jaldi|halka|teekha|tikha|accha|acha|theek|thik|bhook|aur|wala|wali|sasta|bhej|bhejo|mangwa|mangao|chalo|bhai|yaar|liye)\b/i;

/** Sent by the app's own buttons, always in English, so they say nothing about the user's language. */
const BUTTON = /^(Swap it for .+ from .+|I'll take the .+ from .+|Yes, ₹\d+ (?:over budget is fine|is right)|No, don't order yet|Show me the order summary)$/;

// "Surprise me with something nice", "kuch bhi", "I'm hungry": food is wanted, and nothing else is said.
const ANY_FOOD = /\b(surprise|something|anything|whatever|hungry|suggest|recommend|kuch|kuchh|bhook)\b|कुछ|भूख/i;
const NO_DETAIL = new Set(
  ("surprise me with something anything whatever nice good great tasty yummy delicious to eat i im i'm am we are hungry so very really want would like id i'd " +
    "suggest recommend a an some the food dish please pls hey hi genie get give order for now today tonight can could you us my " +
    "kuch kuchh bhi accha acha achha badhiya khana khaana khane ko hai chahiye mujhe do dedo khilao bhook lagi yaar bhai " +
    "मुझे कुछ भी अच्छा बढ़िया खाना खाने को है चाहिए दो खिलाओ भूख लगी").split(" "),
);

/** Any other word (a dish, "cheap", "spicy", a number) is a detail, and Genie can act on it. */
export function wantsAnything(text: string): boolean {
  const words = text.toLowerCase().replace(/’/g, "'").split(/[\s,.!?।]+/).filter(Boolean);
  return ANY_FOOD.test(text) && words.every((w) => NO_DETAIL.has(w));
}

const ASKS = /\?|^(?:which|what|where|who|how|does|do you|is|are|can|show|list|tell me|kya|kaun|kaunsi|kahan)\b|\b(?:options|menu|available|open now)\b|कौन|क्या/i;
/** "Jain food, gluten free": food with a detail, so Genie adds the best match instead of listing dishes. */
export const wantsBestMatch = (text: string) => !!text.trim() && !wantsAnything(text) && !ASKS.test(text.trim());

export function replyLanguage(userMessages: string[]): Language {
  // A bare "yes" or "ok" says nothing, so fall back to the message before it.
  for (const text of userMessages.filter((t) => !BUTTON.test(t)).slice(-3).reverse()) {
    if (/[\u0900-\u097F]/.test(text)) return "Hindi";
    if (HINGLISH.test(text)) return "Hinglish";
    if (text.trim().split(/\s+/).length > 3) return "English";
  }
  return "English";
}
