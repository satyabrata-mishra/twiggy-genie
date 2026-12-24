import { profileInputSchema } from "@/lib/auth/profile";
import { authenticate, currentUser } from "@/lib/auth/session";
import { updateProfile } from "@/lib/auth/users";
import { errorJson, handleError, json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const me = await authenticate(req);
    if (!me) return errorJson("UNAUTHORIZED", "Sign in first.", 401);
    const { user, profile } = me;
    return json({ user: { id: user.id, email: user.email, name: user.name }, profile });
  } catch (e) {
    return handleError(e);
  }
}

/** Only the signed-in person, not an API token: an agent holding one must not be able to drop an allergy or change the address. */
export async function PUT(req: Request) {
  try {
    const me = await currentUser();
    if (!me) return errorJson("UNAUTHORIZED", "Sign in first.", 401);
    const profile = await updateProfile(me.user.id, profileInputSchema.parse(await req.json()));
    return json({ profile });
  } catch (e) {
    return handleError(e);
  }
}
