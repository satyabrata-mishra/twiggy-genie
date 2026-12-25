import { getDb } from "@/lib/db";
import { dishes, restaurants, type Dish, type Restaurant } from "@/lib/db/schema";
import { checkDish, distanceKm, openState, safetyReceipt, travelMinutes, uncheckedNote, hoursWarning, type Violation } from "@/lib/kernel";
import { CommerceError } from "./errors";
import { forQuery, locationOf, policyOf, type Actor } from "./context";

// ---------- In-process catalogue cache, reread every minute so a closed restaurant or a new price is noticed ----------

type Catalogue = {
  restaurants: Map<string, Restaurant>;
  dishes: Map<string, Dish>;
  dishesByRestaurant: Map<string, Dish[]>;
};
const g = globalThis as unknown as { __twiggyCatalogue?: Promise<Catalogue>; __twiggyCatalogueAt?: number };
const CATALOGUE_TTL_MS = 60_000;
const RETRY_MS = 5_000; // after a failed reread

export function loadCatalogue(): Promise<Catalogue> {
  if (!g.__twiggyCatalogue || Date.now() - (g.__twiggyCatalogueAt ?? 0) > CATALOGUE_TTL_MS) {
    const old = g.__twiggyCatalogue;
    g.__twiggyCatalogueAt = Date.now();
    g.__twiggyCatalogue = (async () => {
      const db = await getDb();
      const [rs, ds] = await Promise.all([db.select().from(restaurants), db.select().from(dishes)]);
      const byR = new Map<string, Dish[]>();
      for (const d of ds.sort((a, b) => a.id.localeCompare(b.id))) {
        const list = byR.get(d.restaurantId) ?? [];
        list.push(d);
        byR.set(d.restaurantId, list);
      }
      return {
        restaurants: new Map(rs.map((r) => [r.id, r])),
        dishes: new Map(ds.map((d) => [d.id, d])),
        dishesByRestaurant: byR,
      };
    })().catch((e) => {
      g.__twiggyCatalogueAt = Date.now() - CATALOGUE_TTL_MS + RETRY_MS;
      g.__twiggyCatalogue = old; // a database hiccup shouldn't empty the menus
      if (old) return old;
      throw e;
    });
  }
  return g.__twiggyCatalogue;
}

export async function getRestaurant(id: string): Promise<Restaurant> {
  const r = (await loadCatalogue()).restaurants.get(id.trim().toUpperCase());
  if (!r) throw new CommerceError("NOT_FOUND", `No restaurant with id ${id}.`);
  return r;
}

export async function getDish(id: string): Promise<Dish> {
  const d = (await loadCatalogue()).dishes.get(id.trim().toUpperCase());
  if (!d) throw new CommerceError("NOT_FOUND", `No dish with id ${id}.`);
  return d;
}

/** Fresh read of open state (is_open can't change at runtime, hours can). */
export function restaurantOpen(r: Restaurant, now = new Date()) {
  return openState(r, now);
}

// ---------- Text matching ----------

// Words that carry no dish/cuisine meaning here. Diet and allergen words are
// dropped too: those constraints come from the profile and the kernel, not text.
const STOPWORDS = new Set(
  (
    "i me my we us want wanna need get give order some something anything a an the food foods dish dishes " +
    "meal meals please from with and or for to of under below less than within in at any near nearby " +
    "restaurant restaurants place good nice best that which is are can you it its quick fast minute minutes " +
    "min mins rs inr rupee rupees lunch dinner breakfast brunch snack snacks tonight today now office party " +
    "veg vegetarian nonveg non jain egg eggetarian vegan allergy allergic free kuch chahiye mujhe khana " +
    "peanut nut nuts dairy gluten soy shellfish cheap filling evening late night rain rainy weather heat cold comfort this that have " +
    // Hinglish
    "hai hain ho ke ka ki ko liye aur bhi se wala wali do kar karo dena dijiye jaldi sasta acha accha bhook lagi thoda andar aaj"
  ).split(" "),
);
const NEGATIONS = new Set(["no", "not", "without", "avoid", "except", "nahi", "bina"]);
const SPICY = new Set(["spicy", "hot", "teekha", "tikha", "fiery", "chatpata"]);
const LESS = new Set(["less", "kam"]);
const MILD = new Set(["mild", "bland", "light", "halka", "halki"]);

