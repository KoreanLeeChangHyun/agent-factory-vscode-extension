/**
 * A chat's helpers on the host (refactoring unit 30 lane 3, moved from the chat panel manager): the helper list the chat
 * shows and how often it is read, the reports and continuations the plugin put on the chat's session ledgers taken when
 * the session is free (unit E7), whether delegated work of the conversation is still pending, and the Human's stop and
 * delete of one task. Helper numbers, report delivery and task records are the plugin's; the chat manager hands this part
 * its chats and their runtime connection (`HelpersPort`).
 */
import type { ExecutionOptions } from "../../common/types/agent-runtime";
import { describeError, diagnostics } from "../../common/diagnostics";
import { runStatus } from "../../common/run-status";
import type { OrphanQuestion, ScreenQueueItem } from "../../common/types/screen-snapshot";
import { localize } from "../../common/localization";
import type { WorkProfile } from "../../common/types/agent-models";
import type { TaskStopTarget } from "../../common/types/agent-runtime";
import type { ChatPanelState } from "../chat-panels/index";
import type { BackgroundOutcome } from "./background";
import { workflowHelpers } from "./numbers";
import { helperRequestChanges, waitingRequests, type HelperRequestChange } from "./requests";

// The chat manager's log, as before the move: helpers.*, reports.* events.
const hostLog = diagnostics("host.chat");

// agy answers /usage locally without a model turn; refresh it at most this often across panels.
const AGENT_REFRESH_INTERVAL_MS = 2_000;
const AGENT_IDLE_VISIBLE_REFRESH_INTERVAL_MS = 5_000;
const AGENT_IDLE_HIDDEN_REFRESH_INTERVAL_MS = 15_000;

/** One helper run as the runtime lists it and the chat shows it. */
export interface HelperChild {
  readonly agentId: string;
  readonly role: "work" | "verification";
  readonly status: string;
  readonly model?: string;
  readonly workProfile?: WorkProfile;
  readonly planProgress?: { readonly completed: number; readonly total: number };
  readonly activity?: string;
  readonly progressKey?: string;
  readonly runId?: string;
  readonly parentConversationId?: string;
  readonly currentConversation?: boolean;
  readonly taskMode?: string;
  readonly provider?: string;
  readonly reasoningEffort?: string;
  readonly dispatchedAt?: string;
  readonly startedAt?: string;
  readonly updatedAt?: string;
  readonly finishedAt?: string;
  readonly runUpdatedAt?: string;
  /** Its approvals, plans and questions waiting for the Human, its nested helpers' included (design-main-chat 26.6). */
  readonly pendingPermissions?: readonly unknown[];
}

/** The runtime commands the helper list uses; an optional one missing means that part is unavailable. */
export interface HelperRuntime<A extends HelperChild> {
  chatSessionIds?(primaryAgentId: string): Promise<readonly string[]>;
  listChildSessions(mainAgentId: string): Promise<readonly A[]>;
  advanceWorkflows?(mainAgentId: string, agents: readonly A[], drive?: boolean): Promise<readonly Record<string, unknown>[]>;
  helperNumbers?(helpers?: readonly string[]): Promise<Readonly<Record<string, Readonly<Record<string, number>>>>>;
  queueView?(agentId: string): Promise<readonly ScreenQueueItem[]>;
  backgroundState?(): Promise<Readonly<Record<string, { readonly finishedAt?: string }>>>;
  sessionConversationId?(agentId: string): Promise<string | undefined>;
  stopTask?(mainAgentId: string, target: { readonly type: "task.stop" } & TaskStopTarget): Promise<Record<string, unknown> | undefined>;
  deleteTask?(mainAgentId: string, workflowId: string, taskId: string): Promise<Record<string, unknown>>;
  listProjectTasks?(): Promise<readonly { readonly id: string; readonly mainAgentId?: string; readonly tasks: readonly { readonly id: string }[] }[]>;
  /** Task questions no chat can answer and ending one's wait (helper-ux HP L4). */
  orphanQuestions?(): Promise<readonly OrphanQuestion[]>;
  closeOrphanQuestion?(workAgentId: string, loopId: string): Promise<Record<string, unknown>>;
  /** The project snapshot lacks a part this extension needs even from its own plugin (helper-ux HP L2). */
  screenMismatch?(): { readonly pluginVersion: string | null; readonly missing: readonly string[] } | undefined;
}

