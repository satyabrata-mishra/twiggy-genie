import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { cartItems, carts, type Dish, type Restaurant } from "@/lib/db/schema";
import {
  checkDish,
  HIGH_VALUE_THRESHOLD,
  isHighValue,
  MAX_QUANTITY_PER_LINE,
  safetyReceipt,
  travelMinutes,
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
  const cart = await db.query.carts.findFirst({ where: eq(carts.userId, userId) });
  const rows = await db.select().from(cartItems).where(eq(cartItems.userId, userId));
  const lines = rows
    .map((r) => ({ dish: cat.dishes.get(r.dishId)!, quantity: r.quantity }))
    .filter((l) => l.dish)
    .sort((a, b) => a.dish.id.localeCompare(b.dish.id));
  const restaurant = cart?.restaurantId && lines.length ? (cat.restaurants.get(cart.restaurantId) ?? null) : null;
  return { restaurant, lines };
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
    const open = restaurantOpen(r, now);
    if (!open.open) {
      throw new CommerceError("RESTAURANT_CLOSED", `${r.name} is not taking orders right now (${open.reason}).`, {
        restaurant_id: r.id,
        open_hours: r.openHours,
      });
    }
  }

  await db.transaction(async (tx) => {
    const cart = await tx.query.carts.findFirst({ where: eq(carts.userId, actor.userId) });
    if (!cart) await tx.insert(carts).values({ userId: actor.userId });
    const existing = await tx.select().from(cartItems).where(eq(cartItems.userId, actor.userId));

    if (!removing && existing.length && cart?.restaurantId && cart.restaurantId !== dish.restaurantId) {
      if (!input.replace_cart) {
        const other = (await loadCatalogue()).restaurants.get(cart.restaurantId);
        throw new CommerceError(
          "CART_RESTAURANT_CONFLICT",
          `Your cart has items from ${other?.name ?? cart.restaurantId}. A cart can only hold one restaurant. ` +
            `Ask the user, then call add_to_cart again with replace_cart=true to start a new cart.`,
          { cart_restaurant_id: cart.restaurantId },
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

export async function clearCart(userId: string) {
  const db = await getDb();
  await db.delete(cartItems).where(eq(cartItems.userId, userId));
  await db.update(carts).set({ restaurantId: null, updatedAt: new Date() }).where(eq(carts.userId, userId));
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
  // Not refused: MCP clients may use any dataset id. Genie itself does refuse (genie/tools.ts).
  if (p.restaurant && p.restaurant.city !== actor.profile.city) {
    warnings.push(`${p.restaurant.name} is in ${p.restaurant.city}, not ${actor.profile.city}. Delivery takes about ${p.prep + p.travel} minutes. Tell the user.`);
  }
  if (p.unsafe.length) warnings.push(`Remove unsafe items before ordering: ${p.unsafe.map((u) => u.name).join(", ")}.`);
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
