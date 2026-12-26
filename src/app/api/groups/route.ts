import { z } from "zod";
import { currentUser } from "@/lib/auth/session";
import { groupName } from "@/lib/commerce/group-name";
import { GROUP_MINUTES, openGroupOf, startGroup } from "@/lib/commerce/groups";
import { GROUP_MODES } from "@/lib/db/schema";
import { errorJson, handleError, json } from "@/lib/http";
import { limit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const input = z.object({ restaurant_id: z.string().min(1).max(20), budget: z.number().int().positive().max(100_000), minutes: z.number().int().min(GROUP_MINUTES.min).max(GROUP_MINUTES.max), mode: z.enum(GROUP_MODES).optional(), name: groupName.optional() });

/** The host's group that is still open, if any. */
export async function GET() {
  try {
    const me = await currentUser();
    if (!me) return errorJson("UNAUTHORIZED", "Sign in first.", 401);
    return json({ open: await openGroupOf(me.user.id) });
  } catch (e) {
    return handleError(e);
  }
}

export async function POST(req: Request) {
  try {
    const me = await currentUser();
    if (!me) return errorJson("UNAUTHORIZED", "Sign in first.", 401);
    const body = input.parse(await req.json());
    await limit("groupStartUser", me.user.id);
    return json(await startGroup({ userId: me.user.id, profile: me.profile }, me.user.name, body), 201);
  } catch (e) {
    return handleError(e);
  }
}
