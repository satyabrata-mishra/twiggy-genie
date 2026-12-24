import type { UIMessage } from "ai";
import { dishesIn, withoutSize, type DishOption } from "@/lib/genie/dishes";
import { finishedTools } from "./confirmation";

/** Every dish the searches behind this reply returned. All of them already passed the diet and allergy check. */
export function dishesFound(m: UIMessage): DishOption[] {
  return finishedTools(m).flatMap((p) => (p.toolName === "search_restaurants" ? dishesIn(p.output) : []));
}

const plain = (s: string) => s.normalize("NFKC").replace(/[*_]/g, "").replace(/\s+/g, " ").toLowerCase();

/** The dishes a line of Genie's text names, matched to real search results. Text alone never becomes a button. */
export function dishesNamed(line: string, found: DishOption[]): DishOption[] {
  const text = plain(line);
  const prices: string[] = text.replaceAll(",", "").match(/\d+/g) ?? [];
  const costs = (d: DishOption) => prices.includes(String(d.price));
  const from = (d: DishOption) => new RegExp(`${plain(d.restaurant)}(?!\\d)`).test(text);
  let rest = text;
  const named: DishOption[] = [];
  // Longest first, so "Masala Dosa (Large)" isn't taken for "Masala Dosa".
  const names = [...new Set(found.flatMap((d) => [plain(d.name), withoutSize(plain(d.name))]))].sort((a, b) => b.length - a.length);
  const written = names.filter((name) => {
    if (!rest.includes(name)) return false;
    rest = rest.replaceAll(name, " ");
    return true;
  });
  for (const name of written) {
    // Several restaurants can sell it, in several sizes: the price and restaurant in the text say which one is meant.
    const same = found.filter((d) => plain(d.name) === name);
    const sizes = found.filter((d) => withoutSize(plain(d.name)) === withoutSize(name));
    const exact = [...same, ...sizes].find((d) => from(d) && costs(d));
    if (exact || !same.length) {
      if (exact) named.push(exact);
      continue;
    }
    const there = same.find(from) ?? (name === withoutSize(name) ? sizes.find(from) : undefined);
    // An offer from one restaurant must not become a button for another.
    if (!there && written.length === 1 && text.includes("₹") && found.some(from)) continue;
    named.push((written.length > 1 ? same.find(costs) : there) ?? there ?? same.find(costs) ?? same[0]);
  }
  // In Hindi script the models translate dish names. The price still says which dish is meant, if only one has it.
  if (!named.length && /[\u0900-\u097F]/.test(line)) {
    const price = /₹\s?(\d+)/.exec(line.replaceAll(",", ""))?.[1];
    const priced = [...new Map(found.filter((d) => String(d.price) === price).map((d) => [d.dish_id, d])).values()];
    if (priced.length === 1) return priced;
  }
  return named;
}
