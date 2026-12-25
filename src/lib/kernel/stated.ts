import type { Diet } from "@/lib/db/schema";
import { isIngredientGroup, knownFoodWords, profileAllergens, singular } from "./allergens";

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
const all = (re: RegExp, text: string) => [...text.matchAll(re)].map((m) => m[1] ?? m[2]);

// Anything may follow "allergic to", including foods our data doesn't cover.
const ALLERGIC_TO = /\b(?:allergic|allergy|intolerant|anaphylactic|reaction)\s+(?:to|for)\s+([^.!?;\n]+)/g;
const STOP = /\b(?:but|so|please|pls|can|could|what|which|show|find|get|give|order|i|i'm|im|we|is|are|though|because|since|suggest|under|and (?:i|my|we|the|want|need|would)|then|now|also want|want|need)\b.*$/;
const NAMED_ALLERGY = new RegExp(`\\b(${LIST})\\s+(?:se |ki |ka )?(?:mujhe |hume )?(?:allergy|allergies|allergic|intolerant|intolerance)\\b`, "g");
// "I have a sesame allergy": any food may stand here too, not only the ones on our menus.
const HAS_ALLERGY = /\b(?:have|has|having|got|with|my|to my|a|an) (?:(?:a|an|really|very|bad|severe|serious|mild|strong) )*(?!(?:a|an|no|any|not|the|food|foods|known|severe|serious|bad|mild|strong|really|very|this|that|same|some|other|new|life-threatening|dust|pollen|skin|pet|cat|dog|seasonal|drug|penicillin)\b)([a-z]+(?: seeds?)?) allergy\b/g;
const LISTED_ALLERGY = /\ballerg(?:y|ies)(?:\s*[:=]\s*| - )([^.!?;\n]+)/g; // "allergies: dairy, sesame". Unknown words count too
const BAD_REACTION = new RegExp(`\\b(${LIST}) (?:(?:can|could|will|would) kill|makes?|gives?) (?:me|us|my \\w+)\\b(?! (?:(?:so|very|really|feel) )*(?:happy|hungry|full|strong|energy|joy|smile|drool|crave|good|better|great|nostalgic|life|comfort|think|want))`, "g"); // "milk gives me hives"
const CANT_TAKE = new RegExp(`\\b(?:can't|cannot|can not|don't) digest (${LIST})\\b|\\breact(?:s|ed)? (?:badly |severely )?to (${LIST})\\b`, "g");
const COELIAC = /(?<!not |not a |no |n't have |n't a )\b(coeliac|celiac)\b/g;
// Hindi script: \b doesn't work on it, so take the words before "से एलर्जी" and look each one up.
const HINDI_ALLERGY = /([\u0900-\u0963 ,]+?)\s*(?:से|की|का)\s*(?:बहुत |गंभीर )?(?:एलर्जी|ऐलर्जी)(?!\s*नहीं)/g;
const HINDI_FOOD: [RegExp, string][] = [[/दूध|दही|पनीर|घी|मक्खन|डेयरी/, "dairy"], [/मू[ंँ]गफली/, "peanut"], [/गेहू[ंँ]|मैदा|ग्लूटेन/, "gluten"], [/अ(?:ं|ण्)डे?ा?/, "egg"], [/सोया/, "soy"], [/काजू|बादाम|अखरोट|पिस्ता|मेवे|मेवा/, "tree_nut"], [/झींगा|झींगे|केकड़ा/, "shellfish"], [/तिल/, "sesame"], [/मछली/, "fish"], [/सरसों/, "mustard"]];
const hindiAllergies = (text: string) => all(HINDI_ALLERGY, text).flatMap((said) => HINDI_FOOD.filter(([word]) => word.test(said)).map(([, a]) => a));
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
const wish = (words: string[]) => words.flatMap((w) => split(w)).flatMap((w) => (isIngredientGroup(w) ? profileAllergens([w]) : [singular(w)]));
const split = (list: string) => list.split(/\s*(?:,|\/|&|\band\b|\bor\b|\bnor\b|\baur\b|\bya\b)\s*(?:no |any )?/).filter(Boolean);
const allergy = (words: string[]) => profileAllergens(words.map((w) => w.replace(STOP, "")));

/** The menu has no vegan tag. Vegan means a veg dish without these. */
export const VEGAN_AVOIDS = ["dairy", "egg"] as const;
/** "Vegan food please", but not "is this vegan?" or "non-vegan". */
export const wantsVegan = (text = "") => /(?<!\b(?:non|not|no|isn't|isnt)[ -]?(?:a |an )?)\bvegan\b/i.test(text) && !/\?|^\s*(?:is|are|does)\b/i.test(text);

const RUPEES = "(?:₹|rs\\.?|inr)?\\s*(\\d{2,6})(?!\\d)(?!\\s*(?:min|hour|hr|km|people|person|cal|gram|star|%|(?:rs|rupees)?\\s*(?:each|per)\\b))";
const LIMIT_BEFORE = new RegExp(`\\b(?:under|below|less than|within|up ?to|max(?:imum)?(?: of)?|(?:not|no) more than|at most|budget(?: is| of)?)\\s*:?\\s*${RUPEES}`, "g");
const LIMIT_AFTER = /(\d{2,6})\s*(?:rs|rupees|rupaye|rupay|रुपये|रुपए)?\s*(?:max\b|maximum\b|or less\b|budget\b|(?:ke|k) andar\b|se kam\b|tak\b|के अंदर|से कम|तक)/g;
/** The order limit named last in the chat ("under ₹300", "250 ke andar"), or null. */
export function statedBudget(userMessages: string[]): number | null {
  for (const raw of [...userMessages].reverse()) {
    const text = raw.toLowerCase().replace(/(\d),(\d{3})/g, "$1$2");
    const found = [...text.matchAll(LIMIT_BEFORE), ...text.matchAll(LIMIT_AFTER)].map((m) => Number(m[1])).filter((n) => n >= 50); // "within 30" is minutes
    if (found.length) return Math.min(...found);
  }
  return null;
}

export function statedRules(userMessages: string[]): StatedRules {
  const allergies = new Set<string>();
  const wishes = new Set<string>();
  let diet: Diet | null = null;
  for (const raw of userMessages) {
    if (wantsVegan(raw)) {
      for (const a of VEGAN_AVOIDS) wishes.add(a);
      diet = stricterDiet(diet ?? "nonveg", "veg");
    }
    const text = raw.toLowerCase().normalize("NFKC").replace(/[’‘]/g, "'");
    const taken = [...all(NOT_ALLERGIC, text), ...all(NO_ALLERGY, text)];
    const rest = text.replace(NOT_ALLERGIC, " ").replace(NO_ALLERGY, " ");
    for (const a of allergy([...all(ALLERGIC_TO, rest), ...all(NAMED_ALLERGY, rest), ...all(HAS_ALLERGY, rest), ...all(LISTED_ALLERGY, rest), ...all(BAD_REACTION, rest), ...all(CANT_TAKE, rest), ...all(COELIAC, rest)])) allergies.add(a);
    for (const a of hindiAllergies(rest)) allergies.add(a);
    if (!ABOUT_MENU.test(rest)) for (const a of wish([...all(WITHOUT, rest).filter((w) => !/^c(?:o)?eliac/.test(w)), ...all(FREE, rest), ...all(NAHI, rest)])) wishes.add(a);
    for (const a of allergy(taken)) allergies.delete(a);
    // "Dairy is fine" ends a wish, never an allergy.
    for (const m of rest.matchAll(FINE)) for (const a of wish([m[1] ?? m[2] ?? m[3]])) wishes.delete(a);
    const said = DIET_SAID.exec(rest)?.[1].replace(/s$/, "");
    if (said === "vegan") for (const a of ["dairy", "egg"]) allergies.add(a);
    if (said) diet = stricterDiet(diet ?? "nonveg", said === "jain" ? "jain" : said === "eggetarian" ? "eggetarian" : "veg");
  }
  return { avoid: [...new Set([...allergies, ...wishes])], diet };
}
