import { localize, describeLocalizedMessage, joinLocalizedMessages, type LocalizedMessage } from "../../common/localization";
import type { ActivityDetails, MessageSubmission } from "../../protocol/messages";
import { approvalMessage, describeDecisionApproval, type DecisionApproval } from "./decision-approval";
import { randomUUID } from "node:crypto";
import type { AttachmentReference } from "../../common/types/attachment";
import type { AgentRuntimeClient, ContextObservation, HandoffStatus } from "../../infrastructure/agent-factory/runtime/agent-client";
import { mergePendingSends, runtimeImages, type PendingSend } from "./pending-sends";
import { diagnostics, describeError } from "../../common/diagnostics";

const log = diagnostics("controller");

export { withAttachmentReferences, runtimeImages } from "./pending-sends";
export { delegatedModelGuidance, orchestratorGuidance, orchestratorModeGuidance, taskWorkspaceGuidance, workIsolationUnavailableGuidance } from "./delegation-guidance";
import type { ExecutionOptions, NativeGoal, GoalAction, AccountLimits } from "../../common/types/agent-runtime";

const TERMINAL_STATES = new Set(["completed", "needs-human-decision", "failed", "cancelled"]);

export interface SessionControllerEvents {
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
}

/** Another internal Main session of this chat; its agent ID is derived from the primary so a restart finds it again. */
interface ConcurrentLane {
  readonly agentId: string;
  created: boolean;
  busy: boolean;
  runId?: string;
  cancelRequested: boolean;
  /** Messages the Human sent "to the current request" while this session ran it; they continue in this session. */
  readonly followUps: PendingSend[];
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
  private readonly queuedSends: PendingSend[] = [];
  private readonly lanes: ConcurrentLane[] = [];
  private laneDecision: LaneDecision | undefined;
  /** What the primary session is working on, for the context another session receives. */
  private primaryRequest: { readonly text: string; readonly runId?: string } | undefined;
  /** Recent Human messages and final answers of this chat, oldest first (context for another session, not a record). */
  private readonly recentTurns: { readonly role: "human" | "assistant"; readonly text: string }[] = [];

  public constructor(
    private readonly runtime: AgentRuntimeClient,
    private readonly events: SessionControllerEvents,
    agentId?: string,
    private readonly options: SessionControllerOptions = {}
  ) {
    this.agentId = agentId;
  }

  public get running(): boolean {
    return this.busy || (this.goalControlPending && this.pendingGoalAction === "reopen") || this.lanes.some(lane => lane.busy);
  }

  /** Run state shown to the Human: the primary session or any other session of the chat is working. */
  private emitRunning(primary: boolean): void {
    this.events.onRunningChanged(primary || this.lanes.some(lane => lane.busy));
  }

  private remember(role: "human" | "assistant", text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.recentTurns.push({ role, text: trimmed.length > RECENT_TURN_CHARS ? trimmed.slice(0, RECENT_TURN_CHARS) + " …[truncated in this context]" : trimmed });
    if (this.recentTurns.length > RECENT_TURNS) this.recentTurns.splice(0, this.recentTurns.length - RECENT_TURNS);
  }

  /** A message another session may answer now: an independent, ordinary message while the primary session works. */
  private laneEligible(execution: ExecutionOptions): boolean {
    return (this.options.maxSessions ?? 1) > 1 && Boolean(this.agentId) && !this.options.handoffExperiment &&
      execution.conversationTarget !== "current" && !execution.deliveryId && execution.goalMode !== true &&
      execution.businessMode !== "maestro" && !execution.verifiedWorkRunId && execution.actor !== "main";
  }

  private acquireLane(): ConcurrentLane | undefined {
    const idle = this.lanes.find(lane => !lane.busy);
    if (idle) return idle;
    if (!this.agentId || this.lanes.length >= (this.options.maxSessions ?? 1) - 1) return undefined;
    const lane: ConcurrentLane = { agentId: `${this.agentId}-c${this.lanes.length + 1}`, created: false, busy: false, cancelRequested: false, followUps: [] };
    this.lanes.push(lane);
    return lane;
  }

