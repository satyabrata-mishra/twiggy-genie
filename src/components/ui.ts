/** Shared control styles. 44px tall, 8px corners. Each decision gets one filled button: `primary`, or `order` if it buys food. */
const base = "min-h-11 rounded-lg px-3 font-medium disabled:opacity-50";

export const btn = {
  /** Mango means "this places an order". Nothing else is mango. */
  order: `${base} bg-mango text-mango-ink`,
  primary: `${base} bg-leaf text-leaf-ink`,
  secondary: `${base} border border-line-strong hover:border-leaf`,
  quiet: `${base} text-muted hover:text-ink`,
  /** Only ever the second step, after asking. */
  danger: `${base} border border-chili text-chili hover:bg-chili-soft`,
};

/** − and +. aria-disabled while busy, not disabled: a disabled button would drop keyboard focus on every tap. */
export const stepBtn =
  "grid size-11 place-items-center rounded-lg border border-line-strong hover:border-leaf disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

/** The ✕ at the top of a dialog. It sits at the edge, so the icon lines up with the content below. */
export const closeBtn = "-mr-3 grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:text-ink";

export const errorBox = "rounded-lg bg-chili-soft px-3 py-2 text-sm text-chili";
export const warnBox = "rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn";
