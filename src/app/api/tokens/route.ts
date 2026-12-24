import { z } from "zod";
import { currentUser } from "@/lib/auth/session";
import { issueToken, listApiTokens, revokeApiToken } from "@/lib/auth/users";
import { errorJson, handleError, json } from "@/lib/http";

export const runtime = "nodejs";

/**
 * A signed-in user creates a personal MCP token to paste into Claude Desktop /
 * Cursor. Only a session (not another API token) can mint tokens. The raw token
 * is shown once; we store only its hash.
 */
export async function POST() {
  try {
    const me = await currentUser();
    if (!me) return errorJson("UNAUTHORIZED", "Sign in first.", 401);
    const token = await issueToken(me.user.id, "api", { label: "personal", days: 90 });
    return json({ token }, 201);
  } catch (e) {
    return handleError(e);
  }
}

export async function GET() {
  try {
    const me = await currentUser();
    if (!me) return errorJson("UNAUTHORIZED", "Sign in first.", 401);
    return json({ tokens: await listApiTokens(me.user.id) });
  } catch (e) {
    return handleError(e);
  }
}

/** DELETE /api/tokens?id=…: the token stops working at once. */
export async function DELETE(req: Request) {
  try {
    const me = await currentUser();
    if (!me) return errorJson("UNAUTHORIZED", "Sign in first.", 401);
    const { id } = z.object({ id: z.string().uuid() }).parse({ id: new URL(req.url).searchParams.get("id") });
    return (await revokeApiToken(me.user.id, id)) ? json({ revoked: id }) : errorJson("NOT_FOUND", "You have no such token.", 404);
  } catch (e) {
    return handleError(e);
  }
}
