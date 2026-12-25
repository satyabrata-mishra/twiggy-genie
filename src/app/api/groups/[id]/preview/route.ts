import { previewGroup } from "@/lib/commerce/groups";
import { withVisitor, type GroupContext } from "@/lib/group-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (_req: Request, ctx: GroupContext) => withVisitor(ctx, previewGroup);
