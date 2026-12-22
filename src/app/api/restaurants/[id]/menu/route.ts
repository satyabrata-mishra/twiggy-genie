import { getMenu } from "@/lib/commerce";
import { withActor } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const query = new URL(req.url).searchParams.get("query") ?? undefined;
  return withActor(req, (actor) => getMenu(actor, id, { query }));
}
