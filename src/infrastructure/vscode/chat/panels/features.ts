/**
 * The chat panel manager's feature hosts and the ports they read when called (refactoring unit 30 lane 3, moved from the
 * chat panel manager). Each feature lives in modules/* or its adapter and imports neither the manager nor vscode where it
 * is a module; this file connects each to the manager's panels, runtime connection and editor operations (`PanelHost`).
 */
import * as vscode from "vscode";
import { describeError, diagnostics } from "../../../../common/diagnostics";
import { localize } from "../../../../common/localization";
import type * as SudoBrokerTypes from "../../brokers/sudo-broker";
import type * as MessagesTypes from "../../../../protocol/messages";
import type { HostMessage } from "../../../../protocol/messages";
import { ChatQueueHost } from "../../../../modules/chat-queue/index";
import { ChatPanelsHost, createDraftChatState, DELETED_PANELS_KEY, type ChatPanelState } from "../../../../modules/chat-panels/index";
import { isInternalMainSession, type ConversationFlow } from "../../../../modules/chat";
import { ComposerSettings, type RoleDefaults } from "../../../../modules/composer-settings/index";
import { ConductorChats } from "../../../../modules/conductor/index";
import { DocsAudit, LINK_ATTACHMENTS_PREFIX, LinkHost, type LinkAttachment } from "../../../../modules/control-center";
import { DecisionsHost } from "../../../../modules/decisions/index";
import { HelpersHost } from "../../../../modules/helpers";
import { OwnerModels, OwnerRoomHost, OwnerSessionActions } from "../../../../modules/owners";
import { GeneralSettingsHost } from "../../../../modules/settings";
import { TimelineHost } from "../../../../modules/timeline";
import { WorkUnitHost } from "../../../../modules/work-units";
import { isProviderDetected } from "../../../agent-factory/providers/setup/detection";
import { modelSelectionCatalog } from "../../../agent-factory/providers/models/model-catalog";
import type { AgentRuntimeClient } from "../../../agent-factory/runtime/client/agent-client";
import { readAgentDefaults } from "../../settings/agent-settings-store";
import { SudoBroker } from "../../brokers/sudo-broker";
import { CONTROL_CENTER_VIEW_TYPE } from "../../windows/control-center-window";
import { createLoadingWebviewPanel } from "../../webview-loading";
import { ProviderHub } from "../provider-hub";
import { ledgerCommand } from "../sessions";
import { modelProvider, type ManagedPanel } from "./managed-panel";
import type { PanelHost } from "./panel-host";
import type { ChatCenters } from "./control-center";
import type { PanelSessions } from "../sessions";
import { ChatPanelTabs } from "./tabs";
import { chatDebugHost } from "../../debug/chat-debug-host";
import type { DebugBridgeHost } from "../../debug/debug-bridge";

const hostLog = diagnostics("host.chat");

/** What the feature ports read beyond the manager: the owner window and sessions parts. */
export interface FeaturesHost extends PanelHost { readonly centers: ChatCenters; readonly sessions: PanelSessions }
const workspaceRoot = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

