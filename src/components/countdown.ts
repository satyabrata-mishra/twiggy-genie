import { useEffect, useRef, useState } from "react";

/** Every screen counts down from the server's number, so they agree even if a phone's clock is wrong. */
export function useSecondsLeft(fromServer: number) {
  const [left, setLeft] = useState(fromServer);
  const end = useRef(0);
  useEffect(() => {
    const now = performance.now();
    // The server rounds, and answers take a moment. Only a real difference may move the clock.
    if (Math.abs(end.current - (now + fromServer * 1000)) > 1500) end.current = now + fromServer * 1000;
    const tick = () => setLeft(Math.max(0, Math.ceil((end.current - performance.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [fromServer]);
  return left;
}

export const clock = (s: number) => {
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(sec).padStart(2, "0")}`;
};

const mix = (to: string, share: number, from: string) => `color-mix(in oklab, ${to} ${Math.round(share * 100)}%, ${from})`;

/** Green until 3 minutes are left, amber at 1:30, red for the last 15 seconds, and everything in between. */
export function timerColor(left: number) {
  if (left >= 180) return "var(--leaf)";
  return left >= 90 ? mix("var(--warn)", (180 - left) / 90, "var(--leaf)") : mix("var(--chili)", Math.min(1, (90 - left) / 75), "var(--warn)");
}
/** The bar around it takes on more of that colour as the time runs out. */
export function timerBar(left: number) {
  const near = Math.min(1, Math.max(0, (180 - left) / 165));
  return { borderColor: mix(timerColor(left), near, "var(--line)"), backgroundColor: mix(timerColor(left), near * 0.14, "var(--surface)") };
}
/** One step a second, so each fades into the next. */
export const fade = "transition-colors duration-1000 ease-linear";
