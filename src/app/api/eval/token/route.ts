import { profileInputSchema } from "@/lib/auth/profile";
import { createEvalUser } from "@/lib/auth/users";
import { handleError, json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Contract endpoint (§5.1). Body: { diet, allergens, city, budget }.
 * Creates a fresh user with that profile and returns { token } usable as the
 * MCP bearer token. Each call is a new user, so test runs never share state.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const profile = profileInputSchema.parse(body);
    const { token } = await createEvalUser(profile);
    return json({ token });
  } catch (e) {
    return handleError(e);
  }
}
