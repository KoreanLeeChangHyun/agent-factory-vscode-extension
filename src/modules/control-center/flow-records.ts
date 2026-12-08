/**
 * The owner window's flow records on the host (refactoring unit 30 lane 5, moved from the control center window): the
 * chats' routing and output observations kept in VS Code storage, the project's owner set as the plugin records it
 * (`ProjectOwners`, unit E9), the tracked requests the owner window and the chats show, and settling cached runs and
 * messages from the plugin's run records. The window hands this part its flow screen, storage, task records and run
 * reads (`FlowRecordsPort`); nothing here starts or resumes a run.
 */
import { localize } from "../../common/localization";
import { describeError, diagnostics } from "../../common/diagnostics";
import type { ProjectTaskEntry, TeamRoomSummary } from "../../protocol/messages";
import type { RequestTrackingMessage } from "../../protocol/features/control-center";
import type { SessionLabelRequest } from "../../protocol/features/work-chat";
import { MessageFlowStore, type ChatOutput, type ConversationFlow, type FlowRoute, type MessageRoute } from "../chat";
import { ProjectOwners, type OwnerSetPort } from "../owners";
import { runStartedAt, trackRequests, type TrackedRequest } from "./request-ledger";

// The window's log, as before the move: owner and flow events stay under host.control.
const log = diagnostics("host.control");

const FLOWS_KEY = "agentFactory.controlCenter.messageFlows";
/** A failed message-reference scan reads every run request of a conductor, so it is retried slowly. */
const MESSAGE_RECHECK_MS = 5 * 60_000;
/** Task records older than this are read again when a chat asks for its tracked requests. */
const REQUEST_ENTRIES_MAX_AGE_MS = 10_000;
/** How often the conductor screen asks again about a shown run that has not ended yet. */
const FLOW_RECHECK_MS = 15_000;
/** How long after a query's work ended its report is looked for at the fast cadence. */
const REPORT_FRESH_MS = 10 * 60_000;

/** The chats' side of request tracking: publish updates to the open chats of a project and reveal a request there. */
export interface RequestBridge {
  publish(root: string, requests: readonly TrackedRequest[]): void;
  reveal(root: string, message: Extract<RequestTrackingMessage, { type: "requests.reveal" }>): Promise<boolean>;
}

/** The project's work tab (view "flow") as this part posts to it. */
export interface FlowScreen {
  readonly ready: boolean;
  readonly closed: boolean;
  /** The owner marks last posted to the work tab, so unchanged marks are not posted again. */
  ownersPosted?: string;
  /** The flow records and owner display last posted to the work tab, so the same snapshot is not posted (and drawn) again. */
  flowPosted?: { readonly chats: readonly ConversationFlow[]; readonly display: string };
  flowSelection?: { chatId: string; messageId?: string };
  readonly panel: { readonly webview: { postMessage(message: unknown): PromiseLike<boolean> } };
}