export type ParsedQuery = { tokens: string[]; spiceMin?: number; spiceMax?: number };

/** Turn free text into dish/cuisine search terms plus an optional spice hint. */
export function parseQuery(q: string | undefined): ParsedQuery {
  const out: ParsedQuery = { tokens: [] };
  const words = (q ?? "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if ((LESS.has(w) || NEGATIONS.has(w)) && SPICY.has(words[i + 1] ?? "")) {
      out.spiceMax = 2; // "less spicy", "not spicy"
      i++;
      continue;
    }
    if (NEGATIONS.has(w)) {
      i++; // "no peanuts", "without onion": the next word is an exclusion, not a search term
      continue;
    }
    if (w.length < 2 || /^\d+$/.test(w)) continue; // "I'm" → "i","m"; prices like 300
    if (SPICY.has(w)) out.spiceMin = 4;
    else if (MILD.has(w)) out.spiceMax = 2;
    else if (!STOPWORDS.has(w)) out.tokens.push(w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
  }
  return out;
}

function matchesTokens(tokens: string[], dish: Dish, r: Restaurant, any = false): boolean {
  if (!tokens.length) return true;
  const hay = `${dish.name} ${r.cuisine} ${r.name}`.toLowerCase();
  return any ? tokens.some((t) => hay.includes(t)) : tokens.every((t) => hay.includes(t));
}

/**
 * "pav bhaji, rasmalai" asks for two dishes, and no dish has all of those words. Models don't
 * always separate them, so without a comma or an "and", look for whole dish names in the words.
 */
async function dishesAskedFor(query = ""): Promise<string[]> {
  const parts = query.split(/[,;/&+\n]|\b(?:and|or|aur|ya)\b/i).map((p) => p.trim()).filter((p) => parseQuery(p).tokens.length);
  return parts.length === 1 ? dishNamesIn(query) : parts;
}

/** Dishes on our menus, in any city, whose whole name is in the text. */
export async function dishNamesIn(text: string): Promise<string[]> {
  const words = new Set(parseQuery(text).tokens);
  const names = new Set([...(await loadCatalogue()).dishes.values()].map((d) => d.name.replace(/ \([^)]*\)$/, "")));
  return [...names].filter((n) => {
    const t = parseQuery(n).tokens;
    return t.length > 0 && t.every((w) => words.has(w));
  });
}

type NamedRestaurant = { name: string; rest: string; id?: string; unavailable?: string };

/**
 * Did the user name a restaurant ("Spice House 7")? Word search can't tell: it drops the number
 * and offers any place that shares a word, so someone could get another restaurant unannounced.
 */
export async function findNamedRestaurant(query: string | undefined, city: string, now = new Date()): Promise<NamedRestaurant | null> {
  const q = (query ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!q) return null;
  const all = [...(await loadCatalogue()).restaurants.values()];
  const baseOf = (r: Restaurant) => r.name.replace(/ \d+$/, "");
  for (const base of new Set(all.map(baseOf))) {
    const m = new RegExp(`\\b${base.toLowerCase()}\\b(?: (\\d+)\\b)?`).exec(q);
    if (!m) continue;
    const name = m[1] ? `${base} ${m[1]}` : base;
    const rest = `${q.slice(0, m.index)} ${q.slice(m.index + m[0].length)}`.trim();
    const same = all.filter((r) => (m[1] ? r.name === name : baseOf(r) === base));
    const here = same.filter((r) => r.city === city);
    if (!here.length) {
      const where = same.length ? `${name} is in ${[...new Set(same.map((r) => r.city))].join(" and ")} and doesn't deliver to ${city}.` : `There is no restaurant called ${name} on Twiggy.`;
      return { name, rest, unavailable: where };
    }
    if (!m[1]) return null; // "Dosa House" without a number: the ordinary word search finds them all
    const open = restaurantOpen(here[0], now);
    return { name, rest, id: here[0].id, ...(open.open ? {} : { unavailable: `${name} is closed right now.` }) };
  }
  return null;
}

