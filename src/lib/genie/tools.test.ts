/** Genie's tool layer without an LLM: auto-preview and the order gate over the real MCP server. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generateText, streamText, type UIMessage } from "ai";
import dishes from "../../../data/dishes.json";
import { createEvalUser, resolveToken } from "@/lib/auth/users";
import { profileInputSchema } from "@/lib/auth/profile";
import { fallbackFetch, GENIE_FALLBACK_MODELS, gateEventsFromUIMessages, genieModel, genieProviderOptions, genieStopWhen, MAX_STEPS, prepareGenieStep, retryBadToolCall } from "./agent";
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

  it("never swaps a named restaurant without asking", async () => {
    const { genie } = await setup();
    const found = await exec(genie, "search_restaurants", { query: "Spice House 7" });
    expect(JSON.stringify(compactForModel("search_restaurants", found))).toContain("no restaurant called Spice House 7");
    await exec(genie, "search_restaurants", { query: "" }); // a second search doesn't lift it
    expect((await exec(genie, "add_to_cart", { dish_id: "D0001" })).error?.code).toBe("RESTAURANT_UNAVAILABLE");
    await genie.close();
  });

  it("tells the model to say why an order needs a second yes", async () => {
    const note = async (budget: number, quantity: number) => {
      const { genie } = await setup(budget);
      const out = await exec(genie, "add_to_cart", { dish_id: "D0001", quantity });
      await genie.close();
      return (compactForModel("add_to_cart", out) as { preview: { note: string } }).preview.note;
    };
    expect(await note(1000, 1)).toMatch(/Do NOT write the price, total/);
    expect(await note(100, 1)).toMatch(/over their ₹100 budget/);
    expect(await note(5000, 10)).toMatch(/above ₹2,000/);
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

  it("places the order in code only for a confirmed, non-empty cart, on the first step", () => {
    const placed = (events: GateEvent[], items: number, stepNumber = 0) => !!(prepareGenieStep(events, items)({ stepNumber }) as { model?: unknown } | undefined)?.model;
    expect(placed([preview, yes], 1)).toBe(true);
    expect(placed([preview, yes], 1, 1)).toBe(false);
    expect(placed([preview, yes], 0)).toBe(false); // "ok" after the order went through
    expect(placed([preview, { kind: "user", text: "make it two" }], 1)).toBe(false);
    expect(placed([{ ...preview, highValue: true }, yes], 1)).toBe(false);
  });

  it.each(["generate", "stream"])("a yes places one order and the model only writes the reply (%s)", async (mode) => {
    const { genie, events } = await setup();
    await exec(genie, "add_to_cart", { dish_id: "D0001" });
    events.push({ kind: "user", text: "Yes, place it" });
    // A stand-in for Groq: counts requests and answers with plain text.
    let requests = 0;
    const spy = vi.fn(async (_u: unknown, init?: RequestInit) => {
      requests++;
      expect(init!.body as string).toContain("PLACED"); // it sees the finished order
      const base = { id: "1", created: 1, model: "m" };
      if (mode === "generate") return Response.json({ ...base, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: "Order ho gaya!" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
      const chunk = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
      return new Response(chunk({ role: "assistant", content: "Order ho gaya!" }, null) + chunk({}, "stop") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
    });
    vi.stubEnv("GROQ_API_KEY", "test");
    const options = { model: genieModel("m", spy as unknown as typeof fetch), prompt: "Yes, place it", tools: genie.tools, stopWhen: genieStopWhen, prepareStep: prepareGenieStep(events, 1), providerOptions: genieProviderOptions };
    const text = mode === "generate" ? (await generateText(options)).text : await streamText(options).text;
    vi.unstubAllEnvs();
    expect(text).toBe("Order ho gaya!");
    expect(requests).toBe(1);
    expect(genie.calls.filter((c) => c.name === "place_order").map((c) => c.ok)).toEqual([true]);
    await genie.close();
  });

  it("keeps the last step for a reply, so a turn never ends in silence", () => {
    expect(prepareGenieStep([], 0)({ stepNumber: MAX_STEPS - 1 })).toEqual({ toolChoice: "none" });
    expect(prepareGenieStep([], 0)({ stepNumber: MAX_STEPS - 2 })).toBeUndefined();
  });

  it("recovers a dish id wrapped in junk, and never picks between two", () => {
    expect(cleanDishId("$[user_id, 'D0932']")).toBe("D0932");
    expect(cleanDishId("R098rD2449q")).toBe("D2449");
    for (const junk of ["Qo5vMz8hYBtFZ9Wj", "D0001 or D0002", "D00011", ""]) expect(cleanDishId(junk)).toBe(junk);
  });

  describe("a malformed tool call inside a stream", () => {
    const chunk = (delta: object) => `data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`;
    const bad = `data: ${JSON.stringify({ error: { message: "Tool call validation failed: attempted to call tool 'add_to_cart<|channel|>assistant'", type: "invalid_request_error" } })}\n\n`;
    const thinking = chunk({ reasoning: "Tool call validation failed is only a thought" });
    // Small pieces, so events arrive cut in half as they do on a network.
    const stream = (text: string) => {
      const pieces = text.match(/[^]{1,25}/g)!.map((p) => new TextEncoder().encode(p));
      return new Response(new ReadableStream({ pull: (c) => (pieces.length ? c.enqueue(pieces.shift()!) : c.close()) }), { headers: { "content-type": "text/event-stream" } });
    };
    const run = async (...replies: string[]) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const base = vi.fn(async () => stream(replies.shift()!));
      const text = await (await retryBadToolCall(base as unknown as typeof fetch)("https://x.test")).text();
      return { text, requests: base.mock.calls.length };
    };
    const good = thinking + chunk({ content: "Here you go ₹99" }) + "data: [DONE]\n\n";

    it("is sampled again, and the user only gets the good reply", async () => {
      expect(await run(thinking + bad, good)).toEqual({ text: good, requests: 2 });
    });
    it("gives up after three tries and passes the error on", async () => {
      expect(await run(bad, bad, bad, good)).toEqual({ text: bad, requests: 3 });
    });
    it("is not repeated once words or a tool call have gone out", async () => {
      const spoke = chunk({ content: "Adding it" }) + bad;
      expect(await run(spoke, good)).toEqual({ text: spoke, requests: 1 });
      const called = chunk({ tool_calls: [{ index: 0, id: "1", function: { name: "add_to_cart", arguments: "{}" } }] }) + bad;
      expect(await run(called, good)).toEqual({ text: called, requests: 1 });
    });
    it("leaves good replies and other errors alone", async () => {
      expect(await run(good)).toEqual({ text: good, requests: 1 });
      const other = `data: ${JSON.stringify({ error: { message: "Rate limit reached" } })}\n\n`;
      expect(await run(other, good)).toEqual({ text: other, requests: 1 });
    });
  });

  it("samples again after a malformed tool call", async () => {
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
