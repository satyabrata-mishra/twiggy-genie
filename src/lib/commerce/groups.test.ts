import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import raw from "../../../data/dishes.json";
import { profileInputSchema } from "@/lib/auth/profile";
import { createEvalUser, getProfile } from "@/lib/auth/users";
import { getDb } from "@/lib/db";
import { groupMembers, groups } from "@/lib/db/schema";
import { addToCart, cancelOrder, listOrders, previewOrder, searchRestaurants, viewCart, type Actor } from "@/lib/commerce";
import { REOPEN_MINUTES } from "./reopen-group";
import { defaultGroupName, groupName, MAX_GROUP_NAME } from "./group-name";
import { closeGroup, deleteGroup, extendGroup, GROUP_MINUTES, HOST_EXTRA_MINUTES, joinGroup, MAX_MEMBERS, groupsOf, placeGroupOrder, previewGroup, removeMember, renameGroup, setGroupItem, setGroupMode, startGroup, viewGroup, type JoinedGroup, type Visitor } from "./groups";

/** Runs just before an order is placed, to act as something happening meanwhile. */
const meanwhile = vi.hoisted(() => ({ run: async () => {} }));
vi.mock("./orders", async (original) => {
  const real = await original<typeof import("./orders")>();
  return { ...real, placeOrder: async (...args: Parameters<typeof real.placeOrder>) => (await meanwhile.run(), real.placeOrder(...args)) };
});

const prev = process.env.ENFORCE_HOURS;
beforeAll(() => void (process.env.ENFORCE_HOURS = "false"));
afterAll(() => void (process.env.ENFORCE_HOURS = prev));

type Raw = { id: string; restaurant_id: string; name: string; veg_type: string; allergens: string[]; price: number };
const dishes = raw as Raw[];
const food = (diet: string, allergens: string[] = []) => profileInputSchema.parse({ diet, allergens, city: "Delhi" });

async function setup(profile: object = {}, budget = 1900, mode: "individual" | "shared" = "shared") {
  const { userId } = await createEvalUser(profileInputSchema.parse({ diet: "nonveg", allergens: [], city: "Delhi", budget: 900, address: "12 Lodhi Road", ...profile }));
  const actor: Actor = { userId, profile: (await getProfile(userId))! };
  // An open restaurant with dairy, dairy-free and meat dishes, so every rule has something to hide.
  const found = (await searchRestaurants(actor, { limit: 25 })).restaurants.map((r) => r.restaurant_id);
  const menuOf = (id: string) => dishes.filter((d) => d.restaurant_id === id);
  const dairyFree = (d: Raw) => !d.allergens.includes("dairy") && !/paneer|butter|cream|malai|curd|cheese|milk|kheer|lassi|raita|khoya|rabri|ghee/i.test(d.name);
  const restaurant = found.find((id) => menuOf(id).some((d) => d.allergens.includes("dairy")) && menuOf(id).some((d) => d.veg_type === "nonveg") && menuOf(id).filter((d) => d.veg_type === "veg" && dairyFree(d)).length >= 2)!;
  const menu = menuOf(restaurant);
  const { id } = await startGroup(actor, "Asha", { restaurant_id: restaurant, budget, minutes: 10, mode });
  const host: Visitor = { userId };
  const join = async (name: string, diet = "nonveg", allergens: string[] = []): Promise<Visitor> => ({ token: await joinGroup(id, { name, ...food(diet, allergens) }) });
  const view = async (v: Visitor = host) => (await viewGroup(id, v)) as JoinedGroup;
  const dairy = menu.find((d) => d.allergens.includes("dairy"))!;
  const meat = menu.find((d) => d.veg_type === "nonveg")!;
  const [plain, plain2] = menu.filter((d) => d.veg_type === "veg" && dairyFree(d));
  return { id, actor, host, join, view, dairy, meat, plain, plain2, restaurant };
}

