import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import type { ProfileData } from "@/lib/auth/profile";
import { generateToken, hashToken, randomId } from "@/lib/auth/tokens";
import { getDb, type DB } from "@/lib/db";
import { cartItems, carts, groupItems, groupMembers, groups, orderPreviews, orders, profiles, users, type Diet, type Dish } from "@/lib/db/schema";
import { checkDish, MAX_QUANTITY_PER_LINE, stricterDiet, uncheckedAllergens } from "@/lib/kernel";
import { cartHash, lockCart, requireDelivers } from "./cart";
import { getDish, getMenu, getRestaurant, loadCatalogue, restaurantOpen } from "./catalogue";
import { avoiding, policyOf, type Actor } from "./context";
import { CommerceError } from "./errors";
import { orderView, placeOrder, previewOrder, type PlaceOrderInput } from "./orders";
import { minutesLeft } from "./status";

/**
 * Group orders: friends add dishes from a shared link, and the host orders for everyone.
 *
 * The food is shared, so every dish has to be safe for everyone. The members' rules are combined
 * into one Actor (strictest diet, all allergies), and the usual kernel, cart, preview_order and
 * place_order code runs with it. A group adds no second way to place an order.
 */
export const GROUP_MINUTES = { min: 3, max: 15 };
export const EXTEND_MINUTES = 5;
/** When the time is up friends can't change anything, but the host still has this long to review and order. */
export const HOST_EXTRA_MINUTES = 30;
export const MAX_MEMBERS = 12;
const MINUTE = 60_000;
const LOCK_MS = 60_000; // longer than any order takes, in case the server stopped halfway

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Group = typeof groups.$inferSelect;
/** Who is asking: a signed-in user (the host), or a friend with the token they got on joining. */
export type Visitor = { userId?: string | null; token?: string | null };

/** Friends see the host's first name. A full name can say more, like the demo accounts' do. */
const firstName = (name: string) => name.trim().split(/\s+/)[0].slice(0, 30);

const notFound = () => new CommerceError("NOT_FOUND", "This group order doesn't exist. Check the link.");

async function load(db: DB | Tx, id: string, lock = false) {
  const query = db.select().from(groups).where(eq(groups.id, id));
  const [group] = await (lock ? query.for("update") : query);
  if (!group) throw notFound();
  const members = await db.select().from(groupMembers).where(eq(groupMembers.groupId, id)).orderBy(asc(groupMembers.createdAt));
  const items = members.length ? await db.select().from(groupItems).where(inArray(groupItems.memberId, members.map((m) => m.id))) : [];
  const [order] = group.previewId ? await db.select().from(orders).where(eq(orders.previewId, group.previewId)) : [];
  return { group, members, items, order };
}
type Loaded = Awaited<ReturnType<typeof load>>;

/** The host's account and address, with everyone's food rules on top. It can only be stricter than the host's own profile. */
async function groupActor(db: DB | Tx, { group, members }: Pick<Loaded, "group" | "members">): Promise<Actor> {
  const [host] = await db.select().from(profiles).where(eq(profiles.userId, group.hostId));
  if (!host) throw notFound();
  const friends = members.filter((m) => m.userId !== group.hostId);
  const theirs = [...new Set(friends.flatMap((m) => m.allergens))].filter((a) => !host.allergens.includes(a));
  const diet = friends.reduce<Diet>((d, m) => stricterDiet(d, m.diet), host.diet);
  return { userId: group.hostId, profile: { ...host, diet, allergens: [...host.allergens, ...theirs], budget: group.budget }, stated: theirs };
}

const memberOf = ({ group, members }: Pick<Loaded, "group" | "members">, v: Visitor) =>
  (v.userId === group.hostId ? members.find((m) => m.userId === group.hostId) : null) ?? (v.token ? members.find((m) => m.tokenHash === hashToken(v.token!)) : undefined);

const isLocked = (g: Group, now: Date) => !!g.lockedAt && now.getTime() - g.lockedAt.getTime() < LOCK_MS;

/** Past the host's extra time too. Nothing can be done with the group any more. */
const hasEnded = (g: Group, now: Date) => g.expiresAt.getTime() + HOST_EXTRA_MINUTES * MINUTE <= now.getTime();

function requireOpen({ group, order }: Loaded, v: Visitor, now: Date) {
  if (order) throw new CommerceError("GROUP_CLOSED", "This group order has already been placed.");
  if (hasEnded(group, now)) throw new CommerceError("GROUP_CLOSED", "This group order has ended. Ask the host for a new link.");
  if (group.expiresAt <= now && v.userId !== group.hostId) throw new CommerceError("GROUP_CLOSED", "This group order is closed for changes. The host can open it again.");
  if (isLocked(group, now)) throw new CommerceError("GROUP_CLOSED", "The host is placing this order right now.");
}
function requireHost({ group }: Loaded, v: Visitor) {
  if (v.userId !== group.hostId) throw new CommerceError("NOT_ALLOWED", "Only the host can do that.");
}

