"use client";

import { ChevronRight } from "./icons";
import { isRoutine, toYou, userMessage, type ServerError } from "./user-copy";

export type ToolPart = {
  type: string;
  toolCallId: string;
  toolName: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
};
type Any = Record<string, unknown>;

const BUSY: Record<string, string> = {
  search_restaurants: "Searching restaurants",
  get_menu: "Reading the menu",
  add_to_cart: "Updating your cart",
  view_cart: "Checking your cart",
  preview_order: "Preparing the order summary",
  place_order: "Placing the order",
  track_order: "Checking order status",
  cancel_order: "Cancelling the order",
};

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One plain-language line per tool call, from its real result. */
function summary(p: ToolPart): string {
  const o = (p.output ?? {}) as Any;
  switch (p.toolName) {
    case "search_restaurants": {
      const hidden = (o.hidden_for_safety as { count: number } | undefined)?.count ?? 0;
      const gone = o.restaurant_unavailable as { name: string } | undefined;
      if (gone) return `${gone.name} isn't available${o.closest_options ? ", found other restaurants" : ""}`;
      if (o.closest_options) return `No exact match${hidden ? " within your food rules" : ""}, found the closest options`;
      const found = `Found ${count(o.total_matches as number, "restaurant", "restaurants")}`;
      return hidden ? `${found}, left out ${count(hidden, "dish", "dishes")} outside your food rules` : found;
    }
    case "get_menu":
      return `Read the menu at ${(o.restaurant as Any)?.name}: ${count((o.dishes as unknown[]).length, "dish", "dishes")} you can have`;
    case "add_to_cart":
    case "view_cart":
      return `Cart: ${count(o.item_count as number, "item", "items")}, ₹${o.total}`;
    case "preview_order":
      return `Order summary ready, ₹${o.total}`;
    case "place_order":
      return "Order placed";
    default:
      return `Order is ${String(o.status ?? "").replaceAll("_", " ").toLowerCase()}`;
  }
}

function describe(part: ToolPart) {
  const err = (part.output as { error?: ServerError } | undefined)?.error;
  const done = part.state === "output-available";
  const waiting = !!err && isRoutine(err.code);
  const failed = !waiting && (part.state === "output-error" || !!err);

  let label = `${BUSY[part.toolName] ?? part.toolName}…`;
  if (err) label = userMessage(err) ?? "That step didn't work";
  else if (failed) label = "This step failed";
  else if (done) label = summary(part);

  // Green means it worked out. A search that ran but matched nothing gets a neutral dot.
  const empty = part.toolName === "search_restaurants" && (part.output as { total_matches?: number } | undefined)?.total_matches === 0;
  const dot = failed ? "bg-chili" : waiting ? "bg-warn" : !done ? "animate-pulse bg-muted" : empty ? "bg-muted" : "bg-leaf";
  return { label, dot, failed, notable: failed || waiting || !done };
}

function Step({ step }: { step: ReturnType<typeof describe> }) {
  return (
    <>
      <span aria-hidden className={`mt-2 size-2 shrink-0 rounded-full ${step.dot}`} />
      <span className={`min-w-0 ${step.failed ? "text-chili" : ""}`}>{step.label}</span>
    </>
  );
}

/** One line for everything Genie did in a reply. Steps open from it, and raw data one level deeper. */
export function ToolTrace({ parts }: { parts: ToolPart[] }) {
  if (!parts.length) return null;
  const steps = parts.map(describe);
  // What is happening now, or how it ended if that needs attention. Otherwise what was searched.
  const last = steps[steps.length - 1];
  const headline = last.notable ? last : (steps[parts.findLastIndex((p) => p.toolName === "search_restaurants")] ?? last);
  return (
    <details className="group text-sm">
      <summary className="flex min-h-11 w-fit cursor-pointer list-none items-start gap-2 py-3 text-muted hover:text-ink [&::-webkit-details-marker]:hidden">
        <Step step={headline} />
        <ChevronRight className="-ml-1 transition-transform group-open:rotate-90" />
      </summary>
      <div className="mt-1 mb-2 space-y-2 border-l-2 border-line pl-3 text-muted">
        <ul className="space-y-1">
          {parts.map((p, i) => (
            <li key={p.toolCallId}>
              <span className="flex items-start gap-2">
                <Step step={steps[i]} />
              </span>
              <HiddenDishes output={p.output} />
            </li>
          ))}
        </ul>
        <details>
          <summary className="w-fit cursor-pointer py-3.5 text-caption hover:text-ink">Technical details</summary>
          {parts.map((p) => (
            <div key={p.toolCallId} className="mt-2">
              <p className="font-mono text-caption">{p.toolName}</p>
              <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-bg p-3 font-mono text-caption whitespace-pre-wrap">
                {JSON.stringify({ input: p.input, output: p.output ?? p.errorText }, null, 2)}
              </pre>
            </div>
          ))}
        </details>
      </div>
    </details>
  );
}

/** Why dishes were left out, in words, above the raw data. */
function HiddenDishes({ output }: { output: unknown }) {
  const hidden = (output as { hidden_for_safety?: { count: number; examples: { dish: string; restaurant?: string; reasons: string[] }[] } })?.hidden_for_safety;
  if (!hidden?.count) return null;
  return (
    <div className="my-2 rounded-lg bg-leaf-soft px-3 py-2 text-ink">
      <p className="font-medium">Left out by your food rules</p>
      <ul className="mt-1 space-y-1">
        {hidden.examples.map((e, i) => (
          <li key={i}>
            {e.dish}
            {e.restaurant && `, ${e.restaurant}`}: {e.reasons.map((r) => toYou(r.replace(`${e.dish} `, ""))).join(" ")}
          </li>
        ))}
        {hidden.count > hidden.examples.length && <li className="text-muted">and {hidden.count - hidden.examples.length} more</li>}
      </ul>
    </div>
  );
}
