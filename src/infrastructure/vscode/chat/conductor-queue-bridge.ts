/** Conductor queue domain of the main chat: queue binding, policy, resolver sync and feed delivery. */
import { type ClientMessageOf, type ManagedPanel, type PostMessage, type RuntimeConnection, modelProvider } from "./managed-panel";
import { ConductorQueueChannel, type ConductorQueueLine } from "../../agent-factory/projects/conductor-queue-client";
import type { ExecutionMode } from "../../agent-factory/runtime/agent-client";
import { createHash, randomUUID } from "node:crypto";
import { effectiveResolver } from "../../../core/config/agent-settings";
import { localize } from "../../../common/localization";
import { userShellContext } from "../../../modules/chat/user-shell-context";
import * as vscode from "vscode";

export interface ConductorQueueHost {
  readonly panels: () => Iterable<ManagedPanel>;
  readonly post: PostMessage;
  readonly runtime: (projectRoot: string) => Promise<RuntimeConnection>;
  readonly defaultExecutionMode: () => ExecutionMode;
  readonly workIsolation: () => boolean;
}

/** Binds chat panels to their project's conductor queue and fans its feed out to panels and the control center. */
export class ConductorQueueBridge implements vscode.Disposable {
  private readonly conductorQueues = new Map<string, ConductorQueueChannel>();
  private readonly conductorPanels = new Set<string>();
  private readonly conductorListeners = new Set<(projectRoot: string, line: ConductorQueueLine) => void>();

  public constructor(private readonly host: ConductorQueueHost) {}

  public dispose(): void {
    for (const channel of this.conductorQueues.values()) channel.dispose();
    this.conductorQueues.clear();
  }

  public async handleMessage(managed: ManagedPanel, message: ClientMessageOf<"conductor.resync" | "conductor.control">): Promise<void> {
    switch (message.type) {
      case "conductor.resync":
        await this.syncConductorQueue(managed);
        return;
      case "conductor.control": {
        try {
          if (!this.conductorQueueEnabled() || !managed.state.projectRoot) throw new Error(localize("conductorQueue.disabled"));
          const { type: _type, chatId: _chatId, ...control } = message;
          await this.conductorQueue(managed.state.projectRoot).request("ingest", { chatId: this.conductorChatId(managed), class: "control",
            payload: { commandId: randomUUID(), ...control }, sentAt: Date.now() / 1000 });
        } catch (error) {
          await this.host.post(managed.panel, { type: "host.notice", level: "error", text: error instanceof Error ? error.message : String(error) });
        }
        return;
      }
    }
  }

  public conductorQueueEnabled(): boolean {
    return vscode.workspace.getConfiguration("agentFactory").get<boolean>("conductorQueue.enabled", false) === true;
  }

  /** A chat's queue identity is its panel, stable across webview reloads and editor restarts. */
  public conductorChatId(managed: ManagedPanel): string {
    return "panel-" + managed.state.panelId;
  }

  /**
   * Captured from settings when the chat is first created; a later different setting is reported as a conflict.
   * "managed" drivers run the conductor and workers through exec.py with this chat's Main and Work model
   * settings and execution permission; nothing is chosen for the user when a setting is missing.
   */
  private conductorPolicy(managed: ManagedPanel): Record<string, unknown> {
    const configuration = vscode.workspace.getConfiguration("agentFactory");
    const approval = configuration.get<string>("conductorQueue.approval", "bypass");
    const base = { approvalPolicy: approval === "required" ? "required" : "bypass", reference: "VS Code setting agentFactory.conductorQueue" };
    if (configuration.get<string>("conductorQueue.drivers", "fake") !== "managed") return { ...base, executor: "fake", conductor: "fake" };
    const state = managed.state;
    const work = state.agentModels?.work;
    if (!state.model || !work?.model) throw new Error(localize("conductorQueue.modelsRequired"));
    const mode = managed.executionMode ?? this.host.defaultExecutionMode();
    const sandbox = mode === "workspace-write" ? "workspace-write" : mode === "cli-default" ? "read-only" : "danger-full-access";
    const settings = (model: string, reasoningEffort?: string) => ({ model, provider: modelProvider(model), ...(reasoningEffort ? { reasoningEffort } : {}) });
    return { ...base, conductor: "managed", executor: "managed", sandbox, conductorSettings: settings(state.model, state.reasoning),
      work: settings(work.model, work.reasoningEffort), ...(this.host.workIsolation() ? { workIsolation: true } : {}) };
  }

  /** One runtime process per project; its feed fans out to every bound chat and to the control center. */
  public conductorQueue(projectRoot: string): ConductorQueueChannel {
    const existing = this.conductorQueues.get(projectRoot);
    if (existing) return existing;
    const channel = new ConductorQueueChannel(async () => {
      const connection = await this.host.runtime(projectRoot);
      if (!connection.available) throw new Error(connection.diagnostic);
      const command = await connection.client.conductorQueueCommand?.();
      if (!command) throw new Error(localize("conductorQueue.unsupported"));
      return command;
    });
    channel.onLine(line => this.forwardConductorLine(projectRoot, line));
    this.conductorQueues.set(projectRoot, channel);
    return channel;
  }