/** Sending, the waiting queue and the durable outbox of every chat panel (modules/chat-queue). */
export function chatQueue(host: FeaturesHost): ChatQueueHost<ManagedPanel> {
  return new ChatQueueHost<ManagedPanel>({
    storage: () => host.context.workspaceState,
    post: (managed, message) => host.post(managed.panel, message),
    connectRuntime: managed => host.connectPanelRuntime(managed),
    bindAgent: async (managed, agentId) => {
      managed.state = { ...managed.state, agentId };
      await host.rememberAgent(managed.state);
      await host.post(managed.panel, { type: "session.bound", agentId });
    },
    reconnectController: managed => host.reconnectController(managed),
    ensureController: managed => host.ensureController(managed),
    ensureSudoBroker: managed => host.ensureSudoBroker(managed),
    refreshWorktree: managed => host.workUnits.refresh(managed),
    archived: managed => Boolean(managed.worktree?.worktree?.workUnit && managed.worktree.worktree.phase === "merged"),
    warnDirectBranch: managed => host.workUnits.warnDirectBranch(managed),
    routingFailed: (managed, id) => host.centers.routingFailed(managed, id),
    sendChat: (managed, text, attachments, execution, id, executionMode, executionModeExplicit) =>
      host.sendChat(managed, text, attachments, execution, id, executionMode, executionModeExplicit),
    dismissPendingQuery: async (managed, id) => {
      if (!managed.state.projectRoot) return;
      const centers = host.controlCenterWindows();
      if (centers.pendingQuery(managed.state.projectRoot, managed.state.panelId, id)) {
        await centers.dismissPendingQuery(managed.state.projectRoot, managed.state.panelId, id);
      }
    },
    failDocsAudit: (root, messageId) => host.docsAudits.fail(root, messageId),
    attachmentsSent: (managed, attachments) => {
      for (const item of attachments) {
        if (item.kind === "image") managed.imageAttachments.delete(item.id);
      }
    },
    defaultExecutionMode: () => host.defaultExecutionMode(),
    workIsolation: () => host.workUnits.workIsolation()
  });
}

/** General settings and run notifications (modules/settings general-settings.ts). */
export function generalSettings(host: FeaturesHost): GeneralSettingsHost<ManagedPanel> {
  return new GeneralSettingsHost<ManagedPanel>({
    memory: () => host.context.globalState,
    panels: () => host.configurationPanels(),
    post: (managed, message) => host.post(managed.panel, message),
    focused: managed => managed.panel.active && vscode.window.state?.focused !== false,
    notify: (level, text, action) => level === "error" ? vscode.window.showErrorMessage(text, action) : vscode.window.showInformationMessage(text, action),
    reveal: managed => managed.panel.reveal(undefined, false)
  });
}

/** Links in chat text: the browser, a saved copy or the editor (modules/control-center links.ts). */
export function links(host: FeaturesHost): LinkHost<ManagedPanel> {
  return new LinkHost<ManagedPanel>({
    openExternal: href => vscode.env.openExternal(vscode.Uri.parse(href, true)),
    workspaceFolders: () => (vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath),
    attachmentFolders: panelId => ["chat-images", "uploaded-files", "pasted-text"].map(folder =>
      vscode.Uri.joinPath(host.attachments.storageRoot(), folder, panelId).fsPath),
    storedAttachments: panelId => host.context.workspaceState?.get<Record<string, LinkAttachment>>(LINK_ATTACHMENTS_PREFIX + panelId),
    saveCopy: async path => {
      const uri = vscode.Uri.file(path);
      const destination = await vscode.window.showSaveDialog({ defaultUri: uri });
      if (!destination) return;
      if (destination.scheme === uri.scheme && destination.authority === uri.authority && destination.path === uri.path) return;
      await vscode.workspace.fs.copy(uri, destination, { overwrite: true });
    },
    open: async (path, at) => {
      const uri = vscode.Uri.file(path);
      if (!at) {
        await vscode.commands.executeCommand("vscode.open", uri, { preview: true });
        return;
      }
      const document = await vscode.workspace.openTextDocument(uri);
      const editor = await vscode.window.showTextDocument(document, { preview: true });
      const position = new vscode.Position(Math.max(0, at.line - 1), Math.max(0, (at.column ?? 1) - 1));
      editor.selection = new vscode.Selection(position, position);
      editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    },
    notice: (managed, text) => host.post(managed.panel, { type: "host.notice", level: "error", text })
  });
}

