import { describe, expect, it } from "vitest";
import { mealTime } from "@/lib/kernel";
import { replyLanguage, wantsAnything } from "./language";

describe("replyLanguage", () => {
  it.each([
    [["order something spicy under 300"], "English"],
    [["kuch halka khana hai, jaldi"], "Hinglish"],
    [["mujhe biryani chahiye", "Yes, place it"], "Hinglish"],
    [["मुझे डोसा चाहिए"], "Hindi"],
    [["kuch meetha chahiye", "show me two cheap dessert places please"], "English"],
    [["make it two"], "English"],
    [[], "English"],
    [["kuch teekha chahiye", "Yes, continue", "Yes, ₹144 over budget is fine"], "Hinglish"],
    [["kuch teekha chahiye", "Swap it for Masala Dosa from Sweet Corner 85"], "Hinglish"], // sent by a button
    [["kuch teekha chahiye", "I'll take the Masala Dosa from Sweet Corner 85"], "Hinglish"],
  ])("%j → %s", (msgs, lang) => expect(replyLanguage(msgs)).toBe(lang));
});

describe("mealTime (IST)", () => {
  it.each([
    ["2026-12-23T02:30:00Z", "breakfast"], // 08:00
    ["2026-12-23T07:30:00Z", "lunch"], // 13:00
    ["2026-12-23T11:30:00Z", "evening snack"], // 17:00
    ["2026-12-23T15:00:00Z", "dinner"], // 20:30
    ["2026-12-23T19:00:00Z", "late night"], // 00:30
  ])("%s is %s", (t, meal) => expect(mealTime(new Date(t))).toBe(meal));
});

describe("wantsAnything", () => {
  it.each(["surprise me with something nice", "Something nice", "I'm hungry!", "kuch accha khilao", "Mujhe bhook lagi hai", "मुझे कुछ अच्छा चाहिए", "anything"])("yes: %s", (t) => expect(wantsAnything(t)).toBe(true));
  it.each(["something spicy", "something nice under 300", "kuch halka khana hai, jaldi", "surprise me with a dessert", "what is good here?", "yes", "hi", "my usual", "make it two", "मुझे प्रॉन करी चाहिए"])("no: %s", (t) => expect(wantsAnything(t)).toBe(false));
});
