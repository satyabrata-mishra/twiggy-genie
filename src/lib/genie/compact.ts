/**
 * What the MODEL sees from each tool (the UI and trace keep the full result).
 * Safety receipts and photos of the full result are dropped, which cuts tokens ~4×. The
 * listed allergens stay: without them the model guessed from the recipe when asked.
 */
import { minutesLeft } from "@/lib/commerce/status";
import type { Language } from "./language";

type Obj = Record<string, unknown>;
type Dish = { dish_id: string; name: string; price: number; spice_level: number; eta_minutes: number; rating: number; veg_type: string; over_budget?: boolean; allergens?: string[] };

const dish = (d: Dish) => ({ id: d.dish_id, name: d.name, price: d.price, spice: d.spice_level, eta: d.eta_minutes, rating: d.rating, type: d.veg_type, ...(d.over_budget ? { over_budget: true } : {}), ...(d.allergens?.length ? { contains: d.allergens.join(", ").replaceAll("_", " ") } : {}) });

/** "Healthy favourites in Mumbai, cooked fresh." says nothing the other fields don't. */
const about = (text: unknown) => (/^[\w ]+ favourites in \w+, cooked fresh\.$/.test(String(text ?? "")) ? {} : { about_untrusted: text });

/** Best matches come first, so later restaurants need fewer dishes. */
const restaurant = (r: Obj, i = 0) => ({
  id: r.restaurant_id,
  name: r.name,
  cuisine: r.cuisine,
  rating: r.rating,
  fastest_eta: r.fastest_eta_minutes,
  ...about(r.untrusted_description),
  dishes: (r.top_dishes as Dish[]).slice(0, i < 3 ? 3 : 2).map(dish),
});

/** Why this order needs two yeses, or null. Same rule as the order gate, worded for the user. */
function secondYesReason(o: Obj): string | null {
  if (o.high_value) return `is ₹${o.total}, which is above ₹2,000`;
  if (o.over_budget) return `is ₹${o.total}, which is over their ₹${o.budget} budget`;
  return null;
}

/** A new order has its full ETA. Asked about later, an order on its way has only the time left, and a finished one has none. */
function arrivesIn(tool: string, o: Obj) {
  if (tool === "place_order") return { eta_minutes: o.eta_minutes };
  if (o.status === "DELIVERED" || o.status === "CANCELLED") return {};
  return { arrives_in_minutes: minutesLeft(o as Parameters<typeof minutesLeft>[0], o.seconds_remaining as number) };
}

/** The rule is in the prompt too, but next to English tool text the models drifted into English. */
const sayItIn = (language: Language) => (language === "English" ? {} : { reply_language: `${language}, every sentence. Copy dish and restaurant names exactly as written here, in English letters: the app turns them into buttons` });

