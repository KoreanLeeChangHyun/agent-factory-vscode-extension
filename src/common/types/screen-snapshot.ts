/**
 * Plugin screen snapshots the extension reads (docs/skills/design-plugin-extension-boundary, "화면 스냅숏 계약";
 * plugin runtime/contracts/screen.py). Only the plugin writes them; the screen client reads them and features draw them.
 * Unit E4 reads the `history` kind and the agent snapshot's history fields, unit E2 its open decision; unit E3 adds the
 * rest of the agent and the events kinds. Unit 30 (마무리) reads the `tasks` kind and the project snapshot's `workflows`.
 */
import type { GeneratedImage } from "./generated-image";

/** The schema version of each kind this extension draws. A reader also accepts the version just before it. */
export const SCREEN_SCHEMA_VERSIONS = { agent: 1, history: 1, events: 1, project: 1, tasks: 1 } as const;

/**
 * The optional contract parts (plugin `contracts.screen.FEATURES`) this extension needs of each kind (helper-ux HP). A
 * snapshot that does not name one was written by an older plugin: it is published again, and when this extension's
 * plugin cannot provide it either the screens say the versions do not match instead of drawing nothing.
 */
export const SCREEN_FEATURES = { project: ["workflowParent"] } as const;

/** The common header of every snapshot. */
export interface ScreenHeader {
  readonly kind: string;
  readonly schemaVersion: number;
  readonly revision: number;
  readonly generatedAt: string;
  readonly freshUntil: string | null;
  readonly pluginVersion: string | null;
  readonly projectId: string;
  /** The optional contract parts the writer always provides (helper-ux HP); absent from older plugins' snapshots. */
  readonly features?: readonly string[];
}

/** One finished run of a history page, with what the timeline shows of it. */
export interface HistoryEntry {
  readonly runId: string;
  readonly agentId?: string;
  readonly status?: string;
  readonly acceptedAt?: string;
  readonly taskMode?: string;
  readonly conversationId?: string | null;
  readonly goalMode?: boolean;
  readonly request: string | null;
  readonly result: string | null;
  /** Each `interview.question` event of the run with its line in the run's event log. */
  readonly interviewQuestions?: readonly { readonly line: number; readonly question: unknown }[];
  readonly images?: readonly GeneratedImage[];
}

/** One earlier conversation of an agent: its first run time and finished run count. */
export interface HistoryConversation {
  readonly conversationId: string | null;
  readonly startedAt: string;
  readonly runCount: number;
  /** Its finished runs' requests, oldest first: only in `screen.py conversations` (single-uiux H), not in snapshots. */
  readonly requests?: readonly ConversationRequest[];
}

/** One finished run's recorded request as `screen.py conversations` prints it (null: missing, linked or unreadable). */
export interface ConversationRequest {
  readonly runId: string;
  readonly taskMode?: string | null;
  readonly goalMode: boolean;
  readonly request: string | null;
}

/**
 * One Main session as `screen.py sessions` prints it for the Agent sidebar and its restore list: its run count, whether a
 * run is running or waits for the person, its last activity, the first runs' requests of its conversation and how many
 * of its helpers are working.
 */
export interface ScreenSession {
  readonly agentId: string;
  readonly model?: string;
  readonly runCount: number;
  readonly active: boolean;
  readonly waiting: boolean;
  readonly lastActivity: string | null;
  readonly requests: readonly ConversationRequest[];
  readonly workingHelpers: number;
  /** The primary session of the conductor chat this session joined as its owner. */
  readonly joinedChat?: string;
}

/** The run a forked conversation starts from, and the source page (conversation, `before`) that ends at it. */
export interface HistoryFork {
  readonly agentId: string;
  readonly runId: string;
  readonly available: boolean;
  readonly conversationId?: string | null;
  readonly before?: string | null;
}

/** What the timeline reads of an agent snapshot (unit E4): the history basis its pages are kept under, and the earlier
 * conversations. */
export interface AgentHistoryFields extends ScreenHeader {
  readonly kind: "agent";
  readonly agentId: string;
  readonly historyBasis?: string;
  readonly conversations?: readonly HistoryConversation[];
}

/** An allowed action, or a blocked one with the command's error code as its reason (plugin contracts/actions.py). */
export interface ActionVerdict {
  readonly allowed: boolean;
  readonly reason?: string;
  /** canAnswer of a decision: the agent's next message (`send`) or the task loop holding the run (`loop`). */
  readonly via?: "send" | "loop";
}

/** The agent's most recent open decision (plugin runs/actions.py `decision_entry`, unit P9). */
export interface OpenDecision {
  readonly runId: string;
  readonly role?: string;
  readonly decisionKind?: string | null;
  readonly heldBy?: string | null;
  readonly actions: { readonly canAnswer?: ActionVerdict; readonly canApprove?: ActionVerdict; readonly canCancel?: ActionVerdict };
}

/** What the decisions feature reads of an agent snapshot (unit E2). */
export interface AgentDecisionFields extends ScreenHeader {
  readonly kind: "agent";
  readonly agentId: string;
  readonly openDecision?: OpenDecision | null;
}

/** One run an agent snapshot shows (plugin screen/agent.py RUN_FIELDS and the judgement values, unit P8). */
export interface AgentRunSummary {
  readonly runId: string;
  readonly agentId?: string;
  readonly status: string;
  readonly taskMode?: string;
  readonly error?: { readonly code?: string; readonly message?: string } | null;
  readonly goalError?: string | null;
  readonly judgement?: { readonly active: boolean; readonly ended: boolean; readonly decisionOpen: boolean };
}

