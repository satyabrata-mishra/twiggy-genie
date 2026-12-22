import { CITY_CENTRES, mealTime, type MealTime } from "@/lib/kernel";

/** Opening ideas for the empty chat. Every one is a request Genie can act on in one turn. */
const BY_MEAL: Record<MealTime, string[]> = {
  breakfast: ["A light breakfast under ₹300", "Something quick, in 30 minutes"],
  lunch: ["A filling lunch under ₹350", "Something spicy under ₹300 in 30 minutes"],
  "evening snack": ["An evening snack under ₹250", "Something spicy under ₹300 in 30 minutes"],
  dinner: ["Dinner under ₹350", "Something spicy under ₹300 in 30 minutes"],
  "late night": ["Something quick, in 30 minutes", "A light late night meal"],
};
export const timeSuggestions = (now = new Date()) => [...BY_MEAL[mealTime(now)], "Kuch halka khana hai, jaldi", "Something nice"];

export type Weather = { temperature: number; rain: boolean };

export function weatherSuggestion(w: Weather | null, city: string): { reason: string; text: string } | null {
  if (w?.rain) return { reason: `Raining in ${city}`, text: "Something hot and spicy for this rain" };
  if (w && w.temperature >= 32) return { reason: `${w.temperature}°C in ${city}`, text: "Something light for this heat" };
  if (w && w.temperature <= 15) return { reason: `${w.temperature}°C in ${city}`, text: "Something hot and spicy for this cold" };
  return null;
}

const cache = new Map<string, { at: number; value: Weather | null }>();
const FRESH_MS = 30 * 60_000;

/** Current weather from Open-Meteo (free, no key). Sends only the city centre, never the user's address. */
export async function weatherIn(city: string): Promise<Weather | null> {
  const hit = cache.get(city);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.value;
  const c = CITY_CENTRES[city as keyof typeof CITY_CENTRES];
  if (!c) return null;
  let value: Weather | null = null;
  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lng}&current=temperature_2m,precipitation`, {
      signal: AbortSignal.timeout(2000),
    });
    const cur = (await res.json()).current;
    if (typeof cur?.temperature_2m === "number") value = { temperature: Math.round(cur.temperature_2m), rain: cur.precipitation > 0.1 };
  } catch {} // a nice-to-have: no weather, no suggestion
  cache.set(city, { at: Date.now(), value });
  return value;
}