/** VS Code storage (global state); flow records are UI observations, never execution state. */
export interface FlowStorage {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

/** The plugin's run reads this part settles records with (the window's team records, read-only). */
export interface FlowRuns {
  requestStalls?(root: string): Promise<readonly string[]>;
  runStatus?(root: string, agentId: string, runId: string): Promise<string>;
  runExecution?(root: string, agentId: string, runId: string): Promise<{ readonly model?: string; readonly reasoningEffort?: string } | undefined>;
  runContext?(root: string, agentId: string, runId: string): Promise<{ readonly usedTokens: number; readonly contextWindowTokens: number } | undefined>;
  compactedContext?(root: string, agentId: string): Promise<{ readonly usedTokens: number; readonly contextWindowTokens?: number; readonly compactedAt: string } | undefined>;
  messageRuns?(root: string, conductorId: string, messageIds: readonly string[]): Promise<Readonly<Record<string, { readonly agentId: string; readonly runId: string }>>>;
  reportRuns?(root: string, conductorId: string, parentRunIds: readonly string[]): Promise<Readonly<Record<string, { readonly agentId: string; readonly runId: string }>>>;
}

export interface FlowRecordsPort {
  /** The project's work tab, open or not. */
  screen(root: string): FlowScreen | undefined;
  storage(): FlowStorage | undefined;
  runs(): FlowRuns | undefined;
  readTasks(root: string): Promise<readonly ProjectTaskEntry[]>;
  /** Each conductor chat's owner marks, read from the chats; undefined when no chat provides them. */
  ownerMarks(root: string): readonly unknown[] | undefined;
  /** A chat's session tabs must show the changed owners, labels or roles. */
  sessionsChanged(root: string, chatId: string): void;
}

type Own = { agentId: string; runId: string };

export class FlowRecordsHost {
  private readonly flows = new Map<string, MessageFlowStore>();
  private flowSave?: ReturnType<typeof setTimeout>;
  private flowWrite: Promise<void> = Promise.resolve();
  /** Session label edits run one after another. */
  public labelWrite: Promise<void> = Promise.resolve();
  private readonly flowSettling = new Set<string>();
  private requestBridge?: RequestBridge;
  private readonly requestEntries = new Map<string, { readonly entries: readonly ProjectTaskEntry[]; readonly readAt: number }>();
  /** The plugin's stall verdict, read with the task records; the screen never judges a stall itself. */
  private readonly requestStalls = new Map<string, ReadonlySet<string>>();
  private readonly requestTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly flowDeliveries = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly requestsPosted = new Map<string, string>();
  private readonly flowChecked = new Map<string, number>();

  /** Each project's owner set as the plugin records it (unit E9, P13; modules/owners ProjectOwners). */
  public readonly owners: ProjectOwners;

  public constructor(private readonly port: FlowRecordsPort) {
    this.owners = new ProjectOwners({
      chats: root => this.flowStore(root).snapshot(),
      kept: () => this.port.storage(),
      changed: root => this.ownerSetChanged(root),
      unavailable: () => new Error(localize("ownerRoom.unavailable")),
      warn: (event, { error, ...fields }) => log.warn(event, { ...fields, ...(error === undefined ? {} : { error: describeError(error) }) })
    });
  }

  /** The open and loaded work tab of the project. */
  private openScreen(root: string): FlowScreen | undefined {
    const screen = this.port.screen(root);
    return screen?.ready && !screen.closed ? screen : undefined;
  }

  public flowStore(root: string): MessageFlowStore {
    let store = this.flows.get(root);
    if (!store) {
      const saved = this.port.storage()?.get<Record<string, readonly ConversationFlow[]>>(FLOWS_KEY)?.[root];
      store = new MessageFlowStore(Array.isArray(saved) ? saved : []);
      this.flows.set(root, store);
    }
    return store;
  }

  private scheduleSave(delay: number): void {
    if (!this.flowSave) this.flowSave = setTimeout(() => { this.flowSave = undefined; this.saveFlows(); }, delay);
  }

  public recordFlow(root: string, chatId: string, title: string, event: { route: MessageRoute } | { output: ChatOutput }, sessionRole?: ConversationFlow["sessionRole"]): void {
    this.flowStore(root).record(chatId, title, event);
    this.flowStore(root).rename(chatId, title, sessionRole);
    // Routing changes are delivered at once; streamed output (one event per chunk) is coalesced.
    if ("route" in event) {
      const center = this.openScreen(root);
      if (center) void this.deliverFlows(root, center);
      // A conductor chat's session the plugin has not numbered yet takes the plugin's next number (unit E9).
      if ((sessionRole ?? this.flowStore(root).snapshot().find(chat => chat.chatId === chatId)?.sessionRole) === "conductor") void this.owners.numberRecorded(root, chatId);
    } else this.scheduleFlowDelivery(root);
    // Coalesce streaming UI snapshots. This storage is never execution state; dispose() flushes a pending save.
    this.scheduleSave(1000);
    this.scheduleRequests(root);
  }

  /** Streaming records one event per chunk; the open screen receives at most one complete snapshot per interval. */
  private scheduleFlowDelivery(root: string): void {
    if (this.flowDeliveries.has(root)) return;
    this.flowDeliveries.set(root, setTimeout(() => {
      this.flowDeliveries.delete(root);
      const center = this.openScreen(root);
      if (!center) return;
      if (center.flowSelection) { void this.deliverFlows(root, center); return; }
      void this.postFlowSnapshot(root, center)?.catch(() => false);
    }, 100));
  }

