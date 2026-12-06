/**
 * Chat panels (refactoring unit E6): a chat panel's saved state, the Agent sidebar's chat list, project binding and
 * deleting a chat. The VS Code panels and tabs stay in the adapter (infrastructure/vscode/chat/panels/). Other features
 * and adapters import this file only.
 *
 *   host.ts                      session and conversation list requests; joins the sub-features
 *   ports.ts                     what the feature needs from outside
 *   restore/state.ts             the panel's saved state: new chat and restore
 *   restore/project-binding.ts   which project a panel belongs to
 *   sidebar/saved-chats.ts       saved chats, deleted-chat markers, ordered writes
 *   sidebar/listing.ts           the sidebar's chat list, with each session's summary and whether it is listed
 *   sidebar/presentation.ts      a sidebar chat's title, state line and order
 *   sidebar/deletion.ts          deleting a chat with its runtime records
 */
export * from "./restore/state";
export { ChatPanelsHost } from "./host";
export { DELETED_PANELS_KEY, LAST_CHAT_KEY, SIDEBAR_AGENTS_KEY, SavedChats } from "./sidebar/saved-chats";
export { ProjectBinding } from "./restore/project-binding";
export { namedChat, questionTitle, relativeTime, sidebarOrder, sidebarStatus, sidebarTitle } from "./sidebar/presentation";
export type { ChatPanelsPorts, PanelRecord, PanelReply, PanelRequest, PanelReviver, PanelRuntime, PanelRuntimeClient, PanelSession, PanelSessionSummary, PanelStore, SidebarAgent, SidebarPanels } from "./ports";
