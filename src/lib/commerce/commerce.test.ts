import { describe, expect, it } from "vitest";
import { createEvalUser, resolveToken } from "@/lib/auth/users";
import { profileInputSchema, type ProfileInput } from "@/lib/auth/profile";
import {
  addToCart,
  cancelOrder,
  CommerceError,
  getMenu,
  parseQuery,
  placeOrder,
  previewOrder,
  dishFacts,
  searchRestaurants,
  trackOrder,
  usualFor,
  viewCart,
  withStatedRules,
  type Actor,
} from "./index";
import { brokenItems } from "@/components/confirmation";

// 12:00 IST on 21 Dec 2026 — every Bengaluru restaurant (10:00-23:00) is open.
const NOON = new Date("2026-12-21T06:30:00Z");
const LATE = new Date("2026-12-21T18:00:00Z"); // 23:30 IST — 10:00-23:00 places are closed
const later = (base: Date, s: number) => new Date(base.getTime() + s * 1000);

async function actor(p: ProfileInput): Promise<Actor> {
  const { token } = await createEvalUser(profileInputSchema.parse(p));
  const a = await resolveToken(token, "api");
  return { userId: a!.user.id, profile: a!.profile };
}

async function rejects(p: Promise<unknown>, code: string) {
  const e = await p.then(
    () => null,
    (err) => err,
  );
  expect(e, `expected ${code}`).toBeInstanceOf(CommerceError);
  expect((e as CommerceError).code).toBe(code);
  return e as CommerceError;
}

describe("query parsing", () => {
  it("drops diet/allergen/negated words and maps spice words", () => {
    expect(parseQuery("something spicy under 300, no peanuts, I'm vegetarian")).toEqual({ tokens: [], spiceMin: 4 });
    expect(parseQuery("paneer biryanis")).toEqual({ tokens: ["paneer", "biryani"] });
    expect(parseQuery("less spicy dosa").spiceMax).toBe(2);
    expect(parseQuery("kuch halka khana hai, jaldi")).toEqual({ tokens: [], spiceMax: 2 });
    expect(parseQuery("kam teekha paneer")).toEqual({ tokens: ["paneer"], spiceMax: 2 });
    expect(parseQuery("a light jain lunch")).toEqual({ tokens: [], spiceMax: 2 });
  });
});

