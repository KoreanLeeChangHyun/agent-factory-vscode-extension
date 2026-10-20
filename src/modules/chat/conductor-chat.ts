/**
 * One conductor chat per project, always titled "지휘자" (Human request 2026-10-20, message
 * 03274d73-bfa8-4f58-8456-4101df5ca1db). Other Main chats, conversation sessions and their records stay as they are.
 */
export const CONDUCTOR_CHAT_TITLE = "지휘자";

interface ConductorCandidate {
  readonly panelId: string;
  readonly title: string;
  readonly role?: string;
  readonly projectRoot?: string;
}

/**
 * Reuse a saved chat explicitly named as conductor. Soloist chats are never promoted implicitly.
 */
export function chooseConductorChat<T extends ConductorCandidate>(saved: readonly T[], projectRoot: string): T | undefined {
  const main = saved.filter(entry => (entry.role ?? "main") === "main" && entry.projectRoot === projectRoot);
  return main.find(entry => entry.title === CONDUCTOR_CHAT_TITLE);
}

/** Why a new name is refused: the conductor's name is fixed, and another chat cannot take it. */
export function conductorRenameRefusal(conductor: boolean, title: string): "fixed" | "reserved" | undefined {
  if (conductor) return "fixed";
  return title.trim() === CONDUCTOR_CHAT_TITLE ? "reserved" : undefined;
}
