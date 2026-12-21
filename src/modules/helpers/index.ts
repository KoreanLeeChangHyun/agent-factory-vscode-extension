/**
 * Helpers (보조자, refactoring unit E7): the chat's helper cards, task flow and report windows show what the plugin
 * records; the host's timer calls the plugin's background jobs. The extension reads no shell command and decides no
 * loop heal, sweep or report: the plugin does (unit P12, `scripts/background.py`). The webview side is
 * static/js/chat/helpers/ and static/js/viewers/helper-report/. Other features and adapters import this file only.
 *
 *   background.ts   the timer that calls `background.py heal|sweep|reports|reservations` for every connected project
 *                   (reservations: unit E9, when the plugin asks)
 *   numbers.ts      helper numbers from the project snapshot's `helpers`
 *   report.ts       a helper's request and report for the owner window's report modal (static/js/viewers/helper-report/)
 *   requests.ts     the approvals, plans and questions helpers wait on, each new one notified once (design-main-chat 26.6)
 *
 * The reports a session's ledger receives are taken by the chat queue (`LedgerQueue.collectLedger`, modules/chat-queue).
 */
export { BACKGROUND_INTERVALS, BackgroundJobs, RESERVATION_CHECK_MIN_MS } from "./background";
export type { BackgroundJob, BackgroundOutcome, BackgroundTarget, QueuedReport, ReservationEntry } from "./background";
export { helperNumbersOf, taskEntryHelpers, unnumbered, workflowHelpers } from "./numbers";
export { readHelperReport } from "./report";
export type { HelperReport } from "./report";
export type { HelperNumbers } from "./numbers";
export { HelpersHost, helperChanges } from "./host";
export { helperRequestChanges, waitingRequests } from "./requests";
export type { HelperRequestChange } from "./requests";
export type { HelperChange, HelperChild, HelperConnection, HelperDelegation, HelperPanel, HelperRequest, HelperRuntime, HelpersPort } from "./host";
