/**
 * A chat's sessions on the host (refactoring unit 30 lane 3, moved from the chat panel manager): the session controller
 * created with the chat's events and the owner window's session ports, another Main session loaded into the chat, the
 * conversation cleared, a message handed to the queue with its prepared attachments and settings, the chat's or one
 * owner's move to another provider, a forked or child chat opened, shell mode and the secure-input marks. What the plugin
 * decides (routing, queue, provider switch, reports) stays the plugin's; this part connects it to one chat panel.
 */
import { homedir } from "node:os";
import * as vscode from "vscode";
import { describeError, diagnostics } from "../../../common/diagnostics";
import { describeLocalizedMessage, localize } from "../../../common/localization";
import { runStatus } from "../../../common/run-status";
import type { AttachmentReference } from "../../../common/types/attachment";
import type { AgentModels } from "../../../common/types/agent-models";
import type { ExecutionOptions } from "../../../common/types/agent-runtime";
import { ChatSessionController, providerMigrationMessage, taskExecution, userShellContext, webviewOutputMessage } from "../../../modules/chat";
import { createDraftChatState, type CapturedAgentRun, type ChatPanelState } from "../../../modules/chat-panels/index";
import type { LedgerCommand } from "../../../modules/chat-queue/index";
import { switchNotice, type SwitchedSend } from "../../../modules/composer-settings/index";
import { pluginRouter, type ConductorRouter } from "../../../modules/conductor/index";
import type * as MessagesTypes from "../../../protocol/messages";
import type { AgentRuntimeClient, ChildAgentSession } from "../../agent-factory/runtime/client/agent-client";
import { createLoadingWebviewPanel } from "../webview-loading";
import { imageMediaType } from "./chat-attachments";
import type { ManagedPanel } from "./panels/managed-panel";
import type { PanelHost } from "./panels/panel-host";
import type { ChatCenters } from "./panels/control-center";
import { executionModeForPermission } from "../../../common/permission-modes";
import { panelPermissionMode } from "./permissions/permission-mode";

const hostLog = diagnostics("host.chat");

/**
 * Whether the runtime answered that the session itself is gone (`agent_not_found`: the project's agent store has no
 * directory for it). A runtime that cannot be reached, a lock in use or an unreadable record is not this: those keep the
 * chat bound and report their own failure (Human 2026-12-06, b74a0a48).
 */
export function sessionMissing(error: unknown): boolean {
  return (error as { code?: unknown } | undefined)?.code === "agent_not_found";
}

/** What the sessions read beyond the manager: the owner window part (its open window). */
export interface SessionsHost extends PanelHost { readonly centers: ChatCenters }

export class PanelSessions {
  private secureInputWrite: Promise<void> = Promise.resolve();
  /** Each chat's last observed run status (`run ID \n status`), so a repeated observation is not acted on again. */
  private readonly observedStatus = new WeakMap<ManagedPanel, string>();

  public constructor(private readonly host: SessionsHost) {}

  public async ensureController(managed: ManagedPanel): Promise<void> {
    if (managed.disposed || managed.controller) return;
    if (!managed.controllerInitialization) {
      managed.controllerInitialization = this.createController(managed).finally(() => { managed.controllerInitialization = undefined; });
    }
    await managed.controllerInitialization;
  }

  public async reconnectController(managed: ManagedPanel): Promise<void> {
    if (managed.disposed) return;
    await this.host.ensureController(managed);
    if (managed.disposed) return;
    await managed.controller?.reconnect();
  }

