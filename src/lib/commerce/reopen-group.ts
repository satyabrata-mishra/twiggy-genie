import { and, eq, gt } from "drizzle-orm";
import type { DB } from "@/lib/db";
import { groups, type Order } from "@/lib/db/schema";

export const REOPEN_MINUTES = 5;

/**
 * A cancelled group order goes back to being an open group: everyone's dishes are still there, and
 * they get a few minutes to change them. Not if the host has started another group since, because
 * a host has one open group at a time.
 */
export async function reopenGroupOf(tx: Parameters<Parameters<DB["transaction"]>[0]>[0], order: Order, now: Date) {
  const [group] = await tx.select().from(groups).where(eq(groups.previewId, order.previewId)).for("update");
  if (!group) return;
  const newer = await tx.select({ id: groups.id }).from(groups).where(and(eq(groups.hostId, group.hostId), gt(groups.createdAt, group.createdAt))).limit(1);
  const until = new Date(now.getTime() + REOPEN_MINUTES * 60_000);
  if (!newer.length && group.expiresAt < until) await tx.update(groups).set({ expiresAt: until }).where(eq(groups.id, group.id));
}