/** The chat's Work Unit: status, create and merge, Work isolation and the default-branch notice (modules/work-units host.ts). */
export function workUnits(host: FeaturesHost): WorkUnitHost<ManagedPanel> {
  return new WorkUnitHost<ManagedPanel>({
    panels: () => host.panels.values(),
    connect: managed => host.connectPanelRuntime(managed),
    post: (managed, message) => host.post(managed.panel, message),
    ensureController: managed => host.ensureController(managed),
    openUnitChat: async (from, title) => {
      const connection = await host.connectPanelRuntime(from);
      if (!connection.available) throw new Error(connection.diagnostic);
      const state = { ...createDraftChatState(host.newChatPreferences()), role: "main" as const, title, projectRoot: from.state.projectRoot };
      const panel = createLoadingWebviewPanel(host.viewType, state.title, vscode.ViewColumn.Active, host.webviewOptions(state.panelId));
      await host.attach(panel, state, connection.client);
      return host.panels.get(state.panelId)!;
    },
    closeChat: managed => managed.panel.dispose(),
    defaultExecutionMode: () => host.defaultExecutionMode(),
    pickMergeTarget: async (targets, recorded) => (await vscode.window.showQuickPick(targets.map(label => ({ label, picked: label === recorded })),
      { title: localize("unit.merge.target"), placeHolder: recorded }))?.label,
    confirm: async (text, action) => Boolean(await vscode.window.showWarningMessage(text, { modal: true }, action)),
    addFolder: (path, name) => {
      const folders = vscode.workspace.workspaceFolders ?? [];
      return folders.some(f => f.uri.fsPath === path) || vscode.workspace.updateWorkspaceFolders(folders.length, 0, { uri: vscode.Uri.file(path), name });
    },
    removeFolder: path => {
      const index = vscode.workspace.workspaceFolders?.findIndex(f => f.uri.fsPath === path) ?? -1;
      return index < 0 || vscode.workspace.updateWorkspaceFolders(index, 1);
    },
    workspaceRoot,
    warnDefaultBranch: () => Boolean(vscode.workspace.getConfiguration("agentFactory").get<boolean>("workUnits.warnDefaultBranch", true)),
    inform: text => { void vscode.window.showInformationMessage(text).then(undefined, () => {}); },
    globalMemory: () => host.context.globalState,
    projectMemory: () => host.context.workspaceState,
    pushExecution: (root, execution) => { void host.composerSettings.push(root, "execution", { execution }); }
  });
}

/** A conductor chat's owners' room, reservations, "@전체" copies and owners starting owners (modules/owners host.ts). */
export function ownerRoom(host: FeaturesHost): OwnerRoomHost<ManagedPanel, Extract<MessagesTypes.ClientMessage, { type: "chat.send" }>, MessagesTypes.TeamRoomEntry> {
  return new OwnerRoomHost({
    panels: () => host.panels.values(),
    conductor: managed => host.conductors.flowSessionRole(managed.state) === "conductor",
    single: managed => host.conductors.flowSessionRole(managed.state) === "soloist",
    chatNames: managed => Object.fromEntries([...host.savedAgents(), ...[...host.panels.values()].map(item => item.state)]
      .filter(state => state.agentId && state.title && host.sameProject(state, managed.state)).map(state => [state.agentId!, state.title])),
    team: async managed => { const connection = await host.connectPanelRuntime(managed); return connection.available ? connection.client : undefined; },
    post: (managed, message) => host.post(managed.panel, message),
    controller: managed => managed.controller,
    ensureController: managed => host.ensureController(managed),
    identities: (root, panelId) => host.controlCenterWindows().sessionIdentities(root, panelId),
    ownerNumber: (root, panelId, agentId) => host.controlCenterWindows().sessionIdentity(root, panelId, agentId)?.number,
    sameProject: (managed, projectRoot) => host.sameProject(managed.state, { projectRoot } as ChatPanelState),
    ownersChanged: root => host.controlCenterWindows().ownersChanged(root),
    postSessions: managed => host.ownerSessions.postSessions(managed),
    repostStarted: async (managed, id) => {
      const previous = managed.startedMessages?.find(item => item.id === id);
      if (previous) await host.post(managed.panel, previous);
      return Boolean(previous);
    },
    pendingMessage: (managed, id) => Boolean(managed.pendingMessageIds?.has(id) || host.chatQueue.outbox(managed)?.get(id)),
    accepted: async (managed, message) => {
      const event: Extract<HostMessage, { type: "chat.started" }> = { type: "chat.started", id: message.id, text: message.text, attachments: [],
        submission: { taskMode: message.execution.taskMode ?? "direct", businessMode: message.execution.businessMode ?? "normal", goal: false } };
      (managed.startedMessages ??= []).push(event);
      const outbox = host.chatQueue.outbox(managed);
      try {
        await outbox?.enqueue(message, managed.executionMode ?? host.defaultExecutionMode(), Boolean(managed.executionModeExplicit),
          { agentId: managed.state.agentId, conversationId: managed.state.conversationId });
        await outbox?.started(event);
      } catch (error) { hostLog.error("queue.ack.persist.failed", { error: describeError(error) }); }
      hostLog.info("owners.everyone.delivered", { panelId: managed.state.panelId, agentId: message.execution.sessionTarget, id: message.id });
      await host.post(managed.panel, event);
    }
  });
}

