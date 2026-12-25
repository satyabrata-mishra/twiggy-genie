import { z } from "zod";
import { placeGroupOrder, viewGroup } from "@/lib/commerce/groups";
import { withVisitor, type GroupContext } from "@/lib/group-http";
import { noNulls, placeOrderInput } from "@/lib/mcp/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request, ctx: GroupContext) =>
  withVisitor(ctx, async (id, visitor) => {
    const { avoid_allergens, ...input } = z.object(placeOrderInput).parse(await req.json());
    await placeGroupOrder(id, visitor, { ...noNulls(input), avoid_allergens: avoid_allergens ?? [] });
    return viewGroup(id, visitor);
  });
