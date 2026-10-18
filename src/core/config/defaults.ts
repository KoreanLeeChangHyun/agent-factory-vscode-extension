import type { StatusItemId } from "./types";

export const DEFAULT_STATUS_ITEMS: readonly StatusItemId[] = [
  "status",
  // Performer counts live in the control center (Human decision 2026-10-17, message 5fa1925a).
  "project",
  "branch",
  // Account windows, not context: several sessions answer one chat (Human decision 2026-10-17, message a5c4ac86).
  "fiveHourRemaining",
  "weeklyRemaining",
  "queue"
];

/** The performer status bar until it is changed: where the one session works, its time and context (Human requests 2026-10-18, messages 80459e29 and 43f211b3). */
export const DEFAULT_PERFORMER_STATUS_ITEMS: readonly StatusItemId[] = [
  "status",
  "project",
  "branch",
  "elapsed",
  "context",
  "fiveHourRemaining",
  "weeklyRemaining"
];

/** Items that only describe the conductor's own delegation; a performer status bar never offers them. */
export const CONDUCTOR_ONLY_STATUS_ITEMS: readonly StatusItemId[] = ["agents", "agentsTotal"];