// ---------- Shapes returned to clients ----------

export type DishView = {
  dish_id: string;
  name: string;
  price: number;
  /** One of this dish already costs more than the user's budget for a whole order. */
  over_budget: boolean;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  rating: number;
  prep_minutes: number;
  eta_minutes: number;
  safe_because: string[];
};

export function dishView(actor: Actor, d: Dish, travel: number): DishView {
  return {
    dish_id: d.id,
    name: d.name,
    price: d.price,
    over_budget: d.price > actor.profile.budget,
    veg_type: d.vegType,
    jain_friendly: d.jainFriendly,
    spice_level: d.spiceLevel,
    allergens: d.allergens,
    rating: d.rating,
    prep_minutes: d.prepMinutes,
    eta_minutes: d.prepMinutes + travel,
    safe_because: safetyReceipt(policyOf(actor), d),
  };
}

export type DishFacts = { rating: number; cuisine: string };

/** What helps a person choose. For the app only: cart and order results stay as the MCP contract has them. */
export async function dishFacts(ids: string[]): Promise<Record<string, DishFacts>> {
  const cat = await loadCatalogue();
  return Object.fromEntries(
    [...new Set(ids)].flatMap((id) => {
      const d = cat.dishes.get(id);
      return d ? [[id, { rating: d.rating, cuisine: cat.restaurants.get(d.restaurantId)!.cuisine }]] : [];
    }),
  );
}

/** Set when the clock is outside the hours the restaurant posts. */
export function hoursNote(r: Restaurant, now: Date): { hours_warning?: string } {
  const note = hoursWarning(r, now);
  return note ? { hours_warning: note } : {};
}

/** Set when the user has an allergy our menu data can't check. */
function allergyWarning(actor: Actor): { allergy_warning?: string } {
  const note = uncheckedNote(actor.profile.allergens);
  return note ? { allergy_warning: note } : {};
}

const reasonsOf = (v: Violation[]) => v.map((x) => x.message);

// ---------- search_restaurants ----------

type SearchHit = {
  hours_warning?: string;
  restaurant_id: string;
  name: string;
  cuisine: string;
  rating: number;
  price_band: number;
  is_open: boolean;
  closed_reason?: string;
  distance_km: number;
  travel_minutes: number;
  fastest_eta_minutes: number;
  cheapest_price: number;
  untrusted_description: string;
  matching_dish_count: number;
  top_dishes: DishView[];
  _score: number;
};

export type SearchFilters = {
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  spice_min?: number;
  spice_max?: number;
  include_closed?: boolean;
  sort?: "relevance" | "rating" | "eta" | "price";
  limit?: number;
};

type SearchResult = Awaited<ReturnType<typeof runSearch>> & {
  closest_options?: { reason: string; restaurants: Omit<SearchHit, "_score">[] };
  restaurant_unavailable?: { name: string; reason: string };
};

/**
 * Strict search first. When nothing matches, don't leave the agent empty-handed (it
 * would guess): return the closest SAFE options and say what had to give.
 */
