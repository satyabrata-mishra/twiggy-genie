import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { dynamicTool, jsonSchema, type ToolSet } from "ai";
import type { JSONSchema7 } from "@ai-sdk/provider";
import { buildMcpServer } from "@/lib/mcp/server";
import { dishNamesIn, findNamedRestaurant, type Actor } from "@/lib/commerce";
import { compactForModel } from "./compact";
import { dishesIn, type DishOption } from "./dishes";
import { swapRefusal, type Swap } from "./swap";
import { cancelNeedsYes, decidePlaceOrder, previewEvent, userTexts, type GateEvent } from "./gate";
import { replyLanguage, wantsBestMatch } from "./language";

/**
 * Genie talks to the SAME Twiggy MCP server that Claude Desktop uses — real MCP
 * protocol (initialize, tools/list, tools/call) over an in-memory transport, so
 * there's no network hop and no second implementation of any tool.
 *
 * The tool list, descriptions and JSON schemas come from tools/list. Genie adds two
 * things in code: the order gate in front of place_order, and an automatic
 * preview_order after every cart change.
 */
export type GenieTools = { tools: ToolSet; close: () => Promise<void>; calls: ToolCallLog[]; found: { now: DishOption[]; earlier: DishOption[]; /** What the last search offered, if it left out dishes for safety or nothing matched. */ closest?: DishOption[] } };
export type ToolCallLog = { name: string; input: unknown; ok: boolean; code?: string; ms: number };

/** Our errors are JSON; the SDK's own input-validation errors are plain text. */
function parseToolError(text: string): { error: { code: string; message: string } } {
  try {
    const parsed = JSON.parse(text);
    if (parsed?.error?.code) return parsed;
  } catch {}
  return { error: { code: "INVALID_INPUT", message: text.slice(0, 300) } };
}

/** Small models sometimes wrap a real id in junk ("$['D0932']"). Keep the id if there is exactly one. */
export function cleanDishId(raw: unknown): string {
  const ids = String(raw ?? "").match(/D\d{4}(?!\d)/g) ?? [];
  return ids.length === 1 ? ids[0] : String(raw ?? "");
}

/** The server checks these limits anyway, and says so. The model doesn't need to read them in every request. */
const LIMITS = ["maxLength", "maxItems", "minimum", "maximum", "exclusiveMinimum"] as const;
/** Genie always gets six restaurants, and a stated allergy already applies to menus (withStatedRules). */
const HIDDEN: Record<string, string[]> = { search_restaurants: ["limit"], get_menu: ["avoid_allergens"], preview_order: ["avoid_allergens"], view_cart: ["avoid_allergens"], place_order: ["avoid_allergens"] };

/** The same schema in fewer tokens: `anyOf: [{type: X}, {type: "null"}]` → `type: [X, "null"]`, without limits. */
function shortSchema(schema: JSONSchema7, tool: string): JSONSchema7 {
  const properties = Object.fromEntries(
    Object.entries(schema.properties ?? {}).filter(([k]) => !HIDDEN[tool]?.includes(k)).map(([k, v]) => {
      const p = v as JSONSchema7;
      const [value, nul] = (p.anyOf ?? []) as JSONSchema7[];
      if (nul?.type !== "null" || typeof value?.type !== "string") return [k, v];
      const { anyOf: _drop, ...rest } = p;
      void _drop;
      const type = { ...value };
      for (const l of LIMITS) delete type[l];
      return [k, { ...type, ...rest, type: [value.type, "null"], ...(value.enum ? { enum: [...value.enum, null] } : {}) }];
    }),
  );
  const { $schema: _version, ...short } = schema;
  void _version;
  return { ...short, properties } as JSONSchema7;
}

const NOT_THAT_DISH = /\b(?:swap|instead|else|other|not|no|without|replace|change)\b/i;
/**
 * A backup model searched with every filter empty for "I'd like a rogan josh", then said there is
 * none. If the model gives no filters but the user named a dish, search for that dish.
 */
async function missingQuery(args: Record<string, unknown>, said: string): Promise<string | null> {
  const empty = ["query", "cuisine", "veg_only", "max_price", "min_rating", "max_eta_minutes", "spice_min", "spice_max"].every((k) => args[k] == null || args[k] === "");
  if (!empty || NOT_THAT_DISH.test(said)) return null;
  return (await dishNamesIn(said)).join(", ") || null;
}