  public pendingQuery(root: string, chatId: string, messageId: string): boolean {
    return Boolean(this.flowStore(root).pending(chatId, messageId));
  }

  /** The recorded routing state of one message, kept across host restarts. */
  public recordedRoute(root: string, chatId: string, messageId: string): FlowRoute | undefined {
    return this.flowStore(root).snapshot().find(chat => chat.chatId === chatId)?.routes.find(route => route.messageId === messageId);
  }

  /** The owner set changed: the window and every conductor chat of the project show it again. */
  private ownerSetChanged(root: string): void {
    const center = this.openScreen(root);
    if (center) void this.deliverFlows(root, center);
    for (const chat of this.flowStore(root).snapshot()) this.port.sessionsChanged(root, chat.chatId);
  }

  private chat(root: string, chatId: string): ConversationFlow | undefined { return this.flowStore(root).snapshot().find(item => item.chatId === chatId); }

  /** A session's fixed number and the role the Human assigned to it, as the session itself is told. */
  public sessionIdentity(root: string, chatId: string, agentId: string): { readonly number?: string; readonly role?: string } | undefined {
    const store = this.flowStore(root), role = store.sessionRole(chatId, agentId), chat = this.chat(root, chatId);
    const number = chat?.sessionRole === "conductor" ? this.owners.number(root, chat, agentId) : store.sessionNumber(chatId, agentId);
    return number || role ? { ...(number ? { number } : {}), ...(role ? { role } : {}) } : undefined;
  }

  public sessionClosed(root: string, chatId: string, agentId: string): boolean {
    return this.owners.closed(root, this.chat(root, chatId), agentId) ?? this.flowStore(root).sessionClosed(chatId, agentId);
  }

  /** Closes or reopens an owner session through the plugin (Human 2026-11-10, message 79079e3b); false when it refuses. */
  public setSessionClosed(root: string, chatId: string, agentId: string, closed: boolean): Promise<boolean> {
    return this.owners.setClosed(root, this.chat(root, chatId), agentId, closed);
  }

  /** A conductor chat's numbered Main sessions with their roles, in number order, for that chat's session tabs. */
  public sessionIdentities(root: string, chatId: string): readonly { readonly agentId: string; readonly number?: string; readonly role?: string; readonly closed?: true }[] {
    return this.owners.sessions(root, this.chat(root, chatId));
  }

  /** A conductor chat's held target (`#N`, the plugin's owner set); undefined for automatic assignment. */
  public sessionTarget(root: string, chatId: string): { readonly agentId: string; readonly number: string } | undefined {
    return this.owners.target(root, this.chat(root, chatId));
  }

  /** The owners the window shows (the plugin's `shown`, `hidden`, limit and "+" verdict). */
  public sessionDisplay(root: string): { count: number; agentIds: string[]; open: number; canAdd: boolean } {
    const { count, agentIds, open, canAdd } = this.owners.display(root);
    return { count, agentIds: [...agentIds], open, canAdd };
  }

  public setOwnerSetPort(port: (root: string) => Promise<OwnerSetPort | undefined>): void { this.owners.setPort(port); }

  /** Queues a session label edit after the earlier ones; a failure reaches `notice`. */
  public editLabel(root: string, center: FlowScreen, message: SessionLabelRequest, notice: (error: unknown) => Promise<void>): void {
    this.labelWrite = this.labelWrite.then(() => this.editSessionLabel(root, center, message)).catch(error => notice(error));
  }

