/**
 * The chat panel manager: chat panel lifecycle (open, revive, attach, dispose), the tab icons, the agent settings it
 * converts with the configuration core, and the wiring of the chat features (refactoring unit 30 lane 3). Feature logic
 * lives in modules/* (conductor chats, owners, helpers, chat queue, …) and in this folder's parts: features.ts (the
 * feature ports), control-center.ts (the owner window and its work chat), messages.ts (the webview message switch),
 * initialize.ts (a loaded view's host.initialize) and ../sessions.ts (controllers, sends and conversation transitions).
 */
import type * as AgentClientTypes from "../../../agent-factory/runtime/client/agent-client";
import type * as MessagesTypes from "../../../../protocol/messages";
import type { AgentDefaults } from "../../../../core/config/agent-settings";
import { AGENT_ROLES, directProfileModel, effectiveResolver, semanticProfileModels } from "../../../../core/config/agent-settings";
import type { BackgroundOutcome } from "../../../../modules/helpers";
import { restoredControlCenterRoot, restoredControlCenterView, type ControlCenterWindows } from "../../windows/control-center-window";
import type { EmbeddedChatSurface } from "../embedded-chat-surface";
import { readAgentDefaults, ensureAgentPresets, watchAgentSets } from "../../settings/agent-settings-store";
import { localize, describeLocalizedMessage } from "../../../../common/localization";
import { stat } from "node:fs/promises";
import { NoteStore } from "../../settings/note-store";
import { NoteBroker } from "../../brokers/note-broker";
import { NoteAttachmentStore } from "../../attachments/note-attachment-store";
import { PromptShortcutStore } from "../../settings/prompt-shortcut-store";
import { shouldShowTabLoading } from "./running-title";
import { idleTabIcon, prepareTabIcons, resolveTabIcon, tabAttention, type TabIconSet } from "./tab-icons";
import * as vscode from "vscode";
import type { StatusItemId } from "../../../../core/config/types";
import { resolvePerformerStatusItems } from "../../../../core/config/resolver";
import { restoreChatState, type ChatPanelState, type ComposerPreferences, type SidebarAgent } from "../../../../modules/chat-panels/index";
import type { HostMessage, VariablesSection } from "../../../../protocol/messages";
import type { ChatTemplateRenderer } from "./chat-template-renderer";
import type { AgentRuntimeClient } from "../../../agent-factory/runtime/client/agent-client";
import { modelSelectionCatalog } from "../../../agent-factory/providers/models/model-catalog";
import { maestroForProvider } from "../../../agent-factory/providers/models/maestro-selection";
import type { RoleDefaults } from "../../../../modules/composer-settings/index";
import { UserShellRunner } from "../user-shell";
import { SecretBroker } from "../../brokers/secret-broker";
import { SecretManagerWindow } from "../../windows/secret-manager";
import type { ManagedPanel, PostMessage, RuntimeConnection } from "./managed-panel";
import type { DebugBridgeHost, DebugTap } from "../../debug/debug-bridge";
import { modelProvider } from "./managed-panel";
import { diagnostics } from "../../../../common/diagnostics";
import type { AgentModelSetting } from "../../../../common/types/agent-models";
import { ChatAttachments, assertAttachmentScopeId, uniqueUris } from "../chat-attachments";
import { ChatDeploy } from "../chat-deploy";
import { ChatBots } from "../../bots/chat-bots";
import { DesktopBotHost } from "../../bots/desktop-bot-host";
import { AccountUsageStore } from "../account-usage";
import { TestEnvironmentHub } from "../test-environment-hub";
import type { ProviderHub } from "../provider-hub";
import { showPanelLoading } from "../../webview-loading";
import { ChatCenters } from "./control-center";
import { ChatMessages } from "./messages";
import { ChatViews } from "./initialize";
import { PanelSessions } from "../sessions";
import { PanelOpening } from "../panel-opening";
import * as features from "./features";
import type { PanelHost } from "./panel-host";
import { executionModeForPermission } from "../../../../common/permission-modes";
import { defaultPermissionMode } from "../permissions/permission-mode";
export { deployStatusRetryable } from "../chat-deploy";

const hostLog = diagnostics("host.chat");
const COMPOSER_PREFERENCES_KEY = "agentFactory.mainChat.composerPreferences";
export type { SidebarAgent } from "../../../../modules/chat-panels/index";

