/**
 * Which chat a Main session belongs to now (사용자님 2026-12-05, messages 54b69f92 and 27b4de82: "담당자는 지휘자에게 통제
 * 받는 단독자"). A session moves between single and owner without becoming another session; the plugin records the move
 * (`conductor_queue.py owner-detach|owner-join`, the owner set's `joined` and `detached`) and this window reads it from
 * the project snapshot's owner set. A chat's `-c<N>` sessions it detached are singles; the sessions it joined are its
 * owners. Everything that asks which chat a session's runs belong to (`internalSessionPrimary`, the chat's sessions, the
 * chat list) reads it here, so a session's questions and answers show in one chat at a time; nothing is copied.
 */

export interface MovedSessions {
  readonly primary: string;
  readonly joined?: readonly string[];
  readonly detached?: readonly string[];
}

/** Per project root: the moved sessions of its conductor chats as the plugin last recorded them. */
const projects = new Map<string, readonly MovedSessions[]>();
let joinedTo = new Map<string, string>();
let detachedFrom = new Set<string>();

/** Records a project's moved sessions (its owner set's chats, as last read). */
export function recordMovedSessions(root: string, chats: readonly MovedSessions[]): void {
  projects.set(root, chats.filter(chat => chat.joined?.length || chat.detached?.length)
    .map(chat => ({ primary: chat.primary, joined: [...chat.joined ?? []], detached: [...chat.detached ?? []] })));
  joinedTo = new Map([...projects.values()].flat().flatMap(chat => (chat.joined ?? []).map(agentId => [agentId, chat.primary] as const)));
  detachedFrom = new Set([...projects.values()].flat().flatMap(chat => chat.detached ?? []));
}

/** The conductor chat a session joined, if it did. */
export function joinedPrimary(agentId: string): string | undefined { return joinedTo.get(agentId); }

/** Whether a session left its chat as a single. */
export function detachedSession(agentId: string): boolean { return detachedFrom.has(agentId); }

/** The sessions that joined the chat whose first session is `primary`. */
export function joinedSessions(primary: string): readonly string[] {
  return [...joinedTo].filter(([, chat]) => chat === primary).map(([agentId]) => agentId).sort();
}