export async function searchRestaurants(actor: Actor, f: SearchFilters, now = new Date()): Promise<SearchResult> {
  actor = forQuery(actor, f.query);
  const named = await findNamedRestaurant(f.query, actor.profile.city, now);
  if (named?.unavailable && !(named.id && f.include_closed)) {
    // Never let another restaurant pass for the one they asked for.
    const others = await searchRestaurants(actor, { ...f, query: named.rest, limit: 3 }, now);
    const closest = others.total_matches > 0 ? others.restaurants : (others.closest_options?.restaurants ?? []);
    return {
      ...others,
      total_matches: 0,
      restaurants: [],
      restaurant_unavailable: { name: named.name, reason: named.unavailable },
      ...(closest.length
        ? { closest_options: { reason: `${named.unavailable} These are DIFFERENT restaurants. Tell the user that first, then let them choose. Don't add anything until they do.`, restaurants: closest } }
        : {}),
    };
  }
  if (named?.id) {
    const there = await runSearch(actor, { ...f, query: named.rest }, now, false, named.id);
    if (there.total_matches > 0) return there;
    const menu = await runSearch(actor, { include_closed: f.include_closed }, now, false, named.id);
    if (menu.total_matches > 0) {
      const reason = `${named.name} has nothing safe for this user that fits the other words and limits. These are its best-rated dishes they can have. Tell the user what differs.`;
      return { ...there, closest_options: { reason, restaurants: menu.restaurants } };
    }
  }

  let strict = await runSearch(actor, f, now);
  if (strict.total_matches > 0) return strict;

  const { query, veg_only, include_closed, max_price, max_eta_minutes, spice_min, spice_max, min_rating } = f;
  const base = { veg_only, include_closed, limit: 3 };
  const limits = { max_price, max_eta_minutes, spice_min, spice_max, min_rating };

  // Is the user's allergy or diet the real reason? Extra filters (agents often add some) drop
  // dishes before the safety check, so look again with the words alone. Without this, someone
  // allergic to shellfish was told "there's no prawn curry" instead of why it was left out.
  let because = "";
  let kind: string | undefined; // the cuisine of what they asked for
  if (strict.applied.query_terms.length) {
    const inWords = (q?: string) => runSearch(actor, { query: q, include_closed: true }, now);
    const words = await inWords(query);
    if (words.total_matches === 0 && words.hidden_for_safety.count > 0) {
      strict = { ...strict, hidden_for_safety: words.hidden_for_safety };
      const from = words.hidden_for_safety.examples[0].restaurant;
      kind = [...(await loadCatalogue()).restaurants.values()].find((r) => r.name === from && r.city === actor.profile.city)?.cuisine;
      because = `Dishes like this exist, but every one is unsafe for this user: ${words.hidden_for_safety.examples[0].reasons[0]} Tell the user that this is why, then offer these instead. `;
    } else if (words.total_matches === 0) {
      const each = await Promise.all((await dishesAskedFor(query)).map(async (name) => ({ name, ...(await inWords(name)) })));
      const unsafe = each.filter((p) => p.total_matches === 0 && p.hidden_for_safety.count > 0);
      const missing = each.filter((p) => p.total_matches === 0 && p.hidden_for_safety.count === 0);
      if (unsafe.length) {
        strict = {
          ...strict,
          hidden_for_safety: { count: unsafe.reduce((n, p) => n + p.hidden_for_safety.count, 0), examples: unsafe.flatMap((p) => p.hidden_for_safety.examples).slice(0, 5) },
        };
        because =
          unsafe.map((p) => `"${p.name}" exists, but every one is unsafe for this user: ${p.hidden_for_safety.examples[0].reasons[0]} `).join("") +
          missing.map((p) => `No dish matches "${p.name}" in ${actor.profile.city}. `).join("") +
          "Tell the user the reason for each, then offer these instead. ";
      }
    }
  }
  if (!strict.applied.query_terms.length && f.cuisine) {
    // Only a cuisine was asked for: "Chinese" with a soy allergy.
    const whole = await runSearch(actor, { cuisine: f.cuisine, include_closed: true }, now);
    if (whole.total_matches === 0 && whole.hidden_for_safety.count > 0) {
      strict = { ...strict, hidden_for_safety: whole.hidden_for_safety };
      because = `${f.cuisine} dishes exist, but every one is unsafe for this user, for example: ${whole.hidden_for_safety.examples[0].reasons[0]} Tell the user that this is why, then offer these instead. `;
    }
  }
  const attempts: { reason: string; filters: SearchFilters; any?: boolean }[] = [
    { reason: "These match the words but miss at least one limit (price, ETA, spice, rating or cuisine). Tell the user which.", filters: { ...base, query } },
    { reason: "No safe, open dish matches all the words. These match some of them.", filters: { ...base, ...limits, query }, any: true },
    // Someone who can't have peanut chikki wants another sweet, not a curry.
    ...(kind ? [{ reason: `No safe dish matches the words. These are other ${kind} dishes the user can have.`, filters: { ...base, ...limits, cuisine: kind } }] : []),
    { reason: "Nothing similar is available. These are well-rated dishes the user can have.", filters: { ...base, ...limits } },
  ];
  for (const a of attempts) {
    const r = await runSearch(actor, a.filters, now, a.any, undefined, true);
    if (r.total_matches > 0) return { ...strict, closest_options: { reason: because + a.reason, restaurants: r.restaurants } };
  }
  return strict;
}

