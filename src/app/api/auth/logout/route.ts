import { endSession } from "@/lib/auth/session";
import { handleError, json } from "@/lib/http";

export const runtime = "nodejs";

export async function POST() {
  try {
    await endSession();
    return json({ ok: true });
  } catch (e) {
    return handleError(e);
  }
}