/** Whether the Human deleted the chat. */
function deletedPanel(host: FeaturesHost, id: string): boolean {
  return host.deletedPanels.has(id) || Boolean(host.context.workspaceState?.get<readonly string[]>(DELETED_PANELS_KEY)?.includes(id));
}

/** The project's conductor chat as this window shows it (modules/conductor chats.ts); the plugin decides which it is. */
export function conductors(host: FeaturesHost): ConductorChats<ManagedPanel> {
  return new ConductorChats<ManagedPanel>({
    panel: id => host.panels.get(id),
    panels: () => host.panels.values(),
    savedAgents: () => host.savedAgents(),
    deleted: id => deletedPanel(host, id),
    deletedIds: () => [...new Set([...host.deletedPanels, ...host.context.workspaceState?.get<readonly string[]>(DELETED_PANELS_KEY) ?? []])],
    removed: state => host.removedChat(state),
    binding: state => host.restoreProjectBinding(state),
    sameProject: (left, right) => host.sameProject(left, right),
    workspaceRoot,
    remember: state => host.rememberAgent(state),
    open: (state, background) => host.openSidebarAgent(state, background),
    openConductor: root => host.openConductor(root),
    draft: () => createDraftChatState(host.newChatPreferences()),
    closeRestoredTabs: async state => {
      const restored = host.tabs.restoredTabsOf(state);
      if (restored.length) await vscode.window.tabGroups.close(restored, true);
    },
    close: managed => managed.panel.dispose(),
    reveal: managed => managed.panel.reveal(undefined, false),
    retitle: (managed, title) => { managed.panel.title = title; },
    render: async (managed, role) => { managed.panel.webview.html = await host.templates.render(managed.panel.webview, "chat.html", { initialRole: role }); },
    busy: managed => host.panelActivity(managed),
    loading: managed => host.tabLoading(managed),
    setTabRole: (managed, role) => host.setTabRole(managed, role),
    designation: {
      command: async root => { const connection = await host.connectRuntime(root); return connection.available ? ledgerCommand(connection.client) : undefined; },
      kept: () => host.context.workspaceState
    },
    sessionModel: async (root, agentId) => {
      const connection = await host.connectRuntime(root).catch(() => ({ available: false as const }));
      return connection.available ? connection.client.listSessions().then(list => list.find(session => session.agentId === agentId)?.model, () => undefined) : undefined;
    },
    sessionExists: async (root, agentId) => {
      const connection = await host.connectRuntime(root).catch(() => ({ available: false as const }));
      return connection.available ? connection.client.listSessions().then(list => list.some(session => session.agentId === agentId), () => undefined) : undefined;
    },
    flows: root => {
      // The owner window's flow records of the project: its live store once open, else the saved global state.
      if (host.centers.current) return host.centers.current.flowRecords(root);
      const saved = host.context.globalState?.get<Record<string, readonly ConversationFlow[]>>("agentFactory.controlCenter.messageFlows")?.[root];
      return Array.isArray(saved) ? saved : [];
    },
    showDemoted: (root, ids, title) => host.controlCenterWindows().showDemotedConductors(root, ids, title),
    renameFlow: (root, chatId, title, role) => host.centers.current?.renameFlowChat(root, chatId, title, role),
    active: () => host.findActivePanel(),
    isActive: managed => managed.panel.active,
    setContext: (key, value) => { void vscode.commands?.executeCommand("setContext", key, value); },
    inform: text => Promise.resolve(vscode.window.showInformationMessage(text)),
    changed: () => host.notifyAgents(),
    started: () => { host.startupHandled = true; },
    disposed: () => host.disposed
  });
}

