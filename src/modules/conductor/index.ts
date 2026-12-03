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
 *                   imported once (kept), ON/OFF/repair through the plugin, demotions shown through the host
 */
export { pluginRouter, routingMessage, routingSelection, routingFallback, routerModel, RoutingRefusal } from "./routing";
export type { ConductorRouter, RoutingDecision, RoutingMessage, RoutingMethod, RoutingMove, RoutingOwner, RoutingReasonCode, RoutingResult, RoutingState } from "./routing";
export { CONDUCTOR_CHAT_TITLE, DEMOTED_CONDUCTOR_TITLE, chooseConductorChat, conductorRenameRefusal, pluginDesignation, recordedConductors } from "./designation";
export type { ConductorDesignation, ConductorFlow, DemotedConductor, DesignationChange, DesignationPort, RecordedConductor } from "./designation";
export { ConductorDesignations, CONDUCTOR_CHATS_KEY, CONDUCTOR_ENABLED_KEY } from "./shown-designation";
export type { DesignationHost } from "./shown-designation";
