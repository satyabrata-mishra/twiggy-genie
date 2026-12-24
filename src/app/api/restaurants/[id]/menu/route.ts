import { z } from "zod";
import { avoiding, getMenu } from "@/lib/commerce";
import { queryArgs, withActor } from "@/lib/http";
import { menuInput, noNulls } from "@/lib/mcp/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/restaurants/R001/menu?spice_max=2: same filters as get_menu. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withActor(req, (actor) => {
    const { restaurant_id, avoid_allergens, ...filters } = z.object(menuInput).parse({ ...queryArgs(req), restaurant_id: id });
    return getMenu(avoiding(actor, avoid_allergens ?? []), restaurant_id, noNulls(filters));
  });
}
