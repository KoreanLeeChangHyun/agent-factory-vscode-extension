/**
 * Opening, restoring and attaching chat panels (refactoring unit 30 lane 3, moved from the chat panel manager): a saved
 * chat opened from the list or at startup, a tab VS Code restored, a new draft or conductor chat, renaming and the
 * bound panel's subscriptions. The manager keeps one-line delegates for these, so the steps tests replace on it are the
 * ones these call.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import { describeError, diagnostics } from "../../../common/diagnostics";
import { localize } from "../../../common/localization";
import { CONDUCTOR_CHAT_TITLE, conductorRenameRefusal, joinedPrimary } from "../../../modules/conductor/index";
import { createDraftChatState, restoreChatState, LAST_CHAT_KEY, type ChatPanelState } from "../../../modules/chat-panels/index";
import type { AgentRuntimeClient } from "../../agent-factory/runtime/client/agent-client";
import { ensureAgentPresets } from "../settings/agent-settings-store";
import { restoreEditorTab } from "../windows/restored-editor-tab";
import { createLoadingWebviewPanel, showPanelLoading } from "../webview-loading";
import { DocsGitOffer } from "./docs-git-offer";
import { RunningTitle } from "./panels/running-title";
import { idleTabIcon, tabAttention } from "./panels/tab-icons";
import type { ManagedPanel } from "./panels/managed-panel";
import type { PanelHost } from "./panels/panel-host";
import type { ChatViews } from "./panels/initialize";
import type { PanelSessions } from "./sessions";

const hostLog = diagnostics("host.chat");
/** Closing the last chat is a layout choice, distinct from shutting down the extension host. */
const LAST_CHAT_CLOSED_KEY = "agentFactory.mainChat.lastChatClosed";

/** What opening reads beyond the manager: the sessions and views parts, the tab icons and its live duplicate check. */
export interface OpeningHost extends PanelHost {
  readonly sessions: PanelSessions;
  readonly views: ChatViews;
  tabIcon(name: string): vscode.Uri | { light: vscode.Uri; dark: vscode.Uri };
  liveDuplicate(state: ChatPanelState, panel?: vscode.WebviewPanel): ManagedPanel | undefined;
  openDraft(): Promise<void>;
}

export class PanelOpening {
  private readonly openingChats = new Map<string, Promise<void>>();
  private docsGitOfferStore?: DocsGitOffer;

  public constructor(private readonly host: OpeningHost) {}

  private get docsGitOffer(): DocsGitOffer {
    return this.docsGitOfferStore ??= new DocsGitOffer(this.host.context.globalState, (event, detail) => hostLog.info(event, detail));
  }

  public async openSidebarAgent(state: ChatPanelState, background = false): Promise<void> {
    state = this.host.restoreProjectBinding(state);
    state = this.joinedChat(state);
    if (this.host.isConductorChat(state) && !this.host.conductors.enabled(state.projectRoot)) return;
    if (this.host.removedChat(state) || this.host.deletingPanels.has(state.panelId)) return;
    state = await this.host.chatPanels.binding.recover(state);
    this.host.startupHandled = true;
    const key = JSON.stringify([state.projectRoot, state.agentId ?? state.panelId]);
    const pending = this.openingChats.get(key);
    if (pending) { await pending; if (!this.host.disposed) await this.host.openSidebarAgent(state, background); return; }
    const operation = this.openSidebarPanel(state, background);
    this.openingChats.set(key, operation);
    try { await operation; } finally { if (this.openingChats.get(key) === operation) this.openingChats.delete(key); }
  }

