"use client";

import { useState } from "react";
import { Dialog } from "./dialog";
import { ChevronRight } from "./icons";
import { STEP_LABEL, type OrderView } from "./order-view";
import { btn } from "./ui";

const when = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

type Props = { orders: OrderView[]; busy: boolean; replacesCart: boolean; onReorder: (o: OrderView) => void };

/** Small screens: the same list, one tap away from the row under the chat. */
export function OrderHistoryDialog({ onClose, onReorder, ...rest }: Props & { onClose: () => void }) {
  return (
    <Dialog title="Earlier orders" onClose={onClose}>
      {(close) => (
        <OrderHistory
          {...rest}
          inDialog
          onReorder={(o) => {
            close(); // the answer is in the chat
            onReorder(o);
          }}
        />
      )}
    </Dialog>
  );
}

/** Everything but the order being tracked: one line each, details on tap. */
export function OrderHistory({ orders, busy, replacesCart, onReorder, inDialog = false }: Props & { inDialog?: boolean }) {
  const [all, setAll] = useState(inDialog);
  if (!orders.length) return null;
  return (
    <section aria-label="Earlier orders" className="px-1 text-sm">
      {!inDialog && <h2 className="text-caption text-muted">Earlier orders</h2>}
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
      {!inDialog && orders.length > 1 && (
        <button aria-expanded={all} onClick={() => setAll(!all)} className={`-ml-3 ${btn.quiet}`}>
          {all ? "Show fewer" : `Show ${orders.length - 1} more`}
        </button>
      )}
    </section>
  );
}
