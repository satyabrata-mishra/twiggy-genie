/**
 * Order lifecycle simulator: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED.
 *
 * Status is DERIVED from placed_at + elapsed time instead of being advanced by a
 * background job. That works on serverless (no worker to keep alive), is
 * deterministic in tests (pass `now`), and can't drift.
 *
 * Timeline (real seconds after placing):
 *   ACCEPTED          +15s
 *   PREPARING         +45s
 *   OUT_FOR_DELIVERY  +45s + prep_minutes   × SIM_SECONDS_PER_MINUTE
 *   DELIVERED         + travel_minutes      × SIM_SECONDS_PER_MINUTE
 * SIM_SECONDS_PER_MINUTE defaults to 4 (a 40-minute delivery plays out in ~3.5 min).
 * Set it to 60 for real time.
 */

export const STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type OrderStatus = (typeof STATUSES)[number] | "CANCELLED";

/** Customers can cancel until a rider picks the order up. */
export const CANCELLABLE: OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING"];

export function simSecondsPerMinute(): number {
  const v = Number(process.env.SIM_SECONDS_PER_MINUTE);
  return Number.isFinite(v) && v > 0 ? v : 4;
}

/**
 * Delivery minutes still to go. Demo orders run faster than real time, so the time left is a share
 * of the promised ETA: it starts there and counts down. The tracking card and Genie both use this.
 */
export function minutesLeft(o: { eta_minutes: number; placed_at: string; estimated_delivery_at: string }, secondsLeft: number): number {
  const total = (Date.parse(o.estimated_delivery_at) - Date.parse(o.placed_at)) / 1000;
  const share = total > 0 ? Math.min(1, secondsLeft / total) : 0;
  return Math.max(1, Math.ceil(o.eta_minutes * share));
}

type Timed = { placedAt: Date; prepMinutes: number; travelMinutes: number; cancelledAt: Date | null };

export function timeline(o: Timed): { status: (typeof STATUSES)[number]; at: Date }[] {
  const s = simSecondsPerMinute() * 1000;
  const t0 = o.placedAt.getTime();
  const out = t0 + 45_000 + o.prepMinutes * s;
  return [
    { status: "PLACED", at: new Date(t0) },
    { status: "ACCEPTED", at: new Date(t0 + 15_000) },
    { status: "PREPARING", at: new Date(t0 + 45_000) },
    { status: "OUT_FOR_DELIVERY", at: new Date(out) },
    { status: "DELIVERED", at: new Date(out + o.travelMinutes * s) },
  ];
}

export function deriveStatus(o: Timed, now = new Date()): OrderStatus {
  const steps = timeline(o);
  // A cancelled order is frozen at the moment of cancellation.
  if (o.cancelledAt) return "CANCELLED";
  let current: OrderStatus = "PLACED";
  for (const step of steps) if (now >= step.at) current = step.status;
  return current;
}

export function trackingView(o: Timed, now = new Date()) {
  const status = deriveStatus(o, now);
  const steps = timeline(o);
  const delivered = steps[steps.length - 1].at;
  return {
    status,
    timeline: steps.map((s) => ({
      status: s.status,
      at: s.at.toISOString(),
      done: status !== "CANCELLED" && now >= s.at,
    })),
    ...(o.cancelledAt ? { cancelled_at: o.cancelledAt.toISOString() } : {}),
    estimated_delivery_at: delivered.toISOString(),
    seconds_remaining: status === "CANCELLED" ? 0 : Math.max(0, Math.round((delivered.getTime() - now.getTime()) / 1000)),
    can_cancel: CANCELLABLE.includes(status),
    simulated: true,
  };
}
