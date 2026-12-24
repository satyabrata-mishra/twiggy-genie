import type { Diet } from "@/lib/db/schema";
import { isIngredientGroup, knownFoodWords, profileAllergens } from "./allergens";

/**
 * Food rules the user states in the chat itself: "I'm allergic to soy", "no dairy please",
 * "I'm vegetarian". Found in code, so they hold even if the model misses them. They can only
 * make the profile stricter. The profile itself doesn't change.
 */
export type StatedRules = { avoid: string[]; diet: Diet | null };

const STRICTNESS: Diet[] = ["nonveg", "eggetarian", "veg", "jain"];
export const stricterDiet = (a: Diet, b: Diet | null): Diet => (b && STRICTNESS.indexOf(b) > STRICTNESS.indexOf(a) ? b : a);

const FOOD = `(?:${knownFoodWords.map((w) => w.replaceAll("_", "[ -]?")).sort((a, b) => b.length - a.length).join("|")})`;
const LIST = `${FOOD}(?:\\s*(?:,|/|&|\\band\\b|\\bor\\b|\\bnor\\b|\\baur\\b|\\bya\\b)\\s*(?:no |any )?${FOOD})*`;
const all = (re: RegExp, text: string) => [...text.matchAll(re)].map((m) => m[1]);

// Anything may follow "allergic to", including foods our data doesn't cover.
const ALLERGIC_TO = /\b(?:allergic|allergy|intolerant|anaphylactic|reaction)\s+(?:to|for)\s+([^.!?;\n]+)/g;
const STOP = /\b(?:but|so|please|pls|can|could|what|which|show|find|get|give|order|i|i'm|im|we|is|are|though|because|since|suggest|under|and (?:i|my|we|the|want|need|would)|then|now|also want|want|need)\b.*$/;
const NAMED_ALLERGY = new RegExp(`\\b(${LIST})\\s+(?:se |ki |ka )?(?:mujhe |hume )?(?:allergy|allergies|allergic|intolerant|intolerance)\\b`, "g");
const NO_ALLERGY = new RegExp(`\\bno (${LIST}) (?:allergy|allergies|intolerance)\\b`, "g"); // "I have no nut allergy"
const NOT_ALLERGIC = /\b(?:not|isn't|no longer|aren't) (?:actually |really )?(?:allergic|intolerant) to ([^.!?;\n]+)/g;

const WITHOUT = new RegExp(
  `(?:\\b(?:no|without|avoid|avoiding|skip|minus|zero|bina|hold the|free of|free from|don'?t (?:eat|have|want|like)|do not (?:eat|have|want)|can'?t (?:eat|have|tolerate)|cannot (?:eat|have|tolerate)|never eat) (?:any |added |the )?)(${LIST})\\b`,
  "g",
);
const FREE = new RegExp(`\\b(${FOOD})[ -]free\\b`, "g");
const NAHI = new RegExp(`\\b(${LIST}) (?:nahi|nahin|mat|ke bina|na ho)\\b`, "g");
const FINE = new RegExp(`\\b(${LIST}) (?:is|are|would be) (?:ok|okay|fine|allowed|alright)\\b|\\bi (?:can|do) (?:eat|have) (${LIST})\\b|\\b(${LIST}) (?:chalega|theek hai)\\b`, "g");
const ABOUT_MENU = /\b(?:why|is there|are there|there is|there's|there are)\b[^.?!]{0,25}\bno\b/; // "why is there no paneer?" excludes nothing

const DIET_SAID = /\b(?:i'm|im|i am|we're|we are|main|mai|hum)\s+(?:a |an |pure |strictly |strict |actually )*(vegetarians?|veg|vegans?|jains?|eggetarians?)\b(?! mood| food| dish| meal)/;

/** "dairy" and "nuts" mean the whole group. "No paneer" means that one ingredient, not all dairy. */
const wish = (words: string[]) => words.flatMap((w) => split(w)).flatMap((w) => (isIngredientGroup(w) ? profileAllergens([w]) : [w.replace(/s$/, "")]));
const split = (list: string) => list.split(/\s*(?:,|\/|&|\band\b|\bor\b|\bnor\b|\baur\b|\bya\b)\s*(?:no |any )?/).filter(Boolean);
const allergy = (words: string[]) => profileAllergens(words.map((w) => w.replace(STOP, "")));

export function statedRules(userMessages: string[]): StatedRules {
  const allergies = new Set<string>();
  const wishes = new Set<string>();
  let diet: Diet | null = null;
  for (const raw of userMessages) {
    const text = raw.toLowerCase().normalize("NFKC").replace(/[’‘]/g, "'");
    const taken = [...all(NOT_ALLERGIC, text), ...all(NO_ALLERGY, text)];
    const rest = text.replace(NOT_ALLERGIC, " ").replace(NO_ALLERGY, " ");
    for (const a of allergy([...all(ALLERGIC_TO, rest), ...all(NAMED_ALLERGY, rest)])) allergies.add(a);
    if (!ABOUT_MENU.test(rest)) for (const a of wish([...all(WITHOUT, rest), ...all(FREE, rest), ...all(NAHI, rest)])) wishes.add(a);
    for (const a of allergy(taken)) allergies.delete(a);
    // "Dairy is fine" ends a wish, never an allergy.
    for (const m of rest.matchAll(FINE)) for (const a of wish([m[1] ?? m[2] ?? m[3]])) wishes.delete(a);
    const said = DIET_SAID.exec(rest)?.[1].replace(/s$/, "");
    if (said === "vegan") for (const a of ["dairy", "egg"]) allergies.add(a);
    if (said) diet = stricterDiet(diet ?? "nonveg", said === "jain" ? "jain" : said === "eggetarian" ? "eggetarian" : "veg");
  }
  return { avoid: [...new Set([...allergies, ...wishes])], diet };
}