/** A helper loop whose state changed to one the chat tells 사용자님 about (single-uiux L, Orca pattern 3). */
export interface HelperChange {
  readonly kind: "decision" | "failed" | "completed";
  readonly helper: { readonly agentId: string; readonly loopId: string; readonly title: string };
}

/**
 * The helper loops that changed since the chat's last list to a question, a failure or an end; a chat's first list after
 * it opened tells nothing (what ended before was not missed).
 */
export function helperChanges(previous: readonly Record<string, unknown>[] | undefined, next: readonly Record<string, unknown>[]): readonly HelperChange[] {
  if (!previous) return [];
  const before = new Map(previous.filter(flow => typeof flow.loopId === "string").map(flow => [flow.loopId as string, flow.status]));
  return next.flatMap(flow => {
    const loopId = flow.loopId, agentId = flow.workAgentId, status = typeof flow.status === "string" ? flow.status : "";
    const kind: HelperChange["kind"] | undefined = status === "needs-human-decision" ? "decision" : runStatus.failure.includes(status) ? "failed"
      : status === "completed" ? "completed" : undefined;
    if (typeof loopId !== "string" || typeof agentId !== "string" || !kind || !before.has(loopId) || before.get(loopId) === status) return [];
    const workflow = flow.workflow as { readonly title?: unknown } | undefined;
    return [{ kind, helper: { agentId, loopId, title: typeof workflow?.title === "string" ? workflow.title : "" } }];
  });
}

export type HelperConnection<C> = { readonly available: true; readonly client: C } | { readonly available: false; readonly diagnostic: string };

/** The chat's delegated runs and whether any is still running or not yet reported. */
export interface HelperDelegation {
  readonly pending: boolean;
  readonly runs: readonly { readonly agentId: string; readonly runId: string; readonly status: string; readonly sessionAgentId: string;
    readonly profile?: string; readonly provider?: string; readonly model?: string; readonly reasoningEffort?: string;
    readonly dispatchedAt?: string; readonly finishedAt?: string }[];
}

/** One chat as far as its helpers need it (the chat manager's panel). */
export interface HelperPanel {
  state: ChatPanelState;
  readonly disposed?: boolean;
  readonly sessionTransition?: Promise<void>;
  readonly pendingMessageIds?: ReadonlySet<string>;
  readonly runtimeClient?: unknown;
  readonly controller?: { collectLedger(execution?: Partial<ExecutionOptions>, session?: string): Promise<unknown> };
  activeChildRuns?: readonly { readonly status: string }[];
  agentRefreshInFlight?: boolean;
  lastAgentRefreshAt?: number;
  agentRefreshTimer?: ReturnType<typeof setTimeout>;
  contractWorkflows?: readonly Record<string, unknown>[];
  backgroundContinuation?: boolean;
  reportsWaiting?: Set<string>;
  reportsSeeded?: boolean;
  /** The helpers' waiting requests of the last list, each notified once (design-main-chat 26.6, 32.2). */
  helperRequests?: ReadonlySet<string>;
}

/** The chat's requests this part answers (protocol ClientMessage members of the same shape; the module does not import the protocol). */
export type HelperRequest = { readonly type: "agents.request" } | { readonly type: "project.tasks.request" }
  | { readonly type: "task.delete"; readonly workflowId: string; readonly taskId: string; readonly mainAgentId?: string }
  | ({ readonly type: "task.stop" } & TaskStopTarget)
  | { readonly type: "task.orphan.close"; readonly workAgentId: string; readonly loopId: string };

/** What this part posts to a chat (protocol HostMessage members of the same shape). */
export type HelperMessage =
  | { readonly type: "agents.list"; readonly agents: readonly HelperChild[]; readonly workflows?: readonly Record<string, unknown>[];
      readonly workflowsComplete?: boolean; readonly helperNumbers?: Readonly<Record<string, Readonly<Record<string, number>>>> }
  | { readonly type: "host.notice"; readonly level: "error" | "warning"; readonly text: string }
  | { readonly type: "task.delete.result"; readonly mainAgentId: string; readonly workflowId: string; readonly taskId: string; readonly error?: string }
  | { readonly type: "task.stop.result"; readonly workflowId: string; readonly taskId: string; readonly error?: string }
  | { readonly type: "project.tasks"; readonly entries: readonly unknown[]; readonly error?: string; readonly orphanQuestions?: readonly OrphanQuestion[] };
