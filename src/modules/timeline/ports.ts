/**
 * The timeline module's shapes and outside capabilities (refactoring unit E4).
 *
 * The message shapes are structural copies of the protocol's (`MessageSubmission`, `conversation.history`): importing
 * protocol/messages.ts here would put this module into the protocol ↔ runtime client import cycle. The manager's port
 * passes them on as host messages, as the chat-panels module does (unit E6). The restored page's shapes live in
 * common/types/agent-runtime.ts (unit 30, lane 2), where the protocol reads them too.
 */

export type { ConversationHistory, HistoryAttachment, HistoryAttachmentReference, HistoryMessage, HistorySubmission } from "../../common/types/agent-runtime";
import type { ConversationHistory } from "../../common/types/agent-runtime";

/** The runtime client's history reads the timeline host uses. */
export interface HistoryClient {
  history?(agentId: string, options?: { before?: string; limit: number; conversationId?: string | null }): Promise<ConversationHistory>;
  /** The message the agent's running answer replies to, with that run's conversation; no message when none runs. */
  runningRequest?(agentId: string): Promise<ConversationHistory>;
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

/** The `history.request` message the webview sends for an earlier page. */
export interface HistoryRequest { readonly type: "history.request"; readonly before?: string }

/** The host messages the timeline posts. */
export type TimelineMessage =
  | { readonly type: "conversation.history"; readonly agentId: string; readonly history: ConversationHistory }
  | { readonly type: "host.notice"; readonly level: "error"; readonly text: string };

/** Capabilities of the panel manager, called when used so a replaced manager method is the one called. */
export interface TimelinePorts<Panel extends TimelinePanel> {
  connect(panel: Panel): Promise<{ readonly available: true; readonly client: HistoryClient } | { readonly available: false }>;
  post(panel: Panel, message: TimelineMessage): Promise<void>;
}
