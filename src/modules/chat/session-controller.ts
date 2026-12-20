import { localize, type LocalizedMessage } from "../../common/localization";
import { runStatus } from "../../common/run-status";
import type { ActivityDetails, MessageSubmission } from "../../protocol/messages";
import type { DecisionApproval, DecisionExecution } from "../decisions/index";
import { followRun, presentEndedRun } from "../chat-runs/index";
import { randomUUID } from "node:crypto";
import type { AttachmentReference } from "../../common/types/attachment";
import type { AgentRuntimeClient, ContextObservation, HandoffStatus } from "../../infrastructure/agent-factory/runtime/client/agent-client";
import type { ConversationCompaction } from "../../infrastructure/agent-factory/runtime/records/types";
import { mergePendingSends, runtimeImages, type PendingSend } from "./pending-sends";
import { diagnostics } from "../../common/diagnostics";
import { ChatOutputPresenter, type ChatOutput, type MessageRoute, type OutputAppend } from "./output-presenter";
import { internalSessionPrimary, type SessionLane, type SessionOptions } from "../conductor/index";

const log = diagnostics("controller");

export { withAttachmentReferences, runtimeImages } from "./pending-sends";
export { delegatedModelGuidance, orchestratorGuidance, orchestratorModeGuidance, taskWorkspaceGuidance, workIsolationUnavailableGuidance } from "./delegation-guidance";
import type { ExecutionOptions, NativeGoal, GoalAction, AccountLimits } from "../../common/types/agent-runtime";
import { modelProvider } from "../composer-settings/index";
import { OwnerLanes, presentedRequest, startedExecution, type DelegationCapabilities } from "../owners/index";
// The session's options, its routing among owner sessions and its owner lanes are modules/conductor and modules/owners.
export { isInternalMainSession } from "../conductor/index";
export type { SessionOptions as SessionControllerOptions } from "../conductor/index";


export interface SessionControllerEvents {
  readonly onRoute?: (route: MessageRoute) => void;
  /** `change` is set when the output differs from the previous revision only by text appended to one run. */
  readonly onOutput?: (output: ChatOutput, change?: OutputAppend) => void;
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
  readonly onPermission?: (event: import("../../common/permission-modes").PermissionEvent, runId: string) => void;
  readonly onTodos?: (todos: { readonly items: readonly import("../../protocol/features/run-review").TodoItem[]; readonly completed: number; readonly total: number }, runId: string) => void;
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

/** Another internal Main session of this chat (modules/conductor `SessionLane`). */
type ConcurrentLane = SessionLane<PendingSend>;

/**
 * A chat's session: its primary session's sends, queue, decisions, goal, stop and reconnection. Routing among the chat's
 * owner sessions is `RoutedSessions` (modules/conductor) and their runs are `OwnerLanes` (modules/owners), which this
 * class extends.
 */
export class ChatSessionController extends OwnerLanes<PendingSend, ConversationCompaction> {
  protected agentId: string | undefined;
  private cancellationInFlight: { agentId: string; runId: string; promise: Promise<void> } | undefined;
  private terminalCancellationRefusal?: { agentId: string; runId: string };
  protected goalControlPending = false;
  protected pendingGoalAction: GoalAction | undefined;
  private worktreeInFlight?: Promise<import("../../common/types/agent-runtime").ConversationWorktree>;
  protected disposed = false;
  private readonly runObservations = new Map<string, {
    cursor: number;
    lastCommentary?: string;
    readonly openActivities: Map<string, Parameters<SessionControllerEvents["onActivity"]>[0]>;
  }>();
  protected readonly output: ChatOutputPresenter;
  private readonly routeProducer = randomUUID();
  private readonly routes = new Map<string, MessageRoute>();