const HANDLED: ReadonlySet<string> = new Set<HelperRequest["type"]>(["agents.request", "task.delete", "task.stop", "project.tasks.request", "task.orphan.close"]);

export interface HelpersPort<P extends HelperPanel, C extends HelperRuntime<HelperChild>> {
  panels(): Iterable<P>;
  post(panel: P, message: HelperMessage): Promise<void>;
  /** Whether a session ID is one of a chat's internal Main sessions (modules/chat). */
  internalSession(agentId: string, known: ReadonlySet<string>): boolean;
  /** The chat manager's own list steps, so a replaced step is the one this part calls. */
  sendList(panel: P): Promise<void>;
  scheduleList(panel: P, immediate?: boolean): void;
  connect(panel: P): Promise<HelperConnection<C>>;
  /** The project's runtime, for a chat that is not open. */
  connectProject(projectRoot: string | undefined): Promise<HelperConnection<C>>;
  sameProject(left: ChatPanelState, right: ChatPanelState): boolean;
  /** The chat's task history revision, raised by a deletion; an answer read before it is dropped. */
  historyRevision(state: ChatPanelState): number;
  invalidateHistory(state: ChatPanelState): void;
  identity(state: ChatPanelState): string;
  visible(panel: P): boolean;
  loading(panel: P): boolean;
  refreshLoading(panel: P): void;
  /** The chat list's activity changed. */
  changed(): void;
  /** A task its provider's usage limit stopped moves to the plugin's fallback (unit E5). */
  quotaHandoff(panel: P, flow: Record<string, unknown>): Promise<unknown>;
  /** One send's models after the plugin's automatic provider switch (unit E5). */
  providerSwitch(panel: P): Promise<Pick<Partial<ExecutionOptions>, "model" | "reasoningEffort"> | undefined>;
  /** The owners the plugin's reservations job started (modules/owners host.ts). */
  reservationStarts(projectRoot: string, outcome: BackgroundOutcome): readonly string[];
  /** The editor's notification of a helper's question, request, failure or end; its action selects the helper (modules/settings). */
  notifyHelper?(panel: P, change: HelperChange | HelperRequestChange): void;
}

export class HelpersHost<P extends HelperPanel, C extends HelperRuntime<HelperChild>> {
  private readonly refreshes = new WeakMap<C, Map<string, Promise<{
    readonly agents: readonly HelperChild[];
    readonly workflows: readonly Record<string, unknown>[] | undefined;
  }>>>();
  private readonly deletesPending = new Set<string>();
  private readonly stopsPending = new Set<string>();
  /** The chats already told that the plugin is older than the extension, by the plugin version they were told about. */
  private readonly mismatchTold = new WeakMap<P, string>();
  /** When a helper list refresh last told the chat list to read the sessions again (`tellListed`). */
  private listedAt = Number.NEGATIVE_INFINITY;

  public constructor(private readonly host: HelpersPort<P, C>) {}

  public handles(message: { readonly type: string }): message is HelperRequest { return HANDLED.has(message.type); }

  public async handle(managed: P, message: HelperRequest): Promise<void> {
    switch (message.type) {
      case "agents.request": await this.host.sendList(managed); return;
      case "task.delete": await this.deleteTask(managed, message); return;
      case "task.stop": await this.stopTask(managed, message); return;
      case "project.tasks.request": await this.projectTasks(managed); return;
      case "task.orphan.close": await this.closeOrphan(managed, message); return;
    }
  }

  /** Forgets the runtime's shared refreshes (a deleted chat or task, a reset runtime). */
  public forget(client: C): void { this.refreshes.delete(client); }

