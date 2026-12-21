/** Delivery ETA = prep_minutes + travel time from restaurant to user. */

export const CITY_CENTRES: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

const CITY_ALIASES: Record<string, string> = {
  bangalore: "Bengaluru",
  bengaluru: "Bengaluru",
  bombay: "Mumbai",
  mumbai: "Mumbai",
  delhi: "Delhi",
  "new delhi": "Delhi",
  hyderabad: "Hyderabad",
  chennai: "Chennai",
  madras: "Chennai",
  pune: "Pune",
};

export function normalizeCity(raw: string | undefined | null): string | null {
  return CITY_ALIASES[(raw ?? "").trim().toLowerCase()] ?? null;
}

/** Average city riding speed incl. traffic, and fixed pickup/handoff overhead. */
export const RIDER_KMPH = 20;
export const HANDOFF_MINUTES = 5;

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function travelMinutes(from: { lat: number; lng: number }, to: { lat: number; lng: number }): number {
  return Math.ceil((haversineKm(from, to) / RIDER_KMPH) * 60) + HANDOFF_MINUTES;
}

/** ETA for an order: the slowest dish sets the prep time (dishes cook in parallel). */
export function etaMinutes(
  maxPrepMinutes: number,
  restaurant: { lat: number; lng: number },
  user: { lat: number; lng: number },
): number {
  return maxPrepMinutes + travelMinutes(restaurant, user);
}

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  return Math.round(haversineKm(a, b) * 10) / 10;
}