  public onConductorLine(listener: (projectRoot: string, line: ConductorQueueLine) => void): () => void {
    this.conductorListeners.add(listener);
    return () => this.conductorListeners.delete(listener);
  }

  private forwardConductorLine(projectRoot: string, line: ConductorQueueLine): void {
    for (const managed of this.host.panels()) {
      if (managed.state.projectRoot !== projectRoot || !this.conductorPanels.has(managed.state.panelId)) continue;
      if (line.type === "feed") {
        const chatId = this.conductorChatId(managed);
        const entries = line.entries.filter(entry => entry.chatId === chatId);
        if (entries.length) void this.host.post(managed.panel, { type: "conductor.feed", cursor: line.cursor, entries, emittedAt: line.emittedAt });
      } else if (line.type === "role") {
        void this.host.post(managed.panel, { type: "conductor.state", enabled: true, targeting: true, role: line.role, ...(line.diagnostic ? { error: line.diagnostic } : {}) });
      }
    }
    for (const listener of this.conductorListeners) listener(projectRoot, line);
  }

  /**
   * Deliver this chat's Resolver (its explicit row, else the provider default) to the queue under the chat's own captured
   * permissions. The command ID is derived from the value, so an unchanged setting is a duplicate input, not a change.
   */
  private async syncChatResolver(managed: ManagedPanel, channel: ConductorQueueChannel, chatId: string, policy: Record<string, unknown>): Promise<void> {
    const state = managed.state;
    const resolver = effectiveResolver({ main: { model: state.model }, work: state.agentModels?.work, resolver: state.agentModels?.resolver }).setting;
    if (!resolver?.model) return;
    const provider = modelProvider(resolver.model);
    const settings = { model: resolver.model, provider, ...(resolver.reasoningEffort ? { reasoningEffort: resolver.reasoningEffort } : {}),
      ...(provider === "codex" && typeof resolver.fast === "boolean" ? { fast: resolver.fast } : {}),
      sandbox: policy.sandbox ?? null, approvalPolicy: policy.approvalPolicy };
    const commandId = "chat-resolver-" + createHash("sha256").update(JSON.stringify([chatId, settings])).digest("hex").slice(0, 24);
    await channel.request("ingest", { chatId, class: "control", payload: { commandId, action: "configure-chat-resolver", settings } }).catch(() => undefined);
  }

  /** Bind the chat to its queue and send a snapshot; the webview applies later feed rows after its cursor. */
  public async syncConductorQueue(managed: ManagedPanel): Promise<void> {
    const projectRoot = managed.state.projectRoot;
    if (!this.conductorQueueEnabled() || !projectRoot) {
      if (this.conductorPanels.delete(managed.state.panelId) || this.conductorQueueEnabled()) await this.host.post(managed.panel, { type: "conductor.state", enabled: false });
      return;
    }
    const channel = this.conductorQueue(projectRoot);
    const chatId = this.conductorChatId(managed);
    try {
      const policy = this.conductorPolicy(managed);
      await channel.request("ensure-chat", { chatId, policy });
      await this.syncChatResolver(managed, channel, chatId, policy);
      this.conductorPanels.add(managed.state.panelId);
      await this.host.post(managed.panel, { type: "conductor.state", enabled: true, targeting: true, role: channel.role });
      const snapshot = await channel.request("snapshot", { chatId }) as Record<string, unknown>;
      await this.host.post(managed.panel, { type: "conductor.snapshot", snapshot });
    } catch (error) {
      await this.host.post(managed.panel, { type: "conductor.state", enabled: true, targeting: true, role: "disconnected", error: error instanceof Error ? error.message : String(error) });
    }
  }

  public async sendConductorMessage(managed: ManagedPanel, message: Extract<import("../../../protocol/messages").ClientMessage, { type: "chat.send" }>): Promise<void> {
    if (message.attachments.length) throw new Error(localize("conductorQueue.attachments"));
    if (!managed.state.projectRoot) throw new Error(localize("ui.no.workspace"));
    if (!this.conductorPanels.has(managed.state.panelId)) await this.syncConductorQueue(managed);
    const accepted = await this.conductorQueue(managed.state.projectRoot).request("ingest", { chatId: this.conductorChatId(managed), class: "conversation",
      payload: { clientMessageId: message.id,
        // The Human's shell-mode commands go with this message to whichever session it reaches; the chat hides the block.
        text: message.text + userShellContext(message.execution.shellResults), ...(message.conductorTarget ?? {}) }, sentAt: Date.now() / 1000 }) as { inputId: string; acceptedAt: string };
    await this.host.post(managed.panel, { type: "conductor.accepted", id: message.id, text: message.text, acceptedAt: accepted.acceptedAt, inputId: accepted.inputId });
  }
}
