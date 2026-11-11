/** A session view in the unified work screen; execution remains owned by the chat controller. */
export type WorkChatRequest =
  | { readonly type: "work.chat.open"; readonly requestId: string; readonly agentId?: string; readonly chatId?: string; readonly runId?: string; readonly writable?: boolean }
  | { readonly type: "work.chat.message"; readonly chatId: string; readonly message: unknown }
  | { readonly type: "work.pending.action"; readonly chatId: string; readonly messageId: string; readonly action: "retry" | "remove" };
/** Reopens an owner session the Human closed (Human 2026-11-10, message 79079e3b). */
export interface SessionReopenRequest { readonly type: "work.session.reopen"; readonly chatId: string; readonly agentId: string }
export interface SessionLabelRequest {
  readonly type: "work.session.label";
  readonly chatId: string;
  readonly agentId: string;
  readonly label: string;
}
export type WorkChatResponse = { readonly type: "work.chat.view"; readonly requestId?: string; readonly chatId: string;
  readonly title?: string; readonly html?: string; readonly writable?: boolean; readonly canWrite?: boolean; readonly message?: unknown; readonly error?: string }
  | { readonly type: "work.pending.result"; readonly chatId: string; readonly messageId: string; readonly action: "retry" | "remove"; readonly error?: string }
  | { readonly type: "work.session.label.result"; readonly chatId: string; readonly agentId: string; readonly label: string; readonly error?: string };