  private async editSessionLabel(root: string, center: FlowScreen, message: SessionLabelRequest): Promise<void> {
    const result = { ...message, type: "work.session.label.result" as const };
    try {
      const storage = this.port.storage();
      if (!storage) throw new Error(localize("work.sessionLabel.unavailable"));
      // Serialize with observation writes, and publish the new annotation to routing only after it is durable.
      const writing = this.flowWrite.then(async () => {
        const store = this.flowStore(root), draft = new MessageFlowStore(store.snapshot());
        if (!draft.setSessionLabel(message.chatId, message.agentId, message.label)) throw new Error(localize("work.sessionLabel.unavailable"));
        const sessionLabels = draft.snapshot().find(chat => chat.chatId === message.chatId)!.sessionLabels;
        const snapshots = Object.fromEntries([...this.flows].map(([project, flow]) => [project, flow.snapshot().map(chat =>
          project === root && chat.chatId === message.chatId ? { ...chat, sessionLabels } : chat)]));
        await storage.update(FLOWS_KEY, { ...storage.get<Record<string, readonly ConversationFlow[]>>(FLOWS_KEY), ...snapshots });
        store.setSessionLabel(message.chatId, message.agentId, message.label);
      });
      this.flowWrite = writing.catch(() => undefined);
      await writing;
      // The plugin's owner set keeps the label of a started owner too (K18), for the owners' room and routing.
      const chat = this.flowStore(root).snapshot().find(item => item.chatId === message.chatId);
      await this.owners.label(root, chat, message.agentId, message.label);
      await this.deliverFlows(root, center);
      this.port.sessionsChanged(root, message.chatId);
      await center.panel.webview.postMessage(result);
    } catch (error) {
      await center.panel.webview.postMessage({ ...result, error: error instanceof Error ? error.message : String(error) });
    }
  }

  public async dismissPendingQuery(root: string, chatId: string, messageId: string): Promise<boolean> {
    const store = this.flowStore(root), route = store.pending(chatId, messageId);
    if (!route) return false;
    const index = store.snapshot().find(chat => chat.chatId === chatId)!.routes.indexOf(route);
    if (!store.dismissPending(chatId, messageId)) return false;
    try { await this.saveFlows(true); }
    catch (error) { store.restorePending(chatId, route, index); throw error; }
    const center = this.openScreen(root);
    if (center) await this.deliverFlows(root, center);
    this.publishRequests(root);
    return true;
  }

  /** Keeps the flow screen's chat name in step with a renamed or fixed-name chat. */
  public renameFlowChat(root: string, chatId: string, title: string, sessionRole?: ConversationFlow["sessionRole"]): void {
    if (!this.flowStore(root).rename(chatId, title, sessionRole)) return;
    const center = this.openScreen(root);
    if (center) void this.deliverFlows(root, center);
    this.scheduleSave(250);
  }

  /**
   * Shows the conductor chats the plugin demoted (unit E8, `conductor-on|recover` `demoted`) as soloist chats (Human
   * 2026-11-25, messages 14073c41, 75d2077c): owner window, numbering and routing count only the kept conductor's owners.
   * Soloist chats never change; records and former owner numbers stay. Returns the IDs whose flow record changed.
   */
  public async showDemotedConductors(root: string, chatIds: readonly string[], title: (chat: ConversationFlow) => string): Promise<readonly string[]> {
    const store = this.flowStore(root);
    const demoted = store.snapshot().filter(chat => chat.sessionRole === "conductor" && chatIds.includes(chat.chatId));
    for (const chat of demoted) store.demoteConductor(chat.chatId, title(chat));
    if (!demoted.length) return [];
    await this.saveFlows(true);
    const center = this.openScreen(root);
    if (center) await this.deliverFlows(root, center);
    this.ownersChanged(root, true);
    for (const chat of demoted) this.port.sessionsChanged(root, chat.chatId);
    return demoted.map(chat => chat.chatId);
  }

  /** Forgets this project's flow records and saves that; returns how many chats were recorded. */
  public async forget(root: string): Promise<number> {
    const count = this.flowStore(root).snapshot().length;
    this.flows.set(root, new MessageFlowStore());
    this.requestEntries.set(root, { entries: [], readAt: Date.now() });
    for (const key of this.flowChecked.keys()) if ((JSON.parse(key) as unknown[])[0] === root) this.flowChecked.delete(key);
    const write = this.flowWrite.then(async () => {
      const storage = this.port.storage();
      if (!storage) throw new Error("Message flow storage is unavailable");
      await storage.update(FLOWS_KEY, { ...storage.get<Record<string, readonly ConversationFlow[]>>(FLOWS_KEY), [root]: [] });
    });
    this.flowWrite = write.catch(() => undefined);
    await write;
    return count;
  }

