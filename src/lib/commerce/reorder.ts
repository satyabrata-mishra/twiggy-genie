import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { cartItems, carts, orders } from "@/lib/db/schema";
import { checkDish } from "@/lib/kernel";
import { lockCart, requireDelivers, viewCart } from "./cart";
import { getRestaurant, loadCatalogue, restaurantOpen } from "./catalogue";
import { policyOf, type Actor } from "./context";
import { CommerceError } from "./errors";

/**
 * Puts a past order in the cart again, at today's prices. Every dish is checked against today's
 * rules before the cart is touched: an order from before a new allergy is refused as a whole,
 * and the cart stays as it was. It only fills the cart. Ordering still takes a preview and a yes.
 */
export async function reorder(actor: Actor, orderId: string, now = new Date()) {
  const db = await getDb();
  const order = await db.query.orders.findFirst({ where: and(eq(orders.id, orderId.trim()), eq(orders.userId, actor.userId)) });
  if (!order) throw new CommerceError("NOT_FOUND", `No order ${orderId} for this user.`);

  const cat = await loadCatalogue();
  const lines = order.lines.map((l) => {
    const dish = cat.dishes.get(l.dishId);
    if (!dish) throw new CommerceError("INVALID_INPUT", `${l.name} is no longer on the menu.`);
    return { dish, quantity: l.quantity };
  });
  const unsafe = lines.map((l) => ({ dish: l.dish, violations: checkDish(policyOf(actor), l.dish).violations })).filter((x) => x.violations.length);
  if (unsafe.length) {
    const violations = unsafe.flatMap((x) => x.violations);
    throw new CommerceError(violations[0].code, `Not added. ${violations.map((v) => v.message).join(" ")}`, { dish_ids: unsafe.map((x) => x.dish.id), violations });
  }
  const r = await getRestaurant(order.restaurantId);
  requireDelivers(r, actor.profile.city);
  const open = restaurantOpen(r, now);
  if (!open.open) throw new CommerceError("RESTAURANT_CLOSED", `${r.name} is not taking orders right now (${open.reason}).`, { restaurant_id: r.id, open_hours: r.openHours });

  await db.transaction(async (tx) => {
    await lockCart(tx, actor.userId);
    await tx.delete(cartItems).where(eq(cartItems.userId, actor.userId));
    await tx.insert(cartItems).values(lines.map((l) => ({ userId: actor.userId, dishId: l.dish.id, quantity: l.quantity })));
    await tx.update(carts).set({ restaurantId: r.id, updatedAt: now }).where(eq(carts.userId, actor.userId));
  });
  return viewCart(actor, now);
}
