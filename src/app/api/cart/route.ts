import { z } from "zod";
import { addToCart, avoiding, viewCart } from "@/lib/commerce";
import { withActor } from "@/lib/http";
import { addToCartInput, noNulls } from "@/lib/mcp/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withActor(req, (actor) => viewCart(actor));
}

export async function POST(req: Request) {
  return withActor(req, async (actor) => {
    const { avoid_allergens, ...input } = z.object(addToCartInput).parse(await req.json());
    return addToCart(avoiding(actor, avoid_allergens ?? []), noNulls(input));
  });
}
