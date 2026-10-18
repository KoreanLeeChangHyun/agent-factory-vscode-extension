import type { LogCatalog, LogPage, LogQuery } from "../../agent-factory/runtime/run-logs";
import * as vscode from "vscode";
import { hostDialogs } from "./host-dialog";
import { randomUUID } from "node:crypto";
import { basename, isAbsolute, normalize, relative, join } from "node:path";
import type { ChatTemplateRenderer } from "../chat/chat-template-renderer";
import { parseRolePoolMessage, type RolePoolMessage } from "../../../protocol/role-pools";
import { readAgentDefaults } from "../settings/agent-settings-store";
import { effectiveResolver } from "../../../core/config/agent-settings";
import { modelSelectionCatalog } from "../../agent-factory/providers/model-catalog";
import { readProviderAccountUsage } from "../../agent-factory/providers/provider-account-usage";
import type { ModelAliases } from "../../agent-factory/providers/model-aliases";
import { parseClientMessage } from "../../../protocol/validator";
import type { ClientMessage, ProjectDomainEdit, ProjectDomains, ProjectTaskEntry, TeamHistory, TeamRoster } from "../../../protocol/messages";
import type { RequestView } from "../../../protocol/messages";
import { localize, localizeIn } from "../../../common/localization";
import { describeError, diagnostics } from "../../../common/diagnostics";

const log = diagnostics("host.control");
import type { NoteDraft, NoteStore } from "../settings/note-store";
import type { NoteAttachmentStore } from "../attachments/note-attachment-store";
import { MessageFlowStore, type ConversationFlow } from "../../../modules/chat/message-flow";
import type { DocumentLibrary } from "./document-library";
import type { ArchifyPreview } from "../../agent-factory/projects/archify-client";
import type { ChatOutput, MessageRoute } from "../../../modules/chat/output-presenter";

