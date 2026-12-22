import { z } from "zod";
import { addToCart, viewCart } from "@/lib/commerce";
import { withActor } from "@/lib/http";
import { addToCartInput, noNulls } from "@/lib/mcp/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withActor(req, (actor) => viewCart(actor));
}

export async function POST(req: Request) {
  return withActor(req, async (actor) => addToCart(actor, noNulls(z.object(addToCartInput).parse(await req.json()))));
}
