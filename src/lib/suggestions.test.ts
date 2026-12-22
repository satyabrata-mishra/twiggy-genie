import { describe, expect, it } from "vitest";
import { parseQuery } from "@/lib/commerce";
import { timeSuggestions, weatherSuggestion } from "./suggestions";

describe("suggestions", () => {
  it("fit the time of day and the weather", () => {
    expect(timeSuggestions(new Date("2026-12-23T02:30:00Z"))[0]).toMatch(/breakfast/);
    expect(timeSuggestions(new Date("2026-12-23T15:00:00Z"))[0]).toMatch(/Dinner/);
    expect(weatherSuggestion({ temperature: 24, rain: true }, "Pune")).toMatchObject({ reason: "Raining in Pune" });
    expect(weatherSuggestion({ temperature: 36, rain: false }, "Pune")?.text).toMatch(/light/);
    expect(weatherSuggestion({ temperature: 24, rain: false }, "Pune")).toBeNull();
    expect(weatherSuggestion(null, "Pune")).toBeNull();
  });
  it("never leave a stray word that would match no dish", () => {
    const all = ["02:30", "07:30", "11:30", "15:00", "19:00"].flatMap((t) => timeSuggestions(new Date(`2026-12-23T${t}:00Z`)));
    const weather = [{ temperature: 20, rain: true }, { temperature: 40, rain: false }, { temperature: 5, rain: false }].map((w) => weatherSuggestion(w, "Pune")!.text);
    for (const s of [...all, ...weather]) expect(parseQuery(s).tokens, s).toEqual([]);
  });
});
