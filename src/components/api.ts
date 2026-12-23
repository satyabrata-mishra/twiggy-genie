import { userMessage } from "./user-copy";

export const OFFLINE = "Couldn't connect. Check your internet, then try again.";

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
