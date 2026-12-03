/**
 * The project's conductor queue process as the control center reads it. The chat no longer sends to it: the
 * conductor-queue harness and its settings (agentFactory.conductorQueue.*) were removed (refactoring unit E8), routing is
 * the plugin's (`conductor_queue.py route`), and a user's old setting values stay in their settings, ignored.
 */
import type { ClientMessageOf, ManagedPanel, PostMessage, RuntimeConnection } from "./panels/managed-panel";
import { ConductorQueueChannel, type ConductorQueueLine } from "../../agent-factory/projects/conductor-queue-client";
import { localize } from "../../../common/localization";
import type * as vscode from "vscode";

export interface ConductorQueueHost {
  readonly post: PostMessage;
  readonly runtime: (projectRoot: string) => Promise<RuntimeConnection>;
}

/** One conductor queue process per project, its feed fanned out to the control center. */
export class ConductorQueueBridge implements vscode.Disposable {
  private readonly conductorQueues = new Map<string, ConductorQueueChannel>();
  private readonly conductorListeners = new Set<(projectRoot: string, line: ConductorQueueLine) => void>();

  public constructor(private readonly host: ConductorQueueHost) {}

  public dispose(): void {
    for (const channel of this.conductorQueues.values()) channel.dispose();
    this.conductorQueues.clear();
  }

  public async handleMessage(managed: ManagedPanel, message: ClientMessageOf<"conductor.resync" | "conductor.control">): Promise<void> {
    switch (message.type) {
      case "conductor.resync":
        // No chat is bound to the harness queue: the chat keeps its default (off) conductor state.
        return;
      case "conductor.control":
        // A control from an old webview state is refused.
        await this.host.post(managed.panel, { type: "host.notice", level: "error", text: localize("conductorQueue.disabled") });
        return;
    }
  }

  /** A chat's queue identity is its panel, stable across webview reloads and editor restarts. */
  public conductorChatId(managed: ManagedPanel): string {
    return "panel-" + managed.state.panelId;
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
    for (const listener of this.conductorListeners) listener(projectRoot, line);
  }
}
