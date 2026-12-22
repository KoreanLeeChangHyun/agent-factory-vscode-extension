/**
 * Owners (담당자): the owner chats and their internal sessions. Each owner chat is one Main session with its own window;
 * owners talk to each other directly (사용자님 2026-12-20, message 435c57af) and the Human mentions another owner with
 * `@S003` (answer "3", messages 480306c6 and e613610a). Owners' rooms, numbers and reservations queues are the plugin's
 * (`messages.py dms|dm|mention`, `background.py reservations`). The webview side is static/js/chat/owners/. Other
 * features and adapters import this file only.
 *
 *   session-lanes.ts  the chat's internal `-cN` sessions: which session takes a message, run state, restored runs
 *   lanes.ts          those sessions as runs: provider move, concurrent context, follow-ups, recovery
 *   owner-sessions.ts the sessions' next identity, turns and compacting one session
 *   host.ts           one-to-one conversations with other owners and the Human's `@S003` mention
 *   reservations.ts   the owners the plugin's reservations job started
 */
export { OwnerLanes, presentedRequest, startedExecution } from "./lanes";
export type { DelegationCapabilities, LaneImage, LaneRuntime, MergedSends } from "./lanes";
export { SessionLanes, internalSessionPrimary, isInternalMainSession } from "./session-lanes";
export type { LaneSend, RouteChange, RoutedOutput, RoutedRun, RoutingEvents, RoutingRuntime, SessionLane, SessionOptions } from "./session-lanes";
export { OwnerSessions } from "./owner-sessions";
export type { OwnerLane, OwnerSessionsHost } from "./owner-sessions";
export { OwnerRoomHost } from "./host";
export type { DirectSummary, OwnerChatPanel, OwnerHostMessage, OwnerListing, OwnerRequest, OwnerRoomHostPort, OwnerRoomPost, OwnerTeamClient } from "./host";
export { reservationRecheckMs, startedOwners } from "./reservations";
export type { ReservationOutcome, ReservationRecord } from "./reservations";
