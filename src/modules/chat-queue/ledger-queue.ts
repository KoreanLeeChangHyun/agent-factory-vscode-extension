import { randomUUID } from "node:crypto";
import { localize } from "../../common/localization";
import { diagnostics, describeError } from "../../common/diagnostics";
import type { AttachmentReference } from "../../common/types/attachment";
import type { ExecutionOptions, GoalAction } from "../../common/types/agent-runtime";
import type { MessageSubmission } from "../../protocol/messages";
import { inputDispatchId, LedgerRefusal, pluginLedger, type LedgerItem, type QueueLedger } from "./ledger";
import { takeQueuedSend, type RoutedSend } from "./queued-withdrawal";
import type { QueueEvents, QueueLane, QueueOptions, QueueRecordEvent, QueueRouteChange, QueueRuntime, QueuedMessage } from "./ports";

// The queue writes under the controller's diagnostics scope, as it did inside the controller.
const log = diagnostics("controller");

/** A waiting input of this window and its record in the plugin ledger, when it has one. */
type Waiting<TItem> = TItem & { ledger?: { readonly id: string; readonly recorded: Promise<boolean> } };

/**
 * The primary session's inputs on their way to a run (refactoring unit E11, replacing E1's `PrimaryQueue`). The plugin
 * queue ledger (unit P10) decides what the host used to decide here: which waiting inputs leave together, whether they
 * are held, whether one may still be withdrawn and which batch failed to start. This class delivers: it records each
 * Human input in the ledger, takes the batch the ledger gives when the session is free, sends it as one run with the
 * batch's dispatch identity and calls each input's callbacks. Engine deliveries keep their own dispatch identity and go
 * alone, in order (units E7 and E9 connect them to the ledger); a runtime without a ledger sends each input alone.
 */
export abstract class LedgerQueue<TItem extends QueuedMessage> {
  protected busy = false;
  protected currentRunId: string | undefined;
  protected currentRunAgentId: string | undefined;
  protected cancelRequested = false;
  protected queueRecoveryTimer?: ReturnType<typeof setTimeout>;
  /** What the primary session is working on, for the context another session receives. */
  protected primaryRequest: { readonly text: string; readonly runId?: string } | undefined;
  /** This window's inputs waiting for the primary session, in arrival order (the ledger holds their record). */
  protected readonly queuedSends: TItem[] = [];
  /** flexible: an independent message; its target is only the preferred topical owner and any free session may take it. */
  protected readonly routedSends: RoutedSend<TItem>[] = [];
  /** Assignment ends the router's responsibility. Session mailboxes drain independently of the input queue. */
  protected readonly assignedSends: RoutedSend<TItem>[] = [];
  /** Set by the session right before it hands a batch to `exec.py`, which then records its own refusal. */
  protected dispatchHandedOver = false;
  private pluginLedger?: QueueLedger;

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
  /** Dispatch one batch as one run of the primary session; `started` runs when a run took it. */
  protected abstract dispatchBatch(batch: TItem[], started: () => void, dispatchId?: string): Promise<void>;
  /** A batch's dispatch or observation failed: release what waits for this session's binding and mark its run uncertain. */
  protected abstract batchInterrupted(): void;

  public get queueLength(): number { return this.routedSends.length + this.assignedSends.length + this.queuedSends.length + this.lanes.reduce((count, lane) => count + lane.followUps.length, 0); }

  /** The ledger this input waits in: a Human input of a bound primary session whose runtime has the ledger. */
  private ledgerFor(item: TItem | undefined): QueueLedger | undefined {
    return item && this.agentId && !item.execution.deliveryId ? this.ledger() : undefined;
  }

  /** The runtime's queue ledger: given, or reached through its `conductor_queue.py` command. */
  private ledger(): QueueLedger | undefined {
    const given = this.runtime.queueLedger, command = this.runtime.queueCommand;
    if (typeof given?.take === "function") return given;
    return typeof command === "function" ? this.pluginLedger ??= pluginLedger(args => command.call(this.runtime, args)) : undefined;
  }

