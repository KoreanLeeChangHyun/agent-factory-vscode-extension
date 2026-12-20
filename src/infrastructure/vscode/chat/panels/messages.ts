/**
 * The chat webview's requests on the host (refactoring unit 30 lane 3, moved from the chat panel manager): each request is
 * checked against the protocol, refused for a closed or deleted chat, handed to the feature host that names it
 * (`handles`/`handle`), and otherwise answered here: the composer and agent settings, shell mode, contracts, prompt
 * shortcuts, attachments, bots and the other small requests of one chat. A failed request is logged and shown in the chat.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import * as vscode from "vscode";
import { describeError, diagnostics } from "../../../../common/diagnostics";
import { localize } from "../../../../common/localization";
import { parseDocsAuditSchedule } from "../../../../common/types/docs-audit";
import { parseClientMessage } from "../../../../protocol/validator";
import { listContracts } from "../../../filesystem/contracts";
import { MAESTRO_SET_ID } from "../../../agent-factory/providers/models/maestro-selection";
import { readAgentDefaults, updateAgentPresetField, updateAgentPresetFastMode, useAgentPreset } from "../../settings/agent-settings-store";
import { PromptShortcutError } from "../../settings/prompt-shortcut-store";
import { hostDialogs } from "../../windows/host-dialog";
import { openContractPanel } from "../../windows/contract-panel";
import { readMarkdownImage } from "../markdown-image";
import { helperChangeCounts, openHelperChange, openRunChange, requestRunChanges } from "../helper-changes";
import { askSideQuestion } from "../commands/side-questions";
import { respondPermission, selectPermissionMode } from "../permissions/permission-mode";
import type { ManagedPanel } from "./managed-panel";
import type { ChatAgentSettings, PanelHost } from "./panel-host";
import type { ChatCenters } from "./control-center";
import type { ChatViews } from "./initialize";
import type { PanelSessions } from "../sessions";
import { rewindQuestion } from "../../windows/question-rewind";
import { listFileReferences } from "../../attachments/file-references";
import { handleProviderExtensions } from "../../settings/skills-mcp-hooks";

const hostLog = diagnostics("host.chat");

/** What the message switch reads beyond the manager: the owner window, sessions and views parts. */
export interface MessagesHost extends PanelHost { readonly centers: ChatCenters; readonly sessions: PanelSessions; readonly views: ChatViews }

export class ChatMessages {
  public constructor(private readonly host: MessagesHost) {}

  /** Handles one request of the chat; a failure is logged and shown in the chat instead of left unhandled. */
  public async dispatch(managed: ManagedPanel, rawMessage: unknown): Promise<void> {
    const started = Date.now();
    this.host.debugTap?.inbound(managed.state?.panelId, rawMessage);
    try {
      await this.host.handleMessage(managed, rawMessage);
      const durationMs = Date.now() - started;
      if (durationMs > 2_000) hostLog.warn("message.slow", { type: requestType(rawMessage), panelId: managed.state?.panelId, durationMs });
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      // Log the protocol operation only, never chat text, attachments or credentials.
      console.error("[Agent Factory] Chat request failed", { type: requestType(rawMessage), error: text });
      hostLog.error("message.failed", { type: requestType(rawMessage), panelId: managed.state?.panelId, agentId: managed.state?.agentId, error: describeError(error) });
      if (managed.disposed) return;
      try { await this.host.post(managed.panel, { type: "host.notice", level: "error", text }); }
      catch (notice) { console.error("[Agent Factory] Chat request failure could not be shown", { type: requestType(rawMessage), error: String(notice) }); }
    }
  }

