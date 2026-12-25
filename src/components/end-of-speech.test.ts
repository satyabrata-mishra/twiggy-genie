import { describe, expect, it } from "vitest";
import { endOfSpeech, NOTHING_MS, PAUSE_MS, type Heard } from "./end-of-speech";

/** Plays [seconds, loudness] parts, sampled every 50 ms with some wobble. Speech dips between words. Returns when it stopped. */
function play(parts: [seconds: number, level: number, kind?: "speech"][], room = 0.002): { heard: Heard; at: number } {
  const listen = endOfSpeech();
  let at = 0;
  for (const [seconds, level, kind] of parts)
    for (const end = at + seconds * 1000; at < end; at += 50) {
      const wobble = 1 + 0.2 * Math.sin(at / 70);
      const between = kind && at % 400 >= 300;
      const heard = listen(at, room * wobble + (between ? 0 : level * wobble));
      if (heard !== "listening") return { heard, at };
    }
  return { heard: "listening", at };
}

describe("noticing the end of speech", () => {
  it.each([
    ["a quiet room", 0.002, 0.1],
    ["a soft voice", 0.002, 0.03],
    ["a loud fan", 0.03, 0.2],
    ["digital silence between words", 0, 0.1],
  ])("stops one pause after the last word: %s", (_, room, voice) => {
    const r = play([[1, 0], [3, voice, "speech"], [5, 0]], room);
    expect(r.heard).toBe("finished");
    expect(r.at).toBeGreaterThanOrEqual(4000 + PAUSE_MS - 200);
    expect(r.at).toBeLessThanOrEqual(4000 + PAUSE_MS + 200);
  });
  it("hears a short yes, also when it comes straight away", () => {
    expect(play([[1, 0], [0.3, 0.1], [4, 0]]).heard).toBe("finished");
    const r = play([[0.7, 0.1, "speech"], [4, 0]]);
    expect(r.heard).toBe("finished");
    expect(r.at).toBeLessThan(2600);
  });
  it("waits through a breath in the middle of an order", () => {
    const r = play([[1, 0], [1, 0.1, "speech"], [1.2, 0], [2, 0.1, "speech"], [4, 0]]);
    expect(r).toMatchObject({ heard: "finished" });
    expect(r.at).toBeGreaterThan(5200 + PAUSE_MS - 200);
  });
  it("doesn't cut off a long sentence", () => {
    expect(play([[0.5, 0], [20, 0.1, "speech"]]).heard).toBe("listening");
    const breathless = Array.from({ length: 8 }, () => [[2.2, 0.1], [0.1, 0]] as [number, number][]).flat();
    expect(play([[0.5, 0], ...breathless]).heard).toBe("listening");
  });
  it("gives up when nobody speaks, also with a fan or a click", () => {
    for (const r of [play([[12, 0]]), play([[12, 0]], 0.03), play([[2, 0], [0.05, 0.3], [12, 0]])]) expect(r).toEqual({ heard: "nothing", at: NOTHING_MS });
  });
});
