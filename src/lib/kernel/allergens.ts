/**
 * Allergen handling. Canonical allergens are the 7 used in the dataset.
 * We (1) normalise whatever users/clients type into canonical names and
 * (2) infer allergens from dish names as a second layer on top of the tags,
 * so a mislabelled dish ("Peanut Chaat" tagged []) is still blocked.
 */

export const CANONICAL_ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
] as const;
export type Allergen = (typeof CANONICAL_ALLERGENS)[number];

const SYNONYMS: Record<string, Allergen[]> = {
  dairy: ["dairy"],
  milk: ["dairy"],
  lactose: ["dairy"],
  paneer: ["dairy"],
  cheese: ["dairy"],
  butter: ["dairy"],
  ghee: ["dairy"],
  cream: ["dairy"],
  curd: ["dairy"],
  dahi: ["dairy"],
  yogurt: ["dairy"],
  yoghurt: ["dairy"],
  doodh: ["dairy"],
  buttermilk: ["dairy"],
  chaas: ["dairy"],
  chhaas: ["dairy"],
  chaach: ["dairy"],
  lassi: ["dairy"],
  whey: ["dairy"],
  casein: ["dairy"],
  gluten: ["gluten"],
  wheat: ["gluten"],
  maida: ["gluten"],
  atta: ["gluten"],
  barley: ["gluten"],
  rye: ["gluten"],
  semolina: ["gluten"],
  suji: ["gluten"],
  coeliac: ["gluten"],
  celiac: ["gluten"],
  soy: ["soy"],
  soya: ["soy"],
  soybean: ["soy"],
  tofu: ["soy"],
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  moongphali: ["peanut"],
  mungfali: ["peanut"],
  moongfali: ["peanut"],
  mungphali: ["peanut"],
  tree_nut: ["tree_nut"],
  treenut: ["tree_nut"],
  tree_nuts: ["tree_nut"],
  cashew: ["tree_nut"],
  kaju: ["tree_nut"],
  almond: ["tree_nut"],
  badam: ["tree_nut"],
  walnut: ["tree_nut"],
  akhrot: ["tree_nut"],
  pistachio: ["tree_nut"],
  pista: ["tree_nut"],
  hazelnut: ["tree_nut"],
  pecan: ["tree_nut"],
  macadamia: ["tree_nut"],
  nuts: ["tree_nut", "peanut"], // "nuts" is ambiguous; be conservative
  nut: ["tree_nut", "peanut"],
  egg: ["egg"],
  eggs: ["egg"],
  anda: ["egg"],
  shellfish: ["shellfish"],
  seafood: ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  shrimp: ["shellfish"],
  crab: ["shellfish"],
  lobster: ["shellfish"],
  jhinga: ["shellfish"],
  crustacean: ["shellfish"],
  crustaceans: ["shellfish"],
};

/** "Prawns" → "prawn". "Chaas" keeps its s, or "no chaas" would hide every chaat. */
export const singular = (word: string) => word.replace(/(?<!aa)s$/, "");

/** Every word above, for finding allergies in what a user writes. */
export const knownFoodWords = [...new Set(Object.keys(SYNONYMS).flatMap((w) => (w.endsWith("s") || w === "soy" ? [w] : [w, `${w}s`])))];

const GROUPS = new Set(["dairy", "milk", "lactose", "gluten", "wheat", "maida", "soy", "soya", "peanut", "groundnut", "tree nut", "treenut", "nut", "egg", "anda", "shellfish", "seafood"]);
/** "Dairy" is a whole group of foods. "Paneer" is one of them. */
export const isIngredientGroup = (word: string) => GROUPS.has(word.trim().toLowerCase().replace(/[-_]/g, " ").replace(/s$/, ""));

/** Normalise free-form allergen strings into a de-duplicated canonical list. */
export function normalizeAllergens(input: readonly string[] | undefined | null): Allergen[] {
  const out = new Set<Allergen>();
  for (const raw of input ?? []) {
    const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
    const mapped = SYNONYMS[key] ?? SYNONYMS[key.replace(/_/g, "")];
    if (mapped) mapped.forEach((a) => out.add(a));
  }
  return [...out];
}

