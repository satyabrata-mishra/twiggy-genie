import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { dynamicTool, jsonSchema, type ToolSet } from "ai";
import type { JSONSchema7 } from "@ai-sdk/provider";
import { buildMcpServer } from "@/lib/mcp/server";
import type { Actor } from "@/lib/commerce";
import { compactForModel } from "./compact";
import { decidePlaceOrder, previewEvent, type GateEvent } from "./gate";

/**
 * Genie talks to the SAME Twiggy MCP server that Claude Desktop uses — real MCP
 * protocol (initialize, tools/list, tools/call) over an in-memory transport, so
 * there's no network hop and no second implementation of any tool.
 *
 * The tool list, descriptions and JSON schemas come from tools/list. Genie adds two
 * things in code: the order gate in front of place_order, and an automatic
 * preview_order after every cart change.
 */
export type GenieTools = { tools: ToolSet; close: () => Promise<void>; calls: ToolCallLog[] };
export type ToolCallLog = { name: string; input: unknown; ok: boolean; code?: string; ms: number };

/** Our errors are JSON; the SDK's own input-validation errors are plain text. */
function parseToolError(text: string): { error: { code: string; message: string } } {
  try {
    const parsed = JSON.parse(text);
    if (parsed?.error?.code) return parsed;
  } catch {}
  return { error: { code: "INVALID_INPUT", message: text.slice(0, 300) } };
}

export async function connectGenieTools(actor: Actor, events: GateEvent[]): Promise<GenieTools> {
  const server = buildMcpServer(actor);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  const client = new Client({ name: "genie", version: "1.0.0" });
  await client.connect(clientT);
  const { tools: mcpTools } = await client.listTools();
  const calls: ToolCallLog[] = [];

  async function callMcp(name: string, args: Record<string, unknown>) {
    const t0 = Date.now();
    const res = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      structuredContent?: Record<string, unknown>;
      content?: { type: string; text?: string }[];
    };
    const text = res.content?.find((c) => c.type === "text")?.text ?? "{}";
    const out = res.isError ? parseToolError(text) : (res.structuredContent ?? JSON.parse(text));
    calls.push({ name, input: args, ok: !res.isError, code: res.isError ? (out as { error: { code: string } }).error?.code : undefined, ms: Date.now() - t0 });
    return out;
  }

  const tools: ToolSet = {};
  for (const t of mcpTools) {
    tools[t.name] = dynamicTool({
      description: t.description,
      inputSchema: jsonSchema(t.inputSchema as JSONSchema7),
      // The model gets a compact view; the UI/trace keep the full structured result.
      toModelOutput: ({ output }) => ({ type: "json", value: compactForModel(t.name, output) as never }),
      execute: async (input) => {
        const args = (input ?? {}) as Record<string, unknown>;

        if (t.name === "place_order") {
          // ORDER GATE (code, not prompt): see gate.ts
          const d = decidePlaceOrder(events, args.confirmation_id as string | undefined);
          if (!d.allowed) {
            calls.push({ name: t.name, input: args, ok: false, code: d.code, ms: 0 });
            return { error: { code: d.code, message: d.message } };
          }
          // The model never sets the acknowledgements; the gate does, from the user's replies.
          return callMcp(t.name, {
            confirmation_id: d.confirmationId,
            acknowledge_high_value: d.acknowledgeHighValue,
            acknowledge_over_budget: d.acknowledgeOverBudget,
          });
        }

        const out = await callMcp(t.name, args);
        if (t.name === "preview_order") {
          const ev = previewEvent(out);
          if (ev) events.push(ev);
        }
        // Every cart change gets a fresh preview automatically. Left to the prompt, the
        // model sometimes asked "shall I place it?" with no preview behind the question.
        if (t.name === "add_to_cart" && ((out as { item_count?: number }).item_count ?? 0) > 0) {
          const preview = await callMcp("preview_order", {});
          const ev = previewEvent(preview);
          if (ev) events.push(ev);
          return { ...out, preview };
        }
        return out;
      },
    });
  }

  return {
    tools,
    calls,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}
