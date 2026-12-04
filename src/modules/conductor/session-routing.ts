/**
 * A conductor chat session's routing among its owner sessions (refactoring unit 30, lane 6: moved from the chat's
 * session controller without changing behaviour). The plugin decides which session takes a message (unit E8,
 * `conductor_queue.py route|reroute`); this layer of the session sends each message with the state this window holds
 * (topics, recent turns, waiting messages), keeps that topic index, and hands a free session what the plugin's ledger
 * holds for it. The owner sessions' own runs are `modules/owners` (`lanes.ts`); the primary session's queue and open
 * decision are `modules/chat-queue` and `modules/decisions`.
 *
 * The runtime, events and output it uses are structural ports: the runtime client and the chat's output presenter
 * satisfy them, and this module imports neither.
 */
import { randomUUID } from "node:crypto";
import { diagnostics } from "../../common/diagnostics";
import { localize } from "../../common/localization";
import type { ConversationHistory, ExecutionOptions } from "../../common/types/agent-runtime";
import type { RequestView } from "../../protocol/features/control-center";
import { inputDispatchId, LedgerRefusal, type QueuedMessage } from "../chat-queue/index";
import { SessionDecisions, type DecisionEvents, type DecisionRuntime } from "../decisions/index";
import { routerModel, routingFallback, routingMessage, routingSelection, RoutingRefusal, type ConductorRouter, type RoutingDecision, type RoutingMove, type RoutingState, type SessionMove, type SessionMoveResult, type TargetRequest, type TargetResult } from "./routing";
import { detachedSession, joinedPrimary } from "./membership";

// Routing writes under the controller's diagnostics scope, as it did inside the controller.
const log = diagnostics("controller");

export interface SessionOptions {
  /**
   * The plugin's routing of this chat (unit E8; `conductor_queue.py route|reroute`): which session takes a distributed
   * message, the log of that decision and the message's place in that session's ledger. Without it every message stays
   * on the primary session.
   */
  readonly router?: ConductorRouter;
  /** The chat (panel) the plugin's routing log names. */
  readonly chatId?: string;
  /** Whether a message was sent as secure input; the plugin keeps no text of it in its log. */
  readonly secureInput?: (messageId: string) => boolean;
  /** Read current user annotations at routing time, including edits after this controller was created. */
  readonly sessionLabel?: (agentId: string) => string | undefined;
  /** Whether this session ever had a message or run; a session the Human added with "+" has none until its first message. */
  readonly sessionStarted?: (agentId: string) => boolean;
  /** Whether the plugin refuses another owner now (`canAddOwner`); the router adds none then (Human 2026-11-14, fe40fb3e). */
  readonly sessionsFull?: () => boolean;
  /** The routed session's fixed number and the role the Human assigned to it; the session is told both with each message. */
  readonly sessionIdentity?: (agentId: string) => { readonly number?: string; readonly role?: string } | undefined;
  /**
   * Every numbered owner session of this conductor chat. The routed session learns the others and their shared owners'
   * room (Human decision 2026-11-10, message e5114790).
   */
  readonly sessionOwners?: () => readonly { readonly agentId: string; readonly number?: string; readonly role?: string }[];
  /** An owner the Human closed (the plugin's record; Human 2026-11-10, 79079e3b): it takes no message, its number stays. */
  readonly sessionClosed?: (agentId: string) => boolean;
  /** An open owner past the owner count ("숨긴 담당자", the plugin's `hidden`; Human 2026-11-25, c405bef5): no new message. */
  readonly sessionHidden?: (agentId: string) => boolean;
  /** Numbers an owner session through the plugin (unit E9, `owner-add`) before its first message; none is given here. */
  readonly numberSession?: (agentId: string) => Promise<string | undefined>;
  /** Re-reads the plugin's owner set (numbers, labels, hidden owners) before a message is routed among several sessions. */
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
}