  /** The chats that show tracked requests: they receive every update and can ask to reveal a request. */
  public setRequestBridge(bridge: RequestBridge): void { this.requestBridge = bridge; }

  /** Reveals a request in its chat; false when no open chat shows it. */
  public async reveal(root: string, message: Extract<RequestTrackingMessage, { type: "requests.reveal" }>): Promise<boolean> {
    return await this.requestBridge?.reveal(root, message) ?? false;
  }

  /** One computation for the conductor screen and the chats, so both show the same state for the same request. */
  public trackedRequests(root: string): readonly TrackedRequest[] {
    return trackRequests({ flows: this.flowStore(root).snapshot(), entries: this.requestEntries.get(root)?.entries ?? [], stalls: this.requestStalls.get(root) });
  }

  /** The task records a refresh of the work list read, shared with request tracking. */
  public tasksRead(root: string, entries: readonly ProjectTaskEntry[]): void {
    this.requestEntries.set(root, { entries, readAt: Date.now() });
    this.scheduleRequests(root);
  }

  /**
   * A chat opened or asked again: read the task records it depends on when they are older than the refresh interval,
   * settle cached runs and messages from the runtime records, then publish. Nothing here starts or resumes a run.
   */
  public async refreshRequests(root: string, force = false): Promise<void> {
    const known = this.requestEntries.get(root);
    if (force || !known || Date.now() - known.readAt > REQUEST_ENTRIES_MAX_AGE_MS) {
      const [entries, stalls] = await Promise.all([this.port.readTasks(root).catch(() => undefined), this.port.runs()?.requestStalls?.(root).catch(() => undefined)]);
      if (entries) this.requestEntries.set(root, { entries, readAt: Date.now() });
      if (stalls) this.requestStalls.set(root, new Set(stalls));
    }
    await this.settleFlows(root, undefined, force);
    this.publishRequests(root);
  }

  /** The Human confirmed a delivered result. A UI record only: it never changes a run, a task or an approval. */
  public acknowledgeRequest(root: string, chatId: string, messageId: string): boolean {
    const request = this.trackedRequests(root).find(item => item.chatId === chatId && item.messageId === messageId);
    // A delivered result, or an interview or planning phase waiting on the Human, can be closed; never running work.
    const closable = request?.stage === "result-check" || ((request?.stage === "interviewing" || request?.stage === "planning") && request.next === "user");
    if (!closable || !this.flowStore(root).acknowledge(chatId, messageId)) return false;
    this.scheduleSave(250);
    const center = this.openScreen(root);
    if (center) void this.deliverFlows(root, center);
    this.publishRequests(root);
    return true;
  }

  public scheduleRequests(root: string): void {
    if (this.requestTimers.has(root)) return;
    this.requestTimers.set(root, setTimeout(() => { this.requestTimers.delete(root); this.publishRequests(root); }, 200));
  }

  public publishRequests(root: string): void {
    const requests = this.trackedRequests(root);
    const serialized = JSON.stringify(requests);
    if (this.requestsPosted.get(root) === serialized) return;
    this.requestsPosted.set(root, serialized);
    const center = this.openScreen(root);
    if (center) void Promise.resolve(center.panel.webview.postMessage({ type: "requests.state", requests })).catch(() => false);
    this.requestBridge?.publish(root, requests);
  }

  public saveFlows(propagateFailure = false): Promise<void> {
    const store = this.port.storage();
    if (!store) return Promise.resolve();
    const writing = this.flowWrite.then(async () => {
      const saved = store.get<Record<string, readonly ConversationFlow[]>>(FLOWS_KEY) ?? {};
      await store.update(FLOWS_KEY, { ...saved, ...Object.fromEntries([...this.flows].map(([root, flow]) => [root, flow.snapshot()])) });
    });
    this.flowWrite = writing.catch(error => { console.error("Unable to save message flow observations", error); });
    return propagateFailure ? writing : this.flowWrite;
  }

