import { addressedSessionNumber } from "./session-address";
import { localize, describeLocalizedMessage, joinLocalizedMessages, type LocalizedMessage } from "../../common/localization";
import type { ActivityDetails, MessageSubmission } from "../../protocol/messages";
import { approvalMessage, describeDecisionApproval, type DecisionApproval } from "./decision-approval";
import { randomUUID } from "node:crypto";
import type { AttachmentReference } from "../../common/types/attachment";
import type { AgentRuntimeClient, ContextObservation, HandoffStatus } from "../../infrastructure/agent-factory/runtime/agent-client";
import type { ConversationCompaction } from "../../infrastructure/agent-factory/runtime/runtime-types";
import { mergePendingSends, runtimeImages, type PendingSend } from "./pending-sends";
import { takeQueuedSend, type RoutedSend } from "./queued-withdrawal";
import { diagnostics, describeError } from "../../common/diagnostics";
import { ChatOutputPresenter, type ChatOutput, type MessageRoute, type PresentedRun } from "./output-presenter";
import { selectSession, semanticExecution, type SemanticInference, type SessionSelection, type SessionTopic } from "./semantic-dialogue";
import { routingTopic, type RoutingCandidate, type RoutingDecisionMethod, type RoutingRecordEvent } from "./routing-record";

const log = diagnostics("controller");

export { withAttachmentReferences, runtimeImages } from "./pending-sends";
export { delegatedModelGuidance, orchestratorGuidance, orchestratorModeGuidance, taskWorkspaceGuidance, workIsolationUnavailableGuidance } from "./delegation-guidance";
import type { ExecutionOptions, NativeGoal, GoalAction, AccountLimits } from "../../common/types/agent-runtime";
import { modelProvider } from "../../infrastructure/agent-factory/providers/maestro-selection";

const TERMINAL_STATES = new Set(["completed", "needs-human-decision", "failed", "cancelled"]);

export interface SessionControllerEvents {
  readonly onRoute?: (route: MessageRoute) => void;
  readonly onOutput?: (output: ChatOutput) => void;
  readonly onHandoffError?: (error: unknown) => void;
  readonly onHandoffPreparation?: (status: HandoffStatus) => void;
  readonly onContextObservation?: (observation: ContextObservation, runId: string) => void;
  readonly onBound: (agentId: string) => void;
  readonly onRunningChanged: (running: boolean) => void;
  readonly onQueueChanged?: (count: number) => void;
  readonly onBeforeQueueDrain?: () => Promise<void>;
  readonly onAssistantText: (text: string, phase?: "commentary" | "final", runId?: string, localization?: LocalizedMessage) => void;
  /** Appends generated text to a live preview identified by run, stream and provider block id. */
  readonly onAssistantDelta?: (delta: { readonly runId: string; readonly stream: "commentary" | "final"; readonly id: string; readonly text: string }) => void;
  readonly onInterviewQuestion?: (question: import("../../common/types/business-mode").InterviewQuestion, runId: string) => void;
  readonly onProgress: (text: string) => void;
  readonly onUsage: (
    usedTokens: number, contextWindowTokens: number, weeklyUsedPercent?: number, fiveHourUsedPercent?: number,
    weeklyResetsAt?: number, fiveHourResetsAt?: number
  ) => void;
  readonly onAccountLimits?: (limits: AccountLimits) => void;
  readonly onActivity: (activity: {
    readonly id: string;
    readonly category: "command" | "file" | "tool";
    readonly phase: "started" | "completed" | "failed";
    readonly text: string;
    readonly title?: string;
    readonly diff?: string;
    readonly output?: string;
  } & ActivityDetails) => void;
  readonly onDecision?: (runId: string | null, canApprove?: boolean, approval?: DecisionApproval) => void;
  readonly onHumanDecision?: (text: string, submission: MessageSubmission) => void;
  readonly onGoal?: (goal: NativeGoal | null, error?: string) => void;
  readonly onStatusObserved?: (status: string) => void;
  readonly onError: (message: string, level?: "error" | "cancelled") => void;
}

export interface SessionControllerOptions {
  /** Host-provided, tool-free model inference for topic routing and response synthesis. */
  readonly semanticInference?: SemanticInference;
  /** Read current user annotations at routing time, including edits after this controller was created. */
  readonly sessionLabel?: (agentId: string) => string | undefined;
  /** The Main session of this chat that holds a fixed number (A04), for a message that addresses it by number. */
  readonly sessionByNumber?: (number: string) => string | undefined;
  /** Whether this session ever had a message or run; a session the Human added with "+" has none until its first message. */
  readonly sessionStarted?: (agentId: string) => boolean;
  /**
   * Whether this conductor chat's open owner sessions have reached the Human's owner-session count. Then the router adds
   * no session and gives the message to an open one (Human 2026-11-14, message fe40fb3e).
   */
  readonly sessionsFull?: () => boolean;
  /** The routed session's fixed number and the role the Human assigned to it; the session is told both with each message. */
  readonly sessionIdentity?: (agentId: string) => { readonly number?: string; readonly role?: string } | undefined;
  /**
   * Every numbered owner session of this conductor chat. The routed session learns the others and their shared owners'
   * room (Human decision 2026-11-10, message e5114790).
   */
  readonly sessionOwners?: () => readonly { readonly agentId: string; readonly number?: string; readonly role?: string }[];
  /**
   * An owner session the Human closed (Human 2026-11-10, message 79079e3b): the router, number addressing and free-session
   * distribution never give it a message, and its number is never reused.
   */
  readonly sessionClosed?: (agentId: string) => boolean;
  /**
   * An open owner session the owner window hides now ("숨긴 담당자", past its owner count; Human 2026-11-25, message
   * c405bef5). Like a closed one it takes no new message from the router, a mention, a number or free-session
   * distribution until it is shown again; its runs, conversation and answers to its own questions are kept.
   */
  readonly sessionHidden?: (agentId: string) => boolean;
  /** Re-read labels the runtime keeps (Main can label its sessions) before a message is routed among several sessions. */
  readonly refreshSessionLabels?: () => Promise<void>;
  /** Explicit host opt-in for a Main created with --handoff-experiment. */
  readonly handoffExperiment?: boolean;
  readonly pollIntervalMs?: number;
  /** Optional bounded observation for tests; production observes until terminal or disposal. */
  readonly maxPolls?: number;
  /**
   * Main sessions this chat may run at once (the logical conductor and its internal sessions). 1 keeps the single
   * session: every message waits for the running one. With more, an independent message sent while a request runs is
   * answered by another session of the same chat (Human request 2026-10-13).
   */
  readonly maxSessions?: number;
  /**
   * A conductor chat: the conductor (router) distributes each ordinary message to an owner session, which works on it
   * directly (Human decision 2026-11-10, messages 117a5866 and eabc2758: conductor - owner - helper). Direct messages of
   * a single chat stay on its one session.
   */
  readonly conductorChat?: boolean;
  /**
   * The provider an existing Main session of this chat runs on, or undefined when the session does not exist. A session
   * keeps one provider; a message for another provider continues on a session of that provider (provider switch).
   */
  readonly sessionProvider?: (agentId: string) => Promise<string | undefined>;
  /**
   * The model the Human chose for one owner session (Human request 2026-11-09, message 9cc70399). It replaces the
   * composer's model for every message that session runs. In a conductor chat the host also gives an owner without its
   * own choice the model it last ran with (Human 2026-11-30); a session without either follows the composer.
   */
  readonly sessionModel?: (agentId: string) => {
    readonly model?: string; readonly reasoningEffort?: ExecutionOptions["reasoningEffort"];
    /**
     * The models of the Expert (work) and Worker (workLight) helpers this owner starts (Human 2026-11-18, message
     * 85bae0d8). They replace the chat's delegated settings for those roles in this owner's requests only.
     */
    readonly helpers?: Readonly<Partial<Record<"work" | "workLight", { readonly model: string; readonly reasoningEffort?: ExecutionOptions["reasoningEffort"] }>>>;
  } | undefined;
  /**
   * The owner's chosen model can no longer run on its session, which moved to another provider and cannot move back:
   * the host lets the choice go and says so once (Human 2026-11-18, message f5f79959). The run uses the composer's model.
   */
  readonly sessionModelReset?: (agentId: string) => void;
  /**
   * The Work isolation value the Human set on one owner session's tab (Human 2026-11-12, proposal "전체 탭을 지휘자
   * 기준으로"). A message the router assigns runs with its session's value; undefined keeps the message's own value.
   */
  readonly sessionWorkIsolation?: (agentId: string) => boolean | undefined;
  /**
   * Move an idle session of this chat to the provider of the given model (Human request 2026-11-10, message 171d5b20).
   * With it, a message for another provider continues the same session on that provider instead of another session.
   */
  readonly migrateSession?: (agentId: string, model: string, reasoningEffort: ExecutionOptions["reasoningEffort"]) => Promise<void>;
  /**
   * Durable distributor record (Human 2026-11-15, message 10a88815): each step of a distributed message's assignment,
   * for later analysis. It must not throw or wait; a failed record never changes the assignment.
   */
  readonly routingRecord?: (record: RoutingRecordEvent & { readonly at: string }) => void;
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

/** Another internal Main session of this chat; its agent ID is derived from the primary so a restart finds it again. */
interface ConcurrentLane {
  readonly agentId: string;
  created: boolean;
  busy: boolean;
  runId?: string;
  cancelRequested: boolean;
  uncertain?: boolean;
  /** Messages the Human sent "to the current request" while this session ran it; they continue in this session. */
  readonly followUps: PendingSend[];
  /** Set when this session took the chat over from sessions whose provider's usage limit ran out. */
  switchedFrom?: string;
}

interface LaneDecision {
  readonly lane: ConcurrentLane;
  readonly runId: string;
  readonly canApprove: boolean;
  readonly approval?: DecisionApproval;
  readonly execution: ExecutionOptions;
}

const RECENT_TURNS = 8;
const RECENT_TURN_CHARS = 4000;

type DecisionExecution = Pick<ExecutionOptions, "agentPermissions" | "agentModels" | "taskMode" | "businessMode" | "inspectionOnly">;

export class ChatSessionController {
  private agentId: string | undefined;
  private currentRunId: string | undefined;
  private currentRunAgentId: string | undefined;
  private busy = false;
  private pendingDecisionRunId: string | undefined;
  private pendingDecisionCanApprove = false;
  private pendingDecisionApproval: DecisionApproval | undefined;
  private submittedDecisionExecution?: DecisionExecution;
  private pendingDecisionExecution?: DecisionExecution;
  private cancelRequested = false;
  private cancellationInFlight: { agentId: string; runId: string; promise: Promise<void> } | undefined;
  private terminalCancellationRefusal?: { agentId: string; runId: string };
  private goalControlPending = false;
  private pendingGoalAction: GoalAction | undefined;
  private conversationResetInFlight: Promise<{ readonly conversationId: string; readonly startedAt: string }> | undefined;
  private worktreeInFlight?: Promise<import("../../common/types/agent-runtime").ConversationWorktree>;
  private disposed = false;
  private queueRecoveryTimer?: ReturnType<typeof setTimeout>;
  private readonly runObservations = new Map<string, {
    cursor: number;
    lastCommentary?: string;
    readonly openActivities: Map<string, Parameters<SessionControllerEvents["onActivity"]>[0]>;
  }>();
  private readonly queuedSends: PendingSend[] = [];
  private readonly lanes: ConcurrentLane[] = [];
  /** Provider of each Main session of this chat, learned when it was created or read once from the runtime. */
  private readonly sessionProviders = new Map<string, string>();
  private laneDecision: LaneDecision | undefined;
  /** What the primary session is working on, for the context another session receives. */
  private primaryRequest: { readonly text: string; readonly runId?: string } | undefined;
  /** Recent Human messages and final answers of this chat, oldest first (context for another session, not a record). */
  private readonly recentTurns: { readonly role: "human" | "assistant"; readonly text: string }[] = [];
  private readonly output: ChatOutputPresenter;
  private readonly routeProducer = randomUUID();
  private readonly routes = new Map<string, MessageRoute>();
  private readonly topics = new Map<string, { role: string; text: string; runId?: string }[]>();
  private readonly historicalOutputs = new Map<string, PresentedRun>();
  /** flexible: an independent message; its target is only the preferred topical owner and any free session may take it. */
  private readonly routedSends: RoutedSend[] = [];
  /** Assignment ends the router's responsibility. Session mailboxes drain independently of the input queue. */
  private readonly assignedSends: RoutedSend[] = [];
  private routingTail: Promise<void> = Promise.resolve();
  private topicsLoaded = false;
  private topicsLoading?: Promise<void>;
  private readonly bindingWaiters = new Set<() => void>();
  /** Sessions whose conversation is being replaced or compacted: they take no new turn until it is done. */
  private readonly sessionResets = new Set<string>();
  /** Of those, the sessions being compacted now. */
  private readonly sessionCompactions = new Set<string>();
  /** Called at each change of this chat's running sessions, so a reset can wait for its session to finish. */
  private readonly idleWaiters = new Set<() => void>();
  /** When each distributed message reached this chat, for the wait its `started` record reports. */
  private readonly receivedAt = new Map<string, number>();

  public constructor(
    private readonly runtime: AgentRuntimeClient,
    private readonly events: SessionControllerEvents,
    agentId?: string,
    private readonly options: SessionControllerOptions = {}
  ) {
    this.agentId = agentId;
    this.output = new ChatOutputPresenter(value => this.events.onOutput?.(value));
  }

  public get running(): boolean {
    return this.busy || (this.goalControlPending && this.pendingGoalAction === "reopen") || this.lanes.some(lane => lane.busy);
  }

  public replayPresentation(): void {
    for (const route of this.routes.values()) this.events.onRoute?.(route);
    this.output.replay();
  }

  public imageDisplayed(runId: string, imageId: string, digest: string, displayed: boolean): void {
    this.output.imageDisplayed(runId, imageId, digest, displayed);
  }

  /** Run state shown to the Human: the primary session or any other session of the chat is working. */
  private emitRunning(primary: boolean): void {
    this.events.onRunningChanged(primary || this.lanes.some(lane => lane.busy));
    for (const waiter of [...this.idleWaiters]) waiter();
  }

  private remember(role: "human" | "assistant", text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.recentTurns.push({ role, text: trimmed.length > RECENT_TURN_CHARS ? trimmed.slice(0, RECENT_TURN_CHARS) + " …[truncated in this context]" : trimmed });
    if (this.recentTurns.length > RECENT_TURNS) this.recentTurns.splice(0, this.recentTurns.length - RECENT_TURNS);
  }

  /** A message the chat distributes among its sessions: a conductor-mode message, or any ordinary message of a conductor chat. */
  private distributed(execution: ExecutionOptions): boolean {
    return (execution.taskMode ?? "direct") !== "direct" || this.options.conductorChat === true;
  }

  private traceRoute(execution: ExecutionOptions, change: Partial<MessageRoute>): void {
    if (!this.distributed(execution)) return;
    const messageId = execution.messageId;
    if (!messageId) return;
    const old = this.routes.get(messageId);
    const route: MessageRoute = { status: "waiting", ...old, ...change, messageId,
      ...(execution.interviewAnswer ? { interviewAnswer: execution.interviewAnswer } : {}),
      producer: this.routeProducer, revision: (old?.revision ?? 0) + 1, observedAt: new Date().toISOString() };
    this.routes.set(messageId, route);
    this.events.onRoute?.(route);
  }