interface NotesAccess {
  readonly store: NoteStore;
  readonly attachments: NoteAttachmentStore;
  insert(root: string, text: string, sourceChatId?: string): Promise<void>;
  draftAccepted(sourceChatId: string, draft: NoteDraft): Promise<void>;
}
type NotesSelection = { sourceChatId: string; chatTitle: string; draft?: NoteDraft };
/** Read-only Documents and the shared Archify renderer for diagrams they link. */
export interface DocumentAccess {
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
  const root = normalize(saved).replace(/(?<=.)[\\/]+$/, "");
  return folders.some(folder => {
    const path = relative(normalize(folder), root);
    return path === "" || (!path.startsWith("..") && !isAbsolute(path));
  }) ? root : undefined;
}
/** Each control-center screen opens as its own editor tab per project. */
export const CONTROL_CENTER_VIEWS = ["performers", "dashboard", "flow", "logs", "docs"] as const;
export type ControlCenterView = typeof CONTROL_CENTER_VIEWS[number];
const VIEW_TITLES: Readonly<Record<ControlCenterView, string>> = { performers: "domainCenter.tab", dashboard: "dashboard.tab", flow: "messageFlow.tab", logs: "logs.tab", docs: "docs.tab" };
/** The screen a restored tab showed; tabs saved before separate editors map from their visible section. */
export function restoredControlCenterView(state: unknown): ControlCenterView {
  const saved = state && typeof state === "object" ? state as Record<string, unknown> : {};
  if (saved.controlView === "usage") return "dashboard";
  if (CONTROL_CENTER_VIEWS.includes(saved.controlView as ControlCenterView)) return saved.controlView as ControlCenterView;
  return saved.flowsVisible === true ? "flow" : saved.usageVisible === true ? "dashboard" : saved.logsVisible === true ? "logs" : "performers";
}
const normalizedRoot = (root: string) => normalize(root).replace(/(?<=.)[\\/]+$/, "");
const centerKey = (root: string, view: ControlCenterView) => normalizedRoot(root) + "\0" + view;
const debugTargetId = (root: string, view: ControlCenterView) => `control-center:${view}:${root}`;
type Selection = { readonly workflowId: string; readonly taskId: string };
type TaskAction = Extract<ClientMessage, { type: "project.task.open" }>;
type WorkerAction = Extract<ClientMessage, { type: "worker.command" | "worker.stop" | "worker.remove" | "worker.handoff" }>;
/** Host operations behind the worker actions; each re-checks the exact project, worker, loop and run. */
export interface WorkerControl {
  command(root: string, action: Extract<WorkerAction, { type: "worker.command" }>): Promise<unknown>;
  /** Navigation only: reveal or open the performer's chat for viewing. */
  openChat?(root: string, agentId: string, runId: string): Promise<void>;
  stop(root: string, action: Extract<WorkerAction, { type: "worker.stop" }>): Promise<unknown>;
  remove(root: string, action: Extract<WorkerAction, { type: "worker.remove" }>): Promise<unknown>;
  handoff?(root: string, action: Extract<WorkerAction, { type: "worker.handoff" }>, reference: string): Promise<unknown>;
  /** Read-only supervision verdicts of the project's unfinished loops. */
  supervise?(root: string): Promise<unknown>;
  /** Detected models a handoff may target. */
  models?(root: string): Promise<readonly { readonly id: string; readonly provider: string }[]>;
}
/** Where the control center keeps each project's worker display order (VS Code storage, never the project's records). */
export const HIDDEN_WORKERS_KEY = "agentFactory.controlCenter.hiddenWorkers";
export const DOMAIN_ORDER_KEY = "agentFactory.controlCenter.domainOrder";
export const WORKER_ORDER_KEY = "agentFactory.controlCenter.workerOrder";
export const TAB_ORDER_KEY = "agentFactory.controlCenter.tabOrder";
type OrderStore = Pick<vscode.Memento, "get" | "update">;
/** The plugin's team records (loop.py team-*), read-only. An installed plugin without them answers "unsupported". */
export interface TeamRecords {
  logRuns?(root: string): Promise<LogCatalog>;
  runLogs?(root: string, query: LogQuery): Promise<LogPage>;
  roster(root: string): Promise<TeamRoster>;
  history(root: string, agentId: string): Promise<TeamHistory>;
  /** The exact run file path, or undefined when the run never wrote it. */
  runDocument(root: string, agentId: string, runId: string, document: "request" | "result" | "receipt"): Promise<string | undefined>;
  requestView?(root: string, agentId: string, runId: string): Promise<RequestView>;
  /** A run's full result text (empty when the run wrote none). */
  runResult?(root: string, agentId: string, runId: string): Promise<string>;
  /** The same roster with its running runs' state, phase and latest activity read again (cheap; every refresh). */
  live?(root: string, roster: TeamRoster): Promise<TeamRoster>;
}
/** The roster is re-read when the task records change, on a manual refresh, or after this long without one. */
const TEAM_ROSTER_MAX_AGE_MS = 30_000;
interface Center {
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
  /** A change arrived during a read; read once more so the tab never keeps the older snapshot. */
  refreshQueued?: boolean;
  selection?: Selection;
  requestView?: RequestView;
  logSelection?: LogQuery;
  notesSelection?: NotesSelection;
  notesSource?: string;
  flowSelection?: { chatId: string; messageId?: string };
  timer?: ReturnType<typeof setInterval>;
  /** Set once the tab received its conductor queue snapshot; feed rows are forwarded only after it. */
  conductorReady?: boolean;
}

/** The project's conductor queue as the chats see it: same runtime process, projection rows and versions. */
export interface ConductorBoardAccess {
  enabled(): boolean;
  board(root: string): Promise<Record<string, unknown>>;
  role(root: string): string;
  subscribe(listener: (root: string, line: import("../../agent-factory/projects/conductor-queue-client").ConductorQueueLine) => void): () => void;
  control(root: string, chatId: string, control: Record<string, unknown>): Promise<void>;
  /** Reveal the open chat whose conductor queue identity is chatId; false when that chat is not open. */
  openChat?(root: string, chatId: string): Promise<boolean>;
}

/** A project editor tab only: it has no session/controller and cannot submit or cancel runs. */
export class ControlCenterWindows implements vscode.Disposable {
  private readonly flows = new Map<string, MessageFlowStore>();
  private flowSave?: ReturnType<typeof setTimeout>;
  private flowWrite: Promise<void> = Promise.resolve();

