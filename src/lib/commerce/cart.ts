import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb, type DB } from "@/lib/db";
import { cartItems, carts, type Dish, type Restaurant } from "@/lib/db/schema";
import {
  checkDish,
  HIGH_VALUE_THRESHOLD,
  isHighValue,
  MAX_QUANTITY_PER_LINE,
  safetyReceipt,
  travelMinutes,
  uncheckedNote,
  hoursWarning,
} from "@/lib/kernel";
import { getDish, getRestaurant, loadCatalogue, restaurantOpen } from "./catalogue";
import { locationOf, policyOf, type Actor } from "./context";
import { CommerceError } from "./errors";

/** Free delivery keeps "under ₹X" unambiguous: the total is exactly what the user pays. */
export const DELIVERY_FEE = 0;

type CartLine = { dish: Dish; quantity: number };
type CartState = { restaurant: Restaurant | null; lines: CartLine[] };

async function readCart(userId: string): Promise<CartState> {
  const db = await getDb();
  const cat = await loadCatalogue();
  const rows = await db.select().from(cartItems).where(eq(cartItems.userId, userId));
  const lines = rows
    .map((r) => ({ dish: cat.dishes.get(r.dishId)!, quantity: r.quantity }))
    .filter((l) => l.dish)
    .sort((a, b) => a.dish.id.localeCompare(b.dish.id));
  const restaurant = lines.length ? (cat.restaurants.get(lines[0].dish.restaurantId) ?? null) : null;
  return { restaurant, lines };
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Makes cart changes for one user happen one at a time. Without it, two adds at once both
 * read an empty cart, and it could end up holding dishes from two restaurants.
 */
export async function lockCart(tx: Tx, userId: string) {
  await tx.insert(carts).values({ userId }).onConflictDoNothing();
  await tx.select({ id: carts.userId }).from(carts).where(eq(carts.userId, userId)).for("update");
}

/** Other cities are hundreds of km away, so their restaurants can't deliver here. */
export function requireDelivers(r: Restaurant, city: string) {
  if (r.city === city) return;
  throw new CommerceError("OUT_OF_AREA", `${r.name} is in ${r.city} and doesn't deliver to ${city}. Tell the user, and offer something from a restaurant in ${city} instead.`, {
    restaurant_id: r.id,
    restaurant_city: r.city,
    user_city: city,
  });
}

/** Hash of exactly what is in the cart. A confirmation id is bound to this. */
export function cartHash(restaurantId: string, lines: { dishId: string; quantity: number }[]): string {
  const canon = [...lines]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((l) => `${l.dishId}x${l.quantity}`)
    .join(",");
  return createHash("sha256").update(`${restaurantId}|${canon}`).digest("hex");
}

export type AddToCartInput = {
  dish_id: string;
  quantity?: number;
  /** "add" (default) increases quantity; "set" sets it exactly, 0 removes the line. */
  mode?: "add" | "set";
  /** Empty a cart from another restaurant first. Without it, mixing restaurants is an error. */
  replace_cart?: boolean;
};

export async function addToCart(actor: Actor, input: AddToCartInput, now = new Date()) {
  const mode = input.mode ?? "add";
  const qty = input.quantity ?? 1;
  if (!Number.isInteger(qty) || qty < (mode === "set" ? 0 : 1) || qty > MAX_QUANTITY_PER_LINE) {
    throw new CommerceError(
      "INVALID_INPUT",
      `quantity must be ${mode === "set" ? "0" : "1"}–${MAX_QUANTITY_PER_LINE}${mode === "set" ? " (0 removes the dish)" : ""}.`,
    );
  }
  const dish = await getDish(input.dish_id);
  const db = await getDb();
  const cat = await loadCatalogue();
  const removing = mode === "set" && qty === 0;

  if (!removing) {
    // GUARDRAIL (M5): enforced here, in code, for every client.
    const verdict = checkDish(policyOf(actor), dish);
    if (!verdict.allowed) {
      const v = verdict.violations[0];
      throw new CommerceError(v.code, `Not added. ${verdict.violations.map((x) => x.message).join(" ")}`, {
        dish_id: dish.id,
        violations: verdict.violations,
        hint: "Suggest a safe alternative with search_restaurants or get_menu; do not retry this dish.",
      });
    }
    const r = await getRestaurant(dish.restaurantId);
    requireDelivers(r, actor.profile.city);
    const open = restaurantOpen(r, now);
    if (!open.open) {
      throw new CommerceError("RESTAURANT_CLOSED", `${r.name} is not taking orders right now (${open.reason}).`, {
        restaurant_id: r.id,
        open_hours: r.openHours,
      });
    }
  }

  await db.transaction(async (tx) => {
    await lockCart(tx, actor.userId);
    const existing = await tx.select().from(cartItems).where(eq(cartItems.userId, actor.userId));

    const otherId = existing.map((e) => cat.dishes.get(e.dishId)?.restaurantId).find((id) => id && id !== dish.restaurantId);

    if (!removing && otherId) {
      if (!input.replace_cart) {
        const other = cat.restaurants.get(otherId);
        throw new CommerceError(
          "CART_RESTAURANT_CONFLICT",
          `Your cart has items from ${other?.name ?? otherId}. A cart can only hold one restaurant. ` +
            `Ask the user, then call add_to_cart again with replace_cart=true to start a new cart.`,
          { cart_restaurant_id: otherId },
        );
      }
      await tx.delete(cartItems).where(eq(cartItems.userId, actor.userId));
      existing.length = 0;
    }

    const current = existing.find((e) => e.dishId === dish.id);
    const next = mode === "set" ? qty : (current?.quantity ?? 0) + qty;
    if (next > MAX_QUANTITY_PER_LINE) {
      throw new CommerceError("INVALID_INPUT", `At most ${MAX_QUANTITY_PER_LINE} of one dish per order.`);
    }
    const where = and(eq(cartItems.userId, actor.userId), eq(cartItems.dishId, dish.id));
    if (next === 0) {
      if (!current) throw new CommerceError("NOT_FOUND", `${dish.name} is not in the cart.`);
      await tx.delete(cartItems).where(where);
    } else if (current) {
      await tx.update(cartItems).set({ quantity: next }).where(where);
    } else {
      await tx.insert(cartItems).values({ userId: actor.userId, dishId: dish.id, quantity: next });
    }

    const remaining = existing.filter((e) => e.dishId !== dish.id).length + (next > 0 ? 1 : 0);
    await tx
      .update(carts)
      .set({ restaurantId: remaining ? dish.restaurantId : null, updatedAt: now })
      .where(eq(carts.userId, actor.userId));
  });

  return viewCart(actor, now);
}

/** Everything preview_order needs, computed once. Lines are re-checked against the kernel. */
export async function priceCart(actor: Actor, now = new Date()) {
  const { restaurant, lines } = await readCart(actor.userId);
  const policy = policyOf(actor);
  const travel = restaurant ? travelMinutes(restaurant, locationOf(actor)) : 0;
  const prep = lines.length ? Math.max(...lines.map((l) => l.dish.prepMinutes)) : 0;
  const subtotal = lines.reduce((s, l) => s + l.dish.price * l.quantity, 0);
  const total = lines.length ? subtotal + DELIVERY_FEE : 0;
  const unsafe = lines
    .map((l) => ({ l, v: checkDish(policy, l.dish) }))
    .filter((x) => !x.v.allowed)
    .map((x) => ({
      dish_id: x.l.dish.id,
      name: x.l.dish.name,
      code: x.v.violations[0].code,
      reasons: x.v.violations.map((v) => v.message),
    }));
  return { restaurant, lines, travel, prep, subtotal, total, unsafe, open: restaurant ? restaurantOpen(restaurant, now) : null };
}

export async function viewCart(actor: Actor, now = new Date()) {
  const p = await priceCart(actor, now);
  const budget = actor.profile.budget;
  const warnings: string[] = [];
  if (p.open && !p.open.open) warnings.push(`${p.restaurant!.name} is closed right now (${p.open.reason}).`);
  const hours = p.restaurant && p.open?.open ? hoursWarning(p.restaurant, now) : null;
  if (hours) warnings.push(hours);
  // Left over from before the user moved. It can't be ordered (OUT_OF_AREA), only removed.
  if (p.restaurant && p.restaurant.city !== actor.profile.city) {
    warnings.push(`${p.restaurant.name} is in ${p.restaurant.city}, not ${actor.profile.city}. Delivery takes about ${p.prep + p.travel} minutes. Tell the user.`);
  }
  if (p.unsafe.length) warnings.push(`Remove unsafe items before ordering: ${p.unsafe.map((u) => u.name).join(", ")}.`);
  const allergyWarning = p.lines.length ? uncheckedNote(actor.profile.allergens) : null;
  if (allergyWarning) warnings.push(allergyWarning);
  if (p.lines.length && p.total > budget) warnings.push(`Total ₹${p.total} is over the user's budget of ₹${budget}.`);
  if (isHighValue(p.total)) warnings.push(`Total is above ₹${HIGH_VALUE_THRESHOLD}; the user must confirm this amount explicitly.`);

  return {
    restaurant: p.restaurant
      ? { restaurant_id: p.restaurant.id, name: p.restaurant.name, is_open: p.open!.open }
      : null,
    items: p.lines.map((l) => ({
      dish_id: l.dish.id,
      name: l.dish.name,
      unit_price: l.dish.price,
      quantity: l.quantity,
      line_total: l.dish.price * l.quantity,
      veg_type: l.dish.vegType,
      spice_level: l.dish.spiceLevel,
      safe_because: safetyReceipt(policyOf(actor), l.dish),
    })),
    item_count: p.lines.reduce((s, l) => s + l.quantity, 0),
    subtotal: p.subtotal,
    delivery_fee: p.lines.length ? DELIVERY_FEE : 0,
    total: p.total,
    eta_minutes: p.lines.length ? p.prep + p.travel : null,
    budget,
    over_budget: p.lines.length > 0 && p.total > budget,
    high_value: isHighValue(p.total),
    warnings,
  };
}

export type CartView = Awaited<ReturnType<typeof viewCart>>;