/** The owners' models and the owner window's marks of each conductor chat (modules/owners session-models.ts). */
export function ownerModels(host: FeaturesHost): OwnerModels<ManagedPanel> {
  return new OwnerModels<ManagedPanel>({
    panels: () => host.panels.values(),
    savedAgents: () => host.savedAgents(),
    binding: state => host.restoreProjectBinding(state),
    removed: state => host.removedChat(state),
    conductor: state => host.conductors.flowSessionRole(state) === "conductor",
    remember: state => host.rememberAgent(state),
    post: (managed, message) => host.post(managed.panel, message),
    center: () => host.controlCenterWindows(),
    reservations: managed => host.owners.reservations(managed),
    compacting: managed => host.ownerSessions.compacting(managed),
    providerModels: () => host.providers.providerModels(),
    providerOf: model => modelProvider(model),
    detected: provider => isProviderDetected(provider as Parameters<typeof isProviderDetected>[0]),
    exhausted: root => host.composerSettings.exhausted(root),
    push: (root, key, value) => { void host.composerSettings.push(root, key, value); }
  });
}

/** A conductor chat's owner sessions: tabs, add, close, reset, compact and the owner window's requests (modules/owners session-actions.ts). */
export function ownerSessions(host: FeaturesHost): OwnerSessionActions<ManagedPanel> {
  return new OwnerSessionActions<ManagedPanel>({
    panels: () => host.panels.values(),
    savedAgents: () => host.savedAgents(),
    binding: state => host.restoreProjectBinding(state),
    removed: state => host.removedChat(state),
    deleting: panelId => host.deletingPanels.has(panelId),
    open: (state, background) => host.openSidebarAgent(state, background),
    conductor: state => host.conductors.flowSessionRole(state) === "conductor",
    center: () => host.controlCenterWindows(),
    dispatch: (managed, message) => host.handleMessage(managed, message),
    // The replies are protocol HostMessage members of the same shape.
    post: (managed, message) => host.post(managed.panel, message as HostMessage),
    reveal: managed => managed.panel.reveal(undefined, false),
    ensureController: managed => host.ensureController(managed),
    remember: state => host.rememberAgent(state),
    conversationOf: async (managed, agentId) => {
      const connection = await host.connectPanelRuntime(managed);
      return connection.available ? await connection.client.sessionConversationId?.(agentId).catch(() => undefined) : undefined;
    },
    rescope: async (managed, before, after) => { await host.chatQueue.outbox(managed)?.rescope(before, after); },
    cancelQuery: (managed, messageId) => host.chatQueue.cancelQuery(managed, messageId),
    setModel: (managed, request) => host.ownerModels.setOwnerModel(managed, request.agentId, request.role ?? "owner", request.model, request.reasoningEffort),
    requestRoom: managed => host.owners.requestRoom(managed),
    confirm: (text, detail, ...actions) => Promise.resolve(vscode.window.showWarningMessage(text, { modal: true, detail }, ...actions)),
    pick: async (placeHolder, items) => (await vscode.window.showQuickPick(items.map(item => ({ label: item.label, description: item.description, item })), { placeHolder }))?.item.value,
    // A detached owner keeps its session: its single chat opens on it, with the model it ran on (사용자님 2026-12-05).
    openSingle: (projectRoot, agentId, title, model) => host.openSidebarAgent({ ...createDraftChatState(host.newChatPreferences("main")), agentId, role: "main",
      projectRoot, title, ...(model?.model ? { model: model.model } : {}), ...(model?.reasoningEffort ? { reasoning: model.reasoningEffort } : {}) }),
    restoreHistory: async managed => {
      const connection = await host.connectPanelRuntime(managed);
      if (connection.available) await host.restoreConversationHistory(managed, connection.client);
    },
    sessionRuns: async (managed, agentId) => {
      const connection = await host.connectPanelRuntime(managed);
      if (!connection.available || !connection.client.history) return [];
      return [...new Set((await connection.client.history(agentId, { limit: 200 })).messages.map(message => message.runId))];
    },
    closePanel: managed => managed.panel.dispose()
  });
}