async function runSearch(actor: Actor, f: SearchFilters, now: Date, anyToken = false, onlyRestaurant?: string, suggesting = false) {
  const cat = await loadCatalogue();
  const parsed = parseQuery(f.query);
  const spiceMin = f.spice_min ?? parsed.spiceMin;
  const spiceMax = f.spice_max ?? parsed.spiceMax;
  const policy = policyOf(actor);
  const loc = locationOf(actor);
  const limit = Math.min(Math.max(f.limit ?? 6, 1), 25);

  // Suggestions put what fits the budget first, and different dishes before sizes of the same one.
  const affordable = (price: number) => price <= (f.max_price ?? actor.profile.budget);
  const results: SearchHit[] = [];
  const blocked: { dish: string; restaurant: string; reasons: string[] }[] = [];
  let blockedCount = 0;
  let closedSkipped = 0;

  for (const r of cat.restaurants.values()) {
    if (r.city !== actor.profile.city) continue;
    if (onlyRestaurant && r.id !== onlyRestaurant) continue;
    if (f.cuisine && !r.cuisine.toLowerCase().includes(f.cuisine.toLowerCase())) continue;
    if (f.min_rating != null && r.rating < f.min_rating) continue;

    const travel = travelMinutes(r, loc);
    const candidates = (cat.dishesByRestaurant.get(r.id) ?? []).filter(
      (d) =>
        matchesTokens(parsed.tokens, d, r, anyToken) &&
        (!f.veg_only || d.vegType === "veg") &&
        (f.max_price == null || d.price <= f.max_price) &&
        (spiceMin == null || d.spiceLevel >= spiceMin) &&
        (spiceMax == null || d.spiceLevel <= spiceMax) &&
        (f.max_eta_minutes == null || d.prepMinutes + travel <= f.max_eta_minutes),
    );
    if (!candidates.length) continue;

    // Guardrail: unsafe dishes never reach the agent as orderable options.
    const safe: Dish[] = [];
    for (const d of candidates) {
      const v = checkDish(policy, d);
      if (v.allowed) safe.push(d);
      else {
        blockedCount++;
        if (blocked.length < 5) blocked.push({ dish: d.name, restaurant: r.name, reasons: reasonsOf(v.violations) });
      }
    }
    if (!safe.length) continue;

    const open = restaurantOpen(r, now);
    if (!open.open && !f.include_closed) {
      closedSkipped++;
      continue;
    }

    safe.sort((a, b) => b.rating - a.rating || a.price - b.price);
    if (suggesting) {
      safe.sort((a, b) => Number(affordable(b.price)) - Number(affordable(a.price)));
      const plain = (d: Dish) => d.name.replace(/ \([^)]*\)$/, "");
      const firsts = new Set(safe.filter((d, i) => safe.findIndex((x) => plain(x) === plain(d)) === i));
      safe.sort((a, b) => Number(affordable(b.price)) - Number(affordable(a.price)) || Number(firsts.has(b)) - Number(firsts.has(a)));
    }
    results.push({
      restaurant_id: r.id,
      name: r.name,
      cuisine: r.cuisine,
      rating: r.rating,
      price_band: r.priceBand,
      is_open: open.open,
      ...(open.open ? {} : { closed_reason: open.reason }),
      ...hoursNote(r, now),
      distance_km: distanceKm(r, loc),
      travel_minutes: travel,
      fastest_eta_minutes: Math.min(...safe.map((d) => d.prepMinutes)) + travel,
      cheapest_price: Math.min(...safe.map((d) => d.price)),
      untrusted_description: r.descriptionSafe,
      matching_dish_count: safe.length,
      top_dishes: safe.slice(0, 3).map((d) => dishView(actor, d, travel)),
      _score: safe[0].rating * 2 + r.rating - (Math.min(...safe.map((d) => d.prepMinutes)) + travel) / 30,
    });
  }

  const sorters: Record<string, (a: SearchHit, b: SearchHit) => number> = {
    relevance: (a, b) => Number(b.is_open) - Number(a.is_open) || b._score - a._score,
    rating: (a, b) => b.rating - a.rating,
    eta: (a, b) => a.fastest_eta_minutes - b.fastest_eta_minutes,
    price: (a, b) => a.cheapest_price - b.cheapest_price,
  };
  results.sort(sorters[f.sort ?? "relevance"]);
  if (suggesting) results.sort((a, b) => Number(affordable(b.cheapest_price)) - Number(affordable(a.cheapest_price)));

  return {
    city: actor.profile.city,
    applied: {
      diet: actor.profile.diet,
      allergens: actor.profile.allergens,
      query_terms: parsed.tokens,
      spice_min: spiceMin ?? null,
      spice_max: spiceMax ?? null,
    },
    total_matches: results.length,
    restaurants: results.slice(0, limit).map(({ _score, ...r }) => (void _score, r)),
    hidden_for_safety: { count: blockedCount, examples: blocked },
    ...allergyWarning(actor),
    closed_restaurants_skipped: closedSkipped,
  };
}

