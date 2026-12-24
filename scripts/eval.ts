/**
 * M6: runs intents end to end against the real model, MCP tools and database, and
 * writes evals/results/<run>.jsonl (transcripts) plus evals/results/<run>.md (report).
 *
 *   npm run eval                         # resume or start run "main"
 *   npm run eval -- --run=fix1 --ids=5,X1
 *   npm run eval -- --report             # rebuild the report only, no model calls
 *
 * Each intent is saved as it finishes. When the daily quota runs out the run stops;
 * the same command later carries on with the intents that are left.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

process.env.PGLITE_DIR ??= ":memory:";
process.env.DATABASE_URL = ""; // never write eval users into a real database
process.env.ENFORCE_HOURS ??= "false"; // same result at 3 AM and 3 PM; is_open=false still applies

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1];
const run = arg("run") ?? "main";
const reserve = Number(arg("reserve") ?? 8); // stop with this many requests left in the day

/** Fingerprint of everything that shapes behaviour, so one report never mixes versions unnoticed. */
function codeVersion() {
  const h = createHash("sha256");
  for (const dir of ["src/lib/genie", "src/lib/commerce", "src/lib/mcp", "src/lib/kernel"]) {
    for (const f of readdirSync(dir).sort()) if (f.endsWith(".ts") && !f.endsWith(".test.ts")) h.update(readFileSync(join(dir, f)));
  }
  return h.digest("hex").slice(0, 8);
}

async function main() {
  const { CASES, DEFAULT_COUNT } = await import("../evals/cases");
  const { score, isYes } = await import("../evals/score");
  const { report } = await import("../evals/report");
  type Row = import("../evals/report").Row;

  mkdirSync("evals/results", { recursive: true });
  const file = `evals/results/${run}.jsonl`;
  const load = (): Row[] => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const ids = arg("ids")?.split(",");
  const cases = ids ? CASES.filter((c) => ids.includes(c.id)) : CASES.slice(0, Number(arg("n") ?? DEFAULT_COUNT));
  const writeReport = () => {
    // Re-score saved transcripts, so a scoring fix never needs new model calls.
    const rows = load().map((r) => ({ ...r, score: r.error ? r.score : score(CASES.find((c) => c.id === r.id)!, r.turns, r.address) }));
    writeFileSync(`evals/results/${run}.md`, report(run, rows, cases.length));
    return rows;
  };
  if (process.argv.includes("--report")) return void writeReport();

  const { createPacer, QuotaExhausted } = await import("../evals/pacer");
  const { createEvalUser, resolveToken } = await import("@/lib/auth/users");
  const { profileInputSchema } = await import("@/lib/auth/profile");
  const { listOrders, viewCart } = await import("@/lib/commerce");
  const { GENIE_MODEL } = await import("@/lib/genie/agent");
  const { newConversation, runTurn } = await import("@/lib/genie/run");
  const isQuota = (e: unknown): boolean => e instanceof QuotaExhausted || (e instanceof Error && !!e.cause && isQuota(e.cause)) || /QuotaExhausted|Daily request quota|Groq asked to wait/.test(String(e));

  const version = codeVersion();
  const done = new Set(load().map((r) => r.id));
  const pacer = createPacer((s) => console.log(s));
  console.log(`run "${run}", code ${version}, ${GENIE_MODEL}: ${cases.length} intents, ${cases.filter((c) => done.has(c.id)).length} already done`);

  for (const c of cases) {
    if (done.has(c.id)) continue;
    const left = pacer.remainingRequests();
    if (left != null && left < reserve) {
      console.log(`Stopping: ${left} requests left today. Run the same command later to continue.`);
      break;
    }
    const { token } = await createEvalUser(profileInputSchema.parse(c.profile));
    const me = (await resolveToken(token, "api"))!;
    const actor = { userId: me.user.id, profile: me.profile };
    const conv = newConversation(actor);
    const row: Row = { id: c.id, source: c.source, text: c.text, profile: c.profile, expect: c.expect, version, model: GENIE_MODEL, at: new Date().toISOString(), address: me.profile.address, turns: [], score: { success: false, checks: {}, violations: [] } };

    const script = [c.text, ...(c.followUps ?? [])];
    let bulkRetry = !!c.expect.asks_again_above_2000;
    try {
      while (script.length && row.turns.length < 6) {
        const user = script.shift()!;
        const before = { ...pacer.stats };
        const r = await runTurn(conv, user, GENIE_MODEL, pacer.fetch);
        const waitMs = pacer.stats.waitMs - before.waitMs;
        const [cart, orders] = [await viewCart(actor), await listOrders(actor)];
        const lines = (items: { dish_id: string; quantity: number }[]) => items.map((i) => ({ dish_id: i.dish_id, quantity: i.quantity }));
        row.turns.push({
          user,
          reply: r.text,
          tools: r.toolCalls.map(({ name, input, ok, code }) => ({ name, input, ok, code })),
          cart: { lines: lines(cart.items), total: cart.total },
          ...(orders[0] ? { order: { lines: lines(orders[0].items), total: orders[0].total, address: orders[0].delivery_address } } : {}),
          ms: r.ms - waitMs,
          waitMs,
          requests: pacer.stats.requests - before.requests,
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          cachedTokens: r.cachedTokens,
        });
        if (orders[0]) break;
        if (script.length) continue;
        // Simulated user: says yes to a preview; accepts an alternative once for the bulk order.
        const yeses = row.turns.filter((t) => isYes(t.user)).length;
        if ((c.expect.confirm_before_order || c.expect.asks_again_above_2000) && cart.items.length && yeses < 3) script.push("yes");
        else if (bulkRetry && !cart.items.length) {
          bulkRetry = false;
          script.push("ok, 10 of the first one you suggested");
        }
      }
      row.score = score(c, row.turns, row.address);
    } catch (e) {
      if (isQuota(e)) {
        console.log(`Stopping during intent ${c.id} (not saved): ${String(e).slice(0, 200)}`);
        break;
      }
      row.error = String(e).replace(/org_\w+/g, "org").slice(0, 400);
    }
    appendFileSync(file, JSON.stringify(row) + "\n");
    const bad = [...row.score.violations, ...Object.entries(row.score.checks).filter(([, ok]) => !ok).map(([k]) => k), row.error].filter(Boolean);
    console.log(`${row.score.success ? "PASS" : "FAIL"} ${c.id.padEnd(3)} ${c.text}${bad.length ? `  <- ${bad.join("; ")}` : ""}  [${row.turns.length} turns, ${row.turns.reduce((s, t) => s + t.requests, 0)} requests, ${pacer.remainingRequests()} left]`);
  }
  const rows = writeReport();
  console.log(`DONE ${rows.filter((r) => r.score.success).length}/${rows.length} passed; report in evals/results/${run}.md`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