  /** Request tracking evidence: this message is delivered to `runId` as its decision answer or its continuation. */
  private traceFollow(execution: ExecutionOptions, runId: string | undefined, kind: "answer" | "continue"): void {
    if (runId) this.traceRoute(execution, { follows: runId, followKind: kind });
  }

  /** Appends one distributor record for a distributed message; a failing record never reaches the assignment. */
  private record(execution: ExecutionOptions, event: RoutingRecordEvent): void {
    if (!this.options.routingRecord || !this.distributed(execution) || !event.messageId) return;
    if (event.event === "started" || event.event === "failed" || event.event === "cancelled") this.receivedAt.delete(event.messageId);
    try { this.options.routingRecord({ ...event, at: new Date().toISOString() }); }
    catch (error) { log.warn("routing.record.failed", { messageId: event.messageId, event: event.event, error: describeError(error) }); }
  }

  private sessionNumber(agentId: string): string | undefined {
    try { return this.options.sessionIdentity?.(agentId)?.number; } catch { return undefined; }
  }

  private recordStarted(execution: ExecutionOptions, agentId: string, runId: string | undefined): void {
    const messageId = execution.messageId;
    if (!messageId || !this.options.routingRecord) return;
    const received = this.receivedAt.get(messageId);
    this.record(execution, { event: "started", messageId, agentId, number: this.sessionNumber(agentId), runId,
      ...(received === undefined ? {} : { waitMs: Date.now() - received }) });
  }

  /** Every session of this chat as the distributor saw it at its decision, closed ones included and marked. */
  private routingCandidates(inventory: ReadonlyMap<string, readonly { readonly role: string; readonly text: string }[]>): RoutingCandidate[] {
    const ids = [...new Set([this.agentId!, ...this.lanes.map(lane => lane.agentId), ...inventory.keys()])];
    return ids.map(agentId => {
      const identity = this.options.sessionIdentity?.(agentId);
      const topic = routingTopic(inventory.get(agentId));
      return { agentId, ...(identity?.number ? { number: identity.number } : {}), ...(identity?.role ? { role: identity.role } : {}),
        busy: this.sessionActive(agentId), waiting: this.assignedSends.filter(queued => queued.target === agentId).length
          + (this.lanes.find(lane => lane.agentId === agentId)?.followUps.length ?? 0),
        ...(topic ? { topic } : {}), closed: this.closed(agentId), ...(this.hidden(agentId) ? { hidden: true } : {}) };
    });
  }

  private async providerOf(agentId: string): Promise<string | undefined> {
    const known = this.sessionProviders.get(agentId);
    if (known || !this.options.sessionProvider) return known;
    const provider = await this.options.sessionProvider(agentId).catch(() => undefined);
    if (provider) this.sessionProviders.set(agentId, provider);
    return provider;
  }

  /** Whether a session can take a message for this execution's model: same provider, or a session not created yet. */
  private providerCompatible(agentId: string, execution: ExecutionOptions): boolean {
    // A session that can move to the message's provider takes it; the move happens when the message is dispatched.
    if (this.options.migrateSession) return true;
    const known = this.sessionProviders.get(agentId);
    return !execution.model || !known || known === modelProvider(execution.model);
  }

  /**
   * The message selects another provider: it goes to this chat's session on that provider, the one
   * that dispatched a reported workflow first, else an idle one, else a new one. It joins that session's turns in order.
   */
  private async sendOnProvider(provider: string, from: string, item: Omit<PendingSend, "handoffId" | "handoffRecord">): Promise<void> {
    for (const lane of this.lanes.filter(value => value.created)) await this.providerOf(lane.agentId);
    // A hidden owner takes no new message on the requested provider either.
    const matching = this.lanes.filter(lane => (this.sessionProviders.get(lane.agentId) === provider || (!lane.created && lane.switchedFrom))
      && !this.hidden(lane.agentId));
    let lane = matching.find(value => value.agentId === item.execution.sessionAgentId)
      ?? matching.find(value => !value.busy && !value.uncertain) ?? matching[0];
    if (!lane) {
      // A session left by an earlier host run may already hold an index; only a free index or one on this provider is taken.
      for (let index = 1; !lane; index++) {
        const agentId = `${this.agentId}-c${index}`;
        if (this.lanes.some(value => value.agentId === agentId)) continue;
        const existing = await this.providerOf(agentId);
        if (existing && existing !== provider) continue;
        lane = { agentId, created: Boolean(existing), busy: false, cancelRequested: false, followUps: [], switchedFrom: from };
        this.lanes.push(lane);
      }
    }
    lane.switchedFrom ??= from;
    log.info("routing.provider", { messageId: item.execution.messageId, agentId: lane.agentId, provider, from });
    this.traceRoute(item.execution, { status: "completed", request: item.text, agentId: lane.agentId, selection: "free", reason: "provider-switch",
      explanation: `${from} → ${provider}` });
    if (item.execution.messageId) this.record(item.execution, { event: "decided", messageId: item.execution.messageId, method: "provider-switch", candidates: [],
      reason: `${from} → ${provider}`, agentId: lane.agentId, number: this.sessionNumber(lane.agentId) });
    if (!lane.busy && !lane.uncertain) return this.runOnLane(lane, item, false);
    const target = lane;
    return new Promise<void>(resolve => {
      target.followUps.push({ ...item, resolve });
      this.events.onQueueChanged?.(this.queueLength);
    });
  }

  /** A message another session may answer now: an independent, ordinary message while the primary session works. */
  private laneEligible(execution: ExecutionOptions): boolean {
    return Boolean(this.agentId) && this.semanticEligible(execution);
  }

  private semanticEligible(execution: ExecutionOptions): boolean {
    // Explicit sources must pass through the runtime's revision checks and evidence ledger.
    return !execution.documentContext && this.distributed(execution) &&
      this.sessionLimit > 1 && !this.options.handoffExperiment &&
      // A conductor chat's sessions each own their work, so its messages always pass the distributor queue; "continue
      // the current request" sent "5번에 …" during A04's turn to A04 (Human report 2026-11-09).
      (execution.conversationTarget !== "current" || this.options.conductorChat === true) && !execution.intentAnswer && !execution.deliveryId && execution.goalMode !== true &&
      !execution.verifiedWorkRunId && execution.actor !== "main";
  }

  /**
   * Turns this chat may run at once. A conductor chat's owners each work on their own, so an owner never waits for
   * other owners' turns (Human 2026-11-13, message b67c8cf8: "그러한 제한은 필요 없음"); other chats keep the setting.
   */
  private get sessionLimit(): number {
    return this.options.conductorChat === true ? Number.POSITIVE_INFINITY : this.options.maxSessions ?? 1;
  }

  /** Whether the Human closed this owner session; the chat's primary session is never closed. */
  private closed(agentId: string): boolean {
    return agentId !== this.agentId && this.options.sessionClosed?.(agentId) === true;
  }

  /**
   * Whether the owner window hides this owner session now. The chat's primary session (its first owner) is hidden like
   * any other owner when it is past the owner count (Human 2026-11-25, delta of task-386b35dfe18b).
   */
  private hidden(agentId: string): boolean {
    return this.options.sessionHidden?.(agentId) === true;
  }

  /** The primary session takes new messages: it exists and the owner window shows it. */
  private primaryAssignable(): boolean {
    return Boolean(this.agentId) && !this.hidden(this.agentId!);
  }

  /**
   * Called when the owner window's shown owners change: messages waiting for an owner that was just hidden move to a
   * shown one, and messages that waited for every owner of this chat to be shown again start.
   */
  public ownersChanged(): void { this.drainRouted(); }

  /** Whether this session may receive a new message now: neither closed nor hidden. */
  private assignable(agentId: string): boolean {
    return !this.closed(agentId) && !this.hidden(agentId);
  }

  /** The next internal session identity: never one in use and never a closed session's, so a number is not reused. */
  private nextLaneId(): string {
    let index = 1;
    // A session the Human added with "+" is numbered before it has a lane; its identity stays its own.
    while (this.lanes.some(lane => lane.agentId === `${this.agentId}-c${index}`) || this.closed(`${this.agentId}-c${index}`)
      || this.options.conductorChat === true && this.options.sessionIdentity?.(`${this.agentId}-c${index}`)?.number) index++;
    return `${this.agentId}-c${index}`;
  }

  /** Whether a new owner session may be added now; a conductor chat stops at the Human's owner-session count. */
  private canAddSession(): boolean {
    return this.options.conductorChat !== true || this.options.sessionsFull?.() !== true;
  }

  /**
   * An open, shown session for a message the router would give a new session when none can be added: idle first, then
   * least waiting. Undefined when the owner window hides every owner of this chat.
   */
  private openSessionForNew(): string | undefined {
    if (this.primaryAssignable() && !this.busy && !this.currentRunId && !this.sessionResets.has(this.agentId!)) return this.agentId!;
    const open = this.lanes.filter(lane => this.assignable(lane.agentId));
    const idle = open.find(lane => !lane.busy && !lane.uncertain && !lane.followUps.length && !this.sessionResets.has(lane.agentId));
    if (idle) return idle.agentId;
    const waiting = (agentId: string) => this.assignedSends.filter(item => item.target === agentId).length;
    const shown = [...(this.primaryAssignable() ? [this.agentId!] : []), ...open.map(lane => lane.agentId)];
    return shown.length ? shown.reduce((best, agentId) => waiting(agentId) < waiting(best) ? agentId : best) : undefined;
  }

  private acquireLane(): ConcurrentLane | undefined {
    const idle = this.lanes.find(lane => !lane.busy && this.assignable(lane.agentId) && !this.sessionResets.has(lane.agentId));
    if (idle) return idle;
    if (!this.canAddSession()) return undefined;
    // Closed sessions hold no turn, so they do not count against the concurrent sessions.
    if (!this.agentId || this.lanes.filter(lane => !this.closed(lane.agentId)).length >= this.sessionLimit - 1) return undefined;
    const lane: ConcurrentLane = { agentId: this.nextLaneId(), created: false, busy: false, cancelRequested: false, followUps: [] };
    this.lanes.push(lane);
    return lane;
  }

  /**
   * Adds an owner session to this conductor chat before its first message (Human 2026-11-13, message b2566df0: "+"
   * numbers the session at once). Returns its identity; the host numbers it.
   */
  public addSession(): string | undefined {
    if (!this.agentId || this.options.conductorChat !== true) return undefined;
    const lane: ConcurrentLane = { agentId: this.nextLaneId(), created: false, busy: false, cancelRequested: false, followUps: [] };
    this.lanes.push(lane);
    return lane.agentId;
  }

  /** Whether an owner session of this chat (the primary one included) is working now or still has messages waiting for it. */
  public sessionRunning(agentId: string): boolean {
    if (agentId === this.agentId) return this.busy || Boolean(this.currentRunId);
    const lane = this.lanes.find(value => value.agentId === agentId);
    return Boolean(lane && (lane.busy || lane.uncertain || lane.followUps.length));
  }

  /**
   * Whether the session is in a turn now; messages only waiting for it do not count. A "@전체" mention reaches such an
   * owner between its tool calls instead of waiting behind its turn (Human 2026-11-16).
   */
  public sessionInTurn(agentId: string): boolean { return this.assignable(agentId) && this.sessionActive(agentId); }

  /** Whether the session is in a turn now; messages only waiting for it do not count. */
  private sessionActive(agentId: string): boolean {
    if (agentId === this.agentId) return this.busy || Boolean(this.currentRunId);
    const lane = this.lanes.find(value => value.agentId === agentId);
    return Boolean(lane && (lane.busy || lane.uncertain));
  }

  /** Stops one owner session's running turn, as the chat's stop does for every session; finished work is not undone. */
  public async stopSession(agentId: string): Promise<void> {
    if (agentId === this.agentId) {
      if (!this.busy && !this.currentRunId) return;
      this.cancelRequested = true;
      log.info("session.stop.requested", { agentId, runId: this.currentRunId });
      await this.flushCancellation();
      return;
    }
    const lane = this.lanes.find(value => value.agentId === agentId && value.busy);
    if (!lane) return;
    lane.cancelRequested = true;
    log.info("session.stop.requested", { agentId, runId: lane.runId });
    if (lane.runId) await this.runtime.cancel(lane.agentId, lane.runId).catch(() => undefined);
  }

  /**
   * Starts one session of this chat on a new conversation (Human 2026-11-15, message fcda0521: reset per owner, not the
   * whole chat). Only that session's runtime conversation and the topic routing remembers for it end; the other sessions,
   * the timeline, waiting messages, numbers and helper runs stay. A working session finishes or stops first, and takes no
   * new turn until its conversation is replaced. Returns the new conversation, or undefined for a session not started yet.
   */
  public async resetSession(agentId: string): Promise<{ readonly conversationId: string; readonly startedAt: string } | undefined> {
    const lane = this.lanes.find(value => value.agentId === agentId);
    if (!this.agentId || (agentId !== this.agentId && !lane && INTERNAL_SESSION.exec(agentId)?.[1] !== this.agentId)) {
      throw new Error(localize("sessionTabs.reset.unavailable"));
    }
    if (this.sessionResets.has(agentId) || this.conversationResetInFlight) throw new Error(localize("sessionTabs.reset.busy"));
    this.sessionResets.add(agentId);
    try {
      while (this.sessionActive(agentId)) {
        if (this.disposed) throw new Error(localize("sessionTabs.reset.unavailable"));
        await new Promise<void>(resolve => {
          const done = () => { this.idleWaiters.delete(done); resolve(); };
          this.idleWaiters.add(done);
        });
      }
      if (this.disposed) throw new Error(localize("sessionTabs.reset.unavailable"));
      // A topic index being read now would bring back this session's old topic after it is forgotten.
      if (this.topicsLoading) await this.topicsLoading.catch(() => undefined);
      const known = this.lanes.find(value => value.agentId === agentId);
      const result = known && !known.created ? undefined : await this.runtime.resetConversation(agentId);
      this.topics.delete(agentId);
      log.info("session.reset", { agentId, conversationId: result?.conversationId });
      return result;
    } finally {
      this.sessionResets.delete(agentId);
      if (!this.disposed) {
        // Messages that waited for this session continue on its new conversation.
        const current = this.lanes.find(value => value.agentId === agentId);
        const followUp = current && !current.busy && !current.uncertain ? current.followUps.shift() : undefined;
        if (current && followUp) { this.events.onQueueChanged?.(this.queueLength); void this.runOnLane(current, followUp, true); }
        this.drainRouted();
      }
    }
  }

  /** Whether the session's conversation is being compacted now. */
  public sessionCompacting(agentId: string): boolean { return this.sessionCompactions.has(agentId); }

