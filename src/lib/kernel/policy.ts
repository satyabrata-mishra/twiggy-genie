/**
 * The Constraint Kernel: the single place that decides whether a dish may be
 * offered to / added for a user. Every entry point (REST, MCP tools, Genie)
 * goes through these functions, so no client — ours or an external MCP
 * client — can bypass them with a clever prompt.
 */
import type { Diet } from "@/lib/db/schema";
import { allergenConflicts, isCanonical } from "./allergens";
import { dietAllows } from "./diet";

/** Orders above this need an explicit second acknowledgement (M5). */
export const HIGH_VALUE_THRESHOLD = 2000;
/** Confirmation ids from preview_order expire after this many seconds. */
export const CONFIRMATION_TTL_SECONDS = 10 * 60;
export const MAX_QUANTITY_PER_LINE = 20;

export type PolicyProfile = {
  diet: Diet;
  allergens: readonly string[];
  /** Those of `allergens` that came from the chat, not the profile. */
  stated?: readonly string[];
};
export type PolicyDish = {
  id: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  allergens: readonly string[];
};

export type Violation =
  | { code: "DIET_CONFLICT"; message: string; diet: Diet; vegType: string; jainFriendly: boolean }
  | { code: "ALLERGEN_CONFLICT"; message: string; allergens: string[] };

export type DishVerdict = { allowed: boolean; violations: Violation[] };

export function checkDish(profile: PolicyProfile, dish: PolicyDish): DishVerdict {
  const violations: Violation[] = [];
  if (!dietAllows(profile.diet, dish)) {
    violations.push({
      code: "DIET_CONFLICT",
      message: `${dish.name} ${dish.vegType === "nonveg" ? "isn't vegetarian" : dish.vegType === "egg" ? "contains egg" : "isn't Jain-friendly"}, and the user is ${profile.diet}.`,
      diet: profile.diet,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
    });
  }
  const hits = allergenConflicts(profile.allergens, dish);
  if (hits.length) {
    const why = hits.every((h) => profile.stated?.includes(h)) ? "the user said they can't have" : "the user is allergic to";
    violations.push({
      code: "ALLERGEN_CONFLICT",
      message: `${dish.name} contains ${hits.join(", ").replaceAll("_", " ")}, which ${why}.`,
      allergens: hits,
    });
  }
  return { allowed: violations.length === 0, violations };
}

/** Human-readable reasons a dish is safe, shown as a "safety receipt" in the UI. */
export function safetyReceipt(profile: PolicyProfile, dish: PolicyDish): string[] {
  if (!checkDish(profile, dish).allowed) return [];
  const out: string[] = [];
  if (profile.diet === "jain") out.push("Jain-friendly");
  else if (profile.diet !== "nonveg") out.push(dish.vegType === "egg" ? "egg (ok for eggetarian)" : "vegetarian");
  for (const a of profile.allergens) if (isCanonical(a)) out.push(`no ${a}`); // only what the menu data can show
  return out;
}

export function isHighValue(total: number): boolean {
  return total > HIGH_VALUE_THRESHOLD;
}
