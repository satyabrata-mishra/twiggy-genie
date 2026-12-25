import type { UIMessageChunk } from "ai";
import { avoiding, loadCatalogue, priceCart, viewCart, type Actor } from "@/lib/commerce";
import { allergenCorrection } from "./allergen-claims";
import { uncheckedAllergens } from "@/lib/kernel";
import type { Language } from "./language";
import { listCorrection } from "./list-claims";
import { withoutSize, type DishOption } from "./dishes";
import type { GenieTools, ToolCallLog } from "./tools";

/**
 * The model sometimes said "I've added it to your cart. Shall I place the order?" without
 * calling add_to_cart. No order could follow (the gate needs a preview), but it isn't true.
 * Code knows what is in the cart. If the reply clearly names one dish that a search returned,
 * code adds it, so the reply becomes true. Otherwise code corrects the reply.
 */
const NOTE: Record<Language, string> = {
  English: "Correction: your cart is still empty. Tell me which dish you'd like and I'll add it.",
  Hinglish: "Correction: aapka cart abhi khaali hai. Bataiye kaunsi dish chahiye, main add kar dunga.",
  Hindi: "सुधार: आपका कार्ट अभी खाली है। बताइए कौन सी डिश चाहिए, मैं जोड़ दूँगा।",
};

/** Genie offered several dishes, then asked to order. Nothing was claimed, but a yes would mean nothing. */
const WHICH: Record<Language, string> = {
  English: "Which one would you like?",
  Hinglish: "Inmein se kaunsi dish chahiye?",
  Hindi: "इनमें से कौन सी डिश चाहिए?",
};

