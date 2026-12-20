/**
 * A chat's owner sessions as runs (refactoring unit 30, lane 6: moved from the chat's session controller without
 * changing behaviour). Each owner session the plugin routes a message to (`modules/conductor` `session-routing.ts`) runs
 * here as a lane of the chat: its run starts on the session's own model and provider, with the owner's helper models,
 * the concurrent-session context and the index of the chat's unfinished delegated work; it is followed until it ends;
 * its follow-ups continue in it; and runs it still had before a restart are followed again. The owner sessions' "+",
 * stop, reset and compact are `owner-sessions.ts`.
 *
 * The runtime is a structural port the runtime client satisfies; the chat's merge of messages into one request and its
 * attachment images stay with the chat (`mergeSends`, `attachmentImages`).
 */
import { diagnostics } from "../../common/diagnostics";
import { localize } from "../../common/localization";
import { runStatus } from "../../common/run-status";
import type { AttachmentReference } from "../../common/types/attachment";
import { wasRefusedBeforeSend, type ExecutionCapabilities, type ExecutionOptions } from "../../common/types/agent-runtime";
import type { MessageSubmission } from "../../protocol/messages";
import { errorCode, failedStart } from "../chat-queue/index";
import { modelProvider } from "../composer-settings/index";
import { internalSessionPrimary, RoutedSessions, type LaneSend, type RoutedItem, type RoutingRuntime, type SessionLane } from "../conductor/index";
import type { DecisionExecution } from "../decisions/index";
import { OwnerSessions } from "./owner-sessions";

// Lanes write under the controller's diagnostics scope, as they did inside the controller.
const log = diagnostics("controller");

/** What the installed runtime advertises: it accepts `--work-profile` (an older one rejects the unknown flag) and reports `failureClass`. */
export interface DelegationCapabilities {
  readonly workProfile: boolean; readonly failureClass: boolean; readonly taskWorkspaces: boolean; readonly workIsolation: boolean;
  readonly restrictedWorkProfiles: boolean; readonly roleDirectExceptions: boolean; readonly taskAllocation: boolean;
  readonly modelRecommendation: boolean; readonly conductorGuidance: boolean;
}

/** Messages merged into one request: its text, attachments and settings, and each message's own submission. */
export interface MergedSends {
  readonly text: string;
  readonly attachments: readonly AttachmentReference[];
  readonly execution: ExecutionOptions;
  readonly submissions: readonly MessageSubmission[];
}

export interface LaneImage {
  readonly path: string;
  readonly mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
}

interface LaneAcceptance {
  readonly preparationGuidance?: string;
  readonly agentId: string;
  readonly runId: string;
}

/** A delegated run of one of the chat's sessions, as the background workflow index names it. */
interface BackgroundChild {
  readonly agentId: string;
  readonly runId?: string;
  readonly parentRunId?: string;
  readonly role: string;
  readonly status: string;
  readonly taskMode?: string;
  readonly workProfile?: string;
  readonly updatedAt?: string;
  readonly dispatchedAt?: string;
  readonly verifiedWorkRunId?: string;
  readonly currentConversation?: boolean;
  readonly taskBinding?: Record<string, unknown>;
}

/** The runtime capabilities the lanes use besides routing's: dispatch, stop, reset, compaction and delegated runs. */
export interface LaneRuntime<TCompaction> extends RoutingRuntime {
  capabilities(agentId?: string, model?: string): Promise<{ readonly submit: ExecutionCapabilities }>;
  submit(agentId: string, message: string, execution: ExecutionOptions, images?: readonly LaneImage[]): Promise<LaneAcceptance>;
  send(agentId: string, message: string, execution: ExecutionOptions, images?: readonly LaneImage[]): Promise<LaneAcceptance>;
  cancel(agentId: string, runId: string): Promise<void>;
  resetConversation(agentId: string): Promise<{ readonly conversationId: string; readonly startedAt: string }>;
  compactConversation?(agentId: string, instructions?: string): Promise<TCompaction>;
  listChildSessions?(mainAgentId: string): Promise<readonly BackgroundChild[]>;
}

export abstract class OwnerLanes<TItem extends RoutedItem, TCompaction extends { readonly status: string }> extends RoutedSessions<TItem> {
  /** Provider of each Main session of this chat, learned when it was created or read once from the runtime. */
  protected readonly sessionProviders = new Map<string, string>();

