import type { Profile } from "@/lib/db/schema";
import type { PolicyProfile } from "@/lib/kernel";

/**
 * Who is acting. Built only from the authenticated user's stored profile —
 * never from tool arguments — so a prompt can't change the diet, allergens,
 * budget or delivery address the kernel enforces.
 */
export type Actor = {
  userId: string;
  profile: Profile;
};

export const policyOf = (a: Actor): PolicyProfile => ({ diet: a.profile.diet, allergens: a.profile.allergens });
export const locationOf = (a: Actor) => ({ lat: a.profile.lat, lng: a.profile.lng });
