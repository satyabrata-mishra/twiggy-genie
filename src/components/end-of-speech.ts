/** What the recorder should do: keep going, stop because the user finished, or stop because nobody spoke. */
export type Heard = "listening" | "finished" | "nothing";

/** Long enough for a breath or an "umm" in the middle of an order. */
export const PAUSE_MS = 1500;
export const NOTHING_MS = 8000;
/** Louder than this can be speech. Below it is a quiet room. */
const QUIET = 0.01;
const WARM_UP_MS = 300; // microphones often start silent or with a click
const SPEECH_MS = 150; // shorter than "yes", longer than a click
const RECENT_MS = 3000;

/**
 * Notices when someone stops speaking. Call it often with the time and the loudness (RMS, 0 to 1).
 * Speech is judged against the room: a fan raises the bar, and the short dips between words
 * lower it again.
 */
export function endOfSpeech() {
  let start: number | null = null;
  let last = 0;
  let recent: { at: number; level: number }[] = [];
  let loudFor = 0;
  let spoke = false;
  let lastLoud = 0;

  return (at: number, level: number): Heard => {
    start ??= last = at;
    // A page in the background gets few samples, and one of them shouldn't count as long speech.
    const step = Math.min(at - last, 100);
    last = at;
    if (at - start < WARM_UP_MS) return "listening";

    recent = [...recent.filter((r) => at - r.at < RECENT_MS), { at, level }];
    const room = Math.min(...recent.map((r) => r.level));
    const bar = Math.max(QUIET, room * 2);

    if (level > bar) {
      loudFor += step;
      if (loudFor >= SPEECH_MS) spoke = true;
      lastLoud = at;
    } else if (at - lastLoud > 200) loudFor = 0;

    if (spoke) return at - lastLoud >= PAUSE_MS ? "finished" : "listening";
    return at - start >= NOTHING_MS ? "nothing" : "listening";
  };
}
