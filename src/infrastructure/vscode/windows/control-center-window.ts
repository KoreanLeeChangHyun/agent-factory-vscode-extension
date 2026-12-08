import type * as WorkChatTypes from "../../../protocol/features/work-chat";
import * as vscode from "vscode";
import { hostDialogs } from "./host-dialog";
import { restoreEditorTab } from "./restored-editor-tab";
import type { ControlHomeMessage } from "../../../protocol/features/control-center";
import { basename } from "node:path";
import type { ChatTemplateRenderer } from "../chat/panels/chat-template-renderer";
import { readProviderAccountUsage } from "../../agent-factory/providers/accounts/account-usage";
import type { ModelAliases } from "../../agent-factory/providers/models/model-aliases";
import { parseClientMessage } from "../../../protocol/validator";
import type { ClientMessage, HostMessage, ProjectTaskEntry, RunLogQuery, TeamRoster } from "../../../protocol/messages";
import type { ConductorOwnerMarks, RequestView } from "../../../protocol/messages";
import { localize, localizeIn } from "../../../common/localization";
import { describeError, diagnostics } from "../../../common/diagnostics";

const log = diagnostics("host.control");
import type { NoteDraft, NoteStore } from "../settings/note-store";
import type { NoteAttachmentStore } from "../attachments/note-attachment-store";
import { DisplayPrefs, DocumentsHost, FlowRecordsHost, NotesHost, ProjectTaskTracker, TeamScreenHost, DOCS_TREE_KEY, FLOW_COLLAPSED_KEY, TAB_ORDER_KEY, CONTROL_CENTER_VIEW_TYPE, CONTROL_CENTER_VIEWS,
  VIEW_TITLES, centerKey, debugTargetId, normalizedRoot, workView, type ControlCenterView, type NotesSelection, type TeamRecords, type WorkerControl } from "../../../modules/control-center";
import type { ConversationFlow } from "../../../modules/chat";
import { taskEntryHelpers } from "../../../modules/helpers";
import { OLD_OWNER_COUNT_KEY } from "../../../modules/owners";
import { parseRequestTrackingMessage, type RequestTrackingMessage } from "../../../protocol/features/control-center";
import type { DocumentSource, DocumentLibrary } from "./document-library";
import type { DocumentContext, ExperienceAction, ExperienceInput } from "../../../common/types/document-context";
import { SECRET_MANAGER_COMMAND } from "./secret-manager";
import type { ArchifyPreview } from "../../agent-factory/projects/archify-client";
import { saveConvertedImage } from "../attachments/converted-image-store";
import { applyWorkingTrees, developerApplyRunning, isDeveloperWorkspace } from "./developer-apply";
import { createLoadingWebviewPanel } from "../webview-loading";

// Moved to modules/control-center (unit 30 lane 5); kept here for the window's importers.
export { DOCS_TREE_KEY, EDITOR_POSITIONS_KEY, FLOW_COLLAPSED_KEY, HIDDEN_WORKERS_KEY, TAB_ORDER_KEY, WORKER_ORDER_KEY } from "../../../modules/control-center";
export type { RequestBridge, TeamRecords, WorkerControl } from "../../../modules/control-center";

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
/** Read-only Documents and the shared Archify renderer for diagrams they link. */
export interface DocumentAccess {
  experience?(root: string, action: ExperienceAction, input: ExperienceInput): Promise<Record<string, unknown>>;
  sync?(root: string, planId: string, options?: { reconcile?: boolean }): Promise<Record<string, unknown>>;
  stageEvidence?(root: string, title: string, context: DocumentContext): Promise<boolean>;
  readonly library: DocumentLibrary;
  diagram(text: string): Promise<ArchifyPreview>;
  open(path: string): Promise<void>;
}