  private async createController(managed: ManagedPanel): Promise<void> {
    if (!managed.disposed && !managed.controller) {
      const connection = await this.host.connectPanelRuntime(managed);
      if (managed.disposed) return;
      if (!connection.available) {
        await this.host.post(managed.panel, { type: "host.notice", level: "error", text: connection.diagnostic });
        await this.host.post(managed.panel, { type: "run.state", running: false });
        return;
      }
      if (!managed.state.projectRoot && connection.projectRoot) {
        managed.state = { ...managed.state, projectRoot: connection.projectRoot };
        await this.host.chatPanels.binding.remember(managed.state);
        await this.host.rememberAgent(managed.state);
        if (managed.disposed) return;
      }
      managed.runtimeClient = connection.client;
      const controllerLog = hostLog.child("controller");
      managed.controller = new ChatSessionController(this.host.chatQueue.outbox(managed)?.wrap(connection.client) ?? connection.client, {
        onBound: (agentId) => {
          controllerLog.info("session.bound", { panelId: managed.state.panelId, agentId });
          managed.state = { ...managed.state, agentId, contextUsedTokens: undefined, contextWindowTokens: undefined, weeklyUsedPercent: undefined, fiveHourUsedPercent: undefined,
            weeklyResetsAt: undefined, fiveHourResetsAt: undefined };
          this.host.rememberAgent(managed.state);
          void this.host.post(managed.panel, { type: "execution.updated", mode: managed.executionMode ?? this.host.defaultExecutionMode() });
          void this.host.post(managed.panel, { type: "permission.updated", mode: panelPermissionMode(managed) });
          void this.host.post(managed.panel, { type: "session.bound", agentId });
          this.host.scheduleAgentList(managed, true);
        },
        onRunningChanged: (running) => {
          controllerLog.info("run.state", { panelId: managed.state.panelId, agentId: managed.state.agentId, running, runId: managed.controller?.runId, queued: managed.controller?.queueLength });
          this.host.notifyAgents();
          if (running) managed.botContext = "working";
          else if (managed.botContext === "working") managed.botContext = "idle";
          this.host.bots.reactBot(managed);
          this.host.bots.broadcastCompanion();
          // When Main stops, keep its current frame until the immediate durable child refresh
          // confirms whether delegated Work or Verification is still active.
          if (running || !managed.state.agentId || (managed.state.role ?? "main") !== "main") {
            this.host.refreshTabLoading(managed);
          }
          void this.host.post(managed.panel, { type: "run.state", running });
          this.host.scheduleAgentList(managed, !running);
          if (!running) void this.host.workUnits.refresh(managed);
        },
        onBeforeQueueDrain: async () => {
          // Include inputs already received while their attachments were preparing.
          let preparation: Promise<void>;
          do {
            preparation = managed.chatSendPreparation;
            await preparation;
          } while (preparation !== managed.chatSendPreparation);
        },
        onQueueChanged: (count) => {
          controllerLog.info("queue.changed", { panelId: managed.state.panelId, agentId: managed.state.agentId, count });
          void this.host.post(managed.panel, { type: "queue.updated", count });
        },
        onOutput: (output, change) => {
          void this.host.post(managed.panel, webviewOutputMessage(output, change));
          this.host.owners.output(managed, output.runs);
          if (managed.state.projectRoot) this.host.controlCenterWindows().recordFlow(managed.state.projectRoot, managed.state.panelId, managed.state.title, { output }, this.host.conductors.recordedFlowRole(managed.state));
          this.host.ownerSessions.scheduleSessions(managed);
        },
        onRoute: (route) => {
          void this.host.chatQueue.recordRoutingFailure(managed, route);
          void this.host.post(managed.panel, { type: "chat.route", route });
          if (managed.state.projectRoot) this.host.controlCenterWindows().recordFlow(managed.state.projectRoot, managed.state.panelId, managed.state.title, { route }, this.host.conductors.recordedFlowRole(managed.state));
          this.host.ownerSessions.postSessions(managed);
          this.host.refreshTabLoading(managed);
        },
        onAssistantText: (responseText, phase, runId, localization) => {
          void this.host.post(managed.panel, { type: "chat.assistant", text: responseText, phase, runId, ...(localization ? { localization: { text: localization } } : {}) });
        },
        onAssistantDelta: (delta) => {
          void this.host.post(managed.panel, { type: "chat.delta", ...delta });
        },
        onInterviewQuestion: (question, runId) => {
          this.host.general.notifyRun(managed, "decision", `${runId}:${question.id}`);
          void this.host.post(managed.panel, { type: "interview.question", question, runId });
        },
        onPermission: (event, runId) => {
          if (event.kind === "request") this.host.general.notifyRun(managed, "decision", `${runId}:${event.request.id}`);
          if (event.kind === "mode") managed.permissionMode = event.mode;
          void this.host.post(managed.panel, { type: "permission.event", event, runId });
        },
        onTodos: (todos, runId) => {
          void this.host.post(managed.panel, { type: "run.todos", runId, ...(managed.state.agentId ? { agentId: managed.state.agentId } : {}), ...todos });
        },
        onDecision: (runId, canApprove, approval) => {
          controllerLog.info("decision.pending", { panelId: managed.state.panelId, agentId: managed.state.agentId, runId, canApprove, irreversible: approval?.irreversible?.length });
          if (runId) this.host.general.notifyRun(managed, "decision", runId);
          void this.host.post(managed.panel, { type: "decision.pending", runId, canApprove, ...(approval ? { approval } : {}) });
        },
        onHumanDecision: (text, submission) => {
          void this.host.post(managed.panel, { type: "chat.human-decision", text, submission });
        },
        onProgress: (progressText) => {
          void this.host.post(managed.panel, { type: "run.progress", text: progressText });
        },
        onUsage: (usedTokens, contextWindowTokens, weeklyUsedPercent, fiveHourUsedPercent, weeklyResetsAt, fiveHourResetsAt) => {
          const limits = { weeklyUsedPercent, fiveHourUsedPercent, weeklyResetsAt, fiveHourResetsAt };
          managed.state = { ...managed.state, contextUsedTokens: usedTokens, contextWindowTokens, ...limits };
          void this.host.post(managed.panel, { type: "context.usage", usedTokens, contextWindowTokens, ...limits });
        },
        onAccountLimits: (limits) => void this.host.usage.recordAccountLimits(limits),
        onActivity: (activity) => {
          void this.host.post(managed.panel, { type: "run.activity", ...activity });
        },
        onGoal: (goal, error) => {
          void this.host.post(managed.panel, { type: "goal.updated", goal, error });
        },
        onStatusObserved: (status) => {
          // The followed run's status is read every 750 ms (`chat-runs` follow); the same status of the same run again
          // changes nothing but the screen's copy, which still gets it. Only a new status is logged and acted on.
          const observed = `${managed.controller?.runId ?? ""}\n${status}`;
          if (this.observedStatus.get(managed) === observed) {
            void this.host.post(managed.panel, { type: "run.observed", status });
            return;
          }
          this.observedStatus.set(managed, observed);
          controllerLog.info("run.status",{ panelId: managed.state.panelId, agentId: managed.state.agentId, runId: managed.controller?.runId, status });
          if (managed.state.projectRoot && runStatus.settled.includes(status)) this.host.centers.current?.documentsChanged(managed.state.projectRoot);
          if ((status === "completed" || status === "failed") && managed.controller?.runId) this.host.general.notifyRun(managed, status, managed.controller.runId);
          if (status === "completed" || status === "failed") {
            managed.botContext = status;
            this.host.bots.recordOutcome(status);
          }
          this.host.bots.broadcastCompanion();
          void this.host.post(managed.panel, { type: "run.observed", status });
          this.host.scheduleAgentList(managed);
        },
        onError: (message, level = "error") => {
          controllerLog[level === "cancelled" ? "info" : "error"]("run.error", { panelId: managed.state.panelId, agentId: managed.state.agentId, runId: managed.controller?.runId, level, notice: message });
          void this.host.post(managed.panel, { type: "host.notice", level, text: message });
        }
      }, managed.state.agentId, {
        maxSessions: (managed.state.role ?? "main") === "main" ? this.host.concurrentSessions() : 1,
        conductorChat: (managed.state.role ?? "main") === "main" && this.host.isConductorChat(managed.state),
        sessionLabel: agentId => managed.state.projectRoot
          ? this.host.controlCenterWindows().sessionLabel(managed.state.projectRoot, managed.state.panelId, agentId) : undefined,
        sessionIdentity: agentId => managed.state.projectRoot
          ? this.host.controlCenterWindows().sessionIdentity(managed.state.projectRoot, managed.state.panelId, agentId) : undefined,
        sessionOwners: () => managed.state.projectRoot
          ? this.host.controlCenterWindows().sessionIdentities(managed.state.projectRoot, managed.state.panelId) : [],
        sessionClosed: agentId => Boolean(managed.state.projectRoot)
          && this.host.controlCenterWindows().sessionClosed(managed.state.projectRoot!, managed.state.panelId, agentId),
        // "숨긴 담당자" (Human 2026-11-25, message c405bef5): the owner window's saved owner count, read at each decision.
        sessionHidden: agentId => Boolean(managed.state.projectRoot)
          && this.host.controlCenterWindows().sessionHidden(managed.state.projectRoot!, agentId),
        sessionsFull: () => Boolean(managed.state.projectRoot) && this.host.controlCenterWindows().sessionsFull(managed.state.projectRoot!),
        // The plugin numbers an owner before its first message is delivered, so the owner is told its number (unit E9).
        numberSession: agentId => managed.state.projectRoot
          ? this.host.controlCenterWindows().numberOwner(managed.state.projectRoot, managed.state.panelId, agentId) : Promise.resolve(undefined),
        sessionStarted: agentId => !managed.state.projectRoot
          || this.host.controlCenterWindows().sessionStarted(managed.state.projectRoot, managed.state.panelId, agentId),
        sessionWorkIsolation: agentId => this.host.workUnits.sessionWorkIsolation()[agentId],
        // The owner window's per-owner model (Human 2026-11-18, messages fa92db87 and f5f79959).
        sessionModel: agentId => this.host.ownerModels.ownerSessionModel(managed, agentId),
        sessionModelReset: agentId => { void this.host.ownerModels.resetOwnerModel(managed, agentId, "owner", "provider-moved"); },
        refreshSessionLabels: () => managed.state.projectRoot
          ? this.host.controlCenterWindows().refreshOwners(managed.state.projectRoot) : Promise.resolve(),
        ...((managed.state.role ?? "main") === "main" ? { migrateSession: (agentId: string, model: string, reasoningEffort: ExecutionOptions["reasoningEffort"]) =>
          this.migrateChatSession(managed, connection.client, agentId, model, reasoningEffort) } : {}),
        ...((managed.state.role ?? "main") === "main" ? { sessionProvider: async (agentId: string) =>
          (await connection.client.capabilities(agentId, undefined))?.send.sessionProvider } : {}),
        // The plugin routes the conductor chat's messages and logs the decision (unit E8, `conductor_queue.py route`).
        ...((managed.state.role ?? "main") === "main" && ledgerCommand(connection.client) ? {
          router: this.chatRouter(managed, ledgerCommand(connection.client)!), chatId: managed.state.panelId,
          secureInput: (messageId: string) => this.secureInputIds(managed).includes(messageId) } : {})
      });
    }
  }