  /**
   * A chat stops reporting its runs once it closes, so a finished run would stay "running" here. Read the recorded
   * state of every run still shown as unfinished; an end state replaces the lost observation, nothing else changes.
   */
  public async settleFlows(root: string, center?: FlowScreen, force = false): Promise<void> {
    const runs = this.port.runs(), read = runs?.runStatus;
    if (!read || this.flowSettling.has(root)) return;
    this.flowSettling.add(root);
    try {
      const store = this.flowStore(root);
      let changed = false;
      // A cached message without an observed run: its runtime request carries the message reference when it started.
      const find = runs.messageRuns;
      const unlinked = store.unlinked().filter(item => force || (this.flowChecked.get(JSON.stringify([root, "message", item.messageId])) ?? 0) <= Date.now());
      const conductors = new Map<string, typeof unlinked[number][]>();
      for (const item of unlinked) {
        // Every session of one conductor (main-…, main-…-c2) records under the conductor's own identity.
        const conductor = item.agentId?.replace(/-c\d+$/, "");
        if (conductor) conductors.set(conductor, [...conductors.get(conductor) ?? [], item]);
      }
      for (const [conductor, items] of find ? conductors : []) {
        const found = await find!(root, conductor, items.map(item => item.messageId)).catch(() => undefined);
        for (const item of items) {
          const key = JSON.stringify([root, "message", item.messageId]);
          // A failed read is not absence: the message stays unconfirmed and is asked again later.
          if (!found) { this.flowChecked.set(key, Date.now() + MESSAGE_RECHECK_MS); continue; }
          const run = found[item.messageId];
          if (!run) { if (store.markAbsent(item.chatId, item.messageId)) changed = true; continue; }
          const status = await read(root, run.agentId, run.runId).catch(() => "unknown");
          if (store.link(item.chatId, item.messageId, { ...run, status })) changed = true;
        }
      }
      if (await this.linkReports(root, runs, read, force)) changed = true;
      for (const run of store.unfinished()) {
        // A run still in progress (or unreadable) is asked again on a slower cadence; opening or refreshing asks now.
        const key = JSON.stringify([root, run.agentId, run.runId]);
        if (!force && (this.flowChecked.get(key) ?? 0) > Date.now()) continue;
        // A deleted run never reaches an end state; settle it instead of asking every 15 seconds forever.
        const status = await read(root, run.agentId, run.runId)
          .catch((error: unknown) => (error as { code?: unknown } | undefined)?.code === "file_not_found" ? "cancelled" : undefined);
        if (status && store.settle(run.agentId, run.runId, status)) { changed = true; this.flowChecked.delete(key); }
        else this.flowChecked.set(key, Date.now() + FLOW_RECHECK_MS);
      }
      const execution = runs.runExecution;
      const missing = execution ? store.missingExecution().filter(run => force ||
        (this.flowChecked.get(JSON.stringify([root, "execution", run.agentId, run.runId])) ?? 0) <= Date.now()) : [];
      // The runs are asked side by side, so the plugin reads them in one call (`RunRecords`); missing or unreadable
      // metadata does not cause per-tick reads. A deleted run has none to fill: it is not asked again.
      await Promise.all(missing.map(async run => {
        let deleted = false;
        const metadata = await execution!(root, run.agentId, run.runId)
          .catch((error: unknown) => { deleted = (error as { code?: unknown } | undefined)?.code === "file_not_found"; return undefined; });
        if (metadata && store.fillExecution(run.agentId, run.runId, metadata)) changed = true;
        this.flowChecked.set(JSON.stringify([root, "execution", run.agentId, run.runId]), deleted ? Infinity : Date.now() + MESSAGE_RECHECK_MS);
      }));
      if (!changed) return;
      this.scheduleSave(250);
      const screen = center ?? this.port.screen(root);
      if (screen?.ready && !screen.closed) await this.deliverFlows(root, screen);
      this.publishRequests(root);
    } finally {
      this.flowSettling.delete(root);
    }
  }

