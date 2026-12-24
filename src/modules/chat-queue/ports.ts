/**
 * What the chat queue needs from outside: the primary session it feeds (runtime, events, routing record), durable
 * storage for the composer outbox, and the panel it serves. Adapters and the session controller provide them.
 */
import type { AttachmentReference } from "../../common/types/attachment";
import type { ExecutionMode, ExecutionOptions } from "../../common/types/agent-runtime";
import type { ClientMessage, HostMessage, MessageSubmission } from "../../protocol/messages";
import type { QueueLedger } from "./ledger";

/** One message waiting for, or taken into, a dispatch of a chat session. */
export interface QueuedMessage {
  readonly handoffId?: string;
  readonly handoffRecord?: Promise<string[]>;
  readonly text: string;
  readonly attachments: readonly AttachmentReference[];
  readonly execution: ExecutionOptions;
  readonly resolve?: () => void;
  readonly onStarted?: (submission: MessageSubmission) => void;
  readonly onFailure?: (error: unknown) => void;
}

/** Another session of the chat, as far as the queue counts and withdraws its waiting messages. */
export interface QueueLane<TItem extends QueuedMessage> {
  /** The internal session (`<primary>-c<N>`) this lane runs. */
  readonly agentId?: string;
  readonly busy: boolean;
  readonly uncertain?: boolean;
  readonly followUps: TItem[];
}

/** The runtime capabilities the queue uses: the session's run that is still active, and the plugin's queue ledger. */
export interface QueueRuntime {
  activeRun?(agentId: string): Promise<{ readonly agentId: string; readonly runId: string; readonly acceptedAt?: string } | undefined>;
  /** The plugin queue ledger (unit P10), or the command that reaches it; a runtime without either sends each input alone. */
  readonly queueLedger?: QueueLedger;
  queueCommand?(args: readonly string[]): Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }>;
}

export interface QueueEvents {
  readonly onQueueChanged?: (count: number) => void;
  readonly onBeforeQueueDrain?: () => Promise<void>;
  readonly onProgress: (text: string) => void;
  readonly onError: (message: string, level?: "error" | "cancelled") => void;
}

export interface QueueOptions {
  readonly handoffExperiment?: boolean;
  readonly pollIntervalMs?: number;
}

/** The part of a message's route the queue reports: withdrawn, or its session's state after a failed dispatch. */
export interface QueueRouteChange {
  readonly status?: "cancelled";
  readonly sessionStatus?: "unknown";
  readonly sessionError?: string;
  readonly startFailure?: { readonly code: string; readonly message?: string };
}

/** Durable key-value storage for the composer outbox (the panel's workspace state). */
export interface QueueStorage {
  get<T>(key: string, defaultValue: T): T;
  update(key: string, value: unknown): PromiseLike<void>;
}

export interface DispatchAcceptance {
  readonly preparationGuidance?: string;
  readonly agentId: string;
  readonly runId: string;
}

export interface DispatchImage {
  readonly path: string;
  readonly mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
}

/** A composer dispatch the runtime prepared; the outbox stores it so a retry replays exactly this request. */
export interface PreparedDispatch {
  readonly agentId: string;
  readonly arguments_: string[];
  readonly message: string;
  readonly images: readonly DispatchImage[];
  readonly preparationGuidance?: string;
}

export type DispatchArguments = [agentId: string, message: string, execution: ExecutionOptions, images?: readonly DispatchImage[]];

/** The runtime calls the outbox intercepts, records and recovers. */
export interface ComposerRuntime {
  submit(...args: DispatchArguments): Promise<DispatchAcceptance>;
  send(...args: DispatchArguments): Promise<DispatchAcceptance>;
  prepareComposerDispatch?(method: "submit" | "send", ...args: DispatchArguments): Promise<PreparedDispatch>;
  dispatchPreparedComposer?(prepared: PreparedDispatch): Promise<DispatchAcceptance>;
  /** Resolve a durable dispatch. Only an explicit not-found response proves absence. */
  dispatchAcceptance?(agentId: string, dispatchId: string): Promise<DispatchAcceptance | undefined>;
}