  public async selectSession(managed: ManagedPanel, agentId: string): Promise<void> {
    if ((managed.state.role ?? "main") !== "main") {
      await this.host.post(managed.panel, {
        type: "host.notice",
        level: "warning",
        text: localize("ui.other.main.agent.sessions.can.only.be.loaded.from.a.main.agent.panel")
      });
      return;
    }
    if (managed.controllerInitialization) await managed.controllerInitialization;
    if (managed.disposed) return;
    if (managed.controller?.running || managed.controller?.queueLength || managed.pendingMessageIds?.size) {
      await this.host.post(managed.panel, {
        type: "host.notice",
        level: "warning",
        text: localize("ui.load.another.session.after.the.current.run.finishes")
      });
      return;
    }
    const existing = [...this.host.panels.values()].find(candidate =>
      candidate !== managed && !candidate.disposed && this.host.sameProject(candidate.state, managed.state) && candidate.state.agentId === agentId);
    if (existing) {
      existing.panel.reveal(undefined, true);
      return;
    }
    const connection = await this.host.connectPanelRuntime(managed);
    if (managed.disposed) return;
    if (!connection.available) {
      await this.host.post(managed.panel, { type: "host.notice", level: "error", text: connection.diagnostic });
      return;
    }
    try {
      const sessions = await connection.client.listSessions();
      if (managed.disposed) return;
      const selectedSession = sessions.find((session) => session.agentId === agentId && !this.host.removedChat({ ...managed.state, agentId }));
      if (!selectedSession) {
        await this.host.post(managed.panel, {
          type: "host.notice",
          level: "warning",
          text: localize("ui.the.selected.main.agent.session.was.not.found.in.the.current.project")
        });
        await this.host.post(managed.panel, { type: "sessions.list", sessions });
        return;
      }
      if (managed.controller?.running || managed.controller?.queueLength || managed.pendingMessageIds?.size) {
        await this.host.post(managed.panel, {
          type: "host.notice",
          level: "warning",
          text: localize("ui.load.another.session.after.the.current.run.finishes")
        });
        return;
      }
      const claimed = [...this.host.panels.values()].find(candidate =>
        candidate !== managed && !candidate.disposed && this.host.sameProject(candidate.state, managed.state) && candidate.state.agentId === agentId);
      if (claimed) {
        claimed.panel.reveal(undefined, true);
        return;
      }
      managed.controller?.dispose();
      managed.startedMessages = [];
      managed.controller = undefined;
      managed.runtimeClient = connection.client;
      managed.executionMode = undefined;
      managed.executionModeExplicit = false;
      managed.permissionMode = undefined;
      managed.state = {
        ...managed.state, agentId, conversationId: selectedSession.conversationId,
        contextUsedTokens: undefined, contextWindowTokens: undefined, weeklyUsedPercent: undefined, fiveHourUsedPercent: undefined,
        weeklyResetsAt: undefined, fiveHourResetsAt: undefined
      };
      await this.host.post(managed.panel, { type: "execution.updated", mode: managed.executionMode });
      if (managed.disposed) return;
      await this.host.rememberAgent(managed.state);
      if (managed.disposed) return;
      await this.host.post(managed.panel, { type: "session.bound", agentId, reset: true, conversationId: selectedSession.conversationId });
      if (managed.disposed) return;
      await this.host.restoreConversationHistory(managed, connection.client);
      if (managed.disposed) return;
      await this.host.reconnectController(managed);
      if (managed.disposed) return;
      await this.host.workUnits.refresh(managed);
      const capabilities = await connection.client.capabilities(agentId);
      if (managed.disposed) return;
      await this.host.post(managed.panel, { type: "capabilities.updated", capabilities });
      await this.host.post(managed.panel, { type: "permission.updated", mode: panelPermissionMode(managed, capabilities.permissionMode) });
      if (managed.disposed) return;
      await this.host.post(managed.panel, { type: "execution.updated", mode: capabilities.executionMode });
      if (managed.disposed) return;
      const observed = await connection.client.goal(agentId, "get");
      if (managed.disposed) return;
      await this.host.post(managed.panel, { type: "goal.updated", goal: observed.goal ?? null, error: observed.error });
    } catch (error) {
      if (managed.disposed) return;
      await this.host.post(managed.panel, {
        type: "host.notice",
        level: "error",
        text: error instanceof Error ? error.message : String(error)
      });
    }
  }