describe("everyone's food rules", () => {
  it("combine into one menu that is safe for all of them", async () => {
    const g = await setup();
    expect((await g.view()).hidden).toBe(0);
    await g.join("Meera", "veg");
    await g.join("Ravi", "nonveg", ["milk"]);
    const v = await g.view();
    expect(v.rules).toEqual({ diet: "veg", allergens: ["dairy"] });
    expect(v.hidden).toBeGreaterThan(0);
    const byId = new Map(dishes.map((d) => [d.id, d]));
    expect(v.menu.length).toBeGreaterThan(0);
    for (const d of v.menu) expect([byId.get(d.dish_id)!.veg_type, byId.get(d.dish_id)!.allergens.includes("dairy")]).toEqual(["veg", false]);
  });

  it("refuse a dish for anyone, without saying whose rule it is", async () => {
    const g = await setup();
    await g.join("Ravi", "nonveg", ["dairy"]);
    const friend = await g.join("Meera", "veg");
    await expect(setGroupItem(g.id, g.host, { dish_id: g.dairy.id, quantity: 1 })).rejects.toMatchObject({ code: "GROUP_UNSAFE", message: expect.stringContaining("someone here can't have") });
    await expect(setGroupItem(g.id, friend, { dish_id: g.meat.id, quantity: 1 })).rejects.toMatchObject({ code: "GROUP_UNSAFE" });
    const named = await startGroup(g.actor, "Kavya (shellfish allergy)", { restaurant_id: g.restaurant, budget: 900, minutes: 10 });
    expect(((await viewGroup(named.id, g.host)) as JoinedGroup).members[0].name).toBe("Kavya");
    const seen = JSON.stringify((await g.view(friend)).members);
    expect(seen).not.toMatch(/allerg|diet|dairy|token/i);
  });

  it("never loosen the host's own", async () => {
    const g = await setup({ diet: "veg", allergens: ["peanut"] });
    await g.join("Ravi", "nonveg");
    expect((await g.view()).rules).toEqual({ diet: "veg", allergens: ["peanut"] });
  });

  it("mark a dish added before someone with an allergy joined, and block the order until it's gone", async () => {
    const g = await setup();
    await setGroupItem(g.id, g.host, { dish_id: g.dairy.id, quantity: 1 });
    await setGroupItem(g.id, g.host, { dish_id: g.plain.id, quantity: 1 });
    const { confirmation_id } = await previewGroup(g.id, g.host);
    const ravi = await g.join("Ravi", "nonveg", ["dairy"]);
    expect((await g.view(ravi)).members[0].items.find((i) => i.dish_id === g.dairy.id)!.problem).toContain("dairy");
    await expect(placeGroupOrder(g.id, g.host, { confirmation_id })).rejects.toMatchObject({ code: "ALLERGEN_CONFLICT" }); // the summary from before they joined
    await expect(previewGroup(g.id, g.host)).rejects.toMatchObject({ code: "GROUP_UNSAFE" });
    await setGroupItem(g.id, g.host, { dish_id: g.dairy.id, quantity: 0 });
    expect((await previewGroup(g.id, g.host)).items.map((i) => i.dish_id)).toEqual([g.plain.id]);
    expect(await listOrders(g.actor)).toEqual([]);
  });

  it("say so when an allergy can't be checked", async () => {
    const g = await setup();
    await g.join("Ravi", "nonveg", ["sesame"]);
    expect((await g.view()).unchecked).toEqual(["sesame"]);
  });
});

describe("individual plates", () => {
  const individual = (profile: object = {}) => setup(profile, 1900, "individual");
  const ids = (v: JoinedGroup) => v.menu.map((d) => d.dish_id);

  it("are the default, and hide a dish only from the person who can't have it", async () => {
    const g = await individual();
    const ravi = await g.join("Ravi", "nonveg", ["dairy"]);
    const meera = await g.join("Meera", "veg");
    const [host, r, m] = [await g.view(), await g.view(ravi), await g.view(meera)];
    expect(ids(host)).toEqual(expect.arrayContaining([g.dairy.id, g.meat.id]));
    expect(host.hidden).toBe(0);
    expect(ids(r)).not.toContain(g.dairy.id);
    expect(ids(m)).not.toContain(g.meat.id);
    expect([r.rules, m.rules]).toEqual([{ diet: "nonveg", allergens: ["dairy"] }, { diet: "veg", allergens: [] }]);
    const byId = new Map(dishes.map((d) => [d.id, d]));
    for (const id of ids(r)) expect(byId.get(id)!.allergens).not.toContain("dairy");
    for (const id of ids(m)) expect(byId.get(id)!.veg_type).toBe("veg");
    const plain = await startGroup(g.actor, "Asha", { restaurant_id: g.restaurant, budget: 900, minutes: 10 });
    expect((await viewGroup(plain.id, g.host)).mode).toBe("individual");
  });

  it("are refused by the server too when they break the person's own rules", async () => {
    const g = await individual({ diet: "veg" });
    const ravi = await g.join("Ravi", "nonveg", ["dairy"]);
    await expect(setGroupItem(g.id, ravi, { dish_id: g.dairy.id, quantity: 1 })).rejects.toMatchObject({ code: "GROUP_UNSAFE", message: expect.stringContaining("you can't have") });
    await expect(setGroupItem(g.id, g.host, { dish_id: g.meat.id, quantity: 1 })).rejects.toMatchObject({ code: "GROUP_UNSAFE" });
  });

  it("can be ordered together, also what the host can't have", async () => {
    const g = await individual({ diet: "veg" });
    const ravi = await g.join("Ravi", "nonveg", ["dairy"]);
    const meera = await g.join("Meera", "veg");
    await setGroupItem(g.id, ravi, { dish_id: g.meat.id, quantity: 1 });
    await setGroupItem(g.id, meera, { dish_id: g.dairy.id, quantity: 1 }).catch(async () => setGroupItem(g.id, meera, { dish_id: g.plain.id, quantity: 1 })); // the dairy dish may not be veg
    const p = await previewGroup(g.id, g.host);
    expect(p.items.map((i) => i.dish_id)).toContain(g.meat.id);
    // Ordered through the group only. For the host alone, the same cart is still refused.
    await expect(previewOrder(g.actor)).rejects.toMatchObject({ code: "DIET_CONFLICT" });
    expect((await placeGroupOrder(g.id, g.host, p)).total).toBe(p.total);
  });

  it("are checked again, per person, right before the order", async () => {
    const g = await individual();
    const ravi = await g.join("Ravi");
    await setGroupItem(g.id, ravi, { dish_id: g.dairy.id, quantity: 1 });
    const p = await previewGroup(g.id, g.host);
    const raviId = (await g.view(ravi)).you!.member_id;
    await (await getDb()).update(groupMembers).set({ allergens: ["dairy"] }).where(eq(groupMembers.id, raviId));
    await expect(placeGroupOrder(g.id, g.host, p)).rejects.toMatchObject({ code: "GROUP_UNSAFE" });
    await expect(previewGroup(g.id, g.host)).rejects.toMatchObject({ code: "GROUP_UNSAFE" });
    const seenByHost = JSON.stringify((await g.view()).members);
    expect(seenByHost).toContain("Ravi's food rules");
    expect(seenByHost).not.toContain("dairy"); // what the rule is stays private
    expect(await listOrders(g.actor)).toEqual([]);
  });

  it("can be switched by the host only, and dishes that no longer fit block the order", async () => {
    const g = await individual();
    const ravi = await g.join("Ravi", "nonveg", ["dairy"]);
    await setGroupItem(g.id, g.host, { dish_id: g.dairy.id, quantity: 1 });
    const p = await previewGroup(g.id, g.host);
    await expect(setGroupMode(g.id, ravi, "shared")).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    await setGroupMode(g.id, g.host, "shared");
    const v = await g.view();
    expect(v.mode).toBe("shared");
    expect(ids(v)).not.toContain(g.dairy.id);
    expect(v.members[0].items[0].problem).toContain("someone here can't have");
    await expect(previewGroup(g.id, g.host)).rejects.toMatchObject({ code: "GROUP_UNSAFE" });
    await expect(placeGroupOrder(g.id, g.host, p)).rejects.toMatchObject({ code: "ALLERGEN_CONFLICT" });
    await setGroupMode(g.id, g.host, "individual");
    expect((await g.view()).members[0].items[0].problem).toBeNull();
    const { confirmation_id } = await previewGroup(g.id, g.host);
    await placeGroupOrder(g.id, g.host, { confirmation_id });
    await expect(setGroupMode(g.id, g.host, "shared")).rejects.toMatchObject({ code: "GROUP_CLOSED" });
  });
});

