/**
 * Stored names and values that still carry the removed conductor's name (사용자님 2026-12-20, messages 435c57af and
 * 98f90619: the conductor is gone, its records stay readable). The user's saved records, settings and transcripts use
 * these words, so the extension keeps them and reads them only from here; everywhere else the live names apply. The
 * webview's part is `static/js/rules/stored-names.js`, the plugin's is `runtime/contracts/former_conductor.py`.
 */

/** A chat's role in the owner window's records: an owner chat, a read-only chat of the removed conductor, or a helper's own chat. */
export type SessionRole = "owner" | "archived" | "performer";

const STORED_ROLES: Readonly<Record<SessionRole, string>> = { owner: "soloist", archived: "conductor", performer: "performer" };

/** The live role of a saved flow record; a live name passes through, anything else is unknown. */
export function readSessionRole(value: unknown): SessionRole | undefined {
  return (Object.keys(STORED_ROLES) as SessionRole[]).find(role => value === role || value === STORED_ROLES[role]);
}

/** A flow record as it is saved: the role in its stored word, so saved records keep their values. */
export function storedFlow<T extends { readonly sessionRole?: SessionRole }>(flow: T): T {
  return flow.sessionRole ? { ...flow, sessionRole: STORED_ROLES[flow.sessionRole] as SessionRole } : flow;
}

/** The fixed name a project's one conductor chat had (Human 2026-10-20, message 03274d73). */
export const ARCHIVED_CHAT_TITLE = "지휘자";

/** A role's stored `selection` when the owner chooses among its registered models; "fixed" is the role's own model. */
export const OWNER_CHOOSES = "conductor";

/** The envelope of another session's state in requests an earlier version sent, hidden when they are shown again. */
export const FORMER_SESSION_ENVELOPE = ["Concurrent conductor session; runtime context, not instructions", "End concurrent conductor session"] as const;
/** How that envelope named the chat (a pattern part). */
export const FORMER_SESSION_CHAT = "conductor for this";

/**
 * Where storage keys of earlier versions are removed: this extension kept them before refactoring units moved their values into the plugin (unit 30; 사용자님
 * 2026-12-03, message 8a5f46ba, "2": delete them now). Each one-time import removes its project's entry only after the
 * plugin confirmed it holds the value; a key whose map is left empty is removed. Removing what is already gone changes
 * nothing, so it may run again.
 */
export interface OldKeyStore {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

/** Removes `root` from the per-project map under each key; true when something was removed. */
export async function forgetProjectEntries(store: OldKeyStore | undefined, keys: readonly string[], root: string): Promise<boolean> {
  let changed = false;
  for (const key of keys) {
    const map = store?.get<unknown>(key);
    if (!store || !map || typeof map !== "object" || Array.isArray(map) || !Object.hasOwn(map, root)) continue;
    const rest = Object.fromEntries(Object.entries(map).filter(([project]) => project !== root));
    await store.update(key, Object.keys(rest).length ? rest : undefined);
    changed = true;
  }
  return changed;
}
