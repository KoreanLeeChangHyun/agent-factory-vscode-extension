import type * as ConductorQueueClientTypes from "../../agent-factory/projects/conductor-queue-client";
import type * as WorkChatTypes from "../../../protocol/work-chat";
import type * as NoteStoreTypes from "../settings/note-store";
import type { LogCatalog, LogPage, LogQuery } from "../../agent-factory/runtime/run-logs";
import * as vscode from "vscode";
import { hostDialogs } from "./host-dialog";
import { restoreEditorTab } from "./restored-editor-tab";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { ControlHomeMessage } from "../../../protocol/control-home";
import { basename, isAbsolute, normalize, relative, join, sep } from "node:path";
import type { ChatTemplateRenderer } from "../chat/chat-template-renderer";
import { parseRolePoolMessage, type RolePoolMessage } from "../../../protocol/role-pools";
import { readAgentDefaults } from "../settings/agent-settings-store";
import { effectiveResolver } from "../../../core/config/agent-settings";
import { modelSelectionCatalog } from "../../agent-factory/providers/models/model-catalog";
import { readProviderAccountUsage } from "../../agent-factory/providers/accounts/account-usage";
import type { ModelAliases } from "../../agent-factory/providers/models/model-aliases";
import { parseClientMessage } from "../../../protocol/validator";
import type { ClientMessage, HostMessage, ProjectTaskEntry, TeamHistory, TeamMemberProfile, TeamRoomEntry, TeamRoomSummary, TeamRoster, TeamStatusRow } from "../../../protocol/messages";
import type { ConductorOwnerMarks, RequestView, ToolCatalogEntry } from "../../../protocol/messages";
import { localize, localizeIn } from "../../../common/localization";
import { describeError, diagnostics } from "../../../common/diagnostics";

const log = diagnostics("host.control");
import type { NoteDraft, NoteStore } from "../settings/note-store";
import type { NoteAttachmentStore } from "../attachments/note-attachment-store";
import { MessageFlowStore, type ConversationFlow, type FlowRoute } from "../../../modules/chat/message-flow";
import { runStartedAt, trackRequests, type TrackedRequest } from "../../../modules/chat/request-ledger";
import { helperNumbers, taskEntryHelperCalls } from "../../../modules/chat/helper-numbers";
import { ownerSessionDisplay, type OwnerSessionDisplay } from "../../../modules/chat/owner-display";
import { parseRequestTrackingMessage, type RequestTrackingMessage } from "../../../protocol/request-tracking";
import type { DocumentSource, DocumentLibrary } from "./document-library";
import { parseDocumentContext, type DocumentContext, type ExperienceAction, type ExperienceInput } from "../../../common/types/document-context";
import { SECRET_MANAGER_COMMAND } from "./secret-manager";
import type { DocsAuditRecord } from "../../../common/types/docs-audit";
import type { ArchifyPreview } from "../../agent-factory/projects/archify-client";
import type { ChatOutput, MessageRoute } from "../../../modules/chat/output-presenter";
import { saveConvertedImage } from "../attachments/converted-image-store";
import { applyWorkingTrees, developerApplyRunning, isDeveloperWorkspace } from "./developer-apply";
import { createLoadingWebviewPanel } from "../webview-loading";

export interface ControlSettingsAccess {
  initialize(root: string, panel: vscode.WebviewPanel): Promise<void>;
  handle(root: string, panel: vscode.WebviewPanel, message: ClientMessage): Promise<boolean>;
  dispose(panel: vscode.WebviewPanel): void;
}

interface NotesAccess {
  readonly store: NoteStore;
  readonly attachments: NoteAttachmentStore;
  /** Appends the text and stages the files in the chat input without sending. */
  insert(root: string, text: string, sourceChatId?: string, files?: readonly { readonly uri: vscode.Uri; readonly name: string }[]): Promise<void>;
  draftAccepted(sourceChatId: string, draft: NoteDraft): Promise<void>;
}
type NotesSelection = { sourceChatId: string; chatTitle: string; draft?: NoteDraft };
/** Read-only Documents and the shared Archify renderer for diagrams they link. */
export interface DocumentAccess {
  experience?(root: string, action: ExperienceAction, input: ExperienceInput): Promise<Record<string, unknown>>;
  sync?(root: string, planId: string, options?: { reconcile?: boolean }): Promise<Record<string, unknown>>;
  stageEvidence?(root: string, title: string, context: DocumentContext): Promise<boolean>;
  readonly library: DocumentLibrary;
  diagram(text: string): Promise<ArchifyPreview>;
  open(path: string): Promise<void>;
}

/** One fixed type so VS Code can restore the tab through a registered serializer; the project is bound in webview state. */
export const CONTROL_CENTER_VIEW_TYPE = "agentFactory.controlCenter";

/**
 * Project root of a restored tab. VS Code restores only tabs that were still open, so a tab the user closed never
 * reaches this point. The saved root must lie in a current workspace folder; an older state without a root is
 * bound only when the workspace has exactly one folder. Anything else is not guessed: the caller closes the tab.
 */
export function restoredControlCenterRoot(state: unknown, folders: readonly string[]): string | undefined {
  const saved = state && typeof state === "object" ? (state as Record<string, unknown>).projectRoot : undefined;
  if (saved === undefined) return folders.length === 1 ? folders[0] : undefined;
  if (typeof saved !== "string" || saved.length > 4096 || !isAbsolute(saved)) return undefined;
  const root = normalizedRoot(saved);
  return folders.some(folder => {
    const path = relative(normalize(folder), root);
    return path === "" || (!path.startsWith("..") && !isAbsolute(path));
  }) ? root : undefined;
}
/** Each control-center screen opens as its own editor tab per project. */
export const CONTROL_CENTER_VIEWS = ["home", "performers", "dashboard", "flow", "logs", "docs", "notes", "connections"] as const;
export type ControlCenterView = typeof CONTROL_CENTER_VIEWS[number];
const VIEW_TITLES: Readonly<Record<ControlCenterView, string>> = { home: "control.home", performers: "work.title", dashboard: "dashboard.tab", flow: "work.title", logs: "logs.tab", docs: "docs.tab", notes: "notes.title", connections: "connections.title" };
/** The editor that shows a view: "performers" opens the work screen, and the logs are a tab of the dashboard. */
const workView = (view: ControlCenterView): ControlCenterView => view === "performers" ? "flow" : view === "logs" ? "dashboard" : view;
/** The screen a restored tab showed; tabs saved before separate editors map from their visible section. */
export function restoredControlCenterView(state: unknown): ControlCenterView {
  const saved = state && typeof state === "object" ? state as Record<string, unknown> : {};
  if (saved.notesVisible === true) return "notes";
  if (saved.controlView === "usage") return "dashboard";
  // The tool catalog moved into the settings home.
  if (saved.controlView === "tools") return "home";
  if (CONTROL_CENTER_VIEWS.includes(saved.controlView as ControlCenterView)) return workView(saved.controlView as ControlCenterView);
  return saved.flowsVisible === true ? "flow" : saved.usageVisible === true || saved.logsVisible === true ? "dashboard" : "flow";
}
function normalizedRoot(root: string): string {
  const value = normalize(root);
  let end = value.length;
  while (end > 1 && (value[end - 1] === "/" || value[end - 1] === "\\") && !/[\n\r\u2028\u2029]/.test(value[end - 2]!)) end--;
  return value.slice(0, end);
}
const centerKey = (root: string, view: ControlCenterView) => normalizedRoot(root) + "\0" + workView(view);
const debugTargetId = (root: string, view: ControlCenterView) => `control-center:${view}:${root}`;
type Selection = { readonly workflowId: string; readonly taskId: string };
type TaskAction = Extract<ClientMessage, { type: "project.task.open" }>;
type WorkerAction = Extract<ClientMessage, { type: "worker.command" | "worker.stop" | "worker.handoff" }>;
/** Host operations behind the worker actions; each re-checks the exact project, worker, loop and run. */
export interface WorkerControl {
  command(root: string, action: Extract<WorkerAction, { type: "worker.command" }>): Promise<unknown>;
  /** Navigation only: reveal or open the performer's chat for viewing. */
  openChat?(root: string, agentId: string, runId: string): Promise<void>;
  stop(root: string, action: Extract<WorkerAction, { type: "worker.stop" }>): Promise<unknown>;
  handoff?(root: string, action: Extract<WorkerAction, { type: "worker.handoff" }>, reference: string): Promise<unknown>;
  /** Read-only supervision verdicts of the project's unfinished loops. */
  supervise?(root: string): Promise<unknown>;
  /** Detected models a handoff may target. */
  models?(root: string): Promise<readonly { readonly id: string; readonly provider: string }[]>;
}
/** Where the control center keeps each project's worker display order (VS Code storage, never the project's records). */
export const HIDDEN_WORKERS_KEY = "agentFactory.controlCenter.hiddenWorkers";
export const WORKER_ORDER_KEY = "agentFactory.controlCenter.workerOrder";
export const TAB_ORDER_KEY = "agentFactory.controlCenter.tabOrder";
const FLOW_SESSION_LIMIT_KEY = "agentFactory.controlCenter.flowSessionLimit";
export const FLOW_COLLAPSED_KEY = "agentFactory.controlCenter.flowCollapsed";
export const DOCS_TREE_KEY = "agentFactory.controlCenter.docsTree";
export const EDITOR_POSITIONS_KEY = "agentFactory.controlCenter.editorPositions";
type OrderStore = Pick<vscode.Memento, "get" | "update">;
/** The plugin's team records (loop.py team-*), read-only. An installed plugin without them answers "unsupported". */
export interface TeamRecords {
  /** Scheduler message references resolved to the runtime's actual runs. */
  docsAudits?(root: string): Promise<readonly DocsAuditRecord[]>;
  logRuns?(root: string, includeAnalysis?: boolean): Promise<LogCatalog>;
  runLogs?(root: string, query: LogQuery): Promise<LogPage>;
  roster(root: string): Promise<TeamRoster>;
  /** The plugin tools agents may call, for the settings home tool catalog. */
  toolCatalog?(root: string): Promise<readonly ToolCatalogEntry[]>;
  history(root: string, agentId: string): Promise<TeamHistory>;
  /** The exact run file path, or undefined when the run never wrote it. */
  runDocument(root: string, agentId: string, runId: string, document: "request" | "result" | "receipt"): Promise<string | undefined>;
  requestView?(root: string, agentId: string, runId: string): Promise<RequestView>;
  /** A run's full result text (empty when the run wrote none). */
  runResult?(root: string, agentId: string, runId: string): Promise<string>;
  /** A run's recorded state, read without changing it. */
  runStatus?(root: string, agentId: string, runId: string): Promise<string>;
  /** Actual execution metadata for a precise run; no session or current-settings fallback. */
  runExecution?(root: string, agentId: string, runId: string): Promise<{ readonly model?: string; readonly reasoningEffort?: string } | undefined>;
  /** A run's last recorded context usage, for the work tab's owner headers (read-only). */
  runContext?(root: string, agentId: string, runId: string): Promise<{ readonly usedTokens: number; readonly contextWindowTokens: number } | undefined>;
  /** The context a session's last compaction left, with when it was compacted (read-only). */
  compactedContext?(root: string, agentId: string): Promise<{ readonly usedTokens: number; readonly contextWindowTokens?: number; readonly compactedAt: string } | undefined>;
  /** Runs whose recorded request carries these message references, for one conductor and its sessions (read-only). */
  messageRuns?(root: string, conductorId: string, messageIds: readonly string[]): Promise<Readonly<Record<string, { readonly agentId: string; readonly runId: string }>>>;
  /** Engine report runs that continue these conductor runs, keyed by the delegating run ID (read-only). */
  reportRuns?(root: string, conductorId: string, parentRunIds: readonly string[]): Promise<Readonly<Record<string, { readonly agentId: string; readonly runId: string }>>>;
  /** The same roster with its running runs' state, phase and latest activity read again (cheap; every refresh). */
  live?(root: string, roster: TeamRoster): Promise<TeamRoster>;
  /** Team rooms with entries, and one room's members and entries (read-only). */
  rooms?(root: string): Promise<readonly TeamRoomSummary[]>;
  room?(root: string, room: string): Promise<{ readonly members: readonly string[]; readonly entries: readonly TeamRoomEntry[]; readonly profiles?: Readonly<Record<string, TeamMemberProfile>>; readonly unreadable?: number; readonly status?: readonly TeamStatusRow[] }>;
}
/** The roster is re-read when the task records change, on a manual refresh, or after this long without one. */
const TEAM_ROSTER_MAX_AGE_MS = 30_000;
/** A failed message-reference scan reads every run request of a conductor, so it is retried slowly. */
const MESSAGE_RECHECK_MS = 5 * 60_000;
/** Task records older than this are read again when a chat asks for its tracked requests. */
const REQUEST_ENTRIES_MAX_AGE_MS = 10_000;
/** The chats' side of request tracking: publish updates to the open chats of a project and reveal a request there. */
export interface RequestBridge {
  publish(root: string, requests: readonly TrackedRequest[]): void;
  reveal(root: string, message: Extract<RequestTrackingMessage, { type: "requests.reveal" }>): Promise<boolean>;
}
/** How often the conductor screen asks again about a shown run that has not ended yet. */
const FLOW_RECHECK_MS = 15_000;
/** How long after a query's work ended its report is looked for at the fast cadence. */
const REPORT_FRESH_MS = 10 * 60_000;
interface Center {
  /** The owner marks last posted to the work tab, so unchanged marks are not posted again. */
  ownersPosted?: string;
  /** The flow records and owner display last posted to the work tab, so the same snapshot is not posted (and drawn) again. */
  flowPosted?: { readonly chats: readonly ConversationFlow[]; readonly display: string };
  workSelection?: { agentId: string; runId?: string };
  /** Files the settings image tool saved, by request, for "Show in Explorer". */
  imageToolPaths?: Map<string, string>;
  readonly panel: vscode.WebviewPanel;
  readonly view: ControlCenterView;
  readonly root: string;
  readonly subscriptions: vscode.Disposable[];
  closed: boolean;
  ready: boolean;
  refreshing: boolean;
  /** The last posted list snapshot; an identical read is not posted again (the view keeps its DOM, scroll and focus). */
  lastPosted?: string;
  /** A manual refresh always answers, even when nothing changed. */
  forcePost?: boolean;
  team?: { readonly roster: TeamRoster; readonly readAt: number; readonly basis: string };
  /** The team room list last posted to this screen. */
  roomsPosted?: string;
  /** A change arrived during a read; read once more so the tab never keeps the older snapshot. */
  refreshQueued?: boolean;
  selection?: Selection;
  requestView?: RequestView;
  logSelection?: LogQuery;
  notesSelection?: NotesSelection;
  notesSource?: string;
  resourceSelection?: { type: "control.docs.open"; source: DocumentSource; path: string } | { type: "control.notes.select"; scope: "workspace" | "global"; id: string };
  flowSelection?: { chatId: string; messageId?: string };
  settingsSection?: "general" | "providers";
  timer?: ReturnType<typeof setInterval>;
  /** Set once the tab received its conductor queue snapshot; feed rows are forwarded only after it. */
  conductorReady?: boolean;
}

