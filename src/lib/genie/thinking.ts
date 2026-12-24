/**
 * The last fallback model sometimes writes its thinking into the reply: "draft </think> answer".
 * Only the answer is for the user. If nothing follows the tag, the text before it is all there is.
 */
export function withoutThinking(text: string): string {
  const parts = text
    .replace(/<think>[^]*?(?:<\/think>|$)/g, "")
    .replace(/<\/?t?h?i?n?k?$/, "") // a tag that is still being written
    .split("</think>");
  return parts.findLast((p) => p.trim())?.replace(/^\s+/, "") ?? "";
}
