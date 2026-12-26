import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { cartItems, carts, orderPreviews, orders, type Order, type OrderLine } from "@/lib/db/schema";
import { CONFIRMATION_TTL_SECONDS, HIGH_VALUE_THRESHOLD, isHighValue, uncheckedNote } from "@/lib/kernel";
import { randomId } from "@/lib/auth/tokens";
import { cartHash, lockCart, priceCart, requireDelivers, DELIVERY_FEE } from "./cart";
import { hoursNote, loadCatalogue } from "./catalogue";
import type { Actor } from "./context";
import { CommerceError } from "./errors";
import { reopenGroupOf } from "./reopen-group";
import { CANCELLABLE, deriveStatus, trackingView } from "./status";

/** Shared checks for preview and place: the cart must be orderable right now. */
async function orderableCart(actor: Actor, now: Date) {
  const p = await priceCart(actor, now);
  if (!p.lines.length || !p.restaurant) {
    throw new CommerceError("CART_EMPTY", "The cart is empty. Add dishes with add_to_cart first.");
  }
  requireDelivers(p.restaurant, actor.profile.city);
  if (p.unsafe.length) {
    const first = p.unsafe[0];
    throw new CommerceError(first.code, `Cart contains a dish this user can't have: ${first.reasons.join(" ")}`, {
      unsafe_items: p.unsafe,
    });
  }
  if (!p.open!.open) {
    throw new CommerceError("RESTAURANT_CLOSED", `${p.restaurant.name} is not taking orders right now (${p.open!.reason}).`, {
      restaurant_id: p.restaurant.id,
    });
  }
  const lines: OrderLine[] = p.lines.map((l) => ({
    dishId: l.dish.id,
    name: l.dish.name,
    unitPrice: l.dish.price,
    quantity: l.quantity,
  }));
  return { ...p, restaurant: p.restaurant, lines, hash: cartHash(p.restaurant.id, lines) };
}

function linesView(lines: OrderLine[]) {
  return lines.map((l) => ({
    dish_id: l.dishId,
    name: l.name,
    unit_price: l.unitPrice,
    quantity: l.quantity,
    line_total: l.unitPrice * l.quantity,
  }));
}

// ---------- preview_order ----------

export async function previewOrder(actor: Actor, now = new Date()) {
  const c = await orderableCart(actor, now);
  const db = await getDb();
  const highValue = isHighValue(c.total);
  const overBudget = c.total > actor.profile.budget;
  const id = randomId("cnf");
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_SECONDS * 1000);

  await db.insert(orderPreviews).values({
    id,
    userId: actor.userId,
    restaurantId: c.restaurant.id,
    cartHash: c.hash,
    lines: c.lines,
    subtotal: c.subtotal,
    deliveryFee: DELIVERY_FEE,
    total: c.total,
    prepMinutes: c.prep,
    travelMinutes: c.travel,
    etaMinutes: c.prep + c.travel,
    highValue,
    expiresAt,
    createdAt: now,
  });

  const allergyWarning = uncheckedNote(actor.profile.allergens);
  const must: string[] = ["Show this summary to the user and get an explicit yes before calling place_order."];
  if (highValue) must.push(`Total ₹${c.total} is above ₹${HIGH_VALUE_THRESHOLD}: ask the user to confirm this amount specifically. place_order refuses the first call and asks for this second yes; then call it again with acknowledge_high_value=true.`);
  if (overBudget) must.push(`Total ₹${c.total} exceeds the user's budget of ₹${actor.profile.budget}: tell the user. place_order refuses the first call; call it again with acknowledge_over_budget=true only if they still want it.`);

  if (allergyWarning) must.push(allergyWarning);
  const hours = hoursNote(c.restaurant, now);
  if (hours.hours_warning) must.push(`${hours.hours_warning} Tell the user before they confirm.`);

  return {
    confirmation_id: id,
    expires_at: expiresAt.toISOString(),
    expires_in_seconds: CONFIRMATION_TTL_SECONDS,
    restaurant: { restaurant_id: c.restaurant.id, name: c.restaurant.name },
    items: linesView(c.lines),
    subtotal: c.subtotal,
    delivery_fee: DELIVERY_FEE,
    total: c.total,
    eta_minutes: c.prep + c.travel,
    delivery_address: actor.profile.address,
    budget: actor.profile.budget,
    over_budget: overBudget,
    high_value: highValue,
    ...(allergyWarning ? { allergy_warning: allergyWarning } : {}),
    ...hours,
    requires: { acknowledge_high_value: highValue, acknowledge_over_budget: overBudget },
    instructions: must,
  };
}