/** The project's conductor queue as the chats see it: same runtime process, projection rows and versions. */
export interface ConductorBoardAccess {
  enabled(): boolean;
  board(root: string): Promise<Record<string, unknown>>;
  role(root: string): string;
  subscribe(listener: (root: string, line: ConductorQueueClientTypes.ConductorQueueLine) => void): () => void;
  control(root: string, chatId: string, control: Record<string, unknown>): Promise<void>;
  /** Reveal the open chat whose conductor queue identity is chatId; false when that chat is not open. */
  openChat?(root: string, chatId: string): Promise<boolean>;
}

/** A project work editor; embedded conversations forward to their existing session controllers. */
export class ControlCenterWindows implements vscode.Disposable {
  private readonly flows = new Map<string, MessageFlowStore>();
  private flowSave?: ReturnType<typeof setTimeout>;
  private flowWrite: Promise<void> = Promise.resolve();
  private readonly documentSyncs = new Map<string, Promise<{ data?: Record<string, unknown>; error?: string }>>();
  private labelWrite: Promise<void> = Promise.resolve();
  private readonly flowSettling = new Set<string>();
  private requestBridge?: RequestBridge;
  private workChat?: (root: string, panel: vscode.WebviewPanel, request: WorkChatTypes.WorkChatRequest) => Promise<void>;
  public setWorkChatBridge(bridge: NonNullable<ControlCenterWindows["workChat"]>): void { this.workChat = bridge; }
  /**
   * The owner window's add, close and room requests for a conductor chat (Human 2026-11-15: the chat's session tabs moved
   * to the owner window); the chats carry them out as their own requests.
   */
  private ownerSessions?: (root: string, request: Extract<ClientMessage, { type: "work.session.add" | "work.session.close" | "work.session.reset" | "work.session.compact" | "work.session.stop" | "work.session.model" | "work.query.cancel" | "work.room.open" }>) => Promise<void>;
  public setOwnerSessionBridge(bridge: NonNullable<ControlCenterWindows["ownerSessions"]>): void { this.ownerSessions = bridge; }
  /** Each conductor chat's primary session, called owners and reservations, read from the chats. */
  public ownerMarks?: (root: string) => readonly ConductorOwnerMarks[];
  /** Posts the owner marks to the project's work tab when they changed (or always, when forced). */
  public ownersChanged(root: string, force = false): void {
    const center = this.centers.get(centerKey(root, "flow"));
    if (!center?.ready || center.closed || !this.ownerMarks) return;
    const chats = this.ownerMarks(root), signature = JSON.stringify(chats);
    if (!force && center.ownersPosted === signature) return;
    center.ownersPosted = signature;
    void Promise.resolve(center.panel.webview.postMessage({ type: "control.flow.owners", chats })).catch(() => false);
  }
  /** Reads the owners' context again after one was compacted, so its header shows the new value at once. */
  public ownerContextChanged(root: string): void {
    const center = this.centers.get(centerKey(root, "flow"));
    if (!center?.ready || center.closed) return;
    center.forcePost = true;
    void this.refresh(root, center, true);
  }
  private readonly requestEntries = new Map<string, { readonly entries: readonly ProjectTaskEntry[]; readonly readAt: number }>();
  private readonly requestTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly flowDeliveries = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly requestsPosted = new Map<string, string>();
  private readonly flowChecked = new Map<string, number>();

  private flowStore(root: string): MessageFlowStore {
    let store = this.flows.get(root);
    if (!store) {
      const saved = this.orderStore?.get<Record<string, readonly ConversationFlow[]>>("agentFactory.controlCenter.messageFlows")?.[root];
      store = new MessageFlowStore(Array.isArray(saved) ? saved : []);
      this.flows.set(root, store);
    }
    return store;
  }

  public recordFlow(root: string, chatId: string, title: string, event: { route: MessageRoute } | { output: ChatOutput }, sessionRole?: ConversationFlow["sessionRole"]): void {
    this.flowStore(root).record(chatId, title, event);
    this.flowStore(root).rename(chatId, title, sessionRole);
    // Routing changes are delivered at once; streamed output (one event per chunk) is coalesced.
    if ("route" in event) {
      const center = this.centers.get(centerKey(root, "flow"));
      if (center?.ready && !center.closed) void this.deliverFlows(root, center);
    } else this.scheduleFlowDelivery(root);
    // Coalesce streaming UI snapshots. This storage is never execution state; dispose() flushes a pending save.
    if (!this.flowSave) this.flowSave = setTimeout(() => { this.flowSave = undefined; this.saveFlows(); }, 1000);
    this.scheduleRequests(root);
  }

