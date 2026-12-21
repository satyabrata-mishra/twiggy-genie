import type { Diet } from "@/lib/db/schema";

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;

/** Accepts loose input ("vegetarian", "non-veg", "egg") and returns a canonical diet. */
export function normalizeDiet(raw: string | undefined | null): Diet | null {
  const k = (raw ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (["veg", "vegetarian", "pureveg"].includes(k)) return "veg";
  if (k === "jain") return "jain";
  if (["eggetarian", "egg", "ovovegetarian"].includes(k)) return "eggetarian";
  if (["nonveg", "nonvegetarian", "omnivore", "any"].includes(k)) return "nonveg";
  return null;
}

type DishDietFields = { vegType: "veg" | "egg" | "nonveg"; jainFriendly: boolean };

/**
 * veg        → veg_type = veg
 * eggetarian → veg_type in (veg, egg)
 * jain       → veg_type = veg AND jain_friendly
 * nonveg     → anything
 */
export function dietAllows(diet: Diet, dish: DishDietFields): boolean {
  switch (diet) {
    case "nonveg":
      return true;
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "veg":
      return dish.vegType === "veg";
    case "jain":
      return dish.vegType === "veg" && dish.jainFriendly;
  }
}
