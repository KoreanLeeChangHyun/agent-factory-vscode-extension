import { randomUUID } from "node:crypto";
import { localize } from "../../common/localization";
import { diagnostics, describeError } from "../../common/diagnostics";
import type { AttachmentReference } from "../../common/types/attachment";
import type { ExecutionOptions, GoalAction } from "../../common/types/agent-runtime";
import type { MessageSubmission } from "../../protocol/messages";
import { batchBoundary } from "./batch";
import { takeQueuedSend, type RoutedSend } from "./queued-withdrawal";
import type { QueueEvents, QueueLane, QueueOptions, QueueRecordEvent, QueueRouteChange, QueueRuntime, QueuedMessage } from "./ports";

// The queue writes under the controller's diagnostics scope, as it did inside the controller.
const log = diagnostics("controller");

/**
 * The primary session's send queue: messages wait while the session works, leave together in compatible batches,
 * stay queued when a dispatch fails before any run took them, wait behind an open decision, and can be withdrawn
 * before dispatch. The session controller extends it and supplies the session state and one batch's dispatch.
 */
export abstract class PrimaryQueue<TItem extends QueuedMessage> {
  protected busy = false;
  protected currentRunId: string | undefined;
  protected currentRunAgentId: string | undefined;
  protected cancelRequested = false;
  protected queueRecoveryTimer?: ReturnType<typeof setTimeout>;
  /** What the primary session is working on, for the context another session receives. */
  protected primaryRequest: { readonly text: string; readonly runId?: string } | undefined;
  protected readonly queuedSends: TItem[] = [];
  /** flexible: an independent message; its target is only the preferred topical owner and any free session may take it. */
  protected readonly routedSends: RoutedSend<TItem>[] = [];
  /** Assignment ends the router's responsibility. Session mailboxes drain independently of the input queue. */
  protected readonly assignedSends: RoutedSend<TItem>[] = [];

  protected abstract agentId: string | undefined;
  protected abstract disposed: boolean;
  protected abstract pendingDecisionRunId: string | undefined;
  protected abstract goalControlPending: boolean;
  protected abstract pendingGoalAction: GoalAction | undefined;
  protected abstract readonly runtime: QueueRuntime;
  protected abstract readonly events: QueueEvents;
  protected abstract readonly options: QueueOptions;
  protected abstract readonly lanes: readonly QueueLane<TItem>[];
  protected abstract readonly receivedAt: ReadonlyMap<string, number>;
  public abstract get running(): boolean;
  public abstract reconnect(): Promise<boolean>;
  protected abstract emitRunning(primary: boolean): void;
  protected abstract clearDecision(): void;
  protected abstract flushCancellation(): Promise<void>;
  protected abstract pollUntilTerminal(agentId: string, runId: string): Promise<void>;
  protected abstract drainRouted(): void;
  protected abstract recordHandoffInputs(items: readonly TItem[]): Promise<string[]>;
  protected abstract traceRoute(execution: ExecutionOptions, change: QueueRouteChange): void;
  protected abstract traceFollow(execution: ExecutionOptions, runId: string | undefined, kind: "answer" | "continue"): void;
  protected abstract record(execution: ExecutionOptions, event: QueueRecordEvent): void;
  /** Dispatch one frozen batch as one run of the primary session; `started` runs when a run took it. */
  protected abstract dispatchBatch(batch: TItem[], started: () => void): Promise<void>;
  /** A batch's dispatch or observation failed: release what waits for this session's binding and mark its run uncertain. */
  protected abstract batchInterrupted(): void;

  public get queueLength(): number { return this.routedSends.length + this.assignedSends.length + this.queuedSends.length + this.lanes.reduce((count, lane) => count + lane.followUps.length, 0); }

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

