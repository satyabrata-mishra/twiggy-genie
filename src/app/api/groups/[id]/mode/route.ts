import { z } from "zod";
import { setGroupMode, viewGroup } from "@/lib/commerce/groups";
import { GROUP_MODES } from "@/lib/db/schema";
import { withVisitor, type GroupContext } from "@/lib/group-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const input = z.object({ mode: z.enum(GROUP_MODES) });

export const PUT = (req: Request, ctx: GroupContext) =>
  withVisitor(ctx, async (id, visitor) => {
    await setGroupMode(id, visitor, input.parse(await req.json()).mode);
    return viewGroup(id, visitor);
  });
