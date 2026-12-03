/**
 * Owners (담당자, refactoring unit E9): the owner window and a conductor chat's owners show what the plugin decides. The
 * owner set (numbers, labels, closed owners, the project's display limit and the hidden owners; plugin unit P13, K16,
 * K18) and the reservations (plugin unit P12, K19) are the plugin's; the window sends the user's changes and shows the
 * record. The host's background timer calls `background.py reservations`. The webview side is static/js/chat/owners/
 * (the chat's owners' room and mentions) and static/js/control/owners/ (the owner window). Other features and adapters
 * import this file only.
 *
 *   owner-set.ts     the plugin's owner set port (`messages.py owners|owner-*`), the view the window draws and the one
 *                    hand-over of the window's earlier records
 *   project-owners.ts  each project's owner set as a window shows it: numbers, closed and hidden owners, the display
 *   reservations.ts  the reservations job's answer as the chat shows it
 *   mentions.ts      owners calling each other in their room within bounded starts, "@전체", the reservation type
 *   owner-sessions.ts  a chat's owner sessions: "+", stop, reset and compact of one session
 *   host.ts          a conductor chat's owners' room on the host: room, posts, reservations, "@전체" copies, mention starts
 */
export { DEFAULT_OWNER_LIMIT, ShownOwnerSet, ownersRoomOf, pluginOwnerSet, readOwnerSetView } from "./owner-set";
export type { ActionVerdict, AdoptedChat, OwnerDisplay, OwnerSetChat, OwnerSetOwner, OwnerSetPort, OwnerSetView } from "./owner-set";
export { ProjectOwners, chatPrimary } from "./project-owners";
export { OwnerSessions } from "./owner-sessions";
export type { OwnerLane, OwnerSessionsHost } from "./owner-sessions";
export { OwnerRoomHost } from "./host";
export type { OwnerChatController, OwnerChatPanel, OwnerRoomHostPort, OwnerTeamClient } from "./host";
export type { OwnerChatRecord, OwnerSession, ProjectOwnersHost } from "./project-owners";
export { pendingReservations, reservationRecheckMs, skippedReservations, startedOwners } from "./reservations";
export type { ReservationOutcome, ReservationRecord } from "./reservations";
export { OWNER_EVERYONE_MARKER, OWNER_MENTION_LIMITS, OWNER_MENTION_MARKER, OWNER_RESERVATION_MARKER, OwnerMentionWaker, everyoneMentionMessage,
  ownerMentionMessage } from "./mentions";
export type { OwnerReservation, OwnerRoomEntry, OwnerWake, OwnerWakeStop } from "./mentions";