  /**
   * A single that joined a conductor chat answers there now (사용자님 2026-12-05, messages 54b69f92 and 27b4de82): opening
   * its old chat from the list or the history opens that conductor chat instead.
   */
  private joinedChat(state: ChatPanelState): ChatPanelState {
    const primary = state.agentId && !this.host.isConductorChat(state) ? joinedPrimary(state.agentId) : undefined;
    if (!primary) return state;
    const conductor = [...this.host.panels.values()].find(panel => !panel.disposed && this.host.sameProject(panel.state, state) && panel.state.agentId === primary)?.state
      ?? this.host.savedAgents().find(saved => this.host.sameProject(saved, state) && saved.agentId === primary);
    if (conductor) hostLog.info("chat.open.joined", { agentId: state.agentId, primary });
    return conductor ?? state;
  }

  private async openSidebarPanel(state: ChatPanelState, background: boolean): Promise<void> {
    if (this.host.disposed) return;
    const existing = [...this.host.panels.values()].find(panel => this.host.sameProject(panel.state, state) && (panel.state.panelId === state.panelId ||
      (state.agentId && panel.state.agentId === state.agentId)));
    if (existing) {
      if (!background && this.host.embeddedChats.has(existing.state.panelId) && existing.state.projectRoot && existing.state.agentId)
        await this.host.controlCenterWindows().showWork(existing.state.projectRoot, existing.state.agentId, existing.state.capturedRun?.runId);
      else if (!background) existing.panel.reveal(undefined, true);
      return;
    }
    const restored = this.host.tabs.restoredTabsOf(state);
    if (restored.length) {
      const tab = restored.find(candidate => candidate.isActive) ?? restored[0]!;
      await restoreEditorTab(tab, () => Boolean(this.host.liveDuplicate(state)), background, () => this.host.disposed);
      const revived = this.host.liveDuplicate(state);
      if (revived) { if (!background) revived.panel.reveal(undefined, true); return; }
      return;
    }
    // Soloist chats can share a title. Revive their original tabs and use the serialized identity to find this chat;
    // a title alone must never cause a different chat to be closed or a duplicate to be created.
    for (const tab of this.host.tabs.chatTabs(state.title)) {
      await restoreEditorTab(tab, () => {
        const owner = this.host.tabs.owner(tab);
        return Boolean(owner && [...this.host.panels.values()].some(managed => !managed.disposed && managed.panel === owner));
      }, background, () => this.host.disposed);
      const revived = this.host.liveDuplicate(state);
      if (revived) { if (!background) revived.panel.reveal(undefined, true); return; }
      if (this.host.disposed) return;
    }
    if (this.host.disposed) return;
    const viewColumn = vscode.ViewColumn.Active;
    const panel = createLoadingWebviewPanel(this.host.viewType, state.title,
      background ? { viewColumn, preserveFocus: true } : viewColumn, this.host.webviewOptions(state.panelId));
    const savedBefore = this.host.savedAgents();
    await this.host.attach(panel, restoreChatState(state, this.host.newChatPreferences(state.role ?? "main")));
    await this.host.tabs.closeRestoredDuplicates(state, savedBefore);
  }

  public async renameSidebarAgent(state: ChatPanelState, title: string): Promise<void> {
    if (await this.host.conductors.refuseRename(state, title)) return;
    const updated = { ...state, title };
    for (const managed of this.host.panels.values()) {
      if (!this.host.sameProject(managed.state, state) || (managed.state.panelId !== state.panelId && (!state.agentId || managed.state.agentId !== state.agentId))) continue;
      managed.state = { ...managed.state, title };
      managed.panel.title = title;
      if (this.host.tabLoading(managed)) managed.runningTitle?.refresh();
      await this.host.post(managed.panel, { type: "chat.renamed", title });
      this.host.conductors.renameFlowChat(managed.state);
    }
    await this.host.rememberAgent(updated);
  }