// ---------- place_order ----------

export type PlaceOrderInput = {
  confirmation_id: string;
  acknowledge_high_value?: boolean;
  acknowledge_over_budget?: boolean;
};

/**
 * The confirmation id is checked HERE, in code, not by the model:
 *   exists + belongs to this user + unused + unexpired + cart unchanged since preview.
 * Above ₹2,000 or over budget it takes two calls: the first is always refused, even with the
 * acknowledgements set, so a client can't agree on the user's behalf before asking them.
 * A prompt (or injected restaurant text) can't produce a valid id; only preview_order can.
 */
export async function placeOrder(actor: Actor, input: PlaceOrderInput, now = new Date()) {
  const id = (input.confirmation_id ?? "").trim();
  if (!id) {
    throw new CommerceError("CONFIRMATION_REQUIRED", "place_order needs the confirmation_id returned by preview_order.");
  }
  const db = await getDb();
  const preview = await db.query.orderPreviews.findFirst({
    where: and(eq(orderPreviews.id, id), eq(orderPreviews.userId, actor.userId)),
  });
  if (!preview) {
    throw new CommerceError("CONFIRMATION_INVALID", "Unknown confirmation_id. Call preview_order to get a valid one.");
  }
  if (preview.usedAt) {
    const existing = await db.query.orders.findFirst({ where: eq(orders.previewId, preview.id) });
    throw new CommerceError("CONFIRMATION_USED", "This confirmation_id was already used to place an order.", {
      order_id: existing?.id,
    });
  }
  if (preview.expiresAt <= now) {
    throw new CommerceError("CONFIRMATION_EXPIRED", "This confirmation_id has expired. Call preview_order again and re-confirm with the user.");
  }

  const c = await orderableCart(actor, now);
  if (c.hash !== preview.cartHash) {
    throw new CommerceError("CART_CHANGED", "The cart changed after preview. Call preview_order again and re-confirm with the user.");
  }
  const firstAsk = !preview.ackRequestedAt;
  const missing: string[] = [];
  if (preview.highValue && (firstAsk || !input.acknowledge_high_value)) missing.push("acknowledge_high_value");
  if (preview.total > actor.profile.budget && (firstAsk || !input.acknowledge_over_budget)) missing.push("acknowledge_over_budget");
  if (missing.length) {
    if (firstAsk) await db.update(orderPreviews).set({ ackRequestedAt: now }).where(eq(orderPreviews.id, preview.id));
    const code = missing[0] === "acknowledge_high_value" ? "HIGH_VALUE_ACK_REQUIRED" : "OVER_BUDGET_ACK_REQUIRED";
    throw new CommerceError(
      code,
      `Not placed. Total ₹${preview.total} needs a second yes from the user. Tell them the amount and ask again. Only if they agree, call place_order again with the same confirmation_id and ${missing.map((m) => `${m}=true`).join(", ")}.`,
      { missing_acknowledgements: missing, total: preview.total, budget: actor.profile.budget, high_value_threshold: HIGH_VALUE_THRESHOLD },
    );
  }

  const order = await db.transaction(async (tx) => {
    // Checked again under the lock: a dish could have been added since the check above.
    await lockCart(tx, actor.userId);
    const inCart = await tx.select().from(cartItems).where(eq(cartItems.userId, actor.userId));
    if (inCart.length && cartHash(preview.restaurantId, inCart) !== preview.cartHash) {
      throw new CommerceError("CART_CHANGED", "The cart changed after preview. Call preview_order again and re-confirm with the user.");
    }
    // Single-use: the conditional update wins exactly once even under concurrent calls.
    const claimed = await tx
      .update(orderPreviews)
      .set({ usedAt: now })
      .where(and(eq(orderPreviews.id, preview.id), isNull(orderPreviews.usedAt)))
      .returning({ id: orderPreviews.id });
    if (!claimed.length) throw new CommerceError("CONFIRMATION_USED", "This confirmation_id was already used to place an order.");
    if (!inCart.length) throw new CommerceError("CART_CHANGED", "The cart was emptied after preview. Nothing was ordered.");

    const [o] = await tx
      .insert(orders)
      .values({
        id: randomId("ord", 9),
        userId: actor.userId,
        restaurantId: preview.restaurantId,
        previewId: preview.id,
        lines: preview.lines,
        subtotal: preview.subtotal,
        deliveryFee: preview.deliveryFee,
        total: preview.total,
        prepMinutes: preview.prepMinutes,
        travelMinutes: preview.travelMinutes,
        etaMinutes: preview.etaMinutes,
        deliveryAddress: actor.profile.address, // always the profile address — never a tool argument
        placedAt: now,
      })
      .returning();
    await tx.delete(cartItems).where(eq(cartItems.userId, actor.userId));
    await tx.update(carts).set({ restaurantId: null, updatedAt: now }).where(eq(carts.userId, actor.userId));
    return o;
  });

  return orderView(order, now, c.restaurant.name);
}

