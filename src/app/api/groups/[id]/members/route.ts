import { z } from "zod";
import { removeMember, viewGroup } from "@/lib/commerce/groups";
import { withVisitor, type GroupContext } from "@/lib/group-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** DELETE ?id=…: a friend leaves, or the host takes someone out. */
export const DELETE = (req: Request, ctx: GroupContext) =>
  withVisitor(ctx, async (id, visitor) => {
    await removeMember(id, visitor, z.uuid().parse(new URL(req.url).searchParams.get("id")));
    return viewGroup(id, visitor);
  });
