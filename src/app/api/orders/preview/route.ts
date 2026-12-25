import { withChatRules } from "@/lib/chat-rules";
import { previewOrder } from "@/lib/commerce";
import { withActor } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return withActor(req, async (actor) => previewOrder(await withChatRules(req, actor)));
}