  protected abstract override readonly runtime: LaneRuntime<TCompaction>;
  protected abstract override pollUntilTerminal(agentId: string, runId: string,
    laneRun?: { readonly lane: SessionLane<TItem>; readonly execution: DecisionExecution }): Promise<void>;
  /** The chat's merge of messages into one request with its guidance (modules/chat `mergePendingSends`). */
  protected abstract mergeSends(items: readonly TItem[], advertised: DelegationCapabilities): MergedSends;
  /** The runtime images of a request's attachments (modules/chat `runtimeImages`). */
  protected abstract attachmentImages(attachments: readonly AttachmentReference[]): LaneImage[];

  protected async providerOf(agentId: string): Promise<string | undefined> {
    const known = this.sessionProviders.get(agentId);
    if (known || !this.options.sessionProvider) return known;
    const provider = await this.options.sessionProvider(agentId).catch(() => undefined);
    if (provider) this.sessionProviders.set(agentId, provider);
    return provider;
  }

  /**
   * The message selects another provider: it goes to this chat's session on that provider, the one
   * that dispatched a reported workflow first, else an idle one, else a new one. It joins that session's turns in order.
   */
  protected async sendOnProvider(provider: string, from: string, item: TItem): Promise<void> {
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
    if (!lane.busy && !lane.uncertain) return this.runOnLane(lane, item, false);
    const target = lane;
    return new Promise<void>(resolve => {
      target.followUps.push({ ...item, resolve });
      this.events.onQueueChanged?.(this.queueLength);
    });
  }

  /** A message another session may answer now: an independent, ordinary message while the primary session works. */
  protected laneEligible(execution: ExecutionOptions): boolean {
    return Boolean(this.agentId) && this.distributable(execution);
  }

  /** A message the chat may give to any of its sessions; the plugin's routing chooses which. */
  protected distributable(execution: ExecutionOptions): boolean {
    // Explicit sources must pass through the runtime's revision checks and evidence ledger.
    return !execution.documentContext && this.distributed(execution) &&
      this.sessionLimit > 1 && !this.options.handoffExperiment &&
      // A conductor chat's sessions each own their work, so its messages always pass the distributor queue; "continue
      // the current request" sent "5번에 …" during A04's turn to A04 (Human report 2026-11-09).
      (execution.conversationTarget !== "current" || this.options.conductorChat === true) && !execution.intentAnswer && !execution.deliveryId && execution.goalMode !== true &&
      !execution.verifiedWorkRunId && execution.actor !== "main";
  }

  /** The next internal session identity (modules/owners OwnerSessions). */
  private nextLaneId(): string { return this.ownerSessions.nextId(); }

  protected acquireLane(): SessionLane<TItem> | undefined {
    const idle = this.lanes.find(lane => !lane.busy && this.assignable(lane.agentId) && !this.ownerSessions.resetting(lane.agentId) && !this.taking.has(lane.agentId));
    if (idle) return idle;
    if (!this.canAddSession()) return undefined;
    // Closed sessions hold no turn, so they do not count against the concurrent sessions.
    if (!this.agentId || this.lanes.filter(lane => !this.closed(lane.agentId)).length >= this.sessionLimit - 1) return undefined;
    const lane: SessionLane<TItem> = { agentId: this.nextLaneId(), created: false, busy: false, cancelRequested: false, followUps: [] };
    this.lanes.push(lane);
    return lane;
  }

  /** The owner sessions' lanes and their own operations: "+", stop, reset and compact (modules/owners, unit E9). */
  public addSession(): string | undefined { return this.ownerSessions.add(); }
  public forgetSession(agentId: string): void { this.ownerSessions.forget(agentId); }
  public sessionRunning(agentId: string): boolean { return this.ownerSessions.running(agentId); }
  /** In a turn now: a "@전체" mention reaches such an owner between its tool calls (Human 2026-11-16). */
  public sessionInTurn(agentId: string): boolean { return this.assignable(agentId) && this.ownerSessions.active(agentId); }
  public stopSession(agentId: string): Promise<void> { return this.ownerSessions.stop(agentId); }
  public resetSession(agentId: string): Promise<{ readonly conversationId: string; readonly startedAt: string } | undefined> { return this.ownerSessions.reset(agentId); }
  public sessionCompacting(agentId: string): boolean { return this.ownerSessions.compacting(agentId); }