// The screens and restored tabs: modules/control-center views.ts (unit 30 lane 5), exported here for the window's importers.
export { CONTROL_CENTER_VIEW_TYPE, CONTROL_CENTER_VIEWS, restoredControlCenterRoot, restoredControlCenterView } from "../../../modules/control-center";
export type { ControlCenterView } from "../../../modules/control-center";
type Selection = { readonly workflowId: string; readonly taskId: string };
type TaskAction = Extract<ClientMessage, { type: "project.task.open" }>;
type OrderStore = Pick<vscode.Memento, "get" | "update">;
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
  /** The task list this screen holds; a refresh posts only the briefs that changed since (the view keeps its DOM, scroll and focus). */
  readonly tasks: ProjectTaskTracker;
  /** A manual or visibility refresh rereads the roster and always answers, even when nothing changed. */
  forcePost?: boolean;
  team?: { readonly roster: TeamRoster; readonly readAt: number; readonly basis: string };
  /** The team room list last posted to this screen. */
  roomsPosted?: string;
  /** A change arrived during a read; read once more so the tab never keeps the older snapshot. */
  refreshQueued?: boolean;
  selection?: Selection;
  requestView?: RequestView;
  logSelection?: RunLogQuery;
  notesSelection?: NotesSelection;
  notesSource?: string;
  resourceSelection?: { type: "control.docs.open"; source: DocumentSource; path: string } | { type: "control.notes.select"; scope: "workspace" | "global"; id: string };
  flowSelection?: { chatId: string; messageId?: string };
  settingsSection?: "general" | "providers";
  timer?: ReturnType<typeof setInterval>;
}

type Post = { readonly closed: boolean; readonly panel: { readonly webview: { postMessage(message: unknown): PromiseLike<boolean> } } };

