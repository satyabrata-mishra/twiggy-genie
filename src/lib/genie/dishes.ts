import type { UIMessage } from "ai";
import type { DishView } from "@/lib/commerce/catalogue";

export type DishOption = Pick<DishView, "dish_id" | "name" | "price" | "eta_minutes"> & { restaurant: string; restaurant_id: string };
type Found = { restaurant_id: string; name: string; is_open?: boolean; top_dishes: DishView[] };

/** "Millet Khichdi (Combo)" → "Millet Khichdi". Genie often leaves the size out. */
export const withoutSize = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, "");

/** Every orderable dish one search returned. All of them already passed the diet and allergy check. */
export function dishesIn(searchOutput: unknown): DishOption[] {
  const o = (searchOutput ?? {}) as { restaurants?: Found[]; closest_options?: { restaurants: Found[] } };
  return [...(o.restaurants ?? []), ...(o.closest_options?.restaurants ?? [])]
    .filter((r) => r.is_open !== false)
    .flatMap((r) => r.top_dishes.map((d) => ({ dish_id: d.dish_id, name: d.name, price: d.price, eta_minutes: d.eta_minutes, restaurant: r.name, restaurant_id: r.restaurant_id })));
}

/** The dishes earlier searches in this chat returned, newest first. */
export const dishesShown = (messages: UIMessage[]): DishOption[] =>
  messages
    .flatMap((m) => m.parts)
    .flatMap((p) => (p.type === "dynamic-tool" && p.toolName === "search_restaurants" && p.state === "output-available" ? [dishesIn(p.output)] : []))
    .reverse()
    .flat();
