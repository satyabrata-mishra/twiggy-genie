import { z } from "zod";
import { groupName } from "@/lib/commerce/group-name";
import { renameGroup, viewGroup } from "@/lib/commerce/groups";
import { withVisitor, type GroupContext } from "@/lib/group-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const input = z.object({ name: groupName });

export const PUT = (req: Request, ctx: GroupContext) =>
  withVisitor(ctx, async (id, visitor) => {
    await renameGroup(id, visitor, input.parse(await req.json()).name);
    return viewGroup(id, visitor);
  });