/** The panel's session controller, as far as the queue host sends, withdraws and resumes through it. */
export interface QueuePanelController {
  readonly running: boolean;
  readonly queueLength: number;
  removeQueued(messageId: string): Promise<boolean>;
  /** Moves a waiting message ahead of the others (the Human's "send now"); false when it no longer waits here. */
  promoteQueued(messageId: string): Promise<boolean>;
  /** Stops the running work of the chat; its records and results stay. */
  cancel(): Promise<void>;
  reconnect(): Promise<boolean>;
  send(text: string, attachments: readonly AttachmentReference[], execution: ExecutionOptions,
    onStarted?: (submission: MessageSubmission) => void, onFailure?: (error: unknown) => void): Promise<void>;
}

/** The queue state one chat panel keeps across messages. */
export interface QueuePanel {
  readonly state: { readonly panelId: string; readonly projectRoot?: string; readonly agentId?: string; readonly conversationId?: string;
    readonly role?: string; readonly capturedRun?: unknown };
  readonly disposed?: boolean;
  readonly controller?: QueuePanelController;
  readonly executionMode?: ExecutionMode;
  readonly executionModeExplicit?: boolean;
  /** Inputs this host is sending now. */
  pendingMessageIds?: Set<string>;
  /** Inputs a run accepted, as the view was told. */
  startedMessages?: Extract<HostMessage, { type: "chat.started" }>[];
  /** Serializes `chat.send` preparation in arrival order. */
  chatSendPreparation?: Promise<void>;
  queueReconciliation?: Promise<void>;
  queueResumeInFlight?: boolean;
  /** The panel's `ChatOutbox`, created and read by the queue host only. */
  outbox?: unknown;
  outboxKey?: string;
}

export type QueueRuntimeConnection =
  | { readonly available: true; readonly client: ComposerRuntime & {
    /** Accepted runs of these message identities on any Main session of the project. */
    messageAcceptances?(ids: readonly string[], mainAgentId?: string): Promise<Record<string, DispatchAcceptance>>;
    /** The inputs the queue ledger lists for an agent (agent snapshot `queue`): waiting, being sent, or failed to start. */
    queueView?(agentId: string): Promise<readonly LedgerListed[]> } }
  | { readonly available: false; readonly diagnostic: string };

/** An input as the agent snapshot's `queue` lists it. */
export interface LedgerListed {
  readonly messageId?: string | null;
  readonly status: "queued" | "dispatching" | "failed";
  readonly error?: { readonly code: string; readonly message?: string };
}

/** What the panel adapter supplies to the queue host. */
export interface ChatQueuePorts<TPanel extends QueuePanel> {
  /** Workspace storage of the outbox; none in a host without it. */
  storage(): QueueStorage | undefined;
  post(panel: TPanel, message: HostMessage): Promise<void>;
  connectRuntime(panel: TPanel): Promise<QueueRuntimeConnection>;
  /** The panel learned its first session from an accepted input: remember and show it. */
  bindAgent(panel: TPanel, agentId: string): Promise<void>;
  reconnectController(panel: TPanel): Promise<void>;
  ensureController(panel: TPanel): Promise<void>;
  ensureSudoBroker(panel: TPanel): Promise<void>;
  refreshWorktree(panel: TPanel): Promise<void>;
  /** The panel's work unit is merged and archived: it takes no new input. */
  archived(panel: TPanel): boolean;
  warnDirectBranch(panel: TPanel): Promise<void>;
  /** The recorded failed routing of this input, if its routing failed. */
  routingFailed(panel: TPanel, id: string): { readonly explanation?: string } | undefined;
  /** Prepares one input for the panel's session and hands it to `ChatQueueHost.dispatch`. */
  sendChat(panel: TPanel, text: string, attachments: readonly AttachmentReference[], execution: ComposerExecution, id: string,
    executionMode: ExecutionMode, executionModeExplicit: boolean | undefined): Promise<void>;
  /** Removes a withdrawn input from the owner window's waiting queries. */
  dismissPendingQuery(panel: TPanel, id: string): Promise<void>;
  failDocsAudit(projectRoot: string, messageId: string): Promise<void>;
  /** A run took these attachments: the panel releases their temporary images. */
  attachmentsSent(panel: TPanel, attachments: readonly AttachmentReference[]): void;
  defaultExecutionMode(): ExecutionMode;
  workIsolation(): boolean;
}

export type ComposerExecution = Extract<ClientMessage, { type: "chat.send" }>["execution"];