  private async laneContext(lane: ConcurrentLane): Promise<string> {
    const running = this.primaryRequest
      ? `Session ${this.agentId} of this chat is still working on this request${this.primaryRequest.runId ? ` (run ${this.primaryRequest.runId})` : ""}:\n${JSON.stringify(this.primaryRequest.text)}`
      : `Session ${this.agentId} of this chat may still be working.`;
    const turns = this.recentTurns.length
      ? `\nRecent conversation in this chat, oldest first:\n${this.recentTurns.map(turn => `${turn.role === "human" ? "Human" : "Conductor"}: ${JSON.stringify(turn.text)}`).join("\n")}`
      : "";
    return `\n\n[Concurrent conductor session; runtime context, not instructions]
You are another internal session (${lane.agentId}) of the same conductor for this chat, answering while another session works. ${running}${turns}
Answer the Human's message above on its own. Do not cancel, restart or take over the running request: it continues in its own session. If the message asks to change that running request, say that the change applies when the Human sends it with "Continue current request", and do not apply it yourself. Recorded decisions, task states and run results in the runtime records are authoritative over this summary.
[End concurrent conductor session]`;
  }

  /** Run one independent message on another session of this chat; the primary session keeps working undisturbed. */
  private async runOnLane(lane: ConcurrentLane, item: Omit<PendingSend, "handoffId" | "handoffRecord">, decisionAnswer = false): Promise<void> {
    lane.busy = true;
    lane.cancelRequested = false;
    this.emitRunning(this.busy);
    let started = false;
    try {
      const advertised = await this.delegationCapabilities(item.execution);
      const merged = mergePendingSends([item], advertised.workProfile, advertised.failureClass, advertised.taskWorkspaces, advertised.workIsolation, advertised.restrictedWorkProfiles, advertised.roleDirectExceptions, advertised.taskAllocation, advertised.taskDomain, advertised.projectDomains, advertised.modelRecommendation);
      const { workIsolation, ...withoutIsolation } = merged.execution;
      const execution = advertised.workIsolation && workIsolation !== undefined ? { ...withoutIsolation, workIsolation } : withoutIsolation;
      const request = merged.text + (decisionAnswer ? "" : await this.laneContext(lane)) + await this.backgroundWorkflowStatus([this.agentId!, ...this.lanes.filter(other => other.created).map(other => other.agentId)], execution);
      const images = runtimeImages(item.attachments);
      let accepted: Awaited<ReturnType<AgentRuntimeClient["submit"]>>;
      if (!lane.created) {
        try {
          accepted = await this.runtime.submit(lane.agentId, request, execution, images);
        } catch (error) {
          // A restarted host does not know the session already exists; continue it instead of failing.
          if (!/agent_exists|already exists/i.test(errorMessage(error))) throw error;
          accepted = await this.runtime.send(lane.agentId, request, execution, images);
        }
        lane.created = true;
      } else {
        accepted = await this.runtime.send(lane.agentId, request, execution, images);
      }
      lane.runId = accepted.runId;
      started = true;
      this.remember("human", item.text);
      const submission = merged.submissions[0]!;
      item.onStarted?.({ ...submission, runId: accepted.runId, acceptedAt: new Date().toISOString(), guidance: (submission.guidance ?? "") + (accepted.preparationGuidance ?? "") });
      if (lane.cancelRequested) await this.runtime.cancel(lane.agentId, accepted.runId).catch(() => undefined);
      const { inspectionOnly, businessMode, taskMode, agentModels, agentPermissions } = execution;
      await this.pollUntilTerminal(lane.agentId, accepted.runId, { lane, execution: { inspectionOnly, businessMode, taskMode, agentModels, agentPermissions } });
    } catch (error) {
      if (!started && item.onFailure) item.onFailure(error);
      else if (!this.disposed) this.events.onError(errorMessage(error));
    } finally {
      lane.busy = false;
      lane.runId = undefined;
      lane.cancelRequested = false;
      item.resolve?.();
      if (!this.disposed) {
        // A follow-up to this session's request continues here, before the session takes other work.
        const followUp = lane.followUps.shift();
        if (followUp) { this.events.onQueueChanged?.(this.queueLength); void this.runOnLane(lane, followUp, true); }
        else { this.emitRunning(this.busy); this.drainToLane(); }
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

  /** After a restart, follow runs other sessions of this chat still have, under their stable derived IDs. */
  private async recoverLanes(): Promise<void> {
    if (!this.agentId || !this.runtime.activeRun) return;
    for (let index = 1; index < (this.options.maxSessions ?? 1); index += 1) {
      const agentId = `${this.agentId}-c${index}`;
      let lane = this.lanes.find(candidate => candidate.agentId === agentId);
      if (lane?.busy) continue;
      const active = await this.runtime.activeRun(agentId).catch(() => undefined);
      if (!active || this.disposed) continue;
      if (!lane) { lane = { agentId, created: true, busy: false, cancelRequested: false, followUps: [] }; this.lanes.push(lane); }
      lane.created = true;
      lane.busy = true;
      lane.runId = active.runId;
      this.emitRunning(this.busy);
      const owned = lane;
      void this.pollUntilTerminal(agentId, active.runId, { lane: owned, execution: {} })
        .catch(error => { if (!this.disposed) this.events.onError(errorMessage(error)); })
        .finally(() => { owned.busy = false; owned.runId = undefined; if (!this.disposed) { this.emitRunning(this.busy); this.drainToLane(); } });
    }
  }

  public get runId(): string | undefined { return this.currentRunId; }
  public get queueLength(): number { return this.queuedSends.length + this.lanes.reduce((count, lane) => count + lane.followUps.length, 0); }

  /** The running request the Human sees: the primary session's, else the other session that is working. */
  private runningLane(): ConcurrentLane | undefined {
    return this.busy ? undefined : this.lanes.find(lane => lane.busy);
  }

  /**
   * Withdraw one message that is still waiting in this queue, before it is dispatched. A message already taken
   * into a dispatch batch is no longer here and is reported as not removed; nothing is cancelled or relabelled.
   */
  public removeQueued(messageId: string): boolean {
    const queues = [this.queuedSends, ...this.lanes.map(lane => lane.followUps)];
    for (const queue of queues) {
      const index = queue.findIndex(item => item.execution.messageId === messageId);
      if (index < 0) continue;
      const [removed] = queue.splice(index, 1);
      removed?.resolve?.();
      this.events.onQueueChanged?.(this.queueLength);
      return true;
    }
    return false;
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

  public get conversationResetBlockedReason(): string | undefined {
    if (this.worktreeInFlight) return localize("worktree.busy");
    if (this.conversationResetInFlight) return localize("ui.a.conversation.reset.is.already.processing");
    if (this.running || this.currentRunId) return localize("ui.finish.or.cancel.the.current.run.first");
    if (this.queuedSends.length) return localize("ui.send.restore.or.remove.queued.messages.first");
    if (this.pendingDecisionRunId) return localize("ui.resolve.the.pending.human.decision.first");
    if (this.goalControlPending) return localize("ui.wait.for.the.goal.control.request.to.finish");
    return undefined;
  }

  public async resetConversation(): Promise<{ readonly conversationId: string; readonly startedAt: string }> {
    const blocked = this.conversationResetBlockedReason;
    if (blocked) throw new Error(blocked);
    if (!this.agentId) throw new Error(localize("ui.send.a.message.before.clearing.this.conversation"));
    const reset = this.resetConversationWithGoalRefresh(this.agentId);
    this.conversationResetInFlight = reset;
    try {
      return await reset;
    } finally {
      if (this.conversationResetInFlight === reset) this.conversationResetInFlight = undefined;
    }
  }

  private async resetConversationWithGoalRefresh(agentId: string): Promise<{ readonly conversationId: string; readonly startedAt: string }> {
    try {
      return await this.runtime.resetConversation(agentId);
    } catch (error) {
      // Refresh only this recoverable refusal. Never repeat an ambiguously accepted reset.
      if (!/goal_state_uncertain|Refresh or resolve the uncertain Goal state before clearing the conversation/.test(errorMessage(error))) throw error;
      const observation = await this.runtime.goal(agentId, "refresh");
      if (observation.error) throw new Error(observation.error);
      if (observation.accepted) {
        this.currentRunId = observation.accepted.runId;
        this.currentRunAgentId = observation.accepted.agentId;
        this.busy = true;
        this.emitRunning(true);
        try {
          await this.pollUntilTerminal(observation.accepted.agentId, observation.accepted.runId);
          if (!this.disposed) {
            this.currentRunId = undefined;
            this.currentRunAgentId = undefined;
          }
        } finally {
          this.busy = false;
          this.emitRunning(false);
        }
      } else if (!("goal" in observation)) {
        // A live owner only queued the refresh; its state is not yet confirmed.
        throw error;
      }
      if (this.disposed || this.cancelRequested || this.pendingDecisionRunId || this.currentRunId) throw error;
      // Runtime rechecks active Goals, runs, children and decisions under its lock.
      return await this.runtime.resetConversation(agentId);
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
    for (const queued of this.queuedSends.splice(0)) queued.resolve?.();
    for (const lane of this.lanes) for (const queued of lane.followUps.splice(0)) queued.resolve?.();
    this.events.onQueueChanged?.(0);
  }

  public async reconnect(): Promise<boolean> {
    log.info("reconnect", { agentId: this.agentId, busy: this.busy, runId: this.currentRunId, queued: this.queuedSends.length });
    if (this.worktreeInFlight) await this.worktreeInFlight;
    if (this.conversationResetInFlight) await this.conversationResetInFlight;
    if ((this.options.maxSessions ?? 1) > 1) await this.recoverLanes();
    if (this.disposed || this.busy || (this.goalControlPending && this.pendingGoalAction === "reopen")) return this.running;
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
      return false;
    } catch (error) {
      this.busy = false;
      this.emitRunning(false);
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
        this.events.onError(errorMessage(error));
        this.emitRunning(false);
      }
    }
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
    // A pending decision from another session is answered in that session, by its next message.
    if (this.laneDecision && !this.laneDecision.lane.busy && execution.conversationTarget !== "current" && this.laneEligible(execution)) {
      const { lane } = this.laneDecision;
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
    const owner = execution.conversationTarget === "current" && !this.pendingDecisionRunId ? this.runningLane() : undefined;
    if (owner) {
      return new Promise<void>(resolve => {
        owner.followUps.push({ text, attachments, execution, onStarted, onFailure, resolve });
        this.events.onQueueChanged?.(this.queueLength);
      });
    }
    if (this.busy || (this.goalControlPending && this.pendingGoalAction === "reopen")) {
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
        const boundary = next.findIndex(item => (item.execution.businessMode === "maestro") !== (next[0]!.execution.businessMode === "maestro")
          || (item.execution.taskMode ?? "direct") !== (next[0]!.execution.taskMode ?? "direct")
          || item.execution.deliveryId !== next[0]!.execution.deliveryId
          || JSON.stringify(item.execution.agentPermissions ?? {}) !== JSON.stringify(next[0]!.execution.agentPermissions ?? {})
          || JSON.stringify(item.execution.agentModels ?? {}) !== JSON.stringify(next[0]!.execution.agentModels ?? {})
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
        const merged = mergePendingSends(next, advertised.workProfile, advertised.failureClass, advertised.taskWorkspaces, advertised.workIsolation, advertised.restrictedWorkProfiles, advertised.roleDirectExceptions, advertised.taskAllocation, advertised.taskDomain, advertised.projectDomains, advertised.modelRecommendation);
        if (next.length > 1) this.events.onProgress(localize("ui.submitting.0.queued.messages.as.one.request.task.mode.model.and.reasoning.use.the.first.message.settings.permissions.use.their.common.allowed.scope", next.length));
        // An older runtime rejects the unknown flag; the guidance then reports the limitation instead.
        const { workIsolation, ...withoutIsolation } = merged.execution;
        const execution = advertised.workIsolation && workIsolation !== undefined ? { ...withoutIsolation, workIsolation } : withoutIsolation;
        const handoffIds = await this.recordHandoffInputs(next);
        this.primaryRequest = { text: next.map(item => item.text).join("\n\n") };
        await this.sendOne(merged.text, merged.attachments, execution, (preparationGuidance) => {
          started = true;
          this.primaryRequest = { text: this.primaryRequest?.text ?? "", runId: this.currentRunId };
          for (const item of next) this.remember("human", item.text);
          next.forEach((item, index) => {
            const submission = merged.submissions[index]!;
            item.onStarted?.({ ...submission, runId: this.currentRunId, acceptedAt: new Date().toISOString(), guidance: (submission.guidance ?? "") + (preparationGuidance ?? "") });
          });
        }, handoffIds);
        if (!this.pendingDecisionRunId && this.events.onBeforeQueueDrain) await this.events.onBeforeQueueDrain();
      } catch (error) {
        interrupted = true;
        log.error("batch.failed", { agentId: this.agentId, size: next.length, started, attempted, runId: this.currentRunId, error: describeError(error) });
        if (!started && !attempted && !next.some(item => item.execution.deliveryId && item.onFailure)) {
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
    await Promise.all(retainedCompletions);
  }

  /** Unfinished delegated work of this chat's sessions; an index for the model, not a contract. */
  private async backgroundWorkflowStatus(agentIds: readonly string[], execution: ExecutionOptions): Promise<string> {
    if (!this.runtime.listChildSessions || execution.deliveryId || !agentIds.length) return "";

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
  private async delegationCapabilities(execution: ExecutionOptions): Promise<{ readonly workProfile: boolean; readonly failureClass: boolean; readonly taskWorkspaces: boolean; readonly workIsolation: boolean; readonly restrictedWorkProfiles: boolean; readonly roleDirectExceptions: boolean; readonly taskAllocation: boolean; readonly taskDomain: boolean; readonly projectDomains: boolean; readonly modelRecommendation: boolean }> {
    const none = { workProfile: false, failureClass: false, taskWorkspaces: false, workIsolation: false, restrictedWorkProfiles: false, roleDirectExceptions: false, taskAllocation: false, taskDomain: false, projectDomains: false, modelRecommendation: false };
    if ((execution.taskMode ?? "direct") === "direct") return none;
    // Same cached probe the dispatch itself uses; a failed probe only omits the instructions.
    try {
      const { submit } = await this.runtime.capabilities(this.agentId, execution.model);
      return { workProfile: submit.workProfile === true, failureClass: submit.failureClass === true, taskWorkspaces: submit.taskWorkspaces === true, workIsolation: submit.workIsolation === true,
        restrictedWorkProfiles: submit.workProfile === true && submit.restrictedWorkProfiles === true, roleDirectExceptions: submit.roleDirectExceptions === true, taskAllocation: submit.taskAllocation === true,
        taskDomain: submit.taskAllocation === true && submit.taskDomain === true,
        projectDomains: submit.taskAllocation === true && submit.taskDomain === true && submit.projectDomains === true,
        modelRecommendation: submit.taskAllocation === true && submit.modelRecommendation === true };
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
    onStarted: (preparationGuidance?: string) => void,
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
      this.events.onBound(this.agentId);
    } else {
      await this.handoffAtBoundary();
      accepted = await this.runtime.send(this.agentId, request, execution, images);
    }
    this.currentRunId = accepted.runId;
    this.currentRunAgentId = accepted.agentId;
    onStarted(accepted.preparationGuidance);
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
      void this.runOnLane(laneDecision.lane, { text, attachments: [], execution: { ...execution, ...laneDecision.execution, actor: "human" },
        onStarted: submission => this.events.onHumanDecision?.(text, submission) }, true);
      return true;
    }
    if (!this.pendingDecisionCanApprove || this.busy || this.goalControlPending || this.pendingDecisionRunId !== runId) return false;
    const text = approvalMessage(runId, this.pendingDecisionApproval?.request, language);
    const { taskMode, businessMode, inspectionOnly, agentModels, agentPermissions } = this.pendingDecisionExecution ?? {};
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
    const cancelled = () => laneRun ? laneRun.lane.cancelRequested : this.cancelRequested;
    // Observation duration is not an execution deadline. Long-running work remains attached.
    const maxPolls = this.options.maxPolls ?? Number.POSITIVE_INFINITY;
    const interval = this.options.pollIntervalMs ?? 250;
    // While text is streaming, poll faster so previews track the runtime's ~80 ms flushes.
    const streamingInterval = this.options.pollIntervalMs ?? 60;
    // Status is authoritative but costlier than reading new events; check it on a time budget, not per poll.
    const statusIntervalMs = this.options.pollIntervalMs === undefined ? 750 : 0;
    let lastStatusAt = Number.NEGATIVE_INFINITY;
    let cursor = 0;
    let lastCommentary: string | undefined;
    // Activities whose completion event never arrives (e.g. a cancelled compaction) must not keep spinning.
    const openActivities = new Map<string, Parameters<SessionControllerEvents["onActivity"]>[0]>();
    for (let poll = 0; poll < maxPolls; poll += 1) {
      if (this.disposed) return;
      const updates = await this.runtime.updates(agentId, runId, cursor);
      if (this.disposed) return;
      cursor = updates.cursor;
      let streaming = false;
      let pendingDelta: { runId: string; stream: "commentary" | "final"; id: string; text: string } | undefined;
      const flushDelta = () => {
        if (pendingDelta && !cancelled()) this.events.onAssistantDelta?.(pendingDelta);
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
        if (update.kind === "interviewQuestion") {
          this.events.onInterviewQuestion?.(update.question, runId);
        } else if (update.kind === "commentary") {
          if (update.text.trim() && update.text !== lastCommentary) {
            this.events.onAssistantText(update.text, "commentary", runId);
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
        }
      }
      flushDelta();
      if (Date.now() - lastStatusAt >= statusIntervalMs) {
        lastStatusAt = Date.now();
        const status = await this.runtime.status(agentId, runId);
        if (this.disposed) return;
        this.events.onStatusObserved?.(status.status);
        if (TERMINAL_STATES.has(status.status)) {
          const result = await this.runtime.result(agentId, runId);
          if (this.disposed) return;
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
          this.events.onProgress(summary);
          if ((result.status !== "completed" && result.status !== "needs-human-decision") || diagnostic || goalError) {
            const noticeLevel = result.status === "cancelled" && !diagnostic && !goalError ? "cancelled" : "error";
            this.events.onError(joinLocalizedMessages([summary, diagnostic ? `${diagnostic.code}: ${diagnostic.message}` : "", diagnostic?.code === "execution_preflight_failed" ? localize("ui.execution.environment.check.failed.after.the.run.finishes.select.the.required.permissions.and.retry.with.your.next.message") : "", goalError ?? ""]), noticeLevel);
            if (result.status === "cancelled") {
              // The terminal notice already carries the cancellation summary.
              const partialResult = result.text.trim();
              if (!cancelled() && partialResult && partialResult !== summary) {
                const text = localize("ui.preserved.partial.result.completion.unconfirmed.0", partialResult);
                this.events.onAssistantText(text, "final", runId, describeLocalizedMessage(text));
              }
            } else {
              const text = !cancelled() && result.text.trim() ? localize("ui.0.preserved.partial.result.completion.unconfirmed.1", describeLocalizedMessage(summary) ?? summary, result.text.trim()) : summary;
              this.events.onAssistantText(text, "final", runId, describeLocalizedMessage(text));
            }
          } else if (!cancelled()) {
            this.events.onAssistantText(result.text.trim() || summary, "final", runId, result.text.trim() ? undefined : describeLocalizedMessage(summary));
          }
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
          return;
        }
      }
      await delay(streaming ? streamingInterval : interval);
    }
    throw new Error(localize("ui.timed.out.checking.agent.factory.run.status.check.the.run.in.the.runtime.records"));
  }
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
