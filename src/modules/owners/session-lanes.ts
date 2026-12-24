/**
 * An owner chat's internal sessions (`<primary>-c<N>`). The primary session answers the Human; another session of the
 * same chat answers an independent message while the primary works, continues a message on another provider, or
 * continues the work a reported delegation started. Which session takes a message is this chat's own choice; the plugin
 * only queues it (`chat_queue.py enqueue|take`). The sessions' own runs are `lanes.ts`; the primary session's queue
 * and open decision are `modules/chat-queue` and `modules/decisions`.
 *
 * The runtime, events and output it uses are structural ports: the runtime client and the chat's output presenter
 * satisfy them, and this module imports neither.
 */
import { localize } from "../../common/localization";
import type { ConversationHistory, ExecutionOptions } from "../../common/types/agent-runtime";
import type { RequestView } from "../../protocol/features/control-center";
import type { QueuedMessage } from "../chat-queue/index";
import { SessionDecisions, type DecisionEvents, type DecisionRuntime } from "../decisions/index";

export interface SessionOptions {
  /** Explicit host opt-in for a Main created with --handoff-experiment. */
  readonly handoffExperiment?: boolean;
  readonly pollIntervalMs?: number;
  /** Optional bounded observation for tests; production observes until terminal or disposal. */
  readonly maxPolls?: number;
  /**
   * Main sessions this chat may run at once. 1 keeps the single session: every message waits for the running one. With
   * more, an independent message sent while a request runs is answered by another session of the same chat (Human
   * request 2026-10-13).
   */
  readonly maxSessions?: number;
  /**
   * The provider an existing Main session of this chat runs on, or undefined when the session does not exist. A session
   * keeps one provider; a message for another provider continues on a session of that provider (provider switch).
   */
  readonly sessionProvider?: (agentId: string) => Promise<string | undefined>;
  /**
   * Move an idle session of this chat to the provider of the given model (Human request 2026-11-10, message 171d5b20).
   * With it, a message for another provider continues the same session on that provider instead of another session.
   */
  readonly migrateSession?: (agentId: string, model: string, reasoningEffort: ExecutionOptions["reasoningEffort"]) => Promise<void>;
}

const INTERNAL_SESSION = /^(.+)-c(\d+)$/;
const PRIMARY_MAIN_ID = /^main-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * An internal Main session (`<primary>-c<N>`) that a chat creates to answer independent messages concurrently.
 * It has no chat window of its own, so session catalogs list only its primary. The primary may already be
 * deleted; a standard primary identity still marks the derived session as internal.
 */
export function isInternalMainSession(agentId: string, knownAgentIds: ReadonlySet<string> = new Set()): boolean {
  const match = INTERNAL_SESSION.exec(agentId);
  return Boolean(match && (knownAgentIds.has(match[1]!) || PRIMARY_MAIN_ID.test(match[1]!)));
}

/** The primary of the chat an internal session (`<primary>-c<N>`) belongs to; undefined for any other identity. */
export function internalSessionPrimary(agentId: string): string | undefined {
  return INTERNAL_SESSION.exec(agentId)?.[1];
}

/** Another internal Main session of this chat; its agent ID is derived from the primary so a restart finds it again. */
export interface SessionLane<TItem> {
  readonly agentId: string;
  created: boolean;
  busy: boolean;
  runId?: string;
  cancelRequested: boolean;
  uncertain?: boolean;
  /** Messages the Human sent "to the current request" while this session ran it; they continue in this session. */
  readonly followUps: TItem[];
  /** Set when this session took the chat over from sessions whose provider's usage limit ran out. */
  switchedFrom?: string;
}

/** What one session runs: a message (a decision's answer is a plain queued message), or a ledger batch of several. */
export type LaneSend<TItem> = TItem | readonly TItem[] | Omit<QueuedMessage, "handoffId" | "handoffRecord">;

/** The part of a message's route the session reports (the chat's `MessageRoute`). */
export interface RouteChange {
  readonly status?: "waiting" | "running" | "completed" | "skipped" | "failed" | "cancelled";
  readonly model?: string;
  readonly agentId?: string;
  readonly topic?: string;
  readonly selection?: "existing" | "new" | "free";
  readonly reason?: string;
  readonly explanation?: string;
  readonly request?: string;
  readonly sessionStatus?: "unknown";
  readonly sessionError?: string;
  readonly startFailure?: { readonly code: string; readonly message?: string };
}

/** A run as the chat's output lists it. */
export interface RoutedRun {
  readonly runId: string;
  readonly request: string;
  readonly status: string;
}

