/**
 * The timeline module's shapes and outside capabilities (refactoring unit E4).
 *
 * The message shapes are structural copies of the protocol's (`MessageSubmission`, `conversation.history`): importing
 * protocol/messages.ts here would put this module into the protocol ↔ runtime client import cycle. The manager's port
 * passes them on as host messages, as the chat-panels module does (unit E6).
 */
import type { TaskMode } from "../../common/types/agent-runtime";
import type { BusinessMode, InterviewQuestion } from "../../common/types/business-mode";
import type { GeneratedImage } from "../../common/types/generated-image";

/** How a restored user message was submitted (protocol `MessageSubmission`). */
export interface HistorySubmission {
  readonly backgroundContinuation?: boolean;
  readonly runId?: string;
  readonly acceptedAt?: string;
  readonly taskMode: TaskMode;
  readonly businessMode: BusinessMode;
  readonly goal: boolean;
  readonly guidance?: string;
}

/** An attachment a restored user message was sent with, as its recorded reference block names it (no identity). */
export interface HistoryAttachmentReference {
  readonly kind: "file" | "folder" | "image";
  readonly name: string;
  readonly uri?: string;
  readonly mediaType?: string;
  readonly size?: number;
}

/** A restored message's attachment as the webview shows it; an image staged by this chat keeps its staged identity. */
export interface HistoryAttachment extends HistoryAttachmentReference { readonly id: string }

/** One restored timeline message. */
export interface HistoryMessage {
  readonly type: "user" | "assistant" | "interview";
  readonly secureInput?: boolean;
  readonly id: string;
  readonly runId: string;
  readonly text: string;
  readonly question?: InterviewQuestion;
  readonly phase?: "final";
  readonly submission?: HistorySubmission;
  readonly capturedRequest?: string;
  readonly attachments?: readonly HistoryAttachment[];
  readonly images?: readonly GeneratedImage[];
  /** The chat's Main session that holds this message, set by the host when it merges the chat's sessions. */
  readonly agentId?: string;
}

/** One page of restored conversation, oldest message first. */
export interface ConversationHistory {
  readonly conversationId?: string;
  readonly nextBefore?: string;
  readonly messages: readonly HistoryMessage[];
}

/** The runtime client's history reads the timeline host uses. */
export interface HistoryClient {
  history?(agentId: string, options?: { before?: string; limit: number; conversationId?: string | null }): Promise<ConversationHistory>;
  chatSessionIds?(agentId: string): Promise<readonly string[]>;
}

/** What the host needs of one open chat panel. */
export interface TimelinePanel {
  readonly disposed?: boolean;
  readonly state: {
    readonly agentId?: string;
    readonly conversationId?: string;
    readonly sessionConversations?: Readonly<Record<string, readonly string[]>>;
  };
}

/** The `history.request` message the webview sends for an earlier page or a session tab. */
export interface HistoryRequest { readonly type: "history.request"; readonly before?: string; readonly session?: string }

/** The host messages the timeline posts. */
export type TimelineMessage =
  | { readonly type: "conversation.history"; readonly agentId: string; readonly history: ConversationHistory; readonly session?: string }
  | { readonly type: "host.notice"; readonly level: "error"; readonly text: string };

/** Capabilities of the panel manager, called when used so a replaced manager method is the one called. */
export interface TimelinePorts<Panel extends TimelinePanel> {
  connect(panel: Panel): Promise<{ readonly available: true; readonly client: HistoryClient } | { readonly available: false }>;
  post(panel: Panel, message: TimelineMessage): Promise<void>;
}
