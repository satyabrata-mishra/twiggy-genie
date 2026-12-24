import { z } from "zod";
import { avoiding, searchRestaurants } from "@/lib/commerce";
import { queryArgs, withActor } from "@/lib/http";
import { searchInput, noNulls } from "@/lib/mcp/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/restaurants?query=dosa&max_price=300&avoid_allergens=soy,egg: same filters as search_restaurants. */
export async function GET(req: Request) {
  return withActor(req, (actor) => {
    const { avoid_allergens, ...filters } = z.object(searchInput).parse(queryArgs(req));
    return searchRestaurants(avoiding(actor, avoid_allergens ?? []), noNulls(filters));
  });
}