/** Every chat panel of this window, the features wired to them and the agent settings they share. */
export class ChatPanelManager implements vscode.Disposable, PanelHost {
  public readonly attachments: ChatAttachments;
  public readonly deploy: ChatDeploy;
  public readonly bots: ChatBots;
  /** The one desktop bot on the user's PC; chats link to it from their webviews. */
  public readonly desktopBot: DesktopBotHost;
  public readonly usage: AccountUsageStore;
  public readonly testEnvironment: TestEnvironmentHub;
  /** The plugin's composer settings and provider switch (refactoring unit E5). */
  public readonly composerSettings = features.composerSettings(this);
  public readonly providers: ProviderHub;
  public readonly chatQueue = features.chatQueue(this);
  public readonly general = features.generalSettings(this);
  public readonly links = features.links(this);
  public readonly workUnits = features.workUnits(this);
  public readonly owners = features.ownerRoom(this);
  public readonly conductors = features.conductors(this);
  public readonly ownerModels = features.ownerModels(this);
  public readonly ownerSessions = features.ownerSessions(this);
  public readonly helpers = features.helpers(this);
  public readonly docsAudits = features.docsAudits(this);
  /** The owner window, its work chat and request tracking. */
  public readonly centers = new ChatCenters(this);
  /** Controllers, sends, conversation transitions and child chats. */
  public readonly sessions = new PanelSessions(this);
  /** A loaded view's host.initialize, its theme, branch, helpers and the periodic documents check. */
  public readonly views = new ChatViews(this);
  /** The webview message switch. */
  public readonly messages = new ChatMessages(this);
  /** Opening, restoring and attaching chat panels. */
  public readonly opening = new PanelOpening(this);
  public readonly embeddedChats = new Map<string, EmbeddedChatSurface>();
  public startupHandled = false;
  public disposed = false;
  public readonly viewType = "agentFactory.mainChat";
  public noteStore?: NoteStore;
  public readonly noteBroker = new NoteBroker(
    () => this.noteStore ??= new NoteStore(this.context.globalState, this.context.workspaceState),
    () => new NoteAttachmentStore(this.context.globalStorageUri.fsPath));
  private promptShortcutStore?: PromptShortcutStore;
  public readonly disposedPanels = new WeakSet<vscode.WebviewPanel>();
  public readonly panels = new Map<string, ManagedPanel>();
  /** UI configuration projections only; never registered as chats, sessions or runtime Agents. */
  public readonly settingsPanels = new Map<vscode.WebviewPanel, ManagedPanel>();
  /** Development host only: the chat test bridge observing panel traffic. */
  public debugTap: DebugTap | undefined;
  public activePanelId: string | undefined;
  private tabIcons: TabIconSet | undefined;
  private tabIconPreparation: Promise<void> | undefined;
  private taskHistoryRevision = 0;
  private readonly projectHistoryRevisions = new Map<string, number>();
  /** The chat list, project bindings and chat deletion (modules/chat-panels); its ports read this manager when called. */
  public readonly chatPanels = features.chatPanels(this);
  /** Conversation history pages of a chat across its sessions (modules/timeline); its ports read this manager when called. */
  public readonly timeline = features.timeline(this);
  /** The Human's answers and approvals of decisions (modules/decisions); its ports read this manager when called. */
  public readonly decisions = features.decisions(this);
  public readonly deletingPanels = this.chatPanels.chats.deletingPanels;
  public readonly deletedPanels = this.chatPanels.chats.deletedPanels;
  public readonly tabs = features.tabs(this);
  public readonly secretBroker = new SecretBroker(() => this.context.secrets, () => this.context.workspaceState,
    (names, executable) => hostLog.info("secret.use", { names, executable }));
  /** Composer shell mode: the Human's own commands, run by the host per chat panel. */
  public readonly userShell = new UserShellRunner();
  public readonly sudoBroker = features.sudoBroker(this);

  public onAgentsChanged(listener: () => void): vscode.Disposable {
    return this.chatPanels.chats.onAgentsChanged(listener);
  }

  public notifyAgents(): void {
    this.chatPanels.chats.notifyAgents();
  }

  public async connectPanelRuntime(managed: ManagedPanel): Promise<RuntimeConnection> {
    // A live conversation keeps its original project's runtime even if the
    // workspace's first folder changes or the discovery cache expires.
    return managed.runtimeClient ? { available: true, client: managed.runtimeClient, projectRoot: managed.state.projectRoot } : this.connectRuntime(managed.state.projectRoot);
  }

  public restoreProjectBinding(state: ChatPanelState): ChatPanelState {
    return this.chatPanels.binding.restore(state);
  }

  public sameProject(left: ChatPanelState, right: ChatPanelState): boolean {
    return this.chatPanels.chats.sameProject(left, right);
  }

  public agentIdentity(state: ChatPanelState): string {
    return this.chatPanels.chats.agentIdentity(state);
  }

  public historyRevision(state: ChatPanelState): number {
    return state.projectRoot ? this.projectHistoryRevisions.get(state.projectRoot) ?? 0 : this.taskHistoryRevision;
  }

  public invalidateProjectHistory(state: ChatPanelState): void {
    if (state.projectRoot) this.projectHistoryRevisions.set(state.projectRoot, this.historyRevision(state) + 1);
    else this.taskHistoryRevision++;
  }

