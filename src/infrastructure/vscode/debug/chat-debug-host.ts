/**
 * The chat manager's side of the debug bridge (refactoring unit E10, the chat manager's "디버그" section): which chats
 * exist and their tabs, opening, posting to and closing a chat as the Human would, one run's records, delegated work and
 * activity, and the development sandbox's UI reset. The chat manager hands this adapter its panels, runtime connections
 * and control center windows (`ChatDebugPort`); the bridge itself is `debug-bridge.ts`.
 */
import * as vscode from "vscode";
import { dirname, join } from "node:path";
import type { HostMessage } from "../../../protocol/messages";
import type { ChatPanelState } from "../../../modules/chat-panels";
import type { ManagedPanel, RuntimeConnection } from "../chat/panels/managed-panel";
import type { DebugActivity, DebugBridgeHost, DebugChat, DebugDelegation } from "./debug-bridge";
import { diagnostics } from "../../../common/diagnostics";

// The chat manager's channel: the bridge's records read the same as before the split.
const hostLog = diagnostics("host.chat");

export interface ChatDebugPort {
  /** Every chat the sidebar lists, open or not. */
  chats(): Promise<readonly ChatPanelState[]>;
  /** Chats the Human saved, in every project. */
  savedChats(): readonly ChatPanelState[];
  /** The chat's open panel, if it is open and not disposed. */
  panel(panelId: string): ManagedPanel | undefined;
  livePanels(): Iterable<ManagedPanel>;
  /** Whether a chat still runs, queues or awaits a reply. */
  busy(panel: ManagedPanel): boolean;
  chatTabs(title: string): readonly vscode.Tab[];
  /** The title the chat's tab shows (an owner's number, then its title). */
  tabTitle(state: ChatPanelState): string;
  openChat(state: ChatPanelState): Promise<void>;
  post(panel: ManagedPanel, message: HostMessage): Promise<void>;
  /** Handles a message as if the chat webview had sent it. */
  dispatch(panel: ManagedPanel, message: unknown): Promise<void>;
  controlCenterPost(targetId: string, message: HostMessage): Promise<boolean>;
  controlCenterTarget(projectRoot: string, view: string, interactive: boolean):
    Promise<{ readonly id: string; readonly opened: boolean; close(): void } | undefined>;
  resetObservations(projectRoot: string): Promise<number>;
  connectPanel(panel: ManagedPanel): Promise<RuntimeConnection>;
  connect(projectRoot: string): Promise<RuntimeConnection>;
  delegation(state: ChatPanelState, since: number): Promise<DebugDelegation>;
  simulateExhausted(providers: readonly string[]): readonly string[];
  /** Waits for pending chat list writes. */
  settled(): Promise<void>;
  forgetProject(projectRoot: string, panelIds: ReadonlySet<string>, saved: readonly ChatPanelState[]): Promise<void>;
  /** Opens a new chat in the left editor group. */
  newChat(projectRoot: string): Promise<void>;
  /** Drops the cached chat list and history of the project after its records were cleared. */
  forgetRuntime(connection: Extract<RuntimeConnection, { available: true }>, projectRoot: string): void;
  extensionPath(): string;
  developmentMode(): boolean;
}

