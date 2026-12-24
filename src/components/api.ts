import { LOGGED_OUT, userMessage } from "./user-copy";

export const OFFLINE = "Couldn't connect. Check your internet, then try again.";

/** What went wrong with a reply. Browsers word a lost connection differently, but all as a TypeError. */
export function chatError(e: Error): string {
  if (e.name === "TypeError" && /fetch|network|load failed/i.test(e.message)) return OFFLINE;
  if (/"code":\s*"UNAUTHORIZED"/.test(e.message)) return LOGGED_OUT; // the chat gives the whole response as the message
  if (/"code":\s*"RATE_LIMITED"/.test(e.message)) return "That's a lot of messages at once. Wait a few minutes, then try again.";
  return /^Genie /.test(e.message) ? e.message : "Genie couldn't finish that reply. Check your cart, then try again.";
}

/** `code` is the server's stable error code, for callers that react to one. */
export class ApiError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

/** Tiny fetch wrapper: JSON in/out, throws an error message a person can read. */
export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: init?.method ?? "GET",
    headers: init?.body ? { "content-type": "application/json" } : undefined,
    body: init?.body ? JSON.stringify(init.body) : undefined,
  }).catch(() => {
    // The browser's own text here is "Failed to fetch".
    throw new ApiError(OFFLINE, "OFFLINE");
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError((data?.error && userMessage(data.error)) ?? data?.error?.message ?? "Something went wrong. Please try again.", data?.error?.code);
  return data as T;
}