// ---------- track / cancel / list ----------

async function findOrder(actor: Actor, orderId?: string): Promise<Order> {
  const db = await getDb();
  const o = orderId
    ? await db.query.orders.findFirst({ where: and(eq(orders.id, orderId.trim()), eq(orders.userId, actor.userId)) })
    : await db.query.orders.findFirst({ where: eq(orders.userId, actor.userId), orderBy: desc(orders.placedAt) });
  // Another user's order id looks exactly like a missing one: no cross-user leaks.
  if (!o) throw new CommerceError("NOT_FOUND", orderId ? `No order ${orderId} for this user.` : "This user has no orders yet.");
  return o;
}

async function restaurantName(id: string) {
  return (await loadCatalogue()).restaurants.get(id)?.name ?? id;
}

export function orderView(o: Order, now: Date, restaurant: string) {
  return {
    order_id: o.id,
    restaurant: { restaurant_id: o.restaurantId, name: restaurant },
    items: linesView(o.lines),
    total: o.total,
    eta_minutes: o.etaMinutes,
    delivery_address: o.deliveryAddress,
    placed_at: o.placedAt.toISOString(),
    ...trackingView(o, now),
  };
}

export async function trackOrder(actor: Actor, orderId?: string, now = new Date()) {
  const o = await findOrder(actor, orderId);
  return orderView(o, now, await restaurantName(o.restaurantId));
}

export async function cancelOrder(actor: Actor, orderId: string, now = new Date()) {
  const o = await findOrder(actor, orderId);
  const status = deriveStatus(o, now);
  if (!CANCELLABLE.includes(status)) {
    throw new CommerceError(
      "CANNOT_CANCEL",
      status === "CANCELLED" ? "This order is already cancelled." : `Order is ${status}; it can only be cancelled before it is out for delivery.`,
      { status },
    );
  }
  const db = await getDb();
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(orders)
      .set({ cancelledAt: now })
      .where(and(eq(orders.id, o.id), isNull(orders.cancelledAt)))
      .returning();
    if (row) await reopenGroupOf(tx, row, now);
    return row;
  });
  if (!updated) throw new CommerceError("CANNOT_CANCEL", "This order is already cancelled.", { status: "CANCELLED" });
  return orderView(updated, now, await restaurantName(o.restaurantId));
}

export async function listOrders(actor: Actor, limit = 10, now = new Date()) {
  const db = await getDb();
  const rows = await db.query.orders.findMany({
    where: eq(orders.userId, actor.userId),
    orderBy: desc(orders.placedAt),
    limit,
  });
  return Promise.all(rows.map(async (o) => orderView(o, now, await restaurantName(o.restaurantId))));
}
