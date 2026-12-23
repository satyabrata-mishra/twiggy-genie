const DIET: Record<string, string> = { veg: "Veg", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-veg" };

/** "tree_nut" → "Tree nut" */
export const allergenLabel = (a: string) => (a.charAt(0).toUpperCase() + a.slice(1)).replace("_", " ");

/** The rules Genie follows, most important first: long lists are cut off at the end on small screens. */
export const foodRules = (p: { diet: string; allergens: string[]; city: string; budget: number }) => [
  DIET[p.diet] ?? p.diet,
  ...p.allergens.map((a) => `No ${allergenLabel(a).toLowerCase()}`),
  `Under ₹${p.budget}`,
  p.city,
];