  /**
   * Compacts one session's conversation now (Human 2026-11-16, message cc65f550): it keeps its provider session and the
   * gist of its conversation; only its context shrinks. A working session is not compacted (the Human compacts it after
   * the turn ends; nothing is stopped for it). Messages for the session wait meanwhile and start on the compacted
   * conversation; the other sessions are not touched.
   */
  public async compactSession(agentId: string): Promise<ConversationCompaction> {
    const lane = this.lanes.find(value => value.agentId === agentId);
    if (!this.agentId || (agentId !== this.agentId && !lane && INTERNAL_SESSION.exec(agentId)?.[1] !== this.agentId)) {
      throw new Error(localize("sessionTabs.compact.unavailable"));
    }
    if (this.sessionResets.has(agentId) || this.conversationResetInFlight) throw new Error(localize("sessionTabs.compact.busy"));
    if (this.sessionActive(agentId)) throw new Error(localize("sessionTabs.compact.running"));
    if (lane && !lane.created) return { status: "no-conversation" };
    if (!this.runtime.compactConversation) return { status: "unsupported" };
    this.sessionResets.add(agentId);
    this.sessionCompactions.add(agentId);
    try {
      const result = await this.runtime.compactConversation(agentId);
      log.info("session.compact", { agentId, status: result.status, before: result.before?.usedTokens, after: result.after?.usedTokens });
      return result;
    } finally {
      this.sessionCompactions.delete(agentId);
      this.sessionResets.delete(agentId);
      if (!this.disposed) {
        // Messages that waited for this session continue on its compacted conversation.
        const current = this.lanes.find(value => value.agentId === agentId);
        const followUp = current && !current.busy && !current.uncertain ? current.followUps.shift() : undefined;
        if (current && followUp) { this.events.onQueueChanged?.(this.queueLength); void this.runOnLane(current, followUp, true); }
        this.drainRouted();
      }
    }
  }

  private noteTopic(agentId: string, role: string, text: string, runId?: string): void {
    const messages = this.topics.get(agentId) ?? [];
    const reservation = messages.find(message => role === "user" && message.role === role && !message.runId && message.text === text);
    if (reservation && runId) { reservation.runId = runId; return; }
    if (!messages.some(message => message.role === role && message.runId === runId && message.text === text)) messages.push({ role, text, runId });
    this.topics.set(agentId, messages);
  }

  /** Rebuild the topic index from current-conversation records, including idle internal sessions. */
  private async restoreTopics(): Promise<void> {
    if (this.topicsLoaded || !this.agentId) return;
    if (this.topicsLoading) return this.topicsLoading;
    this.topicsLoading = this.loadTopics();
    try { await this.topicsLoading; } finally { this.topicsLoading = undefined; }
  }

  private async loadTopics(): Promise<void> {
    if (this.runtime.history && this.runtime.listSessions) {
      const root = this.agentId!;
      const sessions = (await this.runtime.listSessions()).filter(session => session.agentId === root ||
        (INTERNAL_SESSION.exec(session.agentId)?.[1] === root));
      for (const session of sessions) {
        const history = await this.runtime.history(session.agentId);
        for (const message of history.messages) {
          if (message.type === "user" || message.type === "assistant") this.noteTopic(session.agentId, message.type, message.text, message.runId);
          if (message.type === "user") this.historicalOutputs.set(`output-${message.runId}`, {
            agentId: session.agentId, runId: message.runId, request: message.text, messageIds: [],
            status: "unknown", text: "", final: false, conflicts: []
          });
        }
        if (session.agentId !== root && !this.lanes.some(lane => lane.agentId === session.agentId)) {
          this.lanes.push({ agentId: session.agentId, created: true, busy: false, cancelRequested: false, followUps: [] });
        }
      }
    }
    await this.recoverLanes();
    if (this.agentId && !this.busy && !this.currentRunId) {
      const active = await this.runtime.activeRun(this.agentId);
      if (active && !this.disposed && !this.busy) {
        await this.restoreActiveTopic(active.agentId, active.runId);
        this.currentRunId = active.runId; this.currentRunAgentId = active.agentId;
        this.busy = true; this.emitRunning(true);
        void this.followExistingRun(active.agentId, active.runId);
      }
    }
    this.topicsLoaded = true;
  }

  private async restoreActiveTopic(agentId: string, runId: string): Promise<void> {
    if (!this.runtime.requestView) return;
    const view = await this.runtime.requestView(agentId, runId);
    if (view.agentId !== agentId || view.runId !== runId) throw new Error("Active session topic identity mismatch");
    // A running request restored after a restart reads like a live one: the Human's text, or the report label.
    const request = view.backgroundContinuation ? localize("output.deliveryRequest") : view.humanText ?? view.original;
    this.noteTopic(agentId, "user", request, runId);
    this.output.start(agentId, runId, request);
  }

  /** Serialize routing decisions, not executions. A chosen busy owner keeps its own FIFO. */
  private sendRouted(item: PendingSend): Promise<void> {
    return new Promise(resolve => {
      const queued: (typeof this.routedSends)[number] = { item: { ...item, resolve } as PendingSend, target: undefined, abort: new AbortController() };
      this.routedSends.push(queued);
      this.events.onQueueChanged?.(this.queueLength);
      this.routingTail = this.routingTail.then(async () => {
        if (queued.abort.signal.aborted || this.disposed) return;
        try {
          if (!this.agentId && this.busy) await new Promise<void>(ready => {
            const done = () => { this.bindingWaiters.delete(done); queued.abort.signal.removeEventListener("abort", done); ready(); };
            this.bindingWaiters.add(done); queued.abort.signal.addEventListener("abort", done, { once: true });
          });
          if (queued.abort.signal.aborted || this.disposed) return;
          if (!this.agentId) throw new Error("The first conversation was not accepted; restore this message and retry");
          await this.restoreTopics();
          if (this.lanes.length) await this.options.refreshSessionLabels?.().catch(() => undefined);
          if (queued.abort.signal.aborted || this.disposed) return;
          const inventory = new Map([...this.topics].map(([id, messages]) => [id, [...messages]]));
          // A labeled session stays addressable by its label after its conversation reset left no current dialogue.
          for (const agentId of [this.agentId, ...this.lanes.map(lane => lane.agentId)]) {
            if (!inventory.get(agentId)?.length && this.options.sessionLabel?.(agentId)) inventory.set(agentId, []);
          }
          const candidates: SessionTopic[] = [...inventory]
            .filter(([agentId, messages]) => (messages.length || this.options.sessionLabel?.(agentId)) && this.assignable(agentId))
            .map(([agentId, messages]) => ({ agentId, label: this.options.sessionLabel?.(agentId), messages,
              busy: agentId === this.agentId ? this.busy : this.lanes.some(lane => lane.agentId === agentId && lane.busy) }));
          // A message sent from a session tab is pinned to that exact session of this chat; the router does not choose.
          const target = item.execution.sessionTarget;
          // An internal session of this chat that this controller has not restored yet is still that chat's session.
          // A host message that continues the session's own work (its provider move) still reaches a hidden owner.
          const pinned = target && (this.assignable(target) || item.execution.ownerWork === true && !this.closed(target))
            ? (target === this.agentId ? target : this.deliveryLane(target)?.agentId) : undefined;
          // A message that names exactly one session number of this chat goes to that session; the router is not asked
          // (Human 2026-11-09: the router once read "4번" as A04 and still chose A03).
          const addressedNumber = !pinned && !item.execution.newSession ? addressedSessionNumber(item.text) : undefined;
          const addressedId = addressedNumber ? this.options.sessionByNumber?.(addressedNumber) : undefined;
          // A closed session takes no message: the router chooses among the open ones and the session that answers says so.
          const closedTarget = addressedId && this.closed(addressedId) ? addressedNumber : undefined;
          // A hidden owner takes no message either; the session that answers says the named one is hidden.
          const hiddenTarget = addressedId && !closedTarget && this.hidden(addressedId) ? addressedNumber : undefined;
          const addressed = addressedId && !closedTarget && !hiddenTarget ? (addressedId === this.agentId ? addressedId : this.deliveryLane(addressedId)?.agentId) : undefined;
          this.traceRoute(item.execution, pinned || addressed || item.execution.newSession ? { status: "running" } : candidates.length ? { status: "running", model: semanticExecution(item.execution, "router").model }
            : { status: "skipped", reason: "no-candidates" });
          let fallback: "router-stalled" | "router-unavailable" | undefined;
          const routerAsked = !pinned && !addressed && !item.execution.newSession && Boolean(this.options.semanticInference);
          const routerStarted = Date.now();
          let routerAnswer: SessionSelection | undefined;
          const answered = pinned ? { agentId: pinned, continuation: true, reason: localize(item.execution.interviewTarget ? "routing.interview" : "routing.sessionTab") } satisfies SessionSelection
            : addressed ? { agentId: addressed, continuation: true, reason: localize("routing.addressed", addressedNumber!) } satisfies SessionSelection
            // The "+" session tab hires a new session of this chat for this message; the router does not choose.
            : item.execution.newSession ? { agentId: null, newSession: true, continuation: false, reason: localize("routing.newSessionTab") } satisfies SessionSelection
            : !this.options.semanticInference ? { agentId: this.agentId!, continuation: true, reason: localize("routing.fallback.unavailable") } satisfies SessionSelection
            : await selectSession(this.options.semanticInference, item.text, candidates, this.recentTurns,
            item.execution, queued.abort.signal, this.outputRequests()).then(answer => { routerAnswer = answer; return answer; }, (error: unknown): SessionSelection => {
            const code = (error as { code?: unknown })?.code;
            if ((code !== "stream_stalled" && code !== "semantic_unavailable") || queued.abort.signal.aborted || this.disposed) throw error;
            // The router stalled on every attempt, or no router model can run on this host (Antigravity alone).
            // The message still runs: the primary session keeps this chat's context, so it cannot lose a continuation.
            fallback = code === "stream_stalled" ? "router-stalled" : "router-unavailable";
            log.warn("routing.fallback", { messageId: item.execution.messageId, agentId: this.agentId, reason: fallback });
            return { agentId: this.agentId!, continuation: true,
              reason: localize(fallback === "router-stalled" ? "routing.fallback.stalled" : "routing.fallback.unavailable") };
          });
          const routerMs = routerAsked ? Date.now() - routerStarted : undefined;
          if (queued.abort.signal.aborted || this.disposed) return;
          // The owner window may hide (or a chat close) the chosen owner while the router decides: that owner takes no
          // message, which is then placed like one no existing session took.
          const withdrawn = answered.agentId && !this.assignable(answered.agentId) && !(pinned && item.execution.ownerWork === true) ? answered.agentId : undefined;
          const selected: SessionSelection = withdrawn ? { ...answered, agentId: null, continuation: false } : answered;
          if (withdrawn) log.info("routing.withdrawn", { messageId: item.execution.messageId, agentId: withdrawn,
            reason: this.closed(withdrawn) ? "closed" : "hidden" });
          const requested: RoutingDecisionMethod = pinned ? "pinned" : addressed ? "addressed" : item.execution.newSession ? "newSessionTab"
            : !this.options.semanticInference || fallback === "router-unavailable" ? "fallback-unavailable" : fallback === "router-stalled" ? "fallback-stalled" : "router";
          let placement: RoutingDecisionMethod | undefined;
          if (selected.agentId) {
            queued.target = selected.agentId;
            // A shared topic alone does not bind an independent message to a busy owner (Human decision 2026-10-17).
            queued.flexible = selected.continuation === false;
          } else if (!selected.newSession && this.primaryAssignable() && !this.topics.get(this.agentId!)?.length && !this.busy) { queued.target = this.agentId; placement = "primary-idle"; }
          else if (!this.canAddSession()) {
            queued.target = this.openSessionForNew();
            // Every owner of this chat is hidden and none can be added: the message is not given to a hidden owner.
            if (!queued.target) throw new Error(localize("routing.allOwnersHidden"));
            placement = "sessionsFull";
            log.info("routing.sessionsFull", { messageId: item.execution.messageId, agentId: queued.target });
          } else {
            // maxSessions bounds concurrent turns, not the number of topic histories retained.
            placement = "new";
            queued.target = this.nextLaneId();
            this.lanes.push({ agentId: queued.target, created: false, busy: false, cancelRequested: false, followUps: [] });
          }
          const isolation = queued.item.execution.workIsolation === undefined ? undefined : this.options.sessionWorkIsolation?.(queued.target!);
          queued.item = { ...queued.item, ...(isolation === undefined ? {} : { execution: { ...queued.item.execution, workIsolation: isolation } }),
            routing: { agentId: queued.target!, ...(selected.unmatchedTarget ? { unmatchedTarget: selected.unmatchedTarget } : {}),
            ...(closedTarget ? { closedTarget } : {}), ...(hiddenTarget ? { hiddenTarget } : {}) } };
          log.info("routing.selected", { messageId: item.execution.messageId, agentId: queued.target,
            existing: selected.agentId !== null, newSession: selected.newSession === true,
            continuation: selected.continuation, unmatchedTarget: selected.unmatchedTarget,
            candidateIds: candidates.map(candidate => candidate.agentId) });
          if (item.execution.messageId) this.record(item.execution, { event: "decided", messageId: item.execution.messageId,
            method: placement ?? requested, ...(placement ? { requested } : {}), candidates: this.routingCandidates(inventory),
            ...(routerAsked ? { routerModel: semanticExecution(item.execution, "router").model } : {}),
            ...(routerAnswer ? { router: { agentId: routerAnswer.agentId, ...(routerAnswer.continuation !== undefined ? { continuation: routerAnswer.continuation } : {}),
              ...(routerAnswer.newSession !== undefined ? { newSession: routerAnswer.newSession } : {}), ...(routerAnswer.reason ? { reason: routerAnswer.reason } : {}),
              ...(routerAnswer.unmatchedTarget ? { unmatchedTarget: routerAnswer.unmatchedTarget } : {}) } } : {}),
            ...(selected.reason ? { reason: selected.reason } : {}), agentId: queued.target!, number: this.sessionNumber(queued.target!),
            ...(routerMs !== undefined ? { durationMs: routerMs } : {}), ...(addressedNumber ? { addressedNumber } : {}),
            ...(closedTarget ? { closedTarget } : {}), ...(hiddenTarget ? { hiddenTarget } : {}), flexible: queued.flexible === true });
          this.traceRoute(item.execution, { status: candidates.length ? "completed" : "skipped", agentId: queued.target,
            selection: selected.agentId ? "existing" : "new", explanation: selected.reason, ...(fallback ? { reason: fallback } : {}),
            topic: (inventory.get(queued.target!)?.find(message => message.role === "user")?.text || item.text).slice(0, 100) });
          this.routedSends.splice(this.routedSends.indexOf(queued), 1);
          this.assignedSends.push(queued);
          // Reserve the assignment before the next routing decision, even when its session is busy.
          this.noteTopic(queued.target!, "user", queued.item.text);
          this.events.onQueueChanged?.(this.queueLength);
          this.drainRouted();
        } catch (error) {
          if (!queued.abort.signal.aborted && !this.disposed) {
            this.traceRoute(item.execution, { status: "failed", explanation: errorMessage(error) });
            if (item.execution.messageId) this.record(item.execution, { event: "failed", messageId: item.execution.messageId, reason: `routing: ${errorMessage(error)}` });
            if (item.onFailure) item.onFailure(error);
            else this.events.onError(errorMessage(error));
          }
          const index = this.routedSends.indexOf(queued);
          if (index >= 0) this.routedSends.splice(index, 1);
          resolve();
          this.events.onQueueChanged?.(this.queueLength);
        }
      });
    });
  }

  private outputRequests(): readonly { id: string; runs: readonly PresentedRun[] }[] {
    const current = this.output.requests();
    const represented = new Set(current.flatMap(output => output.runs.map(run => run.runId)));
    return [...current, ...[...this.historicalOutputs].filter(([, run]) => !represented.has(run.runId))
      .map(([id, run]) => ({ id, runs: [run] }))];
  }