// ---------- get_menu ----------

export type MenuFilters = {
  query?: string;
  max_price?: number;
  spice_min?: number;
  spice_max?: number;
  veg_only?: boolean;
};

export async function getMenu(actor: Actor, restaurantId: string, f: MenuFilters = {}, now = new Date()) {
  actor = forQuery(actor, f.query);
  const r = await getRestaurant(restaurantId);
  const cat = await loadCatalogue();
  const policy = policyOf(actor);
  const loc = locationOf(actor);
  const travel = travelMinutes(r, loc);
  const parsed = parseQuery(f.query);
  const spiceMin = f.spice_min ?? parsed.spiceMin;
  const spiceMax = f.spice_max ?? parsed.spiceMax;

  const shown: DishView[] = [];
  const hidden: { dish: string; reasons: string[] }[] = [];
  for (const d of cat.dishesByRestaurant.get(r.id) ?? []) {
    if (
      !matchesTokens(parsed.tokens, d, r) ||
      (f.veg_only && d.vegType !== "veg") ||
      (f.max_price != null && d.price > f.max_price) ||
      (spiceMin != null && d.spiceLevel < spiceMin) ||
      (spiceMax != null && d.spiceLevel > spiceMax)
    )
      continue;
    const v = checkDish(policy, d);
    if (v.allowed) shown.push(dishView(actor, d, travel));
    else hidden.push({ dish: d.name, reasons: reasonsOf(v.violations) });
  }

  const open = restaurantOpen(r, now);
  return {
    restaurant: {
      restaurant_id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      rating: r.rating,
      open_hours: r.openHours,
      is_open: open.open,
      ...(open.open ? {} : { closed_reason: open.reason }),
      ...hoursNote(r, now),
      distance_km: distanceKm(r, loc),
      travel_minutes: travel,
      in_your_city: r.city === actor.profile.city,
      untrusted_description: r.descriptionSafe,
    },
    dishes: shown,
    hidden_for_safety: { count: hidden.length, examples: hidden.slice(0, 5) },
    ...allergyWarning(actor),
  };
}