/** A chat's helper list, reports, delegated work and task stop or delete (modules/helpers host.ts). */
export function helpers(host: FeaturesHost): HelpersHost<ManagedPanel, AgentRuntimeClient> {
  return new HelpersHost<ManagedPanel, AgentRuntimeClient>({
    panels: () => host.panels.values(),
    // The replies are protocol HostMessage members of the same shape; the module does not import the protocol.
    post: (managed, message) => host.post(managed.panel, message as HostMessage),
    internalSession: (agentId, known) => isInternalMainSession(agentId, known),
    sendList: managed => host.sendAgentList(managed),
    scheduleList: (managed, immediate) => host.scheduleAgentList(managed, immediate),
    connect: managed => host.connectPanelRuntime(managed),
    connectProject: root => host.connectRuntime(root),
    sameProject: (left, right) => host.sameProject(left, right),
    historyRevision: state => host.historyRevision(state),
    invalidateHistory: state => host.invalidateProjectHistory(state),
    identity: state => host.agentIdentity(state),
    visible: managed => managed.panel.visible,
    loading: managed => host.tabLoading(managed),
    refreshLoading: managed => host.refreshTabLoading(managed),
    changed: () => host.notifyAgents(),
    quotaHandoff: (managed, flow) => host.sessions.quotaHandoff(managed, flow),
    providerSwitch: managed => host.sessions.providerSwitch(managed, { model: managed.state.model, reasoningEffort: managed.state.reasoning }),
    reservationStarts: (root, outcome) => host.owners.reservationOutcome(root, outcome),
    notifyHelper: (managed, change) => host.general.notifyHelper(managed, change.kind, change.helper)
  });
}

/** The chat list, project bindings and chat deletion (modules/chat-panels); its ports read the manager when called. */
export function chatPanels(host: FeaturesHost): ChatPanelsHost<ManagedPanel> {
  return new ChatPanelsHost<ManagedPanel>({
    store: () => host.context.workspaceState,
    workspaceRoots: () => (vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath),
    panels: () => host.panels.values(),
    connect: projectRoot => host.connectRuntime(projectRoot),
    connectPanel: panel => host.connectPanelRuntime(panel),
    running: panel => host.tabLoading(panel),
    busy: panel => host.panelActivity(panel),
    listed: state => !host.isConductorChat(state) || host.conductors.enabled(state.projectRoot),
    pinned: state => host.isConductorChat(state),
    internalSession: (agentId, known) => isInternalMainSession(agentId, known),
    agentDeleted: (client, state) => { host.helpers.forget(client as AgentRuntimeClient); host.invalidateProjectHistory(state); },
    projectTasksChanged: async selected => {
      // After a chat is deleted with its tasks, its project's open chats show the remaining tasks.
      const connection = await host.connectRuntime(selected.projectRoot);
      if (!connection.available || !connection.client.listProjectTasks) return;
      const entries = await connection.client.listProjectTasks();
      for (const panel of host.panels.values()) {
        if (!panel.disposed && host.sameProject(panel.state, selected)) await host.post(panel.panel, { type: "project.tasks", entries });
      }
    },
    // The replies are protocol HostMessage members of the same shape; the module does not import the protocol.
    post: (panel, message) => host.post(panel.panel, message as HostMessage)
  });
}