  public async openStartup(): Promise<void> {
    if (this.host.startupHandled || this.host.disposed) return;
    this.host.startupHandled = true;
    this.host.conductors.updateContext();
    // VS Code owns the restored groups, tab order and selected editors. Startup preferences only fill an absent layout.
    if (this.host.tabs.hasRestoredLayout()) return;
    if (this.host.general.current().startup === "new") { await this.host.openDraft(); return; }
    if (this.host.context.workspaceState?.get<boolean>(LAST_CHAT_CLOSED_KEY)) return;
    const last = this.host.context.workspaceState?.get<string>(LAST_CHAT_KEY);
    const saved = this.host.savedAgents().filter(entry => !this.host.isConductorChat(entry) || this.host.conductors.enabled(entry.projectRoot));
    const state = saved.find(entry => entry.panelId === last) ?? saved.at(-1);
    if (state) await this.host.openSidebarAgent(state);
  }

  /**
   * A chat with work still waiting when the host stopped resumes it without waiting for its tab to be shown: VS Code
   * revives a restored chat tab only then (observed 2026-10-18: three queued messages waited 3 minutes, and an
   * Explorer's result was not reported until the chat was opened). Waiting work is a queued message, or delegated
   * work of the current conversation that is still running or whose result is not reported yet. The chat opens in
   * the background; a restored tab shown later joins it instead of duplicating it.
   */
  public async resumePendingQueues(): Promise<void> {
    for (const saved of this.host.savedAgents()) {
      const state = this.host.restoreProjectBinding(saved);
      if (!state.projectRoot || !state.panelId || this.host.removedChat(state) || this.host.liveDuplicate(state)) continue;
      const entries = this.host.context.workspaceState?.get<Record<string, { readonly phase?: string }>>(
        `agentFactory.composerOutbox.${JSON.stringify([state.projectRoot, state.panelId])}`) ?? {};
      const queued = Object.values(entries).some(entry => ["queued", "dispatching"].includes(entry?.phase ?? ""));
      const reason = queued ? "queued" : await this.host.helpers.pendingDelegation(state).catch(() => false) ? "delegation" : undefined;
      if (!reason || this.host.liveDuplicate(state)) continue;
      hostLog.info("queue.resume.background", { panelId: state.panelId, agentId: state.agentId, reason });
      await this.host.openSidebarAgent(state, true);
    }
  }

  /** A live panel already bound to the same chat: the same panel ID, or the same Agent in the same project. */
  public liveDuplicate(state: ChatPanelState, panel?: vscode.WebviewPanel): ManagedPanel | undefined {
    return [...this.host.panels.values()].find(candidate => !candidate.disposed && candidate.panel !== panel && this.host.sameProject(candidate.state, state) &&
      !(this.host.embeddedChats.has(state.panelId) && state.capturedRun && candidate.state.capturedRun?.runId !== state.capturedRun.runId) &&
      (candidate.state.panelId === state.panelId || Boolean(state.agentId && candidate.state.agentId === state.agentId)));
  }

