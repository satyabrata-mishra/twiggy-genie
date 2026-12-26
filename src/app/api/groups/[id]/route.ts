import { deleteGroup, viewGroup } from "@/lib/commerce/groups";
import { withVisitor, type GroupContext } from "@/lib/group-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (_req: Request, ctx: GroupContext) => withVisitor(ctx, viewGroup);

export const DELETE = (_req: Request, ctx: GroupContext) =>
  withVisitor(ctx, async (id, visitor) => {
    await deleteGroup(id, visitor);
    return { deleted: true };
  });
