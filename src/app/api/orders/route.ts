import { z } from "zod";
import { avoiding, dishFacts, listOrders, placeOrder, usualFor, viewCart } from "@/lib/commerce";
import { withActor } from "@/lib/http";
import { placeOrderInput, noNulls } from "@/lib/mcp/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withActor(req, async (actor) => {
    const [orders, usual, cart] = await Promise.all([listOrders(actor), usualFor(actor), viewCart(actor)]);
    const ids = [...orders, ...(usual ? [usual] : []), cart].flatMap((x) => x.items.map((i) => i.dish_id));
    return { orders, usual, dishes: await dishFacts(ids) };
  });
}

export async function POST(req: Request) {
  return withActor(
    req,
    async (actor) => {
      const { avoid_allergens, ...input } = z.object(placeOrderInput).parse(await req.json());
      return placeOrder(avoiding(actor, avoid_allergens ?? []), noNulls(input));
    },
    201,
  );
}
