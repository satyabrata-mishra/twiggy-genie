"use client";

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
      if (o.closest_options) return `No exact match${hidden ? ` you can safely have` : ""}, found the closest options`;
      const found = `Found ${count(o.total_matches as number, "restaurant", "restaurants")}`;
      return hidden ? `${found}, hid ${count(hidden, "unsafe dish", "unsafe dishes")}` : found;
    }
    case "get_menu":
      return `Read the menu at ${(o.restaurant as Any)?.name}: ${count((o.dishes as unknown[]).length, "dish", "dishes")} you can have`;
    case "add_to_cart":
    case "view_cart":
      return `Cart: ${count(o.item_count as number, "item", "items")}, ₹${o.total}`;
    case "preview_order":
      return `Order summary ready, ₹${o.total}`;
    case "place_order":
      return `Order placed, ${o.order_id}`;
    default:
      return `Order is ${String(o.status ?? "").replaceAll("_", " ").toLowerCase()}`;
  }
}

export function ToolTrace({ part }: { part: ToolPart }) {
  const err = (part.output as { error?: { code: string; message: string } } | undefined)?.error;
  const done = part.state === "output-available";
  const waiting = !!err?.code.startsWith("AWAITING");
  const failed = !waiting && (part.state === "output-error" || !!err);

  let label = `${BUSY[part.toolName] ?? part.toolName}…`;
  if (waiting) label = "Held the order until you confirm";
  else if (err) label = err.message;
  else if (failed) label = "This step failed";
  else if (done) label = summary(part);

  const dot = failed ? "bg-chili" : done && !waiting ? "bg-leaf" : waiting ? "bg-mango" : "animate-pulse bg-mango";
  return (
    <details className="text-sm">
      <summary className="flex cursor-pointer list-none items-start gap-2 py-0.5 text-muted hover:text-ink">
        <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${dot}`} />
        <span className={`min-w-0 ${failed ? "text-chili" : ""}`}>{label}</span>
        <span className="ml-auto shrink-0 font-mono text-xs">{part.toolName}</span>
      </summary>
      {done && <HiddenDishes output={part.output} />}
      <pre className="mt-1 mb-2 max-h-64 overflow-auto rounded-lg bg-bg p-3 font-mono text-xs whitespace-pre-wrap">
        {JSON.stringify({ input: part.input, output: part.output ?? part.errorText }, null, 2)}
      </pre>
    </details>
  );
}

/** Why dishes were left out, in words, above the raw data. */
function HiddenDishes({ output }: { output: unknown }) {
  const hidden = (output as { hidden_for_safety?: { count: number; examples: { dish: string; restaurant?: string; reasons: string[] }[] } })?.hidden_for_safety;
  if (!hidden?.count) return null;
  return (
    <div className="my-2 rounded-lg bg-leaf-soft px-3 py-2">
      <p className="font-medium">Left out for your safety</p>
      <ul className="mt-1 space-y-0.5">
        {hidden.examples.map((e, i) => (
          <li key={i}>
            {e.dish}
            {e.restaurant && `, ${e.restaurant}`}: {e.reasons.map((r) => r.replace(`${e.dish} `, "").replace("the user is", "you're")).join(" ")}
          </li>
        ))}
        {hidden.count > hidden.examples.length && <li className="text-muted">and {hidden.count - hidden.examples.length} more</li>}
      </ul>
    </div>
  );
}