  /** Whether this Main chat is its project's conductor chat, whose name is fixed (modules/conductor chats.ts). */
  public isConductorChat(state: ChatPanelState): boolean {
    return this.conductors.isConductorChat(state);
  }

  /** ON or OFF as the plugin records it; existing projects retain their designated conductor; new projects start OFF. */
  public conductorEnabled(projectRoot?: string): boolean {
    return this.conductors.enabled(projectRoot);
  }

  public toggleConductor(): Promise<void> {
    return this.setConductorEnabled();
  }

  public setConductorEnabled(enabled?: boolean, projectRoot?: string): Promise<void> {
    return this.conductors.setEnabled(enabled, projectRoot);
  }

  /** Startup repair of the one-conductor rule for the workspace's project (`conductor-recover`, unit E8). */
  public repairConductorChats(projectRoot?: string, retry?: number): Promise<void> {
    return this.conductors.repair(projectRoot, retry);
  }


  public savedAgents(): ChatPanelState[] {
    return this.chatPanels.chats.savedAgents();
  }

  public removedChat(state: ChatPanelState): boolean {
    return this.chatPanels.chats.removedChat(state);
  }

  /** Work in flight that deleting or resetting the chat must not cut off. */
  public panelActivity(panel: ManagedPanel): boolean {
    return Boolean(this.tabLoading(panel) || panel.controller?.queueLength || panel.pendingMessageIds?.size ||
      panel.controllerInitialization || panel.sessionTransition || panel.backgroundContinuation || panel.queueResumeInFlight);
  }

  public previewSidebarAgentDeletion(state: ChatPanelState): Promise<number | undefined> {
    return this.chatPanels.previewDeletion(state);
  }

  public deleteSidebarAgent(state: ChatPanelState, options: { readonly withTasks?: boolean } = {}): Promise<readonly string[]> {
    return this.chatPanels.delete(state, options);
  }

  public rememberAgent(state: ChatPanelState): Promise<void> {
    if (state.projectRoot && state.agentId) this.conductors.designations.bind(state.projectRoot, state.panelId, state.agentId);
    return this.chatPanels.chats.rememberAgent(state);
  }

  public sidebarAgents(): Promise<SidebarAgent[]> {
    return this.chatPanels.sidebarAgents();
  }

  /** A project of an open chat: account windows are kept per runtime home, so any connected project takes them. */
  private anyProjectRoot(): string | undefined {
    for (const panel of this.panels.values()) if (!panel.disposed && panel.state.projectRoot) return panel.state.projectRoot;
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  }

  /** The debug bridge's view of the chats (infrastructure/vscode/debug chat-debug-host.ts). */
  public debugHost(): DebugBridgeHost {
    return features.debugHost(this);
  }

  /**
   * The Variables window: prompt shortcuts and this workspace's secure keys. Without a section it opens the tab last viewed.
   */
  public openSecretManager(section?: VariablesSection): Promise<void> {
    return SecretManagerWindow.open(this.context.extensionUri, this.secretBroker, this.promptShortcuts(), section);
  }

  /**
   * The one prompt shortcut store of this extension host, shared by every chat and the Variables window. Each save or
   * delete, wherever it came from, refreshes the "/" list of every open chat.
   */
  public promptShortcuts(): PromptShortcutStore {
    if (this.promptShortcutStore) return this.promptShortcutStore;
    const store = new PromptShortcutStore(this.context.globalState);
    store.onDidChange(shortcuts => {
      for (const panel of this.panels.values()) if (!panel.disposed) void this.post(panel.panel, { type: "promptShortcuts.result", shortcuts }).catch(() => undefined);
    });
    return this.promptShortcutStore = store;
  }

