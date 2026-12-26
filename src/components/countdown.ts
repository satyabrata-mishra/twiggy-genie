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