  private flowStore(root: string): MessageFlowStore {
    let store = this.flows.get(root);
    if (!store) {
      const saved = this.orderStore?.get<Record<string, readonly ConversationFlow[]>>("agentFactory.controlCenter.messageFlows")?.[root];
      store = new MessageFlowStore(Array.isArray(saved) ? saved : []);
      this.flows.set(root, store);
    }
    return store;
  }

  public recordFlow(root: string, chatId: string, title: string, event: { route: MessageRoute } | { output: ChatOutput }): void {
    this.flowStore(root).record(chatId, title, event);
    const center = this.centers.get(centerKey(root, "flow"));
    if (center?.ready && !center.closed) void this.deliverFlows(root, center);
    // Coalesce streaming UI snapshots. This storage is never execution state.
    if (!this.flowSave) this.flowSave = setTimeout(() => { this.flowSave = undefined; this.saveFlows(); }, 250);
  }

  private saveFlows(): void {
    if (!this.orderStore) return;
    const store = this.orderStore;
    this.flowWrite = this.flowWrite.then(async () => {
      const saved = store.get<Record<string, readonly ConversationFlow[]>>("agentFactory.controlCenter.messageFlows") ?? {};
      await store.update("agentFactory.controlCenter.messageFlows", { ...saved,
        ...Object.fromEntries([...this.flows].map(([root, flow]) => [root, flow.snapshot()])) });
    }).catch(error => { console.error("Unable to save message flow observations", error); });
  }

  private async deliverFlows(root: string, center: Center): Promise<void> {
    await center.panel.webview.postMessage({ type: "control.flow.snapshot", chats: this.flowStore(root).snapshot() });
    if (center.flowSelection) {
      const selection = center.flowSelection;
      if (await center.panel.webview.postMessage({ type: "control.flow.selection", ...selection }) && center.flowSelection === selection) center.flowSelection = undefined;
    }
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
    private readonly readDomains: (root: string) => Promise<ProjectDomains | undefined> = async () => undefined,
    private readonly editDomains?: (root: string, edit: ProjectDomainEdit) => Promise<ProjectDomains>,
    private readonly workers?: WorkerControl,
    private readonly orderStore?: OrderStore,
    private readonly team?: TeamRecords,
    private readonly conductor?: ConductorBoardAccess,
    private readonly notes?: NotesAccess,
    private readonly readModelAliases?: () => Promise<ModelAliases>,
    private readonly documents?: DocumentAccess,
    private readonly readAccounts: typeof readProviderAccountUsage = readProviderAccountUsage
  ) {
    this.conductorSubscription = conductor?.subscribe((root, line) => this.forwardConductor(root, line));
  }
  private readonly conductorSubscription?: () => void;
  /** Order saves are applied one after another so a later drop never loses to an earlier write. */
  private orderWrite: Promise<void> = Promise.resolve();
  /** One worker action at a time per project and worker: repeated clicks never start a second stop, send or removal. */
  private readonly workerActions = new Set<string>();

