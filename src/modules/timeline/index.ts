/**
 * Timeline (refactoring unit E4): conversation display, history and the webview's saved timeline. Conversation history
 * comes from the plugin's `history` screen snapshot, never from runtime files. The webview side is
 * static/js/chat/timeline/. Other features and adapters import this file only.
 *
 *   host.ts                   restores a chat panel's history pages across its sessions (`history.request`)
 *   ports.ts                  the message shapes and what the feature needs from outside
 *   history/snapshot.ts       a history snapshot page as timeline messages; earlier conversations
 *   history/presentation.ts   what a recorded request shows of the Human's own text
 */
export { TimelineHost, withSession } from "./host";
export { conversationQuestions, endsCurrentConversation, historyMessages, historyPage, savedConversations } from "./history/snapshot";
export { historyPresentation, secureValuesGuidance, sharedNotesGuidance } from "./history/presentation";
export type { ConversationHistory, HistoryClient, HistoryMessage, HistoryRequest, HistorySubmission, TimelineMessage, TimelinePanel, TimelinePorts } from "./ports";
