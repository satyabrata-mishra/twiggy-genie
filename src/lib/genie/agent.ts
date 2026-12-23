import { createGroq } from "@ai-sdk/groq";
import type { LanguageModelV4, LanguageModelV4FinishReason, LanguageModelV4StreamPart, LanguageModelV4ToolCall, LanguageModelV4Usage } from "@ai-sdk/provider";
import { isStepCount, type UIMessage } from "ai";
import { decidePlaceOrder, previewEvent, type GateEvent } from "./gate";

export const GENIE_MODEL = process.env.GENIE_MODEL ?? "openai/gpt-oss-120b";
export const MAX_STEPS = 10;

const BAD_TOOL_CALL = /tool_use_failed|tool call validation failed/i;
const BAD_CALL_RETRIES = 2;

/**
 * Groq refuses a malformed tool call, and sampling again usually works. The refusal is a 400,
 * or an error event inside a 200 when the reply is streamed.
 */
export function retryBadToolCall(base: typeof fetch): typeof fetch {
  return async (input, init) => {
    for (let retry = 0; retry < BAD_CALL_RETRIES; retry++) {
      const res = await base(input, init);
      const usable = res.status === 400 ? (BAD_TOOL_CALL.test(await res.clone().text()) ? null : res) : await checkStreamStart(res);
      if (usable) return usable;
      console.warn("[genie] malformed tool call, sampling again");
    }
    return base(input, init);
  };
}

/**
 * Holds a stream back until its first words or tool call, then passes everything on. Null if a
 * malformed tool call came first: nothing was shown or run yet, so the request can be repeated.
 */
async function checkStreamStart(res: Response): Promise<Response | null> {
  if (!res.ok || !res.body || !res.headers.get("content-type")?.includes("text/event-stream")) return res;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const held: Uint8Array[] = [];
  let pending = "";
  let started = false;
  while (!started) {
    const { done, value } = await reader.read();
    if (done) break;
    held.push(value);
    const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
    pending = lines.pop()!; // may be cut off mid-event
    for (const line of lines) {
      const event = parseEvent(line);
      if (event?.error && BAD_TOOL_CALL.test(JSON.stringify(event.error))) {
        await reader.cancel();
        return null;
      }
      const delta = event?.choices?.[0]?.delta;
      started = !!(event?.error || delta?.content || delta?.tool_calls?.length);
      if (started) break;
    }
  }
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const chunk of held) c.enqueue(chunk);
    },
    async pull(c) {
      const { done, value } = await reader.read();
      if (done) c.close();
      else c.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return new Response(body, { status: res.status, headers: res.headers });
}

type StreamEvent = { error?: unknown; choices?: { delta?: { content?: string | null; tool_calls?: unknown[] } }[] };
function parseEvent(line: string): StreamEvent | null {
  if (!line.startsWith("data:")) return null;
  try {
    return JSON.parse(line.slice(5));
  } catch {
    return null; // "[DONE]"
  }
}

export function genieModel(modelId = GENIE_MODEL, fetchImpl?: typeof fetch) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY is not set");
  return createGroq({ apiKey, fetch: retryBadToolCall(fetchImpl ?? fetch) })(modelId);
}

/**
 * Free-tier limits are per model. When a model answers 429 (or 413: request too big for
 * its per-minute limit), send the same request to the next one instead of making the user
 * wait. Safety doesn't depend on the model: the kernel, the confirmation id and the order
 * gate are all code.
 */
export const GENIE_FALLBACK_MODELS = (process.env.GENIE_FALLBACK_MODELS ?? "openai/gpt-oss-20b,qwen/qwen3.8-27b").split(",").map((m) => m.trim()).filter(Boolean);
export const fallbackFetch: typeof fetch = async (input, init) => {
  let res = await fetch(input, init);
  if (typeof init?.body !== "string") return res;
  const body = JSON.parse(init.body);
  for (const model of GENIE_FALLBACK_MODELS) {
    if (res.status !== 429 && res.status !== 413) break;
    if (model === body.model) continue;
    console.warn(`[genie] rate limited, trying ${model}`);
    res = await fetch(input, { ...init, body: JSON.stringify({ ...body, model }) });
  }
  return res;
};

/** A stand-in "model" that makes exactly one call: place_order. Nothing is sent to Groq. */
function placeOrderStep(confirmationId: string): LanguageModelV4 {
  const call: LanguageModelV4ToolCall = {
    type: "tool-call",
    toolCallId: `place_${confirmationId}`,
    toolName: "place_order",
    input: JSON.stringify({ confirmation_id: confirmationId }),
  };
  const finishReason: LanguageModelV4FinishReason = { unified: "tool-calls", raw: undefined };
  const usage: LanguageModelV4Usage = {
    inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 0, text: 0, reasoning: 0 },
  };
  return {
    specificationVersion: "v4",
    provider: "genie",
    modelId: "order-gate",
    supportedUrls: {},
    doGenerate: async () => ({ content: [call], finishReason, usage, warnings: [] }),
    doStream: async () => ({
      stream: new ReadableStream<LanguageModelV4StreamPart>({
        start(c) {
          c.enqueue({ type: "stream-start", warnings: [] });
          c.enqueue(call);
          c.enqueue({ type: "finish", finishReason, usage });
          c.close();
        },
      }),
    }),
  };
}

/**
 * When the gate already says "this yes confirms this cart", code calls place_order as the
 * first step and the model only writes the reply. Left to choose, the model often previewed
 * again; forced to choose, it sometimes called another tool and the turn failed.
 *
 * On the last allowed step no tools may be called, so a turn that went wrong still ends
 * with a reply. Without this, a run of failed tool calls left the user with nothing.
 */
export function prepareGenieStep(events: GateEvent[], cartItems: number) {
  const decision = decidePlaceOrder(events);
  return ({ stepNumber }: { stepNumber: number }) => {
    if (stepNumber === MAX_STEPS - 1) return { toolChoice: "none" as const };
    return decision.allowed && cartItems > 0 && stepNumber === 0 ? { model: placeOrderStep(decision.confirmationId) } : undefined;
  };
}

export const genieProviderOptions = { groq: { reasoningEffort: "low" as const } };
export const genieStopWhen = isStepCount(MAX_STEPS);

type Part = { type: string; text?: string; toolName?: string; state?: string; output?: unknown };

/** Rebuild the gate's event log (user turns + previews) from the chat history. */
export function gateEventsFromUIMessages(messages: UIMessage[]): GateEvent[] {
  const events: GateEvent[] = [];
  for (const m of messages) {
    const parts = m.parts as Part[];
    if (m.role === "user") {
      const text = parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join(" ").trim();
      if (text) events.push({ kind: "user", text });
      continue;
    }
    for (const p of parts) {
      const name = p.type === "dynamic-tool" ? p.toolName : p.type.startsWith("tool-") ? p.type.slice(5) : undefined;
      if (p.state !== "output-available") continue;
      // Previews arrive from preview_order, or attached to a cart change.
      const out = name === "preview_order" ? p.output : name === "add_to_cart" ? (p.output as { preview?: unknown })?.preview : null;
      const ev = previewEvent(out);
      if (ev) events.push(ev);
    }
  }
  return events;
}
