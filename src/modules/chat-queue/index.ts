/**
 * Chat queue (migration unit E1): sending, the waiting queue, the durable composer outbox, and withdrawing or resuming
 * queued messages. Other features and adapters import this file only.
 */
export { PrimaryQueue } from "./primary-queue";
export { batchBoundary } from "./batch";
export { takeQueuedSend, type RoutedSend } from "./queued-withdrawal";
export { ChatOutbox, unclassifiedFailure, type ComposerRequest, type OutboxEntry, type OutboxFailure } from "./outbox";
export { ChatQueueHost, dispatchFailure } from "./host";
export type { ChatQueuePorts, ComposerExecution, QueuePanel, QueuePanelController, QueueRuntimeConnection, ComposerRuntime, DispatchAcceptance, PreparedDispatch, QueueStorage, QueuedMessage, QueueLane, QueueRuntime, QueueEvents, QueueOptions, QueueRouteChange, QueueRecordEvent } from "./ports";