/** A project work editor; embedded conversations forward to their existing session controllers. */
export class ControlCenterWindows implements vscode.Disposable {
  /** The documents tab: list, text, diagrams, sync and evidence (modules/control-center documents.ts). */
  private readonly documentRequests = new DocumentsHost({
    documents: () => this.documents,
    audits: () => this.team?.docsAudits ? root => this.team!.docsAudits!(root) : undefined,
    runResult: (root, agentId, runId) => this.team?.runResult?.(root, agentId, runId) ?? Promise.resolve("")
  });
  /** The work tab's flow records, owner set and tracked requests (modules/control-center flow-records.ts). */
  public readonly flowHost = new FlowRecordsHost({
    screen: root => this.centers.get(centerKey(root, "flow")),
    storage: () => this.orderStore,
    runs: () => this.team,
    readTasks: root => this.readTasks(root),
    ownerMarks: root => this.ownerMarks?.(root),
    sessionsChanged: (root, chatId) => this.sessionsChanged?.(root, chatId)
  });
  /** Team, log, tool and worker requests of the work and dashboard screens (modules/control-center team-screen.ts). */
  private readonly teamScreen = new TeamScreenHost({
    team: () => this.team,
    workers: () => this.workers,
    confirm: async (prompt, accept) => await vscode.window.showWarningMessage(prompt, { modal: true }, accept) === accept,
    workerDone: async root => {
      const same = this.centers.get(centerKey(root, "performers"));
      if (same && !same.closed) await this.refresh(root, same, true);
    },
    labelRooms: (root, rooms) => this.flowHost.labelRooms(root, rooms),
    notice: (center, error) => this.notice(center, error)
  });
  /** The notes screen (modules/control-center notes.ts); the file dialogs and the editor are VS Code's. */
  private readonly notesHost = new NotesHost({
    notes: () => this.notes,
    insert: (root, text, source, files) => this.notes!.insert(root, text, source, files.map(file => ({ uri: vscode.Uri.file(file.path), name: file.name }))),
    pickFiles: async title => (await vscode.window.showOpenDialog({ canSelectMany: true, canSelectFolders: false, canSelectFiles: true, title }))?.map(file => file.toString()),
    remote: () => Boolean(vscode.env.remoteName),
    uriPath: uri => vscode.Uri.parse(uri, true).fsPath,
    openFile: async path => { await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(path), { preview: true }); },
    saveAs: async path => (await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path) }))?.fsPath,
    notice: (center, error) => this.notice(center, error)
  });
  /** Worker and tab order, hidden workers, folding and editor columns (modules/control-center display-prefs.ts). */
  public readonly prefs = new DisplayPrefs({
    storage: () => this.orderStore,
    screens: root => [...this.centers.values()].filter(target => target.root === root && target.ready && !target.closed),
    warn: (event, fields) => log.warn(event, fields)
  });
  private workChat?: (root: string, panel: vscode.WebviewPanel, request: WorkChatTypes.WorkChatRequest) => Promise<void>;
  public setWorkChatBridge(bridge: NonNullable<ControlCenterWindows["workChat"]>): void { this.workChat = bridge; }
  /**
   * The owner window's add, close and room requests for a conductor chat (Human 2026-11-15: the chat's session tabs moved
   * to the owner window); the chats carry them out as their own requests.
   */
  private ownerSessions?: (root: string, request: Extract<ClientMessage, { type: "work.session.add" | "work.session.close" | "work.session.reset" | "work.session.compact" | "work.session.detach" | "work.session.stop" | "work.session.model" | "work.query.cancel" | "work.room.open" }>) => Promise<void>;
  public setOwnerSessionBridge(bridge: NonNullable<ControlCenterWindows["ownerSessions"]>): void { this.ownerSessions = bridge; }
  /** Each conductor chat's primary session, called owners and reservations, read from the chats. */
  public ownerMarks?: (root: string) => readonly ConductorOwnerMarks[];
  /** Posts the owner marks to the project's work tab when they changed (or always, when forced). */
  public ownersChanged(root: string, force = false): void { this.flowHost.ownersChanged(root, force); }
  /** Reads the owners' context again after one was compacted, so its header shows the new value at once. */
  public ownerContextChanged(root: string): void {
    const center = this.centers.get(centerKey(root, "flow"));
    if (!center?.ready || center.closed) return;
    center.forcePost = true;
    void this.refresh(root, center, true);
  }

  // Flow records, owners and tracked requests: modules/control-center flow-records.ts.
  public recordFlow(...args: Parameters<FlowRecordsHost["recordFlow"]>): void { this.flowHost.recordFlow(...args); }
  public pendingQuery(root: string, chatId: string, messageId: string): boolean { return this.flowHost.pendingQuery(root, chatId, messageId); }
  /** The recorded routing state of one message, kept across host restarts. */
  public recordedRoute(...args: Parameters<FlowRecordsHost["recordedRoute"]>): ReturnType<FlowRecordsHost["recordedRoute"]> { return this.flowHost.recordedRoute(...args); }

  /** A session's label: its number (the plugin's, for a conductor chat), then the name the Human gave it in this window. */
  public sessionLabel(root: string, chatId: string, agentId: string): string | undefined {
    const identity = this.sessionIdentity(root, chatId, agentId);
    return [identity?.number, identity?.role].filter(Boolean).join(" · ") || undefined;
  }
  public setOwnerSetPort(...args: Parameters<FlowRecordsHost["setOwnerSetPort"]>): void { this.flowHost.setOwnerSetPort(...args); }
  /** Reads the project's owner set again (after another window or an owner command changed it). */
  public refreshOwners(root: string): Promise<void> { return this.flowHost.owners.refresh(root); }
  /** Numbers one owner session of a conductor chat before its first message is delivered (the plugin's next number). */
  public numberOwner(root: string, chatId: string, agentId: string): Promise<string | undefined> { return this.flowHost.owners.numberOne(root, chatId, agentId); }
  /** A session's fixed number and the role the Human assigned to it, as the session itself is told. */
  public sessionIdentity(root: string, chatId: string, agentId: string): ReturnType<FlowRecordsHost["sessionIdentity"]> { return this.flowHost.sessionIdentity(root, chatId, agentId); }
  /** The model and reasoning effort this owner session last started a run with, the one its header shows. */
  public sessionModel(root: string, chatId: string, agentId: string): { readonly model?: string; readonly reasoningEffort?: string } | undefined {
    return this.flowHost.flowStore(root).sessionModel(chatId, agentId);
  }
  public sessionClosed(root: string, chatId: string, agentId: string): boolean { return this.flowHost.sessionClosed(root, chatId, agentId); }
  /** Closes or reopens an owner session through the plugin (Human 2026-11-10, message 79079e3b); false when it refuses. */
  public setSessionClosed(root: string, chatId: string, agentId: string, closed: boolean): Promise<boolean> { return this.flowHost.setSessionClosed(root, chatId, agentId, closed); }
  /** Numbers an owner the Human adds (Human 2026-11-13, b2566df0); the plugin refuses at the limit (`owner_limit_reached`). */
  public addSession(root: string, chatId: string, agentId: string): Promise<string | undefined> { return this.flowHost.owners.add(root, chatId, agentId); }
  /** Whether a message or run of this session was ever recorded; a session added with "+" has none until its first message. */
  public sessionStarted(root: string, chatId: string, agentId: string): boolean { return this.flowHost.flowStore(root).sessionStarted(chatId, agentId); }
  /** A conductor chat's numbered Main sessions with their roles, in number order, for that chat's session tabs. */
  public sessionIdentities(root: string, chatId: string): ReturnType<FlowRecordsHost["sessionIdentities"]> { return this.flowHost.sessionIdentities(root, chatId); }
  /** The owners the window shows (the plugin's `shown`, `hidden`, limit and "+" verdict). */
  public sessionDisplay(root: string): ReturnType<FlowRecordsHost["sessionDisplay"]> { return this.flowHost.sessionDisplay(root); }
  public sessionTarget(root: string, chatId: string): ReturnType<FlowRecordsHost["sessionTarget"]> { return this.flowHost.sessionTarget(root, chatId); }
  /** Whether this open owner session is past the project's owner count ("숨긴 담당자"): the plugin's `hidden`, as last read. */
  public sessionHidden(root: string, agentId: string): boolean { return this.flowHost.owners.hidden(root, agentId); }
  /** Whether the plugin refuses another owner now (`canAddOwner`, the project's owner limit). */
  public sessionsFull(root: string): boolean { return !this.flowHost.owners.display(root).canAdd; }
  /** Told after a session's role is saved, so that chat's session tabs show it. */
  public sessionsChanged?: (root: string, chatId: string) => void;
  public dismissPendingQuery(root: string, chatId: string, messageId: string): Promise<boolean> { return this.flowHost.dismissPendingQuery(root, chatId, messageId); }
  /** Keeps the flow screen's chat name in step with a renamed or fixed-name chat. */
  public renameFlowChat(...args: Parameters<FlowRecordsHost["renameFlowChat"]>): void { this.flowHost.renameFlowChat(...args); }
  /**
   * The project's saved flow records. They live in global state, so they outlast the workspace state that holds the
   * chat list and the conductor designation when VS Code opens the folder under a new workspace identity.
   */
  public flowRecords(root: string): readonly ConversationFlow[] { return this.flowHost.flowStore(root).snapshot(); }
  /** Shows the conductor chats the plugin demoted as soloist chats; returns the IDs whose flow record changed. */
  public showDemotedConductors(...args: Parameters<FlowRecordsHost["showDemotedConductors"]>): ReturnType<FlowRecordsHost["showDemotedConductors"]> { return this.flowHost.showDemotedConductors(...args); }

  /** Forget this project's UI history after its runtime conversations have been explicitly deleted. */
  public async resetObservations(root: string, reopenWork = false): Promise<number> {
    const count = await this.flowHost.forget(root);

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
      await this.flowHost.deliverFlows(root, center);
    }
    this.flowHost.publishRequests(root);
    return count;
  }

  /** The chats that show tracked requests: they receive every update and can ask to reveal a request. */
  public setRequestBridge(...args: Parameters<FlowRecordsHost["setRequestBridge"]>): void { this.flowHost.setRequestBridge(...args); }
  /** One computation for the conductor screen and the chats, so both show the same state for the same request. */
  public trackedRequests(root: string): ReturnType<FlowRecordsHost["trackedRequests"]> { return this.flowHost.trackedRequests(root); }
  /** A chat opened or asked again: settle cached runs and messages from the runtime records, then publish. */
  public refreshRequests(root: string, force = false): Promise<void> { return this.flowHost.refreshRequests(root, force); }
  /** The Human confirmed a delivered result. A UI record only: it never changes a run, a task or an approval. */
  public acknowledgeRequest(root: string, chatId: string, messageId: string): boolean { return this.flowHost.acknowledgeRequest(root, chatId, messageId); }

  private async requestTracking(root: string, _center: Center, message: RequestTrackingMessage): Promise<void> {
    if (message.type === "requests.request") { await this.refreshRequests(root, true); return; }
    if (message.type === "requests.acknowledge") { this.acknowledgeRequest(root, message.chatId, message.messageId); return; }
    if (message.type !== "requests.reveal") return;
    if (!await this.flowHost.reveal(root, message)) void vscode.window.showInformationMessage(localize("requests.chatClosed"));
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
    if (center.ready) await this.flowHost.deliverFlows(root, center);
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
    private readonly notes?: NotesAccess,
    private readonly readModelAliases?: () => Promise<ModelAliases>,
    private readonly documents?: DocumentAccess,
    private readonly readAccounts: typeof readProviderAccountUsage = readProviderAccountUsage,
    private readonly openSettings?: (root: string, section: "general" | "providers") => Promise<void>,
    private readonly settings?: ControlSettingsAccess
  ) {
    if (this.orderStore) this.readAccounts.setSnapshotStore?.(this.orderStore);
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

  public async showNotes(root: string, selection: NotesSelection): Promise<void> {
    await this.open(root, undefined, "notes");
    const center = this.centers.get(centerKey(root, "notes"));
    if (!center || center.closed) return;
    center.selection = undefined;
    center.logSelection = undefined;
    center.notesSource = selection.sourceChatId;
    center.notesSelection = selection;
    if (center.ready) await this.notesHost.deliverNotesSelection(center);
  }

  public async showRequest(root: string, view: RequestView): Promise<void> {
    await this.open(root, undefined, "performers");
    const center = this.centers.get(centerKey(root, "performers"));
    if (!center || center.closed) return;
    center.requestView = view;
    if (center.ready) await center.panel.webview.postMessage({ type: "request.view", view });
  }

  public async showLogs(root: string, selection: RunLogQuery): Promise<void> {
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

  /** A newly submitted or settled check invalidates the open project's document view. */
  public documentsChanged(root: string): void {
    const center = this.centers.get(centerKey(root, "docs"));
    if (center && !center.closed) void center.panel.webview.postMessage({ type: "docs.changed" });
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
    const viewColumn = this.prefs.editorPosition(centerKey(root, view)) ?? sibling ?? vscode.ViewColumn.Beside;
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
    const center: Center = { panel, view, root, subscriptions: [], closed: false, ready: false, refreshing: false, selection, tasks: new ProjectTaskTracker() };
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
        if (view === "flow") { void this.flowHost.settleFlows(root, center, true); void this.refreshOwners(root); }
      }
      if (!center.closed && panel.active) void this.closeRestoredDuplicates(root, view).catch(error => log.warn("tabs.duplicate.close.failed", { error }));
    }));
    center.subscriptions.push(panel.webview.onDidReceiveMessage(raw => {
      const tracking = parseRequestTrackingMessage(raw);
      if (tracking && !center.closed) { void this.requestTracking(root, center, tracking).catch(error => this.notice(center, error)); return; }
      const message = parseClientMessage(raw);
      if (!message || center.closed) return;
      if (message.type === "work.session.reopen" && view === "flow") {
        void this.setSessionClosed(root, message.chatId, message.agentId, false).catch(error => this.notice(center, error));
        return;
      }
      if ((message.type === "work.session.add" || message.type === "work.session.close" || message.type === "work.session.reset" || message.type === "work.session.compact"
        || message.type === "work.session.detach" || message.type === "work.session.stop" || message.type === "work.session.model" || message.type === "work.query.cancel" || message.type === "work.room.open") && view === "flow") {
        void (this.ownerSessions?.(root, message) ?? Promise.reject(new Error(localize("requests.chatClosed")))).catch(error => this.notice(center, error));
        return;
      }
      if (message.type === "work.helper.report" && view === "flow") {
        void this.teamScreen.helperReport(root, center, message.agentId, message.runId).catch(error => this.notice(center, error));
        return;
      }
      if (message.type === "work.session.label" && view === "flow") {
        this.flowHost.editLabel(root, center, message, error => this.notice(center, error));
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
        center.tasks.reset();
        center.roomsPosted = undefined;
        center.forcePost = true;
        center.ready = true;
        hostDialogs.register(panel);
        void (async () => {
          // The tab keeps its project in webview state so a restored tab reopens the same project.
          await this.prefs.orderWrite;
          // The owner count is the project's one value the plugin records (unit E9); the window shows it.
          const ownerCount = this.flowHost.owners.set(root)?.current()?.limit.count ?? undefined;
          await panel.webview.postMessage({ type: "control.center.project", projectRoot: root, view, tabOrder: this.prefs.displayOrder(root, TAB_ORDER_KEY),
            ...(this.orderStore ? { flowSessionCount: ownerCount ?? this.orderStore.get<Record<string, number>>(OLD_OWNER_COUNT_KEY)?.[root], flowCollapsed: this.prefs.displayOrder(root, FLOW_COLLAPSED_KEY) } : {}) });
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
          if (view === "flow") { await this.refreshOwners(root); await this.flowHost.deliverFlows(root, center, true); void this.flowHost.settleFlows(root, center, true); }
          if (center.selection) await panel.webview.postMessage({ type: "control.center.selection", ...center.selection });
          await this.deliverLogSelection(center);
          await this.notesHost.deliverNotesSelection(center);
          await this.deliverResourceSelection(center);
          if (center.requestView) await panel.webview.postMessage({ type: "request.view", view: center.requestView });
          await this.refresh(root, center);
        })().catch(error => this.notice(center, error));
      } else if (this.notesHost.handles(message)) void this.notesHost.handle(root, center, message);
      else if (message.type === "host.dialog.result") hostDialogs.respond(message.id, message.confirmed);
      else if (message.type === "message.copy") void Promise.resolve(vscode.env.clipboard.writeText(message.text)).catch(error => this.notice(center, error));
      else if (message.type === "project.tasks.request") {
        // A manual refresh, or a screen that could not apply a delta: the whole list again.
        center.tasks.reset();
        center.forcePost = true; void this.refresh(root, center, true);
        if (view === "flow") { void this.refreshOwners(root).then(() => this.flowHost.deliverFlows(root, center, true)).then(() => this.flowHost.settleFlows(root, center, true)); }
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
      else if (this.teamScreen.handles(message)) void this.teamScreen.handle(root, center, message);
      else if (this.documentRequests.handles(message)) void this.documentRequests.handle(root, message, reply => center.closed ? Promise.resolve() : center.panel.webview.postMessage(reply));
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
      else if (message.type === "docs.open") void (async () => {
        if (!this.documents) throw new Error("Document viewer unavailable");
        const audit = message.source === "project" && message.path.startsWith("@docs-audit/") ? await this.documentRequests.auditRecord(root, message.path) : undefined;
        const path = audit ? audit.runId ? await this.team?.runDocument(root, audit.agentId, audit.runId, "result") : undefined
          : await this.documents.library.resolve(root, message.source, message.path);
        if (!path) throw new Error(localize("docs.audit.noResult"));
        await this.documents.open(path);
        log.info("document.opened", { source: message.source, path });
      })().catch(error => { log.warn("document.open.failed", { source: message.source, path: message.path, error: describeError(error) }); return this.notice(center, error); });
      else if (message.type === "control.logs.open") { const { type: _type, ...selection } = message; void this.showLogs(root, selection); }
      else if (message.type === "worker.chat.open") void Promise.resolve(this.workers?.openChat?.(root, message.agentId, message.runId)).catch(error => this.notice(center, error));
      else if (message.type === "team.run.open") void this.openTeamRun(root, message.agentId, message.runId, message.document, message.raw).catch(error => this.notice(center, error));
      else if (message.type === "project.task.open") void this.openTask(root, message).catch(error => this.notice(center, error));
      else if (message.type === "worker.visibility") void this.prefs.saveWorkerVisibility(root, center, message.agentId, message.hidden);
      else if (message.type === "worker.order") void this.prefs.saveDisplayOrder(root, center, message.order, "worker");
      else if (message.type === "control.tabs.order") void this.prefs.saveDisplayOrder(root, center, message.order, "tab");
      else if (message.type === "control.flow.sessionLimit" && view === "flow") void this.flowHost.owners.saveLimit(root, message.count).catch(error => this.notice(center, error));
      else if (message.type === "control.flow.collapsed" && view === "flow") void this.prefs.saveFlowCollapsed(root, message.ids).catch(error => this.notice(center, error));
      else if (message.type === "docs.tree.state" && view === "docs") void this.prefs.saveDocumentTree(root, message).catch(error => this.notice(center, error));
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

  private rememberEditorPosition(root: string, view: ControlCenterView, column: vscode.ViewColumn | undefined): void {
    this.prefs.rememberEditorPosition(centerKey(root, view), column, { root, view });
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
      if (center.view === "flow") void this.flowHost.settleFlows(center.root, center);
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
      void this.teamScreen.publishRooms(root, center);
      // Request tracking reads the same task records; it publishes only when a tracked state changed.
      this.flowHost.tasksRead(root, entries);
      // Brief-by-brief comparison with the list the screen holds; the basis changes exactly when the list content changed.
      const basis = center.tasks.observe(entries);
      const team = rosterRead
        ? await rosterRead.then(roster => { center.team = { roster, readAt: Date.now(), basis }; return roster; })
        : await this.teamScreen.readTeam(root, center, basis);
      const ownerContext = await this.flowHost.ownerContext(root, center.view);
      // Helper numbers are the plugin's (project snapshot `helpers`, unit E7); a failed read leaves helpers unnumbered.
      const helperNumbers = await this.team?.helperNumbers?.(root, taskEntryHelpers(entries))
        .catch(error => { log.warn("helpers.numbers.failed", { error: describeError(error) }); return undefined; }) ?? {};
      const fields = { helperNumbers, ownerContext, team, modelAliases, ...(this.orderStore ? { workerOrder: this.prefs.workerOrder(root), hiddenWorkers: this.prefs.hiddenWorkers(root) } : {}) };
      center.forcePost = false;
      if (center.closed) return;
      // The whole list once, then only the changed briefs; an unchanged read only refreshes the observation time.
      const message = center.tasks.message(fields);
      if (!await center.panel.webview.postMessage(message)) center.tasks.reset();
    } catch (error) {
      // The screen keeps its list and shows the error; the next successful read is posted whole and clears it.
      center.tasks.reset();
      if (!center.closed) await Promise.resolve(center.panel.webview.postMessage({ type: "project.tasks", entries: [], error: String(error) })).catch(() => false);
    } finally {
      center.refreshing = false;
      if (center.refreshQueued && !center.closed) { center.refreshQueued = false; await this.refresh(root, center); }
    }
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

  private async notice(center: Post, error: unknown): Promise<void> {
    if (!center.closed) await Promise.resolve(center.panel.webview.postMessage({ type: "host.notice", level: "error", text: String(error) })).catch(() => false);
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
    for (let waited = 0; waited < 20_000 && !(center.ready && (!["flow", "home"].includes(screen) || center.tasks.hasPosted)); waited += 200) {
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
    this.flowHost.dispose();
    for (const center of [...this.centers.values()]) center.panel.dispose();
  }
}
