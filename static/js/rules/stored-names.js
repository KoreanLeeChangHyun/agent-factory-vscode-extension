// Stored values that still carry the removed conductor's name (사용자님 2026-12-20, message 435c57af: old records stay
// readable). Saved settings and timelines use the word, so the webviews read it only from here. The host's part is
// src/common/stored-names.ts.
globalThis.AgentFactoryStoredNames = Object.freeze({
  /** A role's `selection` when the owner chooses among its registered models. */
  ownerChooses: "conductor",
  /** The type of a queue entry an earlier version left in a saved timeline. */
  queueEntry: "conductor"
});