  /** Both + buttons always create a new soloist chat. */
  public async openDraft(): Promise<void> {
    this.host.startupHandled = true;
    await this.host.createDraftChat(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
  }

  public async createDraftChat(projectRoot: string | undefined, designateConductor = false, column = vscode.ViewColumn.Active): Promise<void> {
    const draft = { ...createDraftChatState(this.host.newChatPreferences()), role: "main" as const, projectRoot };
    const designated = designateConductor && projectRoot ? await this.host.conductors.ensure(projectRoot, draft.panelId) : undefined;
    // A conductor recorded meanwhile is opened instead; the draft is never a second conductor, nor a stray soloist.
    if (designated && designated !== draft.panelId) { await this.host.conductors.openDesignated(projectRoot!, designated); return; }
    const conductor = Boolean(designated);
    const state = conductor ? { ...draft, title: CONDUCTOR_CHAT_TITLE } : draft;
    const panel = createLoadingWebviewPanel(
      this.host.viewType,
      state.title,
      column,
      this.host.webviewOptions(state.panelId)
    );
    await this.host.attach(panel, state);
  }

  public async revive(panel: vscode.WebviewPanel, serializedState: unknown): Promise<void> {
    // A restored tab shows the loading screen before its project binding, runtime connection and template read.
    showPanelLoading(panel);
    let state = this.host.restoreProjectBinding(restoreChatState(serializedState, this.host.newChatPreferences()));
    this.host.tabs.remember(panel, panel.title || state.title);
    if (this.host.removedChat(state)) { panel.dispose(); return; }
    state = await this.host.chatPanels.binding.recover(state);
    if (this.host.isConductorChat(state) && !this.host.conductors.enabled(state.projectRoot)) { panel.dispose(); return; }
    const panelMatch = this.host.panels.get(state.panelId);
    const existing = (panelMatch && !panelMatch.disposed && this.host.sameProject(panelMatch.state, state) ? panelMatch : undefined) ?? [...this.host.panels.values()].find(candidate =>
      Boolean(!candidate.disposed && this.host.sameProject(candidate.state, state) && state.agentId && candidate.state.agentId === state.agentId));
    if (existing) {
      if (state.capturedRun) {
        const capturedRun = await this.host.sessions.restoreCapturedRun(state.capturedRun, state).catch(() => undefined);
        existing.state = { ...existing.state, capturedRun };
        await this.host.post(existing.panel, { type: "agent.run.selected", capturedRun });
      }
      panel.dispose();
      return;
    }
    if (state.agentId && (state.role ?? "main") === "main") {
      const connection = await this.host.connectRuntime(state.projectRoot);
      if (connection.available && !(await connection.client.listSessions()).some(session => session.agentId === state.agentId)) {
        panel.dispose(); return;
      }
    }
    const savedBefore = this.host.savedAgents();
    await this.host.attach(panel, state);
    this.host.tabs.remember(panel);
    // A Main chat saved in performer mode shows its soloist icon until its view reports the current role.
    const revived = this.host.panels.get(state.panelId);
    if (revived && !revived.tabRole && (serializedState as { orchestrateMode?: unknown } | undefined)?.orchestrateMode === false) this.host.setTabRole(revived, "performer");
    await this.host.tabs.closeRestoredDuplicates(state, savedBefore);
  }

  public async requestResume(): Promise<void> {
    let managed = this.host.findActivePanel() ?? this.host.panels.values().next().value as ManagedPanel | undefined;
    if (!managed) {
      await this.host.openDraft();
      managed = this.host.findActivePanel() ?? this.host.panels.values().next().value as ManagedPanel | undefined;
    }
    if (managed) {
      managed.panel.reveal(undefined, true);
      await this.host.post(managed.panel, { type: "sessions.open" });
    }
  }

  public async renameActive(): Promise<void> {
    const managed = this.host.findActivePanel();
    if (!managed) {
      await vscode.window.showInformationMessage(localize("ui.select.the.main.agent.chat.tab.to.rename.first"));
      return;
    }
    if (await this.host.conductors.refuseRename(managed.state, managed.state.title)) return;

    const title = await vscode.window.showInputBox({
      title: localize("ui.rename.main.agent"),
      prompt: localize("ui.enter.the.name.to.display.on.this.chat.tab"),
      value: managed.state.title,
      valueSelection: [0, managed.state.title.length],
      validateInput(value) {
        const length = value.trim().length;
        if (length === 0) {
          return localize("ui.enter.a.name");
        }
        if (length > 80) {
          return localize("ui.the.name.must.be.no.more.than.80.characters");
        }
        if (conductorRenameRefusal(false, value)) return localize("conductor.rename.reserved", CONDUCTOR_CHAT_TITLE);
        return undefined;
      }
    });
    if (title === undefined) {
      return;
    }

    const normalizedTitle = title.trim();
    managed.state = { ...managed.state, title: normalizedTitle };
    managed.panel.title = normalizedTitle;
    if (this.host.tabLoading(managed)) managed.runningTitle?.refresh();
    await this.host.post(managed.panel, { type: "chat.renamed", title: normalizedTitle });
    this.host.conductors.renameFlowChat(managed.state);
    this.host.rememberAgent(managed.state);
  }

  public async clearActiveConversation(): Promise<void> {
    const managed = this.host.findActivePanel();
    if (!managed) {
      await vscode.window.showInformationMessage(localize("ui.select.the.main.agent.chat.tab.to.clear.first"));
      return;
    }
    await this.host.sessions.transitionConversation(managed);
  }

  public async attach(panel: vscode.WebviewPanel, state: ChatPanelState, runtimeClient?: AgentRuntimeClient): Promise<void> {
    state = this.host.restoreProjectBinding(state);
    state = {...state, agentSettingsVersion: 1, projectRoot: state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath};
    // The conductor's name is fixed: a saved or restored older name returns to it on every open.
    const conductor = this.host.isConductorChat(state);
    state = this.host.conductors.fixedTitle(state);
    const bound = state;
    // The tab's page starts loading while the chat's project binding, agent sets and sidebar entry are saved; it used to
    // start only after all three saves (단독자 추가 lag, 2026-12-09: 3.4 s on a busy host). This host reads a Memento value
    // as soon as its update starts, and the open still ends only after every save.
    const saved = (async () => {
      await this.host.chatPanels.binding.remember(bound);
      if (this.host.context.globalState) await ensureAgentPresets(this.host.context.globalState, this.host.context.workspaceState, bound.panelId, this.host.agentSettingsFromState(bound));
    })();
    saved.catch(() => undefined);
    panel.title = state.title;
    panel.iconPath = this.host.tabIcon(idleTabIcon(state.role, conductor ? "conductor" : "performer"));
    panel.webview.options = this.host.webviewOptions(state.panelId);

    const subscriptions: vscode.Disposable[] = [];
    const managed: ManagedPanel = {
      panel,
      state,
      tabRole: conductor ? "conductor" : "performer",
      runtimeClient,
      subscriptions,
      imageAttachments: new Map(),
      imageMutation: Promise.resolve(),
      chatSendPreparation: Promise.resolve()
    };
    managed.runningTitle = new RunningTitle(() => managed.state.title, (title, frame) => {
      panel.title = title;
      const icon = frame === undefined ? idleTabIcon(managed.state.role, managed.tabRole, tabAttention(managed)) : `loading-squares-${frame}.svg`;
      panel.iconPath = this.host.tabIcon(icon);
    });
    subscriptions.push(managed.runningTitle);
    subscriptions.push(new vscode.Disposable(() => {
      managed.disposed = true;
      this.host.disposedPanels.add(panel);
      managed.controller?.dispose();
      managed.branchRefreshStarted = false;
      managed.themeReady = false;
      managed.themeRevision = (managed.themeRevision ?? 0) + 1;
      if (managed.themeTimer) clearTimeout(managed.themeTimer);
      if (managed.branchRefreshTimer) clearTimeout(managed.branchRefreshTimer);
    }));
    const codexHome = process.env.CODEX_HOME || join(homedir(), ".codex");
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(codexHome), "{config.toml,themes/*.tmTheme}")
    );
    const refreshTheme = () => {
      if (managed.themeTimer) clearTimeout(managed.themeTimer);
      managed.themeTimer = setTimeout(() => { void this.host.views.refreshTheme(managed); }, 150);
    };
    subscriptions.push(watcher, watcher.onDidChange(refreshTheme), watcher.onDidCreate(refreshTheme), watcher.onDidDelete(refreshTheme));
    // Restoration and startup can both pass their checks across their own awaits; the first bound tab keeps the chat.
    const duplicate = this.host.liveDuplicate(state, panel);
    if (duplicate) {
      for (const subscription of subscriptions) subscription.dispose();
      panel.dispose();
      await saved;
      return;
    }
    this.host.panels.set(state.panelId, managed);
    this.host.tabs.remember(panel);
    if ((state.role ?? "main") === "main") void this.host.context.workspaceState?.update(LAST_CHAT_CLOSED_KEY, false);
    // The first chat of a project asks once how its docs/ tree joins Git.
    if ((state.role ?? "main") === "main" && state.projectRoot) {
      const projectRoot = state.projectRoot;
      void this.host.connectPanelRuntime(managed).then(connection => connection.available ? this.docsGitOffer.check(projectRoot, connection.client) : undefined)
        .catch(error => hostLog.warn("docsGit.offer.failed", { error: describeError(error) }));
      // A new chat's first screen waits for these capabilities (host.initialize). The same read the view's start makes
      // is started while the page loads, so client.ready finds it in the runtime client's cache instead of starting it.
      if (!state.agentId) {
        void this.host.connectPanelRuntime(managed)
          .then(connection => connection.available ? connection.client.capabilities(undefined, this.host.effectiveModel(managed)) : undefined)
          .catch(() => undefined);
      }
    }
    const listed = this.host.rememberAgent(state);
    listed.catch(() => undefined);
    this.host.conductors.renameFlowChat(state);
    if (panel.active) {
      this.host.activePanelId = state.panelId;
      this.host.conductors.updateContext();
      if ((state.role ?? "main") === "main") void this.host.context.workspaceState?.update(LAST_CHAT_KEY, state.panelId);
    }