  public async sendAgentList(managed: P): Promise<void> {
    if (!managed.state.agentId || (managed.state.role ?? "main") !== "main") {
      managed.activeChildRuns = [];
      this.host.refreshLoading(managed);
      await this.host.post(managed, { type: "agents.list", agents: [] });
      return;
    }
    const agentId = managed.state.agentId;
    const conversationId = managed.state.conversationId;
    const historyRevision = this.host.historyRevision(managed.state), projectRoot = managed.state.projectRoot;
    if (managed.disposed || managed.agentRefreshInFlight) return;
    managed.agentRefreshInFlight = true;
    try {
      const connection = await this.host.connect(managed);
      if (!connection.available) return;
      const { agents, workflows } = await this.sharedRefresh(connection.client, agentId);
      await this.tellMismatch(managed, connection.client);
      if (managed.disposed || managed.sessionTransition || managed.state.agentId !== agentId ||
          managed.state.conversationId !== conversationId || managed.state.projectRoot !== projectRoot || historyRevision !== this.host.historyRevision(managed.state)) return;
      const wasLoading = this.host.loading(managed);
      managed.activeChildRuns = agents;
      this.host.refreshLoading(managed);
      this.tellListed(this.host.loading(managed) !== wasLoading);
      // Helper numbers are the plugin's (project snapshot `helpers`, unit E7); a failed read leaves helpers unnumbered.
      const helperNumbers = workflows ? await connection.client.helperNumbers?.(workflowHelpers(workflows))
        .catch(error => { hostLog.warn("helpers.numbers.failed", { error: describeError(error) }); return undefined; }) : undefined;
      await this.host.post(managed, { type: "agents.list", agents, workflows, ...(workflows ? { workflowsComplete: true, ...(helperNumbers ? { helperNumbers } : {}) } : {}) });
      // A helper's approval, plan or question waits for 사용자님 here: each new one is told once (design-main-chat 26.6).
      const listed = workflows ?? managed.contractWorkflows, waiting = waitingRequests(agents, listed);
      for (const change of helperRequestChanges(managed.helperRequests, waiting, listed)) this.host.notifyHelper?.(managed, change);
      managed.helperRequests = new Set(waiting.keys());
      if (workflows) {
        for (const change of helperChanges(managed.contractWorkflows, workflows)) this.host.notifyHelper?.(managed, change);
        managed.contractWorkflows = workflows;
      }
      // A task its provider's usage limit stopped moves to the plugin's fallback; its report is the plugin's (unit E7).
      for (const flow of workflows ?? []) if (typeof flow.loopId === "string" && flow.status !== "active") await this.host.quotaHandoff(managed, flow);
      await this.collectReports(managed, connection.client);
    } catch (error) {
      if (managed.disposed || managed.sessionTransition || managed.state.agentId !== agentId ||
          managed.state.conversationId !== conversationId || managed.state.projectRoot !== projectRoot || historyRevision !== this.host.historyRevision(managed.state)) return;
      await this.host.post(managed, {
        type: "host.notice",
        level: "error",
        text: error instanceof Error ? error.message : String(error)
      });
    } finally {
      managed.agentRefreshInFlight = false;
      managed.lastAgentRefreshAt = Date.now();
      if (!managed.disposed && managed.state.agentId === agentId) this.host.scheduleList(managed);
    }
  }

  public sharedRefresh(client: C, agentId: string): Promise<{
    readonly agents: readonly HelperChild[];
    readonly workflows: readonly Record<string, unknown>[] | undefined;
  }> {
    let byAgent = this.refreshes.get(client);
    if (!byAgent) {
      byAgent = new Map();
      this.refreshes.set(client, byAgent);
    }
    const existing = byAgent.get(agentId);
    if (existing) return existing;
    const refresh = (async () => {
      // The chat's internal sessions dispatch work as well; each session's children and workflows are read under
      // that session (observed 2026-10-18: a Scribe dispatched by -c6 was never listed or reported).
      const sessionIds = await client.chatSessionIds?.(agentId) ?? [agentId];
      const parts = await Promise.all(sessionIds.map(async sessionId => {
        const agents = await client.listChildSessions(sessionId);
        // The runtime loop driver owns progression. UI refresh observes status only.
        return { agents, workflows: await client.advanceWorkflows?.(sessionId, agents, false) };
      }));
      if (parts.length === 1) return parts[0]!;
      return { agents: uniqueChildren(parts.flatMap(part => part.agents)),
        workflows: parts.every(part => part.workflows === undefined) ? undefined : parts.flatMap(part => part.workflows ?? []) };
    })();
    byAgent.set(agentId, refresh);
    void refresh.finally(() => {
      if (byAgent?.get(agentId) === refresh) byAgent.delete(agentId);
    }).catch(() => {});
    return refresh;
  }

