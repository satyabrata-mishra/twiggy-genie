"use client";

import type { UIMessage } from "ai";
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { isStatusUpdate } from "./confirmation";

const RECENT = 40; // what /api/chat reads
const OLDEST = 300;
const keyFor = (userId: string) => `genie-chat-${userId}`;

type Part = { type: string; toolName?: string; input?: { avoid_allergens?: unknown } };
/** An order ends a budget said before it, and an allergy the model noticed holds for the whole chat. */
const stillCounts = (p: Part) => p.toolName === "place_order" || !!(p.input?.avoid_allergens as unknown[] | undefined)?.length;

/** What to keep of a long chat: recent messages whole, and older ones without their search results and cards. */
export function toSave(messages: UIMessage[]): UIMessage[] {
  const recent = messages.length - RECENT;
  return messages
    .map((m, i) => (i >= recent || m.role === "user" ? m : { ...m, parts: m.parts.filter((p) => p.type === "text" || stillCounts(p as Part)) }))
    .filter((m) => m.parts.length)
    .slice(-OLDEST);
}

export function forgetChat(userId: string) {
  try {
    sessionStorage.removeItem(keyFor(userId));
  } catch {} // storage can be blocked: then there is nothing to forget
}

/**
 * Keeps the conversation. In the account, so it is there on every device, or for shared demo
 * logins in this browser tab only. Finished turns only. If saving fails, the next turn saves it all again.
 */
export function useSavedChat(userId: string, inAccount: boolean, messages: UIMessage[], working: boolean, restore: (messages: UIMessage[]) => void) {
  const [ready, setReady] = useState(false);
  // Delivery news alone isn't saved: a forgotten tab hears it too, and would overwrite a newer chat.
  const turn = messages.findLast((m) => !isStatusUpdate(m)) ?? null;
  const saved = useRef(turn);
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    if (!inAccount)
      try {
        const kept = JSON.parse(sessionStorage.getItem(keyFor(userId)) ?? "[]");
        if (Array.isArray(kept) && kept.length) restore(kept);
      } catch {}
    setReady(true);
  }, [userId, inAccount, restore]);

  useEffect(() => {
    if (!ready || working) return;
    if (inAccount) {
      if (saved.current === turn) return;
      saved.current = turn;
      // One after another, so an older save can't arrive last.
      queue.current = queue.current.then(() => api("/api/chat/saved", { method: "PUT", body: { messages: toSave(messages) } })).then(
        () => {},
        () => {},
      );
      return;
    }
    try {
      if (messages.length) sessionStorage.setItem(keyFor(userId), JSON.stringify(messages.slice(-RECENT)));
      else forgetChat(userId);
    } catch {} // full or blocked: the chat still works, it just won't survive a refresh
  }, [ready, working, messages, turn, userId, inAccount]);
}
