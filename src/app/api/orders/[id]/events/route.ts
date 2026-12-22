import { trackOrder } from "@/lib/commerce";
import { authenticate } from "@/lib/auth/session";
import { errorJson, handleError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const POLL_MS = 1500; // also how fast a cancellation made elsewhere shows up
const STREAM_MS = 50_000; // end before the serverless limit; EventSource reconnects by itself
const FINAL = ["DELIVERED", "CANCELLED"];

/** Server-Sent Events: one `status` event now, then one each time the status changes. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await authenticate(req);
    if (!me) return errorJson("UNAUTHORIZED", "Sign in first.", 401);
    const { id } = await params;
    const actor = { userId: me.user.id, profile: me.profile };
    let current = await trackOrder(actor, id); // 404 before the stream starts

    const enc = new TextEncoder();
    let timer: ReturnType<typeof setTimeout>;
    const stream = new ReadableStream({
      start(controller) {
        const started = Date.now();
        const send = () => controller.enqueue(enc.encode(`event: status\ndata: ${JSON.stringify(current)}\n\n`));
        const close = () => {
          clearTimeout(timer);
          try {
            controller.close();
          } catch {} // the client already left
        };
        const tick = async () => {
          try {
            const next = await trackOrder(actor, id);
            if (req.signal.aborted) return close();
            const changed = next.status !== current.status;
            current = next;
            if (changed) send();
            else controller.enqueue(enc.encode(": keep-alive\n\n"));
            if (FINAL.includes(current.status) || Date.now() - started > STREAM_MS) return close();
            timer = setTimeout(tick, POLL_MS);
          } catch {
            close();
          }
        };
        req.signal.addEventListener("abort", close);
        controller.enqueue(enc.encode("retry: 1000\n\n"));
        send();
        if (FINAL.includes(current.status)) close();
        else timer = setTimeout(tick, POLL_MS);
      },
      cancel: () => clearTimeout(timer),
    });
    return new Response(stream, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" },
    });
  } catch (e) {
    return handleError(e);
  }
}
