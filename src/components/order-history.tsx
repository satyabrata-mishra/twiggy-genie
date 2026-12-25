"use client";

import { useState } from "react";
import { ChevronRight } from "./icons";
import { STEP_LABEL, type OrderView } from "./order-view";
import { btn } from "./ui";

const when = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Everything but the order being tracked: one line each, details on tap. */
export function OrderHistory({ orders, busy, replacesCart, onReorder }: { orders: OrderView[]; busy: boolean; replacesCart: boolean; onReorder: (o: OrderView) => void }) {
  const [all, setAll] = useState(false);
  if (!orders.length) return null;
  return (
    <section aria-label="Earlier orders" className="px-1 text-sm">
      <h2 className="text-caption text-muted">Earlier orders</h2>
      <ul>
        {(all ? orders : orders.slice(0, 1)).map((o) => (
          <li key={o.order_id}>
            <details className="group">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 [&::-webkit-details-marker]:hidden">
                <ChevronRight className="-ml-1 text-muted transition-transform group-open:rotate-90" />
                <span className="min-w-0 flex-1 truncate">
                  {STEP_LABEL[o.status]} · {o.restaurant.name}
                </span>
                <span className="tabular-nums">₹{o.total}</span>
              </summary>
              <div className="space-y-1 pb-3 pl-5 text-muted">
                {o.items.map((i) => (
                  <p key={i.dish_id}>
                    {i.quantity} × {i.name}
                  </p>
                ))}
                <p>Placed {when.format(new Date(o.placed_at))}</p>
                <p>To: {o.delivery_address}</p>
                <p>Order ID: {o.order_id}</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2">
                  <button disabled={busy} onClick={() => onReorder(o)} aria-label={`Order again from ${o.restaurant.name}: ${o.items.map((i) => i.name).join(", ")}`} className={`text-ink ${btn.secondary}`}>
                    Order again
                  </button>
                  {replacesCart && <span>Replaces your current cart</span>}
                </div>
              </div>
            </details>
          </li>
        ))}
      </ul>
      {orders.length > 1 && (
        <button aria-expanded={all} onClick={() => setAll(!all)} className={`-ml-3 ${btn.quiet}`}>
          {all ? "Show fewer" : `Show ${orders.length - 1} more`}
        </button>
      )}
    </section>
  );
}
