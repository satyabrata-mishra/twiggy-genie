import type { UIMessage } from "ai";
import { expect, it } from "vitest";
import { profileInputSchema } from "@/lib/auth/profile";
import { createEvalUser } from "@/lib/auth/users";
import { saveChat, savedChat, sharesLogin } from "@/lib/chats";
import { avoidedSoFar, gateEventsFromUIMessages, sinceLastOrder, userTexts } from "@/lib/genie/gate";
import { toSave } from "./saved-chat";

let n = 0;
const says = (role: "user" | "assistant", text: string, ...tools: object[]) => ({ id: `m${n++}`, role, parts: [...tools, { type: "text", text }] }) as unknown as UIMessage;
const tool = (toolName: string, input: object, output: object) => ({ type: "dynamic-tool", toolName, toolCallId: `c${n++}`, state: "output-available", input, output });
const search = () => tool("search_restaurants", { query: "dosa" }, { restaurants: "x".repeat(20_000) });
const small = Array.from({ length: 50 }, () => [says("user", "more"), says("assistant", "Here.", search())]).flat();

it("shortens a long chat without losing an allergy, or the order that ended a budget", () => {
  const chat = [
    says("user", "I'm allergic to soy, under 300"),
    says("assistant", "Noted.", tool("search_restaurants", { avoid_allergens: ["mustard"] }, {})),
    says("assistant", "Placed.", tool("place_order", {}, { order_id: "ord_1" })),
    ...small,
  ];
  const kept = toSave(chat);
  const said = (m: UIMessage[]) => userTexts(gateEventsFromUIMessages(m));
  expect(said(kept)).toEqual(said(chat));
  expect(avoidedSoFar(kept)).toEqual(["mustard"]);
  expect(said(sinceLastOrder(kept))).not.toContain("I'm allergic to soy, under 300");
  expect(kept.slice(-40)).toEqual(chat.slice(-40));
  expect(JSON.stringify(kept).length).toBeLessThan(JSON.stringify(chat).length / 2);
});

it("keeps one chat per account, and deletes an empty one", async () => {
  const user = async () => (await createEvalUser(profileInputSchema.parse({ diet: "veg", allergens: [], city: "Delhi", budget: 500 }))).userId;
  const [a, b] = [await user(), await user()];
  const chat = [says("user", "dosa"), says("assistant", "Here.", search())];
  expect(await savedChat(a)).toEqual([]);
  await saveChat(a, chat);
  await saveChat(a, [...chat, says("user", "two")]);
  expect(await savedChat(a)).toHaveLength(3);
  expect((await savedChat(a))[1]).toEqual(chat[1]);
  expect(await savedChat(b)).toEqual([]);
  await saveChat(a, []);
  expect(await savedChat(a)).toEqual([]);
});

it("knows the shared demo logins", () => {
  expect(sharesLogin("Jain@demo.twiggy.dev")).toBe(true);
  expect(sharesLogin("someone@example.com")).toBe(false);
});