describe("the group name", () => {
  it.each([
    ["2026-12-26T03:00:00Z", "Breakfast"], // 08:30 in India
    ["2026-12-26T07:30:00Z", "Lunch"],
    ["2026-12-26T11:45:00Z", "Snacks"],
    ["2026-12-26T14:30:00Z", "Dinner"],
    ["2026-12-26T19:30:00Z", "Late-night snacks"],
  ])("at %s starts with %s", (t, meal) => expect(defaultGroupName("Kavya (shellfish allergy)", new Date(t))).toBe(`${meal} from Kavya`));

  it("is seen by everyone with the link, and only the host can change it, until the order is placed", async () => {
    const g = await setup();
    const ravi = await g.join("Ravi");
    expect((await viewGroup(g.id, {})).name).toMatch(/ from Asha$/);
    await expect(renameGroup(g.id, ravi, "Mine")).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    await renameGroup(g.id, g.host, "Office party");
    for (const v of [{}, ravi, g.host]) expect((await viewGroup(g.id, v)).name).toBe("Office party");
    await setGroupItem(g.id, ravi, { dish_id: g.plain.id, quantity: 1 });
    await placeGroupOrder(g.id, g.host, await previewGroup(g.id, g.host));
    await expect(renameGroup(g.id, g.host, "Too late")).rejects.toMatchObject({ code: "GROUP_CLOSED" });
    const named = await startGroup(g.actor, "Asha", { restaurant_id: g.restaurant, budget: 900, minutes: 10, name: "Movie night" });
    expect((await viewGroup(named.id, {})).name).toBe("Movie night");
    await (await getDb()).update(groups).set({ name: null }).where(eq(groups.id, named.id)); // from before groups had names
    expect((await viewGroup(named.id, {})).name).toMatch(/ from /);
  });

  it("is tidied, and can't be empty, invisible or too long", () => {
    expect(groupName.parse("  Diwali \n dinner 🎉 ")).toBe("Diwali dinner 🎉");
    expect(groupName.parse("दोस्तों का लंच")).toBe("दोस्तों का लंच");
    for (const bad of ["", "   ", "\u200b\u202e", "x".repeat(MAX_GROUP_NAME + 1)]) expect(groupName.safeParse(bad).success).toBe(false);
    expect(defaultGroupName("x".repeat(80)).length).toBeLessThanOrEqual(MAX_GROUP_NAME);
  });
});