  /**
   * Releases a chat from a session the runtime no longer has, once, so opening or clearing it does not fail again in every
   * step (Human 2026-12-06, b74a0a48: session.json, agent not found and .dispatch.lock for one deleted session). Nothing is
   * created for the missing session and nothing is shown as restored: the view keeps what it still shows, a notice names
   * the session, and the next message starts a new session as in a new chat.
   */
  public async detachMissingSession(managed: ManagedPanel, agentId: string): Promise<boolean> {
    if (managed.disposed || managed.state.agentId !== agentId) return false;
    hostLog.warn("chat.session.missing", { panelId: managed.state.panelId, agentId });
    managed.controller?.dispose();
    managed.controller = undefined;
    managed.startedMessages = [];
    managed.worktree = undefined;
    managed.state = {
      ...managed.state, agentId: undefined, conversationId: undefined, sessionConversations: undefined,
      contextUsedTokens: undefined, contextWindowTokens: undefined, weeklyUsedPercent: undefined, fiveHourUsedPercent: undefined,
      weeklyResetsAt: undefined, fiveHourResetsAt: undefined
    };
    await this.host.rememberAgent(managed.state);
    await this.host.post(managed.panel, { type: "session.detached", agentId });
    await this.host.post(managed.panel, { type: "host.notice", level: "warning", text: localize("chat.session.missing.0", agentId) });
    return true;
  }

  private readonly conversationClears = new WeakMap<ManagedPanel, Promise<void>>();