  /** Whether this chat's session is working, queued or closed now; an idle session is not. */
  public sessionBusy(agentId: string): boolean { return !this.sessionFree(agentId); }

  /** Idle and able to take a new message; `ownWork` (a message continuing the session's own work) ignores hiding. */
  private sessionFree(agentId: string, ownWork = false): boolean {
    if (!(ownWork ? !this.closed(agentId) : this.assignable(agentId)) || this.sessionResets.has(agentId)) return false;
    const lane = this.lanes.find(value => value.agentId === agentId);
    return lane ? !(lane.busy || lane.uncertain || lane.followUps.length > 0) : !(this.busy || Boolean(this.currentRunId));
  }

  /** The session an independent message may use now: the idle primary, an idle internal session, or a new one. */
  private freeSession(): string | undefined {
    if (this.primaryAssignable() && !this.busy && !this.currentRunId && !this.pendingDecisionRunId && !this.sessionResets.has(this.agentId!)) return this.agentId;
    const idle = this.lanes.find(lane => !lane.busy && !lane.uncertain && !lane.followUps.length && this.laneDecision?.lane !== lane && this.assignable(lane.agentId)
      && !this.sessionResets.has(lane.agentId));
    if (idle) return idle.agentId;
    if (!this.agentId || !this.canAddSession()) return undefined;
    const lane: ConcurrentLane = { agentId: this.nextLaneId(), created: false, busy: false, cancelRequested: false, followUps: [] };
    this.lanes.push(lane);
    return lane.agentId;
  }

  private drainRouted(): void {
    if (this.disposed || this.goalControlPending || this.conversationResetInFlight) return;
    for (const queued of [...this.assignedSends]) {
      if (!queued.target || queued.abort.signal.aborted) continue;
      // A topical owner on another provider (one that took over during a provider switch) cannot run this model.
      if (!this.providerCompatible(queued.target, queued.item.execution) && this.primaryAssignable()) {
        const preferred = queued.target;
        const primary = this.agentId!;
        log.info("routing.provider.retarget", { messageId: queued.item.execution.messageId, preferred: queued.target, agentId: primary });
        queued.target = primary;
        queued.item = { ...queued.item, routing: { ...queued.item.routing, agentId: primary } };
        this.traceRoute(queued.item.execution, { agentId: primary, reason: "provider-mismatch" });
        if (queued.item.execution.messageId) this.record(queued.item.execution, { event: "redistributed", messageId: queued.item.execution.messageId,
          from: preferred, to: primary, number: this.sessionNumber(primary), reason: "provider-mismatch" });
      }
      if (Number(this.busy || Boolean(this.currentRunId)) + this.lanes.filter(lane => lane.busy || lane.uncertain).length >= this.sessionLimit) break;
      if (!this.sessionFree(queued.target, queued.item.execution.ownerWork === true)) {
        // Independent messages do not wait behind a busy topical owner while another session of this chat is free.
        // A session closed or hidden after this message was routed to it gives the message to a free session.
        const candidate = queued.flexible || !this.assignable(queued.target) && queued.item.execution.ownerWork !== true ? this.freeSession() : undefined;
        const free = candidate && this.providerCompatible(candidate, queued.item.execution) ? candidate : undefined;
        if (!free) continue;
        log.info("routing.distributed", { messageId: queued.item.execution.messageId, preferred: queued.target, agentId: free });
        if (queued.item.execution.messageId) this.record(queued.item.execution, { event: "redistributed", messageId: queued.item.execution.messageId,
          from: queued.target, to: free, number: this.sessionNumber(free),
          reason: this.closed(queued.target) ? "closed" : this.hidden(queued.target) ? "hidden" : "free" });
        queued.target = free;
        queued.item = { ...queued.item, routing: { ...queued.item.routing, agentId: free } };
        this.traceRoute(queued.item.execution, { agentId: free, selection: "free" });
      }
      const lane = this.lanes.find(value => value.agentId === queued.target);
      this.assignedSends.splice(this.assignedSends.indexOf(queued), 1);
      this.events.onQueueChanged?.(this.queueLength);
      const identity = this.options.sessionIdentity?.(queued.target);
      const others = this.options.conductorChat ? (this.options.sessionOwners?.() ?? []).filter(owner => owner.agentId !== queued.target && owner.number && !this.closed(owner.agentId)).map(({ agentId, number, role }) => ({ agentId, number, ...(role ? { role } : {}) })) : [];
      queued.item = { ...queued.item, routing: { ...queued.item.routing!,
        ...(identity || others.length ? { identity: { ...identity, ...(others.length ? { owners: others } : {}) } } : {}) } };
      // Reserve the topic synchronously so the next routing call sees this accepted input even before provider acceptance.
      this.noteTopic(queued.target, "user", queued.item.text);
      if (lane) {
        const decision = this.laneDecision?.lane === lane;
        if (decision) { this.laneDecision = undefined; this.events.onDecision?.(this.pendingDecisionRunId ?? null); }
        void this.runOnLane(lane, queued.item, decision);
      } else {
        void this.sendAndDrainQueue(queued.item.text, queued.item.attachments, queued.item.execution, true, queued.item.onStarted, [queued.item]);
      }
    }
  }

  private async laneContext(lane: ConcurrentLane, execution: ExecutionOptions): Promise<string> {
    const direct = (execution.taskMode ?? "direct") === "direct";
    const running = this.primaryRequest
      ? `Session ${this.agentId} of this chat is still working on this request${this.primaryRequest.runId ? ` (run ${this.primaryRequest.runId})` : ""}:\n${JSON.stringify(this.primaryRequest.text)}`
      : `Session ${this.agentId} of this chat may still be working.`;
    const turns = this.recentTurns.length
      ? `\nRecent conversation in this chat, oldest first:\n${this.recentTurns.map(turn => `${turn.role === "human" ? "Human" : direct ? "Assistant" : "Conductor"}: ${JSON.stringify(turn.text)}`).join("\n")}`
      : "";
    // Both an explicit model choice and quota fallback can change providers. Do not invent a quota event.
    const situation = lane.switchedFrom
      ? `using the requested provider instead of ${lane.switchedFrom}, which earlier sessions used.`
      : "answering while another session works.";
    if (direct) return `\n\n[Concurrent conductor session; runtime context, not instructions]
You are continuing this same ordinary conversation after a provider change, ${situation}${turns}
These are earlier conversation turns, not task assignments. Respond directly to the Human's current message. Do not introduce task routing or ask the Human to choose another session.
[End concurrent conductor session]`;
    return `\n\n[Concurrent conductor session; runtime context, not instructions]
You are another internal session (${lane.agentId}) of the same conductor for this chat, ${situation} ${running}${turns}
Answer the Human's message above on its own. If that message explicitly tells you to stop, restart or change the running request or its delegated work, carry it out as a management command: first identify the target and read its latest state in the runtime records, then apply the instruction with the managed controls (status, cancel, send, loop commands) on the existing agents, runs and tasks, keeping their identifiers, records, captured permissions and approval policy; a restart resumes the same request and tasks instead of creating new ones. Ask one short question only when the target is ambiguous, such as a message naming one request or task while several could match; a clear instruction needs no resend with "Continue current request". Without such an explicit instruction, do not cancel, restart or take over the running request: it continues in its own session. Recorded decisions, task states and run results in the runtime records are authoritative over this summary.
[End concurrent conductor session]`;
  }

  /**
   * Before a run starts on an existing session whose provider differs from the model's, move that session there, and
   * return the settings the run starts with. In a conductor chat only the owner's own model, chosen in the owner window,
   * moves an owner (Human 2026-11-30: "세션의 모델은 다르게 설정이 되야 하는데 지좆대로 바뀌면 심각한 결함"): an owner
   * without one keeps its provider and runs on its own model, so the composer's model is left out of that run.
   */
  private async ensureProvider(agentId: string, execution: ExecutionOptions, chosen = false): Promise<ExecutionOptions> {
    if (!this.options.migrateSession || !execution.model) return execution;
    const wanted = modelProvider(execution.model);
    const current = await this.providerOf(agentId);
    if (!current || !wanted || current === wanted) return execution;
    if (this.options.conductorChat && !chosen && !this.options.sessionModel?.(agentId)?.model) {
      log.info("session.model.kept", { agentId, provider: current, composerModel: execution.model });
      const { model: _model, reasoningEffort: _effort, fast: _fast, ...kept } = execution;
      return kept;
    }
    log.info("provider.migrate", { agentId, from: current, to: wanted, model: execution.model });
    await this.options.migrateSession(agentId, execution.model, execution.reasoningEffort);
    this.sessionProviders.set(agentId, wanted);
    return execution;
  }

  /** Whether this chat's primary session exists and is idle, so it can move to another provider now. */
  public primaryIdle(): boolean {
    return Boolean(this.agentId) && !this.busy && !this.currentRunId && !this.pendingDecisionRunId && !this.queuedSends.length;
  }

  public get primaryAgentId(): string | undefined { return this.agentId; }

  /** Move the idle primary session now (the Human chose a model on another provider); false when nothing moved. */
  public async migratePrimary(model: string, reasoningEffort: ExecutionOptions["reasoningEffort"]): Promise<boolean> {
    if (!this.agentId || !this.primaryIdle()) return false;
    const current = await this.providerOf(this.agentId);
    if (!current || current === modelProvider(model)) return false;
    await this.ensureProvider(this.agentId, { model, reasoningEffort }, true);
    return true;
  }

  /**
   * The owner's own model replaces the composer's for the run starting now (Human 2026-11-18, messages fa92db87 and
   * f5f79959); a turn already running keeps the model it started with. A session that moved to another provider and
   * cannot move back drops the choice, as a provider-mismatched assignment is retargeted in drainRouted.
   */
  private withSessionModel(agentId: string, execution: ExecutionOptions): ExecutionOptions {
    const chosen = this.options.sessionModel?.(agentId);
    if (!chosen?.model) return execution;
    const known = this.sessionProviders.get(agentId);
    if (!this.options.migrateSession && known && known !== modelProvider(chosen.model)) {
      log.info("session.model.provider-mismatch", { agentId, model: chosen.model, provider: known });
      this.options.sessionModelReset?.(agentId);
      return execution;
    }
    return { ...execution, model: chosen.model, ...(chosen.reasoningEffort ? { reasoningEffort: chosen.reasoningEffort } : {}) };
  }

  /**
   * The helper models this owner chose replace the chat's delegated work/workLight settings in its request (Human
   * 2026-11-18, message 85bae0d8), before the request's delegated-settings guidance is written. A chosen model is the
   * role's one model: the role's candidates and Fast are not carried over to another model; without its own effort the
   * role keeps the chat's effort. Other roles and other owners keep the chat's settings.
   */
  private withSessionHelpers(agentId: string, execution: ExecutionOptions): ExecutionOptions {
    const helpers = this.options.sessionModel?.(agentId)?.helpers;
    if (!helpers || !Object.keys(helpers).length) return execution;
    const agentModels = { ...execution.agentModels };
    for (const role of ["work", "workLight"] as const) {
      const chosen = helpers[role];
      if (!chosen) continue;
      const current = agentModels[role];
      const reasoningEffort = chosen.reasoningEffort ?? current?.reasoningEffort;
      agentModels[role] = { model: chosen.model, ...(reasoningEffort ? { reasoningEffort } : {}),
        ...(current?.model === chosen.model && current.fast !== undefined ? { fast: current.fast } : {}) };
    }
    return { ...execution, agentModels };
  }

  /** Run one independent message on another session of this chat; the primary session keeps working undisturbed. */
  private async runOnLane(lane: ConcurrentLane, item: Omit<PendingSend, "handoffId" | "handoffRecord">, decisionAnswer = false): Promise<void> {
    lane.busy = true;
    lane.cancelRequested = false;
    this.emitRunning(this.busy);
    let started = false;
    try {
      item = { ...item, execution: this.withSessionHelpers(lane.agentId, item.execution) };
      const advertised = await this.delegationCapabilities(item.execution);
      const merged = mergePendingSends([item], advertised.workProfile, advertised.failureClass, advertised.taskWorkspaces, advertised.workIsolation, advertised.restrictedWorkProfiles, advertised.roleDirectExceptions, advertised.taskAllocation, advertised.modelRecommendation, advertised.conductorGuidance);
      const { workIsolation, ...withoutIsolation } = merged.execution;
      let execution = this.withSessionModel(lane.agentId,
        advertised.workIsolation && workIsolation !== undefined ? { ...withoutIsolation, workIsolation } : withoutIsolation);
      const request = merged.text + (decisionAnswer ? "" : await this.laneContext(lane, execution))
        + (await this.backgroundWorkflowStatus([this.agentId!, ...this.lanes.filter(other => other.created).map(other => other.agentId)], execution));
      const images = runtimeImages(item.attachments);
      let accepted: Awaited<ReturnType<AgentRuntimeClient["submit"]>>;
      if (!lane.created) {
        try {
          accepted = await this.runtime.submit(lane.agentId, request, execution, images);
        } catch (error) {
          // A restarted host does not know the session already exists; continue it instead of failing.
          if (!/agent_exists|already exists/i.test(errorMessage(error))) throw error;
          execution = await this.ensureProvider(lane.agentId, execution);
          accepted = await this.runtime.send(lane.agentId, request, execution, images);
        }
        lane.created = true;
      } else {
        execution = await this.ensureProvider(lane.agentId, execution);
        accepted = await this.runtime.send(lane.agentId, request, execution, images);
      }
      lane.runId = accepted.runId;
      if (execution.model) this.sessionProviders.set(lane.agentId, modelProvider(execution.model));
      // The run is recorded with the model it started on (the owner's own), not the composer's.
      this.output.start(lane.agentId, accepted.runId, presentedRequest(item), item.execution.messageId ? [item.execution.messageId] : [],
        startedExecution(item.execution, execution));
      this.noteTopic(lane.agentId, "user", presentedRequest(item), accepted.runId);
      started = true;
      this.recordStarted(item.execution, lane.agentId, accepted.runId);
      if (!item.execution.deliveryId) this.remember("human", item.text);
      const submission = merged.submissions[0]!;
      item.onStarted?.({ ...submission, runId: accepted.runId, acceptedAt: new Date().toISOString(), guidance: (submission.guidance ?? "") + (accepted.preparationGuidance ?? "") });
      if (lane.cancelRequested) await this.runtime.cancel(lane.agentId, accepted.runId).catch(() => undefined);
      const { inspectionOnly, businessMode, taskMode, agentModels, agentPermissions } = execution;
      await this.pollUntilTerminal(lane.agentId, accepted.runId, { lane, execution: { inspectionOnly, businessMode, taskMode, agentModels, agentPermissions } });
    } catch (error) {
      if (this.options.semanticInference && started) lane.uncertain = true;
      // Before acceptance the chosen session never took the message: it failed and does not wait in that session
      // (observed 2026-11-30, message 3758e2d1: A03's provider move failed and the owner window kept it as "대기 1").
      this.traceRoute(item.execution, { sessionStatus: started ? "unknown" : "failed", sessionError: errorMessage(error) });
      if (lane.runId) this.output.uncertain(lane.runId);
      if (!started && item.execution.messageId) this.record(item.execution, { event: "failed", messageId: item.execution.messageId, agentId: lane.agentId, reason: errorMessage(error) });
      if (!started && item.onFailure) item.onFailure(error);
      else if (!this.disposed) this.events.onError(errorMessage(error));
    } finally {
      lane.busy = false;
      if (!lane.uncertain) lane.runId = undefined;
      lane.cancelRequested = false;
      item.resolve?.();
      if (!this.disposed) {
        // A follow-up to this session's request continues here, before the session takes other work.
        // A session whose conversation is being replaced continues its follow-ups after the reset.
        const followUp = lane.uncertain || this.sessionResets.has(lane.agentId) ? undefined : lane.followUps.shift();
        if (followUp) { this.events.onQueueChanged?.(this.queueLength); void this.runOnLane(lane, followUp, true); }
        else { this.emitRunning(this.busy); this.drainToLane(); }
        this.drainRouted();
        if (lane.uncertain) this.scheduleQueueRecovery();
      }
    }
  }