/** Named after the rule, not the person: whose allergy it is stays private. */
function problemWith(actor: Actor, dish: Dish): string | null {
  const v = checkDish(policyOf(actor), dish).violations;
  const found = v.flatMap((x) => (x.code === "ALLERGEN_CONFLICT" ? x.allergens : []));
  if (found.length) return `${dish.name} contains ${found.join(", ").replaceAll("_", " ")}, which someone here can't have.`;
  return v.length ? `${dish.name} doesn't fit everyone's diet.` : null;
}

/** One line per dish, whoever added it. */
function merged(items: Loaded["items"]) {
  const lines = new Map<string, number>();
  for (const i of items) lines.set(i.dishId, (lines.get(i.dishId) ?? 0) + i.quantity);
  return [...lines].map(([dishId, quantity]) => ({ dishId, quantity }));
}

/** Any earlier group of this host ends. Dishes already in their cart come along if they are from this restaurant. */
export async function startGroup(host: Actor, name: string, input: { restaurant_id: string; budget: number; minutes: number }, now = new Date()): Promise<{ id: string }> {
  const r = await getRestaurant(input.restaurant_id);
  requireDelivers(r, host.profile.city);
  const open = restaurantOpen(r, now);
  if (!open.open) throw new CommerceError("RESTAURANT_CLOSED", `${r.name} is not taking orders right now (${open.reason}).`);
  const cat = await loadCatalogue();
  const id = randomId("grp", 15);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const over = new Date(now.getTime() - HOST_EXTRA_MINUTES * MINUTE);
    await tx.update(groups).set({ expiresAt: over }).where(and(eq(groups.hostId, host.userId), gt(groups.expiresAt, over)));
    await tx.insert(groups).values({ id, hostId: host.userId, restaurantId: r.id, budget: input.budget, expiresAt: new Date(now.getTime() + input.minutes * MINUTE), createdAt: now });
    const [me] = await tx.insert(groupMembers).values({ groupId: id, userId: host.userId, name: firstName(name), diet: host.profile.diet, allergens: host.profile.allergens, createdAt: now }).returning();
    const inCart = (await tx.select().from(cartItems).where(eq(cartItems.userId, host.userId))).filter((i) => {
      const d = cat.dishes.get(i.dishId);
      return d?.restaurantId === r.id && checkDish(policyOf(host), d).allowed;
    });
    if (inCart.length) await tx.insert(groupItems).values(inCart.map((i) => ({ memberId: me.id, dishId: i.dishId, quantity: i.quantity })));
  });
  return { id };
}

/** The host's latest group that can still be ordered. */
export async function openGroupOf(userId: string, now = new Date()): Promise<{ id: string; restaurant: string } | null> {
  const db = await getDb();
  const [g] = await db.select().from(groups).where(and(eq(groups.hostId, userId), gt(groups.expiresAt, new Date(now.getTime() - HOST_EXTRA_MINUTES * MINUTE)))).orderBy(desc(groups.createdAt)).limit(1);
  if (!g || (await load(db, g.id)).order) return null;
  return { id: g.id, restaurant: (await getRestaurant(g.restaurantId)).name };
}

/** Returns the friend's token. Like every other token, only its hash is stored. */
export async function joinGroup(id: string, friend: Pick<ProfileData, "diet" | "allergens"> & { name: string }, now = new Date()): Promise<string> {
  const token = generateToken("tgm");
  const db = await getDb();
  await db.transaction(async (tx) => {
    const g = await load(tx, id, true);
    requireOpen(g, {}, now);
    if (g.members.length >= MAX_MEMBERS) throw new CommerceError("GROUP_CLOSED", `This group is full (${MAX_MEMBERS} people).`);
    await tx.insert(groupMembers).values({ groupId: id, tokenHash: hashToken(token), name: friend.name, diet: friend.diet, allergens: friend.allergens, createdAt: now });
  });
  return token;
}