  public async transitionConversation(managed: ManagedPanel): Promise<void> {
    const clearing = this.conversationClears.get(managed);
    if (clearing) return clearing;
    if (managed.sessionTransition) await managed.sessionTransition;
    const transition = Promise.resolve().then(async () => {
      try {
        await this.host.post(managed.panel, { type: "conversation.clearing", busy: true });
        await this.clearConversation(managed);
      } catch (error) {
        await this.host.post(managed.panel, {
          type: "host.notice", level: "error",
          text: localize("ui.unable.to.clear.the.conversation.0", error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error))
        });
      } finally {
        await this.host.post(managed.panel, { type: "conversation.clearing", busy: false });
      }
    });
    this.conversationClears.set(managed, transition);
    managed.sessionTransition = transition;
    try {
      await transition;
    } finally {
      this.conversationClears.delete(managed);
      if (managed.sessionTransition === transition) managed.sessionTransition = undefined;
    }
  }

  public async clearConversation(managed: ManagedPanel): Promise<void> {
    await this.host.ensureController(managed);
    if (!managed.controller) return;
    const controller = managed.controller, ownerState = managed.state;
    let conversationId = ownerState.conversationId;
    const current = () => !managed.disposed && managed.controller === controller && managed.state.agentId === ownerState.agentId &&
      managed.state.conversationId === conversationId && this.host.sameProject(managed.state, ownerState);
    if (!current()) return;
    try {
      if (!current()) return;
      const reset = await controller.resetConversation();
      if (!current()) return;
      conversationId = reset.conversationId;
      managed.state = {
        ...managed.state,
        conversationId: reset.conversationId,
        sessionConversations: undefined,
        contextUsedTokens: undefined,
        contextWindowTokens: undefined,
        weeklyUsedPercent: undefined,
        fiveHourUsedPercent: undefined,
        weeklyResetsAt: undefined,
        fiveHourResetsAt: undefined
      };
      await this.host.rememberAgent(managed.state);
      if (!current()) return;
      await this.host.post(managed.panel, { type: "conversation.cleared", conversationId: reset.conversationId });
      const refreshedConnection = await this.host.connectPanelRuntime(managed);
      const refreshed = refreshedConnection.available
        ? await refreshedConnection.client.capabilities(managed.state.agentId, managed.state.model).catch(() => undefined)
        : undefined;
      if (!current()) return;
      if (refreshed) await this.host.post(managed.panel, { type: "capabilities.updated", capabilities: refreshed });
      this.host.scheduleAgentList(managed, true);
    } catch (error) {
      if (!current()) return;
      // A session deleted while the chat was open: release the chat, then clear it as a chat without a session.
      if (sessionMissing(error) && ownerState.agentId && await this.detachMissingSession(managed, ownerState.agentId)) return this.clearConversation(managed);
      await this.host.post(managed.panel, {
        type: "host.notice", level: "error",
        text: localize("ui.unable.to.clear.the.conversation.0", error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error))
      });
    }
  }

  public async sendChat(
    managed: ManagedPanel,
    text: string,
    attachments: readonly AttachmentReference[],
    execution: Extract<MessagesTypes.ClientMessage, { type: "chat.send" }>["execution"],
    id: string,
    executionMode = managed.executionMode ?? this.host.defaultExecutionMode(),
    executionModeExplicit = managed.executionModeExplicit
  ): Promise<void> {
    if (managed.sessionTransition) {
      await managed.sessionTransition;
      if (managed.disposed) return;
    }
    if ((managed.state.role ?? "main") === "main" && execution.agentPermissions?.main) {
      executionMode = execution.agentPermissions.main;
      executionModeExplicit = true;
    }
    // A message's permission mode decides its sandbox ceiling (design-main-chat 26.2), also for a queued message.
    if ((managed.state.role ?? "main") === "main" && execution.permissionMode) {
      executionMode = executionModeForPermission(execution.permissionMode);
      executionModeExplicit = true;
    }
    const goalMode = (managed.state.role ?? "main") === "main" && execution.taskMode !== "verification" && execution.goal;
    const goalObjective = goalMode ? text.trim() : undefined;
    if (goalMode && (!goalObjective)) {
      throw new Error(localize("ui.describe.the.goal.you.want.to.achieve.for.example.make.the.attached.page.usable.on.mobile"));
    }
    await this.host.ensureController(managed);
    if (!managed.controller) throw new Error(localize("ui.unable.to.connect.to.the.runtime.queued.messages.have.been.preserved"));
    const preparedAttachments = await Promise.all(attachments.map(async (attachment) => {
      if (attachment.kind !== "image") return attachment;
      const uri = await this.host.attachments.imageAttachmentPath(managed.state.panelId, attachment.id);
      if (!uri) throw new Error(localize("ui.unable.to.locate.the.original.image.attachment.0", attachment.name));
      const mediaType = imageMediaType(uri.fsPath);
      if (!mediaType) throw new Error(localize("ui.unsupported.image.attachment.0", attachment.name));
      const info = await vscode.workspace.fs.stat(uri);
      return { ...attachment, uri: uri.toString(), mediaType, size: info.size, previewUri: undefined };
    }));
    if (execution.editRunId) {
      const owner = managed.state.agentId, target = execution.sessionTarget;
      const connection = await this.host.connectPanelRuntime(managed);
      if (!owner || !target || !connection.available || (managed.state.role ?? "main") !== "main"
        || !(await connection.client.chatSessionIds?.(owner) ?? [owner]).includes(target)) throw new Error(localize("chat.edit.unavailable"));
      const result = await managed.controller.rewindConversation(target, execution.editRunId, id);
      if (target === owner) {
        managed.state = { ...managed.state, conversationId: result.conversationId };
        await this.host.rememberAgent(managed.state);
      }
      await this.host.post(managed.panel, { type: "conversation.edited", agentId: target,
        conversationId: result.conversationId, undoneRuns: result.undoneRuns });
    }
    const switched = (managed.state.role ?? "main") === "main"
      ? await this.providerSwitch(managed, { model: execution.model, reasoningEffort: execution.reasoningEffort, fast: execution.fast, agentModels: execution.agentModels })
      : undefined;
    if (switched) execution = { ...execution, ...(switched.model ? { model: switched.model, reasoningEffort: switched.reasoningEffort as typeof execution.reasoningEffort,
      fast: switched.fast === true } : {}), agentModels: switched.agentModels as typeof execution.agentModels };
    const providerSwitch = switched?.switches.filter(item => item.role !== "main") ?? [];
    this.host.chatQueue.dispatch(managed, { id, text, attachments, prepared: preparedAttachments, docsAudit: execution.docsAudit, execution: {
      messageId: id, receivedAt: this.host.chatQueue.outbox(managed)?.get(id)?.receivedAt ?? new Date().toISOString(),
      ...(execution.intentAnswer ? { intentAnswer: execution.intentAnswer } : {}),
      ...(execution.interviewAnswer ? { interviewAnswer: execution.interviewAnswer } : {}),
      ...(execution.documentContext ? { documentContext: execution.documentContext } : {}),
      ...((managed.state.role ?? "main") === "main" && (!managed.state.agentId || executionModeExplicit) ? { executionMode } : {}),
      ...((managed.state.role ?? "main") === "main" ? { ...taskExecution(execution.taskMode), businessMode: execution.businessMode ?? "normal" } : {}),
      model: execution.model,
      agentModels: execution.agentModels,
      agentPermissions: execution.agentPermissions,
      // Only Main delegates; a message sent before the stored toggle loaded falls back to it.
      ...((managed.state.role ?? "main") === "main" ? { workIsolation: execution.workIsolation ?? this.host.workUnits.workIsolation() } : {}),
      ...((managed.state.role ?? "main") === "main" && execution.permissionMode ? { permissionMode: execution.permissionMode } : {}),
      ...((managed.state.role ?? "main") === "main" && execution.outputStyle ? { outputStyle: execution.outputStyle } : {}),
      reasoningEffort: execution.reasoningEffort,
      fast: execution.fast,
      goalMode,
      goalObjective,
      ...(execution.conversationTarget ? { conversationTarget: execution.conversationTarget } : {}),
      ...((managed.state.role ?? "main") === "main" && execution.sessionTarget ? { sessionTarget: execution.sessionTarget } : {}),
      ...((managed.state.role ?? "main") === "main" && execution.sessionTarget && execution.interviewTarget === true ? { interviewTarget: true as const } : {}),
      ...((managed.state.role ?? "main") === "main" && execution.sessionTarget && execution.mentionGroup?.length ? { mentionGroup: execution.mentionGroup } : {}),
      ...((managed.state.role ?? "main") === "main" && execution.sessionTarget && execution.everyone === true ? { everyone: true as const } : {}),
      ...((managed.state.role ?? "main") === "main" && execution.newSession === true ? { newSession: true as const } : {}),
      ...(execution.shellResults?.length ? { shellContext: userShellContext(execution.shellResults) } : {}),
      ...(providerSwitch.length ? { providerSwitch } : {}),
      ...((managed.state.role ?? "main") !== "main" ? { actor: "human" as const } : {}),
      ...(managed.state.verifiedWorkRunId ? { verifiedWorkRunId: managed.state.verifiedWorkRunId } : {})
    } });
  }

  /**
   * Move one idle session of this chat to the provider of the chosen model (Human request 2026-11-10, message 171d5b20).
   * The same session continues there; its first run on the new provider reads the recorded conversation.
   */
  public async migrateChatSession(managed: ManagedPanel, client: AgentRuntimeClient, agentId: string, model: string,
    reasoningEffort: ExecutionOptions["reasoningEffort"]): Promise<void> {
    if (!client.migrateSession) throw new Error(localize("session.migrate.unavailable"));
    const root = managed.state.projectRoot;
    const number = root ? this.host.controlCenterWindows().sessionIdentities(root, managed.state.panelId).find(item => item.agentId === agentId)?.number : undefined;
    hostLog.info("session.migrate.started", { panelId: managed.state.panelId, agentId, model });
    const moved = await client.migrateSession(agentId, model, reasoningEffort, `chat:${managed.state.panelId}:model:${new Date().toISOString()}`);
    hostLog.info("session.migrate.prepared", { panelId: managed.state.panelId, agentId, from: moved.fromProvider, to: moved.toProvider, turns: moved.turns });
    await this.host.post(managed.panel, { type: "host.notice", level: "info",
      text: localize(number ? "session.migrate.done.owner" : "session.migrate.done", number ?? "", moved.fromProvider, moved.toProvider, moved.turns) });
    if (agentId === managed.state.agentId) {
      const capabilities = await client.capabilities(agentId, model).catch(() => undefined);
      if (capabilities && !managed.disposed) await this.host.post(managed.panel, { type: "capabilities.updated", capabilities });
    }
  }

  /**
   * The Human chose a model on another provider for this chat: move its idle primary session at once and let the new
   * provider session read the recorded conversation in the background, so the next reply does not wait for it.
   * A busy session moves before its next message instead.
   */
  public async migrateNow(managed: ManagedPanel, model: string, reasoningEffort?: ExecutionOptions["reasoningEffort"]): Promise<void> {
    const controller = managed.controller;
    if (!controller?.primaryAgentId) return;
    try {
      if (!controller.primaryIdle()) {
        await this.host.post(managed.panel, { type: "host.notice", level: "info", text: localize("session.migrate.later") });
        return;
      }
      if (!await controller.migratePrimary(model, reasoningEffort)) return;
      void controller.send(providerMigrationMessage(model), [], { taskMode: "direct", sessionTarget: controller.primaryAgentId, ownerWork: true, model,
        ...(reasoningEffort ? { reasoningEffort } : {}) }, undefined, error => hostLog.warn("session.migrate.read.failed", { error: String(error) }));
    } catch (error) {
      hostLog.warn("session.migrate.failed", { panelId: managed.state.panelId, error: describeError(error) });
      await this.host.post(managed.panel, { type: "host.notice", level: "error", text: localize("session.migrate.failed", error instanceof Error ? error.message : String(error)) });
    }
  }

  /** One send's models after the plugin's automatic provider switch (unit E5), announcing a changed switch in the chat. */
  public async providerSwitch(managed: ManagedPanel, current: { readonly model?: string; readonly reasoningEffort?: string;
    readonly fast?: boolean; readonly agentModels?: AgentModels }): Promise<SwitchedSend | undefined> {
    const { chat, send } = await this.host.composerSettings.sendSwitch(managed.state.projectRoot, managed.state, current);
    const notice = switchNotice(managed.providerSwitchSignature, chat);
    if (notice) {
      managed.providerSwitchSignature = notice.signature;
      hostLog.info("provider.switch", { panelId: managed.state.panelId, switches: chat });
      await this.host.post(managed.panel, { type: "host.notice", level: "info", text: notice.text });
    }
    return send;
  }

  /** A task stopped by its provider's usage limit continues on the plugin's fallback (unit E5); true when it moved. */
  public async quotaHandoff(managed: ManagedPanel, flow: Record<string, unknown>): Promise<boolean> {
    const connection = await this.host.connectPanelRuntime(managed);
    const client = connection.available ? connection.client : undefined;
    const text = await this.host.composerSettings.quotaHandoff(managed.state.projectRoot, flow, client?.handoffWorker ? {
      sessionProvider: async agentId => (await client.capabilities(agentId, undefined)).send.sessionProvider,
      handoffWorker: (...args) => client.handoffWorker!(...args) } : undefined);
    if (text) await this.host.post(managed.panel, { type: "host.notice", level: "info", text });
    return text !== undefined;
  }

  public async restoreCapturedRun(selected: CapturedAgentRun, state?: ChatPanelState): Promise<CapturedAgentRun | undefined> {
    const connection = await this.host.connectRuntime(state?.projectRoot);
    if (!connection.available) return selected;
    if (!connection.client.childRun) return undefined;
    const child = await connection.client.childRun(selected.parentAgentId, selected.agentId, selected.runId);
    if (!child || child.agentId !== selected.agentId || child.runId !== selected.runId) return undefined;
    return { parentAgentId: selected.parentAgentId, agentId: child.agentId, runId: child.runId,
      ...(child.model ? { model: child.model } : {}),
      ...(child.reasoningEffort ? { reasoningEffort: child.reasoningEffort } : {}),
      ...(child.workProfile ? { workProfile: child.workProfile } : {}),
      ...capturedState(child) };
  }

  /** Open a new chat that continues this conversation from the end of one finished run (contract WC-cli-feature-parity F04). */
  public async forkChat(managed: ManagedPanel, runId: string, agentId?: string): Promise<void> {
    const source = agentId ?? managed.state.agentId;
    const projectRoot = managed.state.projectRoot;
    try {
      if (!source || !projectRoot) throw new Error(localize("chat.fork.unavailable"));
      const connection = await this.host.connectPanelRuntime(managed);
      if (!connection.available) throw new Error(connection.diagnostic);
      if (!connection.client.forkConversation) throw new Error(localize("chat.fork.unavailable"));
      const forked = await connection.client.forkConversation(source, runId);
      await this.host.openSidebarAgent({ ...createDraftChatState(this.host.newChatPreferences("main")), agentId: forked, role: "main", projectRoot,
        title: localize("chat.fork.title", managed.state.title || localize("messageFlow.tab")) });
    } catch (error) {
      void vscode.window.showErrorMessage(localize("chat.fork.failed", error instanceof Error ? error.message : String(error)));
    }
  }

  public async openChildAgent(managed: ManagedPanel, agentId: string, runId?: string): Promise<void> {
    if (!managed.state.agentId || (managed.state.role ?? "main") !== "main") return;
    const connection = await this.host.connectPanelRuntime(managed);
    if (!connection.available) {
      await this.host.post(managed.panel, { type: "host.notice", level: "error", text: connection.diagnostic });
      return;
    }
    try {
      let child: ChildAgentSession | undefined;
      if (runId && connection.client.childRun) {
        // The run may belong to the primary or to one of the chat's internal sessions.
        for (const sessionId of await connection.client.chatSessionIds?.(managed.state.agentId) ?? [managed.state.agentId]) {
          child = await connection.client.childRun(sessionId, agentId, runId);
          if (child) break;
        }
      } else {
        child = (await this.host.helpers.childSessions(connection.client, managed.state.agentId) as readonly ChildAgentSession[])
          .find(candidate => candidate.agentId === agentId && (!runId || candidate.runId === runId));
      }
      if (!child) {
        await this.host.post(managed.panel, {
          type: "host.notice",
          level: "warning",
          text: localize("ui.unable.to.find.the.work.or.verification.session.called.by.main.agent")
        });
        return;
      }
      const capturedRun = child.runId ? { parentAgentId: child.parentAgentId ?? managed.state.agentId, agentId: child.agentId, runId: child.runId,
        ...(child.model ? { model: child.model } : {}),
        ...(child.reasoningEffort ? { reasoningEffort: child.reasoningEffort } : {}),
        ...(child.workProfile ? { workProfile: child.workProfile } : {}), ...capturedState(child) } : undefined;
      const existing = [...this.host.panels.values()].find(candidate =>
        !candidate.disposed && this.host.sameProject(candidate.state, managed.state) && candidate.state.agentId === child.agentId);
      if (existing) {
        if (capturedRun) {
          existing.state = { ...existing.state, capturedRun };
          await this.host.post(existing.panel, { type: "agent.run.selected", capturedRun });
        }
        existing.panel.reveal(undefined, false);
        return;
      }
      const label = child.role === "work" ? "Work agent" : "Verification agent";
      const state: ChatPanelState = {
        ...createDraftChatState(this.host.newChatPreferences(child.role)),
        title: `${label} · ${child.agentId}`,
        agentId: child.agentId,
        projectRoot: managed.state.projectRoot,
        capturedRun,
        role: child.role,
        ...(child.verifiedWorkRunId ? { verifiedWorkRunId: child.verifiedWorkRunId } : {})
      };
      const panel = createLoadingWebviewPanel(
        this.host.viewType,
        state.title,
        vscode.ViewColumn.Active,
        this.host.webviewOptions(state.panelId)
      );
      await this.host.attach(panel, state, connection.client);
    } catch (error) {
      await this.host.post(managed.panel, {
        type: "host.notice",
        level: "error",
        text: error instanceof Error ? error.message : String(error)
      });
    }
  }

  /**
   * Composer shell mode (Human 2026-11-15, "! 누르면 쉘 실행 … 클로드 코드와 같은 방식"): the host runs the command itself, in
   * the folder the chat's agent works in — its Work isolation worktree while one is connected, else the project — and
   * never through a model, the router or a runtime session. Logs name the operation only, never the command or output.
   */
  public runUserShell(managed: ManagedPanel, id: string, command: string): void {
    const owner = managed.state?.panelId;
    if (!owner) return;
    const cwd = managed.worktree?.workingDirectory ?? managed.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? homedir();
    hostLog.info("shell.run", { panelId: owner, id });
    this.host.userShell.start(owner, id, command, cwd, {
      started: () => { void this.host.post(managed.panel, { type: "shell.started", id, cwd }); },
      output: snapshot => { void this.host.post(managed.panel, { type: "shell.output", id, output: snapshot.output, truncated: snapshot.truncated }); },
      finished: result => {
        hostLog.info("shell.finished", { panelId: owner, id, exitCode: result.exitCode, signal: result.signal, stopped: result.stopped, durationMs: result.durationMs, failed: Boolean(result.error) });
        void this.host.post(managed.panel, { type: "shell.finished", id, exitCode: result.exitCode, signal: result.signal, durationMs: result.durationMs,
          output: result.output, truncated: result.truncated, stopped: result.stopped, ...(result.error ? { error: result.error } : {}) });
      }
    });
  }

  /**
   * The plugin router of one chat (unit E8). A message's router model is its own `agentModels.router`; one sent without
   * it uses the chat's router setting and the chat's model, as the composer shows them.
   */
  private chatRouter(managed: ManagedPanel, command: LedgerCommand): ConductorRouter {
    const router = pluginRouter(command);
    return {
      route: (primary, chatId, message, state) => {
        const execution = message.execution;
        const chosen = execution.agentModels?.router ?? this.host.routerModel(managed.state);
        const model = chosen?.model ? chosen : { model: execution.model ?? managed.state.model, reasoningEffort: execution.model ? execution.reasoningEffort : managed.state.reasoning,
          fast: execution.model ? execution.fast : managed.state.fastMode };
        return router.route(primary, chatId, { ...message, execution: { ...execution, agentModels: { ...execution.agentModels, router: model } } }, state);
      },
      reroute: (primary, chatId, state) => router.reroute(primary, chatId, state),
      target: (primary, chatId, request) => router.target(primary, chatId, request)
    };
  }

  /** Only screen-presentation IDs live here, never an additional copy of the original text. */
  public secureInputIds(managed: ManagedPanel): readonly string[] {
    return this.host.context.workspaceState.get<readonly string[]>("agentFactory.screenMasks:" + (managed.state.projectRoot ?? ""), []);
  }

  public rememberSecureInput(managed: ManagedPanel, id: string): Promise<void> {
    const write = this.secureInputWrite.then(async () => {
      const ids = this.secureInputIds(managed);
      if (!ids.includes(id)) await this.host.context.workspaceState.update(
        "agentFactory.screenMasks:" + (managed.state.projectRoot ?? ""), [...ids, id]);
    });
    this.secureInputWrite = write.catch(() => undefined);
    return write;
  }
}

/** The plugin's `conductor_queue.py` command of a runtime client that has one (unit E11), for the plugin router. */
export function ledgerCommand(client: AgentRuntimeClient): LedgerCommand | undefined {
  const command = (client as { queueCommand?: LedgerCommand }).queueCommand;
  return command && (args => command.call(client, args));
}

/** The run's state a helper window shows at its top: the recorded status and the plugin's judgement (helper screens L7). */
function capturedState(child: ChildAgentSession): Pick<CapturedAgentRun, "status" | "judgement"> {
  return { ...(child.status && child.status !== "unknown" ? { status: child.status } : {}), ...(child.judgement ? { judgement: child.judgement } : {}) };
}
