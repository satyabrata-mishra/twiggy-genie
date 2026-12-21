/**
 * Open/closed rules.
 *  - is_open=false in the dataset means closed, full stop.
 *  - Otherwise the restaurant must be inside open_hours (IST). Hours may cross
 *    midnight ("18:00-02:00").
 * ENFORCE_HOURS=false disables only the hours check (useful if evaluators run at
 * odd times); is_open=false is always enforced.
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
  return process.env.ENFORCE_HOURS !== "false";
}

export type OpenState = { open: boolean; reason?: "CLOSED_PERMANENTLY" | "OUTSIDE_HOURS" };

export function openState(r: { isOpen: boolean; openHours: string }, now: Date = new Date()): OpenState {
  if (!r.isOpen) return { open: false, reason: "CLOSED_PERMANENTLY" };
  if (hoursEnforced() && !withinHours(r.openHours, now)) return { open: false, reason: "OUTSIDE_HOURS" };
  return { open: true };
}
