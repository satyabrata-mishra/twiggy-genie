import { cookies } from "next/headers";
import { issueToken, resolveToken, revokeToken, type AuthedUser } from "./users";

export const SESSION_COOKIE = "tg_session";

export async function startSession(userId: string) {
  const token = await issueToken(userId, "session");
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 30 * 86_400,
  });
}

export async function endSession() {
  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE)?.value;
  if (raw) await revokeToken(raw);
  jar.delete(SESSION_COOKIE);
}

export async function currentUser(): Promise<AuthedUser | null> {
  return resolveToken((await cookies()).get(SESSION_COOKIE)?.value, "session");
}

/** Bearer token from an Authorization header (MCP / API clients). */
export function bearerFrom(req: Request): string | null {
  const h = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : null;
}

/** Web session first, then API bearer token. */
export async function authenticate(req: Request): Promise<AuthedUser | null> {
  const bearer = bearerFrom(req);
  if (bearer) return resolveToken(bearer, "api");
  return currentUser();
}
