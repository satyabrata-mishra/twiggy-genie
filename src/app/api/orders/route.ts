import { z } from "zod";
import { listOrders, placeOrder, usualFor } from "@/lib/commerce";
import { withActor } from "@/lib/http";
import { placeOrderInput, noNulls } from "@/lib/mcp/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withActor(req, async (actor) => ({ orders: await listOrders(actor), usual: await usualFor(actor) }));
}

export async function POST(req: Request) {
  return withActor(req, async (actor) => placeOrder(actor, noNulls(z.object(placeOrderInput).parse(await req.json()))), 201);
}
