/**
 * Paces Groq calls so a free-tier key never turns a rate limit into a failed eval.
 * It waits BEFORE a call that would exceed the per-minute token limit, retries short
 * 429s, and stops the run cleanly when the daily request quota is nearly used up.
 */
export class QuotaExhausted extends Error {}

export type Pacer = {
  fetch: typeof fetch;
  /** Cumulative counters; diff them around a turn. */
  stats: { requests: number; waitMs: number };
  remainingRequests: () => number | null;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAX_WAIT_MS = 120_000;

/** Groq durations: "690ms", "14m24s", "11h16m48s", "7.66s". */
export function parseDuration(s: string | null): number {
  let ms = 0;
  for (const [, n, u] of (s ?? "").matchAll(/([\d.]+)(ms|h|m|s)/g)) ms += Number(n) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[u as "ms"]!;
  return ms;
}

export function createPacer(log: (s: string) => void = () => {}): Pacer {
  const stats = { requests: 0, waitMs: 0 };
  let tokens: { remaining: number; limit: number; at: number } | null = null;
  let requestsLeft: number | null = null;
  let uncached = 1; // share of the last request that counted towards the limit; cached tokens don't

  async function wait(ms: number, why: string) {
    if (ms <= 0) return;
    log(`   … waiting ${Math.round(ms / 1000)}s (${why})`);
    stats.waitMs += ms;
    await sleep(ms);
  }

  const pacedFetch: typeof fetch = async (input, init) => {
    if (requestsLeft === 0) throw new QuotaExhausted("Daily request quota used up.");
    if (tokens) {
      const perMs = tokens.limit / 60_000;
      const available = Math.min(tokens.limit, tokens.remaining + (Date.now() - tokens.at) * perMs);
      const need = Math.min(tokens.limit * 0.95, (String(init?.body ?? "").length / 3.6) * uncached + 500);
      await wait((need - available) / perMs, "tokens per minute");
    }
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(input, init);
      stats.requests++;
      const h = (k: string) => res.headers.get(`x-ratelimit-${k}`);
      if (h("remaining-tokens")) tokens = { remaining: Number(h("remaining-tokens")), limit: Number(h("limit-tokens")), at: Date.now() };
      if (h("remaining-requests")) requestsLeft = Number(h("remaining-requests"));
      if (res.ok) {
        const u = (await res.clone().json()).usage;
        if (u?.prompt_tokens) uncached = 1 - (u.prompt_tokens_details?.cached_tokens ?? 0) / u.prompt_tokens;
      }
      if (res.status !== 429) return res;
      const retry = Number(res.headers.get("retry-after") ?? 0) * 1000 || parseDuration(h("reset-tokens")) || 15_000;
      if (retry > MAX_WAIT_MS || attempt >= 4) throw new QuotaExhausted(`Groq asked to wait ${Math.round(retry / 1000)}s: ${(await res.text()).replace(/org_\w+/g, "org").slice(0, 300)}`);
      await wait(retry + 500, "429");
    }
  };
  return { fetch: pacedFetch, stats, remainingRequests: () => requestsLeft };
}