/** "Not from Dosa House 41", "I ordered from Dosa House 41 yesterday": named, but not asked for. */
const NOT_THAT_PLACE = /\b(?:not|no|never|except|than|instead of|but|avoid|without|skip|ordered|had|ate|don['’]?t|didn['’]?t)\b[^.,;!?\n]*$/i;
const NOT_THERE_AFTER = /^\s*(?:(?:se|ka|ke|ki)\s+)?(?:nahi|nahin|mat|ke alawa|chhod)\b/i; // "Dosa House 41 se nahi"

/**
 * "Order from Dosa House 41" was searched without the name, so Genie said it isn't listed. If the
 * user names a restaurant in their city and the model's search doesn't, code adds it.
 */
export async function searchQuery(args: Record<string, unknown>, said: string, city: string): Promise<unknown> {
  const place = await findNamedRestaurant(said, city);
  if (!place?.id) return (await missingQuery(args, said)) ?? args.query;
  const at = new RegExp(place.name.replace(/ /g, "[^a-z0-9]+"), "i").exec(said);
  const before = said.slice(0, at?.index ?? 0);
  const after = at ? said.slice(at.index + at[0].length) : "";
  if (NOT_THAT_PLACE.test(before) || NOT_THERE_AFTER.test(after)) return args.query;
  const query = (await missingQuery(args, place.rest)) ?? args.query;
  if (await findNamedRestaurant(String(query ?? ""), city)) return query;
  return [place.name, query].filter(Boolean).join(" ");
}

