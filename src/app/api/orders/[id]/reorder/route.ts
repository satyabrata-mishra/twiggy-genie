import { withChatRules } from "@/lib/chat-rules";
import { reorder } from "@/lib/commerce/reorder";
import { withActor } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Fills the cart with a past order. The body is the same as for a preview. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withActor(req, async (actor) => reorder(await withChatRules(req, actor), id));
}
