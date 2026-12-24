/**
 * A chat view's start on the host (refactoring unit 30 lane 3, moved from the chat panel manager): `host.initialize` sent
 * even when a preparation step fails, the restored queue and history, the controller reconnected, the settings screen's
 * own start, the view's syntax theme and branch, the brokers its agents call, and the periodic documents check offered to
 * an idle Main chat. The schedule and its records are the plugin's (unit E10, K26); this part only shows and offers them.
 */
import { join } from "node:path";
import * as vscode from "vscode";
import { describeLocalizedMessage, localize } from "../../../../common/localization";
import { BOT_DEFAULT_PROMPTS, localCompanionAvailable, resolveBotPrompt } from "../../../../modules/bots";
import { createDraftChatState } from "../../../../modules/chat-panels/index";
import type * as MessagesTypes from "../../../../protocol/messages";
import { readCliTheme } from "../../../agent-factory/providers/cli-theme";
import { ensureAgentPresets, readAgentDefaults } from "../../settings/agent-settings-store";
import { readGitBranch } from "../../work-units/git-branch";
import type { ManagedPanel, RuntimeConnection } from "./managed-panel";
import type { PanelHost } from "./panel-host";
import { sessionMissing, type PanelSessions } from "../sessions";
import { panelPermissionMode } from "../permissions/permission-mode";
import { refreshConversationUsage } from "../commands/conversation-usage";

/** How often an open Main chat checks whether the project's periodic documents check is due. */
const DOCS_AUDIT_CHECK_MS = 60 * 1000;

/** What the views read beyond the manager: the sessions part (a captured run restored on open). */
export interface ViewsHost extends PanelHost { readonly sessions: PanelSessions }

export class ChatViews {
  private docsAuditTimer: ReturnType<typeof setInterval> | undefined;

  public constructor(private readonly host: ViewsHost) {}

  public dispose(): void {
    if (this.docsAuditTimer) clearInterval(this.docsAuditTimer);
  }