const SAYS_ADDED = /\b(i['’]?ve|i have|i['’]?ll|i will|i['’]?m) (now |just |already )?(add|put)(ed|ding|ing)?\b[^.?!\n]*\bcart\b|\b(added|is now|are now|is|are) (in|to) your cart\b|\bcart (?:mein|me|main)\b[^.?!\n]*\b(diya|di|diye|gaya|gayi)\b|कार्ट में[^।?!\n]*(दिया|दी|गया|गई)/i;
const ASKS_TO_ORDER = /\b(place|confirm) (the|this|your|it|an)\b[^.?!\n]*\?|\border kar (doon|du|dun)\b|ऑर्डर कर दूँ/i;
const CONDITIONAL = /\b(if|once|when|let me know|tell me|which)\b[^\n]*\bi(['’]?ll| will)\b|\bi(['’]?ll| will)\b[^\n]*\b(if|once|when)\b/i; // "Tell me which one and I'll add it"
const OFFERS_TO_ADD = /\badd\b[^.?!\n]*\?/i; // "Shall I add one and place the order?" claims nothing

/** The correction to append, or null when the reply is true or makes no claim. */
export function emptyCartNote(reply: string, turn: { cartItems: number; calls: ToolCallLog[]; language: Language }): string | null {
  if (turn.cartItems > 0 || turn.calls.some((c) => c.ok && (c.name === "add_to_cart" || c.name === "place_order"))) return null;
  return claimsIn(reply) ? NOTE[turn.language] : null;
}

/** The sentences that say a dish is in the cart, or else those that ask to place the order. */
function claimsIn(reply: string): { added: boolean; sentences: string[] } | null {
  const all = reply.replace(/[\u00a0\u2009\u202f]/g, " ").split(/(?<=[.!?।])\s+|\n+/);
  const added = all.filter((s) => SAYS_ADDED.test(s) && !s.trim().endsWith("?") && !CONDITIONAL.test(s));
  if (added.length) return { added: true, sentences: added };
  const asks = all.filter((s) => ASKS_TO_ORDER.test(s) && !OFFERS_TO_ADD.test(s));
  return asks.length ? { added: false, sentences: asks } : null;
}

const plain = (s: string) => s.normalize("NFKC").replace(/[*_()]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const phrase = (s: string) => `(?<![\\p{L}\\p{N}])${plain(s).replace(/[.*+?^${}|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`;
const says = (text: string, s: string) => new RegExp(phrase(s), "u").test(text);

/** Offers of several dishes that end in "shall I place the order?", with no claim that one was added. */
export function offersSeveral(reply: string, found: GenieTools["found"]): boolean {
  if (claimsIn(reply)?.added !== false) return false;
  const text = plain(reply);
  return new Set(found.now.map((d) => plain(d.name)).filter((n) => says(text, n))).size > 1;
}

/** The one dish the reply says it added, or null if there is any doubt about which one. */
export function claimedDish(reply: string, found: GenieTools["found"]): { dish: DishOption; quantity: number } | null {
  const claim = claimsIn(reply);
  if (!claim) return null;
  // Asking to order is a weaker sign than "I've added it", so it only counts for a fresh search.
  const pool = claim.added ? [...found.now, ...found.earlier] : found.now;
  const dishes = [...new Map(pool.map((d) => [d.dish_id, d])).values()];
  const names = [...new Set(dishes.map((d) => plain(d.name)))].sort((a, b) => b.length - a.length); // "Dosa (Large)" before "Dosa"
  const whole = plain(reply);
  const said = plain(claim.sentences.join(" "));
  for (const text of [said, whole]) {
    let rest = text;
    const named = names.filter((n) => {
      if (!says(rest, n)) return false;
      rest = rest.replace(new RegExp(phrase(n), "gu"), " ");
      return true;
    });
    if (!named.length) continue; // "I've added it": look at the rest of the reply
    if (named.length > 1) return null;
    // Several restaurants may sell it. The restaurant or the price has to settle which one is meant.
    let same = dishes.filter((d) => plain(d.name) === named[0]);
    // It names a restaurant that doesn't sell exactly this: the size was left out, or something is wrong.
    const there = dishes.filter((d) => says(whole, d.restaurant));
    if (there.length && !same.some((d) => there.includes(d))) {
      same = there.filter((d) => plain(withoutSize(d.name)) === named[0] && says(whole.replaceAll(",", ""), String(d.price)));
    }
    for (const fits of [(d: DishOption) => says(said, d.restaurant), (d: DishOption) => says(whole, d.restaurant), (d: DishOption) => says(whole.replaceAll(",", ""), String(d.price))]) {
      if (same.length > 1 && same.some(fits)) same = same.filter(fits);
    }
    if (same.length !== 1) return null;
    const n = phrase(named[0]);
    const count = said.match(new RegExp(`\\b(?:add|added|put) (\\d{1,2}|two) (?:[x×] ?)?${n}|(?<![₹\\d])\\b(\\d{1,2}) ?[x×] ?${n}|${n} ?[x×] ?(\\d{1,2})\\b`, "u"));
    const quantity = count?.slice(1).find(Boolean) ?? "1";
    return { dish: same[0], quantity: quantity === "two" ? 2 : Number(quantity) };
  }
  return null;
}

type SettledCall = { toolCallId: string; /** Left out: add_to_cart. */ toolName?: "preview_order"; input: { dish_id: string; quantity: number; mode?: "set" } | { avoid_allergens?: string[] }; output: Record<string, unknown> };
/** `calls`: what code did so that the reply is true: a cart change it claimed, or the summary behind its question. */
export type Settled = { note?: string; calls?: SettledCall[] };
/** `before`: what Genie already said in this chat. */
type FinishedTurn = { actor: Actor; genie: GenieTools; cartItems: number; language: Language; before?: string };

const CLOSEST: Record<Language, (dishes: string) => string> = {
  English: (d) => `The closest dishes you can have: ${d}.`,
  Hinglish: (d) => `Aapke liye sabse milti-julti dishes: ${d}.`,
  Hindi: (d) => `आपके लिए सबसे मिलती-जुलती डिश: ${d}।`,
};
/** "I can't offer that. Something else?" isn't much help when the search did find something else. Null if the reply names one, or a restaurant. */
export function alternativesNote(reply: string, turn: Pick<FinishedTurn, "genie" | "language">): string | null {
  const { closest = [], now } = turn.genie.found;
  const text = plain(reply);
  if (!closest.length || turn.genie.calls.some((c) => c.ok && c.name === "add_to_cart") || now.some((d) => says(text, withoutSize(d.name)) || says(text, d.restaurant))) return null;
  const some = closest.filter((d, i) => closest.findIndex((x) => withoutSize(x.name) === withoutSize(d.name)) === i).slice(0, 2);
  return CLOSEST[turn.language](some.map((d) => `**${d.name}** from ${d.restaurant} (₹${d.price})`).join(", "));
}

const UNCHECKED: Record<Language, (what: string) => string> = {
  English: (w) => `Please note: our menus don't list ${w}, so I can't check any dish for it. Please ask the restaurant before you order.`,
  Hinglish: (w) => `Dhyan dein: hamare menu mein ${w} ki jaankari nahi hai, isliye main check nahi kar sakta. Order se pehle restaurant se pooch lein.`,
  Hindi: (w) => `ध्यान दें: हमारे मेन्यू में ${w} की जानकारी नहीं है, इसलिए मैं जाँच नहीं कर सकता। ऑर्डर से पहले रेस्टोरेंट से पूछ लें।`,
};
const SAYS_CANT = /can['’]?t|cannot|don['’]?t|doesn['’]?t|unable|not list|no information|nahi|नहीं/i;

/** Told once per chat, by code: the model was given this warning and sometimes left it out. */
export function uncheckedAllergyNote(reply: string, turn: Pick<FinishedTurn, "actor" | "language" | "before">): string | null {
  const sentences = `${turn.before ?? ""}\n${reply}`.toLowerCase().split(/(?<=[.!?।])\s+|\n+/);
  const untold = uncheckedAllergens(turn.actor.profile.allergens).filter((a) => !sentences.some((s) => s.includes(a) && SAYS_CANT.test(s) && !/\bsafe for\b/.test(s)));
  return untold.length ? UNCHECKED[turn.language](untold.join(", ")) : null;
}

/** Run once the reply is complete: what it says about the cart and about allergens must be true. */
export async function settleReply(reply: string, { actor, ...rest }: FinishedTurn): Promise<Settled | null> {
  // An allergy the model caught in this message counts as well, even if our patterns missed it.
  const caught = rest.genie.calls.flatMap((c) => (c.input as { avoid_allergens?: string[] | null } | undefined)?.avoid_allergens ?? []);
  const turn = { ...rest, actor: caught.length ? avoiding(actor, caught) : actor };
  const cat = await loadCatalogue();
  const wrong = allergenCorrection(reply, cat.dishes.values(), turn.language);
  const wrongOption = listCorrection(reply, { city: actor.profile.city, restaurants: cat.restaurants.values(), dishesByRestaurant: cat.dishesByRestaurant }, turn.genie.found.now, turn.language);
  let cart = turn.cartItems > 0 ? await settleRemoval(reply, turn) : await settleClaim(reply, turn);
  if (turn.cartItems > 0 && !cart?.calls?.length && !cart?.note) {
    const summary = await settleQuestion(reply, turn, caught);
    if (summary) cart = { calls: [summary] };
  }
  const aboutFood = turn.cartItems > 0 || turn.genie.calls.length > 0;
  const unchecked = aboutFood ? uncheckedAllergyNote(reply, turn) : null;
  const instead = turn.cartItems > 0 || cart?.calls?.length ? null : alternativesNote(reply, turn);
  const note = [wrong, wrongOption, cart?.note, instead, unchecked].filter(Boolean).join("\n\n");
  return note || cart?.calls?.length ? { ...cart, ...(note ? { note } : {}) } : null;
}

/**
 * "It has no peanuts. Shall I place the order?" A yes only counts after a summary, so without a new
 * one the user had to say yes twice. If the reply asks and this turn has no summary, code adds it.
 */
async function settleQuestion(reply: string, turn: FinishedTurn, avoid: string[]): Promise<SettledCall | null> {
  if (claimsIn(reply)?.added !== false || turn.genie.calls.some((c) => c.ok && ["add_to_cart", "preview_order", "place_order"].includes(c.name))) return null;
  const input = avoid.length ? { avoid_allergens: avoid } : {};
  const toolCallId = `summary_${crypto.randomUUID()}`;
  try {
    const output = (await turn.genie.tools.preview_order.execute!(input, { toolCallId, messages: [] } as never)) as Record<string, unknown>;
    return output.error ? null : { toolCallId, toolName: "preview_order", input, output };
  } catch (e) {
    console.error("[genie] could not add the summary", e);
    return null;
  }
}

/**
 * The dish goes through Genie's own add_to_cart, so every diet,
 * allergy, city and restaurant check applies, and the order still waits for the user's yes.
 */
export async function settleClaim(reply: string, turn: FinishedTurn): Promise<Settled | null> {
  const note = emptyCartNote(reply, { ...turn, calls: turn.genie.calls });
  if (!note || (await viewCart(turn.actor)).items.length) return null; // or they added something on screen meanwhile
  const claimed = claimedDish(reply, turn.genie.found);
  if (!claimed) return { note: offersSeveral(reply, turn.genie.found) ? WHICH[turn.language] : note };
  const input = { dish_id: claimed.dish.dish_id, quantity: claimed.quantity };
  const toolCallId = `claimed_${crypto.randomUUID()}`;
  try {
    const output = (await turn.genie.tools.add_to_cart.execute!(input, { toolCallId, messages: [] } as never)) as Record<string, unknown>;
    return output.error ? { note } : { calls: [{ toolCallId, input, output }] };
  } catch (e) {
    console.error("[genie] could not add the claimed dish", e);
    return { note };
  }
}

const SAYS_REMOVED =
  /(?<!(?:\b(?:be|not|never|once|if|until|when)|n['’]?t)(?: been| yet)? )\b(?:removed|taken out|took out|taken off|cleared|emptied)\b|(?<!(?:\b(?:be|not)|n['’]?t) )\b(?:taken|took) [^.?!\n]*\b(?:out|off) (?:of )?your cart\b|\bi(?:['’]?ll| will) (?:now |just )?(?:remove|take out)\b|\b(?:hata|nikal|nikaal) (?:diya|di|diye)\b|(?:हटा|निकाल) (?:दिया|दी|दिए)/i;
const SAYS_EMPTY = /\bcart is (?:now |currently )?empty\b|\bcart (?:ab |abhi )?(?:khaali|khali) (?:hai|ho gaya)\b|कार्ट (?:अब |अभी )?खाली/i;
const REMOVED_SOME = /\bremoved (?:one|\d+|ek)\b/i; // fewer of a dish, not all of it

const STILL_THERE: Record<Language, (dishes: string) => string> = {
  English: (d) => `Correction: ${d} is still in your cart. You can take it out there.`,
  Hinglish: (d) => `Correction: ${d} abhi bhi aapke cart mein hai. Aap use wahan se hata sakte hain.`,
  Hindi: (d) => `सुधार: ${d} अभी भी आपके कार्ट में है। आप उसे वहाँ से हटा सकते हैं।`,
};

/** The cart dishes a reply says are gone. `exact`: a name without its size, or "it", doesn't count. */
export function claimedGone<T extends { name: string }>(reply: string, items: T[], exact = false): T[] {
  const sentences = reply.replace(/[\u00a0\u2009\u202f]/g, " ").split(/(?<=[.!?।])\s+|\n+/).filter((s) => !s.trim().endsWith("?"));
  if (sentences.some((s) => SAYS_EMPTY.test(s) && !/\b(?:if|once|when)\b/i.test(s))) return items;
  const said = sentences.filter((s) => SAYS_REMOVED.test(s) && !REMOVED_SOME.test(s) && !CONDITIONAL.test(s)).map(plain).join("\n");
  if (!said) return [];
  const full = items.filter((i) => says(said, i.name));
  if (full.length || exact) return full;
  const named = items.filter((i) => says(said, withoutSize(i.name)));
  if (named.length) return named;
  return items.length === 1 && /\b(?:it|that|your cart|the dish)\b/.test(said) ? items : [];
}

/**
 * After "dairy gives me hives" the model said "I've removed the Dal Makhani" and never did. If the
 * user can't have the dish, code takes it out, so the reply becomes true. Any other dish stays, and code corrects the reply.
 */
async function settleRemoval(reply: string, turn: FinishedTurn): Promise<Settled | null> {
  if (turn.genie.calls.some((c) => c.ok && c.name === "place_order")) return null; // an order empties the cart too
  const { lines, unsafe } = await priceCart(turn.actor);
  // A dish changed this turn is as it should be. After a swap the new one often has the old one's name in another size.
  const changed = turn.genie.calls.filter((c) => c.ok && c.name === "add_to_cart").map((c) => (c.input as { dish_id?: string }).dish_id);
  const others = lines.map((l) => ({ dish_id: l.dish.id, name: l.dish.name })).filter((d) => !changed.includes(d.dish_id));
  const gone = claimedGone(reply, others, changed.length > 0);
  const calls: SettledCall[] = [];
  const still: string[] = [];
  for (const d of gone) {
    if (!unsafe.some((u) => u.dish_id === d.dish_id)) {
      still.push(d.name);
      continue;
    }
    const input = { dish_id: d.dish_id, quantity: 0, mode: "set" as const };
    const toolCallId = `removed_${crypto.randomUUID()}`;
    try {
      const output = (await turn.genie.tools.add_to_cart.execute!(input, { toolCallId, messages: [] } as never)) as Record<string, unknown>;
      if (output.error) throw output.error;
      calls.push({ toolCallId, input, output });
    } catch (e) {
      console.error("[genie] could not remove the dish", e);
      still.push(d.name);
    }
  }
  return gone.length ? { calls, ...(still.length ? { note: STILL_THERE[turn.language](still.join(", ")) } : {}) } : null;
}

/** Streams the reply unchanged, then adds any correction and the missing cart changes. */
export function appendSettled(settle: (reply: string) => Promise<Settled | null>): TransformStream<UIMessageChunk, UIMessageChunk> {
  let reply = "";
  let broken = false; // stopped or failed: leave the cart alone
  return new TransformStream({
    async transform(chunk, out) {
      if (chunk.type === "error" || chunk.type === "abort") broken = true;
      if (chunk.type === "text-delta") reply += chunk.delta;
      if (chunk.type === "text-end") reply += "\n";
      const settled = chunk.type === "finish" && !broken ? await settle(reply) : null;
      if (settled?.note) {
        const id = "cart-note";
        out.enqueue({ type: "text-start", id });
        out.enqueue({ type: "text-delta", id, delta: settled.note });
        out.enqueue({ type: "text-end", id });
      }
      for (const { toolCallId, toolName = "add_to_cart", input, output } of settled?.calls ?? []) {
        out.enqueue({ type: "start-step" });
        out.enqueue({ type: "tool-input-available", toolCallId, toolName, input, dynamic: true });
        out.enqueue({ type: "tool-output-available", toolCallId, output, dynamic: true });
        out.enqueue({ type: "finish-step" });
      }
      out.enqueue(chunk);
    },
  });
}