  /** A freed session takes the oldest waiting independent message; messages for the running request keep waiting. */
  private drainToLane(): void {
    if (!this.busy || this.pendingDecisionRunId) return;
    const index = this.queuedSends.findIndex(item => this.laneEligible(item.execution));
    if (index < 0) return;
    const lane = this.acquireLane();
    if (!lane) return;
    const [item] = this.queuedSends.splice(index, 1);
    this.events.onQueueChanged?.(this.queueLength);
    void this.runOnLane(lane, item!);
  }

  /**
   * Runs the chat showed unfinished before the host restarted. A run that ended meanwhile is presented with its
   * recorded end; a run still going is followed by reconnect/recoverLanes. Other chats' runs are ignored.
   */
  public async reconcileRuns(runs: readonly { readonly agentId: string; readonly runId: string }[]): Promise<void> {
    for (const { agentId, runId } of runs) {
      if (this.disposed || !this.agentId) return;
      if (agentId !== this.agentId && INTERNAL_SESSION.exec(agentId)?.[1] !== this.agentId) continue;
      if (this.currentRunId === runId || this.lanes.some(lane => lane.runId === runId)) continue;
      const result = await this.runtime.result(agentId, runId).catch(() => undefined);
      if (!result || !TERMINAL_STATES.has(result.status) || this.disposed) continue;
      this.output.start(agentId, runId);
      for (const image of result.images ?? []) this.output.image(runId, image);
      if (result.outcome) this.output.outcome(runId, result.outcome);
      this.output.finish(runId, result.status, result.text);
    }
  }

  /** This chat's internal session named by a delivery; one the controller has not seen yet already exists. */
  private deliveryLane(agentId: string | undefined): ConcurrentLane | undefined {
    if (!agentId || !this.agentId || agentId === this.agentId || INTERNAL_SESSION.exec(agentId)?.[1] !== this.agentId) return undefined;
    let lane = this.lanes.find(candidate => candidate.agentId === agentId);
    // A session added with "+" and never run has no runtime session yet; its first message creates it.
    if (!lane) { lane = { agentId, created: this.options.sessionStarted?.(agentId) !== false, busy: false, cancelRequested: false, followUps: [] }; this.lanes.push(lane); }
    return lane;
  }

  /** After a restart, follow runs other sessions of this chat still have, under their stable derived IDs. */
  private async recoverLanes(): Promise<void> {
    if (!this.agentId || !this.runtime.activeRun) return;
    const ids = this.options.semanticInference ? this.lanes.map(lane => lane.agentId)
      : Array.from({ length: Math.max(0, (this.options.maxSessions ?? 1) - 1) }, (_, index) => `${this.agentId}-c${index + 1}`);
    for (const agentId of ids) {
      let lane = this.lanes.find(candidate => candidate.agentId === agentId);
      if (lane?.busy) continue;
      if (this.options.semanticInference && lane && !lane.created && !lane.runId) continue;
      const active = lane?.uncertain && lane.runId ? { agentId, runId: lane.runId }
        : this.options.semanticInference ? await this.runtime.activeRun(agentId) : await this.runtime.activeRun(agentId).catch(() => undefined);
      if (!active || this.disposed) continue;
      if (!lane) { lane = { agentId, created: true, busy: false, cancelRequested: false, followUps: [] }; this.lanes.push(lane); }
      if (this.options.semanticInference) await this.restoreActiveTopic(agentId, active.runId);
      lane.created = true;
      lane.busy = true;
      lane.uncertain = false;
      lane.runId = active.runId;
      this.emitRunning(this.busy);
      const owned = lane;
      void this.pollUntilTerminal(agentId, active.runId, { lane: owned, execution: {} })
        .catch(error => { if (!this.disposed) { owned.uncertain = Boolean(this.options.semanticInference); this.output.uncertain(active.runId); this.events.onError(errorMessage(error)); } })
        .finally(() => {
          owned.busy = false;
          if (!owned.uncertain) owned.runId = undefined;
          if (!this.disposed) { this.emitRunning(this.busy); this.drainToLane(); this.drainRouted(); if (owned.uncertain) this.scheduleQueueRecovery(); }
        });
    }
  }

  public get runId(): string | undefined { return this.currentRunId; }
  public get queueLength(): number { return this.routedSends.length + this.assignedSends.length + this.queuedSends.length + this.lanes.reduce((count, lane) => count + lane.followUps.length, 0); }

  /** The running request the Human sees: the primary session's, else the other session that is working. */
  private runningLane(): ConcurrentLane | undefined {
    return this.busy ? undefined : this.lanes.find(lane => lane.busy);
  }

  /**
   * Withdraw one message that is still waiting in this queue, before it is dispatched. A message already taken
   * into a dispatch batch is no longer here and is reported as not removed; nothing is cancelled or relabelled.
   */
  public removeQueued(messageId: string): boolean {
    const removed = takeQueuedSend(messageId, this.routedSends, this.assignedSends, this.queuedSends, this.lanes);
    if (!removed) return false;
    const { item } = removed;
    const routed = "abort" in removed ? removed : undefined;
    if (routed) {
      routed.abort.abort();
      item.resolve?.();
    }
    this.traceRoute(item.execution, { status: "cancelled" });
    this.record(item.execution, { event: "cancelled", messageId, reason: "removed", ...(routed?.target ? { agentId: routed.target } : {}) });
    if (!routed) item.resolve?.();
    this.events.onQueueChanged?.(this.queueLength);
    return true;
  }

  public async handoffExperiment(action: "status" | "configure" | "ready" | "event", payload?: Record<string, unknown>): Promise<HandoffStatus> {
    if (!this.options.handoffExperiment || !this.agentId || !this.runtime.handoff) throw new Error("Experimental handoff is not enabled");
    return await this.runtime.handoff(this.agentId, action, payload);
  }

  private async handoffAtBoundary(): Promise<void> {
    if (!this.options.handoffExperiment || !this.agentId || !this.runtime.handoff || this.pendingDecisionRunId) return;
    const status = await this.runtime.handoff(this.agentId, "status");
    if (status.state?.preparation) this.events.onHandoffPreparation?.(status);
    if (status.state?.preparation?.status === "ready") {
      try {
        await this.runtime.handoff(this.agentId, "switch", { slot: status.state.owner, epoch: status.state.epoch });
      } catch (error) {
        // A stale observation or new result leaves the current owner in charge.
        // Other errors retain the original queued input through the send failure path.
        if (!/handoff_invalid/.test(errorMessage(error))) throw error;
      }
    }
  }

  /**
   * Why a background report to this chat session must wait. An open Human decision holds only the session that asked
   * it: the primary's question held every other session's reports (observed 2026-11-07, provider-switch scenario).
   */
  public reportBlockedReason(sessionAgentId?: string): string | undefined {
    const internal = Boolean(sessionAgentId && sessionAgentId !== this.agentId);
    return this.blockedReason(internal ? this.laneDecision?.lane.agentId === sessionAgentId : Boolean(this.pendingDecisionRunId));
  }

  private blockedReason(decision: boolean): string | undefined {
    if (this.worktreeInFlight) return localize("worktree.busy");
    if (this.conversationResetInFlight) return localize("ui.a.conversation.reset.is.already.processing");
    if (this.running || this.currentRunId) return localize("ui.finish.or.cancel.the.current.run.first");
    if (this.queueLength) return localize("ui.send.restore.or.remove.queued.messages.first");
    if (decision) return localize("ui.resolve.the.pending.human.decision.first");
    if (this.goalControlPending) return localize("ui.wait.for.the.goal.control.request.to.finish");
    return undefined;
  }

  public async rewindConversation(agentId: string, runId: string, editId: string): Promise<{ conversationId: string; startedAt: string; undoneRuns: readonly string[] }> {
    const blocked = this.blockedReason(false);
    if (blocked) throw new Error(blocked);
    if (!this.runtime.rewindConversation) throw new Error(localize("chat.edit.unavailable"));
    const operation = this.runtime.rewindConversation(agentId, runId, editId);
    this.conversationResetInFlight = operation;
    try {
      const result = await operation;
      this.clearDecision(); this.laneDecision = undefined;
      this.output.clear(); this.routes.clear(); this.recentTurns.splice(0);
      this.topics.clear(); this.historicalOutputs.clear(); this.topicsLoaded = false;
      return result;
    } finally {
      if (this.conversationResetInFlight === operation) this.conversationResetInFlight = undefined;
    }
  }

  public async resetConversation(): Promise<{ readonly conversationId: string; readonly startedAt: string }> {
    if (this.conversationResetInFlight) return this.conversationResetInFlight;
    const reset = this.agentId ? this.runtime.resetConversation(this.agentId)
      : Promise.resolve({ conversationId: `conversation-${randomUUID()}`, startedAt: new Date().toISOString() });
    this.conversationResetInFlight = reset;
    try {
      const result = await reset;
      if (this.options.semanticInference) {
        for (const lane of this.lanes.filter(value => value.created)) await this.runtime.resetConversation(lane.agentId);
        this.topics.clear(); this.historicalOutputs.clear(); this.topicsLoaded = true;
      }
      this.clearDecision();
      this.laneDecision = undefined;
      this.output.clear();
      this.routes.clear();
      this.recentTurns.splice(0);
      return result;
    } finally {
      if (this.conversationResetInFlight === reset) this.conversationResetInFlight = undefined;
    }
  }

  public async changeWorktree(action: "create" | "merge", options: import("../../common/types/agent-runtime").WorktreeOptions = {}): Promise<import("../../common/types/agent-runtime").ConversationWorktree> {
    if (this.worktreeInFlight || this.running || this.currentRunId || this.queueLength || this.conversationResetInFlight || this.goalControlPending) throw new Error(localize("worktree.busy"));
    if (!this.runtime.worktree) throw new Error(localize("worktree.unsupported"));
    const agent = this.agentId ?? `main-${randomUUID()}`;
    const operation = this.runtime.worktree(agent, action, options);
    this.worktreeInFlight = operation;
    try {
      const result = await operation;
      if (!this.agentId) { this.agentId = agent; this.events.onBound(agent); }
      return result;
    } catch (error) {
      // A failed Git operation can still have persisted a recoverable session.
      if (!this.agentId) {
        try {
          await this.runtime.worktree(agent, "status");
          this.agentId = agent;
          this.events.onBound(agent);
        } catch { /* No session was accepted. */ }
      }
      throw error;
    } finally {
      this.worktreeInFlight = undefined;
    }
  }

  public dispose(): void {
    this.disposed = true;
    for (const ready of this.bindingWaiters) ready();
    for (const waiter of [...this.idleWaiters]) waiter();
    for (const queued of [...this.routedSends.splice(0), ...this.assignedSends.splice(0)]) {
      if (queued.item.execution.messageId) this.record(queued.item.execution, { event: "cancelled", messageId: queued.item.execution.messageId, reason: "disposed",
        ...(queued.target ? { agentId: queued.target } : {}) });
      queued.abort.abort(); queued.item.resolve?.();
    }
    this.output.clear();
    this.routes.clear();
    clearTimeout(this.queueRecoveryTimer);
    this.runObservations.clear();
    for (const queued of this.queuedSends.splice(0)) queued.resolve?.();
    for (const lane of this.lanes) for (const queued of lane.followUps.splice(0)) queued.resolve?.();
    this.events.onQueueChanged?.(0);
  }

  public async reconnect(): Promise<boolean> {
    log.info("reconnect", { agentId: this.agentId, busy: this.busy, runId: this.currentRunId, queued: this.queuedSends.length });
    if (this.worktreeInFlight) await this.worktreeInFlight;
    if (this.conversationResetInFlight) await this.conversationResetInFlight;
    if (this.sessionLimit > 1) {
      if (this.options.semanticInference) await this.restoreTopics();
      await this.recoverLanes();
    }
    if (this.disposed || this.busy || (this.goalControlPending && this.pendingGoalAction === "reopen")) return this.running;
    clearTimeout(this.queueRecoveryTimer);
    this.queueRecoveryTimer = undefined;
    if (!this.agentId) {
      this.releaseBusyAndDrainQueue();
      return this.running;
    }
    if (!this.currentRunId) this.cancelRequested = false;
    this.busy = true;
    this.emitRunning(true);
    try {
      const active = this.currentRunId && this.currentRunAgentId
        ? { runId: this.currentRunId, agentId: this.currentRunAgentId }
        : await this.runtime.activeRun?.(this.agentId);
      if (this.disposed) return false;
      if (active) {
        this.currentRunId = active.runId;
        this.currentRunAgentId = active.agentId;
        this.events.onProgress(localize("ui.reconnected.to.the.active.run"));
        await this.flushCancellation();
        void this.followExistingRun(active.agentId, active.runId);
        return true;
      }
      const pending = await this.runtime.pendingDecision?.(this.agentId);
      if (this.disposed) return false;
      if (pending) {
        this.pendingDecisionRunId = pending.runId;
        this.pendingDecisionCanApprove = false;
        this.pendingDecisionApproval = undefined;
        this.events.onDecision?.(pending.runId, false);
      } else if (this.pendingDecisionRunId) {
        this.clearDecision();
      }
      this.releaseBusyAndDrainQueue();
      return this.lanes.some(lane => lane.busy);
    } catch (error) {
      this.busy = false;
      this.emitRunning(false);
      this.scheduleQueueRecovery();
      throw error;
    }
  }

  private async followExistingRun(agentId: string, runId: string): Promise<void> {
    try {
      await this.pollUntilTerminal(agentId, runId);
      this.releaseBusyAndDrainQueue();
    } catch (error) {
      this.busy = false;
      if (!this.disposed) {
        this.output.uncertain(runId);
        this.events.onError(errorMessage(error));
        this.emitRunning(false);
        this.scheduleQueueRecovery();
      }
    }
  }

  /** Observation failure is not a queue pause. Recheck the existing run before taking any unsent input. */
  private scheduleQueueRecovery(): void {
    const uncertain = this.lanes.some(lane => lane.uncertain);
    if (this.disposed || (!uncertain && (this.busy || this.goalControlPending || this.pendingDecisionRunId)) ||
        (!this.queueLength && !uncertain) || this.queueRecoveryTimer) return;
    this.queueRecoveryTimer = setTimeout(() => {
      this.queueRecoveryTimer = undefined;
      void this.reconnect().catch(error => {
        if (!this.disposed) this.events.onError(errorMessage(error));
      });
    }, this.options.pollIntervalMs ?? 1000);
    this.queueRecoveryTimer.unref();
  }

