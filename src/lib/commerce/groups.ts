import { and, asc, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import type { ProfileData } from "@/lib/auth/profile";
import { generateToken, hashToken, randomId } from "@/lib/auth/tokens";
import { getDb, type DB } from "@/lib/db";
import { cartItems, carts, groupItems, groupMembers, groups, orderPreviews, orders, profiles, users, type Diet, type Dish, type GroupMode } from "@/lib/db/schema";
import { checkDish, MAX_QUANTITY_PER_LINE, stricterDiet, uncheckedAllergens } from "@/lib/kernel";
import { cartHash, lockCart, requireDelivers } from "./cart";
import { getDish, getMenu, getRestaurant, loadCatalogue, restaurantOpen } from "./catalogue";
import { avoiding, policyOf, type Actor } from "./context";
import { CommerceError } from "./errors";
import { defaultGroupName, firstName } from "./group-name";
import { canDelete, isLive, type GroupState, type GroupSummary } from "./group-state";
import { orderView, placeOrder, previewOrder, type PlaceOrderInput } from "./orders";
import { deriveStatus, minutesLeft } from "./status";

/**
 * Group orders: friends add dishes from a shared link, and the host orders for everyone.
 *
 * The host picks whose rules a dish has to fit. "individual": those of the person who wants it, so
 * one allergy hides nothing from the others. "shared": everyone's (strictest diet, all allergies).
 * Either way the rules become an Actor for the usual kernel, cart, preview_order and place_order
 * code. A group adds no second way to place an order.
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

const notFound = () => new CommerceError("NOT_FOUND", "This group order doesn't exist, or the host deleted it.");

async function load(db: DB | Tx, id: string, lock = false) {
  const query = db.select().from(groups).where(eq(groups.id, id));
  const [group] = await (lock ? query.for("update") : query);
  if (!group) throw notFound();
  const everyone = await db.select().from(groupMembers).where(eq(groupMembers.groupId, id)).orderBy(asc(groupMembers.createdAt));
  const members = everyone.filter((m) => !m.removedAt);
  const items = members.length ? await db.select().from(groupItems).where(inArray(groupItems.memberId, members.map((m) => m.id))) : [];
  const [latest] = group.previewId ? await db.select().from(orders).where(eq(orders.previewId, group.previewId)) : [];
  // Cancelled: the group carries on with the same dishes (see reopen-group.ts).
  return { group, members, removed: everyone.filter((m) => m.removedAt), items, order: latest?.cancelledAt ? undefined : latest, cancelled: !!latest?.cancelledAt };
}
type Loaded = Awaited<ReturnType<typeof load>>;

const looserDiet = (a: Diet, b: Diet): Diet => (stricterDiet(a, b) === a ? b : a);

type Member = Loaded["members"][number];
/**
 * Actors with the host's account and address, and the food rules of:
 * `of(member)`: whoever a dish is for. In a shared group that is everyone.
 * `order`: the order as a whole. In an individual group one person's dish may break another's rules,
 * so this has only the rules that all of them share. It is never enough by itself: problemsIn
 * checks each person's dishes against their own rules before a review and again before the order.
 */
async function groupRules(db: DB | Tx, { group, members }: Pick<Loaded, "group" | "members">): Promise<{ of: (m: Member) => Actor; order: Actor }> {
  const [host] = await db.select().from(profiles).where(eq(profiles.userId, group.hostId));
  if (!host) throw notFound();
  const actor = (diet: Diet, allergens: string[], stated?: string[]): Actor => ({ userId: group.hostId, profile: { ...host, diet, allergens, budget: group.budget }, stated });
  const friends = members.filter((m) => m.userId !== group.hostId);
  if (group.mode === "shared") {
    const theirs = [...new Set(friends.flatMap((m) => m.allergens))].filter((a) => !host.allergens.includes(a));
    const all = actor(friends.reduce<Diet>((d, m) => stricterDiet(d, m.diet), host.diet), [...host.allergens, ...theirs], theirs);
    return { of: () => all, order: all };
  }
  return {
    of: (m) => (m.userId === group.hostId ? actor(host.diet, host.allergens) : actor(m.diet, m.allergens)),
    order: actor(friends.reduce<Diet>((d, m) => looserDiet(d, m.diet), host.diet), host.allergens.filter((a) => friends.every((m) => m.allergens.includes(a)))),
  };
}

const memberOf = ({ group, members }: Pick<Loaded, "group" | "members">, v: Visitor) =>
  (v.userId === group.hostId ? members.find((m) => m.userId === group.hostId) : null) ?? (v.token ? members.find((m) => m.tokenHash === hashToken(v.token!)) : undefined);

const removedBy = ({ removed }: Pick<Loaded, "removed">, token?: string | null) => (token ? removed.find((m) => m.tokenHash === hashToken(token)) : undefined);

const isLocked = (g: Group, now: Date) => !!g.lockedAt && now.getTime() - g.lockedAt.getTime() < LOCK_MS;

/** Past the host's extra time too. Nothing can be done with the group any more. */
const endOf = (g: Group) => g.expiresAt.getTime() + HOST_EXTRA_MINUTES * MINUTE;
const hasEnded = (g: Group, now: Date) => endOf(g) <= now.getTime();

/** `order`: one that wasn't cancelled. */
const stateOf = (g: Group, order: object | undefined, now: Date): GroupState => (order ? "ordered" : hasEnded(g, now) ? "ended" : isLocked(g, now) ? "placing" : g.expiresAt <= now ? "time_up" : "open");
/** Seconds, not a clock time: a phone set to the wrong time still counts down with everyone else. */
const secondsUntil = (time: number, now: Date) => Math.max(0, Math.ceil((time - now.getTime()) / 1000));

function requireOpen({ group, order }: Loaded, v: Visitor, now: Date) {
  if (order) throw new CommerceError("GROUP_CLOSED", "This group order has already been placed.");
  if (hasEnded(group, now)) throw new CommerceError("GROUP_CLOSED", "This group order has ended. Ask the host for a new link.");
  if (group.expiresAt <= now && v.userId !== group.hostId) throw new CommerceError("GROUP_CLOSED", "This group order is closed for changes. The host can open it again.");
  if (isLocked(group, now)) throw new CommerceError("GROUP_CLOSED", "The host is placing this order right now.");
}
function requireHost({ group }: Loaded, v: Visitor) {
  if (v.userId !== group.hostId) throw new CommerceError("NOT_ALLOWED", "Only the host can do that.");
}

/** Whose allergy it is stays private: a shared group names the rule, not the person, and an individual one the person, not the rule. */
function problemWith(actor: Actor, dish: Dish, whose: "everyone" | "yours" | { name: string }): string | null {
  const v = checkDish(policyOf(actor), dish).violations;
  if (!v.length) return null;
  if (typeof whose === "object") return `${dish.name} doesn't fit ${whose.name}'s food rules.`;
  const found = v.flatMap((x) => (x.code === "ALLERGEN_CONFLICT" ? x.allergens : []));
  if (found.length) return `${dish.name} contains ${found.join(", ").replaceAll("_", " ")}, which ${whose === "yours" ? "you" : "someone here"} can't have.`;
  return `${dish.name} doesn't fit ${whose === "yours" ? "your" : "everyone's"} diet.`;
}
const whoseRules = (group: Group, m: Member, me: Member) => (group.mode === "shared" ? "everyone" : m.id === me.id ? "yours" : { name: m.name });

/** Every dish in the group that the person it is for can't have. */
async function problemsIn({ group, members, items }: Loaded, rules: Awaited<ReturnType<typeof groupRules>>, me: Member) {
  const cat = await loadCatalogue();
  const found = members.flatMap((m) => items.filter((i) => i.memberId === m.id).flatMap((i) => problemWith(rules.of(m), cat.dishes.get(i.dishId)!, whoseRules(group, m, me)) ?? []));
  return [...new Set(found)];
}
function requireSafe(problems: string[]) {
  if (problems.length) throw new CommerceError("GROUP_UNSAFE", `${problems.join(" ")} Take it off before you order.`);
}

/** One line per dish, whoever added it. */
function merged(items: Loaded["items"]) {
  const lines = new Map<string, number>();
  for (const i of items) lines.set(i.dishId, (lines.get(i.dishId) ?? 0) + i.quantity);
  return [...lines].map(([dishId, quantity]) => ({ dishId, quantity }));
}

/**
 * A host can have several groups at once. Dishes already in their cart come along if they are from
 * this restaurant, but only into the first: once a group is reviewed, that cart has its friends' dishes.
 */
export async function startGroup(host: Actor, hostName: string, input: { restaurant_id: string; budget: number; minutes: number; mode?: GroupMode; name?: string }, now = new Date()): Promise<{ id: string }> {
  const r = await getRestaurant(input.restaurant_id);
  requireDelivers(r, host.profile.city);
  const open = restaurantOpen(r, now);
  if (!open.open) throw new CommerceError("RESTAURANT_CLOSED", `${r.name} is not taking orders right now (${open.reason}).`);
  const cat = await loadCatalogue();
  const id = randomId("grp", 15);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const others = await tx
      .select({ cancelledAt: orders.cancelledAt, orderId: orders.id })
      .from(groups)
      .leftJoin(orders, eq(orders.previewId, groups.previewId))
      .where(and(eq(groups.hostId, host.userId), gt(groups.expiresAt, new Date(now.getTime() - HOST_EXTRA_MINUTES * MINUTE))));
    const another = others.some((o) => !o.orderId || o.cancelledAt);
    await tx.insert(groups).values({ id, hostId: host.userId, restaurantId: r.id, budget: input.budget, mode: input.mode ?? "individual", name: input.name ?? defaultGroupName(hostName, now), expiresAt: new Date(now.getTime() + input.minutes * MINUTE), createdAt: now });
    const [me] = await tx.insert(groupMembers).values({ groupId: id, userId: host.userId, name: firstName(hostName), diet: host.profile.diet, allergens: host.profile.allergens, createdAt: now }).returning();
    const inCart = (another ? [] : await tx.select().from(cartItems).where(eq(cartItems.userId, host.userId))).filter((i) => {
      const d = cat.dishes.get(i.dishId);
      return d?.restaurantId === r.id && checkDish(policyOf(host), d).allowed;
    });
    if (inCart.length) await tx.insert(groupItems).values(inCart.map((i) => ({ memberId: me.id, dishId: i.dishId, quantity: i.quantity })));
  });
  return { id };
}

