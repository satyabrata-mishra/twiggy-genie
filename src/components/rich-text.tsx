import type { ReactNode } from "react";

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

export function RichText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) {
      blocks.push(
        <ul key={blocks.length} className="list-disc space-y-0.5 pl-5">
          {list.map((l, i) => (
            <li key={i}>{inline(l)}</li>
          ))}
        </ul>,
      );
    }
    list = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const item = /^(?:[-*•]|\d+\.)\s+(.*)$/.exec(line);
    if (item) list.push(item[1]);
    else {
      flush();
      if (line) blocks.push(<p key={blocks.length}>{inline(line.replace(/^#+\s*/, ""))}</p>);
    }
  }
  flush();
  return <div className="space-y-1.5">{blocks}</div>;
}
