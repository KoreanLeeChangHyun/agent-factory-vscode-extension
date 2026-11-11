/**
 * Request tracking messages shared by the chat and the conductor screen. They read, navigate and record the Human's
 * confirmation of a delivered result; none of them sends, starts, resumes, approves or cancels a run.
 */
export type RequestTrackingMessage =
  /** A chat asks for its tracked requests (on load and on a manual refresh). */
  | { readonly type: "requests.request" }
  /** The Human confirmed the delivered result of this request. */
  | { readonly type: "requests.acknowledge"; readonly chatId: string; readonly messageId: string }
  /** The target chat reports whether the original message could be shown. */
  | { readonly type: "requests.reveal.result"; readonly chatId: string; readonly messageId: string; readonly found: boolean }
  /** Show this request's original message (or its decision) in its chat. */
  | { readonly type: "requests.reveal"; readonly chatId: string; readonly messageId: string; readonly runIds: readonly string[]; readonly focus?: "decision";
      /** A helper the request's owner started: the chat unfolds that helper's line after showing the message. */
      readonly helper?: string };

const id = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 256 && !value.includes("\0");

export function parseRequestTrackingMessage(value: unknown): RequestTrackingMessage | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (v.type === "requests.request") return Object.keys(v).length === 1 ? { type: "requests.request" } : undefined;
  if (v.type === "requests.acknowledge") {
    return id(v.chatId) && id(v.messageId) && Object.keys(v).length === 3 ? { type: v.type, chatId: v.chatId, messageId: v.messageId } : undefined;
  }
  if (v.type === "requests.reveal.result") {
    return id(v.chatId) && id(v.messageId) && typeof v.found === "boolean" && Object.keys(v).length === 4
      ? { type: v.type, chatId: v.chatId, messageId: v.messageId, found: v.found } : undefined;
  }
  if (v.type === "requests.reveal") {
    if (!id(v.chatId) || !id(v.messageId) || !Array.isArray(v.runIds) || v.runIds.length > 50 || !v.runIds.every(id)) return undefined;
    if (v.focus !== undefined && v.focus !== "decision") return undefined;
    if (v.helper !== undefined && !id(v.helper)) return undefined;
    return { type: v.type, chatId: v.chatId, messageId: v.messageId, runIds: [...v.runIds as string[]], ...(v.focus ? { focus: v.focus } : {}),
      ...(v.helper ? { helper: v.helper as string } : {}) };
  }
  return undefined;
}
