import { z } from "zod";
import { profileInputSchema } from "@/lib/auth/profile";
import { joinGroup, viewGroup } from "@/lib/commerce/groups";
import { rememberFriend, withVisitor, type GroupContext } from "@/lib/group-http";
import { ipOf, limit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Same diet and allergy rules as a profile. "allergens" must be sent: an empty list is an answer, a missing one isn't. */
const input = z.object({ name: z.string().trim().min(1).max(30), diet: z.string(), allergens: z.array(z.string().max(60)).max(20) });

export const POST = (req: Request, ctx: GroupContext) =>
  withVisitor(ctx, async (id, visitor) => {
    const { name, diet, allergens } = input.parse(await req.json());
    const food = profileInputSchema.parse({ diet, allergens, city: "Bengaluru" }); // the city isn't used
    await limit("groupJoinIp", ipOf(req));
    const already = await viewGroup(id, visitor);
    if (already.you) return already;
    const token = await joinGroup(id, { name, diet: food.diet, allergens: food.allergens }, visitor.token);
    await rememberFriend(id, token);
    return viewGroup(id, { token });
  });