  /** Streaming records one event per chunk; the open screen receives at most one complete snapshot per interval. */
  private scheduleFlowDelivery(root: string): void {
    if (this.flowDeliveries.has(root)) return;
    this.flowDeliveries.set(root, setTimeout(() => {
      this.flowDeliveries.delete(root);
      const center = this.centers.get(centerKey(root, "flow"));
      if (!center?.ready || center.closed) return;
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

  /** A session's label: the name the Human gave that session in this window. */
  public sessionLabel(root: string, chatId: string, agentId: string): string | undefined {
    return this.flowStore(root).sessionLabel(chatId, agentId);
  }

  /** A session's fixed number and the role the Human assigned to it, as the session itself is told. */
  public sessionIdentity(root: string, chatId: string, agentId: string): { readonly number?: string; readonly role?: string } | undefined {
    const store = this.flowStore(root), number = store.sessionNumber(chatId, agentId), role = store.sessionRole(chatId, agentId);
    return number || role ? { ...(number ? { number } : {}), ...(role ? { role } : {}) } : undefined;
  }

  /** The model and reasoning effort this owner session last started a run with, the one its header shows. */
  public sessionModel(root: string, chatId: string, agentId: string): { readonly model?: string; readonly reasoningEffort?: string } | undefined {
    return this.flowStore(root).sessionModel(chatId, agentId);
  }

  public sessionClosed(root: string, chatId: string, agentId: string): boolean {
    return this.flowStore(root).sessionClosed(chatId, agentId);
  }

  /** Closes or reopens an owner session durably, then tells its chat and the work tab (Human 2026-11-10, message 79079e3b). */
  public async setSessionClosed(root: string, chatId: string, agentId: string, closed: boolean): Promise<boolean> {
    const store = this.flowStore(root);
    if (!store.setSessionClosed(chatId, agentId, closed)) return false;
    try { await this.saveFlows(true); } catch (error) { store.setSessionClosed(chatId, agentId, !closed); throw error; }
    const center = this.centers.get(centerKey(root, "flow"));
    if (center?.ready && !center.closed) await this.deliverFlows(root, center);
    for (const chat of this.flowStore(root).snapshot()) this.sessionsChanged?.(root, chat.chatId);
    return true;
  }

  /** Numbers a new owner session durably as soon as the Human adds it, then tells its chat and the work tab. */
  public async addSession(root: string, chatId: string, agentId: string): Promise<string | undefined> {
    const store = this.flowStore(root), known = store.sessionNumber(chatId, agentId), number = store.addSession(chatId, agentId);
    if (!number || known) return number;
    try { await this.saveFlows(true); } catch (error) { store.removeSession(chatId, agentId); throw error; }
    const center = this.centers.get(centerKey(root, "flow"));
    if (center?.ready && !center.closed) await this.deliverFlows(root, center);
    this.sessionsChanged?.(root, chatId);
    return number;
  }

  /** Whether a message or run of this session was ever recorded; a session added with "+" has none until its first message. */
  public sessionStarted(root: string, chatId: string, agentId: string): boolean {
    return this.flowStore(root).sessionStarted(chatId, agentId);
  }

  /** A conductor chat's numbered Main sessions with their roles, in number order, for that chat's session tabs. */
  public sessionIdentities(root: string, chatId: string): readonly { readonly agentId: string; readonly number?: string; readonly role?: string; readonly closed?: true }[] {
    const chat = this.flowStore(root).snapshot().find(item => item.chatId === chatId);
    if (!chat || chat.sessionRole !== "conductor") return [];
    const order = (value?: string) => Number(/^A(\d+)$/.exec(value ?? "")?.[1] ?? Infinity);
    return [...new Set([...Object.keys(chat.sessionNumbers ?? {}), ...Object.keys(chat.sessionLabels ?? {})])]
      .map(agentId => ({ agentId, ...(chat.sessionNumbers?.[agentId] ? { number: chat.sessionNumbers[agentId] } : {}), ...(chat.sessionLabels?.[agentId] ? { role: chat.sessionLabels[agentId] } : {}),
        ...(chat.closedSessions && Object.hasOwn(chat.closedSessions, agentId) ? { closed: true as const } : {}) }))
      .sort((a, b) => order(a.number) - order(b.number));
  }

  public sessionDisplay(root: string): { count: number; agentIds: string[]; open: number } {
    const { count, agentIds, open } = this.ownerDisplay(root);
    return { count, agentIds, open };
  }

  /**
   * Whether this open owner session is past the owner window's saved owner count ("숨긴 담당자"). Read at each routing
   * decision from the stored count and flow store, so showing the owner again makes it a candidate again.
   */
  public sessionHidden(root: string, agentId: string): boolean {
    return this.ownerDisplay(root).hidden.includes(agentId);
  }

  private ownerDisplay(root: string): OwnerSessionDisplay {
    const saved = this.orderStore?.get<Record<string, number>>(FLOW_SESSION_LIMIT_KEY)?.[root];
    const count = Number.isSafeInteger(saved) && saved! > 0 ? saved! : 5;
    return ownerSessionDisplay(this.flowStore(root).snapshot().flatMap(chat => this.sessionIdentities(root, chat.chatId)), count);
  }

  private async saveSessionLimit(root: string, count: number): Promise<void> {
    const write = this.orderWrite.then(async () => {
      if (!this.orderStore) throw new Error("Session display storage is unavailable");
      const all = this.orderStore.get<Record<string, number>>(FLOW_SESSION_LIMIT_KEY);
      await this.orderStore.update(FLOW_SESSION_LIMIT_KEY, { ...all, [root]: count });
    });
    this.orderWrite = write.catch(() => undefined);
    await write;
    const center = this.centers.get(centerKey(root, "flow"));
    if (center?.ready && !center.closed) await this.deliverFlows(root, center);
    for (const chat of this.flowStore(root).snapshot()) this.sessionsChanged?.(root, chat.chatId);
  }

  /** Told after a session's role is saved, so that chat's session tabs show it. */
  public sessionsChanged?: (root: string, chatId: string) => void;

  /** Session labels live in this window's flow store, so routing reads them directly; nothing to refresh. */
  public async refreshConductorLabels(_root: string): Promise<void> { /* labels are host-only */ }

  private async editSessionLabel(root: string, center: Center, message: WorkChatTypes.SessionLabelRequest): Promise<void> {
    const result = { ...message, type: "work.session.label.result" as const };
    try {
      if (!this.orderStore) throw new Error(localize("work.sessionLabel.unavailable"));
      const storage = this.orderStore;
      // Serialize with observation writes, and publish the new annotation to routing only after it is durable.
      const writing = this.flowWrite.then(async () => {
        const store = this.flowStore(root), draft = new MessageFlowStore(store.snapshot());
        if (!draft.setSessionLabel(message.chatId, message.agentId, message.label)) throw new Error(localize("work.sessionLabel.unavailable"));
        const sessionLabels = draft.snapshot().find(chat => chat.chatId === message.chatId)!.sessionLabels;
        const key = "agentFactory.controlCenter.messageFlows";
        const snapshots = Object.fromEntries([...this.flows].map(([project, flow]) => [project, flow.snapshot().map(chat =>
          project === root && chat.chatId === message.chatId ? { ...chat, sessionLabels } : chat)]));
        await storage.update(key, { ...storage.get<Record<string, readonly ConversationFlow[]>>(key), ...snapshots });
        store.setSessionLabel(message.chatId, message.agentId, message.label);
      });
      this.flowWrite = writing.catch(() => undefined);
      await writing;
      await this.deliverFlows(root, center);
      this.sessionsChanged?.(root, message.chatId);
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
    const center = this.centers.get(centerKey(root, "flow"));
    if (center?.ready && !center.closed) await this.deliverFlows(root, center);
    this.publishRequests(root);
    return true;
  }

  /** Keeps the flow screen's chat name in step with a renamed or fixed-name chat. */
  public renameFlowChat(root: string, chatId: string, title: string, sessionRole?: ConversationFlow["sessionRole"]): void {
    if (!this.flowStore(root).rename(chatId, title, sessionRole)) return;
    const center = this.centers.get(centerKey(root, "flow"));
    if (center?.ready && !center.closed) void this.deliverFlows(root, center);
    if (!this.flowSave) this.flowSave = setTimeout(() => { this.flowSave = undefined; this.saveFlows(); }, 250);
  }

  /**
   * The project's saved flow records. They live in global state, so they outlast the workspace state that holds the
   * chat list and the conductor designation when VS Code opens the folder under a new workspace identity.
   */
  public flowRecords(root: string): readonly ConversationFlow[] {
    return this.flowStore(root).snapshot();
  }

  /**
   * Makes every other conductor chat of the project an ordinary soloist chat (Human 2026-11-25, messages 14073c41 and
   * 75d2077c), so the owner window, owner numbering and routing count only the kept conductor's owners. Soloist chats are
   * left as they are. Records stay; former owner numbers are kept unused. The IDs changed are returned.
   */
  public async demoteConductorFlows(root: string, keepChatId: string, title: (chat: ConversationFlow) => string): Promise<readonly string[]> {
    const store = this.flowStore(root);
    const demoted = store.snapshot().filter(chat => chat.sessionRole === "conductor" && chat.chatId !== keepChatId);
    for (const chat of demoted) store.demoteConductor(chat.chatId, title(chat));
    if (!demoted.length) return [];
    await this.saveFlows(true);
    const center = this.centers.get(centerKey(root, "flow"));
    if (center?.ready && !center.closed) await this.deliverFlows(root, center);
    this.ownersChanged(root, true);
    for (const chat of demoted) this.sessionsChanged?.(root, chat.chatId);
    return demoted.map(chat => chat.chatId);
  }

  /** Forget this project's UI history after its runtime conversations have been explicitly deleted. */
  public async resetObservations(root: string, reopenWork = false): Promise<number> {
    const count = this.flowStore(root).snapshot().length;
    this.flows.set(root, new MessageFlowStore());
    this.requestEntries.set(root, { entries: [], readAt: Date.now() });
    for (const key of this.flowChecked.keys()) if ((JSON.parse(key) as unknown[])[0] === root) this.flowChecked.delete(key);
    const write = this.flowWrite.then(async () => {
      if (!this.orderStore) throw new Error("Message flow storage is unavailable");
      const key = "agentFactory.controlCenter.messageFlows";
      await this.orderStore.update(key, { ...this.orderStore.get<Record<string, readonly ConversationFlow[]>>(key), [root]: [] });
    });
    this.flowWrite = write.catch(() => undefined);
    await write;
    if (reopenWork) {
      // An explicit sandbox reset also discards a stale serialized work tab. Create its replacement first so
      // closing the old editor cannot remove a split. Ordinary navigation still restores the original tab.
      const previous = this.centers.get(centerKey(root, "flow"));
      const restored = this.restoredTabs(root, "flow");
      const panel = createLoadingWebviewPanel(CONTROL_CENTER_VIEW_TYPE, this.title(root, "flow"),
        { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
        { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [...this.templates.localResourceRoots] });
      previous?.panel.dispose();
      await this.attach(root, panel, "flow");
      if (restored.length) await vscode.window.tabGroups.close(restored, true);
    }
    const center = this.centers.get(centerKey(root, "flow"));
    if (center?.ready && !center.closed) {
      await center.panel.webview.postMessage({ type: "project.tasks", entries: [] });
      await this.deliverFlows(root, center);
    }
    this.publishRequests(root);
    return count;
  }

  /** The chats that show tracked requests: they receive every update and can ask to reveal a request. */
  public setRequestBridge(bridge: RequestBridge): void { this.requestBridge = bridge; }

  /** One computation for the conductor screen and the chats, so both show the same state for the same request. */
  public trackedRequests(root: string): readonly TrackedRequest[] {
    return trackRequests({ flows: this.flowStore(root).snapshot(), entries: this.requestEntries.get(root)?.entries ?? [] });
  }

  /**
   * A chat opened or asked again: read the task records it depends on when they are older than the refresh interval,
   * settle cached runs and messages from the runtime records, then publish. Nothing here starts or resumes a run.
   */
  public async refreshRequests(root: string, force = false): Promise<void> {
    const known = this.requestEntries.get(root);
    if (force || !known || Date.now() - known.readAt > REQUEST_ENTRIES_MAX_AGE_MS) {
      const entries = await this.readTasks(root).catch(() => undefined);
      if (entries) this.requestEntries.set(root, { entries, readAt: Date.now() });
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
    if (!this.flowSave) this.flowSave = setTimeout(() => { this.flowSave = undefined; this.saveFlows(); }, 250);
    const center = this.centers.get(centerKey(root, "flow"));
    if (center?.ready && !center.closed) void this.deliverFlows(root, center);
    this.publishRequests(root);
    return true;
  }

  private scheduleRequests(root: string): void {
    if (this.requestTimers.has(root)) return;
    this.requestTimers.set(root, setTimeout(() => { this.requestTimers.delete(root); this.publishRequests(root); }, 200));
  }

  private publishRequests(root: string): void {
    const requests = this.trackedRequests(root);
    const serialized = JSON.stringify(requests);
    if (this.requestsPosted.get(root) === serialized) return;
    this.requestsPosted.set(root, serialized);
    for (const view of ["flow"] as const) {
      const center = this.centers.get(centerKey(root, view));
      if (center?.ready && !center.closed) void Promise.resolve(center.panel.webview.postMessage({ type: "requests.state", requests })).catch(() => false);
    }
    this.requestBridge?.publish(root, requests);
  }

  private saveFlows(propagateFailure = false): Promise<void> {
    if (!this.orderStore) return Promise.resolve();
    const store = this.orderStore;
    const writing = this.flowWrite.then(async () => {
      const saved = store.get<Record<string, readonly ConversationFlow[]>>("agentFactory.controlCenter.messageFlows") ?? {};
      await store.update("agentFactory.controlCenter.messageFlows", { ...saved,
        ...Object.fromEntries([...this.flows].map(([root, flow]) => [root, flow.snapshot()])) });
    });
    this.flowWrite = writing.catch(error => { console.error("Unable to save message flow observations", error); });
    return propagateFailure ? writing : this.flowWrite;
  }

  /**
   * A chat stops reporting its runs once it closes, so a finished run would stay "running" here. Read the recorded
   * state of every run still shown as unfinished; an end state replaces the lost observation, nothing else changes.
   */
  private async settleFlows(root: string, center?: Center, force = false): Promise<void> {
    const read = this.team?.runStatus;
    if (!read || this.flowSettling.has(root)) return;
    this.flowSettling.add(root);
    try {
      const store = this.flowStore(root);
      let changed = false;
      // A cached message without an observed run: its runtime request carries the message reference when it started.
      const find = this.team?.messageRuns;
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
      // A report the chat never observed (it carries no message reference) is found by the run it continues.
      const reports = this.team?.reportRuns;
      const awaiting = reports ? trackRequests({ flows: store.snapshot(), entries: this.requestEntries.get(root)?.entries ?? [] })
        .filter(item => item.reason === "awaiting-report" && (force || (this.flowChecked.get(JSON.stringify([root, "report", item.id])) ?? 0) <= Date.now())) : [];
      // A report names the run that dispatched the work, which need not be the request's latest run (observed
      // 2026-10-29: an earlier stop report became the latest run, so the later completion report was never linked).
      type Own = { agentId: string; runId: string };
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
      const execution = this.team?.runExecution;
      const missing = execution ? store.missingExecution().filter(run => force ||
        (this.flowChecked.get(JSON.stringify([root, "execution", run.agentId, run.runId])) ?? 0) <= Date.now()) : [];
      // Read old snapshots in bounded batches; missing/unreadable metadata does not cause per-tick disk scans.
      for (let index = 0; index < missing.length; index += 4) await Promise.all(missing.slice(index, index + 4).map(async run => {
        const metadata = await execution!(root, run.agentId, run.runId).catch(() => undefined);
        if (metadata && store.fillExecution(run.agentId, run.runId, metadata)) changed = true;
        this.flowChecked.set(JSON.stringify([root, "execution", run.agentId, run.runId]), Date.now() + MESSAGE_RECHECK_MS);
      }));
      if (!changed) return;
      if (!this.flowSave) this.flowSave = setTimeout(() => { this.flowSave = undefined; this.saveFlows(); }, 250);
      const screen = center ?? this.centers.get(centerKey(root, "flow"));
      if (screen?.ready && !screen.closed) await this.deliverFlows(root, screen);
      this.publishRequests(root);
    } finally {
      this.flowSettling.delete(root);
    }
  }

  private async requestTracking(root: string, _center: Center, message: RequestTrackingMessage): Promise<void> {
    if (message.type === "requests.request") { await this.refreshRequests(root, true); return; }
    if (message.type === "requests.acknowledge") { this.acknowledgeRequest(root, message.chatId, message.messageId); return; }
    if (message.type !== "requests.reveal") return;
    if (!await this.requestBridge?.reveal(root, message)) void vscode.window.showInformationMessage(localize("requests.chatClosed"));
  }

  /**
   * Posts the flow snapshot unless this screen already has the same one. The store replaces a chat's record whenever it
   * changes, so the same records mean the same snapshot: a route event that changed nothing, or a delivery right after
   * another, is not serialized and drawn again (measured 2026-11-15: every route event posted the snapshot, the owner
   * marks and the requests, three full repaints of the owner window).
   */
  private postFlowSnapshot(root: string, center: Center, force = false): Promise<boolean> | undefined {
    const chats = this.flowStore(root).snapshot(), sessionDisplay = this.sessionDisplay(root), display = JSON.stringify(sessionDisplay);
    const posted = center.flowPosted;
    if (!force && posted && posted.display === display && posted.chats.length === chats.length && posted.chats.every((chat, index) => chat === chats[index])) return undefined;
    center.flowPosted = { chats, display };
    return Promise.resolve(center.panel.webview.postMessage({ type: "control.flow.snapshot", sessionDisplay, chats }));
  }

  /** `force` answers a screen that just loaded or asked to refresh: it receives everything, even when nothing changed. */
  private async deliverFlows(root: string, center: Center, force = false): Promise<void> {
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

  public async showSettings(root: string, section: "general" | "providers"): Promise<void> {
    await this.open(root, undefined, "home");
    const center = this.centers.get(centerKey(root, "home"));
    if (!center || center.closed) return;
    center.settingsSection = section;
    if (center.ready) { await center.panel.webview.postMessage({ type: "settings.open", section }); center.settingsSection = undefined; }
  }

  public async showWork(root: string, agentId: string, runId?: string): Promise<void> {
    await this.open(root, undefined, "flow");
    const center = this.centers.get(centerKey(root, "flow"));
    if (!center || center.closed) return;
    center.workSelection = { agentId, runId };
    if (center.ready) await center.panel.webview.postMessage({ type: "work.selection", agentId, runId });
  }

  public async showFlow(root: string, chatId: string, messageId?: string): Promise<void> {
    await this.open(root, undefined, "flow");
    const center = this.centers.get(centerKey(root, "flow"));
    if (!center || center.closed) return;
    center.flowSelection = { chatId, messageId };
    if (center.ready) await this.deliverFlows(root, center);
  }
  private readonly centers = new Map<string, Center>();
  private readonly opening = new Map<string, Promise<void>>();
  /** The chat test bridge: a screen's debug reports go here under that screen's debug target ID. */
  public debugTap: { report(target: string, message: Extract<ClientMessage, { type: "debug.report" }>): void } | undefined;
  private disposed = false;
  public constructor(
    private readonly templates: ChatTemplateRenderer,
    private readonly readTasks: (root: string) => Promise<readonly ProjectTaskEntry[]>,
    private readonly openTask: (root: string, action: TaskAction) => Promise<void>,
    private readonly workers?: WorkerControl,
    private readonly orderStore?: OrderStore,
    private readonly team?: TeamRecords,
    private readonly conductor?: ConductorBoardAccess,
    private readonly notes?: NotesAccess,
    private readonly readModelAliases?: () => Promise<ModelAliases>,
    private readonly documents?: DocumentAccess,
    private readonly readAccounts: typeof readProviderAccountUsage = readProviderAccountUsage,
    private readonly openSettings?: (root: string, section: "general" | "providers") => Promise<void>,
    private readonly settings?: ControlSettingsAccess
  ) {
    if (this.orderStore) this.readAccounts.setSnapshotStore?.(this.orderStore);
    this.conductorSubscription = conductor?.subscribe((root, line) => this.forwardConductor(root, line));
  }
  /** Settings developer tab: only the Agent Factory source workspace, when trusted, runs its own release tooling. */
  private async developerApply(root: string, center: Center): Promise<void> {
    if (!vscode.workspace.isTrusted || !await isDeveloperWorkspace(root)) return;
    const post = async (message: HostMessage): Promise<void> => { if (!center.closed) await center.panel.webview.postMessage(message); };
    const result = await applyWorkingTrees(root, vscode.env.appRoot, stage => void post({ type: "developer.apply.progress", stage }));
    await post({ type: "developer.apply.result", ...result });
  }
  private async deliverResourceSelection(center: Center): Promise<void> {
    const selection = center.resourceSelection;
    if (selection && !center.closed && await center.panel.webview.postMessage(selection) && center.resourceSelection === selection) center.resourceSelection = undefined;
  }

  private async homeMessage(root: string, center: Center, message: ControlHomeMessage): Promise<void> {
    if (center.view !== "home") return;
    if (this.settings) { await center.panel.webview.postMessage({ type: "settings.open", section: message.section }); return; }
    if (!this.openSettings) throw new Error(localize("control.home.unavailable"));
    await this.openSettings(root, message.section);
  }
  private readonly conductorSubscription?: () => void;
  /** Order saves are applied one after another so a later drop never loses to an earlier write. */
  private orderWrite: Promise<void> = Promise.resolve();
  private readonly editorPositions = new Map<string, vscode.ViewColumn>();
  /** One worker action at a time per project and worker: repeated clicks never start a second stop, send or removal. */
  private readonly workerActions = new Set<string>();

  public async showNotes(root: string, selection: NotesSelection): Promise<void> {
    await this.open(root, undefined, "notes");
    const center = this.centers.get(centerKey(root, "notes"));
    if (!center || center.closed) return;
    center.selection = undefined;
    center.logSelection = undefined;
    center.notesSource = selection.sourceChatId;
    center.notesSelection = selection;
    if (center.ready) await this.deliverNotesSelection(center);
  }

  private async deliverNotesSelection(center: Center): Promise<void> {
    const selection = center.notesSelection;
    if (!selection || center.closed) return;
    const delivered = await center.panel.webview.postMessage({ type: "control.notes.open", draft: selection.draft, chatTitle: selection.chatTitle });
    if (delivered && !selection.draft && center.notesSelection === selection) center.notesSelection = undefined;
  }

  private async noteMessage(root: string, center: Center, message: Extract<ClientMessage, { type: "notes.list" | "notes.save" | "notes.folder.create" | "notes.folder.rename" | "notes.folder.move" | "notes.insert" | "notes.draft.accepted" }>): Promise<void> {
    try {
      if (!this.notes) throw new Error("Notes are unavailable");
      const store = this.notes.store;
      if (message.type === "notes.draft.accepted") {
        const selection = center.notesSelection;
        if (selection?.draft?.id === message.id && selection.draft.scope === message.scope) {
          await this.notes.draftAccepted(selection.sourceChatId, selection.draft);
          if (center.notesSelection === selection) center.notesSelection = undefined;
        }
      } else if (message.type === "notes.insert") {
        const files: { uri: vscode.Uri; name: string }[] = [];
        for (const id of message.attachmentIds ?? []) {
          const attachment = message.scope && await store.attachment(message.scope, id);
          const path = attachment && await this.notes.attachments.file(attachment).catch(() => undefined);
          if (!attachment || !path) throw new Error(localize("notes.attachment.missing"));
          files.push({ uri: vscode.Uri.file(path), name: attachment.name });
        }
        await this.notes.insert(root, message.text, center.notesSource, files);
        await center.panel.webview.postMessage({ type: "notes.insert.result", requestId: message.requestId });
      } else if (message.type === "notes.save") {
        const note = await store.save(message.scope, message.note);
        await center.panel.webview.postMessage({ type: "notes.save.result", requestId: message.requestId, scope: message.scope, id: note.id, note });
      } else {
        const folder = message.type === "notes.folder.create" ? await store.createFolder(message.scope, [message.parent, message.name].filter(Boolean).join("/"), true)
          : message.type === "notes.folder.rename" ? await store.renameEmptyFolder(message.scope, message.folder, message.name)
          : message.type === "notes.folder.move" ? await store.moveFolder(message.scope, message.folder, message.parent) : undefined;
        await center.panel.webview.postMessage({ type: "notes.list.result", scope: message.scope, notes: await store.list(message.scope), folders: await store.folders(message.scope),
          ...(message.type === "notes.list" ? { requestId: message.requestId } : { requestId: message.requestId, folder }) });
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (message.type === "notes.insert") await center.panel.webview.postMessage({ type: "notes.insert.result", requestId: message.requestId, error: detail });
      else if (message.type === "notes.save") await center.panel.webview.postMessage({ type: "notes.save.result", requestId: message.requestId, scope: message.scope, id: message.note.id, error: detail });
      else if (message.type !== "notes.draft.accepted") await center.panel.webview.postMessage({ type: "notes.list.result", scope: message.scope, notes: [], error: detail,
        requestId: message.requestId });
      else await this.notice(center, error);
    }
  }

  private async noteAttachmentMessage(root: string, center: Center, message: Extract<ClientMessage, { type: `notes.attachment.${string}` }>): Promise<void> {
    const result = { type: "notes.attachment.result", requestId: message.requestId, scope: message.scope, id: message.id };
    try {
      if (!this.notes) throw new Error("Notes are unavailable");
      const { store, attachments } = this.notes;
      if (message.type === "notes.attachment.add") {
        // Picked files join the same per-file copy flow as pasted and dropped files.
        const files = await vscode.window.showOpenDialog({ canSelectMany: true, canSelectFolders: false, canSelectFiles: true, title: localize("notes.attach") });
        await center.panel.webview.postMessage({ ...result, ...(files?.length ? { uris: files.map(file => file.toString()) } : {}) });
        return;
      }
      if (message.type === "notes.attachment.import") {
        let attachment: NoteStoreTypes.NoteAttachment;
        if ("uri" in message) {
          // A copied file's URI names a file on the UI machine; a remote Host would read another machine.
          if (message.clipboard && vscode.env.remoteName) throw new Error(localize("notes.attachment.clipboard.remote"));
          const uri = vscode.Uri.parse(message.uri, true);
          attachment = await attachments.importFile(uri.fsPath).catch((error: unknown) => {
            throw (error as Error | undefined)?.message === "Choose a regular file" ? new Error(localize("notes.attachment.folder")) : error;
          });
        } else attachment = await attachments.importBytes(message.name, Buffer.from(message.data, "base64"));
        try { await store.stage(message.scope, [attachment]); }
        catch (error) { await attachments.discard(attachment).catch(() => undefined); throw error; }
        await center.panel.webview.postMessage({ ...result, attachment });
        return;
      }
      // Staged copies are reachable before the draft that holds them finishes saving.
      const attachment = await store.attachment(message.scope, message.attachmentId);
      if (!attachment) throw new Error("Attachment is unavailable");
      if (message.type === "notes.attachment.preview") {
        await center.panel.webview.postMessage({ ...result, preview: await attachments.preview(attachment) });
        return;
      }
      if (message.type === "notes.attachment.open") await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(await attachments.file(attachment)), { preview: true });
      else {
        const destination = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(join(root, attachment.name)) });
        if (destination) await attachments.export(attachment, destination.fsPath);
      }
      await center.panel.webview.postMessage(result);
    } catch (error) {
      await center.panel.webview.postMessage({ ...result, error: describeError(error) });
    }
  }

  public async showRequest(root: string, view: RequestView): Promise<void> {
    await this.open(root, undefined, "performers");
    const center = this.centers.get(centerKey(root, "performers"));
    if (!center || center.closed) return;
    center.requestView = view;
    if (center.ready) await center.panel.webview.postMessage({ type: "request.view", view });
  }

  public async showLogs(root: string, selection: LogQuery): Promise<void> {
    await this.open(root, undefined, "dashboard");
    const center = this.centers.get(centerKey(root, "dashboard"));
    if (!center || center.closed) return;
    center.notesSelection = undefined;
    center.logSelection = selection;
    if (center.ready) await this.deliverLogSelection(center);
  }

  private async deliverLogSelection(center: Center): Promise<void> {
    const selection = center.logSelection;
    if (!selection || center.closed) return;
    const delivered = await center.panel.webview.postMessage({ type: "control.logs.selection", selection });
    // Navigation is one-shot: a later reload must keep the user's saved filters.
    if (delivered && center.logSelection === selection) center.logSelection = undefined;
  }

  private async logs(root: string, center: Center, message: Extract<ClientMessage, { type: "logs.runs.request" | "logs.read.request" | "usage.request" }>): Promise<void> {
    const type = message.type === "usage.request" ? "usage.report" : message.type === "logs.runs.request" ? "logs.runs" : "logs.page";
    try {
      if (!this.team?.logRuns || !this.team.runLogs) throw new Error("Log reader unavailable");
      const result = message.type === "logs.read.request" ? await this.team.runLogs(root, message.query) : await this.team.logRuns(root, message.type === "usage.request" && message.analysis === true);
      if (!center.closed) await center.panel.webview.postMessage({ type, requestId: message.requestId, ...result });
    } catch (error) {
      if (!center.closed) await center.panel.webview.postMessage({ type, requestId: message.requestId, error: error instanceof Error ? error.message : String(error) });
    }
  }

  /** A newly submitted or settled check invalidates the open project's document view. */
  public documentsChanged(root: string): void {
    const center = this.centers.get(centerKey(root, "docs"));
    if (center && !center.closed) void center.panel.webview.postMessage({ type: "docs.changed" });
  }

  private auditPath(record: DocsAuditRecord): string {
    return `@docs-audit/${encodeURIComponent(record.messageId)}.md`;
  }

  private auditStatus(record: DocsAuditRecord, language?: string): string {
    const status = record.status ?? "pending";
    if (status === "needs-human-decision") return localizeIn(language, "flow.display.needs-human-decision");
    if (status === "created") return localizeIn(language, "conductorQueue.status.accepted");
    return status === "pending" || status === "unavailable" ? localizeIn(language, `docs.audit.${status}`)
      : localizeIn(language, `conductorQueue.status.${status}`);
  }

  private async auditRecord(root: string, path: string): Promise<DocsAuditRecord> {
    const record = (await this.team?.docsAudits?.(root))?.find(item => this.auditPath(item) === path);
    if (!record) throw new Error("Document check record unavailable");
    return record;
  }

  private async auditText(root: string, path: string, language?: string): Promise<{ text: string }> {
    const record = await this.auditRecord(root, path);
    const text = record.runId ? await this.team?.runResult?.(root, record.agentId, record.runId) : undefined;
    return { text: `# ${localizeIn(language, "docs.audit.history")}\n\n${new Date(record.requestedAt).toLocaleString(language)} · ${this.auditStatus(record, language)}\n\n${text || localizeIn(language, "docs.audit.noResult")}` };
  }

  private async syncDocuments(root: string, center: Center, message: Extract<ClientMessage, { type: "docs.sync.request" }>): Promise<void> {
    // A reconcile writes backups, so it never shares a plain sync that is already running for the project.
    const key = message.reconcile ? root + "\0reconcile" : root;
    let operation = this.documentSyncs.get(key);
    if (!operation) {
      operation = (async () => {
        try {
          if (!this.documents?.sync) throw new Error(localize("experience.unavailable"));
          return { data: await this.documents.sync(root, message.planId, message.reconcile ? { reconcile: true } : undefined) };
        } catch (error) {
          const data = await this.documents?.experience?.(root, "sync-status", {}).catch(() => undefined);
          return { data, error: error instanceof Error ? error.message : String(error) };
        }
      })();
      this.documentSyncs.set(key, operation);
    }
    try {
      const result = await operation;
      if (!center.closed) await center.panel.webview.postMessage({ type: "docs.sync.result", requestId: message.requestId, ...result });
    } finally {
      if (this.documentSyncs.get(key) === operation) this.documentSyncs.delete(key);
    }
  }

  private async experience(root: string, center: Center, message: Extract<ClientMessage, { type: "experience.request" }>): Promise<void> {
    try {
      if (!this.documents?.experience) throw new Error(localize("experience.unavailable"));
      let data = await this.documents.experience(root, message.action === "use" ? "select" : message.action, message.input);
      if (message.action === "use") {
        const context = parseDocumentContext(data.documentContext);
        if (!context || typeof data.title !== "string" || !this.documents.stageEvidence) throw new Error("Invalid evidence selection");
        data = { staged: await this.documents.stageEvidence(root, data.title, context) };
      }
      if (!center.closed) await center.panel.webview.postMessage({ type: "experience.result", requestId: message.requestId, action: message.action, data });
    } catch (error) {
      if (!center.closed) await center.panel.webview.postMessage({ type: "experience.result", requestId: message.requestId, action: message.action, error: error instanceof Error ? error.message : String(error) });
    }
  }

  /** Document list, one document's text, or one linked diagram; each reply carries its request ID. */
  private async document(root: string, center: Center, message: Extract<ClientMessage, { type: "docs.list.request" | "docs.read.request" | "docs.diagram.request" }>): Promise<void> {
    const type = message.type === "docs.list.request" ? "docs.list" : message.type === "docs.read.request" ? "docs.read" : "docs.diagram";
    const identity = message.type === "docs.list.request" ? {} : { source: message.source, path: message.path };
    try {
      if (!this.documents) throw new Error("Document viewer unavailable");
      const library = this.documents.library;
      const records = message.type === "docs.list.request" ? await this.team?.docsAudits?.(root) ?? [] : [];
      let reply = message.type === "docs.list.request" ? { groups: [...await library.list(root), ...(this.team?.docsAudits ? [{ id: "docs-audit", scope: "project", source: "project", base: "@docs-audit",
        entries: records.map(record => ({ source: "project", path: this.auditPath(record), title: this.auditStatus(record, message.language),
          files: [], record: true, modified: record.requestedAt })) }] : [])] }
        : message.type === "docs.read.request" ? message.source === "project" && message.path.startsWith("@docs-audit/")
          ? await this.auditText(root, message.path, message.language) : await library.read(root, message.source, message.path)
        : { diagram: await this.documents.diagram(await library.diagram(root, message.source, message.path)) };
      if (message.type === "docs.read.request" && message.source === "project" &&
          /^docs\/(original|refined|skills|progress|processed|lessons-learned)\//.test(message.path) && this.documents.experience) {
        // Pin the bytes actually displayed, rather than silently selecting a newer version on click.
        try {
          const evidence = await this.documents.experience(root, "read", { source: { kind: "document", path: message.path } });
          if (typeof evidence.text !== "string" || typeof evidence.revision !== "string") throw new Error("Invalid canonical document response");
          reply = Object.assign({}, reply, { text: evidence.text, revision: evidence.revision });
        } catch (error) {
          // Older plugins and non-canonical documents remain readable, but cannot be silently pinned.
          reply = Object.assign({}, reply, { evidenceError: error instanceof Error ? error.message : String(error) });
        }
      }
      if (!center.closed) await center.panel.webview.postMessage({ type, requestId: message.requestId, ...identity, ...reply });

    } catch (error) {
      if (!center.closed) await center.panel.webview.postMessage({ type, requestId: message.requestId, ...identity, error: error instanceof Error ? error.message : String(error) });
    }
  }

  /** Document edits reach the open viewer without a refresh button; a burst of saves becomes one reload. */
  private async watchDocuments(root: string, center: Center): Promise<void> {
    if (!this.documents) return;
    let pending: ReturnType<typeof setTimeout> | undefined;
    const changed = () => {
      if (pending) clearTimeout(pending);
      pending = setTimeout(() => { pending = undefined; if (!center.closed) void center.panel.webview.postMessage({ type: "docs.changed" }); }, 300);
    };
    center.subscriptions.push({ dispose: () => { if (pending) clearTimeout(pending); } });
    const sources = [...await this.documents.library.watched(root).catch(() => []),
      { base: root, pattern: "{.codex,.claude,.agents}/{skills/**,.document-sync/{manifest,pending,batch}.json}" }];
    for (const { base, pattern } of sources) {
      if (center.closed) return;
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(base), pattern));
      center.subscriptions.push(watcher, watcher.onDidChange(changed), watcher.onDidCreate(changed), watcher.onDidDelete(changed));
    }
  }

  /** Bind a tab VS Code restored after reload/restart. A duplicate of an already open project tab is closed. */
  public async revive(root: string, panel: vscode.WebviewPanel, view: ControlCenterView = "performers"): Promise<void> {
    view = workView(view);
    if (this.disposed) { panel.dispose(); return; }
    const key = centerKey(root, view);
    const existing = this.centers.get(key);
    if (existing && !existing.closed) { if (existing.panel !== panel) panel.dispose(); return; }
    // attach registers its owner synchronously. Do not await open: it may itself be waiting for this restoration.
    const operation = this.attach(root, panel, view);
    if (!this.opening.has(key)) this.opening.set(key, operation);
    try { await operation; } finally { if (this.opening.get(key) === operation) this.opening.delete(key); }
  }

  /** Opens or reveals one editor per project and screen. The main entry point requests the launcher explicitly. */
  public async open(root: string, selection?: Selection, view: ControlCenterView = "performers", background = false): Promise<void> {
    view = workView(view);
    if (this.disposed) return;
    const key = centerKey(root, view);
    const pending = this.opening.get(key);
    if (pending) { await pending; if (!this.disposed) await this.open(root, selection, view, background); return; }
    const existing = this.centers.get(key);
    if (existing && !existing.closed) {
      await this.reuse(existing, selection, background);
      return;
    }
    const operation = this.create(root, view, selection, background);
    this.opening.set(key, operation);
    try {
      await operation;
    } finally { if (this.opening.get(key) === operation) this.opening.delete(key); }
  }

  private async reuse(center: Center, selection?: Selection, background = false): Promise<void> {
    if (!background) center.panel.reveal(undefined, false);
    if (selection) { center.selection = selection; center.logSelection = undefined; center.notesSelection = undefined; }
    if (center.ready && selection) await center.panel.webview.postMessage({ type: "control.center.selection", ...selection });
    await this.closeRestoredDuplicates(center.root, center.view);
    await this.refresh(center.root, center);
  }

  /** Projects this window shows screens for; with only one, a tab title needs no project name. */
  private otherProjects(root: string): string[] {
    const roots = [...(vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath), ...[...this.centers.values()].filter(center => !center.closed).map(center => center.root)];
    return roots.filter(other => normalizedRoot(other) !== normalizedRoot(root));
  }

  /** The screen name alone; the project name is added only while several projects share the window (Human request 2026-10-18, message 327aff7a). */
  private title(root: string, view: ControlCenterView): string {
    return this.otherProjects(root).length ? `${localize(VIEW_TITLES[view])} · ${basename(root)}` : localize(VIEW_TITLES[view]);
  }

  /** Layout tabs exist before VS Code invokes their serializer. Titles identify only an unambiguous project. */
  private restoredTabs(root: string, view: ControlCenterView): vscode.Tab[] {
    const name = basename(root);
    const others = this.otherProjects(root);
    if (others.some(other => basename(other) === name)) return [];
    // Tabs saved with the project name still match; a bare screen name matches only while no other project is open.
    const titleKeys = view === "flow" ? [VIEW_TITLES[view], "work.title.legacy", "messageFlow.tab", "domainCenter.tab"]
      : view === "home" ? [VIEW_TITLES[view], "control.home.legacy"] : [VIEW_TITLES[view]];
    const titles = new Set(titleKeys.flatMap(title => ["en", "ko"].flatMap(language => [`${localizeIn(language, title)} · ${name}`,
      ...(others.length ? [] : [localizeIn(language, title)])])));
    const tabs = (vscode.window.tabGroups?.all ?? []).flatMap(group => group.tabs).filter(tab => {
      const type = (tab.input as { viewType?: unknown } | undefined)?.viewType;
      return (type === CONTROL_CENTER_VIEW_TYPE || type === `mainThreadWebview-${CONTROL_CENTER_VIEW_TYPE}`) && titles.has(tab.label);
    });
    const owner = this.centers.get(centerKey(root, view));
    if (!owner || owner.closed) return tabs;
    const ownTabs = tabs.filter(tab => tab.group.viewColumn === owner.panel.viewColumn && tab.isActive === owner.panel.active);
    // An inactive panel may share its group with multiple inactive copies. Wait until its own tab is identifiable.
    return ownTabs.length === 1 ? tabs.filter(tab => tab !== ownTabs[0]) : [];
  }

  private async closeRestoredDuplicates(root: string, view: ControlCenterView): Promise<void> {
    const stale = this.restoredTabs(root, view).filter(tab => !tab.isActive);
    if (stale.length) await vscode.window.tabGroups.close(stale, true);
  }

  /** A screen opens next to the control-center tab it was opened from, otherwise beside the active editor. */
  private async create(root: string, view: ControlCenterView, selection?: Selection, background = false): Promise<void> {
    if (this.disposed) return;
    const key = centerKey(root, view);
    const restored = this.restoredTabs(root, view);
    if (restored.length) {
      const tab = restored.find(candidate => candidate.isActive) ?? restored[0]!;
      await restoreEditorTab(tab, () => this.centers.has(key), background, () => this.disposed);
    }
    if (this.disposed) return;
    const existing = this.centers.get(key);
    if (existing && !existing.closed) { await this.reuse(existing, selection, background); return; }
    // A tab closed during restoration must stay closed. A later explicit open can create it again.
    if (restored.length) return;
    const sibling = [...this.centers.values()].find(center => normalizedRoot(center.root) === normalizedRoot(root) && !center.closed)?.panel.viewColumn
      ?? CONTROL_CENTER_VIEWS.flatMap(screen => this.restoredTabs(root, screen))[0]?.group.viewColumn;
    const viewColumn = this.editorPosition(root, view) ?? sibling ?? vscode.ViewColumn.Beside;
    const panel = createLoadingWebviewPanel(CONTROL_CENTER_VIEW_TYPE,
      this.title(root, view), background ? { viewColumn, preserveFocus: true } : viewColumn,
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [...this.templates.localResourceRoots] });
    await this.attach(root, panel, view, selection);
  }

  private async attach(root: string, panel: vscode.WebviewPanel, view: ControlCenterView, selection?: Selection): Promise<void> {
    // Each screen has its own tab icon, drawn in the editor's light and dark tab colours.
    const images = this.templates.localResourceRoots[0];
    // The owners screen (view "flow") has the owner's icon; the conductor chat tab keeps the conductor figure of control-flow-*.svg.
    const icon = view === "flow" ? "owners" : view;
    if (images) panel.iconPath = { light: vscode.Uri.joinPath(images, "images", `control-${icon}-light.svg`), dark: vscode.Uri.joinPath(images, "images", `control-${icon}-dark.svg`) };
    panel.webview.options = { enableScripts: true, localResourceRoots: [...this.templates.localResourceRoots] };
    const key = centerKey(root, view);
    const center: Center = { panel, view, root, subscriptions: [], closed: false, ready: false, refreshing: false, selection };
    this.centers.set(key, center);
    this.rememberEditorPosition(root, view, panel.viewColumn);
    // A second project changes whether every title needs its project name.
    for (const open of this.centers.values()) if (!open.closed) open.panel.title = this.title(open.root, open.view);
    center.subscriptions.push(panel.onDidDispose(() => {
      this.settings?.dispose(panel);
      center.closed = true;
      if (center.timer) clearInterval(center.timer);
      for (const subscription of center.subscriptions) subscription.dispose();
      if (this.centers.get(key) === center) this.centers.delete(key);
      for (const open of this.centers.values()) if (!open.closed) open.panel.title = this.title(open.root, open.view);
    }));
    center.subscriptions.push(panel.onDidChangeViewState(() => {
      if (!center.closed) this.rememberEditorPosition(root, view, panel.viewColumn);
      this.updateObservation(center);
      if (!center.closed && panel.visible) {
        center.forcePost = true;
        void this.refresh(root, center, true);
        if (view === "flow") void this.settleFlows(root, center, true);
      }
      if (!center.closed && panel.active) void this.closeRestoredDuplicates(root, view).catch(error => log.warn("tabs.duplicate.close.failed", { error }));
    }));
    center.subscriptions.push(panel.webview.onDidReceiveMessage(raw => {
      const roleMessage = parseRolePoolMessage(raw);
      if (roleMessage && !center.closed) { void this.rolePoolControl(root, center, roleMessage); return; }
      const tracking = parseRequestTrackingMessage(raw);
      if (tracking && !center.closed) { void this.requestTracking(root, center, tracking).catch(error => this.notice(center, error)); return; }
      const message = parseClientMessage(raw);
      if (!message || center.closed) return;
      if (message.type === "work.session.reopen" && view === "flow") {
        void this.setSessionClosed(root, message.chatId, message.agentId, false).catch(error => this.notice(center, error));
        return;
      }
      if ((message.type === "work.session.add" || message.type === "work.session.close" || message.type === "work.session.reset" || message.type === "work.session.compact"
        || message.type === "work.session.stop" || message.type === "work.session.model" || message.type === "work.query.cancel" || message.type === "work.room.open") && view === "flow") {
        void (this.ownerSessions?.(root, message) ?? Promise.reject(new Error(localize("requests.chatClosed")))).catch(error => this.notice(center, error));
        return;
      }
      if (message.type === "work.helper.report" && view === "flow") {
        void this.helperReport(root, center, message.agentId, message.runId).catch(error => this.notice(center, error));
        return;
      }
      if (message.type === "work.session.label" && view === "flow") {
        this.labelWrite = this.labelWrite.then(() => this.editSessionLabel(root, center, message)).catch(error => this.notice(center, error));
        return;
      }
      if ((message.type === "work.chat.open" || message.type === "work.chat.message" || message.type === "work.pending.action") && view === "flow") {
        void this.workChat?.(root, panel, message).catch(error => this.notice(center, error)); return;
      }
      if (message.type === "debug.report") { this.debugTap?.report(debugTargetId(root, view), message); return; }
      if (message.type === "client.log") { log.child("webview")[message.level](message.event, { view, detail: message.detail }); return; }
      // Home shares the existing configuration handlers, through a strict configuration-only boundary.
      if (view === "home" && message.type !== "client.ready" && this.settings) {
        void this.settings.handle(root, panel, message).catch(error => this.notice(center, error));
      }
      // Execution messages are never routed by this screen.
      if (message.type === "client.ready") {
        // A reloaded document has no prior snapshot even when the retained host panel does.
        center.lastPosted = undefined;
        center.roomsPosted = undefined;
        center.forcePost = true;
        center.ready = true;
        hostDialogs.register(panel);
        void (async () => {
          // The tab keeps its project in webview state so a restored tab reopens the same project.
          await this.orderWrite;
          await panel.webview.postMessage({ type: "control.center.project", projectRoot: root, view, tabOrder: this.displayOrder(root, TAB_ORDER_KEY),
            ...(this.orderStore ? { flowSessionCount: this.orderStore.get<Record<string, number>>(FLOW_SESSION_LIMIT_KEY)?.[root], flowCollapsed: this.displayOrder(root, FLOW_COLLAPSED_KEY) } : {}) });
          if (center.workSelection) await panel.webview.postMessage({ type: "work.selection", ...center.workSelection });
          // Before the settings initialize, so a restored developer tab is already available.
          if (view === "home" && await isDeveloperWorkspace(root)) await panel.webview.postMessage({ type: "developer.tools", running: developerApplyRunning() });
          if (view === "home") {
            await this.settings?.initialize(root, panel).catch(error => this.notice(center, error));
            if (center.settingsSection) { await panel.webview.postMessage({ type: "settings.open", section: center.settingsSection }); center.settingsSection = undefined; }
          }
          if (view === "docs") {
            const tree = this.orderStore?.get<Record<string, unknown>>(DOCS_TREE_KEY)?.[root];
            const restored = tree && typeof tree === "object" ? parseClientMessage({ ...tree, type: "docs.tree.state" }) : undefined;
            if (restored?.type === "docs.tree.state") await panel.webview.postMessage(restored);
          }
          if (view === "flow") { await this.deliverFlows(root, center, true); void this.settleFlows(root, center, true); }
          if (center.selection) await panel.webview.postMessage({ type: "control.center.selection", ...center.selection });
          await this.deliverLogSelection(center);
          await this.deliverNotesSelection(center);
          await this.deliverResourceSelection(center);
          if (center.requestView) await panel.webview.postMessage({ type: "request.view", view: center.requestView });
          if (view === "performers" || view === "flow") void this.conductorSync(root, center);
          await this.refresh(root, center);
        })().catch(error => this.notice(center, error));
      } else if (message.type === "notes.attachment.add" || message.type === "notes.attachment.import" || message.type === "notes.attachment.preview" || message.type === "notes.attachment.open" || message.type === "notes.attachment.download") void this.noteAttachmentMessage(root, center, message);
      else if (message.type === "notes.list" || message.type === "notes.save" || message.type === "notes.folder.create" || message.type === "notes.folder.rename" || message.type === "notes.folder.move" || message.type === "notes.insert" || message.type === "notes.draft.accepted") void this.noteMessage(root, center, message);
      else if (message.type === "host.dialog.result") hostDialogs.respond(message.id, message.confirmed);
      else if (message.type === "message.copy") void Promise.resolve(vscode.env.clipboard.writeText(message.text)).catch(error => this.notice(center, error));
      else if (message.type === "project.tasks.request") {
        center.forcePost = true; void this.refresh(root, center, true);
        if (view === "flow") { void this.deliverFlows(root, center, true).then(() => this.settleFlows(root, center, true)); void this.conductorSync(root, center); }
      }
      else if (message.type.startsWith("control.home.")) void this.homeMessage(root, center, message as ControlHomeMessage).catch(error => this.notice(center, error));
      else if (message.type === "control.view.open") {
        const opened = message.view === "secrets" ? Promise.resolve(vscode.commands.executeCommand(SECRET_MANAGER_COMMAND)) : this.open(root, undefined, message.view);
        void opened.catch(error => this.notice(center, error));
      }
      else if (message.type === "usage.account.request") {
        void (async () => {
          if (this.readAccounts.snapshot) {
            const accounts = await this.readAccounts.snapshot();
            if (!center.closed) await center.panel.webview.postMessage({ type: "usage.account.report", requestId: message.requestId, accounts, refreshing: true });
          }
          const accounts = await this.readAccounts(message.force);
          if (!center.closed) await center.panel.webview.postMessage({ type: "usage.account.report", requestId: message.requestId, accounts });
        })().catch(error => this.notice(center, error));
      }
      else if (message.type === "logs.runs.request" || message.type === "logs.read.request" || message.type === "usage.request") void this.logs(root, center, message);
      else if (message.type === "experience.request") void this.experience(root, center, message);
      else if (message.type === "docs.sync.request") void this.syncDocuments(root, center, message);
      else if (message.type === "docs.list.request" || message.type === "docs.read.request" || message.type === "docs.diagram.request") void this.document(root, center, message);
      else if (message.type === "image.tool.save" && view === "home") void (async () => {
        const reply = await saveConvertedImage(root, message.name, message.mediaType, message.data, message.size)
          .then(path => { (center.imageToolPaths ??= new Map()).set(message.id, path); return { path }; })
          .catch(error => ({ error: error instanceof Error ? error.message : String(error) }));
        if (!center.closed) await center.panel.webview.postMessage({ type: "image.tool.saved", id: message.id, ...reply });
      })().catch(error => this.notice(center, error));
      else if (message.type === "image.tool.reveal" && view === "home") {
        const path = center.imageToolPaths?.get(message.id);
        if (path) void Promise.resolve(vscode.commands.executeCommand("revealInExplorer", vscode.Uri.file(path))).catch(error => this.notice(center, error));
      }
      else if (message.type === "developer.apply" && view === "home") void this.developerApply(root, center).catch(error => this.notice(center, error));
      else if (message.type === "developer.reload" && view === "home") void (async () => {
        if (await isDeveloperWorkspace(root)) await vscode.commands.executeCommand("workbench.action.reloadWindow");
      })().catch(error => this.notice(center, error));
      else if (message.type === "tools.request") void (async () => {
        const reply = await Promise.resolve().then(async () => {
          if (!this.team?.toolCatalog) throw new Error(localize("tools.unavailable"));
          return { tools: await this.team.toolCatalog(root) };
        }).catch(error => ({ error: error instanceof Error ? error.message : String(error) }));
        if (!center.closed) await center.panel.webview.postMessage({ type: "tools.catalog", requestId: message.requestId, ...reply });
      })().catch(error => this.notice(center, error));
      else if (message.type === "docs.open") void (async () => {
        if (!this.documents) throw new Error("Document viewer unavailable");
        const audit = message.source === "project" && message.path.startsWith("@docs-audit/") ? await this.auditRecord(root, message.path) : undefined;
        const path = audit ? audit.runId ? await this.team?.runDocument(root, audit.agentId, audit.runId, "result") : undefined
          : await this.documents.library.resolve(root, message.source, message.path);
        if (!path) throw new Error(localize("docs.audit.noResult"));
        await this.documents.open(path);
        log.info("document.opened", { source: message.source, path });
      })().catch(error => { log.warn("document.open.failed", { source: message.source, path: message.path, error: describeError(error) }); return this.notice(center, error); });
      else if (message.type === "control.logs.open") { const { type: _type, ...selection } = message; void this.showLogs(root, selection); }
      else if (message.type === "team.history.request") void this.teamHistory(root, center, message.agentId, message.requestId);
      else if (message.type === "worker.chat.open") void Promise.resolve(this.workers?.openChat?.(root, message.agentId, message.runId)).catch(error => this.notice(center, error));
      else if (message.type === "team.run.result") void this.runResult(root, center, message.agentId, message.runId);
      else if (message.type === "team.room.request") void this.teamRoom(root, center, message.room);
      else if (message.type === "team.run.open") void this.openTeamRun(root, message.agentId, message.runId, message.document, message.raw).catch(error => this.notice(center, error));
      else if (message.type === "project.task.open") void this.openTask(root, message).catch(error => this.notice(center, error));
      else if (message.type === "worker.command" || message.type === "worker.stop" || message.type === "worker.handoff") void this.workerAction(root, center, message);
      else if (message.type === "supervision.request") void this.supervise(root, center);
      else if (message.type === "handoff.models.request") void this.handoffModels(root, center);
      else if (message.type === "worker.visibility") void this.saveWorkerVisibility(root, center, message.agentId, message.hidden);
      else if (message.type === "worker.order") void this.saveDisplayOrder(root, center, message.order, "worker");
      else if (message.type === "control.tabs.order") void this.saveDisplayOrder(root, center, message.order, "tab");
      else if (message.type === "control.flow.sessionLimit" && view === "flow") void this.saveSessionLimit(root, message.count).catch(error => this.notice(center, error));
      else if (message.type === "control.flow.collapsed" && view === "flow") void this.saveFlowCollapsed(root, message.ids).catch(error => this.notice(center, error));
      else if (message.type === "docs.tree.state" && view === "docs") void this.saveDocumentTree(root, message).catch(error => this.notice(center, error));
      else if (message.type === "conductor.resync") void this.conductorSync(root, center);
      else if (message.type === "conductor.control") {
        const { type: _type, chatId, ...control } = message;
        if (chatId && this.conductor) void this.conductor.control(root, chatId, control).catch(error => this.notice(center, error));
      }
    }));
    try {
      panel.webview.html = await this.templates.render(panel.webview, "control-center.html", { controlView: view });
      if (center.closed) return;
      await this.closeRestoredDuplicates(root, view);
      // The launcher, performer list and conductor topology follow their project records.
      this.updateObservation(center);
      if (!center.closed && view === "docs") await this.watchDocuments(root, center);
    } catch (error) {
      panel.dispose();
      throw error;
    }
  }

  /** Snapshot first, then live rows after its cursor; a disabled queue hides the section. */
  private async rolePoolControl(root: string, center: Center, message: RolePoolMessage): Promise<void> {
    if (!this.conductor?.enabled()) { await this.notice(center, new Error("Role pools are unavailable in this runtime")); return; }
    if (message.action === "open-chat") {
      // Navigation only: nothing is ingested, approved or sent to the chat.
      const opened = await this.conductor.openChat?.(root, message.chatId).catch(() => false);
      await center.panel.webview.postMessage({ type: "role.pool.result", commandId: message.commandId, ...(opened ? { opened: true } : { error: localize("performers.chatClosed") }) });
      return;
    }
    const key = root + ":role-pool";
    if (this.workerActions.has(key)) return;
    this.workerActions.add(key);
    try {
      let settings: Record<string, unknown> | undefined;
      if (message.action === "hire-role" || message.action === "configure-resolver") {
        const profile = message.action === "configure-resolver" ? "resolver" : message.profile!;
        const defaults = readAgentDefaults(this.orderStore).project;
        // The Resolver has no fallback: an unset row is reported as a required selection, never substituted.
        // An explicit Resolver row wins; otherwise the provider default (codex gpt-6-astra, claude claude-fable-5-1).
        const selected = profile === "resolver" ? effectiveResolver(defaults).setting : defaults[profile] ?? (profile === "workLight" ? defaults.work : undefined);
        if (!selected?.model) throw new Error(profile === "resolver" ? "Select the Resolver model in the agent settings first" : "Configure this role model in the existing agent settings first");
        const detected = (await modelSelectionCatalog()).candidates.find(candidate => candidate.id === selected.model);
        // Never substitute another model: an unavailable selection is reported with its exact ID.
        if (!detected) throw new Error(`The selected ${profile === "resolver" ? "Resolver" : "role"} model ${selected.model} is unavailable in the detected catalog`);
        const board = await this.conductor.board(root);
        const pools = board.rolePools as { chats?: { id: string; policy: { sandbox?: string; approvalPolicy?: string } }[] } | undefined;
        const chat = pools?.chats?.find(entry => entry.id === message.chatId);
        if (!chat) throw new Error("Select an existing request policy before hiring");
        settings = { ...selected, provider: detected.provider, sandbox: chat.policy.sandbox, approvalPolicy: chat.policy.approvalPolicy };
      }
      const commandId = message.commandId ?? randomUUID();
      await this.conductor.control(root, message.chatId, { commandId, action: message.action, areaId: message.areaId, area: message.area, profile: message.profile, route: message.route, text: message.text,
        domainId: message.domainId, delegationId: message.delegationId, expectedVersion: message.expectedVersion, reason: message.reason, ...(settings ? { settings } : {}) });
      await center.panel.webview.postMessage({ type: "role.pool.result", accepted: true, commandId });
      await this.conductorSync(root, center);
    } catch (error) {
      await center.panel.webview.postMessage({ type: "role.pool.result", error: error instanceof Error ? error.message : String(error), ...(message.commandId ? { commandId: message.commandId } : {}) });
    } finally { this.workerActions.delete(key); }
  }

  private async conductorSync(root: string, center: Center): Promise<void> {
    if (!this.conductor || center.closed) return;
    if (!this.conductor.enabled()) {
      center.conductorReady = false;
      await Promise.resolve(center.panel.webview.postMessage({ type: "conductor.state", enabled: false })).catch(() => false);
      return;
    }
    try {
      const snapshot = await this.conductor.board(root);
      center.conductorReady = true;
      await Promise.resolve(center.panel.webview.postMessage({ type: "conductor.state", enabled: true, role: this.conductor.role(root) })).catch(() => false);
      await Promise.resolve(center.panel.webview.postMessage({ type: "conductor.snapshot", snapshot })).catch(() => false);
    } catch (error) {
      await Promise.resolve(center.panel.webview.postMessage({ type: "conductor.state", enabled: true, role: "disconnected",
        error: error instanceof Error ? error.message : String(error) })).catch(() => false);
    }
  }

  private forwardConductor(root: string, line: ConductorQueueClientTypes.ConductorQueueLine): void {
    for (const view of ["flow"] as const) {
      const center = this.centers.get(centerKey(root, view));
      if (!center || center.closed || !center.conductorReady) continue;
      if (line.type === "feed") {
        // Every chat's state rows; chat transcript rows stay in their chats.
        const entries = line.entries.filter(entry => entry.kind === "state");
        if (entries.length) void Promise.resolve(center.panel.webview.postMessage({ type: "conductor.feed", cursor: line.cursor, entries, emittedAt: line.emittedAt })).catch(() => false);
      } else if (line.type === "role") {
        void Promise.resolve(center.panel.webview.postMessage({ type: "conductor.state", enabled: true, role: line.role, ...(line.diagnostic ? { error: line.diagnostic } : {}) })).catch(() => false);
      }
    }
  }

  private async workerAction(root: string, center: Center, action: WorkerAction): Promise<void> {
    const key = root + "\0" + action.agentId;
    const reply = (fields: Record<string, unknown>) => center.closed ? undefined
      : Promise.resolve(center.panel.webview.postMessage({ type: "worker.result", action: action.type, agentId: action.agentId,
        ...(action.type === "worker.command" ? { commandId: action.commandId } : {}), ...fields })).catch(() => false);
    if (this.workerActions.has(key)) { await reply({ error: localize("maestro.workerBusy"), code: "worker_action_pending" }); return; }
    this.workerActions.add(key);
    try {
      if (!this.workers) throw Object.assign(new Error("Worker control is unavailable in this runtime"), { code: "worker_control_unavailable" });
      // Stopping and handing off change real records, so the Human confirms the exact worker and task first.
      if (action.type !== "worker.command") {
        const prompt = action.type === "worker.stop" ? localize("maestro.confirmStop", action.agentId, action.taskId)
          : localize("maestro.confirmHandoff", action.agentId, action.loopId, action.toModel);
        const accept = localize(action.type === "worker.stop" ? "maestro.forceStop" : "maestro.providerSwitch");
        if (await vscode.window.showWarningMessage(prompt, { modal: true }, accept) !== accept) { await reply({ cancelled: true }); return; }
      }
      let result: unknown;
      if (action.type === "worker.command") result = await this.workers.command(root, action);
      else if (action.type === "worker.stop") result = await this.workers.stop(root, action);
      else {
        if (!this.workers.handoff) throw Object.assign(new Error("Provider handoff is unavailable in this runtime"), { code: "worker_control_unavailable" });
        // The Human's click in this tab is the authorization; the reference names the exact screen action.
        result = await this.workers.handoff(root, action, `control-center:${action.agentId}:${action.loopId}:handoff:${Date.now()}`);
      }
      await reply({ result });
    } catch (error) {
      const code = error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string" ? (error as { code: string }).code : "";
      await reply({ error: error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string" ? (error as { message: string }).message : String(error), code });
    } finally {
      this.workerActions.delete(key);
      const same = this.centers.get(centerKey(root, "performers"));
      if (same && !same.closed) await this.refresh(root, same, true);
    }
  }

  /** Supervision is read on request only; a failure returns to the tab as a display error. */
  private async supervise(root: string, center: Center): Promise<void> {
    let message: Record<string, unknown>;
    try {
      if (!this.workers?.supervise) throw new Error("Supervision is unavailable in this runtime");
      message = { type: "supervision.report", report: await this.workers.supervise(root) };
    } catch (error) {
      message = { type: "supervision.report", error: error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string" ? (error as { message: string }).message : String(error) };
    }
    if (!center.closed) await Promise.resolve(center.panel.webview.postMessage(message)).catch(() => false);
  }

  private async handoffModels(root: string, center: Center): Promise<void> {
    let message: Record<string, unknown>;
    try {
      message = { type: "handoff.models", models: this.workers?.models ? await this.workers.models(root) : [] };
    } catch (error) { message = { type: "handoff.models", models: [], error: String(error) }; }
    if (!center.closed) await Promise.resolve(center.panel.webview.postMessage(message)).catch(() => false);
  }

  /** Saved display order of one project's workers; anything malformed reads as no saved order. */
  private workerOrder(root: string): string[] { return this.displayOrder(root, WORKER_ORDER_KEY); }
  private editorPosition(root: string, view: ControlCenterView): vscode.ViewColumn | undefined {
    const key = centerKey(root, view);
    const saved = this.editorPositions.get(key) ?? this.orderStore?.get<Record<string, unknown>>(EDITOR_POSITIONS_KEY)?.[key];
    return typeof saved === "number" && Number.isInteger(saved) && saved > 0 ? saved : undefined;
  }

  /** Save before disposal, when panel properties are still readable, including moves between editor groups. */
  private rememberEditorPosition(root: string, view: ControlCenterView, column: vscode.ViewColumn | undefined): void {
    if (column === undefined || !Number.isInteger(column) || column <= 0 || this.editorPosition(root, view) === column) return;
    const key = centerKey(root, view);
    this.editorPositions.set(key, column);
    if (!this.orderStore) return;
    const write = this.orderWrite.then(async () => {
      const all = this.orderStore!.get<Record<string, unknown>>(EDITOR_POSITIONS_KEY);
      await this.orderStore!.update(EDITOR_POSITIONS_KEY, { ...(all && typeof all === "object" && !Array.isArray(all) ? all : {}), [key]: column });
    });
    this.orderWrite = write.catch(error => log.warn("tabs.position.save.failed", { root, view, error }));
  }

  private displayOrder(root: string, key: string): string[] {
    const saved = this.orderStore?.get<Record<string, unknown>>(key)?.[root];
    return Array.isArray(saved) ? saved.filter((id, index): id is string => typeof id === "string" && saved.indexOf(id) === index) : [];
  }

  /** Keep folding after closing the tab; serialize saves with the other project display preferences. */
  private saveFlowCollapsed(root: string, ids: readonly string[]): Promise<void> {
    const write = this.orderWrite.then(async () => {
      if (!this.orderStore) throw new Error("Conductor folding storage is unavailable in this runtime");
      const all = this.orderStore.get<Record<string, unknown>>(FLOW_COLLAPSED_KEY);
      await this.orderStore.update(FLOW_COLLAPSED_KEY, { ...(all && typeof all === "object" && !Array.isArray(all) ? all : {}), [root]: [...ids] });
    });
    this.orderWrite = write.catch(() => undefined);
    return write;
  }

  /** Persist explorer preferences across tab closure and host restart, separately for each project. */
  private saveDocumentTree(root: string, tree: Extract<ClientMessage, { type: "docs.tree.state" }>): Promise<void> {
    const write = this.orderWrite.then(async () => {
      if (!this.orderStore) throw new Error("Document folding storage is unavailable in this runtime");
      const all = this.orderStore.get<Record<string, unknown>>(DOCS_TREE_KEY);
      await this.orderStore.update(DOCS_TREE_KEY, { ...(all && typeof all === "object" && !Array.isArray(all) ? all : {}),
        [root]: { expanded: [...tree.expanded], collapsed: [...tree.collapsed], scope: tree.scope } });
    });
    this.orderWrite = write.catch(() => undefined);
    return write;
  }

  private hiddenWorkers(root: string): string[] {
    const saved = this.orderStore?.get<Record<string, unknown>>(HIDDEN_WORKERS_KEY)?.[root];
    return Array.isArray(saved) ? saved.filter((id, index): id is string => typeof id === "string" && saved.indexOf(id) === index) : [];
  }

  /** Serialized with display-order writes; each operation changes only one worker in the bound project. */
  private saveWorkerVisibility(root: string, center: Center, agentId: string, hidden: boolean): Promise<void> {
    const write = this.orderWrite.then(async () => {
      let error: string | undefined;
      try {
        if (!this.orderStore) throw new Error("Worker visibility storage is unavailable in this runtime");
        const all = this.orderStore.get<Record<string, unknown>>(HIDDEN_WORKERS_KEY);
        const ids = this.hiddenWorkers(root).filter(id => id !== agentId);
        if (hidden) ids.push(agentId);
        await this.orderStore.update(HIDDEN_WORKERS_KEY, { ...(all && typeof all === "object" && !Array.isArray(all) ? all : {}), [root]: ids });
      } catch (cause) { error = cause && typeof cause === "object" && typeof (cause as { message?: unknown }).message === "string" ? (cause as { message: string }).message : String(cause); }
      if (!center.closed) await Promise.resolve(center.panel.webview.postMessage({ type: "worker.visibility.result", hiddenWorkers: this.hiddenWorkers(root), ...(error ? { error } : {}) })).catch(() => false);
    });
    this.orderWrite = write.catch(() => undefined);
    return write;
  }

  /** Stores the order the tab sent (already validated) and returns what is now saved, or the kept order with the error. */
  private saveDisplayOrder(root: string, center: Center, order: readonly string[], kind: "worker" | "tab"): Promise<void> {
    const key = kind === "tab" ? TAB_ORDER_KEY : WORKER_ORDER_KEY;
    const type = kind === "tab" ? "control.tabs.order.result" : "worker.order.result";
    const write = this.orderWrite.then(async () => {
      let reply: Record<string, unknown>;
      try {
        if (!this.orderStore) throw new Error(`${kind === "tab" ? "Tab" : "Worker"} order storage is unavailable in this runtime`);
        const all = this.orderStore.get<Record<string, unknown>>(key);
        await this.orderStore.update(key, { ...(all && typeof all === "object" && !Array.isArray(all) ? all : {}), [root]: [...order] });
        reply = { type, order: this.displayOrder(root, key) };
      } catch (error) {
        reply = { type, order: this.displayOrder(root, key),
          error: error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string" ? (error as { message: string }).message : String(error) };
      }
      const targets = kind === "tab" ? [...this.centers.values()].filter(target => target.root === root && target.ready && !target.closed) : center.closed ? [] : [center];
      await Promise.all(targets.map(target => Promise.resolve(target.panel.webview.postMessage(reply)).catch(() => false)));
    });
    this.orderWrite = write.catch(() => undefined);
    return write;
  }

  private updateObservation(center: Center): void {
    if (center.closed || center.panel.visible === false) {
      if (center.timer) clearInterval(center.timer);
      center.timer = undefined;
      return;
    }
    if (center.timer || !["performers", "flow", "home"].includes(center.view)) return;
    center.timer = setInterval(() => {
      if (center.closed || center.panel.visible === false) { this.updateObservation(center); return; }
      void this.refresh(center.root, center);
      if (center.view === "flow") void this.settleFlows(center.root, center);
    }, 5_000);
    center.timer.unref?.();
  }

  private async refresh(root: string, center: Center, changed = false): Promise<void> {
    // Home and Notes have no polled project records.
    if (center.view === "notes" || center.view === "home") return;
    if (center.refreshing && changed) center.refreshQueued = true;
    if (center.closed || !center.ready || center.refreshing) return;
    center.refreshing = true;
    try {
      // Independent reads run together; each still fails or succeeds on its own.
      const tasksRead = this.readTasks(root);
      const aliasesRead = this.readModelAliases?.().catch(() => undefined);
      // Without a reusable roster (first read or a manual refresh) the roster is read alongside the tasks.
      const rosterRead = this.team && (!center.team || center.forcePost)
        ? this.team.roster(root).catch((error: unknown): TeamRoster => ({ status: "error", error: String(error) }))
        : undefined;
      const [entries, modelAliases] = await Promise.all([tasksRead, aliasesRead]);
      void this.publishRooms(root, center);
      // Request tracking reads the same task records; it publishes only when a tracked state changed.
      this.requestEntries.set(root, { entries, readAt: Date.now() }); this.scheduleRequests(root);
      const basis = JSON.stringify([entries]);
      const team = rosterRead
        ? await rosterRead.then(roster => { center.team = { roster, readAt: Date.now(), basis }; return roster; })
        : await this.readTeam(root, center, basis);
      const ownerContext = await this.ownerContext(root, center);
      const payload = { type: "project.tasks", entries, helperNumbers: helperNumbers(taskEntryHelperCalls(entries)), ...(ownerContext ? { ownerContext } : {}), ...(team ? { team } : {}), ...(modelAliases ? { modelAliases } : {}), ...(this.orderStore ? { workerOrder: this.workerOrder(root), hiddenWorkers: this.hiddenWorkers(root) } : {}) };
      const serialized = JSON.stringify(payload);
      const force = center.forcePost; center.forcePost = false;
      if (center.closed) return;
      // An unchanged read only refreshes the observation time; the view keeps its rows, scroll, selection and focus.
      if (!force && serialized === center.lastPosted) { await center.panel.webview.postMessage({ type: "project.tasks.unchanged" }); return; }
      if (await center.panel.webview.postMessage(payload)) center.lastPosted = serialized;
    } catch (error) {
      if (!center.closed) await Promise.resolve(center.panel.webview.postMessage({ type: "project.tasks", entries: [], error: String(error) })).catch(() => false);
    } finally {
      center.refreshing = false;
      if (center.refreshQueued && !center.closed) { center.refreshQueued = false; await this.refresh(root, center); }
    }
  }

  /**
   * Each owner session's context usage from its latest run's record, so the work tab shows how full every owner is
   * (Human 2026-11-11, message 17cd5370: proposal "담당자 컨텍스트·보조자 표시 통일"). Only the work tab asks.
   */
  private async ownerContext(root: string, center: Center): Promise<Record<string, { readonly usedTokens: number; readonly contextWindowTokens: number }> | undefined> {
    const read = this.team?.runContext;
    if (!read || center.view !== "flow") return undefined;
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
      const compacted = await this.team?.compactedContext?.(root, agentId).catch(() => undefined);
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

  /**
   * The roster is read with the task records it explains; between record changes it is re-read at most every 30 seconds.
   * What its running runs are doing now is read again on every refresh, so a row follows its worker's latest activity.
   */
  private async readTeam(root: string, center: Center, basis: string): Promise<TeamRoster | undefined> {
    if (!this.team) return undefined;
    const known = center.team;
    if (known && !center.forcePost && known.basis === basis && Date.now() - known.readAt < TEAM_ROSTER_MAX_AGE_MS) {
      if (!this.team.live) return known.roster;
      const roster = await this.team.live(root, known.roster).catch((error: unknown): TeamRoster => center.view === "flow" ? { status: "error", error: String(error) } : known.roster);
      center.team = { ...known, roster };
      return roster;
    }
    // An unsupported runtime stays unsupported until a manual refresh or a record change asks again.
    const roster = await this.team.roster(root).catch((error: unknown): TeamRoster => ({ status: "error", error: String(error) }));
    center.team = { roster, readAt: Date.now(), basis };
    return roster;
  }

  /** One worker's history; the request ID returns with it so the view can drop a reply that a newer request superseded. */
  private async teamHistory(root: string, center: Center, agentId: string, requestId: number): Promise<void> {
    const history: TeamHistory = this.team ? await this.team.history(root, agentId).catch((error: unknown): TeamHistory => ({ status: "error", agentId, error: String(error) }))
      : { status: "unsupported", agentId };
    if (!center.closed) await Promise.resolve(center.panel.webview.postMessage({ type: "team.history", requestId, history })).catch(() => false);
  }

  private async teamRoom(root: string, center: Center, room: string): Promise<void> {
    const reply = this.team?.room ? await this.team.room(root, room).then(value => ({ ...value }), (error: unknown) => ({ error: String(error) }))
      : { error: "Team room reader unavailable" };
    if (!center.closed) await Promise.resolve(center.panel.webview.postMessage({ type: "team.room.result", room, ...reply })).catch(() => false);
  }

  /** Room counts ride with each work-list refresh; an unchanged list is not posted again. */
  private async publishRooms(root: string, center: Center): Promise<void> {
    if (!this.team?.rooms || center.view !== "flow" || center.closed) return;
    const reply = await this.team.rooms(root).then(rooms => ({ rooms: this.labelRooms(root, rooms) }), (error: unknown) => ({ rooms: [], error: String(error) }));
    const serialized = JSON.stringify(reply);
    if (center.closed || (serialized === center.roomsPosted && !center.forcePost)) return;
    if (await Promise.resolve(center.panel.webview.postMessage({ type: "team.rooms", ...reply })).catch(() => false)) center.roomsPosted = serialized;
  }

  /** A session room is named after its lead's chat: the label the user gave that session, else the chat's title.
   * The project room keeps its own name. */
  private labelRooms(root: string, rooms: readonly TeamRoomSummary[]): readonly TeamRoomSummary[] {
    const chats = this.flowStore(root).snapshot();
    return rooms.map(room => {
      if (room.kind === "project") return room;
      const chat = chats.find(item => item.routes.some(route => route.agentId === room.room)
        || item.outputs.some(output => output.runs.some(run => run.agentId === room.room)));
      const label = chat ? chat.sessionLabels?.[room.room] ?? chat.title : undefined;
      return label ? { ...room, label } : room;
    });
  }

  private async runResult(root: string, center: Center, agentId: string, runId: string): Promise<void> {
    const reply = this.team?.runResult ? await this.team.runResult(root, agentId, runId).then(text => ({ text }), (error: unknown) => ({ error: String(error), errorCode: error && typeof error === "object" && "code" in error ? String(error.code) : undefined }))
      : { error: "Result reader unavailable" };
    if (!center.closed) await Promise.resolve(center.panel.webview.postMessage({ type: "team.run.result", agentId, runId, ...reply })).catch(() => false);
  }

  private async openTeamRun(root: string, agentId: string, runId: string, document: "request" | "result" | "receipt", raw = false): Promise<void> {
    const path = this.team ? await this.team.runDocument(root, agentId, runId, document) : undefined;
    // Each open is logged with what it showed, so an agent can confirm the action from the diagnostics file.
    if (!path) { log.warn("run.document.missing", { agentId, runId, document }); throw new Error(localize("maestro.teamDocumentMissing", document, runId)); }
    if (document === "request" && !raw && this.team?.requestView) {
      await this.showRequest(root, await this.team.requestView(root, agentId, runId));
      log.info("run.document.opened", { agentId, runId, document, as: "request-view" });
      return;
    }
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(path)), { preview: true });
    log.info("run.document.opened", { agentId, runId, document, as: "editor", path });
  }

  /**
   * A helper's own run file in the runtime store (Human 2026-11-16, message 83787851): the webview sends only the helper and
   * run IDs, and only that run's `request.md` (the brief the helper received) or `result.md` (its report) is read. A path
   * the store resolves anywhere else is refused. Undefined when the run has no such file.
   */
  private async helperDocumentPath(root: string, agentId: string, runId: string, document: "request" | "result"): Promise<string | undefined> {
    const file = document + ".md", expected = [sep, agentId, sep, "runs", sep, runId, sep, file].join("");
    const path = this.team ? await this.team.runDocument(root, agentId, runId, document) : undefined;
    if (path === undefined) return undefined;
    if (!isAbsolute(path) || normalize(path) !== path || !path.endsWith(expected)) {
      log.warn("helper.document.refused", { agentId, runId, document, path });
      throw new Error(localize("work.helperDocument.missing", agentId, file, runId));
    }
    return path;
  }

  /**
   * A helper's request and report for the owner window's modal (Human 2026-11-18, message 993f673e), read whole as recorded.
   * The report is absent while the helper still works; a run without its request, or a file outside the run, answers an error.
   */
  private async helperReport(root: string, center: Center, agentId: string, runId: string): Promise<void> {
    const answer = (fields: { readonly request?: string; readonly result?: string; readonly error?: string }) => center.closed ? Promise.resolve(false)
      : Promise.resolve(center.panel.webview.postMessage({ type: "work.helper.report.result", agentId, runId, ...fields })).catch(() => false);
    try {
      const requestPath = await this.helperDocumentPath(root, agentId, runId, "request");
      if (!requestPath) {
        log.warn("helper.report.missing", { agentId, runId });
        await answer({ error: localize("work.helperDocument.missing", agentId, "request.md", runId) }); return;
      }
      const resultPath = await this.helperDocumentPath(root, agentId, runId, "result");
      const [request, result] = await Promise.all([readFile(requestPath, "utf8"), resultPath ? readFile(resultPath, "utf8") : undefined]);
      log.info("helper.report.read", { agentId, runId, requestBytes: Buffer.byteLength(request), ...(result === undefined ? { result: "absent" } : { resultBytes: Buffer.byteLength(result) }) });
      await answer({ request, ...(result === undefined ? {} : { result }) });
    } catch (error) {
      log.warn("helper.report.failed", { agentId, runId, error: describeError(error) });
      await answer({ error: error instanceof Error ? error.message : String(error) });
    }
  }

  private async notice(center: Center, error: unknown): Promise<void> {
    if (!center.closed) await Promise.resolve(center.panel.webview.postMessage({ type: "host.notice", level: "error", text: String(error) })).catch(() => false);
  }

  /** The conductor queue setting changed: every open tab shows or hides its section accordingly. */
  public conductorChanged(): void {
    for (const center of this.centers.values()) if (center.view === "performers" || center.view === "flow") void this.conductorSync(center.root, center);
  }

  /**
   * The chat test bridge's capture target for one screen of a project. A screen that is not open opens without taking
   * focus and is closed by `close` afterwards, so the Human's layout stays as it was. Resolves once the screen is ready
   * and, for the performers and conductor screens, has shown its records.
   */
  public async debugTarget(root: string, view: string, interactive = false): Promise<{ readonly id: string; readonly opened: boolean; close(): void } | undefined> {
    if (!(CONTROL_CENTER_VIEWS as readonly string[]).includes(view)) return undefined;
    // "performers" opens the work screen; the target must carry the screen that answers.
    const screen = workView(view as ControlCenterView), key = centerKey(root, screen);
    const before = this.centers.get(key);
    const opened = (!before || before.closed) && this.restoredTabs(root, screen).length === 0;
    if (!before || before.closed) await this.open(root, undefined, screen, !interactive);
    else if (interactive && !before.panel.visible) before.panel.reveal(undefined, false);
    const center = this.centers.get(key);
    if (!center || center.closed) return undefined;
    for (let waited = 0; waited < 20_000 && !(center.ready && (!["flow", "home"].includes(screen) || center.lastPosted !== undefined)); waited += 200) {
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    // A capture sent to a screen that never loaded is never answered; report it instead of waiting forever.
    if (!center.ready) {
      if (opened && !center.closed) center.panel.dispose();
      throw new Error(`The control center screen "${view}" did not finish loading; show its tab once in the development window and capture again`);
    }
    return { id: debugTargetId(root, center.view), opened, close: () => { if (opened && !center.closed) center.panel.dispose(); } };
  }

  public async debugPost(id: string, message: unknown): Promise<boolean> {
    const center = [...this.centers.values()].find(candidate => !candidate.closed && debugTargetId(candidate.root, candidate.view) === id);
    return center ? Promise.resolve(center.panel.webview.postMessage(message)).catch(() => false) : false;
  }

  public dispose(): void {
    this.disposed = true;
    if (this.flowSave) { clearTimeout(this.flowSave); this.flowSave = undefined; this.saveFlows(); }
    for (const timer of this.requestTimers.values()) clearTimeout(timer);
    this.requestTimers.clear();
    for (const timer of this.flowDeliveries.values()) clearTimeout(timer);
    this.flowDeliveries.clear();
    this.conductorSubscription?.();
    for (const center of [...this.centers.values()]) center.panel.dispose();
  }
}