  /** Children of every Main session of the chat: its primary and its internal sessions. */
  public async childSessions(client: C, agentId: string): Promise<readonly HelperChild[]> {
    const sessionIds = await client.chatSessionIds?.(agentId) ?? [agentId];
    if (sessionIds.length === 1) return client.listChildSessions(sessionIds[0]!);
    return uniqueChildren((await Promise.all(sessionIds.map(sessionId => client.listChildSessions(sessionId)))).flat());
  }

  /**
   * The plugin's background job answered (unit E7). Reports it put on a session's ledger are taken by the chat that
   * session belongs to, now when it is free, otherwise at its next refresh.
   */
  public async backgroundOutcome(projectRoot: string, outcome: BackgroundOutcome): Promise<void> {
    if (outcome.status !== "done") return;
    // The reservations job (unit E9, K19): the chats show their pending reservations; the owners it started take the start.
    if (outcome.job === "reservations") { await this.collectQueued(projectRoot, this.host.reservationStarts(projectRoot, outcome)); return; }
    if (outcome.job !== "reports" || !outcome.queued?.length) return;
    await this.collectQueued(projectRoot, outcome.queued.map(report => report.agentId));
  }

  /** The chats whose sessions' ledgers the plugin just gave a report or a reservation start take it. */
  public async collectQueued(projectRoot: string, queued: readonly string[]): Promise<void> {
    if (!queued.length) return;
    for (const managed of this.host.panels()) {
      const agentId = managed.state.agentId;
      if (managed.disposed || !agentId || (managed.state.role ?? "main") !== "main" || !this.host.sameProject(managed.state, { projectRoot } as ChatPanelState)) continue;
      const sessions = queued
        .filter(session => session === agentId || (session.startsWith(agentId + "-c") && this.host.internalSession(session, new Set([agentId]))));
      if (!sessions.length) continue;
      managed.reportsWaiting = new Set([...managed.reportsWaiting ?? [], ...sessions]);
      const connection = await this.host.connect(managed);
      if (connection.available) await this.collectReports(managed, connection.client);
    }
  }

  /**
   * Takes the reports and continuations the plugin put on the chat's session ledgers (`background.py reports`, unit E7):
   * the session sends them as one run when it is free; the ledger holds them while it works or waits for an answer. A
   * reopened chat first looks for the deliveries its sessions' ledgers still list.
   */
  private async collectReports(managed: P, client: C): Promise<void> {
    const agentId = managed.state.agentId, controller = managed.controller;
    if (managed.disposed || !agentId || !controller || managed.backgroundContinuation || managed.sessionTransition) return;
    if (!managed.reportsSeeded) {
      managed.reportsSeeded = true;
      const sessions = await client.chatSessionIds?.(agentId) ?? [agentId];
      for (const session of sessions) {
        const items = await client.queueView?.(session).catch(() => []) ?? [];
        // A report carries its deliveryId; another owner's `@` message is `dispatch-mention-<id>` (`messages.py mention`), and a
        // former conductor's reservation start `dispatch-reservation-<id>` (unit E9) may still wait on an old ledger.
        if (items.some(item => item.status !== "failed" && (item.execution?.deliveryId || /^dispatch-(?:mention|reservation)-/.test(item.id)))) {
          managed.reportsWaiting = new Set([...managed.reportsWaiting ?? [], session]);
        }
      }
    }
    if (!managed.reportsWaiting?.size || managed.pendingMessageIds?.size) return;
    managed.backgroundContinuation = true;
    try {
      const switched = await this.host.providerSwitch(managed);
      for (const session of [...managed.reportsWaiting]) {
        const collected = await controller.collectLedger(switched?.model ? { model: switched.model, reasoningEffort: switched.reasoningEffort } : undefined,
          session === agentId ? undefined : session);
        hostLog.info("reports.collected", { agentId: session, collected });
        // "taken" only says the ledger gave a batch: it may have been an older input, with the report still behind it
        // (observed 2026-12-05). The session waits until the ledger has nothing left for it; the refresh after the batch's
        // run ends asks again.
        if (collected === "empty") managed.reportsWaiting.delete(session);
      }
    } catch (error) {
      hostLog.warn("reports.collect.failed", { agentId, error: describeError(error) });
    } finally {
      managed.backgroundContinuation = false;
    }
  }

