/**
 * Open/closed rules.
 *  - is_open=false in the dataset means closed, full stop.
 *  - Otherwise the restaurant must be inside open_hours (IST). Hours may cross
 *    midnight ("18:00-02:00").
 * The hours check is opt-in (ENFORCE_HOURS=true): between 23:00 and 10:00 most cities have
 * nothing open, so a night-time visitor would find an empty app. is_open=false is always enforced.
 */

function istMinutesOfDay(now: Date): number {
  const ist = new Date(now.getTime() + 330 * 60_000); // UTC+5:30
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

function parseHm(s: string): number {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + (m || 0);
}

export function withinHours(openHours: string, now: Date = new Date()): boolean {
  const [a, b] = openHours.split("-");
  if (!a || !b) return true;
  const start = parseHm(a);
  const end = parseHm(b);
  const t = istMinutesOfDay(now);
  return start <= end ? t >= start && t < end : t >= start || t < end;
}

export function hoursEnforced(): boolean {
  return process.env.ENFORCE_HOURS === "true";
}

/** Not enforced by default, so say it instead. Null when the restaurant's posted hours cover this moment. */
export function hoursWarning(r: { name: string; openHours: string }, now: Date = new Date()): string | null {
  return withinHours(r.openHours, now) ? null : `${r.name} posts its hours as ${r.openHours.replace("-", " to ")}, so it may be closed right now.`;
}

export type OpenState = { open: boolean; reason?: "CLOSED_PERMANENTLY" | "OUTSIDE_HOURS" };

export function openState(r: { isOpen: boolean; openHours: string }, now: Date = new Date()): OpenState {
  if (!r.isOpen) return { open: false, reason: "CLOSED_PERMANENTLY" };
  if (hoursEnforced() && !withinHours(r.openHours, now)) return { open: false, reason: "OUTSIDE_HOURS" };
  return { open: true };
}

export type MealTime = "breakfast" | "lunch" | "evening snack" | "dinner" | "late night";

export function mealTime(now: Date = new Date()): MealTime {
  const h = Math.floor(istMinutesOfDay(now) / 60);
  if (h >= 5 && h < 11) return "breakfast";
  if (h >= 11 && h < 16) return "lunch";
  if (h >= 16 && h < 19) return "evening snack";
  if (h >= 19 && h < 23) return "dinner";
  return "late night";
}
