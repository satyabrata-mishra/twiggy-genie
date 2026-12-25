import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthError } from "@/lib/auth/users";
import { authenticate } from "@/lib/auth/session";
import { CommerceError, type Actor } from "@/lib/commerce";
import { RateLimitError } from "@/lib/rate-limit";

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export function errorJson(code: string, message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: { code, message, ...extra } }, { status });
}

/** Map known errors to clean JSON responses; never leak stack traces. */
export function handleError(e: unknown) {
  if (e instanceof ZodError) {
    return errorJson(
      "INVALID_INPUT",
      e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "),
      400,
    );
  }
  if (e instanceof RateLimitError) {
    const res = errorJson("RATE_LIMITED", e.message, 429);
    res.headers.set("retry-after", String(e.retryAfter));
    return res;
  }
  if (e instanceof AuthError) {
    const status = e.code === "EMAIL_TAKEN" ? 409 : 401;
    return errorJson(e.code, e.message, status);
  }
  if (e instanceof CommerceError) {
    const status = e.code === "NOT_FOUND" ? 404 : e.code === "INVALID_INPUT" ? 400 : e.code === "NOT_ALLOWED" ? 403 : 409;
    return errorJson(e.code, e.message, status, e.details);
  }
  if (e instanceof SyntaxError) return errorJson("INVALID_JSON", "Request body must be valid JSON.", 400);
  console.error(e);
  return errorJson("INTERNAL", "Something went wrong.", 500);
}

const NUMERIC = new Set(["max_price", "min_rating", "max_eta_minutes", "spice_min", "spice_max", "limit"]);
const BOOLEAN = new Set(["veg_only", "include_closed"]);
/** URL filters as the MCP tools take them. avoid_allergens may repeat or be comma-separated. */
export function queryArgs(req: Request): Record<string, unknown> {
  const params = new URL(req.url).searchParams;
  const raw: Record<string, unknown> = {};
  for (const [k, v] of params) raw[k] = NUMERIC.has(k) ? Number(v) : BOOLEAN.has(k) ? v === "true" : v;
  if (params.has("avoid_allergens")) raw.avoid_allergens = params.getAll("avoid_allergens").flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);
  return raw;
}

/** Commerce routes: resolve the signed-in user, run, map errors. Accepts session cookie or bearer token. */
export async function withActor(req: Request, fn: (actor: Actor) => Promise<unknown>, status = 200) {
  try {
    const me = await authenticate(req);
    if (!me) return errorJson("UNAUTHORIZED", "Sign in first.", 401);
    return json(await fn({ userId: me.user.id, profile: me.profile }), status);
  } catch (e) {
    return handleError(e);
  }
}
