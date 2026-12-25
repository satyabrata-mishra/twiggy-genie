import { createHash } from "node:crypto";
import { eq, lt, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { rateLimits } from "@/lib/db/schema";

/** Too many attempts. `retryAfter` is in seconds. */
export class RateLimitError extends Error {
  constructor(public retryAfter: number) {
    const minutes = Math.ceil(retryAfter / 60);
    super(`Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`);
  }
}

/** Attempts allowed per window. Counted in Postgres, because serverless instances share no memory. */
export const LIMITS = {
  loginAccount: { max: 10, minutes: 15 }, // guessing one person's password
  loginIp: { max: 60, minutes: 15 }, // trying many accounts from one place
  signupIp: { max: 20, minutes: 60 },
  evalTokenIp: { max: 600, minutes: 60 }, // automated tests create a user per task
  chatUser: { max: 40, minutes: 10 }, // each message costs model quota
  voiceUser: { max: 30, minutes: 10 },
  groupStartUser: { max: 20, minutes: 60 },
  groupJoinIp: { max: 60, minutes: 60 }, // friends often share one Wi-Fi
} as const;
type Limit = keyof typeof LIMITS;

const keyOf = (limit: Limit, who: string) => `${limit}:${createHash("sha256").update(who.trim().toLowerCase()).digest("hex").slice(0, 32)}`;

/** Vercel sets these headers itself, so a caller can't fake its address there. */
export const ipOf = (req: Request) => req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";

/** Counts one attempt, and throws once the window's limit is passed. One statement, so parallel calls can't slip through. */
export async function limit(name: Limit, who: string, now = new Date()) {
  const { max, minutes } = LIMITS[name];
  const db = await getDb();
  const fresh = new Date(now.getTime() + minutes * 60_000);
  const at = now.toISOString();
  const [row] = await db
    .insert(rateLimits)
    .values({ key: keyOf(name, who), count: 1, resetAt: fresh })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${rateLimits.resetAt} <= ${at}::timestamptz then 1 else ${rateLimits.count} + 1 end`,
        resetAt: sql`case when ${rateLimits.resetAt} <= ${at}::timestamptz then ${fresh.toISOString()}::timestamptz else ${rateLimits.resetAt} end`,
      },
    })
    .returning();
  if (row.count === 1) await db.delete(rateLimits).where(lt(rateLimits.resetAt, now)); // tidy up old windows
  if (row.count > max) throw new RateLimitError(Math.max(1, Math.ceil((row.resetAt.getTime() - now.getTime()) / 1000)));
}

/** A correct password clears the count, so a forgetful user isn't locked out later. */
export async function clearLimit(name: Limit, who: string) {
  const db = await getDb();
  await db.delete(rateLimits).where(eq(rateLimits.key, keyOf(name, who)));
}
