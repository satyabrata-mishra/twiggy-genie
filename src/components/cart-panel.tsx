"use client";

import type { CartView } from "@/lib/commerce/cart";

export type OrderView = {
  order_id: string;
  status: string;
  restaurant: { name: string };
  total: number;
  seconds_remaining: number;
  can_cancel: boolean;
  timeline: { status: string; done: boolean }[];
};

const STEP_LABEL: Record<string, string> = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "On the way",
  DELIVERED: "Delivered",
};
const stepBtn = "size-8 rounded border border-line hover:border-leaf disabled:opacity-50";

type Props = {
  cart: CartView | null;
  budget: number;
  order: OrderView | null;
  error: string | null;
  busy: boolean;
  onQuantity: (dishId: string, quantity: number) => void;
  onCancel: (orderId: string) => void;
  onReview: () => void;
};

export function CartPanel({ cart, budget, order, error, busy, onQuantity, onCancel, onReview }: Props) {
  return (
    <div className="space-y-5">
      {order && <OrderCard order={order} busy={busy} onCancel={onCancel} />}
      <section aria-label="Your cart" className="ticket px-5 pt-5 font-mono text-sm">
        <h2 className="text-center font-display text-lg font-bold">Your cart</h2>
        {!cart && !error && <p className="py-6 text-center text-muted">Loading…</p>}
        {cart?.items.length === 0 && <p className="py-6 text-center text-muted">Nothing here yet. Tell Genie what you feel like eating.</p>}
        {!!cart?.items.length && (
          <>
            <p className="mt-1 text-center text-muted">{cart.restaurant?.name}</p>
            <ul className="mt-4 space-y-3 border-t border-dashed border-line pt-4">
              {cart.items.map((i) => (
                <li key={i.dish_id}>
                  <div className="flex justify-between gap-3">
                    <span className="min-w-0">{i.name}</span>
                    <span className="tabular-nums">₹{i.line_total}</span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-muted">₹{i.unit_price} each</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <button disabled={busy} aria-label={`One less ${i.name}`} className={stepBtn} onClick={() => onQuantity(i.dish_id, i.quantity - 1)}>
                        −
                      </button>
                      <span className="w-5 text-center tabular-nums">{i.quantity}</span>
                      <button
                        disabled={busy || i.quantity >= 20}
                        aria-label={`One more ${i.name}`}
                        className={stepBtn}
                        onClick={() => onQuantity(i.dish_id, i.quantity + 1)}
                      >
                        +
                      </button>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
            <dl className="mt-4 space-y-1 border-t border-dashed border-line pt-4">
              <div className="flex justify-between text-muted">
                <dt>Delivery</dt>
                <dd>{cart.delivery_fee ? `₹${cart.delivery_fee}` : "Free"}</dd>
              </div>
              <div className="flex justify-between text-muted">
                <dt>Arrives in</dt>
                <dd>{cart.eta_minutes} min</dd>
              </div>
              <div className="flex justify-between text-base font-bold">
                <dt>Total</dt>
                <dd className="tabular-nums">₹{cart.total}</dd>
              </div>
            </dl>
            <SafetyReceipt cart={cart} budget={budget} />
            {cart.warnings.map((w) => (
              <p key={w} className="mt-3 rounded bg-mango-soft px-3 py-2 font-sans text-mango-ink">
                {w.replace("the user's", "your").replace("the user must", "you must")}
              </p>
            ))}
            <button
              disabled={busy}
              onClick={onReview}
              className="mt-4 w-full rounded-lg bg-leaf px-4 py-2.5 font-sans font-medium text-leaf-ink disabled:opacity-60"
            >
              Review order
            </button>
          </>
        )}
        {error && (
          <p role="alert" className="mt-3 rounded bg-chili-soft px-3 py-2 font-sans text-chili">
            {error}
          </p>
        )}
      </section>
    </div>
  );
}

/** What the server checked for this cart. Every line comes from its response, not from the chat model. */
function SafetyReceipt({ cart, budget }: { cart: CartView; budget: number }) {
  // A dish that breaks the profile has no reasons at all, so nothing is ticked for it.
  const shared = cart.items[0].safe_because.filter((r) => cart.items.every((i) => i.safe_because.includes(r)));
  const checks = [
    ...shared.map((r) => ({ ok: true, label: r.replace("_", " ") })),
    { ok: !!cart.restaurant?.is_open, label: cart.restaurant?.is_open ? "Restaurant is taking orders" : "Restaurant is closed" },
    { ok: cart.total <= budget, label: `${cart.total <= budget ? "Within" : "Over"} your ₹${budget} budget` },
  ];
  return (
    <div className="mt-4 border-t border-dashed border-line pt-4">
      <h3 className="text-xs text-muted">Checked for you</h3>
      <ul className="mt-1.5 space-y-1">
        {checks.map((c) => (
          <li key={c.label} className="flex gap-2">
            <span aria-hidden className={c.ok ? "text-leaf" : "text-chili"}>
              {c.ok ? "✓" : "!"}
            </span>
            <span className="first-letter:uppercase">{c.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function OrderCard({ order, busy, onCancel }: { order: OrderView; busy: boolean; onCancel: (id: string) => void }) {
  const cancelled = order.status === "CANCELLED";
  const active = !cancelled && order.status !== "DELIVERED";
  return (
    <section aria-label="Latest order" className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-lg font-bold" aria-live="polite">
          {cancelled ? "Order cancelled" : STEP_LABEL[order.status]}
        </h2>
        <span className="text-sm text-muted tabular-nums">₹{order.total}</span>
      </div>
      <p className="text-sm text-muted">
        {order.restaurant.name}
        {active && `, about ${Math.max(1, Math.ceil(order.seconds_remaining / 60))} min left (demo speed)`}
      </p>
      {!cancelled && (
        <ol className="mt-4 grid grid-cols-5 gap-1.5">
          {order.timeline.map((s) => (
            <li key={s.status} className="text-xs">
              <span className={`mb-1.5 block h-1.5 rounded-full transition-colors ${s.done ? "bg-leaf" : "bg-line"}`} />
              <span className={s.done ? "" : "text-muted"}>{STEP_LABEL[s.status]}</span>
            </li>
          ))}
        </ol>
      )}
      {order.can_cancel && (
        <button disabled={busy} onClick={() => onCancel(order.order_id)} className="mt-3 text-sm text-chili underline underline-offset-4">
          Cancel order
        </button>
      )}
    </section>
  );
}
