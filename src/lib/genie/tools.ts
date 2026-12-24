import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { dynamicTool, jsonSchema, type ToolSet } from "ai";
import type { JSONSchema7 } from "@ai-sdk/provider";
import { buildMcpServer } from "@/lib/mcp/server";
import { getDish, getRestaurant, viewCart, type Actor } from "@/lib/commerce";
import { compactForModel } from "./compact";
import { dishesIn, type DishOption } from "./dishes";
import { decidePlaceOrder, previewEvent, userTexts, type GateEvent } from "./gate";
import { replyLanguage } from "./language";

/**
 * Genie talks to the SAME Twiggy MCP server that Claude Desktop uses — real MCP
 * protocol (initialize, tools/list, tools/call) over an in-memory transport, so
 * there's no network hop and no second implementation of any tool.
 *
 * The tool list, descriptions and JSON schemas come from tools/list. Genie adds two
 * things in code: the order gate in front of place_order, and an automatic
 * preview_order after every cart change.
 */
export type GenieTools = { tools: ToolSet; close: () => Promise<void>; calls: ToolCallLog[]; found: { now: DishOption[]; earlier: DishOption[] } };
export type ToolCallLog = { name: string; input: unknown; ok: boolean; code?: string; ms: number };

/** Our errors are JSON; the SDK's own input-validation errors are plain text. */
function parseToolError(text: string): { error: { code: string; message: string } } {
  try {
    const parsed = JSON.parse(text);
    if (parsed?.error?.code) return parsed;
  } catch {}
  return { error: { code: "INVALID_INPUT", message: text.slice(0, 300) } };
}

/** Search only returns the user's city, so a dish from elsewhere means the model guessed the id. */
async function otherCity(actor: Actor, dishId: string): Promise<string | null> {
  try {
    const r = await getRestaurant((await getDish(dishId)).restaurantId);
    return r.city === actor.profile.city ? null : `${r.name} in ${r.city}`;
  } catch {
    return null; // unknown id: the server answers NOT_FOUND
  }
}

/** Small models sometimes wrap a real id in junk ("$['D0932']"). Keep the id if there is exactly one. */
export function cleanDishId(raw: unknown): string {
  const ids = String(raw ?? "").match(/D\d{4}(?!\d)/g) ?? [];
  return ids.length === 1 ? ids[0] : String(raw ?? "");
}

/** `anyOf: [{type: X}, {type: "null"}]` → `type: [X, "null"]`. Same meaning, fewer tokens per request. */
function shortNullable(schema: JSONSchema7): JSONSchema7 {
  const properties = Object.fromEntries(
    Object.entries(schema.properties ?? {}).map(([k, v]) => {
      const p = v as JSONSchema7;
      const [value, nul] = (p.anyOf ?? []) as JSONSchema7[];
      if (nul?.type !== "null" || typeof value?.type !== "string") return [k, v];
      const { anyOf: _drop, ...rest } = p;
      void _drop;
      return [k, { ...value, ...rest, type: [value.type, "null"], ...(value.enum ? { enum: [...value.enum, null] } : {}) }];
    }),
  );
  return { ...schema, properties } as JSONSchema7;
}

export async function connectGenieTools(actor: Actor, events: GateEvent[], earlier: DishOption[] = []): Promise<GenieTools> {
  const server = buildMcpServer(actor);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  const client = new Client({ name: "genie", version: "1.0.0" });
  await client.connect(clientT);
  const { tools: mcpTools } = await client.listTools();
  const calls: ToolCallLog[] = [];
  const now: DishOption[] = []; // dishes this turn's searches returned
  let unavailable: string | null = null; // the restaurant they named can't serve them (this turn)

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

  /** The cart can be left over from the city the user lived in before. Other MCP clients may order it, Genie doesn't. */
  async function cartElsewhere() {
    const [item] = (await viewCart(actor)).items;
    return item ? otherCity(actor, item.dish_id) : null;
  }

  const tools: ToolSet = {};
  for (const t of mcpTools) {
    tools[t.name] = dynamicTool({
      description: t.description,
      inputSchema: jsonSchema(shortNullable(t.inputSchema as JSONSchema7)),
      // The model gets a compact view; the UI/trace keep the full structured result.
      toModelOutput: ({ output }) => ({ type: "json", value: compactForModel(t.name, output, replyLanguage(userTexts(events))) as never }),
      execute: async (input) => {
        const args = { ...((input ?? {}) as Record<string, unknown>) };
        if (t.name === "add_to_cart") args.dish_id = cleanDishId(args.dish_id);

        const stuck = t.name === "place_order" || t.name === "preview_order" ? await cartElsewhere() : null;
        if (stuck) {
          calls.push({ name: t.name, input: args, ok: false, code: "OUT_OF_AREA", ms: 0 });
          return { error: { code: "OUT_OF_AREA", message: `The cart is from ${stuck}, which doesn't deliver to ${actor.profile.city}. Nothing was ordered. Tell the user, and offer to find something in ${actor.profile.city} instead.` } };
        }

        if (t.name === "place_order") {
          // ORDER GATE (code, not prompt): see gate.ts
          const d = decidePlaceOrder(events);
          if (!d.allowed) {
            calls.push({ name: t.name, input: args, ok: false, code: d.code, ms: 0 });
            return { error: { code: d.code, message: d.message } };
          }
          // The gate supplies the id the user confirmed and the acknowledgements. Whatever the
          // model passed is ignored: it sometimes invents an id.
          return callMcp(t.name, {
            confirmation_id: d.confirmationId,
            acknowledge_high_value: d.acknowledgeHighValue,
            acknowledge_over_budget: d.acknowledgeOverBudget,
          });
        }

        if (t.name === "add_to_cart" && args.quantity !== 0) {
          // The user named a restaurant we can't offer. Another one needs their say first.
          if (unavailable) {
            calls.push({ name: t.name, input: args, ok: false, code: "RESTAURANT_UNAVAILABLE", ms: 0 });
            return { error: { code: "RESTAURANT_UNAVAILABLE", message: `${unavailable} Don't add a dish from another restaurant yet. Tell the user this, offer 2 or 3 of the options you found with their restaurant names, and wait for their choice.` } };
          }
          const elsewhere = await otherCity(actor, String(args.dish_id ?? ""));
          if (elsewhere) {
            calls.push({ name: t.name, input: args, ok: false, code: "OUT_OF_AREA", ms: 0 });
            return { error: { code: "OUT_OF_AREA", message: `That dish is from ${elsewhere}, which doesn't deliver to ${actor.profile.city}. Search again and use a dish_id from the results.` } };
          }
        }

        const out = await callMcp(t.name, args);
        if (t.name === "search_restaurants") now.push(...dishesIn(out));
        if (t.name === "search_restaurants") unavailable ??= (out as { restaurant_unavailable?: { reason: string } }).restaurant_unavailable?.reason ?? null;
        if (t.name === "preview_order") {
          const ev = previewEvent(out);
          if (ev) events.push(ev);
        }
        // Every cart change gets a fresh preview automatically. Left to the prompt, the
        // model sometimes asked "shall I place it?" with no preview behind the question.
        if (t.name === "add_to_cart" && ((out as { item_count?: number }).item_count ?? 0) > 0 && !(await cartElsewhere())) {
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
    found: { now, earlier },
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}