  /** Observation failure is not a queue pause. Recheck the existing run before taking any unsent input. */
  protected scheduleQueueRecovery(): void {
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

  protected releaseBusyAndDrainQueue(): void {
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

  protected enqueueSend(send: Omit<TItem, "resolve">): Promise<void> {
    log.info("queue.enqueue", { agentId: this.agentId, messageId: send.execution.messageId, deliveryId: send.execution.deliveryId, taskMode: send.execution.taskMode,
      queued: this.queuedSends.length + 1, busy: this.busy, runId: this.currentRunId, pendingDecisionRunId: this.pendingDecisionRunId });
    return new Promise(resolve => {
      const queued = { ...send, handoffId: this.options.handoffExperiment ? randomUUID() : undefined, resolve } as unknown as TItem;
      const handoffRecord = this.options.handoffExperiment ? this.recordHandoffInputs([queued]) : undefined;
      // Preserve the queued original if recording fails; dispatch awaits and
      // reports that failure through the existing retention path.
      void handoffRecord?.catch(() => undefined);
      this.queuedSends.push({ ...queued, handoffRecord });
      this.events.onQueueChanged?.(this.queuedSends.length);
    });
  }

  /**
   * A message for the primary session after routing chose it: it waits behind the session's work, a pending Goal
   * reopen or an unsettled run, and otherwise starts now with whatever is already waiting.
   */
  protected async queueOrDispatch(
    text: string,
    attachments: readonly AttachmentReference[],
    execution: ExecutionOptions,
    onStarted?: (submission: MessageSubmission) => void,
    onFailure?: (error: unknown) => void
  ): Promise<void> {
    const send = { text, attachments, execution, onStarted, onFailure } as Omit<TItem, "resolve">;
    if (this.busy || (this.goalControlPending && this.pendingGoalAction === "reopen")) {
      if (execution.conversationTarget === "current") this.traceFollow(execution, this.currentRunId, "continue");
      return this.enqueueSend(send);
    }
    if (this.goalControlPending) {
      const message = localize("ui.the.previous.goal.control.request.is.still.processing.send.again.after.it.finishes");
      if (onFailure) onFailure(new Error(message));
      else this.events.onError(message);
      if (!this.running) this.emitRunning(false);
      return;
    }
    if ((this.queuedSends.length || this.currentRunId) && !this.pendingDecisionRunId) {
      const queued = this.enqueueSend(send);
      await this.reconnect();
      return queued;
    }
    // A decision answer runs first, in the session whose decision is open.
    this.traceFollow(execution, this.pendingDecisionRunId, "answer");
    await this.sendAndDrainQueue(text, attachments, execution, true, onStarted,
      [{ text, attachments, execution, onStarted, onFailure,
        handoffId: this.options.handoffExperiment ? randomUUID() : undefined } as unknown as TItem]);
  }

  protected async sendAndDrainQueue(
    text: string,
    attachments: readonly AttachmentReference[],
    execution: ExecutionOptions,
    checkActiveRun = true,
    onStarted?: (submission: MessageSubmission) => void,
    initialBatch?: TItem[]
  ): Promise<void> {
    // A decision answer must complete before unrelated pending input is drained.
    let priorityAnswer = Boolean(this.pendingDecisionRunId);
    this.busy = true;
    this.emitRunning(true);
    let next: TItem[] = initialBatch ?? [{ text, attachments, execution, onStarted } as unknown as TItem];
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
        const boundary = batchBoundary(next);
        if (boundary > 0) {
          this.queuedSends.unshift(...next.splice(boundary));
          this.events.onQueueChanged?.(this.queuedSends.length);
        }
        attempted = true;
        log.info("batch.dispatch", { agentId: this.agentId, size: next.length, messageIds: next.map(item => item.execution.messageId), taskMode: next[0]!.execution.taskMode,
          businessMode: next[0]!.execution.businessMode, priorityAnswer, remainingQueued: this.queuedSends.length });
        await this.dispatchBatch(next, () => { started = true; });
        if (!this.pendingDecisionRunId && this.events.onBeforeQueueDrain) await this.events.onBeforeQueueDrain();
      } catch (error) {
        interrupted = true;
        this.batchInterrupted();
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
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
