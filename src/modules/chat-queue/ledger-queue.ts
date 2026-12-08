import { randomUUID } from "node:crypto";
import { localize } from "../../common/localization";
import { diagnostics, describeError } from "../../common/diagnostics";
import type { AttachmentReference } from "../../common/types/attachment";
import { wasRefusedBeforeSend, type ExecutionOptions, type GoalAction } from "../../common/types/agent-runtime";
import type { MessageSubmission } from "../../protocol/messages";
import { inputDispatchId, LedgerRefusal, pluginLedger, type LedgerBatch, type LedgerInput, type LedgerItem, type QueueLedger } from "./ledger";
import { takeQueuedSend, type RoutedSend } from "./queued-withdrawal";
import type { QueueEvents, QueueLane, QueueOptions, QueueRouteChange, QueueRuntime, QueuedMessage } from "./ports";

// The queue writes under the controller's diagnostics scope, as it did inside the controller.
const log = diagnostics("controller");

/** What `collectLedger` did: sent a batch, found none, found them held, or could not ask (the session is busy). */
export type LedgerCollection = "taken" | "empty" | "held" | "busy";

/** A waiting input of this window and its record in the plugin ledger, when it has one. */
type Waiting<TItem> = TItem & { ledger?: { readonly id: string; readonly recorded: Promise<boolean> }; ledgerId?: string };

