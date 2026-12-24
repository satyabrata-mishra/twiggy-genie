import { z } from "zod";
import type { Diet } from "@/lib/db/schema";
import { VEGAN_AVOIDS, profileAllergens, normalizeDiet, normalizeCity, CITY_CENTRES } from "@/lib/kernel";

export const SUPPORTED_CITIES = Object.keys(CITY_CENTRES);

/**
 * Profile input shared by sign-up, profile edit and POST /api/eval/token.
 * Lenient on spelling ("Vegetarian", "Bangalore", "peanuts"), strict on meaning:
 * unknown diets or cities are rejected rather than silently defaulted. An allergy our menu
 * data has no tag for is kept and reported as unchecked, never dropped. "Vegan" is stored as veg
 * plus no dairy and no egg, since the menu has no vegan tag.
 */
export const profileInputSchema = z.object({
  diet: z
    .string()
    .transform((v, ctx): Diet | "vegan" => {
      const d = v.trim().toLowerCase() === "vegan" ? "vegan" : normalizeDiet(v);
      if (!d) {
        ctx.addIssue({ code: "custom", message: "diet must be veg, vegan, jain, eggetarian or nonveg" });
        return z.NEVER;
      }
      return d;
    }),
  allergens: z
    .array(z.string())
    .nullish()
    .transform((a) => profileAllergens(a)),
  city: z.string().transform((v, ctx) => {
    const c = normalizeCity(v);
    if (!c) {
      ctx.addIssue({ code: "custom", message: `city must be one of ${SUPPORTED_CITIES.join(", ")}` });
      return z.NEVER;
    }
    return c;
  }),
  address: z.string().trim().min(1).max(300).optional(),
  budget: z.preprocess((v) => v ?? undefined, z.coerce.number().int().positive().max(100_000).optional().default(500)),
}).transform(({ diet, ...p }) =>
  diet === "vegan" ? { ...p, diet: "veg" as Diet, allergens: [...new Set([...p.allergens, ...VEGAN_AVOIDS])] } : { ...p, diet },
);

export type ProfileInput = z.input<typeof profileInputSchema>;
export type ProfileData = z.output<typeof profileInputSchema>;

/** We don't geocode: delivery location is the city centre unless lat/lng are known. */
export function profileRow(userId: string, p: ProfileData) {
  const centre = CITY_CENTRES[p.city];
  return {
    userId,
    diet: p.diet,
    allergens: p.allergens,
    city: p.city,
    address: p.address ?? `City centre, ${p.city}`,
    lat: centre.lat,
    lng: centre.lng,
    budget: p.budget,
  };
}