  public async showNotes(root: string, selection: NotesSelection): Promise<void> {
    await this.open(root);
    const center = this.centers.get(centerKey(root, "performers"));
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
        await this.notes.insert(root, message.text, center.notesSource);
        await center.panel.webview.postMessage({ type: "notes.insert.result", requestId: message.requestId });
      } else if (message.type === "notes.save") {
        const note = await store.save(message.scope, message.note);
        await center.panel.webview.postMessage({ type: "notes.save.result", scope: message.scope, id: note.id, note });
      } else {
        const folder = message.type === "notes.folder.create" ? await store.createFolder(message.scope, [message.parent, message.name].filter(Boolean).join("/"), true)
          : message.type === "notes.folder.rename" ? await store.renameEmptyFolder(message.scope, message.folder, message.name)
          : message.type === "notes.folder.move" ? await store.moveFolder(message.scope, message.folder, message.parent) : undefined;
        await center.panel.webview.postMessage({ type: "notes.list.result", scope: message.scope, notes: await store.list(message.scope), folders: await store.folders(message.scope),
          ...(message.type === "notes.list" ? {} : { requestId: message.requestId, folder }) });
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (message.type === "notes.insert") await center.panel.webview.postMessage({ type: "notes.insert.result", requestId: message.requestId, error: detail });
      else if (message.type === "notes.save") await center.panel.webview.postMessage({ type: "notes.save.result", scope: message.scope, id: message.note.id, error: detail });
      else if (message.type !== "notes.draft.accepted") await center.panel.webview.postMessage({ type: "notes.list.result", scope: message.scope, notes: [], error: detail,
        ...(message.type === "notes.list" ? {} : { requestId: message.requestId }) });
      else await this.notice(center, error);
    }
  }

  private async noteAttachmentMessage(root: string, center: Center, message: Extract<ClientMessage, { type: `notes.attachment.${string}` }>): Promise<void> {
    const result = { type: "notes.attachment.result", requestId: message.requestId, scope: message.scope, id: message.id };
    try {
      if (!this.notes) throw new Error("Notes are unavailable");
      const { store, attachments } = this.notes;
      const note = (await store.list(message.scope)).find(item => item.id === message.id);
      if (!note) throw new Error("Note is unavailable");
      if (message.type === "notes.attachment.add") {
        if (note.revision !== message.revision) throw new Error("This note changed in another chat. Reopen it before attaching files.");
        const files = await vscode.window.showOpenDialog({ canSelectMany: true, canSelectFolders: false, canSelectFiles: true });
        if (!files?.length) { await center.panel.webview.postMessage(result); return; }
        const imported: import("../settings/note-store").NoteAttachment[] = [];
        let updated: import("../settings/note-store").Note;
        try {
          for (const file of files) imported.push(await attachments.importFile(file.fsPath));
          updated = await store.attach(message.scope, note.id, message.revision, imported);
        } catch (error) {
          // A rejected persistence write may already have updated the Memento cache.
          // Keep any file that a note can now reference, even when persistence failed.
          const saved = await store.list(message.scope).catch(() => undefined);
          if (saved) {
            const retained = new Set(saved.flatMap(item => item.attachments ?? []).map(item => item.id));
            for (const item of imported) if (!retained.has(item.id)) await attachments.discard(item).catch(() => undefined);
          }
          throw error;
        }
        await center.panel.webview.postMessage({ ...result, note: updated });
      } else {
        const attachment = note.attachments?.find(item => item.id === message.attachmentId);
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
      }
    } catch (error) {
      await center.panel.webview.postMessage({ ...result, error: describeError(error) });
    }
  }

  public async showRequest(root: string, view: RequestView): Promise<void> {
    await this.open(root);
    const center = this.centers.get(centerKey(root, "performers"));
    if (!center || center.closed) return;
    center.requestView = view;
    if (center.ready) await center.panel.webview.postMessage({ type: "request.view", view });
  }

  public async showLogs(root: string, selection: LogQuery): Promise<void> {
    await this.open(root, undefined, "logs");
    const center = this.centers.get(centerKey(root, "logs"));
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
      const result = message.type === "logs.read.request" ? await this.team.runLogs(root, message.query) : await this.team.logRuns(root);
      if (!center.closed) await center.panel.webview.postMessage({ type, requestId: message.requestId, ...result });
    } catch (error) {
      if (!center.closed) await center.panel.webview.postMessage({ type, requestId: message.requestId, error: error instanceof Error ? error.message : String(error) });
    }
  }

  /** Document list, one document's text, or one linked diagram; each reply carries its request ID. */
  private async document(root: string, center: Center, message: Extract<ClientMessage, { type: "docs.list.request" | "docs.read.request" | "docs.diagram.request" }>): Promise<void> {
    const type = message.type === "docs.list.request" ? "docs.list" : message.type === "docs.read.request" ? "docs.read" : "docs.diagram";
    const identity = message.type === "docs.list.request" ? {} : { source: message.source, path: message.path };
    try {
      if (!this.documents) throw new Error("Document viewer unavailable");
      const library = this.documents.library;
      const reply = message.type === "docs.list.request" ? { groups: await library.list(root) }
        : message.type === "docs.read.request" ? await library.read(root, message.source, message.path)
        : { diagram: await this.documents.diagram(await library.diagram(root, message.source, message.path)) };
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
    for (const { base, pattern } of await this.documents.library.watched(root).catch(() => [])) {
      if (center.closed) return;
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(base), pattern));
      center.subscriptions.push(watcher, watcher.onDidChange(changed), watcher.onDidCreate(changed), watcher.onDidDelete(changed));
    }
  }

  /** Bind a tab VS Code restored after reload/restart. A duplicate of an already open project tab is closed. */
  public async revive(root: string, panel: vscode.WebviewPanel, view: ControlCenterView = "performers"): Promise<void> {
    if (this.disposed) { panel.dispose(); return; }
    const key = centerKey(root, view);
    const existing = this.centers.get(key);
    if (existing && !existing.closed) { if (existing.panel !== panel) panel.dispose(); return; }
    // attach registers its owner synchronously. Do not await open: it may itself be waiting for this restoration.
    const operation = this.attach(root, panel, view);
    if (!this.opening.has(key)) this.opening.set(key, operation);
    try { await operation; } finally { if (this.opening.get(key) === operation) this.opening.delete(key); }
  }

  /** Opens or reveals the project's editor tab for one screen; the performers screen is the default. */
  public async open(root: string, selection?: Selection, view: ControlCenterView = "performers", background = false): Promise<void> {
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
    try { await operation; } finally { if (this.opening.get(key) === operation) this.opening.delete(key); }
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
    const titles = new Set(["en", "ko"].flatMap(language => [`${localizeIn(language, VIEW_TITLES[view])} · ${name}`,
      ...(others.length ? [] : [localizeIn(language, VIEW_TITLES[view])])]));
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
    let restored = this.restoredTabs(root, view);
    if (restored.some(tab => tab.isActive)) {
      for (let waited = 0; waited < 10_000 && !this.disposed && !this.centers.has(key); waited += 200) {
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      restored = this.restoredTabs(root, view);
    }
    if (this.disposed) return;
    let existing = this.centers.get(key);
    if (existing && !existing.closed) { await this.reuse(existing, selection, background); return; }
    const restoredColumn = restored[0]?.group.viewColumn;
    if (restored.length && !await vscode.window.tabGroups.close(restored, true)) throw new Error("Unable to close the restored control-center tab");
    // A serializer may have attached an owner while tab closure was in flight.
    if (this.disposed) return;
    existing = this.centers.get(key);
    if (existing && !existing.closed) { await this.reuse(existing, selection, background); return; }
    const sibling = [...this.centers.values()].find(center => center.root === root && !center.closed)?.panel.viewColumn;
    const viewColumn = restoredColumn ?? sibling ?? vscode.ViewColumn.Beside;
    const panel = vscode.window.createWebviewPanel(CONTROL_CENTER_VIEW_TYPE,
      this.title(root, view), background ? { viewColumn, preserveFocus: true } : viewColumn,
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [...this.templates.localResourceRoots] });
    await this.attach(root, panel, view, selection);
  }

  private async attach(root: string, panel: vscode.WebviewPanel, view: ControlCenterView, selection?: Selection): Promise<void> {
    // Each screen has its own tab icon, drawn in the editor's light and dark tab colours.
    const images = this.templates.localResourceRoots[0];
    if (images) panel.iconPath = { light: vscode.Uri.joinPath(images, "images", `control-${view}-light.svg`), dark: vscode.Uri.joinPath(images, "images", `control-${view}-dark.svg`) };
    panel.webview.options = { enableScripts: true, localResourceRoots: [...this.templates.localResourceRoots] };
    const key = centerKey(root, view);
    const center: Center = { panel, view, root, subscriptions: [], closed: false, ready: false, refreshing: false, selection };
    this.centers.set(key, center);
    // A second project changes whether every title needs its project name.
    for (const open of this.centers.values()) if (!open.closed) open.panel.title = this.title(open.root, open.view);
    center.subscriptions.push(panel.onDidDispose(() => {
      center.closed = true;
      if (center.timer) clearInterval(center.timer);
      for (const subscription of center.subscriptions) subscription.dispose();
      if (this.centers.get(key) === center) this.centers.delete(key);
      for (const open of this.centers.values()) if (!open.closed) open.panel.title = this.title(open.root, open.view);
    }));
    center.subscriptions.push(panel.onDidChangeViewState(() => {
      if (!center.closed && panel.active) void this.closeRestoredDuplicates(root, view).catch(error => log.warn("tabs.duplicate.close.failed", { error }));
    }));
    center.subscriptions.push(panel.webview.onDidReceiveMessage(raw => {
      const roleMessage = parseRolePoolMessage(raw);
      if (roleMessage && !center.closed) { void this.rolePoolControl(root, center, roleMessage); return; }
      const message = parseClientMessage(raw);
      if (!message || center.closed) return;
      if (message.type === "debug.report") { this.debugTap?.report(debugTargetId(root, view), message); return; }
      // The center accepts only read/navigation messages, even if other valid chat messages arrive.
      if (message.type === "client.ready") {
        center.ready = true;
        hostDialogs.register(panel);
        void (async () => {
          // The tab keeps its project in webview state so a restored tab reopens the same project.
          await panel.webview.postMessage({ type: "control.center.project", projectRoot: root, view, tabOrder: this.displayOrder(root, TAB_ORDER_KEY) });
          if (view === "flow") await this.deliverFlows(root, center);
          if (center.selection) await panel.webview.postMessage({ type: "control.center.selection", ...center.selection });
          await this.deliverLogSelection(center);
          await this.deliverNotesSelection(center);
          if (center.requestView) await panel.webview.postMessage({ type: "request.view", view: center.requestView });
          if (view === "performers" || view === "flow") void this.conductorSync(root, center);
          await this.refresh(root, center);
        })().catch(error => this.notice(center, error));
      } else if (message.type === "notes.attachment.add" || message.type === "notes.attachment.preview" || message.type === "notes.attachment.open" || message.type === "notes.attachment.download") void this.noteAttachmentMessage(root, center, message);
      else if (message.type === "notes.list" || message.type === "notes.save" || message.type === "notes.folder.create" || message.type === "notes.folder.rename" || message.type === "notes.folder.move" || message.type === "notes.insert" || message.type === "notes.draft.accepted") void this.noteMessage(root, center, message);
      else if (message.type === "host.dialog.result") hostDialogs.respond(message.id, message.confirmed);
      else if (message.type === "message.copy") void Promise.resolve(vscode.env.clipboard.writeText(message.text)).catch(error => this.notice(center, error));
      else if (message.type === "project.tasks.request") {
        center.forcePost = true; void this.refresh(root, center, true);
        if (view === "flow") { void this.deliverFlows(root, center); void this.conductorSync(root, center); }
      }
      else if (message.type === "control.view.open") void this.open(root, undefined, message.view).catch(error => this.notice(center, error));
      else if (message.type === "usage.account.request") {
        void this.readAccounts(message.force).then(accounts => { if (!center.closed) void center.panel.webview.postMessage({ type: "usage.account.report", requestId: message.requestId, accounts }); });
      }
      else if (message.type === "logs.runs.request" || message.type === "logs.read.request" || message.type === "usage.request") void this.logs(root, center, message);
      else if (message.type === "docs.list.request" || message.type === "docs.read.request" || message.type === "docs.diagram.request") void this.document(root, center, message);
      else if (message.type === "docs.open") void (async () => {
        if (!this.documents) throw new Error("Document viewer unavailable");
        const path = await this.documents.library.resolve(root, message.source, message.path);
        await this.documents.open(path);
        log.info("document.opened", { source: message.source, path });
      })().catch(error => { log.warn("document.open.failed", { source: message.source, path: message.path, error: describeError(error) }); return this.notice(center, error); });
      else if (message.type === "control.logs.open") { const { type: _type, ...selection } = message; void this.showLogs(root, selection); }
      else if (message.type === "team.history.request") void this.teamHistory(root, center, message.agentId, message.requestId);
      else if (message.type === "worker.chat.open") void Promise.resolve(this.workers?.openChat?.(root, message.agentId, message.runId)).catch(error => this.notice(center, error));
      else if (message.type === "team.run.result") void this.runResult(root, center, message.agentId, message.runId);
      else if (message.type === "team.run.open") void this.openTeamRun(root, message.agentId, message.runId, message.document, message.raw).catch(error => this.notice(center, error));
      else if (message.type === "project.task.open") void this.openTask(root, message).catch(error => this.notice(center, error));
      else if (message.type === "domain.capacity" || message.type === "domain.create" || message.type === "domain.rename" || message.type === "domain.assign") void this.editDomain(root, center, message);
      else if (message.type === "worker.command" || message.type === "worker.stop" || message.type === "worker.remove" || message.type === "worker.handoff") void this.workerAction(root, center, message);
      else if (message.type === "supervision.request") void this.supervise(root, center);
      else if (message.type === "handoff.models.request") void this.handoffModels(root, center);
      else if (message.type === "worker.visibility") void this.saveWorkerVisibility(root, center, message.agentId, message.hidden);
      else if (message.type === "domain.order") void this.saveDisplayOrder(root, center, message.order, "domain");
      else if (message.type === "worker.order") void this.saveDisplayOrder(root, center, message.order, "worker");
      else if (message.type === "control.tabs.order") void this.saveDisplayOrder(root, center, message.order, "tab");
      else if (message.type === "conductor.resync") void this.conductorSync(root, center);
      else if (message.type === "conductor.control") {
        const { type: _type, chatId, ...control } = message;
        if (chatId && this.conductor) void this.conductor.control(root, chatId, control).catch(error => this.notice(center, error));
      }
    }));
    try {
      panel.webview.html = await this.templates.render(panel.webview, "control-center.html");
      if (center.closed) return;
      await this.closeRestoredDuplicates(root, view);
      // The performer list and conductor topology follow task/roster changes; other screens request their own data.
      if (!center.closed && (view === "performers" || view === "flow")) {
        center.timer = setInterval(() => { void this.refresh(root, center); }, 5_000);
        center.timer.unref?.();
      }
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
      await this.conductor.control(root, message.chatId, { commandId, action: message.action, areaId: message.areaId, area: message.area, profile: message.profile, route: message.route, text: message.text, name: message.name, expectedRevision: message.expectedRevision,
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

  private forwardConductor(root: string, line: import("../../agent-factory/projects/conductor-queue-client").ConductorQueueLine): void {
    for (const view of ["performers", "flow"] as const) {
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

  /** One edit at a time per tab; the result (or the plugin's error code) returns to the editing field, then all tabs refresh. */
  private async editDomain(root: string, center: Center, edit: ProjectDomainEdit): Promise<void> {
    let result: Record<string, unknown>;
    try {
      if (!this.editDomains) throw Object.assign(new Error("Project domains are unavailable in this runtime"), { code: "domains_unavailable" });
      const updated = await this.editDomains(root, edit);
      result = { type: "domain.result", edit: edit.type, ...(updated.changedDomainId ? { domainId: updated.changedDomainId } : {}) };
    } catch (error) {
      const code = error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string" ? (error as { code: string }).code : "";
      const message = error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string" ? (error as { message: string }).message : String(error);
      result = { type: "domain.result", edit: edit.type, error: message, code };
    }
    if (!center.closed) await Promise.resolve(center.panel.webview.postMessage(result)).catch(() => false);
    const same = this.centers.get(centerKey(root, "performers"));
    if (same && !same.closed) await this.refresh(root, same, true);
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
      // Stopping and removing change real records, so the Human confirms the exact worker and task first.
      if (action.type !== "worker.command") {
        const prompt = action.type === "worker.stop" ? localize("maestro.confirmStop", action.agentId, action.taskId)
          : action.type === "worker.handoff" ? localize("maestro.confirmHandoff", action.agentId, action.loopId, action.toModel) : localize("maestro.confirmRemove", action.agentId);
        const accept = localize(action.type === "worker.stop" ? "maestro.forceStop" : action.type === "worker.handoff" ? "maestro.providerSwitch" : "maestro.removeWorker");
        if (await vscode.window.showWarningMessage(prompt, { modal: true }, accept) !== accept) { await reply({ cancelled: true }); return; }
      }
      let result: unknown;
      if (action.type === "worker.command") result = await this.workers.command(root, action);
      else if (action.type === "worker.stop") result = await this.workers.stop(root, action);
      else if (action.type === "worker.remove") result = await this.workers.remove(root, action);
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
  private domainOrder(root: string): string[] { return this.displayOrder(root, DOMAIN_ORDER_KEY); }
  private displayOrder(root: string, key: string): string[] {
    const saved = this.orderStore?.get<Record<string, unknown>>(key)?.[root];
    return Array.isArray(saved) ? saved.filter((id, index): id is string => typeof id === "string" && saved.indexOf(id) === index) : [];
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
  private saveDisplayOrder(root: string, center: Center, order: readonly string[], kind: "worker" | "domain" | "tab"): Promise<void> {
    const key = kind === "tab" ? TAB_ORDER_KEY : kind === "worker" ? WORKER_ORDER_KEY : DOMAIN_ORDER_KEY;
    const type = kind === "tab" ? "control.tabs.order.result" : kind === "worker" ? "worker.order.result" : "domain.order.result";
    const write = this.orderWrite.then(async () => {
      let reply: Record<string, unknown>;
      try {
        if (!this.orderStore) throw new Error(`${kind === "tab" ? "Tab" : kind === "worker" ? "Worker" : "Domain"} order storage is unavailable in this runtime`);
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

  private async refresh(root: string, center: Center, changed = false): Promise<void> {
    if (center.refreshing && changed) center.refreshQueued = true;
    if (center.closed || !center.ready || center.refreshing) return;
    center.refreshing = true;
    try {
      const entries = await this.readTasks(root);
      // Domains are optional display data: a failed read keeps the task list and reports the domain error separately.
      const domains = await this.readDomains(root).then(value => ({ domains: value }), (error: unknown) => ({ domainsError: String(error) }));
      const team = await this.readTeam(root, center, JSON.stringify([entries, domains]));
      const modelAliases = await this.readModelAliases?.().catch(() => undefined);
      const payload = { type: "project.tasks", entries, ...domains, ...(team ? { team } : {}), ...(modelAliases ? { modelAliases } : {}), ...(this.orderStore ? { workerOrder: this.workerOrder(root), domainOrder: this.domainOrder(root), hiddenWorkers: this.hiddenWorkers(root) } : {}) };
      const serialized = JSON.stringify(payload);
      const force = center.forcePost; center.forcePost = false;
      if (center.closed) return;
      // An unchanged read only refreshes the observation time; the view keeps its rows, scroll, selection and focus.
      if (!force && serialized === center.lastPosted) { await center.panel.webview.postMessage({ type: "project.tasks.unchanged" }); return; }
      center.lastPosted = serialized;
      await center.panel.webview.postMessage(payload);
    } catch (error) {
      if (!center.closed) await Promise.resolve(center.panel.webview.postMessage({ type: "project.tasks", entries: [], error: String(error) })).catch(() => false);
    } finally {
      center.refreshing = false;
      if (center.refreshQueued && !center.closed) { center.refreshQueued = false; await this.refresh(root, center); }
    }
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

  private async runResult(root: string, center: Center, agentId: string, runId: string): Promise<void> {
    const reply = this.team?.runResult ? await this.team.runResult(root, agentId, runId).then(text => ({ text }), (error: unknown) => ({ error: String(error) }))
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
  public async debugTarget(root: string, view: string): Promise<{ readonly id: string; readonly opened: boolean; close(): void } | undefined> {
    if (!(CONTROL_CENTER_VIEWS as readonly string[]).includes(view)) return undefined;
    const screen = view as ControlCenterView, key = centerKey(root, screen);
    const before = this.centers.get(key);
    const opened = (!before || before.closed) && this.restoredTabs(root, screen).length === 0;
    await this.open(root, undefined, screen, true);
    const center = this.centers.get(key);
    if (!center || center.closed) return undefined;
    for (let waited = 0; waited < 20_000 && !(center.ready && (!["performers", "flow"].includes(screen) || center.lastPosted !== undefined)); waited += 200) {
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    return { id: debugTargetId(root, screen), opened, close: () => { if (opened && !center.closed) center.panel.dispose(); } };
  }

  public async debugPost(id: string, message: unknown): Promise<boolean> {
    const center = [...this.centers.values()].find(candidate => !candidate.closed && debugTargetId(candidate.root, candidate.view) === id);
    return center ? Promise.resolve(center.panel.webview.postMessage(message)).catch(() => false) : false;
  }

  public dispose(): void {
    this.disposed = true;
    if (this.flowSave) { clearTimeout(this.flowSave); this.flowSave = undefined; this.saveFlows(); }
    this.conductorSubscription?.();
    for (const center of [...this.centers.values()]) center.panel.dispose();
  }
}