  /** Initializes a loaded chat view; host.initialize is sent even when a preparation step fails. */
  public async initialize(managed: ManagedPanel, pendingMessageIds: readonly string[], pendingRequests: readonly Extract<MessagesTypes.ClientMessage, { type: "chat.send" }>[] = [],
    unfinishedRuns: readonly { readonly agentId: string; readonly runId: string }[] = []): Promise<void> {
    // A failed step must not prevent host.initialize; the chat reports it afterwards.
    const runtimeErrors = new Set<string>();
    const runtimeError = (error: unknown) => { runtimeErrors.add(error instanceof Error ? error.message : String(error)); return undefined; };
    const guard = async <T>(step: () => Promise<T>): Promise<T | undefined> => {
      try { return await step(); } catch (error) { return runtimeError(error); }
    };
    await guard(() => this.host.ensureSudoBroker(managed));
    void this.host.deploy.detectDeploy(managed, true);
    managed.lunaBot?.cancelTalk();
    const pendingSudo = this.host.sudoBroker.challengeFor(managed.state.panelId);
    if (pendingSudo) await guard(() => this.host.post(managed.panel, pendingSudo));
    if (!managed.state.agentId) managed.executionMode ??= this.host.defaultExecutionMode();
    await guard(() => this.host.post(managed.panel, { type: "execution.updated", mode: managed.executionMode }));
    if (!managed.state.agentId) await guard(() => this.host.post(managed.panel, { type: "permission.updated", mode: panelPermissionMode(managed) }));
    managed.themeReady = true;
    managed.themeSignature = undefined;
    await guard(() => this.refreshTheme(managed));
    const connection: RuntimeConnection = await this.host.connectPanelRuntime(managed)
      .catch(error => ({ available: false as const, diagnostic: error instanceof Error ? error.message : String(error) }));
    // The model list is read now, while the steps before it run, and still shown at its place below (단독자 추가 lag,
    // 2026-12-09: the view's start read the list, the documents check and the Work Unit support one after another).
    const modelList = guard(() => this.host.providers.modelList(managed));
    await guard(async () => {
      await ensureAgentPresets(this.host.context.globalState, this.host.context.workspaceState, managed.state.panelId, this.host.agentSettingsFromState(managed.state));
      await this.host.post(managed.panel, { type: "agent.defaults", settings: readAgentDefaults(this.host.context.globalState, this.host.context.workspaceState, managed.state.panelId) });
    });
    await guard(() => this.host.post(managed.panel, { type: "usage.accounts", accounts: this.host.usage.accountUsage() }));
    void this.host.usage.refreshAntigravityUsage();
    const selected = managed.state.capturedRun;
    if (selected) {
      const capturedRun = await this.host.sessions.restoreCapturedRun(selected, managed.state).catch(runtimeError);
      if (managed.state.capturedRun === selected) managed.state = { ...managed.state, capturedRun };
    }
    const boundAgentId = managed.state.agentId;
    // The first step that reads the chat's session: a session the runtime no longer has releases the chat here, so the
    // history, active-run and worktree steps below do not each fail on it again (Human 2026-12-06, b74a0a48).
    const capabilities = connection.available
      ? await connection.client.capabilities(boundAgentId, this.host.effectiveModel(managed)).catch(async (error: unknown) =>
        boundAgentId && sessionMissing(error) && await this.host.sessions.detachMissingSession(managed, boundAgentId)
          ? connection.client.capabilities(undefined, this.host.effectiveModel(managed)).catch(runtimeError) : runtimeError(error)) : undefined;
    this.host.bots.broadcastCompanion();
    // The Work Unit step below reads these capabilities; a new chat starts that read now (the runtime client keeps it).
    if (connection.available && !managed.state.agentId) void connection.client.capabilities(undefined).catch(() => undefined);
    let runtimeConversationId: string | undefined;
    if (managed.state.agentId && connection.available) {
      runtimeConversationId = (await connection.client.listSessions().catch(runtimeError))
        ?.find(session => session.agentId === managed.state.agentId)?.conversationId;
    }
    const resetConversation = Boolean(runtimeConversationId && runtimeConversationId !== managed.state.conversationId);
    if (runtimeConversationId) {
      managed.state = {
        ...managed.state,
        conversationId: runtimeConversationId,
        ...(resetConversation ? {
          contextUsedTokens: undefined,
          contextWindowTokens: undefined,
          weeklyUsedPercent: undefined,
          fiveHourUsedPercent: undefined,
          weeklyResetsAt: undefined,
          fiveHourResetsAt: undefined
        } : {})
      };
      if (resetConversation) managed.startedMessages = [];
    }
    const restored = Object.values(this.host.chatQueue.outbox(managed)?.entries() ?? {}).filter(entry =>
      !["accepted", "removed"].includes(entry.phase) &&
      (!entry.scope?.agentId || entry.scope.agentId === managed.state.agentId) &&
      (!entry.scope?.conversationId || entry.scope.conversationId === managed.state.conversationId));
    if (restored.length) await guard(() => this.host.post(managed.panel, { type: "chat.restored", requests: restored.map(entry => entry.request) }));
    await guard(() => this.host.chatQueue.reconcile(managed, [...new Set([...pendingMessageIds, ...restored.map(entry => entry.request.id)])], false, pendingRequests));
    if (managed.state.agentId && !managed.executionMode) {
      await guard(() => this.host.post(managed.panel, { type: "execution.updated", mode: capabilities?.executionMode }));
    }
    if (managed.state.agentId) await guard(() => this.host.post(managed.panel, { type: "permission.updated", mode: panelPermissionMode(managed, capabilities?.permissionMode) }));
    // The last schedule the plugin reported; the chat receives the current one when the plugin answers.
    const docsAudit = this.host.docsAudits.schedule(managed.state.projectRoot);
    void this.refreshDocsAudit(managed);
    await this.host.post(managed.panel, {
      type: "host.initialize",
      agentSettingsVersion: 1,
      capturedRun: managed.state.capturedRun,
      agentId: managed.state.agentId,
      panelId: managed.state.panelId,
      title: managed.state.title,
      role: managed.state.role ?? "main",
      // An archived chat opens as read-only history: its records stay, it no longer sends.
      readOnly: this.host.isArchivedChat(managed.state),
      verifiedWorkRunId: managed.state.verifiedWorkRunId,
      projectName: workspaceName(),
      runtimeAvailable: connection.available,
      capabilities,
      workIsolation: this.host.workUnits.workIsolation(),
      sessionWorkIsolation: this.host.workUnits.sessionWorkIsolation(),
      generalSettings: this.host.general.current(),
      docsAuditInterval: docsAudit.interval,
      docsAuditSchedule: docsAudit,
      running: managed.controller?.running ?? Boolean(managed.state.agentId && connection.available),
      ...(managed.controller?.runStartedAt ? { runStartedAt: managed.controller.runStartedAt } : {}),
      statusItems: this.host.statusItems(),
      performerStatusItems: this.host.performerStatusItems(),
      botsEnabled: this.host.bots.botsEnabled(),
      botsAvailable: true,
      companionAvailable: this.host.bots.botCharacter() === "lumi",
      localCompanionAvailable, botCharacter: this.host.bots.botCharacter(),
      botModel: this.host.bots.botModel(), botDefaultPrompt: BOT_DEFAULT_PROMPTS[this.host.bots.botCharacter()], botPrompt: resolveBotPrompt(this.host.bots.botCharacter(), this.host.bots.botPrompt()),
      model: managed.state.model,
      agentModels: managed.state.agentModels,
      agentFastModes: managed.state.agentFastModes,
      agentPermissions: managed.state.agentPermissions,
      reasoning: managed.state.reasoning,
      agentSettingsScope: managed.state.agentSettingsScope,
      agentSettingsSet: managed.state.agentSettingsSet,
      businessMode: "normal",
      maestroMode: managed.state.maestroMode === true,
      taskMode: "direct",
      fastMode: managed.state.fastMode === true,
      goalMode: false,
      workLoopMode: false,
      contextUsedTokens: managed.state.contextUsedTokens,
      contextWindowTokens: managed.state.contextWindowTokens,
      weeklyUsedPercent: managed.state.weeklyUsedPercent,
      fiveHourUsedPercent: managed.state.fiveHourUsedPercent,
      weeklyResetsAt: managed.state.weeklyResetsAt,
      fiveHourResetsAt: managed.state.fiveHourResetsAt,
      pendingMessageIds: [...(managed.pendingMessageIds ?? [])],
      queueCount: managed.controller?.queueLength ?? 0,
      conversationId: runtimeConversationId,
      resetConversation
    });
    // The documents check offer runs beside the steps below; the composer is ready only after it ended, as before.
    let docsAuditOffer: Promise<void> | undefined;
    if ((managed.state.role ?? "main") === "main" && connection.available) {
      this.ensureDocsAuditTimer();
      docsAuditOffer = guard(() => this.offerDocsAudit());
    }
    if (!connection.available) {
      await this.host.post(managed.panel, {
        type: "host.notice",
        level: "error",
        text: connection.diagnostic
      });
    }
    for (const text of runtimeErrors) await this.host.post(managed.panel, { type: "host.notice", level: "error", text });
    runtimeErrors.clear();
    try {
      const models = await modelList;
      if (models) await guard(() => this.host.post(managed.panel, models));
      if (managed.state.agentId) await this.host.post(managed.panel, { type: "session.bound", agentId: managed.state.agentId });
      if (managed.state.agentId && connection.available) {
        // A history failure must not leave the active run unchecked.
        await guard(() => this.host.restoreConversationHistory(managed, connection.client));
        void refreshConversationUsage(this.host, managed);
        await this.host.ensureController(managed);
        managed.controller?.replayPresentation();
        try {
          await managed.controller?.reconnect();
          // Answers the chat still showed unfinished may have ended while the host was away.
          if (unfinishedRuns.length) await managed.controller?.reconcileRuns(unfinishedRuns);
        }
        catch (error) {
          await this.host.post(managed.panel, { type: "host.notice", level: "error", text: localize("ui.unable.to.check.the.active.run.0", error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error)) });
        }
      }
      await guard(() => this.host.workUnits.refresh(managed));
      await docsAuditOffer;
      managed.composerReady = true;
      if (managed.requestReveal) await this.host.post(managed.panel, managed.requestReveal);
      for (const text of managed.composerReferences?.splice(0) ?? []) await this.host.post(managed.panel, { type: "composer.reference", text });
      if (managed.initialPrompt) { await this.host.post(managed.panel, { type: "composer.prefill", text: managed.initialPrompt }); managed.initialPrompt = undefined; }
    } finally {
      this.host.scheduleAgentList(managed, true);
      if (!managed.branchRefreshStarted) {
        managed.branchRefreshStarted = true;
        void this.refreshBranch(managed);
      }
    }
    for (const text of runtimeErrors) await this.host.post(managed.panel, { type: "host.notice", level: "error", text });
  }

  public settingsContext(root: string, panel: vscode.WebviewPanel): ManagedPanel {
    const previous = this.host.settingsPanels.get(panel);
    if (previous) { if (previous.state.projectRoot !== root) throw new Error("Settings project changed"); return previous; }
    const state = { ...createDraftChatState(this.host.newChatPreferences("main")), projectRoot: root, title: localize("ui.settings") };
    const managed: ManagedPanel = { panel, state, subscriptions: [], imageAttachments: new Map(), imageMutation: Promise.resolve(), chatSendPreparation: Promise.resolve() };
    this.host.settingsPanels.set(panel, managed);
    return managed;
  }

  public async initializeSettings(root: string, panel: vscode.WebviewPanel): Promise<void> {
    const managed = this.settingsContext(root, panel);
    const docsAudit = this.host.docsAudits.schedule(root);
    void this.refreshDocsAudit(managed);
    await ensureAgentPresets(this.host.context.globalState, this.host.context.workspaceState, managed.state.panelId, this.host.agentSettingsFromState(managed.state));
    await this.host.post(panel, { type: "host.initialize", panelId: managed.state.panelId, title: localize("control.home"), role: "main",
      projectName: root.split(/[\\/]/).filter(Boolean).at(-1) ?? root, runtimeAvailable: false, running: false, queueCount: 0,
      agentSettingsVersion: 1, generalSettings: this.host.general.current(), workIsolation: this.host.workUnits.workIsolation(), docsAuditSchedule: docsAudit,
      docsAuditInterval: docsAudit.interval, statusItems: this.host.statusItems(), performerStatusItems: this.host.performerStatusItems(),
      botsEnabled: this.host.bots.botsEnabled(), botsAvailable: true, companionAvailable: this.host.bots.botCharacter() === "lumi", localCompanionAvailable,
      botCharacter: this.host.bots.botCharacter(), botModel: this.host.bots.botModel(), botDefaultPrompt: BOT_DEFAULT_PROMPTS[this.host.bots.botCharacter()],
      botPrompt: resolveBotPrompt(this.host.bots.botCharacter(), this.host.bots.botPrompt()), maestroMode: true, taskMode: "direct", goalMode: false,
      workLoopMode: false, fastMode: false, businessMode: "normal", agentSettingsScope: "chat", agentSettingsSet: "Chat" });
    await this.host.refreshAgentDefaults(managed);
    await this.host.providers.sendModelList(managed);
    await this.host.post(panel, { type: "usage.accounts", accounts: this.host.usage.accountUsage() });
  }

  public async refreshTheme(managed: ManagedPanel): Promise<void> {
    if (!managed.themeReady) return;
    const revision = managed.themeRevision = (managed.themeRevision ?? 0) + 1;
    const selection = await readCliTheme();
    if (!managed.themeReady || revision !== managed.themeRevision) return;
    const signature = JSON.stringify(selection);
    if (signature === managed.themeSignature) return;
    managed.themeSignature = signature;
    await this.host.post(managed.panel, { type: "syntax.theme", selection });
  }

  public async refreshBranch(managed: ManagedPanel): Promise<void> {
    if (!managed.branchRefreshStarted) return;
    try {
      if (managed.panel.visible) {
        const branch = await readGitBranch(managed.worktree?.workingDirectory ?? managed.state?.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
        if (managed.branchRefreshStarted) {
          await this.host.post(managed.panel, { type: "branch.updated", branch });
        }
      }
    } finally {
      if (managed.branchRefreshStarted) {
        managed.branchRefreshTimer = setTimeout(() => { void this.refreshBranch(managed); }, 3_000);
      }
    }
  }

  public async ensureSudoBroker(managed: ManagedPanel): Promise<void> {
    if (this.host.context.extensionPath) {
      try { await this.host.noteBroker.start(join(this.host.context.extensionPath, "static", "note-read.py")); }
      catch (error) {
        await this.host.post(managed.panel, { type: "host.notice", level: "warning",
          text: localize("notes.access.failed", error instanceof Error ? error.message : String(error)) });
      }
    }
    if (!this.host.context.extensionPath || process.platform === "win32") return;
    try {
      await this.host.sudoBroker.start(join(this.host.context.extensionPath, "static", "sudo-request.py"));
    } catch (error) {
      await this.host.post(managed.panel, { type: "host.notice", level: "warning",
        text: localize("sudo.unavailable", error instanceof Error ? error.message : String(error)) });
    }
    // Secure values share the handoff lifetime: agents get key names and the helper, never values.
    try {
      await this.host.secretBroker.start(join(this.host.context.extensionPath, "static", "secret-run.py"));
    } catch (error) {
      await this.host.post(managed.panel, { type: "host.notice", level: "warning",
        text: localize("secureInput.unavailable", error instanceof Error ? error.message : String(error)) });
    }
  }

  /** Reads the project's schedule from the plugin and shows it when it differs from the one the chat started with. */
  public async refreshDocsAudit(managed: ManagedPanel): Promise<void> {
    const root = managed.state.projectRoot;
    if (!root) return;
    const before = JSON.stringify(this.host.docsAudits.schedule(root));
    if (!await this.host.docsAudits.view(root).catch(() => undefined) || managed.disposed) return;
    const schedule = this.host.docsAudits.schedule(root);
    if (JSON.stringify(schedule) !== before) await this.host.post(managed.panel, { ...schedule, type: "docsAudit.updated" }).catch(() => undefined);
  }

  /** A sent check is recorded only when it went to the chat it was offered to and the plugin still finds it due. */
  public async recordDocsAudit(managed: ManagedPanel, messageId?: string): Promise<boolean> {
    const root = managed.state.projectRoot, agentId = managed.state.agentId;
    if (!root || !agentId || !messageId) return false;
    return this.host.docsAudits.record(root, managed.state.panelId, agentId, messageId).catch(() => false);
  }

  /** Offer a due periodic check to one open Main chat; the webview sends it when the chat is idle. */
  public async offerDocsAudit(): Promise<void> {
    const candidates = [...this.host.panels.values()].filter(panel => !panel.disposed && (panel.state.role ?? "main") === "main" && panel.state.agentId && panel.state.projectRoot)
      .map(panel => ({ panelId: panel.state.panelId, root: panel.state.projectRoot! }));
    const offer = await this.host.docsAudits.offer(candidates, this.host.activePanelId, Date.now());
    const target = offer && this.host.panels.get(offer.panelId);
    if (target && !target.disposed) await this.host.post(target.panel, { type: "docsAudit.due", requests: offer.requests });
  }

  private ensureDocsAuditTimer(): void {
    if (this.docsAuditTimer) return;
    this.docsAuditTimer = setInterval(() => { void this.offerDocsAudit().catch(() => undefined); }, DOCS_AUDIT_CHECK_MS);
    (this.docsAuditTimer as { unref?: () => void }).unref?.();
  }
}

function workspaceName(): string {
  return vscode.workspace.name ?? localize("ui.no.workspace");
}
