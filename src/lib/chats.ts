import type { UIMessage } from "ai";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { chats } from "@/lib/db/schema";

/** Judges and visitors share the demo logins, so nobody should land in someone else's conversation there. */
export const sharesLogin = (email: string) => email.toLowerCase().endsWith("@demo.twiggy.dev");

export async function savedChat(userId: string): Promise<UIMessage[]> {
  const db = await getDb();
  const [row] = await db.select({ messages: chats.messages }).from(chats).where(eq(chats.userId, userId));
  return row?.messages ?? [];
}

/** Replaces the account's conversation. An empty one is deleted. */
export async function saveChat(userId: string, messages: UIMessage[]) {
  const db = await getDb();
  if (!messages.length) return void (await db.delete(chats).where(eq(chats.userId, userId)));
  const row = { messages, updatedAt: new Date() };
  await db.insert(chats).values({ userId, ...row }).onConflictDoUpdate({ target: chats.userId, set: row });
}
