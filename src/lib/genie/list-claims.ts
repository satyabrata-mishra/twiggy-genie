import type { Dish, Restaurant } from "@/lib/db/schema";
import { withoutSize, type DishOption } from "./dishes";
import type { Language } from "./language";

/**
 * The model writes lists of options itself: "- **Rasmalai** – Biryani Express 31 – ₹124". Once it
 * wrote a dish and a price the restaurant doesn't have. Code compares each line with the menu.
 */
const WRONG: Record<Language, (restaurant: string, price: number, has: string) => string> = {
  English: (r, p, has) => `Correction: I got the ₹${p} option at ${r} wrong.${has && ` It has ${has}.`}`,
  Hinglish: (r, p, has) => `Correction: ${r} ka ₹${p} wala option galat tha.${has && ` Wahan yeh milega: ${has}.`}`,
  Hindi: (r, p, has) => `सुधार: ${r} का ₹${p} वाला विकल्प गलत था।${has && ` वहाँ यह मिलेगा: ${has}।`}`,
};

const LIST_ITEM = /^\s*(?:[-*•]|\d+[.)])\s/;
/** Then the amount isn't the price of one dish: "2 × Rasmalai", "under ₹300", "delivery ₹40". */
const OTHER_AMOUNT = /\d\s?[x×]|[x×]\s?\d|\b(?:under|below|over|above|within|up to|less|more|budget|total|each|delivery|from|starting|se kam|tak)\s+(?:₹|rs)|\b(?:total|budget)\b/i;
const norm = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").toLowerCase();

export function listCorrection(
  reply: string,
  menu: { city: string; restaurants: Iterable<Restaurant>; dishesByRestaurant: Map<string, Dish[]> },
  found: DishOption[],
  language: Language,
): string | null {
  const here = [...menu.restaurants].filter((r) => r.city === menu.city);
  const notes = new Set<string>();
  for (const raw of reply.split("\n")) {
    const line = norm(raw);
    if (!LIST_ITEM.test(raw) || OTHER_AMOUNT.test(line)) continue;
    const prices = [...line.matchAll(/₹\s?([\d,]+)/g)].map((m) => Number(m[1].replace(/,/g, "")));
    const places = here.filter((r) => new RegExp(`\\b${norm(r.name)}\\b`).test(line));
    if (prices.length !== 1 || places.length !== 1) continue;
    const [place] = places;
    const same = (menu.dishesByRestaurant.get(place.id) ?? []).filter((d) => d.price === prices[0]);
    const translated = /[\u0900-\u097f]/.test(line); // then a name can't be compared, only the price
    if (same.some((d) => translated || line.includes(norm(withoutSize(d.name))))) continue;
    const has = found.filter((d) => d.restaurant_id === place.id).filter((d, i, all) => all.findIndex((x) => withoutSize(x.name) === withoutSize(d.name)) === i).slice(0, 2);
    notes.add(WRONG[language](place.name, prices[0], has.map((d) => `**${d.name}** (₹${d.price})`).join(", ")));
  }
  return notes.size ? [...notes].join("\n\n") : null;
}