const INTERNAL_SESSION = /^(.+)-c(\d+)$/;
const PRIMARY_MAIN_ID = /^main-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * An internal Main session (`<primary>-c<N>`) that a chat creates to answer independent messages concurrently.
 * It has no chat window of its own, so session catalogs list only its primary. The primary may already be
 * deleted; a standard primary identity still marks the derived session as internal.
 */
export function isInternalMainSession(agentId: string, knownAgentIds: ReadonlySet<string> = new Set()): boolean {
  // A session that joined a conductor chat answers in it; one its chat detached is a single with a window of its own.
  if (joinedPrimary(agentId)) return true;
  if (detachedSession(agentId)) return false;
  const match = INTERNAL_SESSION.exec(agentId);
  return Boolean(match && (knownAgentIds.has(match[1]!) || PRIMARY_MAIN_ID.test(match[1]!)));
}

/**
 * The primary of the chat an internal session belongs to: the conductor chat it joined, else the primary its identity
 * (`<primary>-c<N>`) is derived from unless that chat detached it; undefined for any other identity (`membership.ts`).
 */
export function internalSessionPrimary(agentId: string): string | undefined {
  return joinedPrimary(agentId) ?? (detachedSession(agentId) ? undefined : INTERNAL_SESSION.exec(agentId)?.[1]);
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

/** A message as routing carries it: the queue item with the host's routing observation. */
export interface RoutedItem extends QueuedMessage {
  readonly routing?: { readonly agentId: string; readonly identity?: object };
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

/** A run as the routing state names it to the plugin. */
export interface RoutedRun {
  readonly runId: string;
  readonly request: string;
  readonly status: string;
}

/** A request read back from the conversation records after a restart (the chat's presented run, never shown). */
interface HistoricalRun extends RoutedRun {
  readonly agentId: string;
  readonly messageIds: readonly string[];
  readonly text: string;
  readonly final: boolean;
  readonly conflicts: readonly unknown[];
}

/** The chat's output the routing starts and reads (the chat's output presenter). */
export interface RoutedOutput {
  start(agentId: string, runId: string, request?: string, messageIds?: readonly string[], execution?: ExecutionOptions): void;
  uncertain(runId: string): void;
  requests(): readonly { readonly id: string; readonly runs: readonly RoutedRun[] }[];
}

/** The runtime capabilities routing reads: the chat's sessions, their records and their active runs. */
export interface RoutingRuntime extends DecisionRuntime {
  activeRun(agentId: string): Promise<{ readonly agentId: string; readonly runId: string } | undefined>;
  listSessions?(): Promise<readonly { readonly agentId: string }[]>;
  history?(agentId: string): Promise<ConversationHistory>;
  requestView?(agentId: string, runId: string): Promise<RequestView>;
}

export interface RoutingEvents extends DecisionEvents {
  readonly onRunningChanged: (running: boolean) => void;
}

const RECENT_TURNS = 8;
const RECENT_TURN_CHARS = 4000;

export abstract class RoutedSessions<TItem extends RoutedItem> extends SessionDecisions<TItem, SessionLane<TItem>> {
  protected conversationResetInFlight: Promise<{ readonly conversationId: string; readonly startedAt: string }> | undefined;
  protected readonly lanes: SessionLane<TItem>[] = [];
  /** Recent Human messages and final answers of this chat, oldest first (context for another session, not a record). */
  protected readonly recentTurns: { readonly role: "human" | "assistant"; readonly text: string }[] = [];
  protected readonly topics = new Map<string, { role: string; text: string; runId?: string }[]>();
  protected readonly historicalOutputs = new Map<string, HistoricalRun>();
  private routingTail: Promise<void> = Promise.resolve();
  protected topicsLoaded = false;
  protected topicsLoading?: Promise<void>;
  protected readonly bindingWaiters = new Set<() => void>();
  /** Called at each change of this chat's running sessions, so a reset can wait for its session to finish. */
  protected readonly idleWaiters = new Set<() => void>();
  /** Owner sessions taking their ledger batch now, so a second delivery does not take it twice. */
  protected readonly taking = new Set<string>();
  /** A `reroute` is on its way; another waits for it instead of starting beside it. */
  private rerouting?: Promise<void>;

  protected abstract override readonly runtime: RoutingRuntime;
  protected abstract override readonly events: RoutingEvents;
  protected abstract override readonly options: SessionOptions;
  protected abstract readonly output: RoutedOutput;
  /** The owner sessions' resets and turns (modules/owners `OwnerSessions`). */
  protected abstract readonly ownerSessions: { resetting(agentId: string): boolean; active(agentId: string): boolean };
  protected abstract override traceRoute(execution: ExecutionOptions, change: RouteChange): void;
  /** Runs one message, or one ledger batch with its dispatch identity, on another session of this chat (modules/owners). */
  protected abstract override runOnLane(lane: SessionLane<TItem>, sent: LaneSend<TItem>, decisionAnswer?: boolean, dispatchId?: string): Promise<void>;
  /** This chat's internal session named by a delivery (modules/owners). */
  protected abstract deliveryLane(agentId: string | undefined): SessionLane<TItem> | undefined;
  /** After a restart, follow runs other sessions of this chat still have (modules/owners). */
  protected abstract recoverLanes(): Promise<void>;
  protected abstract followExistingRun(agentId: string, runId: string): Promise<void>;

  /** Whether a message of this chat waits for the plugin's routing decision now (the conductor tab spins). */
  public get routing(): boolean { return this.routedSends.length > 0; }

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

  /** A message the chat distributes among its sessions: a conductor-mode message, or any ordinary message of a conductor chat. */
  protected distributed(execution: ExecutionOptions): boolean {
    return (execution.taskMode ?? "direct") !== "direct" || this.options.conductorChat === true;
  }

  private sessionNumber(agentId: string): string | undefined {
    try { return this.options.sessionIdentity?.(agentId)?.number; } catch { return undefined; }
  }

  /**
   * Turns this chat may run at once. A conductor chat's owners each work on their own, so an owner never waits for
   * other owners' turns (Human 2026-11-13, message b67c8cf8: "그러한 제한은 필요 없음"); other chats keep the setting.
   */
  protected get sessionLimit(): number {
    return this.options.conductorChat === true ? Number.POSITIVE_INFINITY : this.options.maxSessions ?? 1;
  }

  /** Whether the Human closed this owner session; the chat's primary session is never closed. */
  protected closed(agentId: string): boolean {
    return agentId !== this.agentId && this.options.sessionClosed?.(agentId) === true;
  }

  /**
   * Whether the owner window hides this owner session now. The chat's primary session (its first owner) is hidden like
   * any other owner when it is past the owner count (Human 2026-11-25, delta of task-386b35dfe18b).
   */
  protected hidden(agentId: string): boolean {
    return this.options.sessionHidden?.(agentId) === true;
  }

  /** The primary session takes new messages: it exists and the owner window shows it. */
  protected primaryAssignable(): boolean {
    return Boolean(this.agentId) && !this.hidden(this.agentId!);
  }

  /**
   * Called when the owner window's shown owners change: messages waiting for an owner that was just hidden move to a
   * shown one, and messages that waited for every owner of this chat to be shown again start.
   */
  public ownersChanged(): void { void this.rerouteWaiting(true); }

  /** Whether this session may receive a new message now: neither closed nor hidden. */
  protected assignable(agentId: string): boolean {
    return !this.closed(agentId) && !this.hidden(agentId);
  }

  /** Whether a new owner session may be added now; a conductor chat stops at the Human's owner-session count. */
  protected canAddSession(): boolean {
    return this.options.conductorChat !== true || this.options.sessionsFull?.() !== true;
  }

  protected noteTopic(agentId: string, role: string, text: string, runId?: string): void {
    const messages = this.topics.get(agentId) ?? [];
    const reservation = messages.find(message => role === "user" && message.role === role && !message.runId && message.text === text);
    if (reservation && runId) { reservation.runId = runId; return; }
    if (!messages.some(message => message.role === role && message.runId === runId && message.text === text)) messages.push({ role, text, runId });
    this.topics.set(agentId, messages);
  }

  /** Rebuild the topic index from current-conversation records, including idle internal sessions. */
  protected async restoreTopics(): Promise<void> {
    if (this.topicsLoaded || !this.agentId) return;
    if (this.topicsLoading) return this.topicsLoading;
    this.topicsLoading = this.loadTopics();
    try { await this.topicsLoading; } finally { this.topicsLoading = undefined; }
  }

  private async loadTopics(): Promise<void> {
    if (this.runtime.history && this.runtime.listSessions) {
      const root = this.agentId!;
      const sessions = (await this.runtime.listSessions()).filter(session => session.agentId === root ||
        (internalSessionPrimary(session.agentId) === root));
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

  protected async restoreActiveTopic(agentId: string, runId: string): Promise<void> {
    if (!this.runtime.requestView) return;
    const view = await this.runtime.requestView(agentId, runId);
    if (view.agentId !== agentId || view.runId !== runId) throw new Error("Active session topic identity mismatch");
    // A running request restored after a restart reads like a live one: the Human's text, or the report label.
    const request = view.backgroundContinuation ? localize("output.deliveryRequest") : view.humanText ?? view.original;
    this.noteTopic(agentId, "user", request, runId);
    this.output.start(agentId, runId, request);
  }

  /**
   * Routes one message through the plugin (unit E8, plugin unit P14): `conductor_queue.py route --enqueue` decides its
   * session, logs the decision and queues it in that session's ledger. Decisions are serialized, so each one sees the
   * previous assignment; executions are not. The message then waits in `assignedSends` until its session is free.
   */
  protected routeMessage(item: TItem): Promise<void> {
    return new Promise(resolve => {
      const queued: (typeof this.routedSends)[number] = { item: { ...item, resolve } as TItem, target: undefined, abort: new AbortController() };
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
          const execution = item.execution;
          // A session tab names an internal session of this chat this controller may not have restored yet.
          if (execution.sessionTarget && execution.sessionTarget !== this.agentId) this.deliveryLane(execution.sessionTarget);
          const dispatchId = inputDispatchId(execution.messageId, randomUUID());
          const asked = !execution.sessionTarget && !execution.newSession;
          this.traceRoute(execution, asked ? { status: "running", model: routerModel(execution) } : { status: "running" });
          const { decision, enqueued } = await this.options.router!.route(this.agentId, this.options.chatId ?? this.agentId,
            routingMessage(item.text, item.attachments, execution, dispatchId, execution.messageId ? this.options.secureInput?.(execution.messageId) === true : false),
            this.routingState());
          if (queued.abort.signal.aborted || this.disposed) {
            // Withdrawn while the plugin decided: the queued input leaves the ledger again.
            if (enqueued) await this.ledgerWithdraw(decision.agentId, enqueued.id);
            return;
          }
          const target = decision.agentId;
          if (decision.created && target !== this.agentId && !this.lanes.some(lane => lane.agentId === target)) {
            this.lanes.push({ agentId: target, created: false, busy: false, cancelRequested: false, followUps: [] });
          }
          queued.target = target;
          queued.flexible = decision.flexible;
          const isolation = queued.item.execution.workIsolation === undefined ? undefined : this.options.sessionWorkIsolation?.(target);
          queued.item = { ...queued.item, ...(isolation === undefined ? {} : { execution: { ...queued.item.execution, workIsolation: isolation } }),
            routing: { ...decision.routing }, ...(enqueued ? { ledger: { id: enqueued.id, recorded: Promise.resolve(true) }, ledgerId: enqueued.id } : {}) } as TItem;
          log.info("routing.selected", { messageId: execution.messageId, agentId: target, method: decision.method, flexible: decision.flexible,
            created: decision.created === true, enqueued: Boolean(enqueued) });
          const fallback = routingFallback(decision);
          this.traceRoute(execution, { status: "completed", agentId: target, selection: routingSelection(decision),
            explanation: decision.reason ?? routingExplanation(decision), ...(fallback ? { reason: fallback } : {}),
            topic: (this.topics.get(target)?.find(message => message.role === "user")?.text || item.text).slice(0, 100) });
          this.routedSends.splice(this.routedSends.indexOf(queued), 1);
          this.assignedSends.push(queued);
          // Reserve the assignment before the next routing decision, even when its session is busy.
          this.noteTopic(target, "user", queued.item.text);
          this.events.onQueueChanged?.(this.queueLength);
          this.sessionFreed();
        } catch (error) {
          if (!queued.abort.signal.aborted && !this.disposed) {
            const shown = routingFailure(error, this.sessionNumber(this.agentId ?? "") ?? this.agentId ?? "");
            this.traceRoute(item.execution, { status: "failed", explanation: shown.message });
            if (item.onFailure) item.onFailure(shown);
            else this.events.onError(shown.message);
          }
          const index = this.routedSends.indexOf(queued);
          if (index >= 0) this.routedSends.splice(index, 1);
          resolve();
          this.events.onQueueChanged?.(this.queueLength);
        }
      });
    });
  }

  /**
   * Holds this conductor chat's target from `#N` (사용자님 2026-12-05, messages 4d4c56fe and a37eb250): the plugin reads
   * the message, keeps the target in its owner set and returns the rest of the message, which the composer then sends
   * like any message, so it is routed to that target. A refusal (`RoutingRefusal`) changes nothing.
   */
  public async holdTarget(request: TargetRequest): Promise<TargetResult> {
    if (!this.options.router || this.options.conductorChat !== true) throw new RoutingRefusal("target_unavailable", localize("ownerTarget.unavailable"));
    if (!this.agentId) throw new RoutingRefusal("target_unknown", localize("ownerTarget.unavailable"));
    const result = await this.options.router.target(this.agentId, this.options.chatId ?? this.agentId, request);
    log.info("routing.target", { agentId: this.agentId, directive: result.directive, target: result.target?.number ?? "auto" });
    return result;
  }

  /**
   * Moves a session between single and owner through the plugin (사용자님 2026-12-05, messages 54b69f92 and 27b4de82). A
   * detached owner leaves this chat's sessions; a joined single becomes one of them under its own identity.
   */
  public async moveSession(transition: SessionMove, agentId: string): Promise<SessionMoveResult> {
    if (!this.options.router?.move || this.options.conductorChat !== true || !this.agentId) throw new RoutingRefusal("owner_unavailable", localize("ownerMove.unavailable"));
    const result = await this.options.router.move(transition, this.agentId, agentId);
    log.info("routing.move", { agentId: this.agentId, transition, session: agentId, number: result.number });
    const index = this.lanes.findIndex(lane => lane.agentId === agentId);
    if (transition === "detach") {
      if (index >= 0) this.lanes.splice(index, 1);
      this.topics.delete(agentId);
    } else if (index < 0) this.lanes.push({ agentId, created: true, busy: false, cancelRequested: false, followUps: [] });
    return result;
  }

  /** What this window knows of the chat's sessions now, for the plugin's decision (`--state-json`). */
  protected routingState(moving = false): RoutingState {
    const listed = new Map((this.options.sessionOwners?.() ?? []).map(owner => [owner.agentId, owner]));
    const ids = [...new Set([this.agentId!, ...this.lanes.map(lane => lane.agentId), ...this.topics.keys(), ...listed.keys()])];
    const owners = ids.map(agentId => {
      const identity = this.options.sessionIdentity?.(agentId) ?? listed.get(agentId);
      const label = this.options.sessionLabel?.(agentId);
      const lane = this.lanes.find(value => value.agentId === agentId);
      const messages = (this.topics.get(agentId) ?? []).slice(-12).map(({ role, text }) => ({ role, text: text.slice(0, 2000) }));
      const waiting = this.assignedSends.filter(queued => queued.target === agentId).length + (lane?.followUps.length ?? 0)
        + (agentId === this.agentId ? this.queuedSends.length : 0);
      return { agentId, ...(identity?.number ? { number: identity.number } : {}), ...(identity?.role ? { role: identity.role } : {}),
        ...(label ? { label } : {}), closed: this.closed(agentId), hidden: this.hidden(agentId),
        busy: this.ownerSessions.active(agentId) || this.ownerSessions.resetting(agentId) || Boolean(lane?.uncertain), waiting, messages };
    });
    // A new subject may get a new session that waits for this window's concurrent sessions; a message moved off a busy
    // owner may only get one that can start now (closed sessions hold no turn).
    const canAdd = this.canAddSession() && (!moving || this.lanes.filter(lane => !this.closed(lane.agentId)).length < this.sessionLimit - 1);
    return { owners, canAdd, recent: [...this.recentTurns],
      outputs: this.outputRequests().map(output => ({ id: output.id,
        requests: output.runs.map(run => ({ runId: run.runId, request: run.request, status: run.status })) })) };
  }

  private outputRequests(): readonly { id: string; runs: readonly RoutedRun[] }[] {
    const current = this.output.requests();
    const represented = new Set(current.flatMap(output => output.runs.map(run => run.runId)));
    return [...current, ...[...this.historicalOutputs].filter(([, run]) => !represented.has(run.runId))
      .map(([id, run]) => ({ id, runs: [run] }))];
  }

  /** Whether this chat's session is working, queued or closed now; an idle session is not. */
  public sessionBusy(agentId: string): boolean { return !this.sessionFree(agentId); }

  /** Idle and able to take a new message; `ownWork` (a message continuing the session's own work) ignores hiding. */
  protected sessionFree(agentId: string, ownWork = false): boolean {
    if (!(ownWork ? !this.closed(agentId) : this.assignable(agentId)) || this.ownerSessions.resetting(agentId) || this.taking.has(agentId)) return false;
    const lane = this.lanes.find(value => value.agentId === agentId);
    return lane ? !(lane.busy || lane.uncertain || lane.followUps.length > 0) : !(this.busy || Boolean(this.currentRunId));
  }

  /**
   * A session of this chat may have become free: each free session takes what the ledger holds for it of the messages
   * routed to it. Messages for a busy, hidden or closed session wait there until the plugin moves them (`reroute`).
   */
  protected sessionFreed(reroute = true): void {
    if (this.disposed || this.goalControlPending || this.conversationResetInFlight) return;
    const targets = [...new Set(this.assignedSends.filter(queued => queued.target && !queued.abort.signal.aborted).map(queued => queued.target!))];
    for (const target of targets) {
      if (Number(this.busy || Boolean(this.currentRunId)) + this.lanes.filter(lane => lane.busy || lane.uncertain).length >= this.sessionLimit) break;
      const own = this.assignedSends.some(queued => queued.target === target && queued.item.execution.ownerWork === true);
      if (this.sessionFree(target, own)) void this.deliverTo(target);
    }
    // Only an independent message, or one whose session was hidden or closed since, may move (plugin `redistribute`).
    if (reroute && this.assignedSends.some(queued => queued.target && !this.sessionFree(queued.target, queued.item.execution.ownerWork === true)
      && (queued.flexible || !this.assignable(queued.target) && queued.item.execution.ownerWork !== true))) void this.rerouteWaiting();
  }

  /** Hands the messages routed to one free session to it: the primary through its ledger queue, an owner by its batch. */
  private async deliverTo(target: string): Promise<void> {
    let waiting = this.assignedSends.filter(queued => queued.target === target && !queued.abort.signal.aborted);
    if (!waiting.length) return;
    if (this.options.conductorChat === true && this.options.numberSession && !this.options.sessionIdentity?.(target)?.number) {
      // The session counts as taking while it is numbered, so no second delivery starts meanwhile.
      if (this.taking.has(target)) return;
      this.taking.add(target);
      try { await this.options.numberSession(target).catch(() => undefined); } finally { this.taking.delete(target); }
      if (this.disposed || !(waiting = this.assignedSends.filter(queued => queued.target === target && !queued.abort.signal.aborted)).length) return;
    }
    const identity = this.options.sessionIdentity?.(target);
    const others = this.options.conductorChat ? (this.options.sessionOwners?.() ?? []).filter(owner => owner.agentId !== target && owner.number && !this.closed(owner.agentId))
      .map(({ agentId, number, role }) => ({ agentId, number, ...(role ? { role } : {}) })) : [];
    const withIdentity = (queued: (typeof waiting)[number]): TItem => ({ ...queued.item, routing: { ...queued.item.routing!, agentId: target,
      ...(identity || others.length ? { identity: { ...identity, ...(others.length ? { owners: others } : {}) } } : {}) } });
    if (target === this.agentId) {
      for (const queued of waiting) this.assignedSends.splice(this.assignedSends.indexOf(queued), 1);
      this.events.onQueueChanged?.(this.queueLength);
      const items = waiting.map(withIdentity);
      for (const item of items) this.noteTopic(target, "user", item.text);
      const first = items[0]!;
      void this.sendAndDrainQueue(first.text, first.attachments, first.execution, true, first.onStarted, items);
      return;
    }
    const lane = this.deliveryLane(target) ?? this.lanes.find(value => value.agentId === target);
    if (!lane) return;
    const ledger = waiting.some(queued => (queued.item as { ledger?: unknown }).ledger) ? this.queueLedger() : undefined;
    this.taking.add(target);
    let batch: { readonly queued: (typeof waiting)[number][]; readonly dispatchId?: string };
    try {
      if (ledger) {
        const taken = await ledger.take(target);
        if (!taken.items.length || !taken.dispatchId) {
          if (taken.hold) log.info("routing.ledger.held", { agentId: target, hold: taken.hold });
          return;
        }
        const ids = new Set(taken.items.map(entry => entry.id));
        const mine = this.assignedSends.filter(queued => queued.target === target && ids.has((queued.item as { ledgerId?: string }).ledgerId ?? ""));
        if (mine.length !== taken.items.length) log.info("routing.ledger.foreign", { agentId: target, dispatchId: taken.dispatchId, taken: taken.items.length, own: mine.length });
        batch = { queued: mine, dispatchId: taken.dispatchId };
      } else batch = { queued: [waiting[0]!] };
    } catch (error) {
      log.warn("routing.ledger.take.failed", { agentId: target, error: errorMessage(error) });
      batch = { queued: [waiting[0]!] };
    } finally {
      this.taking.delete(target);
    }
    if (!batch.queued.length || this.disposed) return;
    for (const queued of batch.queued) this.assignedSends.splice(this.assignedSends.indexOf(queued), 1);
    this.events.onQueueChanged?.(this.queueLength);
    const items = batch.queued.map(withIdentity);
    for (const item of items) this.noteTopic(target, "user", item.text);
    const decision = this.laneDecision?.lane === lane;
    if (decision) { this.laneDecision = undefined; this.events.onDecision?.(this.pendingDecisionRunId ?? null); }
    void this.runOnLane(lane, items.length === 1 ? items[0]! : items, decision, batch.dispatchId);
  }

  /**
   * Asks the plugin to move messages that wait for a busy, hidden or closed session to a free one (`reroute`), then
   * delivers. `force` asks even when nothing waits in this window (the owner window's shown owners changed).
   */
  private async rerouteWaiting(force = false): Promise<void> {
    if (!this.options.router || !this.agentId || this.disposed) return;
    if (!force && !this.assignedSends.length) return;
    if (this.rerouting) { if (!force) return; await this.rerouting.catch(() => undefined); }
    const run = (async () => {
      let moves: readonly RoutingMove[] = [];
      try { moves = await this.options.router!.reroute(this.agentId!, this.options.chatId ?? this.agentId!, this.routingState(true)); }
      catch (error) { log.warn("routing.reroute.failed", { agentId: this.agentId, error: errorMessage(error) }); }
      for (const move of moves) this.applyMove(move);
    })();
    this.rerouting = run;
    try { await run; } finally { if (this.rerouting === run) this.rerouting = undefined; }
    // Delivery only: another reroute waits for the next change instead of repeating at once.
    if (!this.disposed) this.sessionFreed(false);
  }

  /** One message the plugin moved: it now waits for its new session, which says it took it from a free session. */
  private applyMove(move: RoutingMove): void {
    const queued = this.assignedSends.find(value => (value.item as { ledgerId?: string }).ledgerId === move.id);
    if (!queued) return;
    log.info("routing.distributed", { messageId: move.messageId, preferred: move.from, agentId: move.to, reason: move.reason });
    if (move.to !== this.agentId && !this.lanes.some(lane => lane.agentId === move.to)) {
      this.lanes.push({ agentId: move.to, created: this.options.sessionStarted?.(move.to) === true, busy: false, cancelRequested: false, followUps: [] });
    }
    queued.target = move.to;
    queued.item = { ...queued.item, routing: { ...queued.item.routing, agentId: move.to } };
    this.traceRoute(queued.item.execution, { agentId: move.to, selection: "free" });
  }

  /** Withdraws a routed input from the ledger of the session it waits for; false when the ledger refused. */
  private async ledgerWithdraw(agentId: string, itemId: string): Promise<boolean> {
    const ledger = this.queueLedger();
    if (!ledger) return true;
    try { await ledger.withdraw(agentId, itemId); return true; }
    catch (error) {
      log.info("routing.withdraw.refused", { agentId, itemId, reason: error instanceof LedgerRefusal ? error.code : errorMessage(error) });
      return false;
    }
  }
}

/** The chat's words for why the plugin chose a session, when its router gave none of its own. */
function routingExplanation(decision: RoutingDecision): string | undefined {
  switch (decision.reasonCode) {
    case "sessionTab": return localize("routing.sessionTab");
    case "interview": return localize("routing.interview");
    case "addressed": return localize("routing.addressed", decision.addressedNumber ?? decision.number ?? decision.agentId);
    case "target": return localize("routing.target", decision.heldTarget ?? decision.number ?? decision.agentId);
    case "newSessionTab": return localize("routing.newSessionTab");
    case "fallback-unavailable": return localize("routing.fallback.unavailable");
    case "fallback-stalled": return localize("routing.fallback.stalled");
    default: return undefined;
  }
}

/** A routing refusal as the chat shows it, by its code; any other failure keeps its own message. */
function routingFailure(error: unknown, primaryNumber: string): Error {
  // By the refusal's code, which a RoutingRefusal and the plugin's error document both carry.
  const code = error instanceof RoutingRefusal ? error.code : (error as { code?: unknown } | undefined)?.code;
  if (code === "owners_all_hidden") return Object.assign(new Error(localize("routing.allOwnersHidden")), { code });
  if (code === "owner_primary_hidden") return Object.assign(new Error(localize("routing.primaryHidden", primaryNumber)), { code });
  return error instanceof Error ? error : new Error(String(error));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