  /** Records the input in the ledger once; false when it could not be recorded (it then leaves alone, as before). */
  private recorded(item: Waiting<TItem>): Promise<boolean> {
    const ledger = this.ledgerFor(item);
    if (!ledger) return Promise.resolve(false);
    if (!item.ledger) {
      const id = inputDispatchId(item.execution.messageId, randomUUID());
      const agentId = this.agentId!;
      const recorded = ledger.enqueue(agentId, { dispatchId: id, ...(item.execution.messageId ? { messageId: item.execution.messageId } : {}),
        text: item.text, attachments: item.attachments, execution: item.execution }).then(() => true, error => {
        log.warn("queue.ledger.enqueue.failed", { agentId, messageId: item.execution.messageId, error: describeError(error) });
        return false;
      });
      item.ledger = { id, recorded };
    }
    return item.ledger.recorded;
  }

  /**
   * Withdraw one message that is still waiting, before it is dispatched. The ledger judges an input it holds: one already
   * taken into a batch is reported as not removed; nothing is cancelled or relabelled.
   */
  public async removeQueued(messageId: string): Promise<boolean> {
    const waiting = this.queuedSends.find(item => item.execution.messageId === messageId) as Waiting<TItem> | undefined;
    const ledger = this.ledgerFor(waiting);
    if (waiting && ledger && await this.recorded(waiting)) {
      try { await ledger.withdraw(this.agentId!, waiting.ledger!.id); }
      catch (error) {
        log.info("queue.withdraw.refused", { agentId: this.agentId, messageId, reason: error instanceof LedgerRefusal ? error.code : describeError(error) });
        return false;
      }
    }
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
    const first = this.pendingDecisionRunId ? undefined : this.queuedSends[0];
    if (first && !this.disposed) {
      void this.sendAndDrainQueue(first.text, first.attachments, first.execution, false, undefined, []);
    } else if (!this.disposed) {
      this.emitRunning(false);
    } else {
      for (const item of this.queuedSends.splice(0)) item.resolve?.();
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
      const waiting = { ...queued, handoffRecord } as TItem;
      this.queuedSends.push(waiting);
      void this.recorded(waiting);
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

  /**
   * The next batch: the ledger's for this window's Human inputs (waiting ones are recorded first), else the first input
   * alone. Inputs the ledger does not give stay waiting; `hold` says why nothing left.
   */
  private async nextBatch(next: TItem[], priorityAnswer: boolean, answer: boolean): Promise<{ readonly batch: TItem[]; readonly dispatchId?: string; readonly hold?: string }> {
    const ledger = this.ledgerFor(next[0] ?? this.queuedSends[0]);
    const waiting = priorityAnswer ? next : [...next, ...this.queuedSends.filter(item => !next.includes(item))];
    if (ledger && (await Promise.all(waiting.map(item => this.recorded(item)))).every(Boolean)) {
      for (const item of [...next].reverse()) if (!this.queuedSends.includes(item)) this.queuedSends.unshift(item);
      const taken = await ledger.take(this.agentId!, answer);
      const batch = taken.items.map(entry => this.carrier(entry));
      if (batch.length) this.events.onQueueChanged?.(this.queuedSends.length);
      return { batch, ...(taken.dispatchId ? { dispatchId: taken.dispatchId } : {}), ...(taken.hold ? { hold: taken.hold } : {}) };
    }
    // Without the ledger each input leaves alone; an engine delivery always does.
    const before = this.queuedSends.length;
    if (!priorityAnswer && !next.length && this.queuedSends.length) next.push(this.queuedSends.shift()!);
    if (next.length > 1) this.queuedSends.unshift(...next.splice(1));
    if (this.queuedSends.length !== before) this.events.onQueueChanged?.(this.queuedSends.length);
    return { batch: next };
  }

  /** This window's waiting input the ledger gave, or the ledger's record of an input another window or host left. */
  private carrier(entry: LedgerItem): TItem {
    const index = this.queuedSends.findIndex(item => (item as Waiting<TItem>).ledger?.id === entry.id);
    if (index >= 0) return this.queuedSends.splice(index, 1)[0]!;
    log.info("queue.ledger.adopted", { agentId: this.agentId, id: entry.id, messageId: entry.messageId });
    return { text: entry.text, attachments: entry.attachments, execution: entry.execution,
      ledger: { id: entry.id, recorded: Promise.resolve(true) } } as unknown as TItem;
  }

  protected async sendAndDrainQueue(
    text: string,
    attachments: readonly AttachmentReference[],
    execution: ExecutionOptions,
    checkActiveRun = true,
    onStarted?: (submission: MessageSubmission) => void,
    initialBatch?: TItem[],
    answer = false
  ): Promise<void> {
    // A decision answer must complete before unrelated pending input is drained.
    let priorityAnswer = Boolean(this.pendingDecisionRunId) && !answer;
    this.busy = true;
    this.emitRunning(true);
    let next: TItem[] = initialBatch ?? [{ text, attachments, execution, onStarted } as unknown as TItem];
    // Recorded at once, so the ledger keeps the inputs in the order they arrived.
    for (const item of next) void this.recorded(item);
    const retainedCompletions: Promise<void>[] = [];
    let interrupted = false;
    let held: string | undefined;
    while ((next.length || this.queuedSends.length) && !this.disposed) {
      let started = false;
      let attempted = false;
      let dispatchId: string | undefined;
      this.clearDecision();
      this.cancelRequested = false;
      this.dispatchHandedOver = false;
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
        // Arrivals during acceptance/polling belong to the next batch; the ledger freezes this one now.
        const taken = await this.nextBatch(next, priorityAnswer, answer);
        next = taken.batch;
        dispatchId = taken.dispatchId;
        if (!next.length) { held = taken.hold; break; }
        attempted = true;
        log.info("batch.dispatch", { agentId: this.agentId, size: next.length, messageIds: next.map(item => item.execution.messageId), taskMode: next[0]!.execution.taskMode,
          businessMode: next[0]!.execution.businessMode, priorityAnswer, dispatchId, remainingQueued: this.queuedSends.length });
        await this.dispatchBatch(next, () => { started = true; }, dispatchId);
        if (!this.pendingDecisionRunId && this.events.onBeforeQueueDrain) await this.events.onBeforeQueueDrain();
      } catch (error) {
        interrupted = true;
        this.batchInterrupted();
        log.error("batch.failed", { agentId: this.agentId, size: next.length, started, attempted, dispatchId, runId: this.currentRunId, error: describeError(error) });
        // A batch refused before `exec.py send` took it: the ledger records the start failure (a refusal of the send itself
        // is recorded by the plugin). A batch whose send may have reached a run stays the ledger's to offer again.
        if (dispatchId && !started && !this.dispatchHandedOver && this.agentId) {
          await this.ledger()?.startFailed(this.agentId, dispatchId, errorCode(error), errorMessage(error))
            .catch(failure => log.warn("queue.ledger.start-failed.unrecorded", { dispatchId, error: describeError(failure) }));
        }
        const retain = !started && !attempted && !next.some(item => item.execution.deliveryId && item.onFailure);
        // A retained message waits for the next batch; one neither retained nor started failed before any run took it.
        for (const item of next) this.traceRoute(item.execution, started || retain ? { sessionStatus: "unknown", sessionError: errorMessage(error) } : failedStart(error));
        if (retain) {
          // Discovery failure retains each original identity and completion promise.
          const retained = next.map(item => {
            if (item.resolve) return item;
            let resolve!: () => void;
            retainedCompletions.push(new Promise<void>(done => { resolve = done; }));
            return { ...item, resolve };
          });
          this.queuedSends.unshift(...retained.filter(item => !this.queuedSends.includes(item)));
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
      // The ledger holds waiting inputs behind any open decision; behind a report's question they are its answer.
      answer = Boolean(this.pendingDecisionRunId);
      priorityAnswer = false;
      checkActiveRun = false;
      next = [];
    }
    if (held) log.info("queue.ledger.held", { agentId: this.agentId, hold: held, queued: this.queuedSends.length });
    if (!interrupted) {
      this.currentRunId = undefined;
      this.currentRunAgentId = undefined;
      this.cancelRequested = false;
    }
    this.busy = false;
    if (!this.disposed) this.emitRunning(false);
    this.drainRouted();
    // Inputs another run or window holds wait for it: check again later. An open decision waits for its answer.
    if (interrupted || (held && held !== "decision_pending")) this.scheduleQueueRecovery();
    await Promise.all(retainedCompletions);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function errorCode(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && code ? code : "dispatch_failed";
}

/** The route of an input no run took: the start failure as the record keeps it (`startFailure`, unit E11). */
export function failedStart(error: unknown): { sessionError: string; startFailure: { code: string; message: string } } {
  return { sessionError: errorMessage(error), startFailure: { code: errorCode(error), message: errorMessage(error) } };
}