export async function connectGenieTools(actor: Actor, events: GateEvent[], earlier: DishOption[] = [], swap: Swap | null = null): Promise<GenieTools> {
  const server = buildMcpServer(actor);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  const client = new Client({ name: "genie", version: "1.0.0" });
  await client.connect(clientT);
  const { tools: mcpTools } = await client.listTools();
  const calls: ToolCallLog[] = [];
  const now: DishOption[] = []; // dishes this turn's searches returned
  // Worked out here: given the rule with all its ifs, the model listed dishes for "jain food, gluten free".
  const bestMatch = !earlier.length && !swap && !events.some((e) => e.kind === "preview") && wantsBestMatch(userTexts(events).at(-1) ?? "");
  const found: GenieTools["found"] = { now, earlier, closest: [] };
  let swapped = false; // the swap they asked for is done (this turn)
  let avoid: unknown[] = []; // allergens the model passed on this turn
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

  const tools: ToolSet = {};
  for (const t of mcpTools) {
    tools[t.name] = dynamicTool({
      description: t.description,
      inputSchema: jsonSchema(shortSchema(t.inputSchema as JSONSchema7, t.name)),
      // The model gets a compact view; the UI/trace keep the full structured result.
      toModelOutput: ({ output }) => ({ type: "json", value: compactForModel(t.name, output, replyLanguage(userTexts(events)), bestMatch) as never }),
      execute: async (input) => {
        const args = { ...((input ?? {}) as Record<string, unknown>) };
        if (t.name === "add_to_cart") args.dish_id = cleanDishId(args.dish_id);

        if (t.name === "search_restaurants" && !now.length) args.query = await searchQuery(args, userTexts(events).at(-1) ?? "", actor.profile.city);

        if (t.name === "place_order") {
          // ORDER GATE (code, not prompt): see gate.ts
          const d = decidePlaceOrder(events);
          if (!d.allowed) {
            calls.push({ name: t.name, input: args, ok: false, code: d.code, ms: 0 });
            return { error: { code: d.code, message: d.message } };
          }
          // The gate supplies the id the user confirmed and the acknowledgements. Whatever the
          // model passed is ignored: it sometimes invents an id.
          const order = {
            confirmation_id: d.confirmationId,
            acknowledge_high_value: d.acknowledgeHighValue,
            acknowledge_over_budget: d.acknowledgeOverBudget,
          };
          const placed = await callMcp(t.name, order);
          // The server always refuses the first call for a large order, so that clients ask twice.
          // The gate has already checked in the conversation that this user said yes twice.
          const askedAlready = /_ACK_REQUIRED$/.test((placed as { error?: { code?: string } }).error?.code ?? "") && (d.acknowledgeHighValue || d.acknowledgeOverBudget);
          return askedAlready ? callMcp(t.name, order) : placed;
        }

        // Older orders aren't in the model's history, and it has made ids up. Hand it the real one and let it ask.
        if (t.name === "cancel_order") {
          if (cancelNeedsYes(events)) {
            calls.push({ name: t.name, input: args, ok: false, code: "CANCEL_NEEDS_YES", ms: 0 });
            events.push({ kind: "cancel_asked" });
            return { error: { code: "CANCEL_NEEDS_YES", message: "Nothing is cancelled yet. Name the restaurant (call track_order if you need to), ask the user if they are sure, and stop there." } };
          }
          const res = (await callMcp(t.name, args)) as { error?: { code: string; message: string } };
          if (res.error?.code !== "NOT_FOUND") return res;
          const last = (await callMcp("track_order", {})) as { order_id?: string; status: string; restaurant: { name: string } };
          return last.order_id ? { error: { ...res.error, message: `That order id doesn't exist. The user's most recent order is ${last.order_id} from ${last.restaurant.name}, status ${last.status}. If they already said yes to cancelling it, call cancel_order with that id. Otherwise ask them first.` } } : res;
        }

        if (Array.isArray(args.avoid_allergens)) avoid = [...new Set([...avoid, ...args.avoid_allergens])];

        // A swap is one step: the new dish goes in, then code takes the old one out.
        if (t.name === "add_to_cart" && swap) {
          const removesOld = args.dish_id === swap.old.dish_id && args.quantity === 0;
          if (removesOld && swapped) return callMcp("view_cart", {});
          const refusal = removesOld
            ? { code: "SWAP_ADD_FIRST", message: `Add the new dish first. ${swap.old.name} is then taken out for you.` }
            : !swapped && !swap.options.some((o) => o.dish_id === args.dish_id)
              ? { code: "SWAP_DOESNT_FIT", message: swapRefusal(swap) }
              : null;
          if (refusal) {
            calls.push({ name: t.name, input: args, ok: false, code: refusal.code, ms: 0 });
            return { error: refusal };
          }
          if (!swapped) Object.assign(args, { quantity: args.quantity ?? swap.old.quantity, ...(swap.elsewhere ? { replace_cart: true } : {}) });
        }

        if (t.name === "add_to_cart" && args.quantity !== 0) {
          // The user named a restaurant we can't offer. Another one needs their say first.
          if (unavailable) {
            calls.push({ name: t.name, input: args, ok: false, code: "RESTAURANT_UNAVAILABLE", ms: 0 });
            return { error: { code: "RESTAURANT_UNAVAILABLE", message: `${unavailable} Don't add a dish from another restaurant yet. Tell the user this, offer 2 or 3 of the options you found with their restaurant names, and wait for their choice.` } };
          }
        }

        let out = await callMcp(t.name, args);
        if (t.name === "add_to_cart" && swap && !swapped && !("error" in out)) {
          swapped = true;
          const old = { dish_id: swap.old.dish_id, mode: "set", quantity: 0 };
          if ((out as { items: { dish_id: string }[] }).items.some((i) => i.dish_id === old.dish_id)) out = await callMcp("add_to_cart", old);
        }
        if (t.name === "search_restaurants") {
          now.push(...dishesIn(out));
          const o = out as { closest_options?: unknown; hidden_for_safety?: { count: number } };
          found.closest = o.closest_options || o.hidden_for_safety?.count ? dishesIn(out) : [];
        }
        if (t.name === "search_restaurants") unavailable ??= (out as { restaurant_unavailable?: { reason: string } }).restaurant_unavailable?.reason ?? null;
        if (t.name === "preview_order") {
          const ev = previewEvent(out);
          if (ev) events.push(ev);
        }
        // Every cart change gets a fresh preview automatically. Left to the prompt, the
        // model sometimes asked "shall I place it?" with no preview behind the question.
        if (t.name === "add_to_cart" && ((out as { item_count?: number }).item_count ?? 0) > 0) {
          const preview = await callMcp("preview_order", avoid.length ? { avoid_allergens: avoid } : {});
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
    found,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}
