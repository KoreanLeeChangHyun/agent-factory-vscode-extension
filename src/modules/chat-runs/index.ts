/**
 * Chat runs (refactoring unit E3): following a chat's runs from the plugin's screen snapshots. A run's display reads its
 * `events` snapshot, its status and the active run of a reconnecting chat come from the agent snapshot (P9 `activeRun`),
 * and an ended run's answer is presented once. The webview side is static/js/chat/runs/. Other features and adapters
 * import this file only.
 *
 *   follow.ts   following one run until it ends, and presenting an ended run
 *   ports.ts    the run shapes and what the feature needs from outside
 *
 * The session's own state (busy, the current run, the queue a run's end drains, the Human's stop) stays with the session
 * controller until the queue moves (E11).
 */
export { followRun, presentEndedRun, terminalSummary } from "./follow";
export type { ContextObservation, HandoffStatus, RunActivity, RunEvents, RunFollowHost, RunObservation, RunOutput, RunResultView,
  RunStatusView, RunTrackingRuntime, RunUpdate } from "./ports";
