/**
 * What the chat panels feature needs from outside: the window's workspace storage, the live panels, the project runtime
 * that lists and deletes Main sessions, and the decisions other features own (running, busy, conductor listing).
 * The VS Code panel manager provides them; this feature imports neither vscode nor an adapter.
 */
import type { ChatPanelState } from "./restore/state";

/** Key-value storage of the window's workspace (VS Code workspaceState). */
export interface PanelStore {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

/** One live chat panel, as far as listing, binding and deleting chats reads it. */
export interface PanelRecord {
  state: ChatPanelState;
  disposed?: boolean;
  readonly panel: { dispose(): void };
}

/** One Main session of the project as the runtime lists it. */
export interface PanelSession {
  readonly agentId: string;
  readonly conversationId?: string;
  readonly model?: string;
}

/**
 * One Main session as the plugin summarizes it for the sidebar (`screen.py sessions`): the person's first question of
 * its conversation, its run count, whether a run is running or waits for the person, its last activity, its working
 * helpers and the conductor chat it joined as an owner.
 */
export interface PanelSessionSummary {
  readonly agentId: string;
  readonly runCount: number;
  readonly active: boolean;
  readonly waiting: boolean;
  readonly lastActivity?: string;
  readonly firstQuestion?: string;
  readonly workingHelpers: number;
  readonly joinedChat?: string;
}

/**
 * The runtime capability this feature uses: the project's Main sessions and their summaries, a session's saved
 * conversations and their pages, and deleting a session with its records.
 */
export interface PanelRuntimeClient {
  listSessions(): Promise<readonly PanelSession[]>;
  /** Every Main session's summary in one call; undefined when the plugin predates it. */
  sessionSummaries?(): Promise<readonly PanelSessionSummary[] | undefined>;
  conversations?(agentId: string): Promise<readonly unknown[]>;
  history?(agentId: string, options: { readonly limit: number; readonly conversationId?: string | null; readonly before?: string }): Promise<unknown>;
  deleteAgent?(agentId: string, options?: { readonly withTasks?: boolean }): Promise<unknown>;
  previewAgentDeletion?(agentId: string): Promise<{ readonly tasks: number }>;
}

export type PanelRuntime =
  | { readonly available: true; readonly client: PanelRuntimeClient }
  | { readonly available: false; readonly diagnostic: string };

/** The chat webview's requests this feature answers (protocol ClientMessage members of the same shape). */
export type PanelRequest =
  | { readonly type: "sessions.request" }
  | { readonly type: "conversations.request" }
  | { readonly type: "conversation.read"; readonly conversationId: string | null; readonly before?: string; readonly requestId: string };

/**
 * Its answers (protocol HostMessage members). The runtime's records pass through unchanged; this feature does not read
 * them, so they are not typed here, which keeps the protocol out of this module's imports.
 */
export type PanelReply =
  | { readonly type: "sessions.list"; readonly sessions: readonly PanelSession[] }
  | { readonly type: "host.notice"; readonly level: "error"; readonly text: string }
  | { readonly type: "conversations.list"; readonly conversations: readonly unknown[]; readonly error?: string }
  | { readonly type: "conversation.read.result"; readonly requestId: string; readonly history?: unknown; readonly error?: string };

export interface ChatPanelsPorts<TPanel extends PanelRecord> {
  /** The workspace storage; absent in hosts without a workspace. */
  store(): PanelStore | undefined;
  /** The window's workspace folders; the first is the project of a chat saved without one. */
  workspaceRoots(): readonly string[];
  panels(): Iterable<TPanel>;
  connect(projectRoot?: string): Promise<PanelRuntime>;
  /** A live chat keeps its own project's runtime connection. */
  connectPanel(panel: TPanel): Promise<PanelRuntime>;
  /** The chat's tab shows a running run. */
  running(panel: TPanel): boolean;
  /** The chat has work in flight (a run, waiting messages, a session change) that deletion must not cut off. */
  busy(panel: TPanel): boolean;
  /** Whether the sidebar lists this chat: a conductor chat is listed only while the project's conductor mode is on. */
  listed(state: ChatPanelState): boolean;
  /** A chat the sidebar lists even before it has a run (the project's conductor chat). */
  pinned?(state: ChatPanelState): boolean;
  /** An internal session a chat starts for concurrent answers; it has no window of its own. */
  internalSession(agentId: string, known: ReadonlySet<string>): boolean;
  /** A Main session was deleted: drop what other features cached for it (agent refreshes, task history). */
  agentDeleted(client: PanelRuntimeClient, state: ChatPanelState): void;
  /** The project's task list changed; show it again in that project's open chats. */
  projectTasksChanged(state: ChatPanelState): Promise<void>;
  post(panel: TPanel, message: PanelReply): Promise<void>;
}

/**
 * One chat known to the Agent sidebar: whether a run of it is running, and what the plugin's session summary says.
 * `hidden` chats are not listed (사용자님 2026-12-06, answer "1": saved and open chats and the sessions that run or wait
 * for the person are listed; the rest are found through the restore list); lookups by session still find them.
 */
export interface SidebarAgent {
  readonly state: ChatPanelState;
  readonly running: boolean;
  readonly hidden?: boolean;
  /** An open decision or interview question waits for the person. */
  readonly waiting?: boolean;
  readonly runCount?: number;
  readonly lastActivity?: string;
  readonly firstQuestion?: string;
  readonly workingHelpers?: number;
  readonly joinedChat?: string;
}

/** What the Agent sidebar asks of the chat panels (the panel manager provides it). */
export interface SidebarPanels {
  onAgentsChanged(listener: () => void): { dispose(): void };
  sidebarAgents(): Promise<SidebarAgent[]>;
  previewSidebarAgentDeletion?(state: ChatPanelState): Promise<number | undefined>;
  deleteSidebarAgent?(state: ChatPanelState, options?: { readonly withTasks?: boolean }): Promise<readonly string[]>;
  openSidebarAgent(state: ChatPanelState, background?: boolean): Promise<void>;
  renameSidebarAgent(state: ChatPanelState, title: string): Promise<void>;
  openControlCenter(state?: ChatPanelState): Promise<void>;
  isConductorChat(state: ChatPanelState): boolean;
}

/** Revives a chat panel VS Code restored from its serialized state. */
export interface PanelReviver<TPanel> {
  revive(panel: TPanel, state: unknown): Promise<void>;
}
