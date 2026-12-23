import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { orders, type OrderLine } from "@/lib/db/schema";
import { checkDish } from "@/lib/kernel";
import { DELIVERY_FEE } from "./cart";
import { loadCatalogue, restaurantOpen } from "./catalogue";
import { policyOf, type Actor } from "./context";

export type Usual = {
  restaurant: { restaurant_id: string; name: string };
  items: { dish_id: string; name: string; quantity: number }[];
  /** At today's prices, not what it cost last time. */
  total: number;
  times: number;
  available: boolean;
  unavailable_reason?: string;
};

const signature = (lines: OrderLine[]) => lines.map((l) => `${l.dishId}x${l.quantity}`).sort().join(",");

/**
 * "Your usual": the exact order this user has placed most often (the latest wins a tie),
 * from their last 50 orders. Derived from order history, so there is nothing to keep in
 * sync. It is re-checked against today's profile: a new allergy makes it unavailable.
 */
export async function usualFor(actor: Actor, now = new Date()): Promise<Usual | null> {
  const db = await getDb();
  const rows = await db.query.orders.findMany({
    where: and(eq(orders.userId, actor.userId), isNull(orders.cancelledAt)),
    orderBy: desc(orders.placedAt),
    limit: 50,
  });
  const groups = new Map<string, { times: number; order: (typeof rows)[number] }>();
  for (const o of rows) {
    const g = groups.get(signature(o.lines));
    if (g) g.times++;
    else groups.set(signature(o.lines), { times: 1, order: o });
  }
  // Map keeps newest-first order and the sort is stable, so ties go to the latest.
  const best = [...groups.values()].sort((a, b) => b.times - a.times)[0];
  if (!best) return null;

  const cat = await loadCatalogue();
  const r = cat.restaurants.get(best.order.restaurantId)!;
  const unsafe = best.order.lines.flatMap((l) => {
    const d = cat.dishes.get(l.dishId);
    return d ? checkDish(policyOf(actor), d).violations.map((v) => v.message) : [`${l.name} is no longer on the menu.`];
  });
  const open = restaurantOpen(r, now);
  const reason = unsafe[0] ?? (r.city !== actor.profile.city ? `${r.name} is in ${r.city}.` : open.open ? undefined : `${r.name} is closed (${open.reason}).`);
  return {
    restaurant: { restaurant_id: r.id, name: r.name },
    items: best.order.lines.map((l) => ({ dish_id: l.dishId, name: l.name, quantity: l.quantity })),
    total: best.order.lines.reduce((s, l) => s + (cat.dishes.get(l.dishId)?.price ?? l.unitPrice) * l.quantity, DELIVERY_FEE),
    times: best.times,
    available: !reason,
    ...(reason ? { unavailable_reason: reason } : {}),
  };
}