const MAX_LISTED = 50;

/** Every group this person started, the ones they can still order first, then the newest. */
export async function groupsOf(userId: string, now = new Date()): Promise<GroupSummary[]> {
  const db = await getDb();
  const mine = await db.select().from(groups).where(eq(groups.hostId, userId)).orderBy(desc(groups.createdAt)).limit(MAX_LISTED);
  if (!mine.length) return [];
  const previews = mine.flatMap((g) => g.previewId ?? []);
  const [host, cat, members, items, placed] = await Promise.all([
    db.select({ name: users.name }).from(users).where(eq(users.id, userId)),
    loadCatalogue(),
    db.select({ groupId: groupMembers.groupId }).from(groupMembers).where(and(inArray(groupMembers.groupId, mine.map((g) => g.id)), isNull(groupMembers.removedAt))),
    db.select({ groupId: groupMembers.groupId, dishId: groupItems.dishId, quantity: groupItems.quantity }).from(groupItems).innerJoin(groupMembers, eq(groupItems.memberId, groupMembers.id)).where(inArray(groupMembers.groupId, mine.map((g) => g.id))),
    previews.length ? db.select().from(orders).where(inArray(orders.previewId, previews)) : [],
  ]);
  const all = await Promise.all(
    mine.map(async (g) => {
      const latest = placed.find((o) => o.previewId === g.previewId);
      const order = latest?.cancelledAt ? undefined : latest;
      return {
        id: g.id,
        name: g.name ?? defaultGroupName(host[0].name, g.createdAt),
        restaurant: (await getRestaurant(g.restaurantId)).name,
        people: members.filter((m) => m.groupId === g.id).length,
        total: order?.total ?? items.filter((i) => i.groupId === g.id).reduce((s, i) => s + (cat.dishes.get(i.dishId)?.price ?? 0) * i.quantity, 0),
        state: stateOf(g, order, now),
        seconds_left: secondsUntil(g.expiresAt.getTime(), now),
        order_seconds_left: secondsUntil(endOf(g), now),
        order_status: order ? deriveStatus(order, now) : null,
        cancelled: !!latest?.cancelledAt,
        created_at: g.createdAt.toISOString(),
      };
    }),
  );
  return [...all.filter(isLive), ...all.filter((g) => !isLive(g))];
}

