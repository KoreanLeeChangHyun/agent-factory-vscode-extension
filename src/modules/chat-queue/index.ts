/**
 * Chat queue (units E1, E11): delivering inputs to the plugin queue ledger and the batches it gives to a run, the
 * composer outbox of unconfirmed sends, and withdrawing or resuming queued messages. Other features and adapters import
 * this file only.
 */
export { LedgerQueue, errorCode, failedStart } from "./ledger-queue";
export { pluginLedger, inputDispatchId, LedgerRefusal, type QueueLedger, type LedgerBatch, type LedgerItem, type LedgerHold, type LedgerCommand } from "./ledger";
export { takeQueuedSend, type RoutedSend } from "./queued-withdrawal";
export { ChatOutbox, unclassifiedFailure, type ComposerRequest, type OutboxEntry, type OutboxFailure } from "./outbox";
export { ChatQueueHost, dispatchFailure } from "./host";
export type { ChatQueuePorts, ComposerExecution, QueuePanel, QueuePanelController, QueueRuntimeConnection, ComposerRuntime, DispatchAcceptance, PreparedDispatch, QueueStorage, QueuedMessage, QueueLane, QueueRuntime, QueueEvents, QueueOptions, QueueRouteChange, QueueRecordEvent } from "./ports";