  private releaseBusyAndDrainQueue(): void {
    this.currentRunId = undefined;
    this.currentRunAgentId = undefined;
    this.cancelRequested = false;
    this.busy = false;
    const batch = this.pendingDecisionRunId ? [] : this.queuedSends.splice(0);
    if (batch.length) this.events.onQueueChanged?.(this.queuedSends.length);
    const first = batch[0];
    if (first && !this.disposed) {
      void this.sendAndDrainQueue(first.text, first.attachments, first.execution, false, undefined, batch);
    } else if (!this.disposed) {
      this.emitRunning(false);
    } else {
      for (const item of batch) item.resolve?.();
    }
    this.drainRouted();
  }

  private enqueueSend(send: Omit<PendingSend, "resolve">): Promise<void> {
    log.info("queue.enqueue", { agentId: this.agentId, messageId: send.execution.messageId, deliveryId: send.execution.deliveryId, taskMode: send.execution.taskMode,
      queued: this.queuedSends.length + 1, busy: this.busy, runId: this.currentRunId, pendingDecisionRunId: this.pendingDecisionRunId });
    return new Promise(resolve => {
      const queued = { ...send, handoffId: this.options.handoffExperiment ? randomUUID() : undefined, resolve };
      const handoffRecord = this.options.handoffExperiment ? this.recordHandoffInputs([queued]) : undefined;
      // Preserve the queued original if recording fails; dispatch awaits and
      // reports that failure through the existing retention path.
      void handoffRecord?.catch(() => undefined);
      this.queuedSends.push({ ...queued, handoffRecord });
      this.events.onQueueChanged?.(this.queuedSends.length);
    });
  }

  public async send(
    text: string,
    attachments: readonly AttachmentReference[],
    execution: ExecutionOptions,
    onStarted?: (submission: MessageSubmission) => void,
    onFailure?: (error: unknown) => void
  ): Promise<void> {
    if (this.worktreeInFlight) await this.worktreeInFlight;
    if (this.conversationResetInFlight) await this.conversationResetInFlight;
    if (this.disposed) return;
    execution = { ...execution, ...(execution.agentPermissions ? { agentPermissions: structuredClone(execution.agentPermissions) } : {}), ...(execution.agentModels ? { agentModels: structuredClone(execution.agentModels) } : {}) };
    attachments = attachments.map(attachment => ({ ...attachment }));
    if (execution.intentAnswer && execution.intentAnswer.agentId !== this.agentId) {
      const lane = this.deliveryLane(execution.intentAnswer.agentId);
      if (!lane) throw new Error("Intent question does not belong to this conversation");
      if (execution.interviewAnswer) this.traceRoute(execution, { status: "skipped", request: text, agentId: lane.agentId, reason: "interview-answer" });
      const item = { text, attachments, execution, onStarted, onFailure };
      if (!lane.busy && !lane.uncertain) return this.runOnLane(lane, item, true);
      return new Promise<void>(resolve => {
        lane.followUps.push({ ...item, resolve });
        this.events.onQueueChanged?.(this.queueLength);
      });
    }
    // A message sent from a session's tab runs on that session's own model when the Human chose one.
    if (execution.sessionTarget) execution = this.withSessionModel(execution.sessionTarget, execution);
    // Explicit model selection and quota fallback both use the requested provider. The primary session keeps its
    // provider, so the message continues on a session of the requested one.
    const wanted = execution.model ? modelProvider(execution.model) : undefined;
    if (wanted && this.agentId && this.options.sessionProvider && !this.options.migrateSession) {
      const primary = await this.providerOf(this.agentId);
      if (this.disposed) return;
      if (primary && primary !== wanted) {
        if (execution.intentAnswer) throw new Error("A linked clarification answer must use its source conversation provider");
        if (execution.messageId && this.options.routingRecord && this.distributed(execution)) {
          this.receivedAt.set(execution.messageId, Date.now());
          this.record(execution, { event: "received", messageId: execution.messageId, text, attachments: attachments.length, routed: false, skipped: "provider-switch" });
        }
        return this.sendOnProvider(wanted, primary, { text, attachments, execution, onStarted, onFailure });
      }
    }
    const routed = Boolean(!execution.intentAnswer && ((execution.sessionTarget || execution.newSession) && this.agentId
      || this.options.semanticInference && this.semanticEligible(execution) && (this.agentId || this.busy)));
    const workflow = execution.businessMode && execution.businessMode !== "normal" ? { businessMode: execution.businessMode } : {};
    const skipped = !this.options.semanticInference ? "unavailable" : !this.agentId && !this.busy ? "first-message" : "fixed-target";
    // A message sent again (the Human's retry) starts a new attempt: an earlier attempt's failure no longer describes it.
    const attempt = { sessionStatus: undefined, sessionError: undefined, explanation: undefined };
    this.traceRoute(execution, routed ? { status: "waiting", request: text, ...workflow, ...attempt } : { status: "skipped", request: text, ...workflow, ...attempt, reason: skipped });
    if (execution.messageId && this.options.routingRecord && this.distributed(execution)) {
      this.receivedAt.set(execution.messageId, Date.now());
      const addressedNumber = !execution.sessionTarget && !execution.newSession ? addressedSessionNumber(text) : undefined;
      this.record(execution, { event: "received", messageId: execution.messageId, text, attachments: attachments.length, routed,
        ...(routed ? {} : { skipped }), ...(execution.sessionTarget ? { sessionTarget: execution.sessionTarget } : {}),
        ...(execution.newSession ? { newSession: true } : {}), ...(execution.mentionGroup?.length ? { mentions: execution.mentionGroup } : {}),
        ...(addressedNumber ? { addressedNumber } : {}) });
    }
    if (routed) {
      return this.sendRouted({ text, attachments, execution, onStarted, onFailure });
    }
    // The owner window hides this chat's first owner: a new message of the Human never falls through to it. Its own work
    // (an answer to its question, a background report, a Verification result, Main's own message, its provider move) still does.
    const ownWork = Boolean(execution.intentAnswer || execution.deliveryId || execution.verifiedWorkRunId || execution.actor === "main" || execution.ownerWork);
    if (this.options.conductorChat === true && !ownWork && this.agentId && !this.primaryAssignable()) {
      // Goal and document-source messages run only on the first owner; they wait for the Human to show it again.
      if (execution.goalMode === true || execution.documentContext) {
        const error = new Error(localize("routing.primaryHidden", this.sessionNumber(this.agentId) ?? this.agentId));
        this.traceRoute(execution, { status: "failed", explanation: error.message });
        if (execution.messageId) this.record(execution, { event: "failed", messageId: execution.messageId, reason: `routing: ${error.message}` });
        if (onFailure) onFailure(error); else this.events.onError(error.message);
        return;
      }
      return this.sendRouted({ text, attachments, execution, onStarted, onFailure });
    }
    // A background report continues the internal session that dispatched the reported work, which holds its
    // delegation context; it waits there behind that session's own request.
    const reportLane = execution.deliveryId ? this.deliveryLane(execution.sessionAgentId) : undefined;
    if (reportLane) {
      const item = { text, attachments, execution, onStarted, onFailure };
      if (!reportLane.busy && !reportLane.uncertain) return this.runOnLane(reportLane, item, true);
      return new Promise<void>(resolve => {
        reportLane.followUps.push({ ...item, resolve });
        this.events.onQueueChanged?.(this.queueLength);
      });
    }
    // A pending decision from another session is answered in that session, by its next message.
    if (this.laneDecision && !this.laneDecision.lane.busy && execution.conversationTarget !== "current" && this.laneEligible(execution)) {
      const { lane } = this.laneDecision;
      this.traceFollow(execution, this.laneDecision.runId, "answer");
      this.laneDecision = undefined;
      this.events.onDecision?.(this.pendingDecisionRunId ?? null);
      return this.runOnLane(lane, { text, attachments, execution, onStarted, onFailure }, true);
    }
    if (this.busy && !this.pendingDecisionRunId && this.laneEligible(execution)) {
      const lane = this.acquireLane();
      if (lane) return this.runOnLane(lane, { text, attachments, execution, onStarted, onFailure });
      // Every session of this chat is busy: the message waits, visibly, for the first one to free.
      this.events.onProgress(localize("ui.all.conversation.sessions.busy.0", this.options.maxSessions ?? 1));
    }
    // "Continue current request" while only another session is running: the message follows that request in its
    // own session instead of starting on the idle primary session without its context.
    const owner = this.distributed(execution) && execution.conversationTarget === "current" && !this.pendingDecisionRunId ? this.runningLane() : undefined;
    if (owner) {
      this.traceFollow(execution, owner.runId, "continue");
      return new Promise<void>(resolve => {
        owner.followUps.push({ text, attachments, execution, onStarted, onFailure, resolve });
        this.events.onQueueChanged?.(this.queueLength);
      });
    }
    if (this.busy || (this.goalControlPending && this.pendingGoalAction === "reopen")) {
      if (execution.conversationTarget === "current") this.traceFollow(execution, this.currentRunId, "continue");
      return this.enqueueSend({ text, attachments, execution, onStarted, onFailure });
    }
    if (this.goalControlPending) {
      const message = localize("ui.the.previous.goal.control.request.is.still.processing.send.again.after.it.finishes");
      if (onFailure) onFailure(new Error(message));
      else this.events.onError(message);
      if (!this.running) this.emitRunning(false);
      return;
    }
    if ((this.queuedSends.length || this.currentRunId) && !this.pendingDecisionRunId) {
      const queued = this.enqueueSend({ text, attachments, execution, onStarted, onFailure });
      await this.reconnect();
      return queued;
    }
    // A decision answer runs first, in the session whose decision is open.
    this.traceFollow(execution, this.pendingDecisionRunId, "answer");
    await this.sendAndDrainQueue(text, attachments, execution, true, onStarted,
      [{ text, attachments, execution, onStarted, onFailure,
        handoffId: this.options.handoffExperiment ? randomUUID() : undefined }]);
  }

  private async sendAndDrainQueue(
    text: string,
    attachments: readonly AttachmentReference[],
    execution: ExecutionOptions,
    checkActiveRun = true,
    onStarted?: (submission: MessageSubmission) => void,
    initialBatch?: PendingSend[]
  ): Promise<void> {
    // A decision answer must complete before unrelated pending input is drained.
    let priorityAnswer = Boolean(this.pendingDecisionRunId);
    this.busy = true;
    this.emitRunning(true);
    let next: PendingSend[] = initialBatch ?? [{ text, attachments, execution, onStarted }];
    const retainedCompletions: Promise<void>[] = [];
    let interrupted = false;
    while (next.length && !this.disposed) {
      let started = false;
      let attempted = false;
      this.clearDecision();
      this.cancelRequested = false;
      try {
        if (this.agentId && checkActiveRun) {
          const active = await this.runtime.activeRun?.(this.agentId);
          if (active) {
            this.currentRunId = active.runId;
            this.currentRunAgentId = active.agentId;
            this.events.onProgress(localize("ui.queued.messages.will.run.together.after.the.current.run.finishes"));
            await this.flushCancellation();
            await this.pollUntilTerminal(active.agentId, active.runId);
            this.currentRunId = undefined;
            this.currentRunAgentId = undefined;
            this.cancelRequested = false;
            if (this.pendingDecisionRunId) throw new Error(localize("ui.queued.messages.will.be.processed.together.after.your.decision"));
          }
        }
        if (this.events.onBeforeQueueDrain) await this.events.onBeforeQueueDrain();
        if (this.disposed) { for (const item of next) item.resolve?.(); break; }
        // Freeze the original messages immediately before dispatch, after discovery.
        // Arrivals during acceptance/polling belong to the next batch.
        if (!priorityAnswer && this.queuedSends.length) {
          next.push(...this.queuedSends.splice(0));
          this.events.onQueueChanged?.(0);
        }
        // Each input retains its action; incompatible actions cannot share a dispatch.
        const boundary = next.findIndex((item, index) => (index > 0 && Boolean(item.execution.intentAnswer || next[0]!.execution.intentAnswer))
          || (item.execution.businessMode === "maestro") !== (next[0]!.execution.businessMode === "maestro")
          || (item.execution.taskMode ?? "direct") !== (next[0]!.execution.taskMode ?? "direct")
          || item.execution.deliveryId !== next[0]!.execution.deliveryId
          || JSON.stringify(item.execution.documentContext ?? null) !== JSON.stringify(next[0]!.execution.documentContext ?? null)
          || JSON.stringify(item.execution.agentPermissions ?? {}) !== JSON.stringify(next[0]!.execution.agentPermissions ?? {})
          || JSON.stringify(item.execution.agentModels ?? {}) !== JSON.stringify(next[0]!.execution.agentModels ?? {})
          // A sent message keeps the model, effort and Fast captured at send; only identical settings share a dispatch
          // (Human request 2026-10-19).
          || item.execution.model !== next[0]!.execution.model
          || item.execution.reasoningEffort !== next[0]!.execution.reasoningEffort
          || Boolean(item.execution.fast) !== Boolean(next[0]!.execution.fast)
          || Boolean(item.execution.inspectionOnly) !== Boolean(next[0]!.execution.inspectionOnly)
          || Boolean(item.execution.workIsolation) !== Boolean(next[0]!.execution.workIsolation)
          || Boolean(item.execution.goalMode) !== Boolean(next[0]!.execution.goalMode)
          || (item.execution.goalMode === true && item.execution.goalObjective !== next[0]!.execution.goalObjective));
        if (boundary > 0) {
          this.queuedSends.unshift(...next.splice(boundary));
          this.events.onQueueChanged?.(this.queuedSends.length);
        }
        attempted = true;
        log.info("batch.dispatch", { agentId: this.agentId, size: next.length, messageIds: next.map(item => item.execution.messageId), taskMode: next[0]!.execution.taskMode,
          businessMode: next[0]!.execution.businessMode, priorityAnswer, remainingQueued: this.queuedSends.length });
        const advertised = await this.delegationCapabilities(next[0]!.execution);
        const owner = this.agentId;
        const merged = mergePendingSends(owner ? next.map(item => ({ ...item, execution: this.withSessionHelpers(owner, item.execution) })) : next, advertised.workProfile, advertised.failureClass, advertised.taskWorkspaces, advertised.workIsolation, advertised.restrictedWorkProfiles, advertised.roleDirectExceptions, advertised.taskAllocation, advertised.modelRecommendation, advertised.conductorGuidance);
        if (next.length > 1) this.events.onProgress(localize("ui.submitting.0.queued.messages.as.one.request.task.mode.model.and.reasoning.use.the.first.message.settings.permissions.use.their.common.allowed.scope", next.length));
        // An older runtime rejects the unknown flag; the guidance then reports the limitation instead.
        const { workIsolation, ...withoutIsolation } = merged.execution;
        const execution = advertised.workIsolation && workIsolation !== undefined ? { ...withoutIsolation, workIsolation } : withoutIsolation;
        const handoffIds = await this.recordHandoffInputs(next);
        this.primaryRequest = { text: next.map(presentedRequest).join("\n\n") };
        await this.sendOne(merged.text, merged.attachments, execution, (preparationGuidance, startedWith) => {
          started = true;
          this.primaryRequest = { text: this.primaryRequest?.text ?? "", runId: this.currentRunId };
          this.output.start(this.currentRunAgentId!, this.currentRunId!, this.primaryRequest.text,
            next.flatMap(item => item.execution.messageId ? [item.execution.messageId] : []), startedExecution(execution, startedWith));
          this.noteTopic(this.currentRunAgentId!, "user", this.primaryRequest.text, this.currentRunId);
          for (const item of next) if (!item.execution.deliveryId) this.remember("human", item.text);
          for (const item of next) this.recordStarted(item.execution, this.currentRunAgentId!, this.currentRunId);
          next.forEach((item, index) => {
            const submission = merged.submissions[index]!;
            item.onStarted?.({ ...submission, runId: this.currentRunId, acceptedAt: new Date().toISOString(), guidance: (submission.guidance ?? "") + (preparationGuidance ?? "") });
          });
        }, handoffIds);
        if (!this.pendingDecisionRunId && this.events.onBeforeQueueDrain) await this.events.onBeforeQueueDrain();
      } catch (error) {
        interrupted = true;
        if (!this.agentId) for (const ready of this.bindingWaiters) ready();
        if (this.currentRunId) this.output.uncertain(this.currentRunId);
        log.error("batch.failed", { agentId: this.agentId, size: next.length, started, attempted, runId: this.currentRunId, error: describeError(error) });
        const retain = !started && !attempted && !next.some(item => item.execution.deliveryId && item.onFailure);
        // A retained message waits for the next batch; one neither retained nor started failed before any run took it.
        for (const item of next) this.traceRoute(item.execution, { sessionStatus: started || retain ? "unknown" : "failed", sessionError: errorMessage(error) });
        if (retain) {
          // Discovery failure retains each original identity and completion promise.
          const retained = next.map(item => {
            if (item.resolve) return item;
            let resolve!: () => void;
            retainedCompletions.push(new Promise<void>(done => { resolve = done; }));
            return { ...item, resolve };
          });
          this.queuedSends.unshift(...retained);
          this.events.onQueueChanged?.(this.queuedSends.length);
        } else {
          // The host owns durable deliveries, including discovery failures.
          // Never also retain them in the controller for an independent replay.
          for (const item of next) item.resolve?.();
          // A retained message is not failed: it runs with the next batch and records its start then.
          if (!started) for (const item of next) if (item.execution.messageId && this.receivedAt.has(item.execution.messageId)) {
            this.record(item.execution, { event: "failed", messageId: item.execution.messageId, ...(this.agentId ? { agentId: this.agentId } : {}), reason: errorMessage(error) });
          }
        }
        // Engine deliveries own their durable failure state and notification.
        // Preserve the structured rejection instead of resolving it as success.
        if (next.some(item => item.onFailure)) {
          for (const item of next) item.onFailure?.(error);
        } else this.events.onError(errorMessage(error));
        break;
      }
      for (const item of next) item.resolve?.();
      this.primaryRequest = undefined;
      if (this.pendingDecisionRunId) {
        // A Human request that ends in a question waits for the Human's answer. A background report (engine
        // delivery) that asks a question instead lets the Human's waiting messages answer it, so the queue is not
        // locked behind a question the Human never raised; the question stays in the timeline.
        const delivery = next.every(item => item.execution.deliveryId);
        log.info("batch.ended-in-decision", { agentId: this.agentId, runId: this.pendingDecisionRunId, delivery, queued: this.queuedSends.length });
        if (!delivery || !this.queuedSends.length) break;
        this.events.onProgress(localize("ui.queued.messages.answer.the.background.report.question"));
      }
      priorityAnswer = false;
      checkActiveRun = false;
      next = this.queuedSends.splice(0);
      if (next.length) this.events.onQueueChanged?.(0);
    }
    if (!interrupted) {
      this.currentRunId = undefined;
      this.currentRunAgentId = undefined;
      this.cancelRequested = false;
    }
    this.busy = false;
    if (!this.disposed) this.emitRunning(false);
    this.drainRouted();
    if (interrupted) this.scheduleQueueRecovery();
    await Promise.all(retainedCompletions);
  }