/** Returns the friend's token. Like every other token, only its hash is stored. */
export async function joinGroup(id: string, friend: Pick<ProfileData, "diet" | "allergens"> & { name: string }, joinedBefore?: string | null, now = new Date()): Promise<string> {
  const token = generateToken("tgm");
  const db = await getDb();
  await db.transaction(async (tx) => {
    const g = await load(tx, id, true);
    // Only stops the same browser. In another one, nothing tells them apart from a new friend.
    if (removedBy(g, joinedBefore)) throw new CommerceError("NOT_ALLOWED", "The host removed you from this group order.");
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
    const problem = problemWith((await groupRules(tx, g)).of(me), dish, whoseRules(g.group, me, me));
    if (problem) throw new CommerceError("GROUP_UNSAFE", problem);
    const others = g.items.filter((i) => i.dishId === dish.id && i.memberId !== target.id).reduce((n, i) => n + i.quantity, 0);
    if (others + input.quantity > MAX_QUANTITY_PER_LINE) throw new CommerceError("INVALID_INPUT", `At most ${MAX_QUANTITY_PER_LINE} of one dish per order.`);
    await tx
      .insert(groupItems)
      .values({ memberId: target.id, dishId: dish.id, quantity: input.quantity })
      .onConflictDoUpdate({ target: [groupItems.memberId, groupItems.dishId], set: { quantity: input.quantity } });
  });
}

