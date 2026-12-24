import { z } from "zod";
import { avoiding, previewOrder, withStatedBudget, withStatedRules } from "@/lib/commerce";
import { withActor } from "@/lib/http";
import { previewInput } from "@/lib/mcp/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const text = z.array(z.string().max(4000)).max(200).default([]);
/**
 * The body is optional. `avoid_allergens` works as for preview_order. The app's own buttons send what was
 * said in the chat, so their summary follows the same allergies and "under ₹300" as Genie does.
 */
const body = z.object({ ...previewInput, said: text, said_since_order: text });

export async function POST(req: Request) {
  return withActor(req, async (actor) => {
    const { avoid_allergens, said, said_since_order } = body.parse(JSON.parse((await req.text()) || "{}"));
    return previewOrder(withStatedBudget(avoiding(withStatedRules(actor, said), avoid_allergens ?? []), said_since_order));
  });
}