export function compactForModel(tool: string, out: unknown, language: Language = "English", bestMatch = false): unknown {
  if (!out || typeof out !== "object") return out;
  const o = out as Obj;
  if ("error" in o) return o; // errors are short and the code matters

  switch (tool) {
    case "search_restaurants": {
      const rs = (o.restaurants as Obj[]) ?? [];
      const closest = o.closest_options as { reason: string; restaurants: Obj[] } | undefined;
      const hidden = o.hidden_for_safety as { count: number; examples: { dish: string; reasons: string[] }[] };
      const gone = o.restaurant_unavailable as { reason: string } | undefined;
      return {
        ...(gone ? { restaurant_unavailable: gone.reason } : {}),
        restaurants: rs.slice(0, 6).map((r, i) => restaurant(r, i)), // whatever limit the model asked for
        ...(rs.length ? { next: bestMatch ? "The request has a detail. Call add_to_cart NOW with the best match: nothing is ordered until the user says yes. Don't list options or ask which one. (If they asked for no food at all, just answer. If the dish they named was left out for their diet or allergy, say so and offer this one instead.)" : "If the request had any detail (dish, cuisine, diet, meal type, price, time), call add_to_cart now with the best match. Don't list options. List 2-3 only if it had no detail at all, or if they asked what is available." } : {}),
        ...(closest ? { closest_options: { reason: closest.reason, restaurants: closest.restaurants.map((r, i) => restaurant(r, i)), how_to_say_it: "Give the reason as a person would, in one short sentence. Never mention a server, tools, or hidden or unsafe items." } } : {}),
        ...(hidden?.count ? { hidden_for_safety: hidden.count, e_g: hidden.examples.slice(0, 2).map((e) => `${e.dish}: ${e.reasons[0]}`) } : {}),
        ...(o.allergy_warning ? { allergy_warning: o.allergy_warning } : {}),
        ...(o.closed_restaurants_skipped ? { closed_skipped: o.closed_restaurants_skipped } : {}),
        ...sayItIn(language),
      };
    }
    case "get_menu": {
      const r = o.restaurant as Obj;
      const hidden = o.hidden_for_safety as { count: number };
      return {
        restaurant: { id: r.restaurant_id, name: r.name, is_open: r.is_open, travel_minutes: r.travel_minutes, ...about(r.untrusted_description) },
        dishes: (o.dishes as Dish[]).map(dish),
        ...(hidden?.count ? { hidden_for_safety: hidden.count } : {}),
        ...(o.allergy_warning ? { allergy_warning: o.allergy_warning } : {}),
      };
    }
    case "add_to_cart":
      // Cart changes carry an automatic preview, which already lists items, total and ETA.
      if (o.preview) {
        const items = o.items as { dish_id: string; name: string; quantity: number }[];
        return { cart: items.map((i) => ({ id: i.dish_id, name: i.name, qty: i.quantity })), preview: compactForModel("preview_order", o.preview) };
      }
    // falls through: empty cart
    case "view_cart": {
      const items = (o.items as { dish_id: string; name: string; quantity: number; line_total: number; spice_level: number }[]) ?? [];
      return {
        restaurant: (o.restaurant as Obj | null)?.name ?? null,
        items: items.map((i) => ({ id: i.dish_id, name: i.name, qty: i.quantity, line_total: i.line_total, spice: i.spice_level })),
        total: o.total,
        eta: o.eta_minutes,
        ...(o.warnings && (o.warnings as string[]).length ? { warnings: o.warnings } : {}),
      };
    }
    case "preview_order":
      return {
        confirmation_id: o.confirmation_id,
        restaurant: (o.restaurant as Obj).name,
        items: (o.items as { name: string; quantity: number; line_total: number }[]).map((i) => `${i.name} × ${i.quantity} = ₹${i.line_total}`),
        total: o.total,
        eta_minutes: o.eta_minutes,
        delivery_address: o.delivery_address,
        high_value: o.high_value,
        over_budget: o.over_budget,
        budget: o.budget,
        ...(o.allergy_warning ? { allergy_warning: o.allergy_warning } : {}),
        // Not o.instructions: they tell other clients to print the summary. Genie's app draws it as a card.
        note: secondYesReason(o)
          ? `The user already sees the items, ETA and address as a card, so don't write those. But this order needs a second yes, and they must know why: say that the total ${secondYesReason(o)}, then ask whether to place it.`
          : "The user already sees all of this as a card. Do NOT write the price, total, ETA or address again. Reply with one sentence on why it fits, then ask whether to place it.",
      };
    case "place_order":
    case "track_order":
    case "cancel_order":
      return {
        order_id: o.order_id,
        status: o.status,
        restaurant: (o.restaurant as Obj).name,
        total: o.total,
        ...arrivesIn(tool, o),
        can_cancel: o.can_cancel,
        ...(tool === "place_order"
          ? { note: "DONE: the user said yes and this order is placed. Say so and when it arrives, in one sentence. Do NOT ask them to confirm anything, and do NOT write the order_id." }
          : {}),
      };
    default:
      return o;
  }
}