  public async handle(managed: ManagedPanel, rawMessage: unknown): Promise<void> {
    const message = parseClientMessage(rawMessage);
    if (message) {
      // Operation names and identifiers only; the chat text and attachments stay out of the log.
      hostLog.debug("message.received", { type: message.type, panelId: managed.state?.panelId, agentId: managed.state?.agentId,
        ...("id" in message && typeof message.id === "string" ? { messageId: message.id } : {}) });
    }
    if (message && (managed.disposed || (managed.state && (this.host.removedChat(managed.state) || this.host.deletingPanels.has(managed.state.panelId))))) {
      hostLog.warn("message.ignored", { type: message.type, panelId: managed.state?.panelId, reason: managed.disposed ? "panel-disposed" : "chat-removed" });
      if (message.type === "chat.send") await this.host.post(managed.panel, { type: "chat.rejected", id: message.id });
      return;
    }
    if (!message) {
      const type = requestType(rawMessage);
      // Log the protocol operation only, never chat text, attachments or credentials.
      console.warn("[Agent Factory] Chat request rejected", { type, reason: "protocol-validation-failed" });
      hostLog.warn("message.rejected", { type, panelId: managed.state?.panelId, reason: "protocol-validation-failed" });
      if (type === "chat.status" || type === "client.ready") {
        // A polling/restore failure is a queue state, not another chat message.
        // Stop automatic checks until the user retries; never infer non-acceptance.
        await this.host.post(managed.panel, { type: "chat.status.failed" });
        return;
      }
      // A rejected upload must release its pending composer chip, or sending stays blocked.
      if ((type === "attachments.createImage" || type === "attachments.createFile")
          && typeof rawMessage === "object" && rawMessage !== null && "id" in rawMessage && typeof rawMessage.id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(rawMessage.id)) {
        await this.host.post(managed.panel, { type: "attachment.rejected", id: rawMessage.id });
      }
      await this.host.post(managed.panel, {
        type: "host.notice",
        level: "error",
        text: localize("ui.received.an.invalid.message.from.the.chat.view")
      });
      return;
    }

    // Each feature's host handles its own messages; this shell only hands them over by name.
    if (this.host.chatQueue.handles(message)) { await this.host.chatQueue.handle(managed, message); return; }
    if (this.host.chatPanels.handles(message)) { await this.host.chatPanels.handle(managed, message); return; }
    if (this.host.timeline.handles(message)) { await this.host.timeline.handle(managed, message); return; }
    if (this.host.decisions.handles(message)) { await this.host.decisions.handle(managed, message); return; }
    if (this.host.owners.handles(message)) { await this.host.owners.handle(managed, message); return; }
    if (this.host.workUnits.handles(message)) { await this.host.workUnits.handle(managed, message); return; }
    if (this.host.centers.handles(message)) { await this.host.centers.handle(managed, message); return; }
    if (this.host.ownerSessions.handles(message)) { await this.host.ownerSessions.handle(managed, message); return; }
    if (this.host.helpers.handles(message)) { await this.host.helpers.handle(managed, message); return; }
    switch (message.type) {
      case "deploy.detect":
      case "deploy.run":
      case "deploy.token":
        await this.host.deploy.handleMessage(managed, message);
        return;
      case "debug.report":
        if (managed.state?.panelId) this.host.debugTap?.report(managed.state.panelId, message);
        return;
      case "client.log":
        hostLog.child("webview")[message.level](message.event, { panelId: managed.state?.panelId, agentId: managed.state?.agentId, detail: message.detail });
        return;
      case "client.ready": {
        hostDialogs.register(managed.panel);
        // A reloaded chat marks its running shell blocks as interrupted; their commands end with them.
        if (managed.state?.panelId) this.host.userShell.stopOwner(managed.state.panelId);
        // Share the per-panel order with chat.send so a reload cannot interleave
        // with an earlier send or reset the conversation boundary under a later one.
        const ready = (managed.chatSendPreparation ?? Promise.resolve()).then(() => this.host.views.initialize(managed, message.pendingMessageIds ?? [], message.pendingRequests, message.unfinishedRuns));
        managed.chatSendPreparation = ready.then(() => undefined, () => undefined);
        await ready;
        await this.host.desktopBot.sendConfig(managed);
        if (managed.state.projectRoot && this.host.conductors.flowSessionRole(managed.state) === "conductor") await this.host.controlCenterWindows().refreshOwners(managed.state.projectRoot);
        this.host.ownerSessions.postSessions(managed, true);
        this.host.owners.reopened(managed);
        return;
      }
      case "message.copy":
        await vscode.env.clipboard.writeText(message.text);
        return;
      case "shell.run":
        this.host.sessions.runUserShell(managed, message.id, message.command);
        return;
      case "shell.stop":
        if (managed.state?.panelId) this.host.userShell.stop(managed.state.panelId, message.id);
        return;
      case "chat.fork":
        await this.host.sessions.forkChat(managed, message.runId, message.agentId);
        return;
      case "chat.rewind":
        await rewindQuestion(this.host, managed, message.runId, message.agentId);
        return;
      case "reference.copy":
        await vscode.env.clipboard.writeText(message.id);
        return;
      case "image.displayed":
        managed.controller?.imageDisplayed(message.runId, message.imageId, message.digest, message.displayed);
        return;
      case "chat.output.resync":
        managed.controller?.republishOutput(message.id);
        return;
      case "image.resolve":
        await this.host.post(managed.panel, { type: "image.resolved", href: message.href, src: await readMarkdownImage(message.href, [...(managed.worktree ? [managed.worktree.workingDirectory] : []), ...(vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath)]) });
        return;
      case "link.open":
        await this.host.links.handle(managed, message);
        return;
      // An ended helper's changed files in the helper dock: their line counts, and one opened in a diff against HEAD.
      case "helper.changes.request":
        await this.host.post(managed.panel, { type: "helper.changes", key: message.key, files: await helperChangeCounts(helperRoots(managed), message.paths) });
        return;
      case "helper.change.open":
        await openHelperChange(helperRoots(managed), message.path);
        return;
      case "permission.mode.select":
        await selectPermissionMode(this.host, managed, message.mode);
        return;
      case "permission.respond":
        await respondPermission(this.host, managed, message);
        return;
      // An answer's changed files and a diff of its run's before and after (design-main-chat 29.3).
      case "changes.request":
        await requestRunChanges(this.host, managed, message);
        return;
      case "changes.open":
        await openRunChange(this.host, managed, message);
        return;
      // "/btw" and "/recap" (design-main-chat 31.3, 31.4): answered beside the run, never queued behind it.
      case "sideQuestion.ask":
        await askSideQuestion(this.host, managed, message);
        return;
      // The provider's Skills, MCP servers and hooks for `/skills`, `/mcp` and `/hooks` (design-main-chat 30).
      case "extensions.request": case "extensions.mcp.toggle": case "extensions.mcp.reconnect":
        await handleProviderExtensions(this.host, managed, message);
        return;
      case "sudo.reply":
        this.host.sudoBroker.respond(managed.state.panelId, message);
        return;
      case "secret.list":
        await this.host.post(managed.panel, { type: "secret.entries", entries: this.host.secretBroker.entries() });
        return;
      case "host.dialog.result":
        hostDialogs.respond(message.id, message.confirmed);
        return;
      case "chat.send": {
        // A message from the user starts a new chain of owners starting owners.
        this.host.owners.humanMessage(managed);
        if (message.secureInput) {
          try { await this.host.sessions.rememberSecureInput(managed, message.id); }
          catch {
            await this.host.post(managed.panel, { type: "chat.rejected", id: message.id, retryable: true });
            return;
          }
        }
        if (message.execution.docsAudit && !await this.host.views.recordDocsAudit(managed, message.id)) {
          await this.host.post(managed.panel, { type: "chat.rejected", id: message.id });
          return;
        }
        // A "@전체" copy reaches an owner in a turn between its tool calls; an idle owner starts with it below.
        if (message.execution.everyone && await this.host.owners.deliverEveryone(managed, message)) return;
        await this.host.chatQueue.accept(managed, message);
        return;
      }
      case "agent.preset.field": {
        try {
          await updateAgentPresetField(this.host.context.globalState, this.host.context.workspaceState, managed.state.panelId, message.scope, message.name, message.role, message.field, message.value);
          await this.host.post(managed.panel, {type: "agent.preset.field.result"});
          for (const panel of this.host.configurationPanels()) await this.host.refreshAgentDefaults(panel);
        } catch (cause) {
          await this.host.post(managed.panel, {type: "agent.preset.field.result", error: cause instanceof Error ? cause.message : String(cause)});
          await this.host.refreshAgentDefaults(managed);
        }
        return;
      }
      case "agent.preset.fast": {
        try {
          await updateAgentPresetFastMode(this.host.context.globalState, this.host.context.workspaceState, managed.state.panelId, message.scope, message.name, message.role, message.model, message.value);
          await this.host.post(managed.panel, {type: "agent.preset.field.result"});
          for (const panel of this.host.configurationPanels()) await this.host.refreshAgentDefaults(panel);
        } catch (cause) {
          await this.host.post(managed.panel, {type: "agent.preset.field.result", error: cause instanceof Error ? cause.message : String(cause)});
          await this.host.refreshAgentDefaults(managed);
        }
        return;
      }
      case "agent.preset": {
        let error: string | undefined;
        let settings: ChatAgentSettings | undefined;
        const copyToChat = message.action === "copy" || (message.action === "apply" && message.scope === "chat");
        try {
          if (message.action === "save" && !readAgentDefaults(this.host.context.globalState).presets?.some(set => set.name === message.sourceName)) {
            throw new Error(localize("preset.missing"));
          }
          settings = await useAgentPreset(this.host.context.globalState, this.host.context.workspaceState, managed.state.panelId, message.action, message.scope, message.name, this.host.agentSettingsFromState(managed.state), message.newName, message.action === "save" ? message.sourceName : undefined);
          if (settings && copyToChat) {
            // Copying writes nothing, so the copied values are checked before the chat takes them. A provider-bound
            // chat accepts any set that keeps its own model's provider (Human report 2026-10-17).
            const preset = readAgentDefaults(this.host.context.globalState, this.host.context.workspaceState, managed.state.panelId).presets?.find(item => item.name === message.name);
            if (preset?.id === MAESTRO_SET_ID) settings = await this.host.maestroForChat(managed, settings);
            await this.host.assertAgentSettingsCompatible(managed, settings);
            managed.state = this.host.applyAgentSettings(managed.state, settings, "global", message.name);
            await this.host.rememberAgent(managed.state);
          } else if (message.action === "rename" && managed.state.agentSettingsScope === message.scope && managed.state.agentSettingsSet === message.name) {
            managed.state = {...managed.state, agentSettingsSet: message.newName};
            await this.host.rememberAgent(managed.state);
          }
        } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
        finally {
          await this.host.post(managed.panel, {type: "agent.preset.result", scope: copyToChat ? "global" : message.scope, name: message.action === "rename" && message.newName ? message.newName : message.name, ...(settings && copyToChat && !error ? {settings} : {}), ...(error ? {error} : {})});
          for (const panel of this.host.configurationPanels()) await this.host.refreshAgentDefaults(panel);
        }
        return;
      }
      case "agent.defaults.save":
      case "agent.defaults.fast":
        // Retired scope editors must not mutate the single set library.
        await this.host.refreshAgentDefaults(managed);
        throw new Error(localize("preset.scope.retired"));
      case "general.set":
        await this.host.general.handle(managed, message);
        return;
      case "docsAudit.set": {
        const root = managed.state.projectRoot;
        if (!root) return;
        // The plugin starts the first period now; calendar schedules begin at their next occurrence.
        const schedule = await this.host.docsAudits.set(root, parseDocsAuditSchedule(message)!);
        for (const panel of this.host.panels.values()) {
          if (panel !== managed && !panel.disposed && panel.state.projectRoot === root) await this.host.post(panel.panel, { ...schedule, type: "docsAudit.updated" });
        }
        return;
      }
      case "docsAudit.started":
        await this.host.views.recordDocsAudit(managed, message.messageId);
        return;
      case "chat.role":
        this.host.setTabRole(managed, this.host.isConductorChat(managed.state) ? "conductor" : "performer");
        return;
      case "tab.attention":
        this.host.setTabAsking(managed, message.asking);
        return;
      case "composer.settings": {
        const locked = managed.state.agentSettingsScope === "global" && message.agentSettingsScope === "global";
        try {
          // The composer saves the Conductor model with every message, but a direct message runs on the performer
          // model and a message on another provider goes to that provider's session (sendOnProvider). A provider lock
          // here rejected every save of a chat whose Conductor and performer providers differ, posting the notice on
          // each message (observed 2026-11-05), so composer saves skip the provider check.
          await this.host.assertAgentSettingsCompatible(managed, {
            [managed.state.role ?? "main"]: { model: message.model, reasoningEffort: message.reasoning }
          }, false);
        } catch (cause) {
          await this.host.post(managed.panel, { type: "host.notice", level: "error", text: cause instanceof Error ? cause.message : String(cause) });
          return;
        }
        managed.state = {
          ...managed.state,
          businessMode: "normal",
          maestroMode: (managed.state.role ?? "main") === "main" && (message.maestroMode ?? managed.state.maestroMode) === true,
          taskMode: "direct",
          model: locked ? managed.state.model : message.model,
          agentModels: locked ? managed.state.agentModels : message.agentModels,
          agentFastModes: locked ? managed.state.agentFastModes : message.agentFastModes,
          agentPermissions: message.agentPermissions,
          reasoning: locked ? managed.state.reasoning : message.reasoning,
          agentSettingsScope: locked ? "global" : "chat",
          agentSettingsSet: locked ? managed.state.agentSettingsSet : "Chat",
          fastMode: locked ? managed.state.fastMode : message.fastMode,
          goalMode: false,
          workLoopMode: false
        };
        await this.host.saveComposerPreferences(managed.state);
        await this.host.rememberAgent(managed.state);
        {
          const selectedModel = this.host.effectiveModel(managed);
          const connection = await this.host.connectPanelRuntime(managed);
          if (connection.available) {
            const capabilities = await connection.client.capabilities(managed.state.agentId, selectedModel).catch(() => undefined);
            if (capabilities && !managed.disposed && this.host.effectiveModel(managed) === selectedModel) {
              await this.host.post(managed.panel, { type: "capabilities.updated", capabilities });
            }
          }
        }
        return;
      }
      case "goal.control":
        if ((managed.state.role ?? "main") !== "main") return;
        await this.host.ensureController(managed);
        void managed.controller?.controlGoal(message.action);
        return;
      case "session.migrate":
        // A conductor chat's composer chooses the Conductor only; its owners move only by their own model menu.
        if (this.host.conductors.flowSessionRole(managed.state) === "conductor") { hostLog.info("session.migrate.ignored", { panelId: managed.state.panelId, reason: "conductor-composer" }); return; }
        await this.host.sessions.migrateNow(managed, message.model, message.reasoningEffort);
        return;
      case "run.cancel":
        if (!managed.controller) {
          await this.host.post(managed.panel, { type: "run.state", running: false });
        } else {
          await managed.controller.cancel();
        }
        return;
      case "conversation.clear": {
        // A conductor chat resets one owner at a time from the owner window (Human 2026-11-15, message fcda0521); an
        // older screen's whole-chat reset would end every owner's conversation.
        if (this.host.conductors.flowSessionRole(managed.state) === "conductor") {
          await this.host.post(managed.panel, { type: "host.notice", level: "warning", text: localize("conversation.clear.conductor") });
          return;
        }
        await this.host.sessions.transitionConversation(managed);
        return;
      }
      case "conversation.compact": {
        // Composer "/compact [instructions]" (design-main-chat 27.2, 28.3): the single's own conversation, compacted as the
        // owner window does; the compaction row keeps its instructions and the provider's summary.
        if (this.host.conductors.flowSessionRole(managed.state) === "conductor") return;
        await this.host.ensureController(managed);
        const result = await compactSingle(managed.controller, managed.state.agentId, message.instructions);
        if (result.after !== undefined && !managed.disposed) {
          managed.state = { ...managed.state, contextUsedTokens: result.after, ...(result.contextWindow ? { contextWindowTokens: result.contextWindow } : {}) };
          await this.host.rememberAgent(managed.state);
        }
        await this.host.post(managed.panel, { ...result, type: "conversation.compacted" });
        return;
      }
      case "fileReferences.list": {
        const root = managed.worktree?.workingDirectory ?? managed.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        const list = root ? await listFileReferences(root) : { files: [], directories: [] };
        await this.host.post(managed.panel, { type: "fileReferences.result", ...list });
        return;
      }
      case "models.request":
        await this.host.providers.sendModelList(managed);
        return;
      case "testing.request":
        await this.host.testEnvironment.handleMessage(managed, message);
        return;
      case "usage.refresh":
        await this.host.usage.refreshAntigravityUsage();
        return;
      case "providers.request":
      case "providers.detect":
      case "providers.configure":
      case "providers.pick":
      case "providers.updateMode.select":
      case "providers.update":
      case "providers.cli.install":
      case "providers.auth.request":
      case "providers.login":
      case "providers.versions.request":
      case "providers.setup":
      case "providers.dependencies.detect":
      case "providers.dependencies.configure":
      case "providers.dependencies.pick":
      case "providers.testTools.detect":
      case "providers.testTools.setup":
      case "providers.managed.install":
        await this.host.providers.handleMessage(managed, message);
        return;
      case "contract.open": {
        const roots = contractRoots(managed.worktree?.workingDirectory, managed.state.projectRoot);
        const root = roots.find(candidate => existsSync(join(candidate, "docs", "progress", message.id))) ?? roots[0];
        if (!root) return;
        try { await openContractPanel(this.host.context.extensionUri, root, message.id, async () => {
          const connection = await this.host.connectPanelRuntime(managed);
          if (!connection.available || !managed.state.agentId) throw new Error("Runtime unavailable; execution status could not be refreshed");
          return (await this.host.helpers.sharedRefresh(connection.client, managed.state.agentId)).workflows ?? [];
        }, async agentId => {
          if (agentId === managed.state.agentId) await this.host.openSidebarAgent(managed.state);
          else await this.host.openChildAgent(managed, agentId);
        }); }
        catch (error) { await vscode.window.showErrorMessage(String(error)); }
        return;
      }
      case "contracts.request": {
        // Contracts are project records: list the project's, plus any still only on this chat's isolated branch.
        try {
          const lists = await Promise.all(contractRoots(managed.worktree?.workingDirectory, managed.state.projectRoot).map(listContracts));
          const contracts = lists.flat().filter((entry, index, all) =>
            all.findIndex(other => other.id === entry.id && other.version === entry.version) === index)
            .sort((a, b) => a.id.localeCompare(b.id) || Number(b.version) - Number(a.version));
          await this.host.post(managed.panel, { type: "contracts.list", contracts });
        } catch (error) {
          await this.host.post(managed.panel, { type: "contracts.list", contracts: [], error: String(error) });
        }
        return;
      }
      case "usage.request":
      case "usage.account.request":
      case "logs.runs.request":
      case "logs.read.request":
      case "docs.list.request":
      case "tools.request":
      case "docs.read.request":
      case "docs.diagram.request":
      case "docs.open":
        return; // Log data and Documents are read only by the project-bound control center.
      case "worker.command":
      case "worker.stop":
      case "worker.handoff":
      case "worker.visibility":
      case "worker.order":
      case "control.tabs.order":
      case "control.flow.collapsed":
      case "control.flow.sessionLimit":
      case "docs.tree.state":
      case "supervision.request":
      case "handoff.models.request":
      case "team.history.request":
      case "team.run.open":
      case "team.run.result":
      case "team.room.request":
      case "worker.chat.open":
        // Worker control belongs to the control center tab, which confirms and binds the exact worker; chat tabs ignore it.
        return;
      case "notes.folder.create":
      case "notes.folder.rename":
      case "notes.folder.move":
      case "notes.list":
      case "notes.save":
      case "notes.insert":
      case "notes.draft.accepted":
      case "notes.attachment.add":
      case "notes.attachment.import":
      case "notes.attachment.preview":
      case "notes.attachment.open":
      case "notes.attachment.download":
        return; // Note management is bound to the control center, not a chat webview.
      case "promptShortcuts.list":
      case "promptShortcuts.save":
      case "promptShortcuts.delete": {
        const store = this.host.promptShortcuts();
        try {
          // A save or delete reaches every other open chat and the Variables window through the store's change event.
          if (message.type === "promptShortcuts.save") await store.save(message.shortcut);
          else if (message.type === "promptShortcuts.delete") await store.delete(message.id, message.revision);
          const shortcuts = await store.list();
          await this.host.post(managed.panel, { type: "promptShortcuts.result" as const, shortcuts, ...(message.type !== "promptShortcuts.list" ? { action: message.type === "promptShortcuts.save" ? "save" as const : "delete" as const, id: message.type === "promptShortcuts.save" ? message.shortcut.id : message.id } : {}) });
        } catch (error) {
          await this.host.post(managed.panel, { type: "promptShortcuts.result", shortcuts: await store.list(), action: message.type === "promptShortcuts.delete" ? "delete" : message.type === "promptShortcuts.save" ? "save" : undefined,
            ...(message.type === "promptShortcuts.save" ? { id: message.shortcut.id } : message.type === "promptShortcuts.delete" ? { id: message.id } : {}),
            error: error instanceof Error ? error.message : String(error), ...(error instanceof PromptShortcutError ? { code: error.code } : {}) });
        }
        return;
      }
      case "agent.open":
        await this.host.openChildAgent(managed, message.agentId, message.runId);
        return;
      case "session.select":
        if (managed.sessionTransition) {
          await this.host.post(managed.panel, { type: "host.notice", level: "warning", text: localize("ui.another.session.is.loading") });
          return;
        }
        const transition = this.host.sessions.selectSession(managed, message.agentId);
        managed.sessionTransition = transition;
        try {
          await transition;
        } finally {
          if (managed.sessionTransition === transition) managed.sessionTransition = undefined;
        }
        return;
      case "attachments.pick":
      case "attachments.addUris":
      case "attachments.createText":
      case "attachments.createImage":
      case "attachments.createFile":
      case "attachments.restore":
      case "attachment.convert":
      case "attachment.converted":
      case "attachment.revealConverted":
      case "attachment.conversionFailed":
      case "attachment.open":
      case "attachment.remove":
        await this.host.attachments.handleMessage(managed, message);
        return;
      case "bot.interact":
      case "bots.configure":
      case "bot.talk":
      case "bot.character.save":
      case "bot.model.save":
      case "bot.prompt.save":
        await this.host.bots.handleMessage(managed, message);
        return;
      case "desktopBot.reveal":
      case "desktopBot.status":
        this.host.desktopBot.handleMessage(managed, message);
        return;
      case "status.reorder":
        await this.host.saveStatusItems(managed.panel, message.items, message.scope === "performer" ? "performerStatusItems" : "statusItems");
        return;
    }
  }
}

