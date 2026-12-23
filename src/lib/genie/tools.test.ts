/** Genie's tool layer without an LLM: auto-preview and the order gate over the real MCP server. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { UIMessage } from "ai";
import dishes from "../../../data/dishes.json";
import { createEvalUser, resolveToken } from "@/lib/auth/users";
import { profileInputSchema } from "@/lib/auth/profile";
import { fallbackFetch, GENIE_FALLBACK_MODELS, gateEventsFromUIMessages, MAX_STEPS, placeOnYes, retryBadToolCall } from "./agent";
import { compactForModel } from "./compact";
import type { GateEvent } from "./gate";
import { cleanDishId, connectGenieTools, type GenieTools } from "./tools";

let prev: string | undefined;
beforeAll(() => {
  prev = process.env.ENFORCE_HOURS;
  process.env.ENFORCE_HOURS = "false";
});
afterAll(() => {
  if (prev === undefined) delete process.env.ENFORCE_HOURS;
  else process.env.ENFORCE_HOURS = prev;
});

async function setup(budget = 1000) {
  const { token } = await createEvalUser(profileInputSchema.parse({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget }));
  const a = (await resolveToken(token, "api"))!;
  const events: GateEvent[] = [];
  const genie = await connectGenieTools({ userId: a.user.id, profile: a.profile }, events);
  return { genie, events };
}
type Out = Record<string, unknown> & { error?: { code: string }; preview?: { confirmation_id: string }; status?: string };
const exec = (g: GenieTools, name: string, input: unknown) =>
  (g.tools[name].execute as unknown as (i: unknown, o: unknown) => Promise<Out>)(input, { toolCallId: "t", messages: [] });

describe("genie tools", () => {
  it("previews automatically on every cart change and still waits for the user", async () => {
    const { genie, events } = await setup();
    events.push({ kind: "user", text: "yes order a dosa" });
    const cart = await exec(genie, "add_to_cart", { dish_id: "D0001" });
    const id = cart.preview!.confirmation_id;
    expect(id).toMatch(/^cnf_/);
    expect((await exec(genie, "place_order", { confirmation_id: id })).error?.code).toBe("AWAITING_USER_CONFIRMATION");
    events.push({ kind: "user", text: "Yes, place it" });
    // the model's id is irrelevant: the gate uses the one the user confirmed
    expect((await exec(genie, "place_order", { confirmation_id: "conf_123456" })).status).toBe("PLACED");
    await genie.close();
  });

  it("ignores acknowledgement flags set by the model", async () => {
    const { genie, events } = await setup(100);
    const cart = await exec(genie, "add_to_cart", { dish_id: "D0001" });
    events.push({ kind: "user", text: "yes" });
    const out = await exec(genie, "place_order", { confirmation_id: cart.preview!.confirmation_id, acknowledge_over_budget: true });
    expect(out.error?.code).toBe("AWAITING_SECOND_CONFIRMATION");
    await genie.close();
  });

  it("returns readable errors, including the SDK's own input validation", async () => {
    const { genie } = await setup();
    expect((await exec(genie, "add_to_cart", { dish_id: "D0010" })).error?.code).toBe("ALLERGEN_CONFLICT");
    expect((await exec(genie, "add_to_cart", { dish_id: "D0001", quantity: 999 })).error?.code).toBe("INVALID_INPUT");
    await genie.close();
  });

  it("refuses a dish from another city (a guessed id)", async () => {
    const { genie } = await setup();
    const pune = (dishes as { id: string; restaurant_id: string }[]).find((d) => d.restaurant_id === "R041")!; // Pune
    expect((await exec(genie, "add_to_cart", { dish_id: pune.id })).error?.code).toBe("OUT_OF_AREA");
    expect((await exec(genie, "add_to_cart", { dish_id: "D0001" })).item_count).toBe(1);
    await genie.close();
  });

  it("treats null optional arguments as not given", async () => {
    const { genie } = await setup();
    const found = await exec(genie, "search_restaurants", { query: "dosa", cuisine: null, max_price: null, spice_min: null, sort: null });
    expect(found.total_matches).toBeGreaterThan(0);
    expect((await exec(genie, "add_to_cart", { dish_id: "D0001", quantity: null, mode: null })).item_count).toBe(1);
    await genie.close();
  });

  it("rebuilds the gate from chat history and shows the model a compact preview", async () => {
    const { genie } = await setup();
    const output = await exec(genie, "add_to_cart", { dish_id: "D0001" });
    const messages = [
      { id: "1", role: "user", parts: [{ type: "text", text: "dosa" }] },
      { id: "2", role: "assistant", parts: [{ type: "dynamic-tool", toolName: "add_to_cart", toolCallId: "t", state: "output-available", input: {}, output }] },
    ] as unknown as UIMessage[];
    expect(gateEventsFromUIMessages(messages).map((e) => e.kind)).toEqual(["user", "preview"]);
    expect(JSON.stringify(compactForModel("add_to_cart", output))).toContain(output.preview!.confirmation_id);
    await genie.close();
  });
});

describe("agent helpers", () => {
  const preview: GateEvent = { kind: "preview", confirmationId: "cnf_1", total: 300, highValue: false, overBudget: false, signature: "a" };
  const yes: GateEvent = { kind: "user", text: "yes" };

  it("goes straight to place_order only for a confirmed, non-empty cart, on the first step", () => {
    expect(placeOnYes([preview, yes], 1)({ stepNumber: 0 })?.toolChoice).toMatchObject({ toolName: "place_order" });
    expect(placeOnYes([preview, yes], 1)({ stepNumber: 1 })).toBeUndefined();
    expect(placeOnYes([preview, yes], 0)({ stepNumber: 0 })).toBeUndefined(); // "ok" after the order went through
    expect(placeOnYes([preview, { kind: "user", text: "make it two" }], 1)({ stepNumber: 0 })).toBeUndefined();
    expect(placeOnYes([{ ...preview, highValue: true }, yes], 1)({ stepNumber: 0 })).toBeUndefined();
  });

  it("keeps the last step for a reply, so a turn never ends in silence", () => {
    expect(placeOnYes([], 0)({ stepNumber: MAX_STEPS - 1 })?.toolChoice).toBe("none");
    expect(placeOnYes([], 0)({ stepNumber: MAX_STEPS - 2 })).toBeUndefined();
  });

  it("recovers a dish id wrapped in junk, and never picks between two", () => {
    expect(cleanDishId("$[user_id, 'D0932']")).toBe("D0932");
    expect(cleanDishId("R098rD2449q")).toBe("D2449");
    for (const junk of ["Qo5vMz8hYBtFZ9Wj", "D0001 or D0002", "D00011", ""]) expect(cleanDishId(junk)).toBe(junk);
  });

  it("samples again once after a malformed tool call", async () => {
    const replies = [new Response('{"error":{"code":"tool_use_failed"}}', { status: 400 }), new Response("{}", { status: 200 })];
    const res = await retryBadToolCall(async () => replies.shift()!)("https://x.test");
    expect(res.status).toBe(200);
  });

  it("tries each fallback model in turn when rate limited", async () => {
    const seen: string[] = [];
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_u, init) => {
      seen.push(JSON.parse(init!.body as string).model);
      return new Response("{}", { status: 429 });
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await fallbackFetch("https://x.test", { method: "POST", body: JSON.stringify({ model: "main" }) });
    expect(seen).toEqual(["main", ...GENIE_FALLBACK_MODELS]);
    spy.mockRestore();
  });
});