/**
 * The primary session's inputs on their way to a run (refactoring unit E11, replacing E1's `PrimaryQueue`). The plugin
 * queue ledger (unit P10) decides what the host used to decide here: which waiting inputs leave together, whether they
 * are held, whether one may still be withdrawn and which batch failed to start. This class delivers: it records each
 * Human input in the ledger, takes the batch the ledger gives when the session is free, sends it as one run with the
 * batch's dispatch identity and calls each input's callbacks. Engine deliveries this window sends keep their own dispatch
 * identity and go alone, in order; the reports the plugin's background job puts in the ledger (unit E7) are taken like
 * any input (`collectLedger`). A runtime without a ledger sends each input alone.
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
  /** Settings the host applies to the deliveries `collectLedger` takes (a provider switched for quota). */
  private collectExecution: Partial<ExecutionOptions> | undefined;
  /** Hears what the take of a `collectLedger` call gave, before its batch's run ends. */
  private collectDecided: ((collection: LedgerCollection) => void) | undefined;
  /** Ledger batches of internal sessions handed to their lane and not ended yet. */
  private readonly laneBatches = new Set<string>();
  /** The inputs of the batch being drained until the ledger took them (recorded with the take, `enqueue-take`). */
  private draining: readonly TItem[] = [];

  protected abstract agentId: string | undefined;
  protected abstract disposed: boolean;
  protected abstract pendingDecisionRunId: string | undefined;
  protected abstract goalControlPending: boolean;
  protected abstract pendingGoalAction: GoalAction | undefined;
  protected abstract readonly runtime: QueueRuntime;
  protected abstract readonly events: QueueEvents;
  protected abstract readonly options: QueueOptions;
  protected abstract readonly lanes: readonly QueueLane<TItem>[];
  public abstract get running(): boolean;
  public abstract reconnect(): Promise<boolean>;
  public abstract send(text: string, attachments: readonly AttachmentReference[], execution: ExecutionOptions,
    onStarted?: (submission: MessageSubmission) => void, onFailure?: (error: unknown) => void): Promise<void>;
  protected abstract emitRunning(primary: boolean): void;
  protected abstract clearDecision(): void;
  protected abstract flushCancellation(): Promise<void>;
  protected abstract pollUntilTerminal(agentId: string, runId: string): Promise<void>;
  /** A session of the chat may have become free: the messages routed to it start (unit E8, plugin routing). */
  protected abstract sessionFreed(): void;
  protected abstract recordHandoffInputs(items: readonly TItem[]): Promise<string[]>;
  protected abstract traceRoute(execution: ExecutionOptions, change: QueueRouteChange): void;
  protected abstract traceFollow(execution: ExecutionOptions, runId: string | undefined, kind: "answer" | "continue"): void;
  /** Dispatch one batch as one run of the primary session; `started` runs when a run took it. */
  protected abstract dispatchBatch(batch: TItem[], started: () => void, dispatchId?: string): Promise<void>;
  /** A batch's dispatch or observation failed: release what waits for this session's binding and mark its run uncertain. */
  protected abstract batchInterrupted(): void;

  public get queueLength(): number { return this.routedSends.length + this.assignedSends.length + this.queuedSends.length + this.lanes.reduce((count, lane) => count + lane.followUps.length, 0); }

  /** The ledger this input waits in: a Human input of a bound primary session whose runtime has the ledger. */
  private ledgerFor(item: TItem | undefined): QueueLedger | undefined {
    return item && this.agentId && !item.execution.deliveryId ? this.ledger() : undefined;
  }

  /**
   * Takes a waiting input out of the first session's ledger before another session of the chat runs it; false when the
   * ledger already gave it to the first session's batch (it then runs there). An input never recorded leaves at once.
   */
  /** Waiting messages leaving this session's ledger for a freed session (`handOff`). */
  protected readonly leaving = new Set<TItem>();

  /**
   * A waiting message a freed session takes: it leaves this session's ledger first, so this session's next ledger batch
   * cannot deliver it again; `take` then runs it unless it was withdrawn meanwhile. `settled` runs either way.
   */
  protected handOff(item: TItem, settled: () => void, take: (item: TItem) => void): void {
    this.leaving.add(item);
    void this.leaveLedger(item).then(left => {
      this.leaving.delete(item); settled();
      const index = this.queuedSends.indexOf(item);
      if (!left || index < 0 || this.disposed) return;
      this.queuedSends.splice(index, 1);
      this.events.onQueueChanged?.(this.queueLength);
      take(item);
    });
  }

  protected async leaveLedger(item: TItem): Promise<boolean> {
    const waiting = item as Waiting<TItem>;
    const ledger = this.ledgerFor(waiting);
    if (!waiting.ledger || !ledger || !await this.recorded(waiting)) return true;
    try { await ledger.withdraw(this.agentId!, waiting.ledger.id); return true; }
    catch (error) {
      log.info("queue.withdraw.refused", { agentId: this.agentId, messageId: item.execution.messageId, reason: error instanceof LedgerRefusal ? error.code : describeError(error) });
      return false;
    }
  }

  /** The runtime's queue ledger, for the inputs routed to the chat's other sessions (unit E8). */
  protected queueLedger(): QueueLedger | undefined { return this.ledger(); }

  /** The runtime's queue ledger: given, or reached through its `conductor_queue.py` command. */
  private ledger(): QueueLedger | undefined {
    const given = this.runtime.queueLedger, command = this.runtime.queueCommand;
    if (typeof given?.take === "function") return given;
    return typeof command === "function" ? this.pluginLedger ??= pluginLedger(args => command.call(this.runtime, args)) : undefined;
  }

  /**
   * Records the input in the ledger once; false when it could not be recorded (it then leaves alone, as before). `after`
   * is the recording of inputs that arrived earlier: the ledger keeps the order its records were made in.
   */
  private recorded(item: Waiting<TItem>, after?: Promise<unknown>): Promise<boolean> {
    const ledger = this.ledgerFor(item);
    if (!ledger) return Promise.resolve(false);
    if (!item.ledger) {
      const input = this.ledgerInput(item);
      const agentId = this.agentId!;
      const recorded = (after ?? Promise.resolve()).then(() => ledger.enqueue(agentId, input)).then(() => true, error => {
        log.warn("queue.ledger.enqueue.failed", { agentId, messageId: item.execution.messageId, error: describeError(error) });
        return false;
      });
      item.ledger = { id: input.dispatchId, recorded };
    }
    return item.ledger.recorded;
  }

  /** The ledger input of a waiting item; its identity is fixed at the first call, so a retry records it once. */
  private ledgerInput(item: Waiting<TItem>): LedgerInput {
    item.ledgerId ??= inputDispatchId(item.execution.messageId, randomUUID());
    return { dispatchId: item.ledgerId, ...(item.execution.messageId ? { messageId: item.execution.messageId } : {}),
      text: item.text, attachments: item.attachments, execution: item.execution };
  }

  /**
   * Takes what the ledger holds for this session when nothing of this window waits: the reports and continuations the
   * plugin's background job put there (unit E7, `background.py reports`), or inputs another window left. They leave in
   * one run under the ledger's batch identity, after any run the session still has. False when the session is busy, has
   * no ledger, or waits for a decision or a Goal control (the ledger would hold them anyway).
   */
  public async collectLedger(execution?: Partial<ExecutionOptions>, sessionAgentId?: string): Promise<LedgerCollection> {
    if (sessionAgentId && sessionAgentId !== this.agentId) return this.collectLane(sessionAgentId, execution);
    if (this.disposed || this.busy || this.goalControlPending || this.pendingDecisionRunId || !this.agentId || !this.ledger()) return "busy";
    // Resolves once the ledger answered the take; the batch's run goes on (the session is busy until it ends). A run the
    // session still has holds the take (`run_active`), so no active run is awaited here.
    return new Promise<LedgerCollection>(resolve => {
      // This call's own answer: the drain of an earlier call may still be ending when this one starts.
      const decided = (collection: LedgerCollection) => resolve(collection);
      this.collectDecided = decided;
      this.collectExecution = execution;
      void this.sendAndDrainQueue("", [], {}, false, undefined, [], false, true)
        .catch(error => log.warn("queue.ledger.collect.failed", { agentId: this.agentId, error: describeError(error) }))
        .finally(() => { if (this.collectDecided === decided) this.decideCollection("empty"); else resolve("empty"); });
    });
  }

  /** Answers the waiting `collectLedger` call once its take decided; its settings applied to the batch the take gave. */
  private decideCollection(collection: LedgerCollection): void {
    const decided = this.collectDecided;
    this.collectDecided = undefined;
    this.collectExecution = undefined;
    decided?.(collection);
  }

  /**
   * The reports the ledger holds for one of the chat's internal sessions (a report goes to the session that dispatched
   * the work): its batch is sent on that session's lane under the batch's dispatch identity.
   */
  private async collectLane(sessionAgentId: string, execution?: Partial<ExecutionOptions>): Promise<LedgerCollection> {
    const ledger = this.ledger();
    if (this.disposed || !ledger || this.lanes.some(lane => lane.agentId === sessionAgentId && (lane.busy || lane.followUps.length))) return "busy";
    const taken = await ledger.take(sessionAgentId);
    if (!taken.items.length || !taken.dispatchId) return taken.hold ? "held" : "empty";
    const dispatchId = taken.dispatchId;
    if (this.laneBatches.has(dispatchId)) return "busy";
    this.laneBatches.add(dispatchId);
    log.info("queue.ledger.lane", { agentId: sessionAgentId, dispatchId, size: taken.items.length });
    const first = taken.items[0]!;
    void this.send(taken.items.map(item => item.text).join("\n\n"), taken.items.flatMap(item => item.attachments),
      { ...first.execution, ...execution, sessionAgentId, composerDispatchId: dispatchId })
      .catch(error => log.warn("queue.ledger.lane.failed", { agentId: sessionAgentId, dispatchId, error: describeError(error) }))
      .finally(() => this.laneBatches.delete(dispatchId));
    return "taken";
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
    // A message routed to another session waits in that session's ledger; the ledger judges it there too.
    const assigned = this.assignedSends.find(queued => queued.item.execution.messageId === messageId);
    const assignedId = (assigned?.item as Waiting<TItem> | undefined)?.ledgerId;
    const assignedLedger = assigned?.target && assignedId ? this.ledger() : undefined;
    if (assigned && assignedLedger) {
      try { await assignedLedger.withdraw(assigned.target!, assignedId!); }
      catch (error) {
        log.info("queue.withdraw.refused", { agentId: assigned.target, messageId, reason: error instanceof LedgerRefusal ? error.code : describeError(error) });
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
    if (!routed) item.resolve?.();
    this.events.onQueueChanged?.(this.queueLength);
    return true;
  }

  /**
   * The Human's "send now" on a waiting message (2026-12-08 interview answer 3): it moves ahead of the other waiting
   * messages, here and in the ledger, so it leaves first once the current run stops. False when it no longer waits in
   * this session (a batch took it, it was withdrawn, or it waits for another session of the chat). A ledger that cannot
   * reorder (an older plugin, any refusal but `queue_item_*`) leaves its order as it is; the message still leaves after
   * the stop.
   */
  public async promoteQueued(messageId: string): Promise<boolean> {
    const waiting = this.queuedSends.find(item => item.execution.messageId === messageId) as Waiting<TItem> | undefined;
    if (!waiting) return false;
    const ledger = this.ledgerFor(waiting);
    if (ledger?.promote && await this.recorded(waiting)) {
      try { await ledger.promote(this.agentId!, waiting.ledger!.id); }
      catch (error) {
        const code = (error as { code?: unknown } | undefined)?.code;
        if (typeof code === "string" && code.startsWith("queue_item_")) {
          log.info("queue.promote.refused", { agentId: this.agentId, messageId, reason: code });
          return false;
        }
        log.warn("queue.promote.unrecorded", { agentId: this.agentId, messageId, error: describeError(error) });
      }
    }
    const index = this.queuedSends.indexOf(waiting);
    if (index < 0) return false;
    this.queuedSends.splice(index, 1);
    this.queuedSends.unshift(waiting);
    this.events.onQueueChanged?.(this.queueLength);
    return true;
  }

  /**
   * Observation failure is not a queue pause. Recheck the existing run before taking any unsent input. `retryAt` (epoch
   * seconds) is when the ledger offers a batch whose send failed again (`retry_wait`); the check waits until then.
   */
  protected scheduleQueueRecovery(retryAt?: number): void {
    const uncertain = this.lanes.some(lane => lane.uncertain);
    if (this.disposed || (!uncertain && (this.busy || this.goalControlPending || this.pendingDecisionRunId)) ||
        (!this.queueLength && !uncertain) || this.queueRecoveryTimer) return;
    this.queueRecoveryTimer = setTimeout(() => {
      this.queueRecoveryTimer = undefined;
      void this.reconnect().catch(error => {
        if (!this.disposed) this.events.onError(errorMessage(error));
      });
    }, Math.max(this.options.pollIntervalMs ?? 1000, retryAt ? Math.ceil(retryAt * 1000 - Date.now()) : 0));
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
    this.sessionFreed();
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
      // The batch still on its way to its take arrived first; its inputs are recorded before this one.
      const earlier = this.draining.filter(item => !(item as Waiting<TItem>).ledger);
      void this.recorded(waiting, earlier.length ? Promise.all(earlier.map(item => this.recorded(item))) : undefined);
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
  private async nextBatch(next: TItem[], priorityAnswer: boolean, answer: boolean, collect = false): Promise<{ readonly batch: TItem[]; readonly dispatchId?: string; readonly hold?: string; readonly retryAt?: number }> {
    const ledger = this.ledgerFor(next[0] ?? this.queuedSends[0]) ?? (collect && !next.length && !this.queuedSends.length ? this.ledger() : undefined);
    const waiting = priorityAnswer ? next : [...next, ...this.queuedSends.filter(item => !next.includes(item))];
    const taken = ledger ? await this.ledgerTake(ledger, next, waiting as Waiting<TItem>[], answer) : undefined;
    if (taken) {
      const batch = taken.items.map(entry => this.carrier(entry));
      if (batch.length) this.events.onQueueChanged?.(this.queuedSends.length);
      return { batch, ...(taken.dispatchId ? { dispatchId: taken.dispatchId } : {}), ...(taken.hold ? { hold: taken.hold } : {}),
        ...(typeof taken.retryAt === "number" ? { retryAt: taken.retryAt } : {}) };
    }
    // Without the ledger each input leaves alone; an engine delivery always does.
    const before = this.queuedSends.length;
    if (!priorityAnswer && !next.length && this.queuedSends.length) next.push(this.queuedSends.shift()!);
    if (next.length > 1) this.queuedSends.unshift(...next.splice(1));
    if (this.queuedSends.length !== before) this.events.onQueueChanged?.(this.queuedSends.length);
    return { batch: next };
  }

  /**
   * The ledger's batch. The waiting inputs it has not recorded yet are recorded by the same process (`enqueue-take`);
   * when that fails, by separate `enqueue` calls (idempotent by dispatch ID) and a `take`. Undefined when an input could
   * not be recorded: the inputs then leave without the ledger, as before.
   */
  private async ledgerTake(ledger: QueueLedger, next: TItem[], waiting: Waiting<TItem>[], answer: boolean): Promise<LedgerBatch | undefined> {
    const agentId = this.agentId!;
    // The batch's own inputs join this window's waiting ones, so the ledger's batch finds them (`carrier`).
    const joined = [...next].reverse().filter(item => !this.queuedSends.includes(item));
    const join = () => { for (const item of joined) this.queuedSends.unshift(item); };
    const fresh = waiting.filter(item => !item.ledger);
    if (fresh.length && ledger.enqueueTake && (await Promise.all(waiting.filter(item => item.ledger).map(item => this.recorded(item)))).every(Boolean)) {
      const inputs = fresh.map(item => this.ledgerInput(item));
      join();
      try {
        const taken = await ledger.enqueueTake(agentId, inputs, answer);
        fresh.forEach((item, index) => { item.ledger = { id: inputs[index]!.dispatchId, recorded: Promise.resolve(true) }; });
        return taken;
      } catch (error) {
        log.warn("queue.ledger.enqueue-take.failed", { agentId, inputs: inputs.length, error: describeError(error) });
        for (const item of joined) {
          const index = this.queuedSends.indexOf(item);
          if (index >= 0) this.queuedSends.splice(index, 1);
        }
      }
    }
    if (!(await Promise.all(waiting.map(item => this.recorded(item)))).every(Boolean)) return undefined;
    join();
    return ledger.take(agentId, answer);
  }

  /** This window's waiting input the ledger gave, or the ledger's record of an input another window or host left. */
  private carrier(entry: LedgerItem): TItem {
    const index = this.queuedSends.findIndex(item => (item as Waiting<TItem>).ledger?.id === entry.id);
    if (index >= 0) return this.queuedSends.splice(index, 1)[0]!;
    log.info("queue.ledger.adopted", { agentId: this.agentId, id: entry.id, messageId: entry.messageId, deliveryId: entry.execution.deliveryId });
    return { text: entry.text, attachments: entry.attachments, execution: { ...entry.execution, ...this.collectExecution },
      ledger: { id: entry.id, recorded: Promise.resolve(true) } } as unknown as TItem;
  }

  protected async sendAndDrainQueue(
    text: string,
    attachments: readonly AttachmentReference[],
    execution: ExecutionOptions,
    checkActiveRun = true,
    onStarted?: (submission: MessageSubmission) => void,
    initialBatch?: TItem[],
    answer = false,
    collect = false
  ): Promise<void> {
    // A decision answer must complete before unrelated pending input is drained.
    let priorityAnswer = Boolean(this.pendingDecisionRunId) && !answer;
    this.busy = true;
    this.emitRunning(true);
    let next: TItem[] = initialBatch ?? [{ text, attachments, execution, onStarted } as unknown as TItem];
    // The batch's own inputs are recorded with its take, in arrival order (`enqueue-take`, one plugin process), or
    // before any input that arrives meanwhile (`enqueueSend`).
    const retainedCompletions: Promise<void>[] = [];
    let interrupted = false;
    let held: string | undefined;
    let retryAt: number | undefined;
    // The ledger gave the last batch: what it still holds (a report queued behind it, an input another window left) is
    // taken as soon as that batch's run ended, not at the next outside trigger (observed 2026-12-05: a report waited
    // 2.5–3 minutes behind an older input the same take gave first). The batch just sent is never sent again by this
    // follow-up: a ledger that offers it again has not seen its run yet.
    let ledgerMore = false;
    let lastDispatchId: string | undefined;
    while ((next.length || this.queuedSends.length || collect || ledgerMore) && !this.disposed) {
      let started = false;
      let attempted = false;
      let dispatchId: string | undefined;
      this.clearDecision();
      this.cancelRequested = false;
      this.dispatchHandedOver = false;
      this.draining = next;
      try {
        if (this.agentId && checkActiveRun) {
          const active = await this.runtime.activeRun?.(this.agentId);
          if (active) {
            // Waiting behind a run: recorded now, so the ledger (and a reopened window) lists them meanwhile.
            for (const item of next) void this.recorded(item);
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
        const taken = await this.nextBatch(next, priorityAnswer, answer, collect || ledgerMore).finally(() => { this.draining = []; });
        if (collect) this.decideCollection(taken.batch.length ? "taken" : taken.hold ? "held" : "empty");
        const followUp = ledgerMore;
        collect = false;
        ledgerMore = false;
        next = taken.batch;
        dispatchId = taken.dispatchId;
        if (followUp && dispatchId && dispatchId === lastDispatchId) {
          // Its run is not recorded under the batch yet; the ledger's own retry wait decides when it is offered again.
          next = [];
          break;
        }
        if (!next.length) { held = taken.hold; retryAt = taken.retryAt; break; }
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
        // is recorded by the plugin). The client's own refusal comes after the hand-over but before `exec.py` ran. A batch
        // whose send may have reached a run stays the ledger's to offer again, later each time (the plugin's retry wait).
        if (dispatchId && !started && (!this.dispatchHandedOver || wasRefusedBeforeSend(error)) && this.agentId) {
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
      ledgerMore = Boolean(dispatchId);
      lastDispatchId = dispatchId;
      next = [];
    }
    this.draining = [];
    if (held) log.info("queue.ledger.held", { agentId: this.agentId, hold: held, queued: this.queuedSends.length });
    if (!interrupted) {
      this.currentRunId = undefined;
      this.currentRunAgentId = undefined;
      this.cancelRequested = false;
    }
    this.busy = false;
    if (!this.disposed) this.emitRunning(false);
    this.sessionFreed();
    // Inputs another run or window holds wait for it: check again later. An open decision waits for its answer.
    if (interrupted || (held && held !== "decision_pending")) this.scheduleQueueRecovery(retryAt);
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