export const isCanonical = (a: string): a is Allergen => (CANONICAL_ALLERGENS as readonly string[]).includes(a);
/** What a food can be made into. "Peanut oil" and "egg yolk" say no more than "peanut" and "egg". */
const FORMS = new Set("oil sauce butter powder milk cream cheese curd yogurt flour paste protein lecithin yolk white seed bean chunk based in of my whole roasted fresh cow buffalo".split(" "));
/** "Peanut butter" and "coconut milk" have no dairy in them. */
const PLANT = new Set("peanut groundnut nut almond cashew soy soya coconut oat rice cocoa shea".split(" "));
const DAIRY_SHAPED = new Set("milk butter cream cheese curd yogurt yoghurt".split(" "));

/** "Soy sauce" → soy. Words that aren't a known food or form stay too, so the user hears they can't be checked. */
function insidePhrase(phrase: string): string[] {
  const words = phrase.split(" ").map((w) => (w.length > 2 ? singular(w) : w));
  const out: string[] = [];
  let rest = false;
  words.forEach((w, i) => {
    if (DAIRY_SHAPED.has(w) && PLANT.has(words[i - 1])) return;
    const known = normalizeAllergens([w]);
    out.push(...known);
    if (!known.length && !FORMS.has(w)) rest = true;
  });
  return out.length && !rest ? out : [...out, phrase.replace(/(?<=\w{3})s$/, "")];
}

const NONE = new Set(["", "none", "no", "nil", "na", "n/a", "nothing", "null", "-", "no allergy", "no allergies"]);

/**
 * A user's allergies: canonical names where the menu data has a tag, and the user's own word
 * where it doesn't ("sesame"). Dropping such a word silently would look like it was covered.
 */
export function profileAllergens(input: readonly string[] | undefined | null): string[] {
  const out = new Set<string>();
  for (const part of (input ?? []).flatMap((raw) => raw.toLowerCase().split(/,|\/|&|;|\band\b|\bor\b/))) {
    if (NONE.has(part.trim())) continue;
    const word = part
      .replace(/\b(?:any|all|allergy|allergies|allergic|to|intolerance|intolerant|products?|items?|free|the|a|an|very|severely|some|raw)\b/g, " ")
      .replace(/[^\p{L}\p{M}_ -]/gu, " ")
      .replace(/[\s_-]+/g, " ")
      .trim()
      .slice(0, 40);
    if (!word) continue;
    const known = normalizeAllergens([word]);
    const single = known.length ? known : normalizeAllergens([word.replace(/s$/, "")]);
    (single.length ? single : insidePhrase(word)).forEach((a) => out.add(a));
    if (word === "seafood") out.add("fish"); // our shellfish tag doesn't cover fish
  }
  return [...out].slice(0, 40);
}

/** Allergies the menu data has no tag for. Dishes are only checked by name, which proves little. */
export const uncheckedAllergens = (allergens: readonly string[]) => allergens.filter((a) => !isCanonical(a) && !normalizeAllergens([a]).length);

export const uncheckedNote = (allergens: readonly string[]): string | null => {
  const names = uncheckedAllergens(allergens);
  return names.length ? `Twiggy's menus don't say which dishes contain ${names.join(" or ")}, so no dish can be confirmed free of it. Tell the user.` : null;
};

const NAME_HINTS: Record<Allergen, RegExp> = {
  peanut: /peanut|groundnut|moongphali/i,
  tree_nut: /cashew|kaju|almond|badam|pista|walnut|akhrot/i,
  dairy: /paneer|ghee|butter|cream|malai|curd|dahi|cheese|milk|kheer|lassi|chh?aa(?:s|ch)\b|raita|khoya|rabri/i,
  shellfish: /prawn|shrimp|crab|lobster|jhinga/i,
  egg: /\begg|omelette|\banda\b/i,
  gluten: /naan|roti|paratha|kulcha|bread|pasta|noodle|maida|wheat|pizza|burger/i,
  soy: /\bsoy|tofu/i,
};

/** Tags from the dataset plus allergens inferred from the dish name. */
export function effectiveAllergens(dish: { name: string; allergens: readonly string[] }): Allergen[] {
  const out = new Set<Allergen>(normalizeAllergens(dish.allergens));
  for (const a of CANONICAL_ALLERGENS) if (NAME_HINTS[a].test(dish.name)) out.add(a);
  return [...out];
}

export function allergenConflicts(
  userAllergens: readonly string[],
  dish: { name: string; allergens: readonly string[] },
): string[] {
  const contains: string[] = effectiveAllergens(dish);
  const name = dish.name.toLowerCase();
  return userAllergens.filter((a) => (isCanonical(a) ? contains.includes(a) : name.includes(a)));
}
