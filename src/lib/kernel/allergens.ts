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
  gluten: ["gluten"],
  wheat: ["gluten"],
  maida: ["gluten"],
  soy: ["soy"],
  soya: ["soy"],
  soybean: ["soy"],
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  tree_nut: ["tree_nut"],
  treenut: ["tree_nut"],
  tree_nuts: ["tree_nut"],
  cashew: ["tree_nut"],
  almond: ["tree_nut"],
  walnut: ["tree_nut"],
  pistachio: ["tree_nut"],
  nuts: ["tree_nut", "peanut"], // "nuts" is ambiguous; be conservative
  nut: ["tree_nut", "peanut"],
  egg: ["egg"],
  eggs: ["egg"],
  shellfish: ["shellfish"],
  seafood: ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  shrimp: ["shellfish"],
  crab: ["shellfish"],
  lobster: ["shellfish"],
};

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

const NAME_HINTS: Record<Allergen, RegExp> = {
  peanut: /peanut|groundnut|moongphali/i,
  tree_nut: /cashew|kaju|almond|badam|pista|walnut|akhrot/i,
  dairy: /paneer|ghee|butter|cream|malai|curd|dahi|cheese|milk|kheer|lassi|raita|khoya|rabri/i,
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
): Allergen[] {
  const user = new Set(normalizeAllergens(userAllergens));
  return effectiveAllergens(dish).filter((a) => user.has(a));
}