    subscriptions.push(
      panel.onDidDispose(() => {
        managed.disposed = true;
        this.host.sudoBroker.cancelPanel(managed.state.panelId);
        this.host.userShell.stopOwner(managed.state.panelId);
        this.host.disposedPanels.add(panel);
        managed.lunaBot?.dispose();
        if (managed.agentRefreshTimer) clearTimeout(managed.agentRefreshTimer);
        const owner = this.host.panels.get(state.panelId) === managed;
        if (owner) this.host.panels.delete(state.panelId);
        if (owner && !this.host.disposed && (managed.state.role ?? "main") === "main" &&
          ![...this.host.panels.values()].some(other => !other.disposed && (other.state.role ?? "main") === "main")) {
          void this.host.context.workspaceState?.update(LAST_CHAT_CLOSED_KEY, true);
        }
        this.host.bots.broadcastCompanion();
        this.host.notifyAgents();
        if (this.host.activePanelId === state.panelId) {
          this.host.activePanelId = undefined;
        }
        for (const subscription of subscriptions) {
          subscription.dispose();
        }
      }),
      panel.onDidChangeViewState((event) => {
        if (event.webviewPanel.active) {
          this.host.markTabSeen(managed);
          this.host.tabs.remember(panel);
          this.host.activePanelId = state.panelId;
          this.host.conductors.updateContext();
          if ((managed.state.role ?? "main") === "main") void this.host.context.workspaceState?.update(LAST_CHAT_KEY, state.panelId);
          void this.host.views.refreshTheme(managed);
          // Keeps the chat title the desktop bot lists in step with renames.
          void this.host.desktopBot.sendConfig(managed);
        }
        if (event.webviewPanel.visible) this.host.scheduleAgentList(managed, true);
      }),
      panel.webview.onDidReceiveMessage(async (rawMessage: unknown) => {
        await this.host.dispatchMessage(managed, rawMessage);
      })
    );

    try {
      panel.webview.html = await this.host.templates.render(panel.webview, "chat.html", { initialRole: conductor ? "conductor" : "performer" });
    } catch (error) {
      if (this.host.panels.get(state.panelId) === managed) this.host.panels.delete(state.panelId);
      this.host.bots.broadcastCompanion();
      panel.webview.html = fallbackHtml(error);
    }
    await Promise.all([saved, listed]);
  }

}

function fallbackHtml(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const escaped = message
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return `<!doctype html><html><body><p>${localize("ui.unable.to.load.the.chat.view")}</p><pre>${escaped}</pre></body></html>`;
}
