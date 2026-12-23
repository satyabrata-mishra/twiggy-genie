import { describe, expect, it } from "vitest";
import { mealTime } from "@/lib/kernel";
import { replyLanguage } from "./language";

describe("replyLanguage", () => {
  it.each([
    [["order something spicy under 300"], "English"],
    [["kuch halka khana hai, jaldi"], "Hinglish"],
    [["mujhe biryani chahiye", "Yes, place it"], "Hinglish"],
    [["मुझे डोसा चाहिए"], "Hindi"],
    [["kuch meetha chahiye", "show me two cheap dessert places please"], "English"],
    [["make it two"], "English"],
    [[], "English"],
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
