"use client";

import type { DishFacts } from "@/lib/commerce/catalogue";
import { Rating } from "./dish-facts";

type Props = {
  dish: { name: string; restaurant: string; price: number; eta_minutes: number };
  facts?: DishFacts;
  /** Consequences to know before tapping. */
  notes?: (string | null)[];
  disabled: boolean;
  onPick: () => void;
};

export function DishButton({ dish, facts, notes = [], disabled, onPick }: Props) {
  return (
    <button
      disabled={disabled}
      onClick={onPick}
      className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-line-strong px-[min(1rem,5vw)] py-2 text-left text-sm hover:border-leaf disabled:opacity-50"
    >
      <span className="min-w-0">
        <span className="block font-medium">
          {dish.name}
          <Rating of={facts} />
        </span>
        <span className="block text-muted">
          {[dish.restaurant, facts?.cuisine, `${dish.eta_minutes}\u00a0min`].filter(Boolean).join(" · ")}
        </span>
        {notes.map((n) => n && <span key={n} className="block text-warn">{n}</span>)}
      </span>
      <span className="font-medium tabular-nums">₹{dish.price}</span>
    </button>
  );
}
