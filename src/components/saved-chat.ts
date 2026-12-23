"use client";

import type { UIMessage } from "ai";
import { useEffect, useState } from "react";

const MAX_MESSAGES = 40; // what /api/chat reads
const keyFor = (userId: string) => `genie-chat-${userId}`;

export function forgetChat(userId: string) {
  try {
    sessionStorage.removeItem(keyFor(userId));
  } catch {} // storage can be blocked: then there is nothing to forget
}

/** Keeps the conversation through a refresh, in this browser tab only. Finished turns only. */
export function useSavedChat(userId: string, messages: UIMessage[], working: boolean, restore: (messages: UIMessage[]) => void) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(keyFor(userId)) ?? "[]");
      if (Array.isArray(saved) && saved.length) restore(saved);
    } catch {}
    setReady(true);
  }, [userId, restore]);

  useEffect(() => {
    if (!ready || working) return;
    try {
      if (messages.length) sessionStorage.setItem(keyFor(userId), JSON.stringify(messages.slice(-MAX_MESSAGES)));
      else forgetChat(userId);
    } catch {} // full or blocked: the chat still works, it just won't survive a refresh
  }, [ready, working, messages, userId]);
}
