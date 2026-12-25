import type { UIMessage } from "ai";
import { z } from "zod";
import { currentUser } from "@/lib/auth/session";
import { saveChat, sharesLogin } from "@/lib/chats";
import { errorJson, handleError, json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_CHARS = 2_000_000;
const body = z.object({
  messages: z.array(z.looseObject({ id: z.string().max(200), role: z.enum(["user", "assistant"]), parts: z.array(z.looseObject({ type: z.string() })) })).max(400),
});

/** Saves the conversation to the account. Only the signed-in person, not an API token: a chat is private. */
export async function PUT(req: Request) {
  try {
    const me = await currentUser();
    if (!me) return errorJson("UNAUTHORIZED", "Sign in first.", 401);
    if (sharesLogin(me.user.email)) return errorJson("NOT_ALLOWED", "Chats aren't saved for shared demo accounts.", 403);
    const text = await req.text();
    if (text.length > MAX_CHARS) return errorJson("INVALID_INPUT", "That conversation is too long to save.", 413);
    await saveChat(me.user.id, body.parse(JSON.parse(text)).messages as UIMessage[]);
    return json({ saved: true });
  } catch (e) {
    return handleError(e);
  }
}
