import type { Profile } from "@/lib/db/schema";
import { profileAllergens, statedBudget, statedRules, stricterDiet, VEGAN_AVOIDS, wantsVegan, type PolicyProfile } from "@/lib/kernel";

/**
 * Who is acting. Built only from the authenticated user's stored profile —
 * never from tool arguments — so a prompt can't change the diet, allergens,
 * budget or delivery address the kernel enforces.
 */
export type Actor = {
  userId: string;
  profile: Profile;
  /** Allergens this chat or call added on top of the stored profile. */
  stated?: string[];
};

function tighten(a: Actor, avoid: string[], diet: Profile["diet"] | null = null): Actor {
  const added = avoid.filter((x) => !a.profile.allergens.includes(x));
  const stricter = stricterDiet(a.profile.diet, diet);
  if (!added.length && stricter === a.profile.diet) return a;
  return { ...a, profile: { ...a.profile, diet: stricter, allergens: [...a.profile.allergens, ...added] }, stated: [...(a.stated ?? []), ...added] };
}

/** The user's profile plus what they said in the chat. It can only get stricter. */
export function withStatedRules(a: Actor, userMessages: string[]): Actor {
  const { avoid, diet } = statedRules(userMessages);
  return tighten(a, avoid, diet);
}

/** "Under ₹300" in the chat is a limit for this order, so going above it needs the same second yes. It can only lower the budget. */
export function withStatedBudget(a: Actor, messagesSinceLastOrder: string[]): Actor {
  const budget = statedBudget(messagesSinceLastOrder);
  return budget && budget < a.profile.budget ? { ...a, profile: { ...a.profile, budget } } : a;
}

/** Search drops the word "vegan" (no dish is named that), so it has to become a rule. */
export const forQuery = (a: Actor, query?: string): Actor => (wantsVegan(query) ? tighten(a, [...VEGAN_AVOIDS], "veg") : a);

/** An MCP client passes on what its user said. It can add allergens, never remove one. */
export const avoiding = (a: Actor, allergens?: string[]): Actor => tighten(a, profileAllergens(allergens));

export const policyOf = (a: Actor): PolicyProfile => ({ diet: a.profile.diet, allergens: a.profile.allergens, stated: a.stated });
export const locationOf = (a: Actor) => ({ lat: a.profile.lat, lng: a.profile.lng });
