/**
 * The chat panels' side of the control center windows (refactoring unit 30 lane 3, moved from the chat panel manager): the
 * windows created once with the chats' ports (worker control, team records, notes, documents and the settings screen),
 * a chat shown inline in the work tab and its retry or removal of a failed routing, the recorded task, request or run a
 * window opens, request tracking between a chat and the owner window, and the chat's requests that open a control center
 * screen. The windows decide nothing the plugin owns; this part only connects them to the open chats (`PanelHost`).
 */
import type * as WorkChatTypes from "../../../../protocol/features/work-chat";
import type * as MessagesTypes from "../../../../protocol/messages";
import type { RequestTrackingMessage } from "../../../../protocol/features/control-center";
import type { ArtifactCallArguments } from "../../../../protocol/features/artifacts";
import { listArguments as artifactListArguments } from "../../../../modules/artifacts/index";
import { isControlSettingsMessage } from "../../../../modules/control-center";
import { createDraftChatState, type ChatPanelState } from "../../../../modules/chat-panels/index";
import { unclassifiedFailure } from "../../../../modules/chat-queue/index";
import { localize } from "../../../../common/localization";
import { modelAliasReader } from "../../../agent-factory/providers/models/model-aliases";
import { modelSelectionCatalog } from "../../../agent-factory/providers/models/model-catalog";
import type { AgentRuntimeClient } from "../../../agent-factory/runtime/client/agent-client";
import { ControlCenterWindows } from "../../windows/control-center-window";
import { DocumentLibrary } from "../../windows/document-library";
import { ArchifyEditor, pluginScriptsDirectory } from "../../windows/archify-editor";
import { NoteStore } from "../../settings/note-store";
import { NoteAttachmentStore } from "../../attachments/note-attachment-store";
import { parseClientMessage } from "../../../../protocol/validator";
import { EmbeddedChatSurface } from "../embedded-chat-surface";
import { createLoadingWebviewPanel } from "../../webview-loading";
import type { ManagedPanel, RuntimeConnection } from "./managed-panel";
import type { PanelHost } from "./panel-host";
import { dirname } from "node:path";
import * as vscode from "vscode";

/** The chat's requests this part answers (protocol ClientMessage members). */
export type CenterRequest = Extract<MessagesTypes.ClientMessage, { type: RequestTrackingMessage["type"] | "control.logs.open" | "control.home.settings"
  | "control.view.open" | "control.center.open" | "project.task.open" }>;
const HANDLED: ReadonlySet<string> = new Set<CenterRequest["type"]>(["requests.request", "requests.acknowledge", "requests.reveal", "requests.reveal.result",
  "control.logs.open", "control.home.settings", "control.view.open", "control.center.open", "project.task.open"]);

export class ChatCenters {
  /** The windows once created; a chat may change only what an open window shows. */
  public current?: ControlCenterWindows;
  public readonly workChatPeers = new Map<vscode.WebviewPanel, Map<string, { managed: ManagedPanel; writable: boolean }>>();
  private workChatOpening: Promise<void> = Promise.resolve();

  public constructor(private readonly host: PanelHost) {}

  public handles(message: { readonly type: string }): message is CenterRequest { return HANDLED.has(message.type); }

