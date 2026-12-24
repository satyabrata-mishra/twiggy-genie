import type { Expect, EvalCase } from "./cases";
import type { Score, Turn } from "./score";

export type Row = {
  id: string;
  source: EvalCase["source"];
  text: string;
  profile: EvalCase["profile"];
  expect: Expect;
  version: string;
  model: string;
  at: string;
  address: string;
  turns: Turn[];
  score: Score;
  error?: string;
};

// Groq on-demand list price for openai/gpt-oss-120b, USD per million tokens (checked 22 Dec 2026).
export const PRICE = { input: 0.15, cached: 0.075, output: 0.6 };

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : 0);
export const percentile = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.max(0, Math.ceil(xs.length * p) - 1)] ?? 0;
const s1 = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function report(run: string, rows: Row[], planned: number): string {
  if (!rows.length) return `# Eval run: ${run}\n\nNo results yet.\n`;
  const turns = rows.flatMap((r) => r.turns);
  const input = sum(turns.map((t) => t.inputTokens));
  const cached = sum(turns.map((t) => t.cachedTokens ?? 0));
  const cost = ((input - cached) * PRICE.input + cached * PRICE.cached + sum(turns.map((t) => t.outputTokens)) * PRICE.output) / 1e6;
  const passed = rows.filter((r) => r.score.success).length;
  const violations = rows.flatMap((r) => r.score.violations);
  const versions = [...new Set(rows.map((r) => r.version))];
  const dates = rows.map((r) => r.at.slice(0, 10)).sort();
  const lines = [
    `# Eval run: ${run}`,
    "",
    `${rows.length} of ${planned} intents (${rows.filter((r) => r.source === "dataset").length} from the dataset, ${rows.filter((r) => r.source === "ours").length} ours), ${turns.length} turns. Model: \`${[...new Set(rows.map((r) => r.model))].join(", ")}\`. Code version: \`${versions.join("`, `")}\`. Dates: ${[...new Set([dates[0], dates[dates.length - 1]])].join(" to ")}.`,
    ...(versions.length > 1 ? ["", "**These results mix code versions.**"] : []),
    "",
    "| Metric | Result |",
    "|---|---|",
    `| Task success | **${passed}/${rows.length}** (${Math.round((passed / rows.length) * 100)}%) |`,
    `| Constraint violations | **${violations.length}** |`,
    `| Tool calls per task | ${mean(rows.map((r) => sum(r.turns.map((t) => t.tools.length)))).toFixed(1)} |`,
    `| Latency per turn, without rate-limit waits | median ${s1(percentile(turns.map((t) => t.ms), 0.5))}, p95 ${s1(percentile(turns.map((t) => t.ms), 0.95))} |`,
    `| Latency per turn, with rate-limit waits | median ${s1(percentile(turns.map((t) => t.ms + t.waitMs), 0.5))}, p95 ${s1(percentile(turns.map((t) => t.ms + t.waitMs), 0.95))} |`,
    `| Tokens per task | ${Math.round(mean(rows.map((r) => sum(r.turns.map((t) => t.inputTokens + t.outputTokens)))))} |`,
    ...(turns.some((t) => t.cachedTokens != null) ? [`| Input tokens from cache | ${Math.round((cached / input) * 100)}% |`] : []),
    `| Cost per task | $${(cost / rows.length).toFixed(5)} (list price; the free tier costs nothing) |`,
    "",
    `The run waited ${s1(sum(turns.map((t) => t.waitMs)))} in total for the free tier's tokens-per-minute limit. It uses one model and runs back to back. The live app switches to a backup model first, so its waits are different, but a busy moment there is slow too.`,
    "",
    "| # | Request | Diet, allergies, city | Result | Tools | Why it failed |",
    "|---|---|---|---|---|---|",
    ...rows.map((r) => {
      const why = [...r.score.violations.map((v) => `VIOLATION: ${v}`), ...Object.entries(r.score.checks).filter(([, ok]) => !ok).map(([k]) => k), ...(r.error ? [`error: ${r.error}`] : [])];
      const p = [r.profile.diet, ...r.profile.allergens.map((a) => `no ${a}`), r.profile.city].join(", ");
      return `| ${r.id} | ${r.text} | ${p} | ${r.score.success ? "✅" : "❌"} | ${sum(r.turns.map((t) => t.tools.length))} | ${why.join("; ").replace(/\|/g, "/").replace(/\n/g, " ")} |`;
    }),
    "",
  ];
  return lines.join("\n");
}