  protected readonly ownerSessions = new OwnerSessions<SessionLane<TItem>, TCompaction>({
    lanes: this.lanes, primary: () => this.agentId, conductorChat: () => this.options.conductorChat === true,
    primaryBusy: () => this.busy || Boolean(this.currentRunId), primaryRunId: () => this.currentRunId,
    stopPrimary: async () => { this.cancelRequested = true; await this.flushCancellation(); },
    closed: agentId => this.closed(agentId), numbered: agentId => Boolean(this.options.sessionIdentity?.(agentId)?.number),
    conversationBusy: () => Boolean(this.conversationResetInFlight), disposed: () => this.disposed,
    nextIdle: () => new Promise<void>(resolve => { const done = () => { this.idleWaiters.delete(done); resolve(); }; this.idleWaiters.add(done); }),
    topicsSettled: async () => { await this.topicsLoading?.catch(() => undefined); }, forgetTopics: agentId => { this.topics.delete(agentId); },
    cancel: (agentId, runId) => this.runtime.cancel(agentId, runId), resetConversation: agentId => this.runtime.resetConversation(agentId),
    canCompact: () => Boolean(this.runtime.compactConversation), compactConversation: (agentId, instructions) => this.runtime.compactConversation!(agentId, instructions),
    resume: agentId => {
      const current = this.lanes.find(value => value.agentId === agentId);
      const followUp = current && !current.busy && !current.uncertain ? current.followUps.shift() : undefined;
      if (current && followUp) { this.events.onQueueChanged?.(this.queueLength); void this.runOnLane(current, followUp, true); }
      this.sessionFreed();
    },
    newLane: agentId => ({ agentId, created: false, busy: false, cancelRequested: false, followUps: [] })
  });

