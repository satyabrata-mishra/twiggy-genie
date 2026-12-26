import { expect, it } from "vitest";
import { clock, timerColor } from "./countdown";

it("fades from green to amber to red as the time runs out", () => {
  expect(timerColor(600)).toBe("var(--leaf)");
  expect(timerColor(180)).toBe("var(--leaf)");
  expect(timerColor(135)).toBe("color-mix(in oklab, var(--warn) 50%, var(--leaf))");
  expect(timerColor(90)).toBe("color-mix(in oklab, var(--warn) 100%, var(--leaf))");
  expect(timerColor(89)).toBe("color-mix(in oklab, var(--chili) 1%, var(--warn))");
  for (const s of [15, 1, 0]) expect(timerColor(s)).toBe("color-mix(in oklab, var(--chili) 100%, var(--warn))");
});

it("shows minutes and seconds", () => {
  expect([clock(600), clock(65), clock(9)]).toEqual(["10:00", "1:05", "0:09"]);
});
