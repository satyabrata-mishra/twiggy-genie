"use client";

import { useEffect, type RefObject } from "react";
import { ArrowUp, Mic, Stop } from "./icons";

type Props = {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  placeholder: string;
  working: boolean;
  dictation: { state: "idle" | "recording" | "transcribing"; toggle: () => void };
  onChange: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
};

export function Composer({ inputRef, value, placeholder, working, dictation, onChange, onSend, onStop }: Props) {
  const recording = dictation.state === "recording";

  // Grow with the text, up to four lines (max-h), then scroll.
  useEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight + 2}px`; // + borders
  }, [value, inputRef]);

  return (
    <form
      className="flex items-end gap-2 tight:flex-wrap tight:justify-between"
      onSubmit={(e) => {
        e.preventDefault();
        onSend();
      }}
    >
      <button
        type="button"
        aria-label={recording ? "Stop recording" : "Speak to Genie"}
        aria-pressed={recording}
        disabled={dictation.state === "transcribing" || working}
        onClick={dictation.toggle}
        className={`grid size-12 shrink-0 tight:size-[56px] place-items-center rounded-full border disabled:opacity-50 ${recording ? "animate-pulse border-chili bg-chili-soft text-chili" : "border-line-strong hover:border-leaf"}`}
      >
        {recording ? (
          <Stop />
        ) : (
          <Mic />
        )}
      </button>
      <textarea
        ref={inputRef}
        rows={1}
        aria-label="Message Genie"
        className="max-h-[7.625rem] min-h-12 min-w-0 flex-1 resize-none tight:order-first tight:basis-full rounded-3xl border border-line-strong bg-bg px-4 py-[0.6875rem] leading-6 tight:rounded-2xl placeholder:truncate placeholder:text-muted"
        placeholder={recording ? "Listening…" : dictation.state === "transcribing" ? "Writing…" : placeholder}
        value={value}
        maxLength={1000}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Enter sends, Shift+Enter starts a new line. Enter while composing Hindi text only accepts the word.
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          onSend();
        }}
      />
      {working ? (
        <button type="button" onClick={onStop} aria-label="Stop" className="grid h-12 min-w-12 shrink-0 tight:h-[56px] tight:min-w-[56px] place-items-center rounded-full border border-line-strong font-medium sm:px-4">
          <span className="hidden sm:inline">Stop</span>
          <span className="sm:hidden">
            <Stop />
          </span>
        </button>
      ) : (
        <button aria-label="Send" disabled={!value.trim()} className="grid h-12 min-w-12 shrink-0 tight:h-[56px] tight:min-w-[56px] place-items-center rounded-full bg-leaf font-medium text-leaf-ink disabled:opacity-50 sm:px-4">
          <span className="hidden sm:inline">Send</span>
          <span className="sm:hidden">
            <ArrowUp />
          </span>
        </button>
      )}
    </form>
  );
}
