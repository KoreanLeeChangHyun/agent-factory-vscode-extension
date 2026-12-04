/**
 * Conductor (지휘자, refactoring unit E8): the conductor chat shows what the plugin decides. Which owner session takes a
 * message, the hidden and closed owners it skips, the owner limit and the routing log are the plugin's (unit P14,
 * `conductor_queue.py route|reroute`); the chat sends its message with the state it holds and shows the decision. The
 * extension has no router model, no routing rules and writes no routing log. The webview side is static/js/chat/conductor/.
 * Other features and adapters import this file only.
 *
 *   routing.ts      the plugin router port (`route --enqueue`, `reroute`), the routing input and the decision's display
 *   designation.ts  the conductor chat's fixed name, the plugin's designation port (`designation`, `conductor-on|off|recover`;
 *                   K15) and the conductor chats a project's flow records name (read once to import an old designation)
 *   shown-designation.ts  the designation as this window shows it: read once per project, the old workspace value
 *                   imported once and removed once the plugin holds a record, ON/OFF/repair through the plugin,
 *                   demotions shown through the host
 *   chats.ts        the conductor chat as this window shows it: ON/OFF, the designated chat opened or switched to,
 *                   demoted conductors shown as soloists, its fixed name and the flow records' role
 *   session-routing.ts  a chat session's routing among its owner sessions: the routing state, the topic index, delivery
 *                   of what the ledger holds to a free session, `reroute`; the session's options and lanes
 *   membership.ts   which chat a session belongs to now: the plugin's record of sessions moved between single and owner
 */
export { pluginRouter, routingMessage, routingSelection, routingFallback, routerModel, RoutingRefusal } from "./routing";
export type { ConductorRouter, SessionMove, SessionMoveResult, RoutingDecision, RoutingMessage, RoutingMethod, RoutingMove, RoutingOwner, RoutingReasonCode, RoutingResult, RoutingState } from "./routing";
export { CONDUCTOR_CHAT_TITLE, DEMOTED_CONDUCTOR_TITLE, chooseConductorChat, conductorRenameRefusal, pluginDesignation, recordedConductors } from "./designation";
export type { ConductorDesignation, ConductorFlow, DemotedConductor, DesignationChange, DesignationPort, RecordedConductor } from "./designation";
export { ConductorDesignations, CONDUCTOR_CHATS_KEY, CONDUCTOR_ENABLED_KEY } from "./shown-designation";
export type { DesignationHost } from "./shown-designation";
export { ConductorChats } from "./chats";
export type { ConductorChatPanel, ConductorChatsPort, FlowSessionRole } from "./chats";
export { RoutedSessions, internalSessionPrimary, isInternalMainSession } from "./session-routing";
export { detachedSession, joinedPrimary, joinedSessions, recordMovedSessions } from "./membership";
export type { MovedSessions } from "./membership";
export type { LaneSend, RouteChange, RoutedItem, RoutedOutput, RoutedRun, RoutingEvents, RoutingRuntime, SessionLane, SessionOptions } from "./session-routing";
