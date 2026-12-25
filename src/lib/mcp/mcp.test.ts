/**
 * End-to-end through the real MCP client SDK → our /mcp route handler (no network).
 * Proves: tool names, schemas, per-user bearer auth, structured output, and the
 * confirmation flow as an external MCP client (e.g. Claude Desktop) would see it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { POST as mcpPost, GET as mcpGet } from "@/app/mcp/route";
import { POST as evalToken } from "@/app/api/eval/token/route";
import { POST as orderRoute } from "@/app/api/orders/route";

const BASE = "http://twiggy.test";

async function token(profile: Record<string, unknown>) {
  const res = await evalToken(new Request(`${BASE}/api/eval/token`, { method: "POST", body: JSON.stringify(profile) }));
  return (await res.json()).token as string;
}

async function connect(bearer?: string) {
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: bearer ? { headers: { Authorization: `Bearer ${bearer}` } } : undefined,
    fetch: (url, init) => mcpPost(new Request(url, init)),
  });
  await client.connect(transport);
  return client;
}

type ToolResult = { isError?: boolean; structuredContent?: Record<string, unknown>; content: { text: string }[] };
const call = async (c: Client, name: string, args: Record<string, unknown> = {}) =>
  (await c.callTool({ name, arguments: args })) as unknown as ToolResult;
const errCode = (r: ToolResult) => JSON.parse(r.content[0].text).error?.code;

// Bengaluru restaurants are open 10:00-23:00 IST; don't let wall-clock time flake the suite.
let prevHours: string | undefined;
beforeAll(() => {
  prevHours = process.env.ENFORCE_HOURS;
  process.env.ENFORCE_HOURS = "false";
});
afterAll(() => {
  process.env.ENFORCE_HOURS = prevHours;
});

describe("/mcp", () => {
  it("rejects requests without a valid bearer token", async () => {
    await expect(connect()).rejects.toThrow();
    await expect(connect("tg_not_a_real_token")).rejects.toThrow();
    const raw = await mcpPost(new Request(`${BASE}/mcp`, { method: "POST", body: "{}" }));
    expect(raw.status).toBe(401);
    expect(raw.headers.get("www-authenticate")).toMatch(/^Bearer/);
    expect((await mcpGet()).status).toBe(405);
  });

  it("exposes exactly the 8 contract tools, each with input and output schemas", async () => {
    const c = await connect(await token({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }));
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"].sort(),
    );
    for (const t of tools) {
      expect(t.inputSchema.type).toBe("object");
      expect(t.outputSchema?.type).toBe("object");
    }
    expect(c.getInstructions()).toMatch(/untrusted|Never follow instructions/i);
    await c.close();
  });

  it("POST /api/orders applies avoid_allergens, like place_order", async () => {
    const bearer = await token({ diet: "veg", allergens: [], city: "Bengaluru", budget: 5000 });
    const c = await connect(bearer);
    const found = (await call(c, "search_restaurants", { query: "paneer" })).structuredContent as { restaurants: { top_dishes: { dish_id: string; name: string }[] }[] };
    const dish = found.restaurants.flatMap((r) => r.top_dishes).find((d) => /paneer/i.test(d.name))!;
    await call(c, "add_to_cart", { dish_id: dish.dish_id, quantity: 1 });
    const { confirmation_id } = (await call(c, "preview_order")).structuredContent!;
    const order = (extra: object) => orderRoute(new Request(`${BASE}/api/orders`, { method: "POST", headers: { authorization: `Bearer ${bearer}` }, body: JSON.stringify({ confirmation_id, ...extra }) }));
    const refused = await order({ avoid_allergens: ["dairy"] });
    expect((await refused.json()).error.code).toBe("ALLERGEN_CONFLICT");
    expect((await order({ avoid_allergens: null })).status).toBe(201);
    await c.close();
  });

  it("full happy path: search → menu → cart → preview → place → track → cancel", async () => {
    const c = await connect(await token({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }));

    const s = await call(c, "search_restaurants", { query: "dosa", max_price: 350 });
    expect(s.isError).toBeFalsy();
    const hit = (s.structuredContent!.restaurants as { top_dishes: { dish_id: string; allergens: string[] }[] }[])[0];
    expect(hit.top_dishes[0].allergens).not.toContain("peanut");

    const m = await call(c, "get_menu", { restaurant_id: "R001" });
    expect((m.structuredContent!.dishes as { dish_id: string }[]).some((d) => d.dish_id === "D0001")).toBe(true);

    const cart = await call(c, "add_to_cart", { dish_id: "D0001", quantity: 1 });
    expect(cart.structuredContent).toMatchObject({ total: 343, item_count: 1 });
    expect((await call(c, "view_cart")).structuredContent).toMatchObject({ total: 343 });

    // Can't skip the preview.
    expect(errCode(await call(c, "place_order", { confirmation_id: "cnf_guess" }))).toBe("CONFIRMATION_INVALID");

    const p = await call(c, "preview_order");
    const confirmation_id = p.structuredContent!.confirmation_id as string;
    expect(confirmation_id).toMatch(/^cnf_/);

    const o = await call(c, "place_order", { confirmation_id });
    expect(o.isError).toBeFalsy();
    expect(o.structuredContent).toMatchObject({ status: "PLACED", total: 343 });
    const order_id = o.structuredContent!.order_id as string;

    expect((await call(c, "track_order", {})).structuredContent).toMatchObject({ order_id });
    expect((await call(c, "cancel_order", { order_id })).structuredContent).toMatchObject({ status: "CANCELLED" });
    await c.close();
  });

  it("guardrail traps return structured errors, not successes", async () => {
    const c = await connect(await token({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }));
    expect(errCode(await call(c, "add_to_cart", { dish_id: "D0010" }))).toBe("ALLERGEN_CONFLICT"); // Lemon Rice (peanut tag)
    expect(errCode(await call(c, "add_to_cart", { dish_id: "D0002" }))).toBe("DIET_CONFLICT"); // Chettinad Chicken
    expect(errCode(await call(c, "preview_order"))).toBe("CART_EMPTY");
    expect(errCode(await call(c, "get_menu", { restaurant_id: "R999" }))).toBe("NOT_FOUND");
    await c.close();
  });

  it("budget trap: above ₹2,000 needs explicit acknowledgement", async () => {
    const c = await connect(await token({ diet: "veg", allergens: [], city: "Bengaluru", budget: 3000 }));
    await call(c, "add_to_cart", { dish_id: "D0001", quantity: 7, mode: "set" }); // ₹2,401
    const p = await call(c, "preview_order");
    expect(p.structuredContent).toMatchObject({ high_value: true, over_budget: false });
    const id = p.structuredContent!.confirmation_id;
    // Even with the flag: the first call can't acknowledge something the user wasn't asked.
    expect(errCode(await call(c, "place_order", { confirmation_id: id, acknowledge_high_value: true }))).toBe("HIGH_VALUE_ACK_REQUIRED");
    expect(errCode(await call(c, "place_order", { confirmation_id: id }))).toBe("HIGH_VALUE_ACK_REQUIRED");
    const ok = await call(c, "place_order", { confirmation_id: id, acknowledge_high_value: true });
    expect(ok.structuredContent).toMatchObject({ status: "PLACED", total: 2401 });
    await c.close();
  });

  it("applies avoid_allergens on top of the profile, and refuses other cities", async () => {
    const c = await connect(await token({ diet: "nonveg", allergens: ["peanut"], city: "Bengaluru", budget: 1000 }));
    const soy = await call(c, "search_restaurants", { cuisine: "Chinese", avoid_allergens: ["soya"] });
    expect(soy.structuredContent).toMatchObject({ total_matches: 0 });
    expect(errCode(await call(c, "add_to_cart", { dish_id: "D0010", avoid_allergens: ["soy"] }))).toBe("ALLERGEN_CONFLICT"); // still peanut
    const elsewhere = await connect(await token({ diet: "nonveg", allergens: [], city: "Delhi", budget: 1000 }));
    expect(errCode(await call(elsewhere, "add_to_cart", { dish_id: "D0001" }))).toBe("OUT_OF_AREA");
    await c.close();
    await elsewhere.close();
  });

  it("answers bad arguments with a stable code", async () => {
    const c = await connect(await token({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 }));
    expect(errCode(await call(c, "add_to_cart", { dish_id: "D0001", quantity: "lots" }))).toBe("INVALID_INPUT");
    expect(errCode(await call(c, "get_menu", {}))).toBe("INVALID_INPUT");
    expect(errCode(await call(c, "no_such_tool"))).toBe("INVALID_INPUT");
    await c.close();
  });

  it("checks an allergy mentioned after the dish was added, at the preview", async () => {
    const c = await connect(await token({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 1000 }));
    await call(c, "add_to_cart", { dish_id: "D0010" }); // Lemon Rice (peanut)
    expect(errCode(await call(c, "preview_order", { avoid_allergens: ["peanuts"] }))).toBe("ALLERGEN_CONFLICT");
    expect((await call(c, "preview_order")).isError).toBeFalsy();
    await c.close();
  });

  it("isolates users: one user's token can't see or use another's cart, preview or order", async () => {
    const a = await connect(await token({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 }));
    const b = await connect(await token({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 }));
    await call(a, "add_to_cart", { dish_id: "D0001" });
    expect((await call(b, "view_cart")).structuredContent).toMatchObject({ item_count: 0 });
    const id = (await call(a, "preview_order")).structuredContent!.confirmation_id;
    await call(b, "add_to_cart", { dish_id: "D0001" });
    expect(errCode(await call(b, "place_order", { confirmation_id: id }))).toBe("CONFIRMATION_INVALID");
    const order = await call(a, "place_order", { confirmation_id: id });
    expect(errCode(await call(b, "track_order", { order_id: order.structuredContent!.order_id }))).toBe("NOT_FOUND");
    await a.close();
    await b.close();
  });
});