  public async handle(managed: ManagedPanel, message: CenterRequest): Promise<void> {
    // A chat may open one control-center screen as its own editor for the chat's project.
    const projectRoot = () => {
      const value = managed.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!value) throw new Error(localize("ui.no.workspace"));
      return value;
    };
    switch (message.type) {
      case "requests.request":
      case "requests.acknowledge":
      case "requests.reveal":
      case "requests.reveal.result":
        await this.requestTracking(managed, message);
        return;
      case "control.logs.open": {
        const { type: _type, ...selection } = message;
        await this.host.controlCenterWindows().showLogs(projectRoot(), selection);
        return;
      }
      case "control.home.settings": {
        const root = managed.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (root) await this.host.controlCenterWindows().showSettings(root, message.section);
        return;
      }
      case "control.view.open": {
        if (message.view === "secrets") { await this.host.openSecretManager(message.section); return; }
        const root = projectRoot();
        await this.host.controlCenterWindows().open(root, undefined, message.view);
        return;
      }
      case "control.center.open": {
        if (message.view === "flow") { await this.host.controlCenterWindows().showFlow(projectRoot(), managed.state.panelId, message.messageId); return; }
        if (message.view === "notes") {
          await this.host.controlCenterWindows().showNotes(projectRoot(), { sourceChatId: managed.state.panelId, chatTitle: managed.state.title, draft: message.draft });
          return;
        }
        const selection = message.workflowId && message.taskId ? { workflowId: message.workflowId, taskId: message.taskId } : undefined;
        await this.host.openControlCenter(managed.state, selection);
        return;
      }
      case "project.task.open":
        await this.openProjectTask(projectRoot(), message);
        return;
    }
  }

  /** The project's control center windows, created once with the chats' ports (owner window, notes, documents, settings). */
  public windows(): ControlCenterWindows {
    this.host.noteStore ??= new NoteStore(this.host.context.globalState, this.host.context.workspaceState);
    if (this.current) return this.current;
    this.current = new ControlCenterWindows(this.host.templates, async projectRoot => {
      const connection = await this.runtime(projectRoot);
      if (!connection.available) throw new Error(connection.diagnostic);
      if (!connection.client.listProjectTasks) throw new Error("Project task records are unavailable in this runtime");
      return connection.client.listProjectTasks();
    }, (projectRoot, action) => this.openProjectTask(projectRoot, action), {
      openChat: (projectRoot, agentId, runId) => this.openPerformerChat(projectRoot, agentId, runId),
      command: async (projectRoot, action) => {
        const client = await this.client(projectRoot);
        if (!client.applyWorkerCommand) throw Object.assign(new Error("Worker commands are unavailable in this runtime"), { code: "worker_control_unavailable" });
        return client.applyWorkerCommand(action.agentId, action.text, action.commandId, { loopId: action.loopId, runId: action.runId, rework: action.rework });
      },
      stop: async (projectRoot, action) => {
        const client = await this.client(projectRoot);
        if (!client.stopWorkerTask) throw Object.assign(new Error("Force stop is unavailable in this runtime"), { code: "worker_control_unavailable" });
        await client.stopWorkerTask(action.agentId, action.loopId, action.workflowId, action.taskId);
        return {};
      },
      handoff: async (projectRoot, action, reference) => {
        // Only a model the host currently detects can receive the task.
        const catalog = await modelSelectionCatalog();
        if (!catalog.candidates.some(candidate => candidate.id === action.toModel)) {
          throw Object.assign(new Error(`Model ${action.toModel} is not among the detected models`), { code: "worker_handoff_model" });
        }
        const client = await this.client(projectRoot);
        if (!client.handoffWorker) throw Object.assign(new Error("Provider handoff is unavailable in this runtime"), { code: "worker_control_unavailable" });
        return client.handoffWorker(action.agentId, action.loopId, action.toModel, action.reason, reference);
      },
      supervise: async projectRoot => {
        const client = await this.client(projectRoot);
        if (!client.superviseProject) throw new Error("Supervision is unavailable in this runtime");
        return client.superviseProject();
      },
      models: async () => (await modelSelectionCatalog()).candidates.map(candidate => ({ id: candidate.id, provider: candidate.provider })),
      artifacts: (projectRoot, op, args) => this.artifacts(projectRoot, op, args)
    }, this.host.context.globalState, {
      // Team records come from the bound runtime's own loop.py; an installed plugin without them reports "unsupported".
      roster: async projectRoot => {
        const client = await this.client(projectRoot);
        return client.teamRoster ? client.teamRoster() : { status: "unsupported" };
      },
      history: async (projectRoot, agentId) => {
        const client = await this.client(projectRoot);
        return client.teamHistory ? client.teamHistory(agentId) : { status: "unsupported", agentId };
      },
      logRuns: async (projectRoot, includeAnalysis) => {
        const client = await this.client(projectRoot);
        if (!client.logRuns) throw new Error("Log reader unavailable");
        return client.logRuns(includeAnalysis);
      },
      runLogs: async (projectRoot, query) => {
        const client = await this.client(projectRoot);
        if (!client.runLogs) throw new Error("Log reader unavailable");
        return client.runLogs(query);
      },
      runDocument: async (projectRoot, agentId, runId, document) => (await this.client(projectRoot)).teamRunDocument?.(agentId, runId, document),
      helperNumbers: async (projectRoot, helpers) => await (await this.client(projectRoot)).helperNumbers?.(helpers) ?? {},
      runResult: async (projectRoot, agentId, runId) => (await (await this.client(projectRoot)).result(agentId, runId)).text,
      rooms: async projectRoot => {
        const client = await this.client(projectRoot);
        return client.teamRooms ? client.teamRooms() : [];
      },
      toolCatalog: async projectRoot => {
        const client = await this.client(projectRoot);
        if (!client.toolCatalog) throw new Error(localize("tools.unavailable"));
        return client.toolCatalog();
      },
      room: async (projectRoot, room) => {
        const client = await this.client(projectRoot);
        if (!client.teamRoom) throw new Error("Team room reader unavailable");
        return client.teamRoom(room);
      },
      runStatus: async (projectRoot, agentId, runId) => (await (await this.client(projectRoot)).status(agentId, runId)).status,
      runExecution: async (projectRoot, agentId, runId) => (await this.client(projectRoot)).runExecution?.(agentId, runId),
      runContext: async (projectRoot, agentId, runId) => (await this.client(projectRoot)).runContext?.(agentId, runId),
      compactedContext: async (projectRoot, agentId) => (await this.client(projectRoot)).compactedContext?.(agentId),
      docsAudits: projectRoot => this.host.docsAudits.records(projectRoot),
      requestStalls: async projectRoot => (await (await this.client(projectRoot)).requestStalls?.()) ?? [],
      messageRuns: async (projectRoot, conductorId, messageIds) => {
        const client = await this.client(projectRoot);
        if (!client.messageAcceptances) throw new Error("Message references are unavailable in this runtime");
        return client.messageAcceptances(messageIds, conductorId);
      },
      reportRuns: async (projectRoot, conductorId, parentRunIds) => {
        const client = await this.client(projectRoot);
        if (!client.reportRuns) throw new Error("Report references are unavailable in this runtime");
        return client.reportRuns(parentRunIds, conductorId);
      },
      requestView: async (projectRoot, agentId, runId) => {
        const client = await this.client(projectRoot);
        if (!client.requestView) throw new Error("Request presentation is unavailable");
        return client.requestView(agentId, runId);
      },
      live: async (projectRoot, roster) => {
        const client = await this.client(projectRoot);
        return client.teamLive ? client.teamLive(roster) : roster;
      }
    }, {
      store: this.host.noteStore,
      attachments: new NoteAttachmentStore(this.host.context.globalStorageUri.fsPath),
      insert: async (projectRoot, text, sourceChatId, files = []) => {
        const candidates = [...this.host.panels.values()].filter(panel => !panel.disposed && (panel.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath) === projectRoot);
        let target = sourceChatId ? candidates.find(panel => panel.state.panelId === sourceChatId) : undefined;
        if (sourceChatId && !target) throw new Error(localize("notes.chat.closed"));
        if (!sourceChatId) {
          if (!candidates.length) throw new Error(localize("notes.chat.closed"));
          target = (await vscode.window.showQuickPick(candidates.map(panel => ({ label: panel.state.title, panel })), { title: localize("notes.choose.chat") }))?.panel;
          if (!target) return;
        }
        if (!target || target.disposed) throw new Error(localize("notes.chat.closed"));
        target.panel.reveal(undefined, false);
        if (!await target.panel.webview.postMessage({ type: "composer.reference", text })) throw new Error(localize("notes.chat.closed"));
        // The note's managed copies join the composer like picked files; nothing is sent.
        if (files.length) await this.host.attachments.addNamedFiles(target, files);
      },
      draftAccepted: async (sourceChatId, draft) => {
        const target = this.host.panels.get(sourceChatId);
        if (target && !target.disposed) await this.host.post(target.panel, { type: "notes.draft.accepted", id: draft.id, scope: draft.scope });
      }
    }, modelAliasReader(), {
      // The plugin's own skills are the plugin folder above its scripts directory.
      library: new DocumentLibrary(async () => dirname(await pluginScriptsDirectory(this.host.context)), undefined,
        async root => (await (await this.client(root)).recordRoots?.()) ?? []),
      experience: async (root, action, input) => {
        if (!vscode.workspace.isTrusted) throw new Error(localize("docs.untrusted"));
        const client = await this.client(root);
        if (!client.experience) throw new Error(localize("experience.unavailable"));
        return client.experience(action, input);
      },
      sync: async (root, planId, options) => {
        if (!vscode.workspace.isTrusted) throw new Error(localize("docs.untrusted"));
        const client = await this.client(root);
        if (!client.syncDocuments) throw new Error(localize("experience.unavailable"));
        return client.syncDocuments(planId, options);
      },
      stageEvidence: async (root, title, documentContext) => {
        const candidates = [...this.host.panels.values()].filter(panel => !panel.disposed && panel.state.role !== "work" &&
          (panel.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath) === root);
        if (!candidates.length) throw new Error(localize("notes.chat.closed"));
        const target = candidates.length === 1 ? candidates[0]
          : (await vscode.window.showQuickPick(candidates.map(panel => ({ label: panel.state.title, panel })), { title: localize("notes.choose.chat") }))?.panel;
        if (!target) return false;
        if (target.disposed) throw new Error(localize("notes.chat.closed"));
        target.panel.reveal(undefined, false);
        return target.panel.webview.postMessage({ type: "composer.evidence", title, documentContext });
      },
      diagram: async text => {
        if (!vscode.workspace.isTrusted) throw new Error(localize("docs.untrusted"));
        if (!ArchifyEditor.renderer) throw new Error("Archify renderer unavailable");
        return ArchifyEditor.renderer.preview(text);
      },
      open: async path => { await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(path), { preview: true }); }
    }, undefined, async (root, section) => {
      const target = [...this.host.panels.values()].find(panel => !panel.disposed && panel.state.projectRoot === root && panel.state.role !== "work");
      if (target) {
        target.panel.reveal(undefined, false);
        await this.host.post(target.panel, { type: "settings.open", section });
      } else await vscode.commands.executeCommand("workbench.action.openSettings", "@ext:agent-factory.agent-factory-main-chat");
    }, {
      initialize: (root, panel) => this.host.initializeControlSettings(root, panel),
      handle: async (root, panel, message) => {
        if (!isControlSettingsMessage(message)) return false;
        const managed = this.host.controlSettingsContext(root, panel);
        await this.host.handleMessage(managed, message);
        if (message.type.startsWith("agent.preset")) await this.host.refreshAgentDefaults(managed);
        if (message.type === "docsAudit.set") await this.host.post(panel, { ...this.host.docsAudits.schedule(root), type: "docsAudit.updated" });
        return true;
      },
      dispose: panel => {
        const context = this.host.settingsPanels.get(panel);
        if (context) context.disposed = true;
        this.host.settingsPanels.delete(panel);
        this.host.disposedPanels.add(panel);
      }
    });
    this.current.setWorkChatBridge((root, panel, request) => {
      if (request.type === "work.chat.message") return this.workChatMessage(root, panel, request);
      const opened = this.workChatOpening.then(() => this.workChatMessage(root, panel, request));
      this.workChatOpening = opened.catch(() => undefined); return opened;
    });
    this.current.setRequestBridge({
      publish: (projectRoot, requests) => {
        for (const panel of this.host.panels.values()) if (!panel.disposed && panel.state.projectRoot === projectRoot) {
          void this.host.post(panel.panel, { type: "requests.state", requests: requests.filter(request => request.chatId === panel.state.panelId) });
        }
      },
      reveal: (projectRoot, request) => this.revealTrackedRequest(projectRoot, request)
    });
    // The owner window stops an owner's run, withdraws one of its waiting queries or compacts its conversation; each runs
    // as that owner chat's own request.
    this.current.setOwnerSessionBridge(async (root, request) => {
      const managed = [...this.host.panels.values()].find(item => !item.disposed && item.state.projectRoot === root && item.state.panelId === request.chatId);
      if (!managed || this.host.isFormerConductorChat(managed.state)) throw new Error(localize("requests.chatClosed"));
      if (request.type === "work.query.cancel") { await this.host.chatQueue.cancelQuery(managed, request.messageId); return; }
      if (request.type === "work.session.stop") {
        if (managed.controller?.running) await this.host.dispatchMessage(managed, { type: "run.cancel" });
        return;
      }
      await this.host.dispatchMessage(managed, { type: "conversation.compact" });
    });
    return this.current;
  }

  /** Restore the source owner once, without opening an editor or altering its saved send settings. */
  private async workChatOwner(root: string, panel: vscode.WebviewPanel, request: { chatId?: string; agentId?: string; runId?: string }): Promise<ManagedPanel> {
    let managed = [...this.host.panels.values()].find(item => !item.disposed && item.state.projectRoot === root
      && (!request.runId || !item.state.capturedRun || item.state.capturedRun.runId === request.runId)
      && (request.chatId ? item.state.panelId === request.chatId : item.state.agentId === request.agentId));
    if (!managed) {
      const saved = (await this.host.sidebarAgents()).find(item => item.state.projectRoot === root
        && (!request.runId || !item.state.capturedRun || item.state.capturedRun.runId === request.runId)
      && (request.chatId ? item.state.panelId === request.chatId : item.state.agentId === request.agentId))?.state;
      let state = saved;
      let client: AgentRuntimeClient | undefined;
      if (!state && request.agentId) {
        client = await this.client(root);
        const main = client.projectSessions
          ? (await client.projectSessions()).some(item => item.role === "main" && item.sessionId === request.agentId)
          : (await client.listSessions()).some(item => item.agentId === request.agentId);
        const child = !main && request.runId ? await client.performerRun?.(request.agentId, request.runId) : undefined;
        if (!main && !child) throw new Error(localize("ui.unable.to.find.the.work.or.verification.session.called.by.main.agent"));
        state = { ...createDraftChatState(this.host.newChatPreferences(child ? child.role : "main")), projectRoot: root,
          agentId: request.agentId, role: child ? child.role : "main", title: request.agentId,
          ...(child && request.runId ? { capturedRun: { parentAgentId: child.parentAgentId, agentId: child.agentId, runId: request.runId,
            model: child.model, reasoningEffort: child.reasoningEffort, workProfile: child.workProfile }, verifiedWorkRunId: child.verifiedWorkRunId } : {}) };
      }
      if (!state) throw new Error(localize("requests.chatClosed"));
      const id = state.panelId;
      const surface = new EmbeddedChatSurface(panel, async message => { await this.forwardWorkChat(id, message); return true; });
      this.host.embeddedChats.set(id, surface);
      await this.host.attach(surface.panel, state, client);
      managed = this.host.panels.get(id);
    }
    if (!managed || managed.disposed) throw new Error(localize("requests.chatClosed"));
    return managed;
  }

  /** Shares the ordinary chat owner and send pipeline with an inline view; never creates an editor tab. */
  public async workChatMessage(root: string, panel: vscode.WebviewPanel, request: WorkChatTypes.WorkChatRequest): Promise<void> {
    if (request.type === "work.pending.action") { await this.workPendingAction(root, panel, request); return; }
    let peers = this.workChatPeers.get(panel);
    if (!peers) {
      peers = new Map(); this.workChatPeers.set(panel, peers);
      panel.onDidDispose(() => this.workChatPeers.delete(panel));
    }
    if (request.type === "work.chat.message") {
      const peer = peers.get(request.chatId);
      if (!peer || peer.managed.disposed || peer.managed.state.projectRoot !== root) return;
      const message = parseClientMessage(request.message);
      if (!message || message.type.startsWith("work.chat.") || message.type === "work.pending.action") return;
      if (!peer.writable && ["chat.send", "queue.resume", "queue.answer", "queue.remove", "queue.sendNow", "run.cancel", "goal.control"].includes(message.type)) return;
      await this.host.dispatchMessage(peer.managed, message); return;
    }
    try {
      const managed = await this.workChatOwner(root, panel, request);
      const id = managed.state.panelId;
      const canWrite = (managed.state.role ?? "main") === "main" && !managed.state.capturedRun && !this.host.isFormerConductorChat(managed.state);
      const writable = canWrite && request.writable === true;
      peers.set(id, { managed, writable });
      const nonce = panel.webview.html.match(/nonce="([^"]+)"/)?.[1];
      const html = await this.host.templates.render(panel.webview, "chat.html", { nonce, embedded: { chatId: id, state: managed.state, writable } });
      await panel.webview.postMessage({ type: "work.chat.view", requestId: request.requestId, chatId: id, title: managed.state.title, html, writable, canWrite });
    } catch (error) {
      await panel.webview.postMessage({ type: "work.chat.view", requestId: request.requestId, chatId: "", error: error instanceof Error ? error.message : String(error) });
    }
  }

  /** Explicit recovery of one failed routing attempt, using the source chat's durable outbox. */
  private async workPendingAction(root: string, panel: vscode.WebviewPanel,
    request: Extract<WorkChatTypes.WorkChatRequest, { type: "work.pending.action" }>): Promise<void> {
    const result = { ...request, type: "work.pending.result" as const };
    try {
      const centers = this.host.controlCenterWindows();
      if (!centers.pendingQuery(root, request.chatId, request.messageId)) throw new Error(localize("work.pending.unavailable"));
      const managed = await this.workChatOwner(root, panel, request);
      if ((managed.state.role ?? "main") !== "main" || managed.state.capturedRun) throw new Error(localize("work.pending.unavailable"));
      await managed.chatSendPreparation;
      await managed.queueReconciliation;
      const outbox = this.host.chatQueue.outbox(managed), entry = outbox?.get(request.messageId);
      if (!entry) throw new Error(localize("work.pending.missing"));
      if (!centers.pendingQuery(root, request.chatId, request.messageId) || managed.pendingMessageIds?.has(request.messageId)
        || entry && (!["failed", "removed"].includes(entry.phase) || entry.started
          || entry.scope?.agentId && entry.scope.agentId !== managed.state.agentId
          || entry.scope?.conversationId && entry.scope.conversationId !== managed.state.conversationId)) {
        throw new Error(localize("work.pending.unavailable"));
      }
      if (request.action === "retry") {
        if (entry.phase === "removed") {
          // Older chat deletions left a failed flow row behind. A new explicit retry may
          // restore its retained input, but only after confirming that no run accepted it.
          const connection = await this.host.connectPanelRuntime(managed);
          if (!connection.available) throw new Error(connection.diagnostic);
          if (!connection.client.messageAcceptances || (await connection.client.messageAcceptances([request.messageId]))[request.messageId]) {
            throw new Error(localize("work.pending.unavailable"));
          }
          if (!centers.pendingQuery(root, request.chatId, request.messageId) || outbox?.get(request.messageId)?.phase !== "removed") {
            throw new Error(localize("work.pending.unavailable"));
          }
          await outbox!.enqueue(entry.request, entry.executionMode, entry.executionModeExplicit, entry.scope);
        }
        await this.host.chatQueue.reconcile(managed, [request.messageId], true);
        if (!managed.pendingMessageIds?.has(request.messageId) && !managed.startedMessages?.some(event => event.id === request.messageId)) {
          throw new Error(outbox?.get(request.messageId)?.failure?.message || localize("work.pending.retryFailed"));
        }
      } else {
        if (unclassifiedFailure(entry)) {
          // A legacy failure without a recorded cause still needs its runtime acceptance checked.
          const connection = await this.host.connectPanelRuntime(managed);
          if (!connection.available) throw new Error(connection.diagnostic);
          if (!connection.client.messageAcceptances || (await connection.client.messageAcceptances([request.messageId]))[request.messageId]) {
            throw new Error(localize("work.pending.unavailable"));
          }
        }
        await this.host.handleMessage(managed, { type: "queue.remove", id: request.messageId });
        if (outbox?.get(request.messageId)?.phase !== "removed") throw new Error(localize("work.pending.unavailable"));
        if (centers.pendingQuery(root, request.chatId, request.messageId)) throw new Error(localize("work.pending.unavailable"));
      }
      await panel.webview.postMessage(result);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      await panel.webview.postMessage({ ...result, error: text });
      await panel.webview.postMessage({ type: "host.notice", level: "error", text });
    }
  }

  public async forwardWorkChat(chatId: string, message: unknown): Promise<void> {
    for (const [panel, peers] of this.workChatPeers) if (peers.has(chatId)) {
      await panel.webview.postMessage({ type: "work.chat.view", chatId, message }).then(undefined, () => { this.workChatPeers.delete(panel); });
    }
  }

  public async client(projectRoot: string) {
    const connection = await this.runtime(projectRoot);
    if (!connection.available) throw new Error(connection.diagnostic);
    return connection.client;
  }

  public async runtime(projectRoot: string): Promise<RuntimeConnection> {
    const bound = [...this.host.panels.values()].find(panel => panel.state.projectRoot === projectRoot && panel.runtimeClient);
    return bound ? this.host.connectPanelRuntime(bound) : this.host.connectRuntime(projectRoot);
  }

  private async openProjectTask(projectRoot: string, message: Extract<MessagesTypes.ClientMessage, { type: "project.task.open" }>): Promise<void> {
    const connection = await this.runtime(projectRoot);
    if (!connection.available) throw new Error(connection.diagnostic);
    const entry = (await connection.client.listProjectTasks?.())?.find(value => value.id === message.workflowId);
    const task = entry?.tasks.find(value => value.id === message.taskId);
    if (!entry || !task) throw new Error("Task record is no longer available");
    // The work report (result.md) and work request (request.md) of the exact recorded agent/run, never another run's.
    if (message.target === "result" || message.target === "request") {
      const kind = message.target;
      const run = task.runs?.find(value => value.agentId === message.agentId && value.runId === message.runId);
      if (!run || run[kind]?.availability !== "recorded") throw new Error(`The recorded ${kind} is unavailable`);
      if (kind === "request" && connection.client.requestView) {
        await this.host.controlCenterWindows().showRequest(projectRoot, await connection.client.requestView(run.agentId, run.runId));
        return;
      }
      const records = await connection.client.projectTaskRecords?.(entry.id, task.id) ?? [];
      const document = records.find(value => value.name === `${run.role} · ${run.runId} · ${kind}.md`);
      if (!document) throw new Error(`The recorded ${kind} is unavailable`);
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(document.path)), { preview: true });
      return;
    }
    if (message.target === "records") {
      const records = await connection.client.projectTaskRecords?.(entry.id, task.id) ?? [];
      const selected = await vscode.window.showQuickPick(records.map(record => ({ label: record.name, path: record.path })), { title: localize("maestro.records") });
      if (selected) await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(selected.path)), { preview: true });
      return;
    }
    if (!entry.mainAgentId) throw new Error("Main conversation identity is not recorded");
    const main = (await this.host.sidebarAgents()).find(value => value.state.projectRoot === projectRoot && value.state.agentId === entry.mainAgentId);
    if (!main) throw new Error("The recorded Main conversation is unavailable");
    await this.host.openSidebarAgent(main.state);
    const owner = [...this.host.panels.values()].find(value => !value.disposed && value.state.projectRoot === projectRoot && value.state.agentId === entry.mainAgentId);
    if (!owner) return;
    if (message.target === "feedback") {
      const ids = (task.runs ?? []).map(run => `${run.agentId}/${run.runId}`).join(", ");
      const text = localize("maestro.feedback.reference", new Date().toISOString(), entry.id, task.id, ids || localize("maestro.unrecorded"));
      if (owner.composerReady) await this.host.post(owner.panel, { type: "composer.reference", text });
      else (owner.composerReferences ??= []).push(text);
    } else if (message.target === "run") {
      const run = message.agentId ? task.runs?.find(value => value.agentId === message.agentId && value.runId === message.runId)
        : task.runs?.find(value => value.role === "work") ?? task.runs?.[0];
      if (!run) throw new Error("The recorded run is unavailable");
      if (run) await this.host.openChildAgent(owner, run.agentId, run.runId);
    }
  }

  /** Request tracking reads and navigates; acknowledging a delivered result is a UI record, never an execution. */
  public async revealTrackedRequest(projectRoot: string, request: Extract<RequestTrackingMessage, { type: "requests.reveal" }>): Promise<boolean> {
    const find = () => [...this.host.panels.values()].find(panel => !panel.disposed && panel.state.projectRoot === projectRoot && panel.state.panelId === request.chatId
      && !this.host.removedChat(panel.state) && !this.host.deletingPanels.has(panel.state.panelId));
    let target = find();
    if (!target) {
      const saved = this.host.savedAgents().map(state => this.host.restoreProjectBinding(state)).find(state => state.projectRoot === projectRoot && state.panelId === request.chatId);
      if (!saved || this.host.removedChat(saved) || this.host.deletingPanels.has(saved.panelId)) return false;
      await this.host.openSidebarAgent(saved);
      target = find();
    }
    if (!target) return false;
    target.requestReveal = request;
    target.panel.reveal(undefined, false);
    // Reopened chats restore their timeline before receiving the navigation request.
    if (target.composerReady) await this.host.post(target.panel, request);
    return true;
  }

  public async requestTracking(managed: ManagedPanel, message: RequestTrackingMessage): Promise<void> {
    const root = managed.state?.projectRoot;
    if (!root || managed.disposed || managed.state.role === "work") return;
    if (message.type === "requests.reveal.result") {
      if (message.chatId !== managed.state.panelId || message.messageId !== managed.requestReveal?.messageId) return;
      managed.requestReveal = undefined;
      if (!message.found) void vscode.window.showInformationMessage(localize("requests.chatClosed"));
      return;
    }
    const centers = this.host.controlCenterWindows();
    if (message.type === "requests.acknowledge") {
      // A chat confirms only its own requests.
      if (message.chatId === managed.state.panelId) centers.acknowledgeRequest(root, message.chatId, message.messageId);
      return;
    }
    if (message.type !== "requests.request") return;
    await this.host.post(managed.panel, { type: "requests.state", requests: centers.trackedRequests(root).filter(request => request.chatId === managed.state.panelId) });
    await centers.refreshRequests(root);
  }

  /** The documents tab's artifact list; an artifact opens in its owner chat, which is opened first when it is closed. */
  private async artifacts(projectRoot: string, op: "list" | "reveal", args: ArtifactCallArguments): Promise<Record<string, unknown> | undefined> {
    const client = await this.client(projectRoot);
    if (!client.artifacts) throw new Error("Artifacts are unavailable in this runtime");
    if (op === "list") return client.artifacts(artifactListArguments(args));
    const id = String(args.id ?? "");
    if (await this.host.artifacts.reveal(projectRoot, id, args.ownerAgentId, args.version)) return { delivered: true };
    if (args.ownerAgentId) { await this.openPerformerChat(projectRoot, args.ownerAgentId, ""); return { delivered: true }; }
    // A plain file with no chat open opens in the editor.
    const shown = await client.artifacts(["show", "--id", id]);
    if (typeof shown.absolutePath !== "string") return { delivered: false };
    await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(shown.absolutePath));
    return { delivered: true };
  }

  public async openPerformerChat(projectRoot: string, agentId: string, runId: string): Promise<void> {
    // A performer link opens that session's own conversation tab; embedded control-center frames are not tabs.
    const existing = [...this.host.panels.values()].find(candidate => !candidate.disposed && !this.host.embeddedChats.has(candidate.state.panelId)
      && (candidate.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath) === projectRoot && candidate.state.agentId === agentId);
    if (existing) { existing.panel.reveal(undefined, false); return; }
    // Dashboard decisions also link to conductor chats that are saved but currently closed.
    const conductor = (await this.host.sidebarAgents()).find(candidate => candidate.state.agentId === agentId
      && (candidate.state.role ?? "main") === "main"
      && (candidate.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath) === projectRoot);
    if (conductor) { await this.host.openSidebarAgent(conductor.state); return; }
    const client = await this.client(projectRoot);
    const sessions = client.projectSessions ? await client.projectSessions() : undefined;
    // An internal conductor session has no window of its own; it opens the chat that owns it.
    const owner = sessions?.find(session => session.role === "main" && session.agentId === agentId && session.sessionId !== agentId)?.sessionId;
    if (owner) { await this.openPerformerChat(projectRoot, owner, runId); return; }
    const mainSession = sessions
      ? sessions.some(session => session.role === "main" && session.sessionId === agentId)
      : (await client.listSessions()).some(session => session.agentId === agentId);
    if (mainSession) {
      await this.host.openSidebarAgent({ ...createDraftChatState(this.host.newChatPreferences("main")), agentId, role: "main", projectRoot,
        title: `${localize("messageFlow.tab")} · ${agentId}` });
      return;
    }
    const child = await client.performerRun?.(agentId, runId);
    if (!child) throw new Error(localize("ui.unable.to.find.the.work.or.verification.session.called.by.main.agent"));
    const capturedRun = { parentAgentId: child.parentAgentId, agentId: child.agentId, runId,
      ...(child.model ? { model: child.model } : {}), ...(child.reasoningEffort ? { reasoningEffort: child.reasoningEffort } : {}),
      ...(child.workProfile ? { workProfile: child.workProfile } : {}) };
    const state: ChatPanelState = {
      ...createDraftChatState(this.host.newChatPreferences(child.role)),
      // The helper's kind in the UI language ("보조자 · 개발", "Helper · Verify"; helper screens H6).
      title: `${localize(child.role === "work" ? "ui.role.work" : "ui.role.verification")} · ${child.agentId}`,
      agentId: child.agentId, projectRoot, capturedRun, role: child.role,
      ...(child.verifiedWorkRunId ? { verifiedWorkRunId: child.verifiedWorkRunId } : {})
    };
    const panel = createLoadingWebviewPanel(this.host.viewType, state.title, vscode.ViewColumn.Active, this.host.webviewOptions(state.panelId));
    await this.host.attach(panel, state, client);
  }

  /** The recorded failed routing of this chat's input, if its routing failed. */
  public routingFailed(managed: ManagedPanel, id: string): ReturnType<ControlCenterWindows["recordedRoute"]> {
    if (!managed.state.projectRoot) return undefined;
    // An unreadable flow record is no evidence of a failure: recovery then keeps its earlier behavior.
    let route: ReturnType<ControlCenterWindows["recordedRoute"]>;
    try { route = this.host.controlCenterWindows().recordedRoute(managed.state.projectRoot, managed.state.panelId, id); } catch { return undefined; }
    return route?.status === "failed" ? route : undefined;
  }
}