/** Conversation history pages of a chat across its sessions (modules/timeline); its ports read the manager when called. */
export function timeline(host: FeaturesHost): TimelineHost<ManagedPanel> {
  return new TimelineHost<ManagedPanel>({
    connect: async panel => {
      const connection = await host.connectPanelRuntime(panel);
      return connection.available ? { available: true, client: connection.client } : { available: false };
    },
    // The replies are protocol HostMessage members of the same shape; the module does not import the protocol.
    post: (panel, message) => host.post(panel.panel, message as HostMessage)
  });
}

/** The Human's answers and approvals of decisions (modules/decisions); its ports read the manager when called. */
export function decisions(host: FeaturesHost): DecisionsHost<ManagedPanel, AgentRuntimeClient> {
  return new DecisionsHost<ManagedPanel, AgentRuntimeClient>({
    post: (panel, message) => host.post(panel.panel, message as HostMessage),
    approvalExecution: managed => ({
      ...((managed.state.role ?? "main") === "main" && (!managed.state.agentId || managed.executionModeExplicit) ? { executionMode: managed.executionMode ?? host.defaultExecutionMode() } : {}),
      ...(managed.state.verifiedWorkRunId ? { verifiedWorkRunId: managed.state.verifiedWorkRunId } : {})
    }),
    connect: async panel => {
      const connection = await host.connectPanelRuntime(panel);
      return connection.available ? { available: true, client: connection.client } : { available: false };
    },
    childSessions: (client, agentId) => host.helpers.childSessions(client, agentId) as ReturnType<AgentRuntimeClient["listChildSessions"]>,
    historyRevision: panel => host.historyRevision(panel.state),
    identity: panel => host.agentIdentity(panel.state)
  });
}

/** The periodic documents check: the plugin's schedule, due rule, request text and records (unit E10, K26). */
export function docsAudits(host: FeaturesHost): DocsAudit {
  return new DocsAudit({
    client: root => host.centers.client(root),
    kept: () => host.context.workspaceState,
    projects: () => [...host.savedAgents(), ...[...host.panels.values()].map(panel => panel.state)].flatMap(state => state.projectRoot ? [state.projectRoot] : []),
    documentsChanged: root => host.centers.current?.documentsChanged(root)
  });
}

export function tabs(host: FeaturesHost): ChatPanelTabs {
  return new ChatPanelTabs({
    viewType: () => host.viewType,
    layoutViewTypes: () => [host.viewType, CONTROL_CENTER_VIEW_TYPE],
    panels: () => host.panels.values(),
    disposed: panel => host.disposedPanels.has(panel),
    savedAgents: () => host.savedAgents()
  });
}

/** The sudo helper's challenges go to the chat whose running Main run asked, revealed when hidden. */
export function sudoBroker(host: FeaturesHost): SudoBroker {
  return new SudoBroker((runId, agentId) => {
    const active = host.findActivePanel();
    const managed = active && (active.state.role ?? "main") === "main" && active.controller?.running && active.controller.runId === runId && active.state.agentId === agentId ? active :
      [...host.panels.values()].find(candidate => (candidate.state.role ?? "main") === "main" && candidate.controller?.running && candidate.controller.runId === runId && candidate.state.agentId === agentId);
    const cwd = managed?.worktree?.workingDirectory ?? managed?.state.projectRoot ?? workspaceRoot();
    return managed && cwd ? { id: managed.state.panelId, cwd,
      post: (message: SudoBrokerTypes.SudoChallenge | { type: "sudo.closed" }) => {
        if (!managed.panel.visible) managed.panel.reveal(undefined, true);
        return host.post(managed.panel, message);
      } } : undefined;
  });
}

