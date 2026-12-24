import type { ReactNode } from "react";
import { tidyReply } from "./user-copy";

/** Minimal, safe Markdown for chat: paragraphs, lists, **bold**, *italic*. HTML is never injected. */
function inline(text: string): ReactNode[] {
  return text
    .split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g)
    .map((s, i) => {
      if (/^\*\*.+\*\*$/.test(s)) return <strong key={i}>{s.slice(2, -2)}</strong>;
      if (/^`.+`$/.test(s)) return <code key={i} className="font-mono text-[0.9em]">{s.slice(1, -1)}</code>;
      return /^\*.+\*$/.test(s) ? <em key={i}>{s.slice(1, -1)}</em> : s;
    });
}

/** `renderItem` may replace a list item, for example with a button. Null keeps it as text. */
export function RichText({ text, renderItem }: { text: string; renderItem?: (item: string) => ReactNode }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) {
      const custom = list.map((l) => renderItem?.(l) ?? null);
      blocks.push(
        <ul key={blocks.length} className={custom.some(Boolean) ? "max-w-md space-y-2 py-1" : "list-disc space-y-1 pl-4"}>
          {list.map((l, i) => (
            <li key={i}>{custom[i] ?? inline(l)}</li>
          ))}
        </ul>,
      );
    }
    list = [];
  };
  for (const raw of tidyReply(text).split("\n")) {
    const line = raw.trim();
    const item = /^(?:[-*•]|\d+\.)\s+(.*)$/.exec(line);
    if (item) list.push(item[1]);
    else {
      flush();
      if (line) blocks.push(<p key={blocks.length}>{inline(line.replace(/^#+\s*/, ""))}</p>);
    }
  }
  flush();
  return <div className="max-w-[70ch] space-y-2">{blocks}</div>;
}
