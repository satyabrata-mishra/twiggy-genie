"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { CartView } from "@/lib/commerce/cart";
import { arrival, isActive, STEP_LABEL, type OrderView } from "./order-view";
import { outOfArea, sharedChecks } from "./confirmation";
import { Rating, type FactsById } from "./dish-facts";
import { Flash } from "./flash";
import { OrderHistory } from "./order-history";
import { Check, Minus, Plus } from "./icons";
import { Spinner } from "./spinner";
import { btn, errorBox, warnBox } from "./ui";
import { toYou } from "./user-copy";

// aria-disabled while busy, not disabled: a disabled button would drop keyboard focus on every tap.
const stepBtn =
  "grid size-11 place-items-center rounded-lg border border-line-strong hover:border-leaf disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

type Props = {
  cart: CartView | null;
  facts: FactsById;
  budget: number;
  address: string;
  /** The latest order, kept live while it is on its way. */
  order: OrderView | null;
  earlier: OrderView[];
  error: string | null;
  busy: boolean;
  /** Separate from busy: an order can be cancelled while Genie is still writing. */
  cancelBusy: boolean;
  onQuantity: (dishId: string, quantity: number) => Promise<unknown>;
  onCancel: (orderId: string) => void;
  onReview: () => void;
  /** The chat already shows this exact cart with a confirm button. */
  awaitingYes: boolean;
};

