import { currentUser } from "@/lib/auth/session";
import { issueToken } from "@/lib/auth/users";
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