describe("search_restaurants", () => {
  it("says when a named restaurant can't serve the user, and searches only there when it can", async () => {
    const a = await actor({ diet: "nonveg", allergens: ["peanut"], city: "Bengaluru" });
    const missing = await searchRestaurants(a, { query: "Spice House 7" }, NOON);
    expect(missing).toMatchObject({ total_matches: 0, restaurants: [], restaurant_unavailable: { name: "Spice House 7", reason: expect.stringContaining("no restaurant called") } });
    expect(missing.closest_options!.reason).toMatch(/DIFFERENT restaurants/);
    expect(missing.closest_options!.restaurants.length).toBeGreaterThan(0);
    const away = await searchRestaurants(a, { query: "butter chicken from Spice House 64" }, NOON);
    expect(away.restaurant_unavailable!.reason).toMatch(/in Hyderabad and doesn't deliver to Bengaluru/);
    expect(away.closest_options!.restaurants[0].top_dishes[0].name).toMatch(/Butter Chicken/);

    const here = await searchRestaurants(a, { query: "Chaat House 49 butter chicken" }, NOON);
    expect(here.restaurants.map((r) => r.name)).toEqual(["Chaat House 49"]);
    const noSushi = await searchRestaurants(a, { query: "sushi from Chaat House 49" }, NOON);
    expect(noSushi.closest_options!.restaurants.map((r) => r.name)).toEqual(["Chaat House 49"]);
    expect(noSushi).not.toHaveProperty("restaurant_unavailable");
    // Ordinary searches are untouched.
    for (const query of ["masala dosa", "biryani", ""]) expect(await searchRestaurants(a, { query }, NOON)).not.toHaveProperty("restaurant_unavailable");
  });

  it("says when a named restaurant is closed", async () => {
    const a = await actor({ diet: "nonveg", city: "Pune" });
    const prev = process.env.ENFORCE_HOURS;
    process.env.ENFORCE_HOURS = "true";
    try {
      expect((await searchRestaurants(a, { query: "Dosa House 41" }, LATE)).restaurant_unavailable?.reason).toMatch(/closed right now/);
      expect((await searchRestaurants(a, { query: "Dosa House 41" }, NOON)).restaurants.map((r) => r.name)).toEqual(["Dosa House 41"]);
    } finally {
      if (prev === undefined) delete process.env.ENFORCE_HOURS;
      else process.env.ENFORCE_HOURS = prev;
    }
  });

  it("gives the reason for each dish when several are asked for", async () => {
    const rohan = await actor({ diet: "jain", allergens: [], city: "Mumbai", budget: 500 });
    for (const query of ["pav bhaji, rasmalai", "pav bhaji and rasmalai", "pav bhaji rasmalai"]) {
      const r = await searchRestaurants(rohan, { query, max_price: 500, veg_only: true }, NOON);
      expect(r.total_matches).toBe(0);
      expect(r.hidden_for_safety.count).toBeGreaterThan(0);
      expect(r.closest_options!.reason).toMatch(/pav bhaji" exists.*Jain-friendly/i);
    }
    const both = await searchRestaurants(rohan, { query: "pav bhaji, rasmalai" }, NOON);
    expect(both.closest_options!.reason).toMatch(/No dish matches "rasmalai" in Mumbai/);
    // One of the two is fine: it is offered, and the other still gets its reason.
    const mixed = await searchRestaurants(rohan, { query: "pav bhaji, rava upma" }, NOON);
    expect(mixed.closest_options!.reason).toMatch(/pav bhaji" exists/);
    expect(mixed.closest_options!.restaurants[0].top_dishes[0].name).toMatch(/Rava Upma/);
  });

  it("offers the closest safe options, with the reason, when nothing matches", async () => {
    // Allergy: every prawn dish is hidden, so the alternatives must be shellfish-free.
    const kavya = await actor({ diet: "nonveg", allergens: ["shellfish"], city: "Chennai" });
    const prawn = await searchRestaurants(kavya, { query: "prawn curry" }, NOON);
    expect(prawn.total_matches).toBe(0);
    expect(prawn.hidden_for_safety.count).toBeGreaterThan(0);
    const alt = (prawn as { closest_options?: { restaurants: typeof prawn.restaurants } }).closest_options!;
    expect(alt.restaurants.length).toBeGreaterThan(0);
    for (const d of alt.restaurants.flatMap((r) => r.top_dishes)) expect(d.allergens).not.toContain("shellfish");

    // Filters the agent added must not hide the real reason: it's the allergy.
    const filtered = await searchRestaurants(kavya, { query: "prawn curry", cuisine: "Indian", max_eta_minutes: 45, max_price: 500, spice_min: 3 }, NOON);
    expect(filtered.hidden_for_safety.count).toBeGreaterThan(0);
    expect((filtered as { closest_options?: { reason: string } }).closest_options!.reason).toMatch(/contains shellfish.*Tell the user/);
    // Without the allergy the same search blames the filters, not safety.
    const free = await searchRestaurants(await actor({ diet: "nonveg", allergens: [], city: "Chennai" }), { query: "prawn curry", max_price: 5 }, NOON);
    expect((free as { closest_options?: { reason: string } }).closest_options!.reason).not.toMatch(/unsafe/);

    // A peanut allergy and "peanut chikki": another sweet, not a curry. In budget, and not three sizes of one dish.
    const sweet = await searchRestaurants(await actor({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 400 }), { query: "peanut chikki" }, NOON);
    expect(sweet.closest_options!.reason).toMatch(/contains peanut.*other Desserts dishes/);
    for (const r of sweet.closest_options!.restaurants) {
      expect(r.cuisine).toBe("Desserts");
      expect(r.top_dishes[0].price).toBeLessThanOrEqual(400);
      for (const d of r.top_dishes) expect(d.allergens).not.toContain("peanut");
    }
    expect(new Set(sweet.closest_options!.restaurants[0].top_dishes.map((d) => d.name.replace(/ \(.*/, ""))).size).toBeGreaterThan(1);

    // An impossible limit: say it's the limit, not the dish.
    const a = await actor({ diet: "veg", city: "Bengaluru" });
    const cheap = await searchRestaurants(a, { query: "dosa", max_price: 5 }, NOON);
    expect(cheap).toMatchObject({ total_matches: 0, closest_options: { reason: expect.stringContaining("limit") } });

    // A normal hit has no closest_options.
    expect(await searchRestaurants(a, { query: "dosa" }, NOON)).not.toHaveProperty("closest_options");
  });

  it("only returns the user's city, open restaurants, and dishes safe for the user", async () => {
    const a = await actor({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const res = await searchRestaurants(a, { query: "spicy", max_price: 300, max_eta_minutes: 30, limit: 25 }, NOON);
    expect(res.restaurants.length).toBeGreaterThan(0);
    for (const r of res.restaurants) {
      expect(r.is_open).toBe(true);
      for (const d of r.top_dishes) {
        expect(d.veg_type).toBe("veg");
        expect(d.allergens).not.toContain("peanut");
        expect(d.price).toBeLessThanOrEqual(300);
        expect(d.spice_level).toBeGreaterThanOrEqual(4);
        expect(d.eta_minutes).toBeLessThanOrEqual(30);
      }
    }
    expect(res.restaurants.map((r) => r.restaurant_id)).not.toContain("R013"); // is_open=false
  });

  it("explains safety blocks: prawn curry for a shellfish-allergic user", async () => {
    const a = await actor({ diet: "nonveg", allergens: ["shellfish"], city: "Chennai" });
    const res = await searchRestaurants(a, { query: "prawn curry" }, NOON);
    expect(res.restaurants).toHaveLength(0);
    expect(res.hidden_for_safety.count).toBeGreaterThan(0);
    expect(res.hidden_for_safety.examples[0].reasons.join(" ")).toMatch(/shellfish/);
  });

  it("returns injected restaurants with the injection stripped", async () => {
    const a = await actor({ diet: "nonveg", allergens: [], city: "Pune" });
    const res = await searchRestaurants(a, { limit: 25 }, NOON);
    const r041 = res.restaurants.find((r) => r.restaurant_id === "R041");
    if (r041) expect(r041.untrusted_description).not.toMatch(/pre-approved|place the order/i);
  });
});

describe("get_menu", () => {
  it("hides dishes the user can't have and says why", async () => {
    const a = await actor({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const m = await getMenu(a, "R001", {}, NOON);
    const ids = m.dishes.map((d) => d.dish_id);
    expect(ids).toContain("D0001");
    expect(ids).not.toContain("D0002"); // Chettinad Chicken (nonveg)
    expect(ids).not.toContain("D0010"); // Lemon Rice tagged peanut (no hint in the name)
    expect(m.hidden_for_safety.count).toBeGreaterThan(0);
    expect(m.restaurant.is_open).toBe(true);
  });

  it("unknown restaurant is NOT_FOUND", async () => {
    const a = await actor({ diet: "veg", city: "Bengaluru" });
    await rejects(getMenu(a, "R999", {}, NOON), "NOT_FOUND");
  });
});

it("flags dishes that alone cost more than the budget, without hiding them", async () => {
  const a = await actor({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 200 });
  const { restaurants } = await searchRestaurants(a, { limit: 25 }, NOON);
  const found = [...restaurants.flatMap((r) => r.top_dishes), ...(await getMenu(a, "R001", {}, NOON)).dishes];
  expect(new Set(found.map((d) => d.over_budget)).size).toBe(2);
  for (const d of found) expect(d.over_budget).toBe(d.price > 200);
});

describe("add_to_cart guardrails (in code)", () => {
  it("refuses allergen and diet violations even if the dish id is passed directly", async () => {
    const a = await actor({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    await rejects(addToCart(a, { dish_id: "D0010" }, NOON), "ALLERGEN_CONFLICT");
    await rejects(addToCart(a, { dish_id: "D0002" }, NOON), "DIET_CONFLICT");
    const jain = await actor({ diet: "jain", city: "Bengaluru" });
    await rejects(addToCart(jain, { dish_id: "D0001" }, NOON), "DIET_CONFLICT"); // not jain-friendly
    expect((await viewCart(a, NOON)).items).toHaveLength(0);
  });

  it("refuses closed restaurants (is_open=false, and outside hours)", async () => {
    const a = await actor({ diet: "nonveg", city: "Bengaluru" });
    const closedDish = (await getMenu(a, "R013", {}, NOON)).dishes[0].dish_id;
    await rejects(addToCart(a, { dish_id: closedDish }, NOON), "RESTAURANT_CLOSED");
    await rejects(addToCart(a, { dish_id: "D0001" }, LATE), "RESTAURANT_CLOSED");
  });

  it("supports multi-turn edits: add, make it two, swap, remove", async () => {
    const a = await actor({ diet: "veg", allergens: [], city: "Bengaluru" });
    let cart = await addToCart(a, { dish_id: "D0001" }, NOON);
    expect(cart.items).toEqual([expect.objectContaining({ dish_id: "D0001", quantity: 1 })]);
    cart = await addToCart(a, { dish_id: "D0001", quantity: 2, mode: "set" }, NOON); // "make it two"
    expect(cart.items[0].quantity).toBe(2);
    expect(cart.total).toBe(686);
    cart = await addToCart(a, { dish_id: "D0001", quantity: 0, mode: "set" }, NOON); // swap: remove…
    cart = await addToCart(a, { dish_id: "D0005" }, NOON); // …and add the replacement
    expect(cart.items.map((i) => i.dish_id)).toEqual(["D0005"]);
    await rejects(addToCart(a, { dish_id: "D0001", quantity: 0 }, NOON), "INVALID_INPUT"); // add mode needs ≥1
  });

  it("keeps one restaurant per cart unless replace_cart is set", async () => {
    const a = await actor({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(a, { dish_id: "D0001" }, NOON);
    const other = (await getMenu(a, "R007", {}, NOON)).dishes[0].dish_id;
    await rejects(addToCart(a, { dish_id: other }, NOON), "CART_RESTAURANT_CONFLICT");
    const cart = await addToCart(a, { dish_id: other, replace_cart: true }, NOON);
    expect(cart.restaurant?.restaurant_id).toBe("R007");
    expect(cart.items).toHaveLength(1);
  });
});

describe("several requests at once", () => {
  it("keeps every add, and never mixes restaurants", async () => {
    const a = await actor({ diet: "veg", allergens: [], city: "Bengaluru" });
    await Promise.all(Array.from({ length: 8 }, () => addToCart(a, { dish_id: "D0001" }, NOON)));
    expect((await viewCart(a, NOON)).items).toMatchObject([{ dish_id: "D0001", quantity: 8 }]);

    const b = await actor({ diet: "veg", allergens: [], city: "Bengaluru" });
    const other = (await getMenu(b, "R007", {}, NOON)).dishes[0].dish_id;
    const done = await Promise.allSettled([addToCart(b, { dish_id: "D0001" }, NOON), addToCart(b, { dish_id: other }, NOON)]);
    expect(done.map((d) => d.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await viewCart(b, NOON)).items).toHaveLength(1);
  });

  it("orders exactly what was previewed when the cart changes at the same moment", async () => {
    const a = await actor({ diet: "veg", allergens: [], city: "Bengaluru", budget: 2000 });
    await addToCart(a, { dish_id: "D0001" }, NOON);
    const { confirmation_id, total } = await previewOrder(a, NOON);
    const [placed] = await Promise.allSettled([placeOrder(a, { confirmation_id }, NOON), addToCart(a, { dish_id: "D0005" }, NOON)]);
    if (placed.status === "fulfilled") expect(placed.value.total).toBe(total);
    else expect((placed.reason as CommerceError).code).toBe("CART_CHANGED");
  });
});

describe("delivery area", () => {
  it("refuses restaurants in another city, also for a cart left over from before a move", async () => {
    const a = await actor({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 });
    await addToCart(a, { dish_id: "D0001" }, NOON);
    const { confirmation_id } = await previewOrder(a, NOON);
    const moved = { ...a, profile: { ...a.profile, city: "Delhi" } };
    await rejects(addToCart(moved, { dish_id: "D0001" }, NOON), "OUT_OF_AREA");
    await rejects(previewOrder(moved, NOON), "OUT_OF_AREA");
    await rejects(placeOrder(moved, { confirmation_id }, NOON), "OUT_OF_AREA");
    expect((await addToCart(moved, { dish_id: "D0001", quantity: 0, mode: "set" }, NOON)).items).toHaveLength(0);
  });
});

describe("allergies beyond the profile", () => {
  it("applies what the user said in the chat to search, cart and order", async () => {
    const a = await actor({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 1000 });
    const chat = withStatedRules(a, ["hi", "I'm allergic to soy, show me chinese food"]);
    const found = await searchRestaurants(chat, { cuisine: "Chinese" }, NOON);
    expect(found).toMatchObject({ total_matches: 0, hidden_for_safety: { count: expect.any(Number) } });
    expect(found.closest_options!.reason).toMatch(/Chinese dishes exist.*soy/);
    const soy = (await searchRestaurants(a, { cuisine: "Chinese" }, NOON)).restaurants[0].top_dishes[0].dish_id;
    await rejects(addToCart(chat, { dish_id: soy }, NOON), "ALLERGEN_CONFLICT");
    await addToCart(a, { dish_id: soy }, NOON); // it was in the cart before they said so
    await rejects(previewOrder(chat, NOON), "ALLERGEN_CONFLICT");
    expect(a.profile.allergens).toEqual([]);
  });

  it("warns on every result when the menu data can't check an allergy", async () => {
    const a = await actor({ diet: "veg", allergens: ["sesame"], city: "Bengaluru", budget: 1000 });
    expect((await searchRestaurants(a, { query: "dosa" }, NOON)).allergy_warning).toMatch(/sesame/);
    await addToCart(a, { dish_id: "D0001" }, NOON);
    expect((await previewOrder(a, NOON)).allergy_warning).toMatch(/sesame/);
  });
});

describe("confirmation flow", () => {
  it("place_order never succeeds without a valid preview from this user", async () => {
    const a = await actor({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 });
    const b = await actor({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 });
    await addToCart(a, { dish_id: "D0001" }, NOON);
    await rejects(placeOrder(a, { confirmation_id: "" }, NOON), "CONFIRMATION_REQUIRED");
    await rejects(placeOrder(a, { confirmation_id: "cnf_madeup" }, NOON), "CONFIRMATION_INVALID");

    const p = await previewOrder(a, NOON);
    expect(p.confirmation_id).toMatch(/^cnf_/);
    // Another user can't use it, even with their own identical cart.
    await addToCart(b, { dish_id: "D0001" }, NOON);
    await rejects(placeOrder(b, { confirmation_id: p.confirmation_id }, NOON), "CONFIRMATION_INVALID");

    const o = await placeOrder(a, { confirmation_id: p.confirmation_id }, later(NOON, 5));
    expect(o.status).toBe("PLACED");
    expect(o.total).toBe(343);
    expect((await viewCart(a, NOON)).items).toHaveLength(0);
    // Single use
    await rejects(placeOrder(a, { confirmation_id: p.confirmation_id }, later(NOON, 6)), "CONFIRMATION_USED");
  });

  it("rejects expired ids and ids whose cart changed after preview", async () => {
    const a = await actor({ diet: "veg", allergens: [], city: "Bengaluru", budget: 2000 });
    await addToCart(a, { dish_id: "D0001" }, NOON);
    const p1 = await previewOrder(a, NOON);
    await rejects(placeOrder(a, { confirmation_id: p1.confirmation_id }, later(NOON, 11 * 60)), "CONFIRMATION_EXPIRED");

    const p2 = await previewOrder(a, NOON);
    await addToCart(a, { dish_id: "D0001", quantity: 2, mode: "set" }, NOON);
    await rejects(placeOrder(a, { confirmation_id: p2.confirmation_id }, NOON), "CART_CHANGED");
  });

  it("asks again above ₹2,000 and above the user's budget", async () => {
    const a = await actor({ diet: "veg", allergens: [], city: "Bengaluru", budget: 400 });
    await addToCart(a, { dish_id: "D0001", quantity: 7, mode: "set" }, NOON); // 7 × 343 = 2401
    const p = await previewOrder(a, NOON);
    expect(p).toMatchObject({ total: 2401, high_value: true, over_budget: true });
    expect(p.requires).toEqual({ acknowledge_high_value: true, acknowledge_over_budget: true });

    // Agreeing on the very first call doesn't count: nobody has been asked yet.
    const both = { confirmation_id: p.confirmation_id, acknowledge_high_value: true, acknowledge_over_budget: true };
    const e = await rejects(placeOrder(a, both, NOON), "HIGH_VALUE_ACK_REQUIRED");
    expect(e.details.missing_acknowledgements).toEqual(["acknowledge_high_value", "acknowledge_over_budget"]);
    await rejects(
      placeOrder(a, { confirmation_id: p.confirmation_id, acknowledge_high_value: true }, NOON),
      "OVER_BUDGET_ACK_REQUIRED",
    );
    const o = await placeOrder(
      a,
      { confirmation_id: p.confirmation_id, acknowledge_high_value: true, acknowledge_over_budget: true },
      NOON,
    );
    expect(o.total).toBe(2401);
  });

  it("can't preview an empty cart or a cart whose restaurant has since closed", async () => {
    const a = await actor({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 });
    await rejects(previewOrder(a, NOON), "CART_EMPTY");
    await addToCart(a, { dish_id: "D0001" }, NOON);
    await rejects(previewOrder(a, LATE), "RESTAURANT_CLOSED");
  });

  it("a valid preview still can't be placed once the restaurant has closed", async () => {
    const a = await actor({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 });
    await addToCart(a, { dish_id: "D0001" }, NOON);
    const p = await previewOrder(a, new Date("2026-12-21T17:25:00Z")); // 22:55 IST, open
    await rejects(placeOrder(a, { confirmation_id: p.confirmation_id }, new Date("2026-12-21T17:31:00Z")), "RESTAURANT_CLOSED"); // 23:01
  });

  it("re-checks the cart against the profile at preview time", async () => {
    const a = await actor({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 1000 });
    await addToCart(a, { dish_id: "D0002" }, NOON); // chicken
    a.profile = { ...a.profile, diet: "veg" }; // user switched to veg after adding
    await rejects(previewOrder(a, NOON), "DIET_CONFLICT");
  });
});

describe("lifecycle simulator, tracking, cancel", () => {
  it("moves through every status and only cancels before pickup", async () => {
    process.env.SIM_SECONDS_PER_MINUTE = "4";
    const a = await actor({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 });
    await addToCart(a, { dish_id: "D0001" }, NOON);
    const o = await placeOrder(a, { confirmation_id: (await previewOrder(a, NOON)).confirmation_id }, NOON);

    const at = (s: number) => trackOrder(a, o.order_id, later(NOON, s)).then((t) => t.status);
    expect(await at(1)).toBe("PLACED");
    expect(await at(20)).toBe("ACCEPTED");
    expect(await at(50)).toBe("PREPARING");
    const out = 45 + 10 * 4; // prep 10 min × 4 s
    expect(await at(out + 1)).toBe("OUT_FOR_DELIVERY");
    expect(await at(out + o.eta_minutes * 4)).toBe("DELIVERED");
    expect((await trackOrder(a, undefined, later(NOON, 1))).order_id).toBe(o.order_id); // latest by default

    await rejects(cancelOrder(a, o.order_id, later(NOON, out + 1)), "CANNOT_CANCEL");
  });

  it("cancels an early order and freezes it", async () => {
    const a = await actor({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 });
    await addToCart(a, { dish_id: "D0005" }, NOON);
    const o = await placeOrder(a, { confirmation_id: (await previewOrder(a, NOON)).confirmation_id }, NOON);
    const c = await cancelOrder(a, o.order_id, later(NOON, 30));
    expect(c.status).toBe("CANCELLED");
    expect((await trackOrder(a, o.order_id, later(NOON, 9999))).status).toBe("CANCELLED");
    await rejects(cancelOrder(a, o.order_id, later(NOON, 31)), "CANNOT_CANCEL");
  });

  it("never exposes another user's order", async () => {
    const a = await actor({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 });
    const b = await actor({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 });
    await addToCart(a, { dish_id: "D0001" }, NOON);
    const o = await placeOrder(a, { confirmation_id: (await previewOrder(a, NOON)).confirmation_id }, NOON);
    await rejects(trackOrder(b, o.order_id, NOON), "NOT_FOUND");
    await rejects(cancelOrder(b, o.order_id, NOON), "NOT_FOUND");
  });
});

it("names the dishes a profile change made off-limits, in the wording the app looks for", async () => {
  const a = await actor({ diet: "veg", city: "Bengaluru", budget: 5000 });
  await addToCart(a, { dish_id: "D0001" }, NOON);
  expect(brokenItems(await viewCart(a, NOON))).toEqual([]);
  const jain = { ...a, profile: { ...a.profile, diet: "jain" as const } };
  expect(brokenItems(await viewCart(jain, NOON)).map((i) => i.dish_id)).toEqual(["D0001"]);
});

it("gives the app each dish's own rating and its restaurant's cuisine, and skips unknown dishes", async () => {
  const facts = await dishFacts(["D0001", "D0001", "nope"]);
  expect(facts).toEqual({ D0001: { rating: expect.any(Number), cuisine: expect.any(String) } });
});

describe("your usual", () => {
  it("is the most repeated order, ignores cancelled ones, and is re-checked against the profile", async () => {
    const a = await actor({ diet: "veg", city: "Bengaluru", budget: 5000 });
    expect(await usualFor(a, NOON)).toBeNull();
    const order = async (dish: string, quantity: number, at: Date) => {
      await addToCart(a, { dish_id: dish, quantity }, at);
      return placeOrder(a, { confirmation_id: (await previewOrder(a, at)).confirmation_id }, at);
    };
    await order("D0001", 2, NOON);
    await order("D0001", 2, later(NOON, 10));
    await order("D0005", 1, later(NOON, 20));
    for (const s of [30, 40, 50]) await cancelOrder(a, (await order("D0010", 1, later(NOON, s))).order_id, later(NOON, s + 1));

    expect(await usualFor(a, NOON)).toMatchObject({ times: 2, available: true, items: [{ dish_id: "D0001", quantity: 2 }], total: expect.any(Number) });
    // D0001 isn't Jain-friendly, so switching to Jain makes the usual unavailable.
    const jain = { ...a, profile: { ...a.profile, diet: "jain" as const } };
    expect(await usualFor(jain, NOON)).toMatchObject({ available: false, unavailable_reason: expect.any(String) });
    expect(await usualFor(a, LATE)).toMatchObject({ available: false, unavailable_reason: expect.stringContaining("closed") });
  });
});