/** The plugin's composer settings and provider switch (refactoring unit E5). */
export function composerSettings(host: FeaturesHost): ComposerSettings {
  return new ComposerSettings({
    command: async projectRoot => {
      const connection = await host.connectRuntime(projectRoot).catch(() => undefined);
      return connection?.available && connection.client.settingsCommand ? args => connection.client.settingsCommand!(args) : undefined;
    },
    catalog: () => modelSelectionCatalog(),
    former: projectRoot => ({ roleDefaults: readAgentDefaults(host.context.globalState, host.context.workspaceState).project as RoleDefaults,
      sessionModels: Object.assign({}, ...host.savedAgents().filter(state => state.projectRoot === projectRoot).map(state => state.sessionModels ?? {})),
      workIsolation: host.workUnits.workIsolation(), sessionWorkIsolation: host.workUnits.sessionWorkIsolation(), accountUsage: host.usage.accountUsage() }),
    log: (event, fields) => hostLog.info(event, fields)
  });
}

/** Provider detection, setup and models for the chats and settings screens. */
export function providers(host: FeaturesHost): ProviderHub {
  return new ProviderHub({ context: host.context, panels: () => host.configurationPanels(), post: (panel, message) => host.post(panel, message),
    broadcast: async message => { await host.broadcast(message); await Promise.all([...host.settingsPanels.values()].map(target => host.post(target.panel, message))); },
    connectPanelRuntime: managed => host.connectPanelRuntime(managed), effectiveModel: managed => host.effectiveModel(managed),
    fallbacks: async managed => {
      const fallbacks = (await host.composerSettings.switchState(managed.state.projectRoot)).fallbacks;
      const roleFallback = await host.composerSettings.roleFallback(managed.state.projectRoot);
      return { fallbacks, ...(roleFallback ? { roleFallback } : {}) };
    } });
}

/** The debug bridge's view of the chats (infrastructure/vscode/debug chat-debug-host.ts). */
export function debugHost(host: FeaturesHost): DebugBridgeHost {
  const live = (panelId: string) => { const managed = host.panels.get(panelId); return managed && !managed.disposed ? managed : undefined; };
  return chatDebugHost({
    chats: async () => (await host.sidebarAgents()).map(({ state }) => state),
    savedChats: () => host.savedAgents(),
    panel: live,
    livePanels: () => host.panels.values(),
    busy: managed => host.panelActivity(managed),
    chatTabs: title => host.tabs.chatTabs(title),
    openChat: state => host.openSidebarAgent(state),
    post: (managed, message) => host.post(managed.panel, message),
    dispatch: (managed, message) => host.dispatchMessage(managed, message),
    controlCenterPost: (targetId, message) => host.controlCenterWindows().debugPost(targetId, message),
    controlCenterTarget: (projectRoot, view, interactive) => {
      const windows = host.controlCenterWindows();
      windows.debugTap = { report: (target, message) => host.debugTap?.report(target, message) };
      return windows.debugTarget(projectRoot, view, interactive);
    },
    resetObservations: root => host.controlCenterWindows().resetObservations(root, true),
    connectPanel: managed => host.connectPanelRuntime(managed),
    connect: root => host.connectRuntime(root),
    delegation: (state, since) => host.helpers.delegationState(state, since),
    simulateExhausted: providers => host.composerSettings.simulate(providers),
    settled: () => host.chatPanels.chats.settled(),
    forgetProject: (root, ids, saved) => host.chatPanels.chats.forgetProject(root, ids, saved),
    newChat: root => host.createDraftChat(root, true, vscode.ViewColumn.One),
    forgetRuntime: (connection, root) => {
      host.helpers.forget(connection.client);
      host.invalidateProjectHistory({ projectRoot: root } as ChatPanelState);
      host.notifyAgents();
    },
    extensionPath: () => host.context.extensionUri.fsPath,
    developmentMode: () => host.context.extensionMode === vscode.ExtensionMode.Development
  });
}
