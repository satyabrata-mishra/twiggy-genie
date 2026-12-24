import { dishNamesIn, getMenu, searchRestaurants, type Actor, type CartView } from "@/lib/commerce";
import { withoutSize } from "./dishes";

/**
 * "Swap it for something less spicy", worked out in code. A model once offered the same dish,
 * just as spicy, from a dearer restaurant. Code finds the dishes that really are different and
 * milder (or cheaper), looking at the cart's own restaurant first. The model only picks one.
 */
export type SwapOption = { dish_id: string; name: string; price: number; spice_level: number; restaurant: string };
export type Swap = {
  old: { dish_id: string; name: string; quantity: number };
  wish: string;
  /** Best first. Any of these may be added, nothing else. */
  options: SwapOption[];
  /** The options are from another restaurant, so the cart has to be replaced. */
  elsewhere: boolean;
};

const MILDER = /\b(?:less (?:spicy|spice|hot)|milder|mild|not (?:so|that|as|too) (?:spicy|hot)|too (?:spicy|hot)|kam (?:teekha|tikha|spicy|mirch))\b/i;
const CHEAPER = /\b(?:cheaper|less expensive|too expensive|sasta|saste)\b/i;
const SWAPS = /\b(?:swap|replace|change|switch|exchange|instead|badal\w*|too (?:spicy|hot|expensive))\b|^(?:something |anything |kuch )?(?:milder|less (?:spicy|expensive)|cheaper|kam (?:teekha|tikha)|sasta)\b/i;
const ADDS = /\b(?:add|also|as well|along with)\b/i;

export async function planSwap(actor: Actor, cart: CartView, said: string): Promise<Swap | null> {
  const [milder, cheaper] = [MILDER.test(said), CHEAPER.test(said)];
  if (!cart.items.length || !cart.restaurant || !(milder || cheaper) || !SWAPS.test(said) || ADDS.test(said)) return null;

  const base = (name: string) => withoutSize(name).toLowerCase();
  const named = (await dishNamesIn(said)).map((n) => n.toLowerCase());
  const target = cart.items.filter((i) => named.includes(base(i.name)));
  if (named.some((n) => !cart.items.some((i) => base(i.name).includes(n)))) return null; // they said which dish they want
  if (cart.items.length > 1 && target.length !== 1) return null; // which one to swap is a question for the user
  const old = target[0] ?? cart.items[0];

  type Dish = { dish_id: string; name: string; price: number; spice_level: number; rating: number; veg_type: string };
  const fits = (d: Dish) => (!milder || base(d.name) !== base(old.name)) && d.dish_id !== old.dish_id && (!milder || d.spice_level < old.spice_level) && (!cheaper || d.price < old.unit_price);
  // Close to what they had: the same veg type, no big jump in price, then the best rated.
  const rank = (d: Dish) => (cheaper && base(d.name) !== base(old.name) ? 4 : 0) + (d.veg_type === old.veg_type ? 0 : 2) + (d.price <= old.unit_price * 1.2 ? 0 : 1);
  const best = <T extends Dish>(ds: T[]) => ds.filter(fits).sort((a, b) => rank(a) - rank(b) || b.rating - a.rating);
  const sameDish = <T extends Dish>(ds: T[]) => ds.filter((d) => base(d.name) === base(old.name));
  const view = (d: Dish, restaurant: string): SwapOption => ({ dish_id: d.dish_id, name: d.name, price: d.price, spice_level: d.spice_level, restaurant });
  const plan = { old: { dish_id: old.dish_id, name: old.name, quantity: old.quantity }, wish: [milder && "milder", cheaper && "cheaper"].filter(Boolean).join(" and ") };

  const menu = await getMenu(actor, cart.restaurant.restaurant_id);
  const here = menu.restaurant.is_open && menu.restaurant.in_your_city ? best(menu.dishes) : [];
  const away = async (filters: { query?: string; cuisine?: string }) => {
    const found = await searchRestaurants(actor, { ...filters, limit: 25, ...(milder ? { spice_max: old.spice_level - 1 } : {}), ...(cheaper ? { max_price: old.unit_price - 1 } : {}) });
    return best(found.restaurants.flatMap((r) => r.top_dishes.map((d) => ({ ...d, restaurant: r.name }))));
  };

  // "Cheaper" with nothing else said means the same dish for less, if anyone sells it. Search shows only a
  // restaurant's top dishes, so it has to be asked for by name: chicken biryani once became mutton.
  if (cheaper && !milder) {
    const same = sameDish(here);
    if (same.length) return { ...plan, elsewhere: false, options: same.map((d) => view(d, menu.restaurant.name)) };
    const others = cart.items.length > 1 ? [] : sameDish(await away({ query: withoutSize(old.name) }));
    if (others.length) return { ...plan, elsewhere: true, options: others.map((d) => view(d, d.restaurant)) };
  }
  // Other dishes would have to leave the cart too, so then only this restaurant will do.
  if (here.length || cart.items.length > 1) return { ...plan, elsewhere: false, options: here.map((d) => view(d, menu.restaurant.name)) };

  return { ...plan, elsewhere: true, options: (await away({ cuisine: menu.restaurant.cuisine })).map((d) => view(d, d.restaurant)) };
}

const SHOWN = 5;
/** The first few, one size of each dish. */
function shortlist(options: SwapOption[]): string {
  const seen = new Set<string>();
  const some = options.filter((o) => !seen.has(withoutSize(o.name)) && seen.add(withoutSize(o.name))).slice(0, SHOWN);
  return some.map((o) => `${o.name} (${o.dish_id}, ₹${o.price}, spice ${o.spice_level}, ${o.restaurant})`).join("; ");
}

/** For the prompt: with the choices already here, the model needs no search. */
export function swapLine(s: Swap): string {
  if (!s.options.length) return `They want ${s.old.name} swapped for something ${s.wish}, but there is no such dish they can have. Say so, keep the cart as it is, and offer nothing you haven't seen.`;
  return `They want ${s.old.name} swapped for something ${s.wish}. Dishes that fit: ${shortlist(s.options)}. Don't search. Pick the one most like ${s.old.name} (a curry for a curry, rice for rice) and call add_to_cart once with its id. Code keeps the quantity and takes ${s.old.name} out. Then say what replaced what.`;
}

export const swapRefusal = (s: Swap) =>
  s.options.length ? `That dish doesn't fit: the user wants a ${s.wish} dish instead of ${s.old.name}. Use one of these: ${shortlist(s.options)}.` : `Nothing ${s.wish} than ${s.old.name} is available for this user. Leave the cart as it is and tell them.`;