  /**
   * Tells the chat list (the Agent sidebar) that a chat's helpers were read. A chat whose working state changed tells it
   * at once. Otherwise the refresh only means "read the sessions again", and the sidebar reads every project's sessions
   * in one call (`screen.py sessions`): one such read per working chat's refresh interval serves every open chat, where
   * each running chat's own 2-second refresh used to start one (performance J, 2026-12-09: 26 reads in 30 s).
   */
  private tellListed(workingChanged: boolean): void {
    const now = Date.now();
    if (!workingChanged && now - this.listedAt < AGENT_REFRESH_INTERVAL_MS) return;
    this.listedAt = now;
    this.host.changed();
  }

  public scheduleAgentList(managed: P, immediate = false): void {
    if (managed.disposed || !managed.state.agentId || (managed.state.role ?? "main") !== "main") return;
    const elapsed = Date.now() - (managed.lastAgentRefreshAt ?? 0);
    const interval = this.host.loading(managed)
      ? AGENT_REFRESH_INTERVAL_MS
      : this.host.visible(managed) ? AGENT_IDLE_VISIBLE_REFRESH_INTERVAL_MS : AGENT_IDLE_HIDDEN_REFRESH_INTERVAL_MS;
    const delay = immediate ? 0 : Math.max(0, interval - elapsed);
    if (managed.agentRefreshTimer) {
      if (!immediate) return;
      clearTimeout(managed.agentRefreshTimer);
    }
    managed.agentRefreshTimer = setTimeout(() => {
      managed.agentRefreshTimer = undefined;
      void this.host.sendList(managed);
    }, delay);
  }

  /** Delegated work of the chat's current conversation that is still running or whose result was not reported yet. */
  public async pendingDelegation(state: ChatPanelState): Promise<boolean> {
    return (await this.delegationState(state)).pending;
  }

  /**
   * The chat's delegated runs and whether any of them is still running or not yet reported to the session that
   * dispatched it. With `since`, only work dispatched from then on counts, so an old unreported task cannot hold a test.
   */
  public async delegationState(state: ChatPanelState, since?: number): Promise<HelperDelegation> {
    const runs: HelperDelegation["runs"][number][] = [];
    let pending = false;
    if (!state.agentId || (state.role ?? "main") !== "main") return { pending, runs };
    const connection = await this.host.connectProject(state.projectRoot);
    if (!connection.available) return { pending, runs };
    const client = connection.client;
    const recent = (agent: HelperChild | undefined) => since === undefined ||
      (agent !== undefined && Date.parse(agent.dispatchedAt ?? agent.startedAt ?? agent.updatedAt ?? "") >= since);
    const terminal = new Set<string>(runStatus.settled);
    // Reports are the plugin's (unit E7): finished work is reported once its `reports` job ran after the work ended and
    // the session's ledger no longer lists the delivery. A loop that ends again after a revision ends later again.
    const reportsAt = Date.parse((await client.backgroundState?.().catch(() => undefined))?.reports?.finishedAt ?? "");
    const reported = (endedAt: unknown) => typeof endedAt === "string" && reportsAt >= Date.parse(endedAt);
    // Every session's records are read side by side (their run reads join one plugin call), then judged in order.
    const sessions = await Promise.all((await client.chatSessionIds?.(state.agentId) ?? [state.agentId]).map(async sessionId => {
      const [conversation, queue, agents] = await Promise.all([
        sessionId === state.agentId ? state.conversationId : client.sessionConversationId?.(sessionId),
        client.queueView?.(sessionId).catch(() => []) ?? [], client.listChildSessions(sessionId)]);
      return { sessionId, conversation, queue, agents, flows: await client.advanceWorkflows?.(sessionId, agents, false) ?? [] };
    }));
    for (const { sessionId, conversation, queue, agents, flows } of sessions) {
      if (queue.some(item => item.status !== "failed" && item.execution?.deliveryId)) pending = true;
      const byId = new Map(agents.map(agent => [agent.agentId, agent]));
      const owned = new Set<string>();
      for (const flow of flows) {
        for (const id of [flow.workAgentId, flow.verificationAgentId]) if (typeof id === "string") owned.add(id);
        if ((flow.parentConversationId ?? undefined) !== conversation) continue;
        const work = typeof flow.workAgentId === "string" ? byId.get(flow.workAgentId) : undefined;
        // A flow whose performer is not listed yet is still being dispatched; it counts whatever `since` says.
        if (work && !recent(work)) continue;
        if (flow.status === "active" || !reported(flow.updatedAt)) pending = true;
      }
      for (const agent of agents) {
        if (!agent.runId || agent.currentConversation === false || !recent(agent)) continue;
        // One child can be listed under more than one of the chat's sessions (observed 2026-10-18 in a parallel test).
        if (runs.some(run => run.agentId === agent.agentId && run.runId === agent.runId)) continue;
        runs.push({ agentId: agent.agentId, runId: agent.runId, status: agent.status, sessionAgentId: sessionId,
          ...(agent.workProfile ? { profile: agent.workProfile } : {}), ...(agent.provider ? { provider: agent.provider } : {}),
          ...(agent.model ? { model: agent.model } : {}), ...(agent.reasoningEffort ? { reasoningEffort: agent.reasoningEffort } : {}),
          ...(agent.dispatchedAt ? { dispatchedAt: agent.dispatchedAt } : {}), ...(agent.finishedAt ? { finishedAt: agent.finishedAt } : {}) });
        if (owned.has(agent.agentId)) continue;
        if (!terminal.has(agent.status) || (agent.taskMode && agent.taskMode !== "direct" && !reported(agent.finishedAt ?? agent.runUpdatedAt))) pending = true;
      }
    }
    return { pending, runs };
  }