/** The chat's output the sessions start and read (the chat's output presenter). */
export interface RoutedOutput {
  start(agentId: string, runId: string, request?: string, messageIds?: readonly string[], execution?: ExecutionOptions): void;
  uncertain(runId: string): void;
  requests(): readonly { readonly id: string; readonly runs: readonly RoutedRun[] }[];
}

/** The runtime capabilities the sessions read: the chat's sessions, their records and their active runs. */
export interface RoutingRuntime extends DecisionRuntime {
  activeRun(agentId: string): Promise<{ readonly agentId: string; readonly runId: string; readonly acceptedAt?: string } | undefined>;
  listSessions?(): Promise<readonly { readonly agentId: string }[]>;
  history?(agentId: string): Promise<ConversationHistory>;
  requestView?(agentId: string, runId: string): Promise<RequestView>;
}

export interface RoutingEvents extends DecisionEvents {
  readonly onRunningChanged: (running: boolean) => void;
}

const RECENT_TURNS = 8;
const RECENT_TURN_CHARS = 4000;

export abstract class SessionLanes<TItem extends QueuedMessage> extends SessionDecisions<TItem, SessionLane<TItem>> {
  protected conversationResetInFlight: Promise<{ readonly conversationId: string; readonly startedAt: string }> | undefined;
  protected readonly lanes: SessionLane<TItem>[] = [];
  /** Recent Human messages and final answers of this chat, oldest first (context for another session, not a record). */
  protected readonly recentTurns: { readonly role: "human" | "assistant"; readonly text: string }[] = [];
  protected readonly bindingWaiters = new Set<() => void>();
  /** Called at each change of this chat's running sessions, so a reset can wait for its session to finish. */
  protected readonly idleWaiters = new Set<() => void>();
  /** Sessions taking a waiting message now, so a second hand-over does not take it twice. */
  protected readonly taking = new Set<string>();

  protected abstract override readonly runtime: RoutingRuntime;
  protected abstract override readonly events: RoutingEvents;
  protected abstract override readonly options: SessionOptions;
  protected abstract readonly output: RoutedOutput;
  /** The sessions' resets and turns (`owner-sessions.ts`). */
  protected abstract readonly ownerSessions: { resetting(agentId: string): boolean; active(agentId: string): boolean };
  protected abstract override traceRoute(execution: ExecutionOptions, change: RouteChange): void;
  /** Runs one message, or one ledger batch with its dispatch identity, on another session of this chat (`lanes.ts`). */
  protected abstract override runOnLane(lane: SessionLane<TItem>, sent: LaneSend<TItem>, decisionAnswer?: boolean, dispatchId?: string): Promise<void>;
  /** This chat's internal session named by a delivery (`lanes.ts`). */
  protected abstract deliveryLane(agentId: string | undefined): SessionLane<TItem> | undefined;

  /** Run state shown to the Human: the primary session or any other session of the chat is working. */
  protected emitRunning(primary: boolean): void {
    this.events.onRunningChanged(primary || this.lanes.some(lane => lane.busy));
    for (const waiter of [...this.idleWaiters]) waiter();
  }

  protected remember(role: "human" | "assistant", text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.recentTurns.push({ role, text: trimmed.length > RECENT_TURN_CHARS ? trimmed.slice(0, RECENT_TURN_CHARS) + " …[truncated in this context]" : trimmed });
    if (this.recentTurns.length > RECENT_TURNS) this.recentTurns.splice(0, this.recentTurns.length - RECENT_TURNS);
  }

  /** A message another session of the chat may take: one sent in a delegating task mode (not `direct`). */
  protected distributed(execution: ExecutionOptions): boolean {
    return (execution.taskMode ?? "direct") !== "direct";
  }

  /** Turns this chat may run at once. */
  protected get sessionLimit(): number {
    return this.options.maxSessions ?? 1;
  }

  /** A running request read back after a restart reads like a live one: the Human's text, or the report label. */
  protected async restoreActiveRun(agentId: string, runId: string): Promise<void> {
    if (!this.runtime.requestView) return;
    const view = await this.runtime.requestView(agentId, runId);
    if (view.agentId !== agentId || view.runId !== runId) throw new Error("Active session run identity mismatch");
    const request = view.backgroundContinuation ? localize("output.deliveryRequest") : view.humanText ?? view.original;
    this.output.start(agentId, runId, request);
  }

  /** Idle and able to take a new message. */
  protected sessionFree(agentId: string): boolean {
    if (this.ownerSessions.resetting(agentId) || this.taking.has(agentId)) return false;
    const lane = this.lanes.find(value => value.agentId === agentId);
    return lane ? !(lane.busy || lane.uncertain || lane.followUps.length > 0) : !(this.busy || Boolean(this.currentRunId));
  }
}
