import type { UIMessage } from "ai";
import type { DishFacts } from "@/lib/commerce/catalogue";
import { finishedTools } from "./confirmation";
import { Star } from "./icons";

export type FactsById = Record<string, DishFacts>;
type Hit = { cuisine: string; top_dishes: { dish_id: string; rating: number }[] };

/** Rating and cuisine of every dish the searches in this chat returned. */
export function factsInChat(messages: UIMessage[]): FactsById {
  const facts: FactsById = {};
  for (const p of messages.flatMap(finishedTools)) {
    if (p.toolName !== "search_restaurants") continue;
    const o = p.output as { restaurants?: Hit[]; closest_options?: { restaurants: Hit[] } };
    for (const r of [...(o.restaurants ?? []), ...(o.closest_options?.restaurants ?? [])])
      for (const d of r.top_dishes) facts[d.dish_id] = { rating: d.rating, cuisine: r.cuisine };
  }
  return facts;
}

/** The dish's own rating, so it always sits next to the dish name. Nothing when it isn't known. */
export function Rating({ of }: { of?: DishFacts }) {
  if (!of) return null;
  return (
    <>
      {/* A real space, so a rating that wraps starts at the edge. */}{" "}
      <span className="inline-flex items-center gap-1 text-sm font-normal whitespace-nowrap text-muted tabular-nums">
        <Star className="size-3.5! fill-current" />
        <span className="sr-only">Rated </span>
        {of.rating.toFixed(1)}
        <span className="sr-only"> out of 5</span>
      </span>
    </>
  );
}
