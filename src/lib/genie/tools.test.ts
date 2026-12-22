/** Genie's tool layer without an LLM: auto-preview and the order gate over the real MCP server. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { createEvalUser, resolveToken } from "@/lib/auth/users";
import { profileInputSchema } from "@/lib/auth/profile";
import { gateEventsFromUIMessages } from "./agent";
import { compactForModel } from "./compact";
import type { GateEvent } from "./gate";
import { connectGenieTools, type GenieTools } from "./tools";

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
    expect((await exec(genie, "place_order", { confirmation_id: id })).status).toBe("PLACED");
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