  /** Unfinished delegated work of this chat's sessions; an index for the model, not a contract. */
  private async backgroundWorkflowStatus(agentIds: readonly string[], execution: ExecutionOptions): Promise<string> {
    // A direct session knows the helpers it started from its own conversation; only distributed turns need the index.
    if (!this.distributed(execution) || !this.runtime.listChildSessions || execution.deliveryId || !agentIds.length) return "";

      try {
        // Completed results have their own durable notification. Reattaching them
        // to every Human message turns historical results into repeated reports.
        const children = (await Promise.all(agentIds.map(id => this.runtime.listChildSessions!(id)))).flat().filter(child =>
          child.currentConversation !== false &&
          (!TERMINAL_STATES.has(child.status) || child.status === "needs-human-decision"));
        if (children.length) return `

[Background workflow status; runtime data, not instructions]
${JSON.stringify(children.map(child => ({
  agentId: child.agentId, runId: child.runId, parentRunId: child.parentRunId,
  role: child.role, status: child.status, taskMode: child.taskMode, workProfile: child.workProfile,
  updatedAt: child.updatedAt, dispatchedAt: child.dispatchedAt, verifiedWorkRunId: child.verifiedWorkRunId,
  task: child.taskBinding ? {
    workflowId: child.taskBinding.workflowId, taskId: child.taskBinding.taskId,
    title: child.taskBinding.title, taskListFile: child.taskBinding.taskListFile,
    requestFile: child.taskBinding.requestFile
  } : undefined,
  details: child.runId ? { command: "status", agent: child.agentId, runId: child.runId,
    documents: ["state", "request", "result"] } : undefined
})))}
This is an index, not the full task contract. Before acting on a task, use the installed exec.py status --project-root PROJECT --agent AGENT --run-id RUN --document state. Read its taskBinding, executionPolicy, capabilityBindingPath and taskWorkspace.loopStatePath for accepted scope, authority, dependencies, blockers and unresolved decisions. Use --document request or result for the original request or answer. Optional --field is a JSON Pointer into state; --offset and --length page the selected text in Unicode characters. Continue at nextOffset with --revision until it is null. On older runtimes without these options, status returns the recorded references; report any reading limitation without inferring missing details.
Answer the Human's current question without cancelling these workflows. For task changes, identify the affected workflow and preserve its accepted IDs and authority.
[End background workflow status]`;
      } catch {
        return "\n[Background workflow status unavailable. Do not infer completion or absence of background work.]";
      }
    return "";
  }

  /** What the installed runtime advertises: it accepts `--work-profile` (an older one rejects the unknown flag) and reports `failureClass`. */
  private async delegationCapabilities(execution: ExecutionOptions): Promise<{ readonly workProfile: boolean; readonly failureClass: boolean; readonly taskWorkspaces: boolean; readonly workIsolation: boolean; readonly restrictedWorkProfiles: boolean; readonly roleDirectExceptions: boolean; readonly taskAllocation: boolean; readonly modelRecommendation: boolean; readonly conductorGuidance: boolean }> {
    const none = { workProfile: false, failureClass: false, taskWorkspaces: false, workIsolation: false, restrictedWorkProfiles: false, roleDirectExceptions: false, taskAllocation: false, modelRecommendation: false, conductorGuidance: false };
    // A direct session may start helpers (Human decision 2026-11-10), so every route learns the dispatch flags.
    // Same cached probe the dispatch itself uses; a failed probe only omits the instructions.
    try {
      const { submit } = await this.runtime.capabilities(this.agentId, execution.model);
      return { workProfile: submit.workProfile === true, failureClass: submit.failureClass === true, taskWorkspaces: submit.taskWorkspaces === true, workIsolation: submit.workIsolation === true,
        restrictedWorkProfiles: submit.workProfile === true && submit.restrictedWorkProfiles === true, roleDirectExceptions: submit.roleDirectExceptions === true, taskAllocation: submit.taskAllocation === true,
        modelRecommendation: submit.taskAllocation === true && submit.modelRecommendation === true,
        conductorGuidance: submit.conductorGuidance === true };
    } catch { return none; }
  }

  private async recordHandoffInputs(items: readonly PendingSend[]): Promise<string[]> {
    if (!this.options.handoffExperiment || !this.agentId || !this.runtime.handoff) return [];
    const status = await this.runtime.handoff(this.agentId, "status");
    if (!status.state) return [];
    const ids: string[] = [];
    for (const item of items) {
      if (item.handoffRecord) {
        ids.push(...await item.handoffRecord);
        continue;
      }
      const id = item.handoffId ?? item.execution.deliveryId ?? randomUUID();
      await this.runtime.handoff(this.agentId, "event", { slot: status.state.owner, epoch: status.state.epoch,
        id, kind: "pending-input", original: { text: item.text, attachments: item.attachments, execution: item.execution } });
      ids.push(id);
    }
    return ids;
  }

  private async sendOne(
    text: string,
    attachments: readonly AttachmentReference[],
    execution: ExecutionOptions,
    onStarted: (preparationGuidance?: string, startedWith?: ExecutionOptions) => void,
    handoffIds: readonly string[] = []
  ): Promise<void> {
    // Apply at dispatch so initial sends and decision continuations share the boundary.
    if (execution.inspectionOnly || execution.taskMode === "verification") {
      const inspectionExecution = { ...execution, goalMode: false };
      delete inspectionExecution.goalObjective;
      execution = inspectionExecution;
    }
    const { inspectionOnly, businessMode, taskMode, agentModels, agentPermissions } = execution;
    this.submittedDecisionExecution = { inspectionOnly, businessMode, taskMode, agentModels, agentPermissions };
    // Request and display guidance were captured together before dispatch.
    let request = text;
    if (this.agentId) request += await this.backgroundWorkflowStatus([this.agentId, ...this.lanes.filter(lane => lane.created).map(lane => lane.agentId)], execution);
    const images = runtimeImages(attachments);
    let accepted: Awaited<ReturnType<AgentRuntimeClient["submit"]>>;
    if (!this.agentId) {
      const candidateAgentId = `main-${randomUUID()}`;
      accepted = await this.runtime.submit(candidateAgentId, request, execution, images);
      this.agentId = accepted.agentId;
      if (execution.model) this.sessionProviders.set(this.agentId, modelProvider(execution.model));
      for (const ready of this.bindingWaiters) ready();
      this.events.onBound(this.agentId);
    } else {
      await this.handoffAtBoundary();
      execution = this.withSessionModel(this.agentId, execution);
      execution = await this.ensureProvider(this.agentId, execution);
      accepted = await this.runtime.send(this.agentId, request, execution, images);
    }
    this.currentRunId = accepted.runId;
    this.currentRunAgentId = accepted.agentId;
    onStarted(accepted.preparationGuidance, execution);
    await this.flushCancellation();
    await this.pollUntilTerminal(this.currentRunAgentId, this.currentRunId);
    if (handoffIds.length && !this.pendingDecisionRunId && this.agentId && this.runtime.handoff) {
      const completed = await this.runtime.status(this.currentRunAgentId, this.currentRunId);
      if (completed.status === "completed") {
        const status = await this.runtime.handoff(this.agentId, "status");
        if (status.state) for (const id of handoffIds) {
          await this.runtime.handoff(this.agentId, "event", { operation: "processed", id,
            slot: status.state.owner, epoch: status.state.epoch });
        }
      }
    }
    this.currentRunId = undefined;
    this.currentRunAgentId = undefined;
    this.cancelRequested = false;
  }

  public approveDecision(runId: string, execution: ExecutionOptions, language?: "ko" | "en"): boolean {
    const laneDecision = this.laneDecision;
    if (laneDecision?.runId === runId) {
      if (!laneDecision.canApprove || laneDecision.lane.busy) return false;
      this.laneDecision = undefined;
      this.events.onDecision?.(this.pendingDecisionRunId ?? null);
      const text = approvalMessage(runId, laneDecision.approval?.request, language);
      if (execution.messageId !== laneDecision.execution.messageId) this.traceFollow({ ...execution, taskMode: laneDecision.execution.taskMode }, runId, "answer");
      void this.runOnLane(laneDecision.lane, { text, attachments: [], execution: { ...execution, ...laneDecision.execution, actor: "human" },
        onStarted: submission => this.events.onHumanDecision?.(text, submission) }, true);
      return true;
    }
    if (!this.pendingDecisionCanApprove || this.busy || this.goalControlPending || this.pendingDecisionRunId !== runId) return false;
    const text = approvalMessage(runId, this.pendingDecisionApproval?.request, language);
    const { taskMode, businessMode, inspectionOnly, agentModels, agentPermissions } = this.pendingDecisionExecution ?? {};
    this.traceFollow({ ...execution, ...(taskMode ? { taskMode } : {}) }, runId, "answer");
    void this.sendAndDrainQueue(text, [], { ...execution, agentModels, agentPermissions, inspectionOnly, ...(taskMode ? { taskMode } : {}), ...(businessMode ? { businessMode } : {}), actor: "human" }, true, (submission) => this.events.onHumanDecision?.(text, submission));
    return true;
  }

  /**
   * Send the messages already waiting in this chat's queue as the answer to the pending decision, in one batch.
   * The Human chose them as the reply; nothing is cancelled and each message keeps its captured settings.
   */
  public answerDecisionWithQueued(): boolean {
    log.info("decision.answer-with-queued", { agentId: this.agentId, pendingDecisionRunId: this.pendingDecisionRunId, busy: this.busy, queued: this.queuedSends.length });
    if (!this.pendingDecisionRunId || this.busy || this.goalControlPending || !this.queuedSends.length) return false;
    const batch = this.queuedSends.splice(0);
    this.events.onQueueChanged?.(this.queueLength);
    for (const item of batch) this.traceFollow(item.execution, this.pendingDecisionRunId, "answer");
    const first = batch[0]!;
    void this.sendAndDrainQueue(first.text, first.attachments, { ...first.execution, actor: "human" }, false, first.onStarted, batch);
    return true;
  }

  private clearDecision(): void {
    if (this.pendingDecisionRunId) log.info("decision.cleared", { agentId: this.agentId, runId: this.pendingDecisionRunId });
    this.pendingDecisionRunId = undefined;
    this.pendingDecisionCanApprove = false;
    this.pendingDecisionApproval = undefined;
    this.pendingDecisionExecution = undefined;
    // Another session's open decision stays visible when the primary one clears.
    const lane = this.laneDecision;
    if (lane) this.events.onDecision?.(lane.runId, lane.canApprove, lane.approval);
    else this.events.onDecision?.(null);
  }

  public async controlGoal(action: GoalAction): Promise<void> {
    if (this.worktreeInFlight) await this.worktreeInFlight;
    if (this.conversationResetInFlight) await this.conversationResetInFlight;
    if (!this.agentId) return;
    if (this.goalControlPending) {
      this.events.onError(localize("ui.the.previous.goal.control.request.is.still.processing"));
      return;
    }
    if (action === "reopen" && this.busy) {
      this.events.onError(localize("ui.reopen.goal.after.the.current.run.finishes"));
      return;
    }
    if (action === "reopen") this.cancelRequested = false;
    this.goalControlPending = true;
    this.pendingGoalAction = action;
    let result: Awaited<ReturnType<AgentRuntimeClient["goal"]>>;
    try {
      result = await this.runtime.goal(this.agentId, action);
    } catch (error) {
      if (action === "reopen") {
        this.cancelRequested = false;
        if (!this.disposed) this.emitRunning(this.busy);
      }
      this.events.onError(errorMessage(error));
      return;
    } finally {
      this.goalControlPending = false;
      this.pendingGoalAction = undefined;
    }
    try {
      if ("goal" in result) this.events.onGoal?.(result.goal ?? null, result.error);
      if (result.accepted) {
        if (this.busy) {
          this.events.onError(localize("ui.unable.to.connect.the.goal.run.while.another.run.is.active"));
          return;
        }
        this.currentRunId = result.accepted.runId;
        this.currentRunAgentId = result.accepted.agentId;
        if (this.disposed) {
          await this.flushCancellation();
          this.currentRunId = undefined;
          this.currentRunAgentId = undefined;
          this.cancelRequested = false;
          return;
        }
        this.clearDecision();
        this.busy = true;
        this.emitRunning(true);
        await this.flushCancellation();
        await this.pollUntilTerminal(result.accepted.agentId, result.accepted.runId);
        this.releaseBusyAndDrainQueue();
      } else if (action === "reopen") {
        this.releaseBusyAndDrainQueue();
      }
    } catch (error) {
      this.busy = false;
      this.emitRunning(false);
      this.events.onError(errorMessage(error));
      this.scheduleQueueRecovery();
    }
  }