/** Sets how many of a dish someone wants; 0 takes it off. People change their own dishes. The host can also take off anyone's. */
export async function setGroupItem(id: string, v: Visitor, input: { dish_id: string; quantity: number; member_id?: string }, now = new Date()) {
  const dish = await getDish(input.dish_id);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const g = await load(tx, id, true);
    const me = memberOf(g, v);
    if (!me) throw new CommerceError("NOT_ALLOWED", "Join the group first.");
    requireOpen(g, v, now);
    const target = input.member_id ? g.members.find((m) => m.id === input.member_id) : me;
    if (!target) throw new CommerceError("NOT_FOUND", "That person isn't in this group any more.");
    if (target.id !== me.id && !(v.userId === g.group.hostId && input.quantity === 0)) throw new CommerceError("NOT_ALLOWED", "You can only change your own dishes.");

    const mine = and(eq(groupItems.memberId, target.id), eq(groupItems.dishId, dish.id));
    if (input.quantity === 0) {
      await tx.delete(groupItems).where(mine);
      return;
    }
    if (dish.restaurantId !== g.group.restaurantId) throw new CommerceError("INVALID_INPUT", "That dish is from another restaurant.");
    const actor = await groupActor(tx, g);
    const problem = problemWith(actor, dish);
    if (problem) throw new CommerceError("GROUP_UNSAFE", problem);
    const others = g.items.filter((i) => i.dishId === dish.id && i.memberId !== target.id).reduce((n, i) => n + i.quantity, 0);
    if (others + input.quantity > MAX_QUANTITY_PER_LINE) throw new CommerceError("INVALID_INPUT", `At most ${MAX_QUANTITY_PER_LINE} of one dish per order.`);
    await tx
      .insert(groupItems)
      .values({ memberId: target.id, dishId: dish.id, quantity: input.quantity })
      .onConflictDoUpdate({ target: [groupItems.memberId, groupItems.dishId], set: { quantity: input.quantity } });
  });
}

/** The host can take someone out, with their dishes and food rules. A friend can leave. */
export async function removeMember(id: string, v: Visitor, memberId: string, now = new Date()) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const g = await load(tx, id, true);
    if (memberOf(g, v)?.id !== memberId) requireHost(g, v);
    requireOpen(g, v, now);
    const target = g.members.find((m) => m.id === memberId);
    if (target?.userId === g.group.hostId) throw new CommerceError("INVALID_INPUT", "The host can't leave their own group.");
    await tx.delete(groupMembers).where(and(eq(groupMembers.id, memberId), eq(groupMembers.groupId, id)));
  });
}

const extendedEnd = (g: Group, now: Date) => Math.max(g.expiresAt.getTime(), now.getTime()) + EXTEND_MINUTES * MINUTE;
/** There may never be more than the longest time left. */
const canExtend = (g: Group, now: Date) => extendedEnd(g, now) <= now.getTime() + GROUP_MINUTES.max * MINUTE;

/** "+5 min" for everyone. After the time is up it opens the group again. */
export async function extendGroup(id: string, v: Visitor, now = new Date()) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const g = await load(tx, id, true);
    requireHost(g, v);
    requireOpen(g, v, now);
    if (!canExtend(g.group, now)) throw new CommerceError("INVALID_INPUT", `A group order can stay open for at most ${GROUP_MINUTES.max} minutes.`);
    await tx.update(groups).set({ expiresAt: new Date(extendedEnd(g.group, now)) }).where(eq(groups.id, id));
  });
}

/** The host doesn't have to wait for the timer. Same as the time running out: friends can't join or change anything, and the host reviews and orders. */
export async function closeGroup(id: string, v: Visitor, now = new Date()) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const g = await load(tx, id, true);
    requireHost(g, v);
    requireOpen(g, v, now);
    if (g.group.expiresAt > now) await tx.update(groups).set({ expiresAt: now }).where(eq(groups.id, id)); // already closed: the host's own time must not start over
  });
}

/** Puts everyone's dishes in the host's cart, replacing what was there, and previews it like any other order. */
export async function previewGroup(id: string, v: Visitor, now = new Date()) {
  const cat = await loadCatalogue();
  const db = await getDb();
  const actor = await db.transaction(async (tx) => {
    const g = await load(tx, id, true);
    requireHost(g, v);
    requireOpen(g, v, now);
    const lines = merged(g.items);
    if (!lines.length) throw new CommerceError("INVALID_INPUT", "Nobody has added a dish yet.");
    const everyone = await groupActor(tx, g);
    // Someone may have joined with a new allergy after a dish was added.
    const problems = lines.flatMap((l) => problemWith(everyone, cat.dishes.get(l.dishId)!) ?? []);
    if (problems.length) throw new CommerceError("GROUP_UNSAFE", `${problems.join(" ")} Take it off before you order.`);
    await lockCart(tx, g.group.hostId);
    await tx.delete(cartItems).where(eq(cartItems.userId, g.group.hostId));
    await tx.insert(cartItems).values(lines.map((l) => ({ userId: g.group.hostId, ...l })));
    await tx.update(carts).set({ restaurantId: g.group.restaurantId, updatedAt: now }).where(eq(carts.userId, g.group.hostId));
    return everyone;
  });
  const preview = await previewOrder(actor, now);
  await db.transaction(async (tx) => {
    requireOpen(await load(tx, id, true), v, now); // ordered from another tab meanwhile: keep that order's summary
    await tx.update(groups).set({ previewId: preview.confirmation_id }).where(eq(groups.id, id));
  });
  return preview;
}