  protected async laneContext(lane: SessionLane<TItem>, execution: ExecutionOptions): Promise<string> {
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
  protected async ensureProvider(agentId: string, execution: ExecutionOptions, chosen = false): Promise<ExecutionOptions> {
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
   * cannot move back drops the choice, as the plugin moves an assignment whose session cannot take it.
   */
  protected withSessionModel(agentId: string, execution: ExecutionOptions): ExecutionOptions {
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
  protected withSessionHelpers(agentId: string, execution: ExecutionOptions): ExecutionOptions {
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

  /**
   * Run one independent message, or one ledger batch with its dispatch identity, on another session of this chat; the
   * primary session keeps working undisturbed.
   */
  protected async runOnLane(lane: SessionLane<TItem>, sent: LaneSend<TItem>, decisionAnswer = false, dispatchId?: string): Promise<void> {
    lane.busy = true;
    lane.cancelRequested = false;
    this.emitRunning(this.busy);
    let items = Array.isArray(sent) ? [...sent] as TItem[] : [sent as TItem];
    const first = () => items[0]!;
    let started = false;
    let handedOver = false;
    try {
      items = items.map(item => ({ ...item, execution: this.withSessionHelpers(lane.agentId, item.execution) }));
      const advertised = await this.delegationCapabilities(first().execution);
      const merged = this.mergeSends(items, advertised);
      const { workIsolation, ...withoutIsolation } = merged.execution;
      // A ledger batch is sent under the ledger's dispatch identity, so the plugin sees which run took it.
      let execution = this.withSessionModel(lane.agentId, {
        ...(advertised.workIsolation && workIsolation !== undefined ? { ...withoutIsolation, workIsolation } : withoutIsolation),
        ...(dispatchId ? { composerDispatchId: dispatchId } : {}) });
      const request = merged.text + (decisionAnswer ? "" : await this.laneContext(lane, execution))
        + (await this.backgroundWorkflowStatus([this.agentId!, ...this.lanes.filter(other => other.created).map(other => other.agentId)], execution));
      const images = this.attachmentImages(merged.attachments);
      let accepted: LaneAcceptance;
      handedOver = true;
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
        handedOver = false;
        execution = await this.ensureProvider(lane.agentId, execution);
        handedOver = true;
        accepted = await this.runtime.send(lane.agentId, request, execution, images);
      }
      lane.runId = accepted.runId;
      if (execution.model) this.sessionProviders.set(lane.agentId, modelProvider(execution.model));
      const presented = items.map(presentedRequest).join("\n\n");
      // The run is recorded with the model it started on (the owner's own), not the composer's.
      this.output.start(lane.agentId, accepted.runId, presented, items.flatMap(item => item.execution.messageId ? [item.execution.messageId] : []),
        startedExecution(first().execution, execution));
      this.noteTopic(lane.agentId, "user", presented, accepted.runId);
      started = true;
      for (const item of items) if (!item.execution.deliveryId) this.remember("human", item.text);
      items.forEach((item, index) => {
        const submission = merged.submissions[index]!;
        item.onStarted?.({ ...submission, runId: accepted.runId, acceptedAt: new Date().toISOString(), guidance: (submission.guidance ?? "") + (accepted.preparationGuidance ?? "") });
      });
      if (lane.cancelRequested) await this.runtime.cancel(lane.agentId, accepted.runId).catch(() => undefined);
      const { inspectionOnly, businessMode, taskMode, agentModels, agentPermissions } = execution;
      await this.pollUntilTerminal(lane.agentId, accepted.runId, { lane, execution: { inspectionOnly, businessMode, taskMode, agentModels, agentPermissions } });
    } catch (error) {
      if (this.options.router && started) lane.uncertain = true;
      // A batch refused before `exec.py send` took it: the ledger records the start failure (the plugin records a refusal
      // of the send itself).
      if (dispatchId && !started && (!handedOver || wasRefusedBeforeSend(error))) {
        await this.queueLedger()?.startFailed(lane.agentId, dispatchId, errorCode(error), errorMessage(error))
          .catch(failure => log.warn("queue.ledger.start-failed.unrecorded", { dispatchId, error: errorMessage(failure) }));
      }
      // Before acceptance the chosen session never took the message: it failed and does not wait in that session
      // (observed 2026-11-30, message 3758e2d1: A03's provider move failed and the owner window kept it as "대기 1").
      for (const item of items) this.traceRoute(item.execution, started ? { sessionStatus: "unknown", sessionError: errorMessage(error) } : failedStart(error));
      if (lane.runId) this.output.uncertain(lane.runId);
      const failing = started ? [] : items.filter(item => item.onFailure);
      for (const item of failing) item.onFailure!(error);
      if (!failing.length && !this.disposed) this.events.onError(errorMessage(error));
    } finally {
      lane.busy = false;
      if (!lane.uncertain) lane.runId = undefined;
      lane.cancelRequested = false;
      for (const item of items) item.resolve?.();
      if (!this.disposed) {
        // A follow-up to this session's request continues here, before the session takes other work.
        // A session whose conversation is being replaced continues its follow-ups after the reset.
        const followUp = lane.uncertain || this.ownerSessions.resetting(lane.agentId) ? undefined : lane.followUps.shift();
        if (followUp) { this.events.onQueueChanged?.(this.queueLength); void this.runOnLane(lane, followUp, true); }
        else { this.emitRunning(this.busy); this.drainToLane(); }
        this.sessionFreed();
        if (lane.uncertain) this.scheduleQueueRecovery();
      }
    }
  }

  /**
   * A freed session takes the oldest waiting independent message; messages for the running request keep waiting. It leaves
   * the first session's ledger first (`handOff`); a batch that takes it meanwhile still finds it, and the session stays idle.
   */
  protected drainToLane(): void {
    const item = this.busy && !this.pendingDecisionRunId ? this.queuedSends.find(value => !this.leaving.has(value) && this.laneEligible(value.execution)) : undefined;
    const lane = item && this.acquireLane();
    if (!item || !lane) return;
    this.taking.add(lane.agentId);
    this.handOff(item, () => this.taking.delete(lane.agentId), taken => void this.runOnLane(lane, taken));
  }

  /** This chat's internal session named by a delivery; one the controller has not seen yet already exists. */
  protected deliveryLane(agentId: string | undefined): SessionLane<TItem> | undefined {
    if (!agentId || !this.agentId || agentId === this.agentId || internalSessionPrimary(agentId) !== this.agentId) return undefined;
    let lane = this.lanes.find(candidate => candidate.agentId === agentId);
    // A session added with "+" and never run has no runtime session yet; its first message creates it.
    if (!lane) { lane = { agentId, created: this.options.sessionStarted?.(agentId) !== false, busy: false, cancelRequested: false, followUps: [] }; this.lanes.push(lane); }
    return lane;
  }

  /** After a restart, follow runs other sessions of this chat still have, under their stable derived IDs. */
  protected async recoverLanes(): Promise<void> {
    if (!this.agentId || !this.runtime.activeRun) return;
    const ids = this.options.router ? this.lanes.map(lane => lane.agentId)
      : Array.from({ length: Math.max(0, (this.options.maxSessions ?? 1) - 1) }, (_, index) => `${this.agentId}-c${index + 1}`);
    for (const agentId of ids) {
      let lane = this.lanes.find(candidate => candidate.agentId === agentId);
      if (lane?.busy) continue;
      if (this.options.router && lane && !lane.created && !lane.runId) continue;
      const active = lane?.uncertain && lane.runId ? { agentId, runId: lane.runId }
        : this.options.router ? await this.runtime.activeRun(agentId) : await this.runtime.activeRun(agentId).catch(() => undefined);
      if (!active || this.disposed) continue;
      if (!lane) { lane = { agentId, created: true, busy: false, cancelRequested: false, followUps: [] }; this.lanes.push(lane); }
      if (this.options.router) await this.restoreActiveTopic(agentId, active.runId);
      lane.created = true;
      lane.busy = true;
      lane.uncertain = false;
      lane.runId = active.runId;
      this.emitRunning(this.busy);
      const owned = lane;
      void this.pollUntilTerminal(agentId, active.runId, { lane: owned, execution: {} })
        .catch(error => { if (!this.disposed) { owned.uncertain = Boolean(this.options.router); this.output.uncertain(active.runId); this.events.onError(errorMessage(error)); } })
        .finally(() => {
          owned.busy = false;
          if (!owned.uncertain) owned.runId = undefined;
          if (!this.disposed) { this.emitRunning(this.busy); this.drainToLane(); this.sessionFreed(); if (owned.uncertain) this.scheduleQueueRecovery(); }
        });
    }
  }

  /** The running request the Human sees: the primary session's, else the other session that is working. */
  protected runningLane(): SessionLane<TItem> | undefined {
    return this.busy ? undefined : this.lanes.find(lane => lane.busy);
  }

  /** Unfinished delegated work of this chat's sessions; an index for the model, not a contract. */
  protected async backgroundWorkflowStatus(agentIds: readonly string[], execution: ExecutionOptions): Promise<string> {
    // A direct session knows the helpers it started from its own conversation; only distributed turns need the index.
    if (!this.distributed(execution) || !this.runtime.listChildSessions || execution.deliveryId || !agentIds.length) return "";

      try {
        // Completed results have their own durable notification. Reattaching them
        // to every Human message turns historical results into repeated reports.
        const children = (await Promise.all(agentIds.map(id => this.runtime.listChildSessions!(id)))).flat().filter(child =>
          child.currentConversation !== false &&
          (!runStatus.settled.includes(child.status) || child.status === "needs-human-decision"));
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
  protected async delegationCapabilities(execution: ExecutionOptions): Promise<DelegationCapabilities> {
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
}

/**
 * A run's request as the chat shows it and the routers and concurrent sessions read it. A delivered background report is
 * the runtime's notification (its JSON record and instructions), not the Human's words (observed 2026-10-18: it showed
 * in full as the running answer's request title), so it reads as a short label.
 */
export function presentedRequest(item: { readonly text: string; readonly execution: ExecutionOptions }): string {
  return item.execution.deliveryId ? localize("output.deliveryRequest") : item.text;
}

/**
 * The settings a run is recorded with: the message's own, with the model and reasoning effort the run actually started
 * on (an owner's own model, or none when the session runs on its stored model). Without them the message's stay.
 */
export function startedExecution(execution: ExecutionOptions, startedWith: ExecutionOptions | undefined): ExecutionOptions {
  if (!startedWith) return execution;
  const { model: _model, reasoningEffort: _effort, ...rest } = execution;
  return { ...rest, ...(startedWith.model ? { model: startedWith.model } : {}), ...(startedWith.reasoningEffort ? { reasoningEffort: startedWith.reasoningEffort } : {}) };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
