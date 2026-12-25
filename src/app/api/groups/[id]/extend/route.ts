import { extendGroup, viewGroup } from "@/lib/commerce/groups";
import { withVisitor, type GroupContext } from "@/lib/group-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (_req: Request, ctx: GroupContext) =>
  withVisitor(ctx, async (id, visitor) => {
    await extendGroup(id, visitor);
    return viewGroup(id, visitor);
  });