/** place_order with the group's rules. It also checks that the summary is still what the group wants. `avoid_allergens` can only add to the rules. */
export async function placeGroupOrder(id: string, v: Visitor, { avoid_allergens, ...input }: PlaceOrderInput & { avoid_allergens?: string[] }, now = new Date()) {
  const db = await getDb();
  const { actor, hash } = await db.transaction(async (tx) => {
    const g = await load(tx, id, true);
    requireHost(g, v);
    requireOpen(g, v, now);
    if (!g.group.previewId || g.group.previewId !== input.confirmation_id) throw new CommerceError("CONFIRMATION_INVALID", "Review the order again first.");
    await tx.update(groups).set({ lockedAt: now }).where(eq(groups.id, id));
    return { actor: avoiding(await groupActor(tx, g), avoid_allergens), hash: cartHash(g.group.restaurantId, merged(g.items)) };
  });
  try {
    const preview = await db.query.orderPreviews.findFirst({ where: eq(orderPreviews.id, input.confirmation_id) });
    if (preview?.cartHash !== hash) throw new CommerceError("CART_CHANGED", "Someone changed their dishes. Review the order again.");
    return await placeOrder(actor, input, now);
  } finally {
    // Only our own lock. If this took over a minute, a newer attempt may hold it by now.
    await db.update(groups).set({ lockedAt: null }).where(and(eq(groups.id, id), eq(groups.lockedAt, now)));
  }
}

/** What the page shows. Someone with only the link sees who is ordering from where. Friends never see the address. */
export async function viewGroup(id: string, v: Visitor, now = new Date()) {
  const db = await getDb();
  const g = await load(db, id);
  const { group, members, items, order } = g;
  const cat = await loadCatalogue();
  const r = await getRestaurant(group.restaurantId);
  const me = memberOf(g, v);
  const [host] = await db.select({ name: users.name }).from(users).where(eq(users.id, group.hostId));
  const state: "open" | "time_up" | "placing" | "ordered" | "ended" = order ? "ordered" : hasEnded(group, now) ? "ended" : isLocked(group, now) ? "placing" : group.expiresAt <= now ? "time_up" : "open";
  // Seconds, not a clock time: a phone set to the wrong time still counts down with everyone else.
  const seconds_left = Math.max(0, Math.ceil((group.expiresAt.getTime() - now.getTime()) / 1000));
  const base = { id, state, seconds_left, can_extend: canExtend(group, now), host: firstName(host.name), restaurant: { restaurant_id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating }, full: members.length >= MAX_MEMBERS };
  if (!me) return { ...base, you: null };

  const actor = await groupActor(db, g);
  const menu = await getMenu(actor, r.id, {}, now);
  // Once ordered, the prices are the ones that were ordered at.
  const paid = new Map(order?.lines.map((l) => [l.dishId, l.unitPrice]));
  const people = members.map((m) => {
    const lines = items
      .filter((i) => i.memberId === m.id)
      .sort((a, b) => a.dishId.localeCompare(b.dishId))
      .map((i) => {
        const d = cat.dishes.get(i.dishId)!;
        const price = paid.get(d.id) ?? d.price;
        return { dish_id: d.id, name: d.name, quantity: i.quantity, unit_price: price, line_total: price * i.quantity, problem: order ? null : problemWith(actor, d) };
      });
    // Delivery is free, so what someone owes is exactly their own dishes, and the shares add up to the total.
    return { member_id: m.id, name: m.name, is_host: m.userId === group.hostId, items: lines, owes: lines.reduce((s, l) => s + l.line_total, 0) };
  });
  const total = people.reduce((s, p) => s + p.owes, 0);
  const track = order ? orderView(order, now, r.name) : null;
  return {
    ...base,
    you: { member_id: me.id, is_host: me.userId === group.hostId },
    rules: { diet: actor.profile.diet, allergens: actor.profile.allergens },
    unchecked: uncheckedAllergens(actor.profile.allergens),
    /** For the host, once the time is up. */
    order_minutes_left: Math.max(0, Math.ceil((group.expiresAt.getTime() - now.getTime()) / MINUTE) + HOST_EXTRA_MINUTES),
    budget: group.budget,
    total,
    members: people,
    closed_reason: menu.restaurant.closed_reason ?? null,
    hours_warning: menu.restaurant.hours_warning ?? null,
    menu: [...menu.dishes].sort((a, b) => b.rating - a.rating).map((d) => ({ dish_id: d.dish_id, name: d.name, price: d.price, rating: d.rating, spice_level: d.spice_level, veg_type: d.veg_type })),
    hidden: menu.hidden_for_safety.count,
    order: track && { status: track.status, minutes: minutesLeft(track, track.seconds_remaining) },
  };
}
export type GroupView = Awaited<ReturnType<typeof viewGroup>>;
export type JoinedGroup = Extract<GroupView, { members: unknown }>;