/** The host can take someone out, with their dishes and food rules, and tell them why. A friend can leave, and join again. */
export async function removeMember(id: string, v: Visitor, memberId: string, note = "", now = new Date()) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const g = await load(tx, id, true);
    if (memberOf(g, v)?.id !== memberId) requireHost(g, v);
    requireOpen(g, v, now);
    const target = g.members.find((m) => m.id === memberId);
    if (target?.userId === g.group.hostId) throw new CommerceError("INVALID_INPUT", "The host can't leave their own group.");
    if (!target) return; // they left, or a second tap
    if (v.userId !== g.group.hostId) return void (await tx.delete(groupMembers).where(eq(groupMembers.id, memberId)));
    await tx.delete(groupItems).where(eq(groupItems.memberId, memberId));
    await tx.update(groupMembers).set({ removedAt: now, removedNote: note, allergens: [] }).where(eq(groupMembers.id, memberId));
  });
}

/** Dishes that don't fit the new mode stay, marked, and block the order until someone takes them off. */
export async function setGroupMode(id: string, v: Visitor, mode: GroupMode, now = new Date()) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const g = await load(tx, id, true);
    requireHost(g, v);
    requireOpen(g, v, now);
    await tx.update(groups).set({ mode }).where(eq(groups.id, id));
  });
}

export async function renameGroup(id: string, v: Visitor, name: string, now = new Date()) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const g = await load(tx, id, true);
    requireHost(g, v);
    requireOpen(g, v, now);
    await tx.update(groups).set({ name }).where(eq(groups.id, id));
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

/** For good, with everyone's names, food rules and dishes. An order made from it stays in the host's orders. */
export async function deleteGroup(id: string, v: Visitor, now = new Date()) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const g = await load(tx, id, true);
    requireHost(g, v);
    if (!canDelete({ state: stateOf(g.group, g.order, now), order_status: g.order ? deriveStatus(g.order, now) : null })) throw new CommerceError("GROUP_CLOSED", "This order is on its way. You can delete the group after it's delivered.");
    await tx.delete(groups).where(eq(groups.id, id));
  });
}

