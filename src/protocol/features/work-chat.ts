/** A session view in the unified work screen; execution remains owned by the chat controller. */
import { isRuntimeId, reasoningEfforts } from "../../common/field-checks";
import type { TeamRoomEntry } from "./control-center";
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

/** The work-chat messages the webview sends; one part of `ClientMessage` (protocol/messages.ts). */
export type OwnersClientMessage =
  /** Closes one owner session of this conductor chat after the Human confirms (Human 2026-11-10, message 79079e3b). */
  | { readonly type: "session.reopen"; readonly agentId: string }
  | { readonly type: "session.close"; readonly agentId: string }
  /**
   * Starts one owner session of this conductor chat on a new conversation after the Human confirms (Human 2026-11-15,
   * message fcda0521: reset per owner, not the whole chat). The chat's timeline, numbers and helper work stay.
   */
  | { readonly type: "session.reset"; readonly agentId: string }
  /**
   * Compacts one owner session's conversation now (Human 2026-11-16, message cc65f550): unlike a reset, the session keeps
   * the gist of its conversation and only its context shrinks. No confirmation; a working session is not compacted.
   */
  | { readonly type: "session.compact"; readonly agentId: string }
  | { readonly type: "session.add" }
  /**
   * A single joins a conductor chat as its owner (사용자님 2026-12-05, messages 54b69f92 and 27b4de82). The host asks which
   * open conductor chat when there are several; answered by `session.join.result`.
   */
  | { readonly type: "session.join" }
  /**
   * The conductor chat's held target (사용자님 2026-12-05, messages 4d4c56fe and a37eb250): a message starting with `#N`
   * (`text`; the plugin reads it) or `#number` (the composer's target chip returns to `#0`). Answered by
   * `conductor.target.result`; the composer sends the rest of the message only after the plugin holds the target.
   */
  | { readonly type: "conductor.target"; readonly requestId: string; readonly text?: string; readonly number?: number; readonly messageId?: string }
  /**
   * The work tab's owner window adds, closes or opens the room of a conductor chat's owner sessions (Human 2026-11-15:
   * the chat's session tabs moved to the owner window). Each runs as the chat's own request of the same name.
   */
  | { readonly type: "work.session.add"; readonly chatId: string }
  | { readonly type: "work.session.close"; readonly chatId: string; readonly agentId: string }
  | { readonly type: "work.session.reset"; readonly chatId: string; readonly agentId: string }
  | { readonly type: "work.session.compact"; readonly chatId: string; readonly agentId: string }
  /** The owner window detaches an owner as a single (사용자님 2026-12-05): the same session opens in a single chat. */
  | { readonly type: "work.session.detach"; readonly chatId: string; readonly agentId: string }
  /**
   * The owner window sets the model one owner session runs its next queries on (Human 2026-11-18, messages fa92db87 and
   * f5f79959; first decided 2026-11-09, message 9cc70399). Without a model the owner follows the composer's model again.
   */
  | { readonly type: "work.session.model"; readonly chatId: string; readonly agentId: string;
      /** Whose model: the owner's own (default) or that of the helpers it starts (Human 2026-11-18, message 85bae0d8). */
      readonly role?: "owner" | "work" | "workLight"; readonly model?: string;
      readonly reasoningEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" }
  /**
   * The owner window stops one owner's running turn, or withdraws one of the Human's queries that has not started (waiting
   * for its owner or for the distributor), when it went to the wrong owner (Human 2026-11-17, "담당자별로 … 중지"). The other
   * owners keep working; finished changes and the owner's helpers are not touched.
   */
  | { readonly type: "work.session.stop"; readonly chatId: string; readonly agentId: string }
  | { readonly type: "work.query.cancel"; readonly chatId: string; readonly messageId: string }
  | { readonly type: "work.room.open"; readonly chatId: string }
  /**
   * A helper's request and report together, shown in a modal of the owner window (Human 2026-11-18, message 993f673e). The
   * webview names only the helper and its run; the host reads that run's own files from the runtime store.
   */
  | { readonly type: "work.helper.report"; readonly agentId: string; readonly runId: string }
  /**
   * A conductor chat's owners' room (Human decision 2026-11-10): read it. What the Human writes there is a "@전체" mention
   * of every open owner (Human 2026-11-16), sent like any other mention.
   */
  | { readonly type: "owners.room.request" }
  /** The user's own message in the owners' room, posted when it mentions several owners or "@전체" (Human 2026-11-10, message 18de6733). */
  | { readonly type: "owners.room.post"; readonly text: string }
  /** The user cancels an owner's pending reservation. */
  | { readonly type: "owners.reservation.cancel"; readonly id: string }
  /**
   * A single chat's one-to-one conversations with sessions of other chats (Human 2026-12-05, message 54b69f92): without
   * `with` the list of them, with `with` the conversation with that session. The Human reads them; the sessions write.
   */
  | { readonly type: "direct.request"; readonly with?: string }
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
  | { readonly type: "owners.room.result"; readonly room: string; readonly entries?: readonly TeamRoomEntry[]; readonly error?: string }
  /**
   * The answer to `direct.request`: the chat's own session, the other sessions' chat names the window knows, and either
   * the conversations (no `with`) or the entries of the conversation with `with`.
   */
  | { readonly type: "direct.result"; readonly self: string; readonly with?: string; readonly names: Readonly<Record<string, string>>;
      readonly conversations?: readonly DirectConversation[]; readonly entries?: readonly TeamRoomEntry[]; readonly error?: string }
  | { readonly type: "session.bound"; readonly agentId: string; readonly reset?: boolean; readonly conversationId?: string }
  /** The runtime no longer has the chat's session: the chat is released from it and keeps what the view still shows. */
  | { readonly type: "session.detached"; readonly agentId: string }
  /** A session left this conductor chat as a single: the chat stops showing its questions and answers (its runs). */
  | { readonly type: "timeline.forget"; readonly agentId: string; readonly runIds: readonly string[] }
  /** The answer to `session.join`: the chat closes when it joined; otherwise why not. */
  | { readonly type: "session.join.result"; readonly joined: boolean; readonly error?: string }
  /** This conductor chat's Main sessions with their fixed numbers and roles, for its session tabs. */
  /** The owner session "+" just added and numbered; the chat opens its tab. */
  | { readonly type: "session.added"; readonly agentId: string; readonly number: string }
  /** The owner window asked this conductor chat to show its owners' room. */
  | { readonly type: "owners.room.show" }
  /**
   * The plugin's answer to `conductor.target`: the held target now (absent: automatic assignment) and the message's rest
   * to send, or the refusal shown at the composer (`error`, by `code`), which leaves the target and the draft as they were.
   */
  | { readonly type: "conductor.target.result"; readonly requestId: string; readonly directive?: boolean;
      readonly target?: { readonly agentId: string; readonly number: string }; readonly body?: string; readonly error?: string; readonly code?: string };

/** One of a single chat's one-to-one conversations (plugin `messages.py dms`). */
export interface DirectConversation {
  readonly with: string; readonly entries: number; readonly lastAt?: string; readonly lastFrom?: string; readonly lastText?: string;
}

/** Validates one work-chat message (`parseClientMessage` has already checked its type name). */
export function parseOwnersMessage(value: Record<string, unknown>): OwnersClientMessage | undefined {
  switch (value.type) {
  case "session.migrate":
    if (typeof value.model !== "string" || !value.model.trim() || value.model.length > 200 ||
      (value.reasoningEffort !== undefined && !["none", "low", "medium", "high", "xhigh", "max"].includes(String(value.reasoningEffort)))) return undefined;
    return { type: value.type, model: value.model.trim(),
      ...(value.reasoningEffort ? { reasoningEffort: value.reasoningEffort as "none" | "low" | "medium" | "high" | "xhigh" | "max" } : {}) };
  case "session.reopen":
  case "session.close":
  case "session.reset":
  case "session.compact":
    return isRuntimeId(value.agentId) ? { type: value.type, agentId: value.agentId } : undefined;
  case "session.add":
  case "session.join":
    return { type: value.type };
  case "conductor.target": {
    if (typeof value.requestId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(value.requestId)) return undefined;
    if (value.messageId !== undefined && !isRuntimeId(value.messageId)) return undefined;
    const messageId = typeof value.messageId === "string" ? { messageId: value.messageId } : {};
    if (typeof value.text === "string" && value.number === undefined && value.text.trim() && value.text.length <= 100_000) {
      return { type: value.type, requestId: value.requestId, text: value.text, ...messageId };
    }
    return value.text === undefined && Number.isSafeInteger(value.number) && (value.number as number) >= 0
      ? { type: value.type, requestId: value.requestId, number: value.number as number } : undefined;
  }
  case "work.session.add":
  case "work.room.open":
    return isRuntimeId(value.chatId) ? { type: value.type, chatId: value.chatId } : undefined;
  case "work.session.close":
  case "work.session.reset":
  case "work.session.compact":
  case "work.session.detach":
  case "work.session.stop":
    return isRuntimeId(value.chatId) && isRuntimeId(value.agentId) ? { type: value.type, chatId: value.chatId, agentId: value.agentId } : undefined;
  case "work.session.model": {
    if (!isRuntimeId(value.chatId) || !isRuntimeId(value.agentId)) return undefined;
    if (value.role !== undefined && value.role !== "owner" && value.role !== "work" && value.role !== "workLight") return undefined;
    const role = value.role === "work" || value.role === "workLight" ? { role: value.role as "work" | "workLight" } : {};
    if (value.model === undefined) return { type: value.type, chatId: value.chatId, agentId: value.agentId, ...role };
    if (typeof value.model !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(value.model)
      || (value.reasoningEffort !== undefined && !reasoningEfforts.has(String(value.reasoningEffort)))) return undefined;
    return { type: value.type, chatId: value.chatId, agentId: value.agentId, ...role, model: value.model,
      ...(value.reasoningEffort ? { reasoningEffort: value.reasoningEffort as "none" | "low" | "medium" | "high" | "xhigh" | "max" } : {}) };
  }
  case "work.query.cancel":
    return isRuntimeId(value.chatId) && isRuntimeId(value.messageId) ? { type: value.type, chatId: value.chatId, messageId: value.messageId } : undefined;
  case "work.helper.report":
    return isRuntimeId(value.agentId) && isRuntimeId(value.runId) ? { type: value.type, agentId: value.agentId, runId: value.runId } : undefined;
  case "owners.room.request":
    return { type: value.type };
  case "direct.request":
    if (value.with === undefined) return { type: value.type };
    return isRuntimeId(value.with) ? { type: value.type, with: value.with } : undefined;
  case "owners.reservation.cancel":
    return typeof value.id === "string" && /^msg-\d{8}T\d{12}Z-[a-f0-9]{8}$/.test(value.id) ? { type: value.type, id: value.id } : undefined;
  case "owners.room.post":
    return typeof value.text === "string" && value.text.trim() && value.text.length <= 100_000 ? { type: value.type, text: value.text } : undefined;
  }
  return undefined;
}
