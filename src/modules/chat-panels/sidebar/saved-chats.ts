/**
 * The sidebar's saved chats (workspaceState) and the chats deleted in this window. Writes of the list run one after
 * another; listeners hear each change. The keys and the stored entry shapes are unchanged from the panel manager.
 */
import { createHash } from "node:crypto";
import { restoreChatState, type ChatPanelState } from "../restore/state";
import type { PanelStore } from "../ports";

/** The sidebar's saved chats (workspaceState), in the order they were first opened. */
export const SIDEBAR_AGENTS_KEY = "agentFactory.sidebar.agents";
/** Panel IDs of deleted chats, so their serialized tabs never revive. */
export const DELETED_PANELS_KEY = "agentFactory.mainChat.deletedPanels";
/** The Main chat last shown, reopened at startup. */
export const LAST_CHAT_KEY = "agentFactory.mainChat.lastPanel";
/** Per chat agent: delivery records of background and workflow reports, dropped with the chat. */
const DELIVERY_PREFIXES = ["agentFactory.background.", "agentFactory.workflowResults."] as const;

export interface SavedChatsPorts {
  store(): PanelStore | undefined;
  /** The window's workspace folders; the first is the project of a chat saved without one. */
  workspaceRoots(): readonly string[];
}

export class SavedChats {
  /** Chats deleted in this window, by panel ID and by project-qualified agent identity. */
  public readonly deletedPanels = new Set<string>();
  public readonly deletedAgentIds = new Set<string>();
  /** Chats whose deletion is running; they are neither opened nor deleted again meanwhile. */
  public readonly deletingPanels = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private agentWrite: Promise<void> = Promise.resolve();

  public constructor(private readonly ports: SavedChatsPorts) {}

  public onAgentsChanged(listener: () => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => { this.listeners.delete(listener); } };
  }

  public notifyAgents(): void {
    for (const listener of this.listeners) listener();
  }

  /** Resolves once every queued write of the saved chat list has ended. */
  public settled(): Promise<void> {
    return this.agentWrite;
  }

  public savedAgents(): ChatPanelState[] {
    const saved = this.ports.store()?.get<unknown>(SIDEBAR_AGENTS_KEY);
    return Array.isArray(saved) ? saved.map(value => restoreChatState(value)) : [];
  }

  public removedChat(state: ChatPanelState): boolean {
    return this.deletedPanels.has(state.panelId) || Boolean(state.agentId && this.deletedAgentIds.has(this.agentIdentity(state))) ||
      Boolean(this.ports.store()?.get<readonly string[]>(DELETED_PANELS_KEY)?.includes(state.panelId));
  }

  public sameProject(left: ChatPanelState, right: ChatPanelState): boolean {
    const fallback = this.ports.workspaceRoots()[0];
    return (left.projectRoot ?? fallback) === (right.projectRoot ?? fallback);
  }

  public agentIdentity(state: ChatPanelState): string {
    return state.projectRoot ? createHash("sha256").update(state.projectRoot).digest("hex").slice(0, 32) + "." + state.agentId : String(state.agentId);
  }

  public deliveryKey(prefix: string, state: ChatPanelState): string {
    return prefix + this.agentIdentity(state);
  }

  /** Saves a Main chat in the sidebar list, in place when it is already listed. */
  public rememberAgent(state: ChatPanelState): Promise<void> {
    if ((state.role ?? "main") !== "main") return Promise.resolve();
    const snapshot = { ...state };
    const write = this.write(async store => {
      if (this.removedChat(snapshot)) return;
      // Opening or updating a chat must not move its sidebar entry to the end.
      let replaced = false;
      const saved = this.savedAgents().flatMap(entry => {
        if (entry.panelId !== snapshot.panelId && (!this.sameProject(entry, snapshot) || !snapshot.agentId || entry.agentId !== snapshot.agentId)) return [entry];
        if (replaced) return [];
        replaced = true;
        return [snapshot];
      });
      if (!replaced) saved.push(snapshot);
      await store?.update(SIDEBAR_AGENTS_KEY, saved);
    });
    void write.then(() => this.notifyAgents(), () => undefined);
    return write;
  }

  /** Forgets a deleted chat: its saved entries, its panels' revival, and its delivery records when it had an agent. */
  public forgetChat(selected: ChatPanelState, ids: ReadonlySet<string>): Promise<void> {
    return this.write(async store => {
      await store?.update(SIDEBAR_AGENTS_KEY, this.savedAgents().filter(entry =>
        !ids.has(entry.panelId) && (!this.sameProject(entry, selected) || !selected.agentId || entry.agentId !== selected.agentId)));
      await this.forgetPanels(store, ids);
      if (selected.agentId) await this.forgetDeliveries(store, [selected]);
    });
  }

  /**
   * Development sandbox reset: forgets every saved chat of the project after the runtime deleted its sessions.
   * `ids` are the project's saved and live panels; `saved` its saved chats, whose delivery records are dropped too.
   */
  public async forgetProject(root: string, ids: ReadonlySet<string>, saved: readonly ChatPanelState[]): Promise<void> {
    for (const id of ids) this.deletedPanels.add(id);
    await this.write(async store => {
      await store?.update(SIDEBAR_AGENTS_KEY, this.savedAgents().filter(state => state.projectRoot !== root));
      await this.forgetPanels(store, ids);
      await this.forgetDeliveries(store, saved);
    });
  }

  private async forgetPanels(store: PanelStore | undefined, ids: ReadonlySet<string>): Promise<void> {
    const deleted = store?.get<readonly string[]>(DELETED_PANELS_KEY) ?? [];
    await store?.update(DELETED_PANELS_KEY, [...new Set([...deleted, ...ids])]);
    if (ids.has(store?.get<string>(LAST_CHAT_KEY) ?? "")) await store?.update(LAST_CHAT_KEY, undefined);
  }

  private async forgetDeliveries(store: PanelStore | undefined, states: readonly ChatPanelState[]): Promise<void> {
    for (const state of states) for (const prefix of DELIVERY_PREFIXES) await store?.update(this.deliveryKey(prefix, state), undefined);
  }

  /** Queues a write of the saved chat list after the earlier ones. */
  private write(write: (store: PanelStore | undefined) => Promise<void>): Promise<void> {
    const next = this.agentWrite.then(() => write(this.ports.store()));
    this.agentWrite = next.catch(() => undefined);
    return next;
  }
}
