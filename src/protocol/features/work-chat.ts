/** A session view in the unified work screen; execution remains owned by the chat controller. */
import { isRuntimeId, reasoningEfforts } from "../../common/field-checks";
import type { TeamRoomEntry } from "./control-center";
export type WorkChatRequest =
  | { readonly type: "work.chat.open"; readonly requestId: string; readonly agentId?: string; readonly chatId?: string; readonly runId?: string; readonly writable?: boolean }
  | { readonly type: "work.chat.message"; readonly chatId: string; readonly message: unknown }
  | { readonly type: "work.pending.action"; readonly chatId: string; readonly messageId: string; readonly action: "retry" | "remove" };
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

/** The work-chat messages the webview sends; one part of `ClientMessage` (protocol/messages.ts). */
export type OwnersClientMessage =
  /**
   * The owner window compacts one owner chat's conversation now (Human 2026-11-16, message cc65f550): the session keeps
   * the gist of its conversation and only its context shrinks. No confirmation; a working owner is not compacted.
   */
  | { readonly type: "work.session.compact"; readonly chatId: string; readonly agentId: string }
  /**
   * The owner window stops one owner's running turn, or withdraws one of the Human's queries that has not started (Human
   * 2026-11-17, "담당자별로 … 중지"). Other owners keep working; finished changes and the owner's helpers are not touched.
   */
  | { readonly type: "work.session.stop"; readonly chatId: string; readonly agentId: string }
  | { readonly type: "work.query.cancel"; readonly chatId: string; readonly messageId: string }
  /**
   * A helper's request and report together, shown in a modal of the owner window (Human 2026-11-18, message 993f673e). The
   * webview names only the helper and its run; the host reads that run's own files from the runtime store.
   */
  | { readonly type: "work.helper.report"; readonly agentId: string; readonly runId: string }
  /**
   * An owner chat's one-to-one conversations with other owners (Human 2026-12-05, message 54b69f92): without `with` the
   * list of them, with `with` the conversation with that owner. The Human reads them; the owners write.
   */
  | { readonly type: "direct.request"; readonly with?: string }
  /** The composer's `@` menu asks for the project's other owner chats (사용자님 2026-12-20, answer "3"). */
  | { readonly type: "owners.list.request" }
  /**
   * The Human mentions another owner by its number, `@S003` (사용자님 2026-12-22): `to` is that number. The host finds
   * its open chat; the plugin records the mention in both owners' one-to-one conversation and queues it for that owner
   * (`messages.py mention`).
   */
  | { readonly type: "owner.mention"; readonly to: string; readonly text: string; readonly messageId?: string }
  /** The Human chose a model on another provider: move this chat's conversation there now (Human request 2026-11-10). */
  | { readonly type: "session.migrate"; readonly model: string; readonly reasoningEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" };

/** The work-chat messages the host sends; one part of `HostMessage` (protocol/messages.ts). */
export type OwnersHostMessage =
  | { readonly type: "work.selection"; readonly agentId: string; readonly runId?: string }
  /**
   * The answer to `work.helper.report`: the run's request and, once written, its report, as recorded. `result` is absent
   * while the helper still works; `error` replaces both when the run or its request is not in the records.
   */
  | { readonly type: "work.helper.report.result"; readonly agentId: string; readonly runId: string; readonly request?: string; readonly result?: string; readonly error?: string }
  /**
   * The answer to `direct.request`: the chat's own session, the other sessions' chat names the window knows, and either
   * the conversations (no `with`) or the entries of the conversation with `with`.
   */
  | { readonly type: "direct.result"; readonly self: string; readonly with?: string; readonly names: Readonly<Record<string, string>>;
      readonly conversations?: readonly DirectConversation[]; readonly entries?: readonly TeamRoomEntry[]; readonly error?: string }
  /** The project's other owners the composer's `@` menu lists, open chats first: each one's number and first question. */
  | { readonly type: "owners.list"; readonly owners: readonly { readonly number: string; readonly question: string }[] }
  /** The plugin recorded and queued an `@S003` mention; `error` says why nothing was sent. The chat shows the sent mention. */
  | { readonly type: "owner.mention.result"; readonly messageId?: string; readonly to: string; readonly text: string; readonly error?: string }
  | { readonly type: "session.bound"; readonly agentId: string; readonly reset?: boolean; readonly conversationId?: string }
  /** The runtime no longer has the chat's session: the chat is released from it and keeps what the view still shows. */
  | { readonly type: "session.detached"; readonly agentId: string };

/** One of a single chat's one-to-one conversations (plugin `messages.py dms`). */
export interface DirectConversation {
  readonly with: string; readonly entries: number; readonly lastAt?: string; readonly lastFrom?: string; readonly lastText?: string;
}

/** Validates one work-chat message (`parseClientMessage` has already checked its type name). */
export function parseOwnersMessage(value: Record<string, unknown>): OwnersClientMessage | undefined {
  switch (value.type) {
  case "session.migrate":
    if (typeof value.model !== "string" || !value.model.trim() || value.model.length > 200 ||
      (value.reasoningEffort !== undefined && !reasoningEfforts.has(String(value.reasoningEffort)))) return undefined;
    return { type: value.type, model: value.model.trim(),
      ...(value.reasoningEffort ? { reasoningEffort: value.reasoningEffort as "none" | "low" | "medium" | "high" | "xhigh" | "max" } : {}) };
  case "work.session.compact":
  case "work.session.stop":
    return isRuntimeId(value.chatId) && isRuntimeId(value.agentId) ? { type: value.type, chatId: value.chatId, agentId: value.agentId } : undefined;
  case "work.query.cancel":
    return isRuntimeId(value.chatId) && isRuntimeId(value.messageId) ? { type: value.type, chatId: value.chatId, messageId: value.messageId } : undefined;
  case "work.helper.report":
    return isRuntimeId(value.agentId) && isRuntimeId(value.runId) ? { type: value.type, agentId: value.agentId, runId: value.runId } : undefined;
  case "direct.request":
    if (value.with === undefined) return { type: value.type };
    return isRuntimeId(value.with) ? { type: value.type, with: value.with } : undefined;
  case "owners.list.request":
    return { type: value.type };
  case "owner.mention":
    if (typeof value.to !== "string" || !/^S\d+$/.test(value.to) || typeof value.text !== "string" || !value.text.trim() || value.text.length > 100_000) return undefined;
    if (value.messageId !== undefined && !isRuntimeId(value.messageId)) return undefined;
    return { type: value.type, to: value.to, text: value.text, ...(typeof value.messageId === "string" ? { messageId: value.messageId } : {}) };
  }
  return undefined;
}