/** The protocol operation of a chat request, safe to log. */
function requestType(rawMessage: unknown): string {
  return rawMessage && typeof rawMessage === "object" && "type" in rawMessage
    && typeof rawMessage.type === "string" && /^[a-z.]{1,64}$/.test(rawMessage.type)
    ? rawMessage.type : "unknown";
}

/** The isolated chat branch first (its newer versions), then the project root; each root once. */
/** Where a helper's receipt paths are read: this chat's isolated worktree first, then the project. */
function helperRoots(managed: ManagedPanel): readonly string[] {
  return [managed.worktree?.workingDirectory, managed.state.projectRoot].filter((root): root is string => typeof root === "string" && root.length > 0);
}

function contractRoots(worktree: string | undefined, projectRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath): string[] {
  return [...new Set([worktree, projectRoot].filter((root): root is string => Boolean(root)))];
}

/** The single chat's controller as "/compact" uses it (the same compaction the owner window's compact button runs). */
interface CompactingController {
  readonly running: boolean;
  compactSession(agentId: string, instructions?: string): Promise<{ readonly status: string; readonly reason?: string; readonly before?: { readonly usedTokens: number };
    readonly after?: { readonly usedTokens: number; readonly contextWindowTokens?: number }; readonly mode?: "in-place" | "continue";
    readonly instructions?: string; readonly summary?: string }>;
}

interface CompactOutcome {
  status: string; before?: number; after?: number; contextWindow?: number; reason?: string;
  mode?: "in-place" | "continue"; instructions?: string; summary?: string;
}

/** The outcome "/compact" reports: compacted (with token counts) or the reason it did not. */
async function compactSingle(controller: CompactingController | undefined, agentId: string | undefined, instructions?: string): Promise<CompactOutcome> {
  if (!controller || !agentId) return { status: "no-conversation" };
  if (controller.running) return { status: "busy" };
  try {
    const result = await controller.compactSession(agentId, instructions?.trim() || undefined);
    return { status: result.status, ...(result.reason ? { reason: result.reason } : {}), ...(result.before ? { before: result.before.usedTokens } : {}),
      ...(result.after ? { after: result.after.usedTokens, ...(result.after.contextWindowTokens ? { contextWindow: result.after.contextWindowTokens } : {}) } : {}),
      ...(result.mode ? { mode: result.mode } : {}), ...(result.instructions ? { instructions: result.instructions } : {}),
      ...(result.summary ? { summary: result.summary } : {}) };
  } catch (failure) {
    return { status: "failed", reason: failure instanceof Error ? failure.message : String(failure) };
  }
}