export function CartPanel({ cart, facts, budget, address, order, earlier, error, busy, cancelBusy, onQuantity, onCancel, onReview, awaitingYes }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const active = !!order && isActive(order);
  const away = outOfArea(cart);

  async function change(dishId: string, quantity: number) {
    if (busy) return;
    await onQuantity(dishId, quantity);
    if (quantity === 0) heading.current?.focus(); // its buttons are gone
  }

  return (
    <div className="space-y-4">
      {order && active && <OrderCard key={order.order_id} order={order} busy={cancelBusy} onCancel={onCancel} />}
      <section aria-label="Your cart" className="ticket px-[min(1rem,5vw)] pt-4 lg:pt-5 text-sm tabular-nums">
        <h2 ref={heading} tabIndex={-1} className="text-center font-display text-heading">Your cart</h2>
        {!cart && !error && <p className="py-6 text-center text-leaf"><Spinner label="Loading your cart" className="size-8" /></p>}
        {cart?.items.length === 0 && <p className="py-6 text-center text-muted">Nothing here yet. Tell Genie what you feel like eating.</p>}
        {!!cart?.items.length && (
          <>
            <p className="mt-1 text-center text-muted">{[cart.restaurant?.name, facts[cart.items[0].dish_id]?.cuisine].filter(Boolean).join(" · ")}</p>
            <p className="mt-4 flex justify-between text-heading">
              <span>Total</span>
              <Flash value={cart.total}>₹{cart.total}</Flash>
            </p>
            {!away && (
              <p className="mt-1 text-muted">
                Arrives in {cart.eta_minutes} min · {cart.delivery_fee ? `₹${cart.delivery_fee}` : "Free"} delivery
              </p>
            )}
            <p className="text-muted">To: {address}</p>
            {/* Both states are 44px tall, so the steppers below stay under the finger. */}
            {away ? null : awaitingYes ? (
              <p className="mt-4 flex min-h-11 items-center justify-center text-muted">Ready to order. Confirm it in the chat.</p>
            ) : (
              <button disabled={busy} onClick={onReview} className={`mt-4 w-full ${btn.primary}`}>
                Review order
              </button>
            )}
            <ul className="mt-4 space-y-3 border-t border-dashed border-line pt-4">
              {cart.items.map((i) => (
                <li key={i.dish_id}>
                  <div className="flex justify-between gap-3">
                    <span className="min-w-0">
                      {i.name}
                      <Rating of={facts[i.dish_id]} />
                    </span>
                    <span className="tabular-nums">₹{i.line_total}</span>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-3 tight:flex-wrap">
                    <span className="text-caption text-muted">₹{i.unit_price} each</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <button aria-disabled={busy} aria-label={`One less ${i.name}`} className={stepBtn} onClick={() => change(i.dish_id, i.quantity - 1)}>
                        <Minus />
                      </button>
                      <span className="w-5 text-center tabular-nums">{i.quantity}</span>
                      <button
                        aria-disabled={busy}
                        disabled={i.quantity >= 20}
                        aria-label={`One more ${i.name}`}
                        className={stepBtn}
                        onClick={() => change(i.dish_id, i.quantity + 1)}
                      >
                        <Plus />
                      </button>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
            {cart.warnings.map((w) => (
              <p key={w} className={`mt-4 ${warnBox}`}>
                {toYou(w)}
              </p>
            ))}
            {!away && <SafetyReceipt cart={cart} budget={budget} />}
          </>
        )}
        {error && (
          <p role="alert" className={`mt-3 ${errorBox}`}>
            {error}
          </p>
        )}
      </section>
      <OrderHistory orders={order && !active ? [order, ...earlier] : earlier} />
    </div>
  );
}

/** What the server checked for this cart. Every line comes from its response, not from the chat model. */
function SafetyReceipt({ cart, budget }: { cart: CartView; budget: number }) {
  // Only what passed. Anything that didn't is already a warning right above, with the details.
  const checks = [
    ...sharedChecks(cart.items),
    ...(cart.restaurant?.is_open && !cart.warnings.some((w) => w.includes("posts its hours")) ? ["Restaurant is taking orders"] : []),
    ...(cart.total <= budget ? [`Within your ₹${budget} budget`] : []),
  ];
  if (!checks.length) return null;
  return (
    <div className="mt-4 border-t border-dashed border-line pt-4">
      <h3 className="text-caption text-muted">Checked for you</h3>
      <ul className="mt-2 space-y-1">
        {checks.map((c) => (
          <li key={c} className="flex gap-2">
            <Check className="text-leaf" />
            <span className="first-letter:uppercase">{c}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function OrderCard({ order, busy, onCancel }: { order: OrderView; busy: boolean; onCancel: (id: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const left = useCountdown(order.seconds_remaining);
  const { minutes, faster } = arrival(order, left);
  return (
    <section aria-label="Latest order" className="rounded-2xl border border-line bg-surface p-[min(1rem,5vw)] lg:p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-heading" aria-live="polite">
          {STEP_LABEL[order.status]}
        </h2>
        <span className="text-sm text-muted tabular-nums">₹{order.total}</span>
      </div>
      <p className="text-sm text-muted">
        {order.restaurant.name} · Arrives in {minutes} min
      </p>
      <p className="text-sm text-muted">To: {order.delivery_address}</p>
      <ol className="mt-4 grid grid-cols-5 gap-2 tight:grid-cols-1">
        {order.timeline.map((s) => (
          <li key={s.status} className="text-caption">
            <span className={`mb-2 block h-1.5 rounded-full transition-colors ${s.done ? "bg-leaf" : "bg-line"}`} />
            <span className={s.done ? "" : "text-muted"}>{STEP_LABEL[s.status]}</span>
          </li>
        ))}
      </ol>
      {faster && <p className="mt-3 text-caption text-muted">Demo: runs faster than real time</p>}
      {order.can_cancel &&
        (confirming ? (
          <div role="group" aria-label="Cancel this order?" className="mt-4 border-t border-line pt-4">
            <p className="font-medium">Cancel this order?</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                autoFocus
                onClick={() => {
                  flushSync(() => setConfirming(false));
                  cancelRef.current?.focus();
                }}
                className={btn.secondary}
              >
                Keep it
              </button>
              <button disabled={busy} onClick={() => onCancel(order.order_id)} className={btn.danger}>
                Yes, cancel it
              </button>
            </div>
          </div>
        ) : (
          <button ref={cancelRef} disabled={busy} onClick={() => setConfirming(true)} className="mt-1 min-h-11 text-sm text-chili underline underline-offset-4">
            Cancel order
          </button>
        ))}
    </section>
  );
}

/** Seconds left, counted down here between the server's updates. */
function useCountdown(seconds: number) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const start = Date.now();
    const tick = () => setLeft(Math.max(0, seconds - (Date.now() - start) / 1000));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [seconds]);
  return left;
}
