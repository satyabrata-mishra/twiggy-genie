import { z } from "zod";
import { searchRestaurants } from "@/lib/commerce";
import { withActor } from "@/lib/http";
import { searchInput, noNulls } from "@/lib/mcp/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NUMERIC = new Set(["max_price", "min_rating", "max_eta_minutes", "spice_min", "spice_max", "limit"]);
const BOOLEAN = new Set(["veg_only", "include_closed"]);

/** GET /api/restaurants?query=dosa&max_price=300&max_eta_minutes=30: same filters as search_restaurants. */
export async function GET(req: Request) {
  return withActor(req, (actor) => {
    const raw: Record<string, unknown> = {};
    for (const [k, v] of new URL(req.url).searchParams) {
      raw[k] = NUMERIC.has(k) ? Number(v) : BOOLEAN.has(k) ? v === "true" : v;
    }
    return searchRestaurants(actor, noNulls(z.object(searchInput).parse(raw)));
  });
}