  public constructor(
    protected readonly runtime: AgentRuntimeClient,
    protected readonly events: SessionControllerEvents,
    agentId?: string,
    protected readonly options: SessionOptions = {}
  ) {
    super();
    this.agentId = agentId;
    this.output = new ChatOutputPresenter((value, change) => this.events.onOutput?.(value, change));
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

  /** The webview could not add a streamed delta to the output it holds; it receives that output whole. */
  public republishOutput(outputId: string): void {
    this.output.republish(outputId);
  }

  protected traceRoute(execution: ExecutionOptions, change: Partial<MessageRoute>): void {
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
  protected traceFollow(execution: ExecutionOptions, runId: string | undefined, kind: "answer" | "continue"): void {
    if (runId) this.traceRoute(execution, { follows: runId, followKind: kind });
  }

  /** Compacts the session's conversation, with optional summary instructions (`/compact [instructions]`, design-main-chat 28.3). */
  public compactSession(agentId: string, instructions?: string): Promise<ConversationCompaction> {
    return this.ownerSessions.compact(agentId, () => ({ status: "unsupported" }), () => ({ status: "no-conversation" }), instructions);
  }

  /** The chat's merge of an owner lane's messages into one request with its guidance (OwnerLanes). */
  protected mergeSends(items: readonly PendingSend[], advertised: DelegationCapabilities) {
    return mergePendingSends(items, advertised.workProfile, advertised.failureClass, advertised.taskWorkspaces, advertised.workIsolation, advertised.restrictedWorkProfiles, advertised.roleDirectExceptions, advertised.taskAllocation, advertised.modelRecommendation, advertised.conductorGuidance);
  }

  protected attachmentImages(attachments: readonly AttachmentReference[]) { return runtimeImages(attachments); }


  /**
   * Runs the chat showed unfinished before the host restarted. A run the plugin judges ended (agent snapshot, unit E3)
   * is presented with its recorded end, the only case whose answer is read; a run still going is followed by
   * reconnect/recoverLanes. Other chats' runs are ignored.
   */
  public async reconcileRuns(runs: readonly { readonly agentId: string; readonly runId: string }[]): Promise<void> {
    for (const { agentId, runId } of runs) {
      if (this.disposed || !this.agentId) return;
      if (agentId !== this.agentId && internalSessionPrimary(agentId) !== this.agentId) continue;
      if (this.currentRunId === runId || this.lanes.some(lane => lane.runId === runId)) continue;
      const status = await this.runtime.status(agentId, runId).catch(() => undefined);
      const ended = status && (status.ended ?? runStatus.settled.includes(status.status)) && !this.disposed;
      const result = ended ? await this.runtime.result(agentId, runId).catch(() => undefined) : undefined;
      if (result && !this.disposed) presentEndedRun(this.output, agentId, runId, result);
    }
  }

  public get runId(): string | undefined { return this.currentRunId; }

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

  protected blockedReason(decision: boolean): string | undefined {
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
      this.conversationChanged();
      return result;
    } finally {
      if (this.conversationResetInFlight === operation) this.conversationResetInFlight = undefined;
    }
  }

  /** Why the conversation cannot be rewound now (a run, queued input, a decision), or undefined. */
  public conversationChangeBlocked(): string | undefined { return this.blockedReason(false); }

  /**
   * Forgets what this controller observed of a conversation that was rewound or restored outside a send: a question's
   * checkpoint or its undo (Human 2026-12-08 interview answer 5), or an edited message.
   */
  public conversationChanged(): void {
    this.clearDecision(); this.laneDecision = undefined;
    this.output.clear(); this.routes.clear(); this.recentTurns.splice(0);
    this.topics.clear(); this.historicalOutputs.clear(); this.topicsLoaded = false;
  }

  public async resetConversation(): Promise<{ readonly conversationId: string; readonly startedAt: string }> {
    if (this.conversationResetInFlight) return this.conversationResetInFlight;
    const reset = this.agentId ? this.runtime.resetConversation(this.agentId)
      : Promise.resolve({ conversationId: `conversation-${randomUUID()}`, startedAt: new Date().toISOString() });
    this.conversationResetInFlight = reset;
    try {
      const result = await reset;
      if (this.options.router) {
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
      if (this.options.router) await this.restoreTopics();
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
      this.restoreDecision(pending);
      this.releaseBusyAndDrainQueue();
      return this.lanes.some(lane => lane.busy);
    } catch (error) {
      this.busy = false;
      this.emitRunning(false);
      this.scheduleQueueRecovery();
      throw error;
    }
  }

  protected async followExistingRun(agentId: string, runId: string): Promise<void> {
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
        return this.sendOnProvider(wanted, primary, { text, attachments, execution, onStarted, onFailure });
      }
    }
    // The plugin routes a session-tab, "+" or distributed message (unit E8); without its router every message stays here.
    const routed = Boolean(this.options.router && !execution.intentAnswer && ((execution.sessionTarget || execution.newSession) && this.agentId
      || this.distributable(execution) && (this.agentId || this.busy)));
    const workflow = execution.businessMode && execution.businessMode !== "normal" ? { businessMode: execution.businessMode } : {};
    const skipped = !this.options.router ? "unavailable" : !this.agentId && !this.busy ? "first-message" : "fixed-target";
    // A message sent again (the Human's retry) starts a new attempt: an earlier attempt's failure no longer describes it.
    const attempt = { sessionStatus: undefined, sessionError: undefined, startFailure: undefined, explanation: undefined };
    this.traceRoute(execution, routed ? { status: "waiting", request: text, ...workflow, ...attempt } : { status: "skipped", request: text, ...workflow, ...attempt, reason: skipped });
    if (routed) return this.routeMessage({ text, attachments, execution, onStarted, onFailure });
    // The owner window hides this chat's first owner: a new message of the Human never falls through to it. Its own work
    // (an answer to its question, a background report, a Verification result, Main's own message, its provider move) still does.
    const ownWork = Boolean(execution.intentAnswer || execution.deliveryId || execution.verifiedWorkRunId || execution.actor === "main" || execution.ownerWork);
    // The plugin places it on a shown owner, or refuses a Goal or document message that runs only on the first owner.
    if (this.options.router && this.options.conductorChat === true && !ownWork && this.agentId && !this.primaryAssignable()) {
      return this.routeMessage({ text, attachments, execution, onStarted, onFailure });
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
    return this.queueOrDispatch(text, attachments, execution, onStarted, onFailure);
  }

  /** One batch of the primary queue as one run of the primary session. */
  protected async dispatchBatch(next: PendingSend[], started: () => void, dispatchId?: string): Promise<void> {
    const advertised = await this.delegationCapabilities(next[0]!.execution);
    const owner = this.agentId;
    const merged = mergePendingSends(owner ? next.map(item => ({ ...item, execution: this.withSessionHelpers(owner, item.execution) })) : next, advertised.workProfile, advertised.failureClass, advertised.taskWorkspaces, advertised.workIsolation, advertised.restrictedWorkProfiles, advertised.roleDirectExceptions, advertised.taskAllocation, advertised.modelRecommendation, advertised.conductorGuidance);
    if (next.length > 1) this.events.onProgress(localize("ui.submitting.0.queued.messages.as.one.request.task.mode.model.and.reasoning.use.the.first.message.settings.permissions.use.their.common.allowed.scope", next.length));
    // An older runtime rejects the unknown flag; the guidance then reports the limitation instead.
    const { workIsolation, ...withoutIsolation } = merged.execution;
    // A ledger batch is sent under the ledger's dispatch identity, so the plugin sees which run took it.
    const execution = { ...(advertised.workIsolation && workIsolation !== undefined ? { ...withoutIsolation, workIsolation } : withoutIsolation),
      ...(dispatchId ? { composerDispatchId: dispatchId } : {}) };
    const handoffIds = await this.recordHandoffInputs(next);
    this.primaryRequest = { text: next.map(presentedRequest).join("\n\n") };
    await this.sendOne(merged.text, merged.attachments, execution, (preparationGuidance, startedWith) => {
      started();
      this.primaryRequest = { text: this.primaryRequest?.text ?? "", runId: this.currentRunId };
      this.output.start(this.currentRunAgentId!, this.currentRunId!, this.primaryRequest.text,
        next.flatMap(item => item.execution.messageId ? [item.execution.messageId] : []), startedExecution(execution, startedWith));
      this.noteTopic(this.currentRunAgentId!, "user", this.primaryRequest.text, this.currentRunId);
      for (const item of next) if (!item.execution.deliveryId) this.remember("human", item.text);
      next.forEach((item, index) => {
        const submission = merged.submissions[index]!;
        item.onStarted?.({ ...submission, runId: this.currentRunId, acceptedAt: new Date().toISOString(), guidance: (submission.guidance ?? "") + (preparationGuidance ?? "") });
      });
    }, handoffIds);
  }

  protected batchInterrupted(): void {
    if (!this.agentId) for (const ready of this.bindingWaiters) ready();
    if (this.currentRunId) this.output.uncertain(this.currentRunId);
  }

  protected async recordHandoffInputs(items: readonly PendingSend[]): Promise<string[]> {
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
      this.dispatchHandedOver = true;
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

  protected async flushCancellation(): Promise<void> {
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

  protected async pollUntilTerminal(agentId: string, runId: string, laneRun?: { readonly lane: ConcurrentLane; readonly execution: DecisionExecution }): Promise<void> {
    // Following a run is the chat-runs module's (unit E3); the session keeps its stop, topics and decisions.
    await followRun({
      runtime: this.runtime, events: this.events, output: this.output, options: this.options, agentId: this.agentId,
      observations: this.runObservations, disposed: () => this.disposed,
      cancelled: () => laneRun ? laneRun.lane.cancelRequested : this.cancelRequested,
      takeTerminalRefusal: (refusedAgent, refusedRun) => {
        if (this.terminalCancellationRefusal?.agentId !== refusedAgent || this.terminalCancellationRefusal.runId !== refusedRun) return false;
        this.terminalCancellationRefusal = undefined;
        return true;
      },
      clearCancellation: () => { if (laneRun) laneRun.lane.cancelRequested = false; else this.cancelRequested = false; },
      noteTopic: (topicAgent, text, topicRun) => this.noteTopic(topicAgent, "assistant", text, topicRun), remember: text => this.remember("assistant", text),
      decisionEnded: run => this.decisionEnded({ ...run, ...(laneRun ? { lane: laneRun } : {}) })
    }, agentId, runId);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