describe("who can do what", () => {
  it("only shows the restaurant and host to someone who hasn't joined, or has a wrong token", async () => {
    const g = await setup();
    for (const v of [{}, { token: "tgm_wrong" }, { userId: (await setup()).actor.userId }]) {
      const seen = await viewGroup(g.id, v);
      expect(seen.you).toBeNull();
      expect(seen).not.toHaveProperty("members");
      await expect(setGroupItem(g.id, v, { dish_id: g.plain.id, quantity: 1 })).rejects.toMatchObject({ code: "NOT_ALLOWED" });
      await expect(previewGroup(g.id, v)).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    }
    await expect(viewGroup("grp_guess", g.host)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("friends can't order, touch other people's dishes, or see the address", async () => {
    const g = await setup();
    const [ravi, meera] = [await g.join("Ravi"), await g.join("Meera")];
    await setGroupItem(g.id, ravi, { dish_id: g.plain.id, quantity: 2 });
    const raviId = (await g.view(ravi)).you!.member_id;
    const { confirmation_id } = await previewGroup(g.id, g.host);
    await expect(previewGroup(g.id, ravi)).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    await expect(placeGroupOrder(g.id, ravi, { confirmation_id })).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    await expect(setGroupItem(g.id, meera, { dish_id: g.plain.id, quantity: 0, member_id: raviId })).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    await expect(removeMember(g.id, meera, raviId)).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    await expect(setGroupItem(g.id, g.host, { dish_id: g.plain.id, quantity: 5, member_id: raviId })).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    expect(JSON.stringify(await g.view(ravi))).not.toContain("Lodhi");
    // The host can take a friend out, with their dishes. A friend can leave.
    await removeMember(g.id, g.host, raviId);
    await removeMember(g.id, meera, (await g.view(meera)).you!.member_id);
    expect(await g.view()).toMatchObject({ total: 0, members: [{ is_host: true }] });
    await expect(removeMember(g.id, g.host, (await g.view()).you!.member_id)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("the host can take someone out with a message, and the same browser can't join again", async () => {
    const g = await setup();
    const [ravi, meera] = [await g.join("Ravi", "veg", ["dairy"]), await g.join("Meera")];
    await setGroupItem(g.id, ravi, { dish_id: g.plain.id, quantity: 2 });
    const raviId = (await g.view(ravi)).you!.member_id;
    await removeMember(g.id, g.host, raviId, "Sorry, I don't know you.");
    await removeMember(g.id, g.host, raviId, "A second tap"); // changes nothing

    expect(await viewGroup(g.id, ravi)).toMatchObject({ you: null, removed: { note: "Sorry, I don't know you." } });
    expect(await viewGroup(g.id, ravi)).not.toHaveProperty("members");
    expect((await viewGroup(g.id, {})) as object).toMatchObject({ you: null, removed: null }); // nobody else is told
    const seen = await g.view(meera);
    expect(seen).toMatchObject({ total: 0, rules: { diet: "nonveg", allergens: [] } }); // their dishes and rules are gone too
    expect(JSON.stringify(seen)).not.toMatch(/Ravi|know you/);

    await expect(setGroupItem(g.id, ravi, { dish_id: g.plain.id, quantity: 1 })).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    await expect(joinGroup(g.id, { name: "Ravi again", ...food("veg") }, ravi.token)).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    await joinGroup(g.id, { name: "Someone new", ...food("veg") }, "tgm_other"); // the link still works for others

    // Leaving is different: they can come back.
    await removeMember(g.id, meera, (await g.view(meera)).you!.member_id);
    expect(await viewGroup(g.id, meera)).toMatchObject({ removed: null });
    await joinGroup(g.id, { name: "Meera", ...food("veg") }, meera.token);
    expect(await viewGroup(g.id, {})).toMatchObject({ full: false });
  });

  it("stores only a hash of a friend's token", async () => {
    const g = await setup();
    const { token } = await g.join("Ravi");
    const rows = await (await getDb()).select().from(groupMembers).where(eq(groupMembers.groupId, g.id));
    expect(JSON.stringify(rows)).not.toContain(token);
  });
});

describe("dishes and shares", () => {
  it("add up per person and in total, with one line per dish in the order", async () => {
    const g = await setup();
    const ravi = await g.join("Ravi");
    await setGroupItem(g.id, g.host, { dish_id: g.plain.id, quantity: 1 });
    await setGroupItem(g.id, ravi, { dish_id: g.plain.id, quantity: 2 });
    await setGroupItem(g.id, ravi, { dish_id: g.plain2.id, quantity: 1 });
    const v = await g.view();
    expect(v.members.map((m) => m.owes)).toEqual([g.plain.price, 2 * g.plain.price + g.plain2.price]);
    const p = await previewGroup(g.id, g.host);
    expect(p.total).toBe(v.total);
    expect(p.items.find((i) => i.dish_id === g.plain.id)!.quantity).toBe(3);
  });

  it("start with the host's cart, unless it is from another restaurant", async () => {
    const g = await setup();
    await getDb().then((db) => db.delete(groups).where(eq(groups.id, g.id))); // no other group
    await addToCart(g.actor, { dish_id: g.plain.id, quantity: 2 });
    const same = await startGroup(g.actor, "Asha", { restaurant_id: g.restaurant, budget: 900, minutes: 10 });
    expect(((await viewGroup(same.id, g.host)) as JoinedGroup).total).toBe(2 * g.plain.price);
    const elsewhere = (await searchRestaurants(g.actor, { limit: 25 })).restaurants.find((r) => r.restaurant_id !== g.restaurant)!;
    await getDb().then((db) => db.delete(groups).where(eq(groups.id, same.id)));
    const other = await startGroup(g.actor, "Asha", { restaurant_id: elsewhere.restaurant_id, budget: 900, minutes: 10 });
    expect(((await viewGroup(other.id, g.host)) as JoinedGroup).total).toBe(0);
  });

  it("refuse other restaurants, too many of one dish, and a restaurant in another city", async () => {
    const g = await setup();
    const ravi = await g.join("Ravi");
    await expect(setGroupItem(g.id, ravi, { dish_id: dishes.find((d) => d.restaurant_id !== g.restaurant)!.id, quantity: 1 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await setGroupItem(g.id, g.host, { dish_id: g.plain.id, quantity: 15 });
    await expect(setGroupItem(g.id, ravi, { dish_id: g.plain.id, quantity: 6 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(startGroup(g.actor, "Asha", { restaurant_id: dishes[0].restaurant_id, budget: 900, minutes: 10 })).rejects.toMatchObject({ code: "OUT_OF_AREA" });
  });

  it("all count when friends tap at the same moment", async () => {
    const g = await setup();
    const friends = await Promise.all(["A", "B", "C", "D"].map((n) => g.join(n)));
    await Promise.all(friends.map((f) => setGroupItem(g.id, f, { dish_id: g.plain.id, quantity: 1 })));
    expect((await g.view()).total).toBe(4 * g.plain.price);
  });
});

describe("placing the order", () => {
  it("places one order for the host, closes the group, and everyone can follow it", async () => {
    const g = await setup();
    const ravi = await g.join("Ravi");
    await setGroupItem(g.id, ravi, { dish_id: g.plain.id, quantity: 1 });
    const { confirmation_id } = await previewGroup(g.id, g.host);
    const both = await Promise.allSettled([1, 2].map(() => placeGroupOrder(g.id, g.host, { confirmation_id })));
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [order, ...more] = await listOrders(g.actor);
    expect(more).toEqual([]);
    expect(order).toMatchObject({ total: g.plain.price, delivery_address: "12 Lodhi Road" });
    expect(await g.view(ravi)).toMatchObject({ state: "ordered", order: { status: "PLACED" }, total: g.plain.price });
    expect((await viewCart(g.actor)).items).toEqual([]);
    expect(await groupsOf(g.actor.userId)).toMatchObject([{ id: g.id, state: "ordered", order_status: "PLACED", total: g.plain.price, people: 2 }]);
    for (const late of [() => setGroupItem(g.id, ravi, { dish_id: g.plain2.id, quantity: 1 }), () => g.join("Late"), () => previewGroup(g.id, g.host), () => placeGroupOrder(g.id, g.host, { confirmation_id })])
      await expect(late()).rejects.toMatchObject({ code: "GROUP_CLOSED" });
  });

  it.each(["individual", "shared"] as const)("opens the group again with the same dishes when the order is cancelled (%s)", async (mode) => {
    const g = await setup({}, 1900, mode);
    const ravi = await g.join("Ravi");
    await setGroupItem(g.id, g.host, { dish_id: g.plain.id, quantity: 1 });
    await setGroupItem(g.id, ravi, { dish_id: g.plain2.id, quantity: 2 });
    const old = await previewGroup(g.id, g.host);
    await closeGroup(g.id, g.host);
    const { order_id } = await placeGroupOrder(g.id, g.host, old);
    expect((await g.view()).order!.cancel_id).toBe(order_id);
    expect((await g.view(ravi)).order!.cancel_id).toBeNull(); // only the host can cancel
    await expect(setGroupItem(g.id, ravi, { dish_id: g.plain2.id, quantity: 3 })).rejects.toMatchObject({ code: "GROUP_CLOSED" });

    await cancelOrder(g.actor, order_id);
    const seen = await g.view(ravi);
    expect(seen).toMatchObject({ state: "open", cancelled: true, order: null, total: g.plain.price + 2 * g.plain2.price });
    expect(seen.seconds_left).toBeGreaterThan(REOPEN_MINUTES * 60 - 10);
    expect(await groupsOf(g.actor.userId)).toMatchObject([{ id: g.id, state: "open", cancelled: true, order_status: null }]);
    await expect(placeGroupOrder(g.id, g.host, old)).rejects.toThrow(); // the old yes doesn't count again
    expect(await listOrders(g.actor)).toHaveLength(1);
    await setGroupItem(g.id, ravi, { dish_id: g.plain2.id, quantity: 1 });
    await setGroupItem(g.id, g.host, { dish_id: g.plain.id, quantity: 3 });
    await g.join("Meera");
    const fresh = await previewGroup(g.id, g.host);
    expect((await g.view(ravi)).cancelled).toBe(false);
    expect((await placeGroupOrder(g.id, g.host, fresh)).total).toBe(3 * g.plain.price + g.plain2.price);
    expect((await g.view(ravi)).state).toBe("ordered");
  });

  it("opens the group again after a cancel, also when the host has started another one since", async () => {
    const g = await setup();
    await setGroupItem(g.id, g.host, { dish_id: g.plain.id, quantity: 1 });
    const { order_id } = await placeGroupOrder(g.id, g.host, await previewGroup(g.id, g.host));
    const next = await startGroup(g.actor, "Asha", { restaurant_id: g.restaurant, budget: 900, minutes: 10 });
    await cancelOrder(g.actor, order_id);
    expect(await g.view()).toMatchObject({ state: "open", cancelled: true, total: g.plain.price });
    expect(await viewGroup(next.id, g.host)).toMatchObject({ state: "open", total: 0 });
  });

  it("needs a new summary when anyone changes a dish after the review", async () => {
    const g = await setup();
    const ravi = await g.join("Ravi");
    await setGroupItem(g.id, ravi, { dish_id: g.plain.id, quantity: 1 });
    const old = await previewGroup(g.id, g.host);
    await setGroupItem(g.id, ravi, { dish_id: g.plain2.id, quantity: 1 });
    await expect(placeGroupOrder(g.id, g.host, old)).rejects.toMatchObject({ code: "GROUP_CHANGED" });
    const fresh = await previewGroup(g.id, g.host);
    await expect(placeGroupOrder(g.id, g.host, old)).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
    expect((await placeGroupOrder(g.id, g.host, fresh)).total).toBe(g.plain.price + g.plain2.price);
  });

  it("asks twice over the group's budget and above ₹2,000, whatever the first call claims", async () => {
    for (const budget of [50, 50_000]) {
      const g = await setup({}, budget);
      await setGroupItem(g.id, g.host, { dish_id: g.plain.id, quantity: budget > 2000 ? 20 : 1 });
      const p = await previewGroup(g.id, g.host);
      const yes = { confirmation_id: p.confirmation_id, acknowledge_high_value: true, acknowledge_over_budget: true };
      await expect(placeGroupOrder(g.id, g.host, yes)).rejects.toMatchObject({ code: budget > 2000 ? "HIGH_VALUE_ACK_REQUIRED" : "OVER_BUDGET_ACK_REQUIRED" });
      expect((await placeGroupOrder(g.id, g.host, yes)).total).toBe(p.total);
    }
  });

  it("holds changes while the order is being placed, and recovers if the server stopped halfway", async () => {
    const g = await setup();
    const db = await getDb();
    const lockedAt = (ms: number) => db.update(groups).set({ lockedAt: new Date(Date.now() - ms) }).where(eq(groups.id, g.id));
    await lockedAt(0);
    await expect(setGroupItem(g.id, g.host, { dish_id: g.plain.id, quantity: 1 })).rejects.toMatchObject({ code: "GROUP_CLOSED" });
    await lockedAt(61_000);
    await setGroupItem(g.id, g.host, { dish_id: g.plain.id, quantity: 1 });
  });

  it("fits a limited number of people", async () => {
    const g = await setup();
    for (let i = 1; i < MAX_MEMBERS; i++) await g.join(`F${i}`);
    await expect(g.join("One too many")).rejects.toMatchObject({ code: "GROUP_CLOSED" });
  });
});

describe("several groups at once", () => {
  async function two() {
    const a = await setup();
    const ravi = await a.join("Ravi");
    await setGroupItem(a.id, ravi, { dish_id: a.plain.id, quantity: 2 });
    return { a, ravi, start: () => startGroup(a.actor, "Asha", { restaurant_id: a.restaurant, budget: 900, minutes: 5, name: "Second" }) };
  }

  it("run side by side, each with its own people, dishes and timer", async () => {
    const { a, ravi, start } = await two();
    const b = await start();
    expect(await a.view(ravi)).toMatchObject({ state: "open", total: 2 * a.plain.price });
    expect(await viewGroup(b.id, ravi)).toMatchObject({ you: null }); // joining one is not joining the other
    await expect(setGroupItem(b.id, ravi, { dish_id: a.plain.id, quantity: 1 })).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    await closeGroup(b.id, a.host);
    expect((await a.view()).state).toBe("open");
    const list = await groupsOf(a.actor.userId);
    expect(list.map((g) => [g.id, g.state])).toEqual(expect.arrayContaining([[a.id, "open"], [b.id, "time_up"]]));
    expect(list.find((g) => g.id === a.id)).toMatchObject({ people: 2, total: 2 * a.plain.price });
    expect(await groupsOf((await setup()).actor.userId)).toHaveLength(1); // only your own
  });

  it("never copies one group's dishes into the next through the host's cart", async () => {
    const { a, start } = await two();
    await previewGroup(a.id, a.host); // the cart now has Ravi's dishes
    expect(await viewGroup((await start()).id, a.host)).toMatchObject({ total: 0 });
  });

  it("never mixes up their orders: reviewing one makes the other's summary useless", async () => {
    const { a, start } = await two();
    const b = await start();
    await setGroupItem(b.id, a.host, { dish_id: a.plain2.id, quantity: 1 });
    const forA = await previewGroup(a.id, a.host);
    const forB = await previewGroup(b.id, a.host);
    await expect(placeGroupOrder(a.id, a.host, forA)).rejects.toMatchObject({ code: "GROUP_CHANGED", message: expect.stringContaining("another group") });
    await expect(placeGroupOrder(a.id, a.host, forB)).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
    expect((await placeGroupOrder(b.id, a.host, forB)).total).toBe(a.plain2.price);
    await expect(placeGroupOrder(a.id, a.host, forA)).rejects.toMatchObject({ code: "GROUP_CHANGED" }); // now the cart is empty
    expect((await placeGroupOrder(a.id, a.host, await previewGroup(a.id, a.host))).total).toBe(2 * a.plain.price);
    expect((await groupsOf(a.actor.userId)).map((g) => g.state)).toEqual(["ordered", "ordered"]);
  });

  it("are listed with the ones still going first, then the newest", async () => {
    const { a, start } = await two();
    const b = await start();
    await setGroupItem(b.id, a.host, { dish_id: a.plain2.id, quantity: 1 });
    await placeGroupOrder(b.id, a.host, await previewGroup(b.id, a.host));
    expect((await groupsOf(a.actor.userId)).map((g) => g.id)).toEqual([a.id, b.id]); // b is newer, but done
  });

  it("can be deleted by the host, with everything friends typed in, and the others stay", async () => {
    const { a, ravi, start } = await two();
    const b = await start();
    for (const v of [ravi, {}, (await setup()).host]) await expect(deleteGroup(a.id, v)).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    await deleteGroup(a.id, a.host);
    expect((await groupsOf(a.actor.userId)).map((g) => g.id)).toEqual([b.id]);
    expect(await getDb().then((db) => db.select().from(groupMembers).where(eq(groupMembers.groupId, a.id)))).toEqual([]);
    for (const gone of [() => a.view(ravi), () => a.join("Late"), () => setGroupItem(a.id, ravi, { dish_id: a.plain.id, quantity: 1 }), () => deleteGroup(a.id, a.host)]) await expect(gone()).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("can't be deleted while the order is on its way, and the order outlives the group", async () => {
    const { a } = await two();
    const { order_id } = await placeGroupOrder(a.id, a.host, await previewGroup(a.id, a.host));
    await expect(deleteGroup(a.id, a.host)).rejects.toMatchObject({ code: "GROUP_CLOSED" });
    await deleteGroup(a.id, a.host, new Date(Date.now() + 3 * 3_600_000)); // delivered
    expect((await listOrders(a.actor)).map((o) => o.order_id)).toEqual([order_id]);
  });

  it("can be deleted after a cancelled order too", async () => {
    const { a } = await two();
    const { order_id } = await placeGroupOrder(a.id, a.host, await previewGroup(a.id, a.host));
    await cancelOrder(a.actor, order_id);
    await deleteGroup(a.id, a.host);
    expect((await listOrders(a.actor)).map((o) => o.status)).toEqual(["CANCELLED"]);
  });

  it("don't count someone who was removed", async () => {
    const { a, ravi } = await two();
    await removeMember(a.id, a.host, (await a.view(ravi)).you!.member_id);
    expect(await groupsOf(a.actor.userId)).toMatchObject([{ people: 1, total: 0 }]);
  });
});

describe("the time limit", () => {
  const after = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  const one = (g: Awaited<ReturnType<typeof setup>>, quantity = 1) => ({ dish_id: g.plain.id, quantity });

  it("is the same for everyone, including someone who hasn't joined", async () => {
    const g = await setup();
    const now = after(4);
    const seen = await Promise.all([g.host, await g.join("Ravi"), {}].map((v) => viewGroup(g.id, v, now)));
    expect(new Set(seen.map((v) => v.seconds_left)).size).toBe(1);
    expect(seen[0].seconds_left).toBeGreaterThan(5 * 60);
    expect(seen[0].seconds_left).toBeLessThanOrEqual(6 * 60);
  });

  it("stops friends when it is up, while the host can still review and order", async () => {
    const g = await setup();
    const ravi = await g.join("Ravi");
    await setGroupItem(g.id, ravi, one(g, 2));
    const late = after(11);
    expect(await viewGroup(g.id, ravi, late)).toMatchObject({ state: "time_up", seconds_left: 0 });
    const raviId = (await g.view(ravi)).you!.member_id;
    for (const tried of [() => setGroupItem(g.id, ravi, one(g, 3), late), () => setGroupItem(g.id, ravi, one(g, 0), late), () => removeMember(g.id, ravi, raviId, "", late), () => joinGroup(g.id, { name: "Late", ...food("veg") }, null, late)])
      await expect(tried()).rejects.toMatchObject({ code: "GROUP_CLOSED", message: expect.stringContaining("closed for changes") });
    const [listed] = await groupsOf(g.actor.userId, late);
    expect(listed).toMatchObject({ id: g.id, state: "time_up", seconds_left: 0 });
    expect(listed.order_seconds_left).toBeGreaterThan((HOST_EXTRA_MINUTES - 2) * 60);
    expect(await listOrders(g.actor)).toEqual([]); // running out of time never orders by itself
    await setGroupItem(g.id, g.host, one(g), late);
    const p = await previewGroup(g.id, g.host, late);
    expect((await placeGroupOrder(g.id, g.host, p, late)).total).toBe(3 * g.plain.price);
  });

  it("ends for the host too after the extra time", async () => {
    const g = await setup();
    await setGroupItem(g.id, g.host, one(g));
    const over = after(10 + HOST_EXTRA_MINUTES + 1);
    expect((await viewGroup(g.id, g.host, over)).state).toBe("ended");
    for (const tried of [() => previewGroup(g.id, g.host, over), () => extendGroup(g.id, g.host, over)]) await expect(tried()).rejects.toMatchObject({ code: "GROUP_CLOSED" });
    expect(await groupsOf(g.actor.userId, over)).toMatchObject([{ state: "ended", order_seconds_left: 0, cancelled: false }]);
  });

  it("can be extended by the host only, also after it ran out, up to the longest time", async () => {
    const g = await setup();
    const ravi = await g.join("Ravi");
    const before = (await g.view()).seconds_left;
    await expect(extendGroup(g.id, ravi)).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    await extendGroup(g.id, g.host);
    expect((await g.view(ravi)).seconds_left - before).toBeGreaterThan(290);
    const late = after(20);
    await extendGroup(g.id, g.host, late);
    expect(await viewGroup(g.id, ravi, late)).toMatchObject({ state: "open", seconds_left: 300 });
    await setGroupItem(g.id, ravi, one(g), late);
    const long = await startGroup(g.actor, "Asha", { restaurant_id: g.restaurant, budget: 900, minutes: GROUP_MINUTES.max });
    expect((await viewGroup(long.id, g.host)).can_extend).toBe(false);
    await expect(extendGroup(long.id, g.host)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect((await viewGroup(long.id, g.host, after(11))).can_extend).toBe(true);
  });

  it("can be closed early by the host only, who can still order or open it again", async () => {
    const g = await setup();
    const ravi = await g.join("Ravi");
    await setGroupItem(g.id, ravi, one(g));
    await expect(closeGroup(g.id, ravi)).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    await expect(closeGroup(g.id, {})).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    expect((await g.view()).state).toBe("open");

    const now = new Date();
    await closeGroup(g.id, g.host, now);
    expect(await viewGroup(g.id, ravi)).toMatchObject({ state: "time_up", seconds_left: 0 });
    await expect(g.join("Late")).rejects.toMatchObject({ code: "GROUP_CLOSED" });
    await expect(setGroupItem(g.id, ravi, { ...one(g), quantity: 2 })).rejects.toMatchObject({ code: "GROUP_CLOSED" });

    // Closing twice doesn't give the host more time.
    const later = new Date(now.getTime() + 20 * 60_000);
    await closeGroup(g.id, g.host, later);
    expect(((await viewGroup(g.id, g.host, later)) as JoinedGroup).order_minutes_left).toBe(HOST_EXTRA_MINUTES - 20);

    await extendGroup(g.id, g.host);
    await setGroupItem(g.id, ravi, { ...one(g), quantity: 2 });
    await closeGroup(g.id, g.host);
    const { confirmation_id } = await previewGroup(g.id, g.host);
    await placeGroupOrder(g.id, g.host, { confirmation_id });
    expect((await g.view()).state).toBe("ordered");
    await expect(closeGroup(g.id, g.host)).rejects.toMatchObject({ code: "GROUP_CLOSED" });
  });
});

describe("placing a group order", () => {
  it("applies an extra allergy sent with the order", async () => {
    const g = await setup();
    await setGroupItem(g.id, g.host, { dish_id: g.dairy.id, quantity: 1 });
    const { confirmation_id } = await previewGroup(g.id, g.host);
    await expect(placeGroupOrder(g.id, g.host, { confirmation_id, avoid_allergens: ["buttermilk"] })).rejects.toMatchObject({ code: "ALLERGEN_CONFLICT" });
    expect(await listOrders(g.actor)).toHaveLength(0);
    expect((await g.view()).state).toBe("open");
  });

  it("releases only its own lock, not a newer attempt's", async () => {
    const g = await setup({}, 1); // over budget, so the first yes is always refused
    await setGroupItem(g.id, g.host, { dish_id: g.plain.id, quantity: 1 });
    const { confirmation_id } = await previewGroup(g.id, g.host);
    const db = await getDb();
    const lock = async () => (await db.select().from(groups).where(eq(groups.id, g.id)))[0].lockedAt;
    const newer = new Date(Date.now() + 5_000);
    meanwhile.run = async () => void (await db.update(groups).set({ lockedAt: newer }).where(eq(groups.id, g.id)));
    try {
      await expect(placeGroupOrder(g.id, g.host, { confirmation_id })).rejects.toThrow();
    } finally {
      meanwhile.run = async () => {};
    }
    expect(await lock()).toEqual(newer);
    await db.update(groups).set({ lockedAt: null }).where(eq(groups.id, g.id));
    await expect(placeGroupOrder(g.id, g.host, { confirmation_id })).rejects.toThrow();
    expect(await lock()).toBeNull(); // its own lock is released
  });
});
