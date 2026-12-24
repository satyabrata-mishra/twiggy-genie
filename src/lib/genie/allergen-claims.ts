import { CANONICAL_ALLERGENS } from "@/lib/kernel";
import { withoutSize } from "./dishes";
import type { Language } from "./language";

/**
 * Models know recipes, so they say things like "Butter Chicken contains nuts" that our menu
 * doesn't. For someone with an allergy that is worse than no answer. Code compares each such
 * sentence with the menu data and corrects the ones that don't match.
 */
type MenuDish = { name: string; allergens: readonly string[] };

const WORDS: Record<string, string> = {
  dairy: "dairy|milk|lactose", gluten: "gluten|wheat", soy: "soy|soya", peanut: "peanuts?|groundnuts?", tree_nut: "tree[ -]?nuts?|cashews?|almonds?", egg: "eggs?", shellfish: "shellfish",
};
const ANY = `${Object.values(WORDS).join("|")}|nuts`;
const LIST = `(?:${ANY})(?:(?:,? (?:and|or|aur) |, | & )(?:${ANY}))*`;
const HAS = new RegExp(`(?<!n't |not |never |doesn't |does not )\\b(?:contains?|includes?|has|have) (?:both |some |added )?(${LIST})\\b(?![ -]free)`, "g");
const FREE = [
  new RegExp(`(?<!\\bno |\\bnot |n't |\\bany )\\b(${ANY})[ -]free\\b`, "g"),
  new RegExp(`\\b(?:has|have|with|contains?) no (${LIST})\\b`, "g"),
  new RegExp(`\\b(?:doesn't|does not|don't) (?:contain|include|have) (?:any )?(${LIST})\\b`, "g"),
  // Not "can't be made without milk", which says the opposite.
  new RegExp(`(?<!(?:n't|not|never) (?:be )?(?:made|cooked|prepared|served|come) )\\b(?:without|free of|free from) (?:any )?(${LIST})\\b`, "g"),
  new RegExp(`(?<!n't |not )\\bsafe for (?:your|a|the|someone with an?) (${LIST}) (?:allergy|intolerance)\\b`, "g"),
];
/** "Nuts" may mean either kind, so it is only wrong when both are. */
const sayNuts = (text: string) => /(?<!tree )\bnuts\b/.test(text.replace(/tree-nuts/g, ""));
const named = (text: string) => CANONICAL_ALLERGENS.filter((a) => new RegExp(`\\b(?:${WORDS[a]})\\b`).test(a === "peanut" ? text : text.replace(/peanuts?/g, "")));

/** "The closest match to egg fried rice that's safe for you" is about another dish. */
const COMPARED = /\b(?:match (?:to|for)|closest to|similar to|(?:alternative|substitute|replacement|swap) (?:to|for)|instead of|in place of) (?:the |your |an? )?$/;

const NOTE: Record<Language, (dish: string, lists: string) => string> = {
  English: (d, l) => `Correction: the menu lists ${l} for ${d}.`,
  Hinglish: (d, l) => `Correction: menu ke hisaab se ${d} mein ${l} hai.`,
  Hindi: (d, l) => `सुधार: मेन्यू के हिसाब से ${d} में ${l} है।`,
};
const NOTHING: Record<Language, string> = { English: "no allergens", Hinglish: "koi allergen nahi likha", Hindi: "कोई एलर्जेन नहीं लिखा" };

export function allergenCorrection(reply: string, menu: Iterable<MenuDish>, language: Language): string | null {
  // Every size and every restaurant's version of a dish has the same allergens in our data. If that changes, skip it.
  const byName = new Map<string, { label: string; allergens: Set<string>; mixed: boolean }>();
  for (const d of menu) {
    const label = withoutSize(d.name);
    const known = byName.get(label.toLowerCase());
    if (!known) byName.set(label.toLowerCase(), { label, allergens: new Set(d.allergens), mixed: false });
    else if (known.allergens.size !== d.allergens.length || d.allergens.some((a) => !known.allergens.has(a))) known.mixed = true;
  }
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  const dishesNamed = (text: string) => {
    let rest = text;
    return names.filter((n) => (rest.includes(n) ? ((rest = rest.replaceAll(n, " ")), true) : false));
  };
  const clean = reply.toLowerCase().normalize("NFKC").replace(/[’‘]/g, "'").replace(/[*_]/g, "").replace(/[ \u00a0\u2009\u202f]+/g, " ").replace(/[\u2010\u2011]/g, "-");
  const whole = dishesNamed(clean);

  const notes = new Set<string>();
  for (const sentence of clean.split(/(?<=[.!?।])\s+|\n+/)) {
    if (sentence.trim().endsWith("?")) continue;
    let dishes = dishesNamed(sentence);
    if (!dishes.length && /^\W*(?:it|it's|this)\b/.test(sentence)) dishes = whole; // "I picked X. It's dairy-free."
    if (dishes.length !== 1) continue; // which dish is meant isn't certain
    if (COMPARED.test(sentence.slice(0, sentence.indexOf(dishes[0])))) continue;
    const dish = byName.get(dishes[0])!;
    if (dish.mixed) continue;
    const text = sentence.replaceAll(dishes[0], " ");
    const hasWords = [...text.matchAll(HAS)].map((m) => m[1]);
    const freeWords = FREE.flatMap((re) => [...text.matchAll(re)].map((m) => m[1]));
    const has = hasWords.flatMap(named);
    const free = freeWords.flatMap(named).filter((a) => !has.includes(a));
    const nutty = dish.allergens.has("peanut") || dish.allergens.has("tree_nut");
    const wrongNuts = hasWords.some(sayNuts) ? !nutty : freeWords.some(sayNuts) && nutty;
    if (wrongNuts || has.some((a) => !dish.allergens.has(a)) || free.some((a) => dish.allergens.has(a))) {
      const lists = [...dish.allergens].sort().map((a) => a.replace("_", " ")).join(", ") || NOTHING[language];
      notes.add(NOTE[language](dish.label, lists));
    }
  }
  return notes.size ? [...notes].join(" ") : null;
}