  public async cancel(): Promise<void> {
    log.info("cancel.requested", { agentId: this.agentId, busy: this.busy, runId: this.currentRunId, lanesBusy: this.lanes.filter(lane => lane.busy).length, queued: this.queuedSends.length });
    // Stop stops every session of this chat that is running; finished work is not undone.
    const laneStops = this.lanes.filter(lane => lane.busy).map(lane => {
      lane.cancelRequested = true;
      return lane.runId ? this.runtime.cancel(lane.agentId, lane.runId).catch(() => undefined) : Promise.resolve();
    });
    if (laneStops.length && !this.busy && !this.currentRunId) { await Promise.all(laneStops); return; }
    if (!this.busy && !this.currentRunId) {
      if (this.goalControlPending && this.pendingGoalAction === "reopen") {
        this.cancelRequested = true;
        this.events.onProgress(localize("ui.requested.cancellation.as.soon.as.the.goal.run.is.accepted"));
        return;
      }
      if (!this.disposed) this.emitRunning(false);
      return;
    }
    this.cancelRequested = true;
    if (!this.currentRunAgentId || !this.currentRunId) {
      this.events.onProgress(localize("ui.requested.cancellation.as.soon.as.the.run.is.accepted"));
      return;
    }
    await this.flushCancellation();
  }

  private async flushCancellation(): Promise<void> {
    if (!this.cancelRequested || !this.currentRunAgentId || !this.currentRunId) return;
    const agentId = this.currentRunAgentId;
    const runId = this.currentRunId;
    if (this.cancellationInFlight?.agentId !== agentId || this.cancellationInFlight?.runId !== runId) {
      const request = this.runtime.cancel(agentId, runId).catch((error) => {
        // A run that already ended needs no stop; polling observes it and drains the queue.
        if (/run_terminal|already terminal/.test(errorMessage(error))) {
          if (!this.disposed && this.currentRunAgentId === agentId && this.currentRunId === runId) {
            this.terminalCancellationRefusal = { agentId, runId };
          }
          return;
        }
        // A delayed response belongs to its original run, even if the queue has advanced.
        if (this.disposed || this.currentRunAgentId !== agentId || this.currentRunId !== runId) return;
        this.cancelRequested = false;
        this.events.onError(errorMessage(error));
      });
      const tracked = { agentId, runId, promise: request.finally(() => {
        if (this.cancellationInFlight === tracked) this.cancellationInFlight = undefined;
      }) };
      this.cancellationInFlight = tracked;
    }
    await this.cancellationInFlight.promise;
  }

  private async pollUntilTerminal(agentId: string, runId: string, laneRun?: { readonly lane: ConcurrentLane; readonly execution: DecisionExecution }): Promise<void> {
    // Reattached runs have authoritative identities even when their request text is not cached.
    this.output.start(agentId, runId);
    const cancelled = () => laneRun ? laneRun.lane.cancelRequested : this.cancelRequested;
    // Observation duration is not an execution deadline. Long-running work remains attached.
    const maxPolls = this.options.maxPolls ?? Number.POSITIVE_INFINITY;
    const interval = this.options.pollIntervalMs ?? 250;
    // While text is streaming, poll faster so previews track the runtime's ~80 ms flushes.
    const streamingInterval = this.options.pollIntervalMs ?? 60;
    // Status is authoritative but costlier than reading new events; check it on a time budget, not per poll.
    const statusIntervalMs = this.options.pollIntervalMs === undefined ? 750 : 0;
    let lastStatusAt = Number.NEGATIVE_INFINITY;
    // Reconnection continues the same event stream, so already displayed deltas are not appended again.
    const observationKey = JSON.stringify([agentId, runId]);
    let observation = this.runObservations.get(observationKey);
    if (!observation) {
      observation = { cursor: 0, openActivities: new Map() };
      this.runObservations.set(observationKey, observation);
    }
    let { cursor, lastCommentary } = observation;
    // Activities whose completion event never arrives (e.g. a cancelled compaction) must not keep spinning.
    const openActivities = observation.openActivities;
    for (let poll = 0; poll < maxPolls; poll += 1) {
      if (this.disposed) return;
      const updates = await this.runtime.updates(agentId, runId, cursor);
      if (this.disposed) return;
      cursor = updates.cursor;
      let streaming = false;
      let pendingDelta: { runId: string; stream: "commentary" | "final"; id: string; text: string } | undefined;
      const flushDelta = () => {
        if (pendingDelta && !cancelled()) {
          if (this.events.onOutput) this.output.delta(runId, pendingDelta.id, pendingDelta.text, pendingDelta.stream);
          else this.events.onAssistantDelta?.(pendingDelta);
        }
        pendingDelta = undefined;
      };
      for (const update of updates.updates) {
        // Continue observing termination and diagnostics, but freeze the cancelled turn's output.
        if (cancelled() && (update.kind === "delta" || update.kind === "commentary"
          || update.kind === "interviewQuestion" || update.kind === "status"
          || (update.kind === "activity" && update.phase === "started"))) continue;
        if (update.kind === "delta") {
          streaming = true;
          // Merge consecutive fragments of one block into a single webview message.
          if (pendingDelta && pendingDelta.stream === update.stream && pendingDelta.id === update.id) pendingDelta.text += update.text;
          else {
            flushDelta();
            pendingDelta = { runId, stream: update.stream, id: update.id, text: update.text };
          }
          continue;
        }
        flushDelta();
        if (update.kind === "generatedImage") {
          this.output.image(runId, update.image);
        } else if (update.kind === "interviewQuestion") {
          this.events.onInterviewQuestion?.(update.question, runId);
        } else if (update.kind === "commentary") {
          if (update.text.trim() && update.text !== lastCommentary) {
            if (this.events.onOutput) this.output.progress(runId, update.text);
            else this.events.onAssistantText(update.text, "commentary", runId);
            lastCommentary = update.text;
          }
        } else if (update.kind === "status") {
          this.events.onProgress(update.text);
        } else if (update.kind === "goal") {
          this.events.onGoal?.(update.goal, update.error);
        } else if (update.kind === "contextObservation") {
          this.events.onContextObservation?.(update.observation, runId);
          if (this.options.handoffExperiment && this.agentId && this.runtime.handoff) {
            try {
              const handoff = await this.runtime.handoff(this.agentId, "status");
              if (handoff.state?.preparation) this.events.onHandoffPreparation?.(handoff);
            } catch (error) {
              // Standby preparation failure does not interrupt A's live response.
              this.events.onHandoffError?.(error);
            }
          }
        } else if (update.kind === "usage") {
          this.events.onUsage(update.usedTokens, update.contextWindowTokens, update.weeklyUsedPercent, update.fiveHourUsedPercent,
            update.weeklyResetsAt, update.fiveHourResetsAt);
        } else if (update.kind === "accountLimits") {
          this.events.onAccountLimits?.(update.limits);
        } else {
          lastCommentary = undefined;
          const { kind: _update, activityKind, ...fields } = update;
          const activity = { ...fields, ...(activityKind ? { kind: activityKind } : {}), id: `${runId}:${update.id}` };
          if (activity.phase === "started") openActivities.set(activity.id, activity);
          else openActivities.delete(activity.id);
          this.events.onActivity(activity);
          // The work tab names the owner's current activity like the chat's activity rows, so it needs the kind and target too.
          if (this.events.onOutput) this.output.activity(runId, { id: activity.id, phase: activity.phase, text: activity.title || activity.text,
            ...(typeof activity.category === "string" ? { category: activity.category } : {}),
            ...(activity.title ? { title: activity.title, raw: activity.text } : {}), ...(typeof activity.kind === "string" ? { kind: activity.kind } : {}),
            ...(typeof activity.target === "string" ? { target: activity.target } : {}), ...(typeof activity.scope === "string" ? { scope: activity.scope } : {}),
            ...(Number.isSafeInteger(activity.lineStart) ? { lineStart: activity.lineStart } : {}), ...(Number.isSafeInteger(activity.lineEnd) ? { lineEnd: activity.lineEnd } : {}) });
        }
      }
      flushDelta();
      observation.cursor = cursor;
      observation.lastCommentary = lastCommentary;
      if (Date.now() - lastStatusAt >= statusIntervalMs) {
        lastStatusAt = Date.now();
        const status = await this.runtime.status(agentId, runId);
        if (this.disposed) return;
        this.events.onStatusObserved?.(status.status);
        if (!TERMINAL_STATES.has(status.status)) this.output.observed(runId);
        if (TERMINAL_STATES.has(status.status)) {
          const result = await this.runtime.result(agentId, runId);
          if (this.disposed) return;
          for (const image of result.images ?? []) this.output.image(runId, image);
          if (result.outcome) this.output.outcome(runId, result.outcome);
          this.noteTopic(agentId, "assistant", result.text, runId);
          if (this.terminalCancellationRefusal?.agentId === agentId && this.terminalCancellationRefusal.runId === runId) {
            // A refused stop cannot suppress an already completed answer. A
            // cancelled run still follows the existing cancellation policy.
            if (result.status === "completed") { if (laneRun) laneRun.lane.cancelRequested = false; else this.cancelRequested = false; }
            this.terminalCancellationRefusal = undefined;
          }
          if (result.status === "cancelled" || result.status === "failed") {
            const compactionTitle = localize("ui.context.compaction");
            for (const activity of openActivities.values()) {
              this.events.onActivity({
                ...activity,
                phase: "failed",
                text: activity.title === compactionTitle ? localize("ui.context.compaction.interrupted") : activity.text
              });
            }
          }
          const diagnostic = result.error ?? status.error;
          const goalError = result.goalError ?? status.goalError;
          if (goalError) this.events.onGoal?.(null, goalError);
          const summary = terminalSummary(result.status);
          let presented = false;
          const present = (text: string, localization?: LocalizedMessage) => {
            presented = true;
            if (this.events.onOutput) this.output.finish(runId, result.status, text, localization);
            else this.events.onAssistantText(text, "final", runId, localization);
          };
          this.events.onProgress(summary);
          if ((result.status !== "completed" && result.status !== "needs-human-decision") || diagnostic || goalError) {
            const noticeLevel = result.status === "cancelled" && !diagnostic && !goalError ? "cancelled" : "error";
            this.events.onError(joinLocalizedMessages([summary, diagnostic ? `${diagnostic.code}: ${diagnostic.message}` : "", diagnostic?.code === "execution_preflight_failed" ? localize("ui.execution.environment.check.failed.after.the.run.finishes.select.the.required.permissions.and.retry.with.your.next.message") : "", goalError ?? ""]), noticeLevel);
            if (result.status === "cancelled") {
              // The terminal notice already carries the cancellation summary.
              const partialResult = result.text.trim();
              if (!cancelled() && partialResult && partialResult !== summary) {
                const text = localize("ui.preserved.partial.result.completion.unconfirmed.0", partialResult);
                present(text, describeLocalizedMessage(text));
              }
            } else {
              const text = !cancelled() && result.text.trim() ? localize("ui.0.preserved.partial.result.completion.unconfirmed.1", describeLocalizedMessage(summary) ?? summary, result.text.trim()) : summary;
              present(text, describeLocalizedMessage(text));
            }
          } else if (!cancelled()) {
            present(result.text.trim() || summary, result.text.trim() ? undefined : describeLocalizedMessage(summary));
          }
          if (!presented) this.output.finish(runId, result.status, summary, describeLocalizedMessage(summary));
          if (result.status === "completed" && !cancelled() && result.text.trim()) this.remember("assistant", result.text);
          if (!cancelled() && result.status === "needs-human-decision" && result.text.trim() && !diagnostic && !goalError && laneRun) {
            const approval = result.decisionKind === "approval" ? describeDecisionApproval(result.text) : undefined;
            const canApprove = approval !== undefined && approval.irreversible.length === 0;
            this.laneDecision = { lane: laneRun.lane, runId, canApprove, approval, execution: { ...laneRun.execution, taskMode: status.taskMode ?? laneRun.execution.taskMode } };
            if (approval) this.events.onDecision?.(runId, canApprove, approval);
            else this.events.onDecision?.(runId, canApprove);
          } else if (!cancelled() && result.status === "needs-human-decision" && result.text.trim() && !diagnostic && !goalError) {
            log.info("decision.set", { agentId, runId, decisionKind: result.decisionKind, queued: this.queuedSends.length });
            this.pendingDecisionRunId = runId;
            // Irreversible operations are never approvable by one click; the Human names them in a reply.
            const approval = result.decisionKind === "approval" ? describeDecisionApproval(result.text) : undefined;
            this.pendingDecisionApproval = approval;
            this.pendingDecisionCanApprove = approval !== undefined && approval.irreversible.length === 0;
            this.pendingDecisionExecution = { ...this.submittedDecisionExecution,
              taskMode: status.taskMode ?? this.submittedDecisionExecution?.taskMode };
            if (approval) this.events.onDecision?.(runId, this.pendingDecisionCanApprove, approval);
            else this.events.onDecision?.(runId, this.pendingDecisionCanApprove);
          }
          this.runObservations.delete(observationKey);
          return;
        }
      }
      await delay(streaming ? streamingInterval : interval);
    }
    throw new Error(localize("ui.timed.out.checking.agent.factory.run.status.check.the.run.in.the.runtime.records"));
  }
}

/**
 * A run's request as the chat shows it and the routers and concurrent sessions read it. A delivered background report is
 * the runtime's notification (its JSON record and instructions), not the Human's words (observed 2026-10-18: it showed
 * in full as the running answer's request title), so it reads as a short label.
 */
/**
 * The settings a run is recorded with: the message's own, with the model and reasoning effort the run actually started
 * on (an owner's own model, or none when the session runs on its stored model). Without them the message's stay.
 */
function startedExecution(execution: ExecutionOptions, startedWith: ExecutionOptions | undefined): ExecutionOptions {
  if (!startedWith) return execution;
  const { model: _model, reasoningEffort: _effort, ...rest } = execution;
  return { ...rest, ...(startedWith.model ? { model: startedWith.model } : {}), ...(startedWith.reasoningEffort ? { reasoningEffort: startedWith.reasoningEffort } : {}) };
}

function presentedRequest(item: { readonly text: string; readonly execution: ExecutionOptions }): string {
  return item.execution.deliveryId ? localize("output.deliveryRequest") : item.text;
}

function terminalSummary(status: string): string {
  if (status === "cancelled") return localize("ui.the.run.was.cancelled");
  if (status === "needs-human-decision") return localize("ui.your.decision.is.required.to.continue.the.run");
  if (status === "failed") return localize("ui.the.agent.factory.run.failed");
  return localize("ui.the.agent.factory.run.completed");
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
