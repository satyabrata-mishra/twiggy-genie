import { z } from "zod";
import { setGroupItem, viewGroup } from "@/lib/commerce/groups";
import { withVisitor, type GroupContext } from "@/lib/group-http";
import { MAX_QUANTITY_PER_LINE } from "@/lib/kernel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const input = z.object({ dish_id: z.string().min(1).max(20), quantity: z.number().int().min(0).max(MAX_QUANTITY_PER_LINE), member_id: z.uuid().optional() });

export const PUT = (req: Request, ctx: GroupContext) =>
  withVisitor(ctx, async (id, visitor) => {
    await setGroupItem(id, visitor, input.parse(await req.json()));
    return viewGroup(id, visitor);
  });