  /** A report the chat never observed (it carries no message reference) is found by the run it continues. */
  private async linkReports(root: string, runs: FlowRuns, read: NonNullable<FlowRuns["runStatus"]>, force: boolean): Promise<boolean> {
    const store = this.flowStore(root), reports = runs.reportRuns;
    let changed = false;
    const awaiting = reports ? trackRequests({ flows: store.snapshot(), entries: this.requestEntries.get(root)?.entries ?? [] })
      .filter(item => item.reason === "awaiting-report" && (force || (this.flowChecked.get(JSON.stringify([root, "report", item.id])) ?? 0) <= Date.now())) : [];
    // A report names the run that dispatched the work, which need not be the request's latest run (observed
    // 2026-10-29: an earlier stop report became the latest run, so the later completion report was never linked).
    const parents = new Map<string, { chatId: string; id: string; own: Own[] }[]>();
    for (const item of awaiting) {
      const own = item.runs.filter(run => run.kind === "conductor" || run.kind === "report").map(run => ({ agentId: run.agentId, runId: run.runId }));
      const conductor = own.at(-1)?.agentId.replace(/-c\d+$/, "");
      if (conductor) parents.set(conductor, [...parents.get(conductor) ?? [], { chatId: item.chatId, id: item.id, own }]);
    }
    for (const [conductor, items] of parents) {
      const found = await reports!(root, conductor, [...new Set(items.flatMap(item => item.own.map(run => run.runId)))]).catch(() => undefined);
      for (const item of items) {
        // A report follows its work within seconds; asking every 5 minutes left a freshly ended query at "보고 대기"
        // after its report had arrived (observed 2026-10-29). Older waits keep the slow cadence.
        const fresh = Date.now() - (Date.parse(awaiting.find(value => value.id === item.id)?.updatedAt ?? "") || 0) < REPORT_FRESH_MS;
        this.flowChecked.set(JSON.stringify([root, "report", item.id]), Date.now() + (fresh ? FLOW_RECHECK_MS : MESSAGE_RECHECK_MS));
        // Only a report that started after every run the request already has continues it.
        const latest = Math.max(...item.own.map(run => runStartedAt(run.runId) ?? 0));
        const next = item.own.flatMap(parent => {
          const report = found?.[parent.runId];
          return report && (runStartedAt(report.runId) ?? 0) > latest ? [{ parent, report }] : [];
        }).sort((left, right) => (runStartedAt(left.report.runId) ?? 0) - (runStartedAt(right.report.runId) ?? 0)).at(-1);
        if (!next) continue;
        const status = await read(root, next.report.agentId, next.report.runId).catch(() => "unknown");
        if (store.linkReport(item.chatId, { ...next.report, status }, next.parent)) changed = true;
      }
    }
    return changed;
  }

  /** Posts the owner marks to the project's work tab when they changed (or always, when forced). */
  public ownersChanged(root: string, force = false): void {
    const center = this.openScreen(root);
    const chats = center && this.port.ownerMarks(root);
    if (!center || !chats) return;
    const signature = JSON.stringify(chats);
    if (!force && center.ownersPosted === signature) return;
    center.ownersPosted = signature;
    void Promise.resolve(center.panel.webview.postMessage({ type: "control.flow.owners", chats })).catch(() => false);
  }

  /**
   * Posts the flow snapshot unless this screen already has the same one. The store replaces a chat's record whenever it
   * changes, so the same records mean the same snapshot: a route event that changed nothing, or a delivery right after
   * another, is not serialized and drawn again (measured 2026-11-15: every route event posted the snapshot, the owner
   * marks and the requests, three full repaints of the owner window).
   */
  private postFlowSnapshot(root: string, center: FlowScreen, force = false): Promise<boolean> | undefined {
    const chats = this.flowStore(root).snapshot(), sessionDisplay = this.sessionDisplay(root);
    const owners = this.owners.set(root)?.current();
    const display = JSON.stringify([sessionDisplay, owners?.chats ?? null]);
    const posted = center.flowPosted;
    if (!force && posted && posted.display === display && posted.chats.length === chats.length && posted.chats.every((chat, index) => chat === chats[index])) return undefined;
    center.flowPosted = { chats, display };
    return Promise.resolve(center.panel.webview.postMessage({ type: "control.flow.snapshot", sessionDisplay, chats: this.owners.regroup(chats).map(chat => this.owners.shown(root, chat)) }));
  }

