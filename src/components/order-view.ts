export const STEP_LABEL: Record<string, string> = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

export type OrderView = {
  order_id: string;
  status: string;
  restaurant: { name: string };
  items: { dish_id: string; name: string; quantity: number }[];
  delivery_address: string;
  total: number;
  /** The delivery time promised when the order was placed. */
  eta_minutes: number;
  placed_at: string;
  estimated_delivery_at: string;
  seconds_remaining: number;
  can_cancel: boolean;
  timeline: { status: string; done: boolean }[];
};

export const isActive = (o: OrderView) => o.status !== "DELIVERED" && o.status !== "CANCELLED";

/**
 * Demo orders play out faster than real time. Shown in delivery minutes, the time left starts at
 * the ETA the chat promised and counts down to it, instead of contradicting it.
 */
export function arrival(o: Pick<OrderView, "eta_minutes" | "placed_at" | "estimated_delivery_at">, secondsLeft: number) {
  const total = (Date.parse(o.estimated_delivery_at) - Date.parse(o.placed_at)) / 1000;
  const share = total > 0 ? Math.min(1, secondsLeft / total) : 0;
  return { minutes: Math.max(1, Math.ceil(o.eta_minutes * share)), faster: total < o.eta_minutes * 60 * 0.9 };
}