  private async deleteTask(managed: P, message: Extract<HelperRequest, { type: "task.delete" }>): Promise<void> {
    const mainAgentId = message.mainAgentId || managed.state.agentId;
    if (!mainAgentId || (managed.state.role ?? "main") !== "main") return;
    const ownerState = managed.state;
    const current = () => !managed.disposed && !managed.sessionTransition && managed.state.agentId === ownerState.agentId &&
      managed.state.conversationId === ownerState.conversationId && this.host.sameProject(managed.state, ownerState);
    const key = this.host.identity({ ...ownerState, agentId: mainAgentId }) + "/" + message.workflowId + "/" + message.taskId;
    if (this.deletesPending.has(key)) return;
    this.deletesPending.add(key);
    try {
      const connection = await this.host.connect(managed);
      if (!current()) return;
      if (!connection.available || !connection.client.deleteTask) throw new Error("Task history deletion is unavailable in this runtime");
      // Project history uses the recorded owner, checked again against fresh
      // runtime data. The screen cannot select an arbitrary Main session.
      if (mainAgentId !== managed.state.agentId) {
        const entry = (await connection.client.listProjectTasks?.())?.find(entry => entry.id === message.workflowId && entry.mainAgentId === mainAgentId);
        if (!entry?.tasks.some(task => task.id === message.taskId)) throw new Error("Task does not belong to the selected project history");
      }
      if (!current()) return;
      await connection.client.deleteTask(mainAgentId, message.workflowId, message.taskId);
      this.host.invalidateHistory(ownerState);
      this.forget(connection.client);
      for (const panel of this.host.panels()) {
        if (panel.disposed || !this.host.sameProject(panel.state, ownerState) ||
            (!ownerState.projectRoot && !panel.state.projectRoot && panel.runtimeClient && panel.runtimeClient !== connection.client)) continue;
        await this.host.post(panel, { type: "task.delete.result", mainAgentId, workflowId: message.workflowId, taskId: message.taskId });
        if (!panel.disposed && panel.state.agentId === mainAgentId) void this.host.sendList(panel);
      }
    } catch (error) {
      if (!current()) return;
      await this.host.post(managed, { type: "task.delete.result", mainAgentId, workflowId: message.workflowId, taskId: message.taskId, error: String(error) });
      await this.host.post(managed, { type: "host.notice", level: "error", text: String(error) });
    } finally { this.deletesPending.delete(key); }
  }