/** What run tracking reads of an agent snapshot (unit E3): the shown runs (active or with an open decision), the
 * latest run, and the newest active run (unit P9). */
export interface AgentRunFields extends ScreenHeader {
  readonly kind: "agent";
  readonly agentId: string;
  readonly runs?: readonly AgentRunSummary[];
  readonly latestRun?: AgentRunSummary | null;
  readonly activeRun?: { readonly runId: string } | null;
}

/** One input of the agent snapshot's `queue` (plugin queue ledger, units P10 and E11): waiting, being sent or failed. */
export interface ScreenQueueItem {
  readonly id: string;
  readonly messageId?: string | null;
  readonly status: "queued" | "dispatching" | "failed";
  readonly dispatchId?: string | null;
  /** The input's captured settings; a report the plugin queued carries its `deliveryId` (unit E7). */
  readonly execution?: { readonly deliveryId?: string; readonly taskMode?: string };
  readonly error?: { readonly code: string; readonly message?: string };
}

/** The agent snapshot's `queue`, present while the ledger lists an input of the agent. */
export interface AgentQueueFields extends ScreenHeader {
  readonly queue?: { readonly revision: number; readonly hold?: string | null; readonly items: readonly ScreenQueueItem[] };
}

/** The first line of a run's `events` snapshot. */
export interface EventsHeader extends ScreenHeader {
  readonly kind: "events";
  readonly seq: 0;
  readonly agentId: string;
  readonly runId: string;
  /** Present when the run worked outside the project (a work-unit worktree). */
  readonly workingDirectory?: string;
}

/** One normalized display event of a run (plugin screen/events.py): facts, never wording. */
export type ScreenEvent = { readonly seq: number; readonly type: string } & Readonly<Record<string, unknown>>;

/** One page of an agent's conversation, newest run first. */
export interface HistorySnapshot extends ScreenHeader {
  readonly kind: "history";
  readonly agentId: string;
  readonly entries: readonly HistoryEntry[];
  readonly page: { readonly before: string | null; readonly limit: number | null; readonly next: string | null; readonly total: number };
  /** The selected and the current conversation; null for a page of every run. */
  readonly conversation?: { readonly id: string | null; readonly current: string | null } | null;
  readonly conversations?: readonly HistoryConversation[];
  readonly fork?: HistoryFork | null;
  /** The agent's history basis the page was written under (conversation pages). */
  readonly basis?: string;
}

/**
 * One workflow (task loop) of the project snapshot (plugin `screen/project.py`): the loop's identity and judgement, and,
 * when the plugin found them, the Main run that started it (`parent`, `statePath` being the binding `loop.py` takes) and
 * each open question's hash and binding (`decisionQuestions`, unit 30).
 */
export interface ProjectWorkflow {
  readonly loopId: string;
  readonly workAgentId: string;
  readonly workflowId?: string | null;
  readonly status?: string;
  readonly stateRevision?: number | null;
  readonly updatedAt?: string | null;
  readonly createdAt?: string;
  readonly currentTaskId?: string | null;
  /** The Main run that started the loop; null when it has none here (always present with feature `workflowParent`). */
  readonly parent?: {
    readonly agentId: string;
    readonly runId: string;
    readonly statePath: string;
    readonly conversationId?: string | null;
    readonly executionPolicy?: Readonly<Record<string, unknown>>;
  } | null;
  readonly decisionQuestions?: Readonly<Record<string, { readonly questionHash: string; readonly taskId?: string | null; readonly runId?: string | null }>>;
  /** The workflow's task IDs (lane 2 of unit 30). */
  readonly taskIds?: readonly string[];
  /** The loop's captured Work model, effort, approval policy, profile and execution policy (lane 2 of unit 30). */
  readonly execution?: Readonly<Record<string, unknown>>;
  readonly actions?: Readonly<Record<string, unknown>>;
  /** The same Main's failed loop this one took over (`loop.py start --retry-of`); absent on other loops. */
  readonly retryOf?: WorkflowLink;
  /** On a failed loop: the loops that took its task over, oldest first; absent when none did. */
  readonly retriedBy?: readonly WorkflowLink[];
}

/** One loop named by another (`retryOf`, `retriedBy`). */
export interface WorkflowLink {
  readonly workAgentId: string;
  readonly loopId: string;
}

/**
 * A task question no chat can answer because the Main run that started its loop is gone (project snapshot
 * `orphanQuestions`, helper-ux HP L4). `canClose` ends the wait with `loop.py close`, which keeps every record.
 */
export interface OrphanQuestion {
  readonly loopId: string;
  readonly workAgentId: string;
  readonly workflowId?: string | null;
  readonly title?: string | null;
  readonly mainAgentId?: string | null;
  readonly since?: string | null;
  readonly reason: string;
  readonly actions?: Readonly<Record<string, unknown>>;
}

/**
 * The project's task list (plugin `screen/tasks.py`, unit 30): every brief in the shape of `ProjectTaskEntry`, except
 * that a run names the Main run that started it (`origin`, whose request is in `origins` once) and carries its report's
 * beginning (`result.lead`) for the host to summarize.
 */
export interface TasksSnapshot extends ScreenHeader {
  readonly briefs: readonly Readonly<Record<string, unknown>>[];
  readonly origins: Readonly<Record<string, { readonly agentId: string; readonly runId: string; readonly request: string }>>;
}
