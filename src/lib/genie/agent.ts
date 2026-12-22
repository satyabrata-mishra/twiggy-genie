import { createGroq } from "@ai-sdk/groq";
import { isStepCount, type UIMessage } from "ai";
import { previewEvent, type GateEvent } from "./gate";

export const GENIE_MODEL = process.env.GENIE_MODEL ?? "openai/gpt-oss-120b";
export const MAX_STEPS = 10;

export function genieModel(modelId = GENIE_MODEL) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY is not set");
  return createGroq({ apiKey })(modelId);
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
