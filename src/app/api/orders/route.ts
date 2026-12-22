import { z } from "zod";
import { listOrders, placeOrder } from "@/lib/commerce";
import { withActor } from "@/lib/http";
import { placeOrderInput } from "@/lib/mcp/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withActor(req, async (actor) => ({ orders: await listOrders(actor) }));
}

export async function POST(req: Request) {
  return withActor(req, async (actor) => placeOrder(actor, z.object(placeOrderInput).parse(await req.json())), 201);
}
