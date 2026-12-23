"use client";

import type { CartView } from "@/lib/commerce/cart";
import type { Alternative, Pending, Summary } from "./confirmation";
import { DishButton } from "./dish-button";
import { Rating, type FactsById } from "./dish-facts";
import { Check } from "./icons";
import { btn, warnBox } from "./ui";

export type ConfirmProps = {
  pending: Pending;
  cart: CartView | null;
  /** False while the cart is being re-read, so nobody confirms against an old one. */
  settled: boolean;
  changed: boolean;
  onYes: () => void;
  onNo: () => void;
  onReview: () => void;
};

/** The order Genie proposes, drawn from the server's preview. Only the latest one can be confirmed. */
export function OrderSummary({ summary, facts, confirm, onSwap }: { summary: Summary; facts: FactsById; confirm: ConfirmProps | null; onSwap: (a: Alternative) => void }) {
  const { preview: p, checks, alternatives } = summary;
  return (
    <div className="grid grid-cols-1 gap-3 pt-1 2xl:grid-cols-2 2xl:items-start 2xl:gap-6">
      <section aria-label="Order summary" className="max-w-md rounded-2xl border border-line bg-bg p-4">
        <ul className="space-y-1">
          {p.items.map((i) => (
            <li key={i.dish_id} className="flex justify-between gap-3 font-medium">
              <span className="min-w-0">
                {i.name}
                {i.quantity > 1 && <span className="text-muted"> × {i.quantity}</span>}
                <Rating of={facts[i.dish_id]} />
              </span>
              <span className="tabular-nums">₹{i.line_total}</span>
            </li>
          ))}
        </ul>
        <p className="mt-1 text-sm text-muted">
          {[p.restaurant.name, facts[p.items[0].dish_id]?.cuisine, `${p.eta_minutes}\u00a0min`].filter(Boolean).join(" · ")}
        </p>
        {checks.length > 0 && (
          <ul aria-label="Checked for you" className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {checks.map((c) => (
              <li key={c} className="flex gap-2">
                <Check className="text-leaf" />
                <span className="first-letter:uppercase">{c}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm text-muted">To: {p.delivery_address}</p>
        {(p.items.length > 1 || p.delivery_fee > 0) && (
          <p className="mt-3 flex justify-between gap-3 border-t border-line pt-3 font-bold">
            <span>Total</span>
            <span className="tabular-nums">₹{p.total}</span>
          </p>
        )}
        {p.over_budget && (
          <p className={`mt-3 ${warnBox}`}>
            ₹{p.total - p.budget} over your ₹{p.budget} budget
          </p>
        )}
        {confirm && <ConfirmActions {...confirm} />}
      </section>
      {confirm && !confirm.changed && alternatives.length > 0 && (
        <div className="max-w-md">
          <p className="text-sm text-muted">Or swap it for</p>
          <ul className="mt-2 space-y-2">
            {alternatives.map((a) => (
              <li key={a.dish_id}>
                <DishButton dish={a} facts={facts[a.dish_id]} disabled={!confirm.settled} onPick={() => onSwap(a)} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function yesLabel({ preview: p, second }: Pending): string {
  if (!second) return `Yes, place it · ₹${p.total}`;
  // Same order as the gate: the large-order rule is the one it asks about first.
  return p.high_value ? `Yes, ₹${p.total} is right` : `Yes, ₹${p.total - p.budget} over budget is fine`;
}

export function ConfirmActions({ pending, cart, settled, changed, onYes, onNo, onReview }: ConfirmProps) {
  if (changed) {
    return (
      <div role="status" className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-muted">{cart?.items.length ? "This summary is out of date." : "Your cart is empty now."}</span>
        {!!cart?.items.length && (
          <button onClick={onReview} className={btn.secondary}>
            Review ₹{cart.total}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="mt-4 flex flex-wrap gap-2">
      <button disabled={!settled} onClick={onYes} className={`flex-1 whitespace-nowrap ${btn.order}`}>
        {yesLabel(pending)}
      </button>
      <button onClick={onNo} className={btn.secondary}>
        Not yet
      </button>
    </div>
  );
}