  private async stopTask(managed: P, message: Extract<HelperRequest, { type: "task.stop" }>): Promise<void> {
    if (!managed.state.agentId || (managed.state.role ?? "main") !== "main") return;
    const agentId = managed.state.agentId, conversationId = managed.state.conversationId;
    const revision = this.host.historyRevision(managed.state), projectRoot = managed.state.projectRoot;
    const current = () => !managed.disposed && !managed.sessionTransition && managed.state.agentId === agentId &&
      managed.state.conversationId === conversationId && managed.state.projectRoot === projectRoot && revision === this.host.historyRevision(managed.state);
    const key = this.host.identity(managed.state) + "/" + message.workflowId + "/" + message.taskId;
    if (this.stopsPending.has(key)) return;
    this.stopsPending.add(key);
    try {
      const connection = await this.host.connect(managed);
      if (!current()) return;
      if (!connection.available || !connection.client.stopTask) throw new Error("Task stop is unavailable in this runtime");
      const snapshot = await connection.client.stopTask(agentId, message);
      if (!current()) return;
      const agents = await this.childSessions(connection.client, agentId);
      if (!current()) return;
      await this.host.post(managed, { type: "agents.list", agents,
        ...(snapshot ? { workflows: [snapshot] } : {}) });
      if (!current()) return;
      await this.host.post(managed, { type: "task.stop.result", workflowId: message.workflowId, taskId: message.taskId });
    } catch (error) {
      if (!current()) return;
      await this.host.post(managed, { type: "task.stop.result", workflowId: message.workflowId, taskId: message.taskId, error: String(error) });
    } finally { this.stopsPending.delete(key); }
  }

  /**
   * Once per chat and plugin version: the plugin wrote a project snapshot without a part this extension needs (helper-ux
   * HP L2), so helpers of loops it does not bind to their chat are missing. Said instead of showing an empty list silently.
   */
  private async tellMismatch(managed: P, client: C): Promise<void> {
    const mismatch = client.screenMismatch?.();
    if (!mismatch) return;
    const version = mismatch.pluginVersion ?? "?";
    if (this.mismatchTold.get(managed) === version) return;
    this.mismatchTold.set(managed, version);
    hostLog.warn("screen.snapshot.mismatch", { pluginVersion: version, missing: mismatch.missing.join(",") });
    await this.host.post(managed, { type: "host.notice", level: "warning", text: localize("screen.snapshot.mismatch", version) });
  }

  /** The Human ends the wait of a task question no chat can answer (helper-ux HP L4); the task list is read again. */
  private async closeOrphan(managed: P, message: Extract<HelperRequest, { type: "task.orphan.close" }>): Promise<void> {
    const key = this.host.identity(managed.state) + "/orphan/" + message.workAgentId + "/" + message.loopId;
    if (this.stopsPending.has(key)) return;
    this.stopsPending.add(key);
    try {
      const connection = await this.host.connect(managed);
      if (!connection.available || !connection.client.closeOrphanQuestion) throw new Error("Closing a task question is unavailable in this runtime");
      await connection.client.closeOrphanQuestion(message.workAgentId, message.loopId);
      if (!managed.disposed) await this.projectTasks(managed);
    } catch (error) {
      if (!managed.disposed) await this.host.post(managed, { type: "host.notice", level: "error", text: String(error) });
    } finally { this.stopsPending.delete(key); }
  }

  private async projectTasks(managed: P): Promise<void> {
    const historyRevision = this.host.historyRevision(managed.state), projectRoot = managed.state.projectRoot;
    try {
      const connection = await this.host.connect(managed);
      if (!connection.available) throw new Error(connection.diagnostic);
      const [entries, orphanQuestions] = await Promise.all([connection.client.listProjectTasks?.() ?? [],
        connection.client.orphanQuestions?.().catch(() => undefined)]);
      if (managed.disposed || managed.state.projectRoot !== projectRoot || historyRevision !== this.host.historyRevision(managed.state)) return;
      await this.host.post(managed, { type: "project.tasks", entries, ...(orphanQuestions?.length ? { orphanQuestions } : {}) });
    } catch (error) {
      if (managed.disposed || managed.state.projectRoot !== projectRoot || historyRevision !== this.host.historyRevision(managed.state)) return;
      await this.host.post(managed, { type: "project.tasks", entries: [], error: String(error) });
    }
  }
}

/** One entry per performer; the session listed first (the primary) wins. */
function uniqueChildren<A extends HelperChild>(children: readonly A[]): A[] {
  const seen = new Set<string>();
  return children.filter(child => !seen.has(child.agentId) && Boolean(seen.add(child.agentId)));
}
