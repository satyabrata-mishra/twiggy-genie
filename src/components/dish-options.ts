import type { UIMessage } from "ai";
import type { DishView } from "@/lib/commerce/catalogue";
import { finishedTools } from "./confirmation";

export type DishOption = Pick<DishView, "dish_id" | "name" | "price" | "eta_minutes"> & { restaurant: string; restaurant_id: string };
type Found = { restaurant_id: string; name: string; is_open?: boolean; top_dishes: DishView[] };

/** Every dish the searches behind this reply returned. All of them already passed the diet and allergy check. */
export function dishesFound(m: UIMessage): DishOption[] {
  return finishedTools(m).flatMap((p) => {
    if (p.toolName !== "search_restaurants") return [];
    const o = p.output as { restaurants?: Found[]; closest_options?: { restaurants: Found[] } };
    return [...(o.restaurants ?? []), ...(o.closest_options?.restaurants ?? [])]
      .filter((r) => r.is_open !== false)
      .flatMap((r) => r.top_dishes.map((d) => ({ dish_id: d.dish_id, name: d.name, price: d.price, eta_minutes: d.eta_minutes, restaurant: r.name, restaurant_id: r.restaurant_id })));
  });
}

const plain = (s: string) => s.normalize("NFKC").replace(/[*_]/g, "").replace(/\s+/g, " ").toLowerCase();

/** The dishes a line of Genie's text names, matched to real search results. Text alone never becomes a button. */
export function dishesNamed(line: string, found: DishOption[]): DishOption[] {
  let rest = plain(line);
  const named: DishOption[] = [];
  // Longest first, so "Masala Dosa (Large)" isn't taken for "Masala Dosa".
  for (const name of [...new Set(found.map((d) => plain(d.name)))].sort((a, b) => b.length - a.length)) {
    if (!rest.includes(name)) continue;
    // Several restaurants can sell it: the price or restaurant in the text says which one is meant.
    const same = found.filter((d) => plain(d.name) === name);
    const prices: string[] = rest.replaceAll(",", "").match(/\d+/g) ?? [];
    const priced = same.filter((d) => prices.includes(String(d.price)));
    const from = (priced.length ? priced : same).find((d) => rest.includes(plain(d.restaurant)));
    named.push(from ?? priced[0] ?? same[0]);
    rest = rest.replaceAll(name, " ");
  }
  return named;
}
