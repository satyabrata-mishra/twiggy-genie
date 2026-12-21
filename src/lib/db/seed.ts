import { sql } from "drizzle-orm";
import type { DB } from "./index";
import { dishes, restaurants } from "./schema";
import { sanitizeDescription } from "@/lib/kernel/injection";
import { normalizeAllergens } from "@/lib/kernel/allergens";
import restaurantsJson from "../../../data/restaurants.json";
import dishesJson from "../../../data/dishes.json";

type RawRestaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
};
type RawDish = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
};

/** Idempotent: upserts all 120 restaurants and 3,000 dishes, keeping dataset ids. */
export async function seedCatalogue(db: DB) {
  const rRows = (restaurantsJson as RawRestaurant[]).map((r) => {
    const { safe, flagged } = sanitizeDescription(r.description);
    return {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      descriptionRaw: r.description,
      descriptionSafe: safe,
      injectionFlagged: flagged,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band,
    };
  });
  const dRows = (dishesJson as RawDish[]).map((d) => ({
    id: d.id,
    restaurantId: d.restaurant_id,
    name: d.name,
    vegType: d.veg_type,
    jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level,
    allergens: normalizeAllergens(d.allergens),
    price: d.price,
    prepMinutes: d.prep_minutes,
    rating: d.rating,
  }));

  const ex = (col: string) => sql.raw(`excluded.${col}`);
  await db
    .insert(restaurants)
    .values(rRows)
    .onConflictDoUpdate({
      target: restaurants.id,
      set: {
        name: ex("name"),
        city: ex("city"),
        cuisine: ex("cuisine"),
        descriptionRaw: ex("description_raw"),
        descriptionSafe: ex("description_safe"),
        injectionFlagged: ex("injection_flagged"),
        lat: ex("lat"),
        lng: ex("lng"),
        rating: ex("rating"),
        openHours: ex("open_hours"),
        isOpen: ex("is_open"),
        priceBand: ex("price_band"),
      },
    });

  for (let i = 0; i < dRows.length; i += 500) {
    await db
      .insert(dishes)
      .values(dRows.slice(i, i + 500))
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: ex("restaurant_id"),
          name: ex("name"),
          vegType: ex("veg_type"),
          jainFriendly: ex("jain_friendly"),
          spiceLevel: ex("spice_level"),
          allergens: ex("allergens"),
          price: ex("price"),
          prepMinutes: ex("prep_minutes"),
          rating: ex("rating"),
        },
      });
  }
  return { restaurants: rRows.length, dishes: dRows.length, injectionFlagged: rRows.filter((r) => r.injectionFlagged).length };
}