  public async openControlCenter(state?: ChatPanelState, selection?: { workflowId: string; taskId: string }): Promise<void> {
    const selected = state ?? this.findActivePanel()?.state;
    const root = selected?.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) throw new Error(localize("ui.no.workspace"));
    await this.controlCenterWindows().open(root, selection, selection ? "performers" : "home");
  }

  /** Rebind a control center tab VS Code restored; an unknown or missing project closes it instead of guessing. */
  public async reviveControlCenter(panel: vscode.WebviewPanel, serializedState: unknown): Promise<void> {
    // A restored tab shows the loading screen before the project check and template read.
    showPanelLoading(panel);
    const root = restoredControlCenterRoot(serializedState, (vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath));
    const exists = root ? await stat(root).then(value => value.isDirectory(), () => false) : false;
    if (!root || !exists) { panel.dispose(); return; }
    await this.controlCenterWindows().revive(root, panel, restoredControlCenterView(serializedState));
  }

  public constructor(
    public readonly context: vscode.ExtensionContext,
    public readonly templates: ChatTemplateRenderer,
    public readonly statusItems: () => readonly StatusItemId[],
    public readonly connectRuntime: (projectRoot?: string) => Promise<RuntimeConnection>
  ) {
    const post: PostMessage = (panel, message) => this.post(panel, message);
    const panels = () => this.panels.values();
    this.attachments = new ChatAttachments(context, post);
    this.deploy = new ChatDeploy(post);
    this.bots = new ChatBots(context, () => this.configurationPanels(), post);
    this.desktopBot = new DesktopBotHost(context, panels, post,
      (event, detail) => hostLog.info(event, detail));
    this.usage = new AccountUsageStore(context, () => this.configurationPanels(), post,
      accounts => void this.composerSettings.recordAccounts(this.anyProjectRoot(), accounts));
    this.providers = features.providers(this);
    this.testEnvironment = new TestEnvironmentHub({ post, runtime: managed => this.connectPanelRuntime(managed) });
    const listener = vscode.workspace.onDidChangeConfiguration?.(event => {
      if (event.affectsConfiguration("agentFactory.agents")) {
        for (const managed of this.configurationPanels()) void this.refreshAgentDefaults(managed);
      }
    });
    if (listener) this.context.subscriptions.push(listener);
    const setsListener = watchAgentSets(context, () => {
      for (const managed of this.configurationPanels()) void this.refreshAgentDefaults(managed).catch(cause => {
        void this.post(managed.panel, {type: "host.notice", level: "error", text: cause instanceof Error ? cause.message : String(cause)});
      });
    });
    if (setsListener) this.context.subscriptions.push(setsListener);
  }

  public refreshFactoryDependencies(): Promise<void> {
    return this.providers.publishSetupState();
  }

  /** Put Python, Git, Node.js and PyYAML into the recommended tools folder when they are missing. */
  public ensureManagedSoftware(): Promise<void> {
    return this.providers.ensureManagedSoftware();
  }

  public configurationPanels(): ManagedPanel[] { return [...this.panels.values(), ...this.settingsPanels.values()].filter(panel => !panel.disposed); }

  public controlSettingsContext(root: string, panel: vscode.WebviewPanel): ManagedPanel {
    return this.views.settingsContext(root, panel);
  }

  public initializeControlSettings(root: string, panel: vscode.WebviewPanel): Promise<void> {
    return this.views.initializeSettings(root, panel);
  }


  public dispose(): void {
    this.disposed = true;
    this.conductors.dispose();
    this.views.dispose();
    this.userShell.dispose();
    this.sudoBroker.dispose();
    this.secretBroker.dispose();
    this.noteBroker.dispose();
    this.centers.current?.dispose();
    this.providers.dispose();
    for (const managed of this.panels.values()) {
      managed.disposed = true;
      this.disposedPanels.add(managed.panel);
      if (managed.agentRefreshTimer) clearTimeout(managed.agentRefreshTimer);
      managed.lunaBot?.dispose();
      for (const subscription of managed.subscriptions) {
        subscription.dispose();
      }
      managed.panel.dispose();
    }
    this.panels.clear();
  }

  public tabIcon(name: string): vscode.Uri | { light: vscode.Uri; dark: vscode.Uri } {
    this.tabIconPreparation ??= prepareTabIcons(this.context.extensionUri, this.context.globalStorageUri).then(icons => {
      this.tabIcons = icons;
      for (const managed of this.panels.values()) {
        if (!managed.disposed && !this.tabLoading(managed)) managed.panel.iconPath = this.tabIcon(idleTabIcon(managed.state.role, managed.tabRole, tabAttention(managed)));
      }
    }).catch(() => undefined);
    return resolveTabIcon(this.tabIcons ?? { root: vscode.Uri.joinPath(this.context.extensionUri, "static", "images"), files: {} }, name);
  }

  public setTabRole(managed: ManagedPanel, role: "conductor" | "performer"): void {
    managed.tabRole = role;
    // A running tab keeps its loading frames; the idle icon follows the role once the run ends.
    if (!managed.disposed && !this.tabLoading(managed)) managed.panel.iconPath = this.tabIcon(idleTabIcon(managed.state.role, role, tabAttention(managed)));
  }

  public setTabAsking(managed: ManagedPanel, asking: boolean): void {
    if (managed.tabAsking === asking) return;
    managed.tabAsking = asking;
    this.setTabRole(managed, managed.tabRole ?? (this.isConductorChat(managed.state) ? "conductor" : "performer"));
  }

  public markTabSeen(managed: ManagedPanel): void {
    if (!managed.tabUnseen) return;
    managed.tabUnseen = false;
    this.setTabRole(managed, managed.tabRole ?? (this.isConductorChat(managed.state) ? "conductor" : "performer"));
  }

  public tabLoading(managed: ManagedPanel): boolean {
    // The conductor's tab spins while the plugin decides where a message goes (unit E8).
    if ((managed.state.role ?? "main") === "main" && managed.tabRole === "conductor") return managed.controller?.routing === true;
    return shouldShowTabLoading(managed.controller?.running === true, managed.activeChildRuns);
  }

  public refreshTabLoading(managed: ManagedPanel): void {
    const loading = this.tabLoading(managed);
    // A run that ends while another tab is active leaves the unseen dot until this tab is shown. A conductor tab's
    // loading is its routing, not an answer.
    if (managed.tabWasLoading && !loading && !managed.panel.active && managed.tabRole !== "conductor") managed.tabUnseen = true;
    managed.tabWasLoading = loading;
    managed.runningTitle?.setRunning(loading);
  }

  public openSidebarAgent(state: ChatPanelState, background = false): Promise<void> {
    return this.opening.openSidebarAgent(state, background);
  }

  public renameSidebarAgent(state: ChatPanelState, title: string): Promise<void> {
    return this.opening.renameSidebarAgent(state, title);
  }

  public openStartup(): Promise<void> {
    return this.opening.openStartup();
  }

  public resumePendingQueues(): Promise<void> {
    return this.opening.resumePendingQueues();
  }

  /** A live panel already bound to the same chat: the same panel ID, or the same Agent in the same project. */
  public liveDuplicate(state: ChatPanelState, panel?: vscode.WebviewPanel): ManagedPanel | undefined {
    return this.opening.liveDuplicate(state, panel);
  }

  /** Both + buttons always create a new soloist chat. */
  public openDraft(): Promise<void> {
    return this.opening.openDraft();
  }

  /** The conductor opened: the recorded one, or a new chat when the project has none. */
  public openConductor(projectRoot: string): Promise<void> {
    return this.createDraftChat(projectRoot, true);
  }

  public createDraftChat(projectRoot: string | undefined, designateConductor = false, column = vscode.ViewColumn.Active): Promise<void> {
    return this.opening.createDraftChat(projectRoot, designateConductor, column);
  }

  public revive(panel: vscode.WebviewPanel, serializedState: unknown): Promise<void> {
    return this.opening.revive(panel, serializedState);
  }

  public requestResume(): Promise<void> {
    return this.opening.requestResume();
  }

  public renameActive(): Promise<void> {
    return this.opening.renameActive();
  }

  public clearActiveConversation(): Promise<void> {
    return this.opening.clearActiveConversation();
  }

  public attach(panel: vscode.WebviewPanel, state: ChatPanelState, runtimeClient?: AgentRuntimeClient): Promise<void> {
    return this.opening.attach(panel, state, runtimeClient);
  }

  public ensureSudoBroker(managed: ManagedPanel): Promise<void> {
    return this.views.ensureSudoBroker(managed);
  }

  public dispatchMessage(managed: ManagedPanel, rawMessage: unknown): Promise<void> {
    return this.messages.dispatch(managed, rawMessage);
  }

  public handleMessage(managed: ManagedPanel, rawMessage: unknown): Promise<void> {
    return this.messages.handle(managed, rawMessage);
  }


  public defaultExecutionMode(): AgentClientTypes.ExecutionMode {
    // The sandbox ceiling of the default permission mode (design-main-chat 26.2); the plugin narrows it per mode.
    return executionModeForPermission(defaultPermissionMode());
  }

  public async broadcast(message: HostMessage): Promise<void> {
    await Promise.all([...this.panels.values()].filter(managed => !managed.disposed).map(managed => this.post(managed.panel, message)));
  }

  public sendAgentList(managed: ManagedPanel): Promise<void> {
    return this.helpers.sendAgentList(managed);
  }

  public scheduleAgentList(managed: ManagedPanel, immediate = false): void {
    this.helpers.scheduleAgentList(managed, immediate);
  }

  /**
   * The plugin's background job answered (unit E7). Reports it put on a session's ledger are taken by the chat that
   * session belongs to, now when it is free, otherwise at its next refresh.
   */
  public backgroundOutcome(projectRoot: string, outcome: BackgroundOutcome): Promise<void> {
    return this.helpers.backgroundOutcome(projectRoot, outcome);
  }

  public openChildAgent(managed: ManagedPanel, agentId: string, runId?: string): Promise<void> {
    return this.sessions.openChildAgent(managed, agentId, runId);
  }

  public controlCenterWindows(): ControlCenterWindows {
    return this.centers.windows();
  }

  public ensureController(managed: ManagedPanel): Promise<void> {
    return this.sessions.ensureController(managed);
  }

  public reconnectController(managed: ManagedPanel): Promise<void> {
    return this.sessions.reconnectController(managed);
  }

  public sendChat(...args: Parameters<PanelSessions["sendChat"]>): Promise<void> {
    return this.sessions.sendChat(...args);
  }


  public effectiveModel(managed: ManagedPanel): string | undefined {
    return managed.state.model;
  }

  public async assertAgentSettingsCompatible(managed: ManagedPanel, settings: AgentDefaults, checkProvider = true): Promise<void> {
    if (!managed.state.agentId) return;
    const role = managed.state.role ?? "main";
    const next = settings[role];
    if (!next?.model && !next?.reasoningEffort) return;
    const connection = await this.connectPanelRuntime(managed);
    if (!connection.available) return;
    const resolved = await connection.client.capabilities(managed.state.agentId, managed.state.model).catch(() => undefined);
    if (!resolved) return;
    const capabilities = resolved.send;
    const lockedProvider = capabilities.sessionProvider;
    if (checkProvider && next.model && lockedProvider && modelProvider(next.model) !== lockedProvider) {
      throw new Error(localize("ui.model.provider.fixed"));
    }
    if (next.model && next.model !== managed.state.model && capabilities.model !== true) {
      throw new Error(localize("ui.model.change.unavailable.active.chat"));
    }
    if (next.reasoningEffort && next.reasoningEffort !== managed.state.reasoning && capabilities.reasoning !== true) {
      throw new Error(localize("ui.reasoning.change.unavailable.active.chat"));
    }
  }

  /** Maestro selected in a provider-bound chat keeps the chat's own model on that provider. */
  public async maestroForChat(managed: ManagedPanel, settings: AgentDefaults): Promise<AgentDefaults> {
    const role = managed.state.role ?? "main";
    const own = settings[role]?.model;
    if (!managed.state.agentId) return settings;
    const connection = await this.connectPanelRuntime(managed);
    if (!connection.available) return settings;
    const provider = (await connection.client.capabilities(managed.state.agentId, managed.state.model).catch(() => undefined))?.send.sessionProvider;
    if (!provider || (own && modelProvider(own) === provider)) return settings;
    const available = (await modelSelectionCatalog()).candidates.map(candidate => candidate.id);
    const current = { ...(managed.state.model ? { model: managed.state.model } : {}), ...(managed.state.reasoning ? { reasoningEffort: managed.state.reasoning } : {}) };
    return maestroForProvider(settings, role, provider, available, current);
  }

  public async refreshAgentDefaults(managed: ManagedPanel): Promise<void> {
    if (managed.disposed) return;
    await ensureAgentPresets(this.context.globalState, this.context.workspaceState, managed.state.panelId, this.agentSettingsFromState(managed.state));
    await this.post(managed.panel, { type: "agent.defaults", settings: readAgentDefaults(this.context.globalState, this.context.workspaceState, managed.state.panelId) });
    void this.composerSettings.pushRoleDefaults(managed.state.projectRoot ?? this.anyProjectRoot(),
      readAgentDefaults(this.context.globalState, this.context.workspaceState).project as RoleDefaults, AGENT_ROLES);
    if (this.settingsPanels.has(managed.panel)) return;
    const model = this.effectiveModel(managed);
    const connection = await this.connectPanelRuntime(managed);
    if (connection.available) {
      // The defaults were already saved and posted; a failed capability probe must not report them as failed.
      const capabilities = await connection.client.capabilities(managed.state.agentId, model).catch(() => undefined);
      if (capabilities && !managed.disposed && model === this.effectiveModel(managed)) await this.post(managed.panel, { type: "capabilities.updated", capabilities });
    }
  }

  public composerPreferences(): ComposerPreferences {
    const { agentPermissions } = restoreChatState(
      this.context.globalState.get(COMPOSER_PREFERENCES_KEY), {});
    // Model settings come from the selected defaults. Session identity and usage
    // restored from older preference snapshots must never enter a new draft.
    return { agentPermissions };
  }

  public newChatPreferences(role: "main" | "work" | "verification" = "main"): ComposerPreferences {
    const defaults = readAgentDefaults(this.context.globalState, this.context.workspaceState);
    const source = defaults.presets?.find(set => set.id === defaults.defaultSetId)?.settings ?? {};
    const own = source[role] ?? {};
    return {
      ...this.composerPreferences(),
      ...(own.model ? { model: own.model } : {}),
      ...(own.reasoningEffort ? { reasoning: own.reasoningEffort } : {}),
      fastMode: (own.model ? source.fastByRoleModel?.[role]?.[own.model] : undefined) ?? own.fast ?? false,
      agentFastModes: JSON.parse(JSON.stringify(source.fastByRoleModel ?? {})),
      agentSettingsScope: "chat",
      agentSettingsSet: "Chat",
      ...(role === "main" ? { agentModels: {
        direct: directProfileModel(source),
        ...semanticProfileModels(source),
        ...(source.work ? { work: { ...source.work } } : {}),
        ...(source.workLight || source.work ? { workLight: { ...(source.work ?? {}), ...(source.workLight ?? {}) } } : {}),
        ...(source.verification ? { verification: { ...source.verification } } : {}),
        ...restrictedProfileModels(source),
        ...(source.designer ? { designer: { ...source.designer } } : {}),
        // The chat keeps the set's effective Resolver: its explicit row, or the provider default.
        ...(effectiveResolver(source).setting ? { resolver: { ...effectiveResolver(source).setting } } : {})
      } } : {})
    };
  }

  public agentSettingsFromState(state: ChatPanelState): AgentDefaults {
    if ((state.role ?? "main") !== "main") return { [state.role!]: { model: state.model, reasoningEffort: state.reasoning } };
    return {
      main: { model: state.model, reasoningEffort: state.reasoning, fast: state.fastMode === true },
      direct: { ...state.agentModels?.direct },
      router: { ...state.agentModels?.router },
      work: { ...state.agentModels?.work },
      workLight: { ...state.agentModels?.workLight },
      verification: { ...state.agentModels?.verification },
      explore: { ...state.agentModels?.explore },
      scribe: { ...state.agentModels?.scribe },
      designer: { ...state.agentModels?.designer },
      resolver: { ...state.agentModels?.resolver },
      ...(state.agentFastModes ? {fastByRoleModel: state.agentFastModes} : {})
    };
  }

  public applyAgentSettings(state: ChatPanelState, settings: AgentDefaults, scope: "global" | "project" | "chat", name: string): ChatPanelState {
    const role = state.role ?? "main";
    const own = settings[role === "main" ? "main" : role] ?? {};
    return {
      ...state,
      ...(own.model ? {model: own.model} : {}),
      ...(own.reasoningEffort ? {reasoning: own.reasoningEffort} : {}),
      fastMode: (own.model ? settings.fastByRoleModel?.[role]?.[own.model] : undefined) ?? own.fast ?? false,
      agentFastModes: JSON.parse(JSON.stringify(settings.fastByRoleModel ?? {})),
      ...(role === "main" ? {agentModels: {
        direct: directProfileModel(settings),
        ...semanticProfileModels(settings),
        ...(settings.work ? {work: {...settings.work}} : {}),
        ...(settings.workLight || settings.work ? {workLight: {...(settings.work ?? {}), ...(settings.workLight ?? {})}} : {}),
        ...(settings.verification ? {verification: {...settings.verification}} : {}),
        ...restrictedProfileModels(settings),
        ...(settings.designer ? {designer: {...settings.designer}} : {})
      }} : {}),
      agentSettingsScope: scope,
      agentSettingsSet: name
    };
  }

  public async saveComposerPreferences(state: ChatPanelState): Promise<void> {
    // A child chat override must not replace the Main composer defaults.
    if (state.role && state.role !== "main") return;
    await this.context.globalState.update(COMPOSER_PREFERENCES_KEY, {
      agentPermissions: state.agentPermissions,
      agentFastModes: state.agentFastModes,
      businessMode: "normal",
      taskMode: "direct",
      fastMode: state.fastMode === true,
      goalMode: false,
      workLoopMode: false
    } satisfies ComposerPreferences);
  }

  /** Conversation history restore and its pages live in modules/timeline; the manager keeps this name for its callers. */
  public async restoreConversationHistory(managed: ManagedPanel, client: AgentClientTypes.AgentRuntimeClient, before?: string, session?: string): Promise<void> {
    return this.timeline.restore(managed, client, before, session);
  }

  private statusItemsWrite: Promise<void> = Promise.resolve();
  private pendingStatusWrites = 0;

  /** Detect provider CLIs again and bring every open chat up to date without a window reload. */
  public refreshProviders(): Promise<void> {
    return this.providers.refreshProviders();
  }

  /** Update Agent Factory plugins for all detected providers. */
  public updateProviderPluginsNow(version?: string): Promise<void> {
    return this.providers.updateProviderPluginsNow(version);
  }

  public async refreshBots(): Promise<void> {
    await this.bots.refreshBots();
    await this.desktopBot.refresh();
  }

  public async refreshStatusItems(): Promise<void> {
    if (this.pendingStatusWrites > 0) return;
    const items = this.statusItems();
    const performerItems = this.performerStatusItems();
    await Promise.all(this.configurationPanels().map(managed =>
      this.post(managed.panel, { type: "status.updated", items, performerItems })));
  }

  public performerStatusItems(): readonly StatusItemId[] {
    return resolvePerformerStatusItems(vscode.workspace?.getConfiguration?.("agentFactory.mainChat")?.get?.<readonly unknown[]>("performerStatusItems"));
  }

  public async saveStatusItems(
    panel: vscode.WebviewPanel,
    items: readonly StatusItemId[],
    setting: "statusItems" | "performerStatusItems" = "statusItems"
  ): Promise<void> {
    // Serialize rapid checkbox/drop changes so the last edit remains authoritative.
    this.pendingStatusWrites += 1;
    this.statusItemsWrite = this.statusItemsWrite.then(async () => {
      const target = vscode.workspace.workspaceFolders?.length
        ? vscode.ConfigurationTarget.Workspace
        : vscode.ConfigurationTarget.Global;
      try {
        await vscode.workspace.getConfiguration("agentFactory.mainChat").update(setting, items, target);
      } catch {
        await this.post(panel, { type: "host.notice", level: "warning", text: localize("ui.unable.to.save.status.bar.settings.reloading.the.saved.settings") });
      } finally {
        this.pendingStatusWrites -= 1;
        await this.refreshStatusItems();
      }
    }).catch(() => undefined);
    await this.statusItemsWrite;
  }

  public webviewOptions(panelId: string): vscode.WebviewPanelOptions & vscode.WebviewOptions {
    assertAttachmentScopeId(panelId, "panel");
    // Register the panel image tree before HTML loads. Changing Webview options
    // during image preparation can reload the document and discard live input.
    return {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: uniqueUris([
        ...this.templates.localResourceRoots,
        vscode.Uri.joinPath(this.attachments.storageRoot(), "chat-images", panelId)
      ])
    };
  }

  /** Main sessions one chat may run at once; Work/Verification chats keep one. */
  public concurrentSessions(): number {
    const value = vscode.workspace.getConfiguration("agentFactory").get<number>("chat.concurrentSessions", 2);
    return Number.isInteger(value) ? Math.min(4, Math.max(1, value)) : 2;
  }

  /** The chat's router setting, for a message sent without one. */
  public routerModel(state: ChatPanelState): AgentModelSetting | undefined {
    return semanticProfileModels(this.agentSettingsFromState(state)).router;
  }

  public async post(panel: vscode.WebviewPanel, message: HostMessage): Promise<void> {
    if (this.disposedPanels.has(panel)) return;
    // Only messages that carry the Human's own text need the secure-input masks.
    const masked = message.type === "host.initialize" || message.type === "chat.started" ||
      message.type === "conversation.history" || message.type === "conversation.read.result";
    const maskOwner = masked ? [...this.panels.values()].find(item => item.panel === panel) : undefined;
    if (maskOwner) {
      const ids = this.sessions.secureInputIds(maskOwner);
      if (message.type === "host.initialize") message = { ...message, secureMessageIds: ids };
      if (message.type === "chat.started" && ids.includes(message.id)) {
        if (message.submission?.runId) await this.sessions.rememberSecureInput(maskOwner, "history-user-" + message.submission.runId);
        message = { ...message, secureInput: true };
      }
      if ((message.type === "conversation.history" || message.type === "conversation.read.result") && message.history) {
        const runs = new Set(Object.values(this.chatQueue.outbox(maskOwner)?.entries() ?? {})
          .filter(entry => entry.request.secureInput || ids.includes(entry.request.id))
          .map(entry => entry.started?.submission?.runId).filter(Boolean));
        message = { ...message, history: { ...message.history, messages: message.history.messages.map(item =>
          item.type === "user" && (ids.includes(item.id) || runs.has(item.runId)) ? { ...item, secureInput: true } : item) } };
      }
    }
    if (this.disposedPanels.has(panel)) return;
    if (this.debugTap) this.debugTap.outbound([...this.panels.values()].find(managed => managed.panel === panel)?.state.panelId, message);
    const text = (message.type === "host.notice" || message.type === "run.progress")
      ? describeLocalizedMessage(message.text) : message.type === "chat.assistant" ? message.localization?.text : undefined;
    const error = message.type === "goal.updated" && message.error ? describeLocalizedMessage(message.error) : undefined;
    const localized: MessagesTypes.LocalizedHostMessage = text || error
      ? { ...message, localization: { ...(text ? { text } : {}), ...(error ? { error } : {}) } }
      : message;
    try {
      await panel.webview.postMessage(localized);
      const managed = [...this.panels.values()].find(item => item.panel === panel);
      if (managed && !this.embeddedChats.has(managed.state.panelId)) await this.centers.forwardWorkChat(managed.state.panelId, localized);
    } catch (error) {
      // A pending send may reject after the panel disposal callback has run.
      if (!this.disposedPanels.has(panel)) throw error;
    }
  }

  public findActivePanel(): ManagedPanel | undefined {
    if (this.activePanelId) {
      const managed = this.panels.get(this.activePanelId);
      if (managed?.panel.active) {
        return managed;
      }
    }
    return [...this.panels.values()].find((managed) => managed.panel.active);
  }
}



/** Explorer and Scribe settings: their own fields over the Worker's (workLight, else work). */
function restrictedProfileModels(settings: AgentDefaults): Pick<AgentDefaults, "explore" | "scribe"> {
  const light = { ...(settings.work ?? {}), ...(settings.workLight ?? {}) };
  if (!settings.explore && !settings.scribe && !Object.keys(light).length) return {};
  return { explore: { ...light, ...(settings.explore ?? {}) }, scribe: { ...light, ...(settings.scribe ?? {}) } };
}