  /** `force` answers a screen that just loaded or asked to refresh: it receives everything, even when nothing changed. */
  public async deliverFlows(root: string, center: FlowScreen, force = false): Promise<void> {
    await this.postFlowSnapshot(root, center, force);
    this.ownersChanged(root, force);
    // A newly opened screen always receives the tracked requests, even when they did not change.
    if (force) this.requestsPosted.delete(root);
    this.publishRequests(root);
    if (center.flowSelection) {
      const selection = center.flowSelection;
      if (await center.panel.webview.postMessage({ type: "control.flow.selection", ...selection }) && center.flowSelection === selection) center.flowSelection = undefined;
    }
  }

  /**
   * Each owner session's context usage from its latest run's record, so the work tab shows how full every owner is
   * (Human 2026-11-11, message 17cd5370: proposal "담당자 컨텍스트·보조자 표시 통일"). Only the work tab asks.
   */
  public async ownerContext(root: string, view: string): Promise<Record<string, { readonly usedTokens: number; readonly contextWindowTokens: number }> | undefined> {
    const runsPort = this.port.runs(), read = runsPort?.runContext;
    if (!read || view !== "flow") return undefined;
    const runs = new Map<string, Set<string>>();
    for (const chat of this.flowStore(root).snapshot()) for (const output of chat.outputs) for (const run of output.runs) {
      if (run.agentId && run.runId) runs.set(run.agentId, (runs.get(run.agentId) ?? new Set<string>()).add(run.runId));
    }
    const found: Record<string, { readonly usedTokens: number; readonly contextWindowTokens: number }> = {};
    // A run that just started has no reading until its first model reply; until then the owner keeps its previous run's
    // reading instead of showing none (Human 2026-11-14, "진행 중일때 컨텍스트가 안나오는데 이부분도 버그").
    // A compaction after those runs (Human 2026-11-16, message cc65f550) left the newer reading; run IDs start with
    // their creation time, so a run created before the compaction reads older than it.
    await Promise.all([...runs].map(async ([agentId, ids]) => {
      const compacted = await runsPort.compactedContext?.(root, agentId).catch(() => undefined);
      const compactedStamp = compacted ? "run-" + compacted.compactedAt.replace(/[-:.]/g, "") : undefined;
      for (const runId of [...ids].sort().reverse().slice(0, 3)) {
        const usage = await read(root, agentId, runId).catch(() => undefined);
        const window = compacted?.contextWindowTokens ?? usage?.contextWindowTokens;
        if (compacted && compactedStamp && runId < compactedStamp && window) {
          found[agentId] = { usedTokens: compacted.usedTokens, contextWindowTokens: window }; return;
        }
        if (usage) { found[agentId] = usage; return; }
      }
    }));
    return found;
  }

  /** A session room is named after its lead's chat: the label the user gave that session, else the chat's title.
   * The project room keeps its own name. */
  public labelRooms(root: string, rooms: readonly TeamRoomSummary[]): readonly TeamRoomSummary[] {
    const chats = this.flowStore(root).snapshot();
    return rooms.map(room => {
      if (room.kind === "project") return room;
      const chat = chats.find(item => item.routes.some(route => route.agentId === room.room)
        || item.outputs.some(output => output.runs.some(run => run.agentId === room.room)));
      const label = chat ? chat.sessionLabels?.[room.room] ?? chat.title : undefined;
      return label ? { ...room, label } : room;
    });
  }

  /** Flushes a pending save and stops the delivery timers. */
  public dispose(): void {
    if (this.flowSave) { clearTimeout(this.flowSave); this.flowSave = undefined; this.saveFlows(); }
    for (const timer of this.requestTimers.values()) clearTimeout(timer);
    this.requestTimers.clear();
    for (const timer of this.flowDeliveries.values()) clearTimeout(timer);
    this.flowDeliveries.clear();
  }
}
