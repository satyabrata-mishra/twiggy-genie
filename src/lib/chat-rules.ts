import { z } from "zod";
import { avoiding, withStatedBudget, withStatedRules, type Actor } from "@/lib/commerce";
import { previewInput } from "@/lib/mcp/schemas";

const text = z.array(z.string().max(4000)).max(200).default([]);
/**
 * The body is optional. `avoid_allergens` works as for preview_order. The app's own buttons send what was
 * said in the chat, so they follow the same allergies and "under ₹300" as Genie does.
 */
const body = z.object({ ...previewInput, said: text, said_since_order: text });

export async function withChatRules(req: Request, actor: Actor): Promise<Actor> {
  const { avoid_allergens, said, said_since_order } = body.parse(JSON.parse((await req.text()) || "{}"));
  return withStatedBudget(avoiding(withStatedRules(actor, said), avoid_allergens ?? []), said_since_order);
}