export function chatDebugHost(port: ChatDebugPort): DebugBridgeHost {
  return {
    chats: async (): Promise<DebugChat[]> => {
      const states = await port.chats();
      // Tabs are matched by title, so chats sharing a title (two new chats without a number) each see the others' tabs:
      // only tabs beyond one per same-titled chat are duplicates.
      const sharing = (title: string) => states.filter(state => port.tabTitle(state) === title).length;
      return states.map(state => {
        const label = port.tabTitle(state), tabs = port.chatTabs(label);
        return { panelId: state.panelId, title: state.title, ...(state.agentId ? { agentId: state.agentId } : {}), open: Boolean(port.panel(state.panelId)),
          tabs: Math.max(0, tabs.length - (sharing(label) - 1)),
          tabPlaces: tabs.map(tab => `group ${tab.group.viewColumn} ${tab.isActive ? "shown" : "hidden"}`) };
      });
    },
    open: async (panelId: string, forInput = false): Promise<boolean> => {
      if (!port.panel(panelId)) {
        const state = (await port.chats()).find(candidate => candidate.panelId === panelId);
        if (!state) return false;
        await port.openChat(state);
      }
      // Opening a webview is a UI action, not long-running work: a panel that never appears is a failure.
      for (let waited = 0; waited < 60_000; waited += 200) {
        const managed = port.panel(panelId);
        if (managed?.themeReady && (!forInput || managed.composerReady)) return true;
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      return false;
    },
    post: async (panelId: string, message: HostMessage): Promise<boolean> => {
      if (panelId.startsWith("control-center:")) return port.controlCenterPost(panelId, message);
      const managed = port.panel(panelId);
      if (!managed) return false;
      await port.post(managed, message);
      return true;
    },
    deliver: async (panelId: string, message: unknown): Promise<void> => {
      const managed = port.panel(panelId);
      if (managed) await port.dispatch(managed, message);
    },
    // Reload the window too so VS Code rebinds serialized chat/work webviews to the new host.
    reload: async () => { await vscode.commands.executeCommand("workbench.action.reloadWindow"); },
    resetSandboxView: reference => resetSandboxView(port, reference),
    close: async (panelId: string): Promise<boolean> => {
      const managed = port.panel(panelId);
      if (!managed) return false;
      managed.panel.dispose();
      for (let waited = 0; waited < 10_000 && !managed.disposed; waited += 100) await new Promise(resolve => setTimeout(resolve, 100));
      return managed.disposed === true;
    },
    simulateExhausted: (providers: readonly string[]) => {
      const simulated = port.simulateExhausted(providers);
      hostLog.info("provider.quota.simulated", { providers: simulated });
      return simulated;
    },
    controlCenter: async (panelId: string, view: string, interactive = false) => {
      const state = (await port.chats()).find(candidate => candidate.panelId === panelId);
      if (!state?.projectRoot) return undefined;
      return port.controlCenterTarget(state.projectRoot, view, interactive);
    },
    runRecords: async (panelId: string, agentId: string, runId: string) => {
      const managed = port.panel(panelId);
      const connection = managed ? await port.connectPanel(managed) : undefined;
      return connection?.available && connection.client.runRecordLines ? connection.client.runRecordLines(agentId, runId) : undefined;
    },
    delegation: async (panelId: string, since: number): Promise<DebugDelegation | undefined> => {
      const managed = port.panel(panelId);
      return managed ? port.delegation(managed.state, since) : undefined;
    },
    activity: (panelId: string): DebugActivity | undefined => {
      const managed = port.panel(panelId);
      return managed ? { running: Boolean(managed.controller?.running), queued: managed.controller?.queueLength ?? 0,
        pending: managed.pendingMessageIds?.size ?? 0, ...(managed.state.agentId ? { agentId: managed.state.agentId } : {}) } : undefined;
    }
  };
}

/** Development-only cleanup after the runtime deletion CLI has removed every sandbox Main session. */
async function resetSandboxView(port: ChatDebugPort, authorizationReference: string): Promise<Record<string, unknown>> {
  const root = join(dirname(port.extensionPath()), "sandbox");
  if (!port.developmentMode() || !authorizationReference.trim() ||
      !vscode.workspace.workspaceFolders?.some(folder => folder.uri.fsPath === root)) {
    throw new Error("Sandbox view reset requires the sandbox development host and explicit authorization");
  }
  const connection = await port.connect(root);
  if (!connection.available || (await connection.client.listSessions()).length) {
    throw new Error("Delete the sandbox runtime conversations before resetting their UI records");
  }
  await port.settled();
  const saved = port.savedChats();
  const selected = saved.filter(state => state.projectRoot === root);
  const live = [...port.livePanels()].filter(panel => panel.state.projectRoot === root && !panel.disposed);
  if (live.some(panel => port.busy(panel))) {
    throw new Error("The sandbox still has pending chat activity");
  }
  const ids = new Set([...selected, ...live.map(panel => panel.state)].map(state => state.panelId));
  const titles = new Set(selected.map(state => port.tabTitle(state)).filter(title => !saved.some(state => state.projectRoot !== root && port.tabTitle(state) === title)));
  const tabs = [...titles].flatMap(title => port.chatTabs(title));
  await port.forgetProject(root, ids, selected);
  // Keep a new chat in the left group before closing its old tabs; otherwise closing the last tab removes the split.
  await port.newChat(root);
  for (const panel of live) panel.panel.dispose();
  if (tabs.length) await vscode.window.tabGroups.close([...tabs], true);
  const clearedFlows = await port.resetObservations(root);
  port.forgetRuntime(connection, root);
  hostLog.info("sandbox.view.reset", { root, authorizationReference, clearedChats: ids.size, clearedFlows });
  return { projectRoot: root, clearedChats: ids.size, clearedFlows };
}