/** Puts everyone's dishes in the host's cart, replacing what was there, and previews it like any other order. */
export async function previewGroup(id: string, v: Visitor, now = new Date()) {
  const db = await getDb();
  const actor = await db.transaction(async (tx) => {
    const g = await load(tx, id, true);
    requireHost(g, v);
    requireOpen(g, v, now);
    const lines = merged(g.items);
    if (!lines.length) throw new CommerceError("INVALID_INPUT", "Nobody has added a dish yet.");
    const rules = await groupRules(tx, g);
    // Someone may have joined with a new allergy after a dish was added.
    requireSafe(await problemsIn(g, rules, memberOf(g, v)!));
    await lockCart(tx, g.group.hostId);
    await tx.delete(cartItems).where(eq(cartItems.userId, g.group.hostId));
    await tx.insert(cartItems).values(lines.map((l) => ({ userId: g.group.hostId, ...l })));
    await tx.update(carts).set({ restaurantId: g.group.restaurantId, updatedAt: now }).where(eq(carts.userId, g.group.hostId));
    return rules.order;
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
    const rules = await groupRules(tx, g);
    if (g.group.mode === "individual") requireSafe(await problemsIn(g, rules, memberOf(g, v)!)); // placeOrder can't tell whose dish is whose
    await tx.update(groups).set({ lockedAt: now }).where(eq(groups.id, id));
    return { actor: avoiding(rules.order, avoid_allergens), hash: cartHash(g.group.restaurantId, merged(g.items)) };
  });
  try {
    const preview = await db.query.orderPreviews.findFirst({ where: eq(orderPreviews.id, input.confirmation_id) });
    if (preview?.cartHash !== hash) throw new CommerceError("GROUP_CHANGED", "Someone changed their dishes. Review the order again.");
    return await placeOrder(actor, input, now).catch((e) => {
      // All the host's groups are reviewed in their one cart. Another group's dishes can't end up in this order, but say what happened.
      if (e instanceof CommerceError && (e.code === "CART_CHANGED" || e.code === "CART_EMPTY")) throw new CommerceError("GROUP_CHANGED", "Your cart changed after this review, maybe because you reviewed another group. Review this order again.");
      throw e;
    });
  } finally {
    // Only our own lock. If this took over a minute, a newer attempt may hold it by now.
    await db.update(groups).set({ lockedAt: null }).where(and(eq(groups.id, id), eq(groups.lockedAt, now)));
  }
}

/** What the page shows. Someone with only the link sees who is ordering from where. Friends never see the address. */
export async function viewGroup(id: string, v: Visitor, now = new Date()) {
  const db = await getDb();
  const g = await load(db, id);
  const { group, members, items, order, cancelled } = g;
  const cat = await loadCatalogue();
  const r = await getRestaurant(group.restaurantId);
  const me = memberOf(g, v);
  const [host] = await db.select({ name: users.name }).from(users).where(eq(users.id, group.hostId));
  const state = stateOf(group, order, now);
  const seconds_left = secondsUntil(group.expiresAt.getTime(), now);
  const base = { id, name: group.name ?? defaultGroupName(host.name, group.createdAt), state, seconds_left, can_extend: canExtend(group, now), host: firstName(host.name), restaurant: { restaurant_id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating }, full: members.length >= MAX_MEMBERS, mode: group.mode };
  const out = me ? undefined : removedBy(g, v.token);
  if (!me) return { ...base, you: null, removed: out ? { note: out.removedNote ?? "" } : null };

  const rules = await groupRules(db, g);
  const actor = rules.of(me);
  const isHost = me.userId === group.hostId;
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
        return { dish_id: d.id, name: d.name, quantity: i.quantity, unit_price: price, line_total: price * i.quantity, problem: order ? null : problemWith(rules.of(m), d, whoseRules(group, m, me)) };
      });
    // Delivery is free, so what someone owes is exactly their own dishes, and the shares add up to the total.
    return { member_id: m.id, name: m.name, is_host: m.userId === group.hostId, items: lines, owes: lines.reduce((s, l) => s + l.line_total, 0) };
  });
  const total = people.reduce((s, p) => s + p.owes, 0);
  const track = order ? orderView(order, now, r.name) : null;
  return {
    ...base,
    you: { member_id: me.id, is_host: isHost },
    /** The last order was cancelled, and there is no new summary yet. */
    cancelled,
    /** The ones this person's menu follows: their own, or everyone's. */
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
    order: track && { status: track.status, minutes: minutesLeft(track, track.seconds_remaining), cancel_id: isHost && track.can_cancel ? track.order_id : null },
  };
}
export type GroupView = Awaited<ReturnType<typeof viewGroup>>;
export type JoinedGroup = Extract<GroupView, { members: unknown }>;
