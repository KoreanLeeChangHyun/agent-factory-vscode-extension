/**
 * What the chat panel manager's parts read from it (refactoring unit 30 lane 3): the live panels, the runtime connection,
 * the chat list, the editor operations the manager keeps and the feature hosts it wires. The parts (control-center.ts,
 * initialize.ts, messages.ts, ../sessions.ts) and the feature ports (features.ts) read the manager only through this, so
 * none of them imports the manager; a part that needs another part names it in its own host interface.
 */
import type * as vscode from "vscode";
import type { ExecutionMode, AgentRuntimeClient } from "../../../agent-factory/runtime/client/agent-client";
import type { HostMessage, VariablesSection } from "../../../../protocol/messages";
import type { AgentModelSetting } from "../../../../common/types/agent-models";
import type { ChatPanelState, ComposerPreferences, SidebarAgent, ChatPanelsHost } from "../../../../modules/chat-panels/index";
import type { ChatQueueHost } from "../../../../modules/chat-queue/index";
import type { ComposerSettings } from "../../../../modules/composer-settings/index";
import type { ConductorChats } from "../../../../modules/conductor/index";
import type { DocsAudit, LinkHost } from "../../../../modules/control-center";
import type { DecisionsHost } from "../../../../modules/decisions/index";
import type { HelpersHost } from "../../../../modules/helpers";
import type { OwnerModels, OwnerRoomHost, OwnerSessionActions } from "../../../../modules/owners";
import type { GeneralSettingsHost } from "../../../../modules/settings";
import type { TimelineHost } from "../../../../modules/timeline";
import type { WorkUnitHost } from "../../../../modules/work-units";
import type * as MessagesTypes from "../../../../protocol/messages";
import type { useAgentPreset } from "../../settings/agent-settings-store";
import type { PromptShortcutStore } from "../../settings/prompt-shortcut-store";
import type { NoteStore } from "../../settings/note-store";
import type { NoteBroker } from "../../brokers/note-broker";
import type { SecretBroker } from "../../brokers/secret-broker";
import type { SudoBroker } from "../../brokers/sudo-broker";
import type { ChatBots } from "../../bots/chat-bots";
import type { DesktopBotHost } from "../../bots/desktop-bot-host";
import type { DebugTap } from "../../debug/debug-bridge";
import type { ControlCenterWindows } from "../../windows/control-center-window";
import type { AccountUsageStore } from "../account-usage";
import type { ChatAttachments } from "../chat-attachments";
import type { ChatDeploy } from "../chat-deploy";
import type { EmbeddedChatSurface } from "../embedded-chat-surface";
import type { ProviderHub } from "../provider-hub";
import type { TestEnvironmentHub } from "../test-environment-hub";
import type { UserShellRunner } from "../user-shell";
import type { ChatTemplateRenderer } from "./chat-template-renderer";
import type { ManagedPanel, RuntimeConnection } from "./managed-panel";
import type { ChatPanelTabs } from "./tabs";

/** A chat's agent settings set, as the settings store reads and writes it. */
export type ChatAgentSettings = NonNullable<Awaited<ReturnType<typeof useAgentPreset>>>;

/** The status items the chats show, as the host sends them. */
export type StatusItems = NonNullable<Extract<HostMessage, { type: "status.updated" }>["items"]>;

export interface PanelHost {
  readonly context: vscode.ExtensionContext;
  readonly templates: ChatTemplateRenderer;
  readonly viewType: string;
  readonly statusItems: () => StatusItems;
  readonly connectRuntime: (projectRoot?: string) => Promise<RuntimeConnection>;
  readonly panels: Map<string, ManagedPanel>;
  /** UI configuration projections only; never registered as chats, sessions or runtime Agents. */
  readonly settingsPanels: Map<vscode.WebviewPanel, ManagedPanel>;
  readonly disposedPanels: WeakSet<vscode.WebviewPanel>;
  readonly embeddedChats: Map<string, EmbeddedChatSurface>;
  readonly deletingPanels: Set<string>;
  readonly deletedPanels: Set<string>;
  noteStore?: NoteStore;
  debugTap: DebugTap | undefined;
  activePanelId: string | undefined;
  startupHandled: boolean;
  readonly disposed: boolean;

  readonly chatQueue: ChatQueueHost<ManagedPanel>;
  readonly chatPanels: ChatPanelsHost<ManagedPanel>;
  readonly timeline: TimelineHost<ManagedPanel>;
  readonly decisions: DecisionsHost<ManagedPanel, AgentRuntimeClient>;
  readonly owners: OwnerRoomHost<ManagedPanel, Extract<MessagesTypes.ClientMessage, { type: "chat.send" }>, MessagesTypes.TeamRoomEntry>;
  readonly ownerModels: OwnerModels<ManagedPanel>;
  readonly ownerSessions: OwnerSessionActions<ManagedPanel>;
  readonly conductors: ConductorChats<ManagedPanel>;
  readonly helpers: HelpersHost<ManagedPanel, AgentRuntimeClient>;
  readonly workUnits: WorkUnitHost<ManagedPanel>;
  readonly general: GeneralSettingsHost<ManagedPanel>;
  readonly links: LinkHost<ManagedPanel>;
  readonly docsAudits: DocsAudit;
  readonly composerSettings: ComposerSettings;
  readonly providers: ProviderHub;
  readonly usage: AccountUsageStore;
  readonly bots: ChatBots;
  readonly desktopBot: DesktopBotHost;
  readonly deploy: ChatDeploy;
  readonly attachments: ChatAttachments;
  readonly testEnvironment: TestEnvironmentHub;
  readonly sudoBroker: SudoBroker;
  readonly secretBroker: SecretBroker;
  readonly noteBroker: NoteBroker;
  readonly userShell: UserShellRunner;
  readonly tabs: ChatPanelTabs;

  post(panel: vscode.WebviewPanel, message: HostMessage): Promise<void>;
  broadcast(message: HostMessage): Promise<void>;
  connectPanelRuntime(managed: ManagedPanel): Promise<RuntimeConnection>;
  configurationPanels(): ManagedPanel[];
  findActivePanel(): ManagedPanel | undefined;
  savedAgents(): ChatPanelState[];
  sidebarAgents(): Promise<SidebarAgent[]>;
  removedChat(state: ChatPanelState): boolean;
  rememberAgent(state: ChatPanelState): Promise<void>;
  restoreProjectBinding(state: ChatPanelState): ChatPanelState;
  sameProject(left: ChatPanelState, right: ChatPanelState): boolean;
  agentIdentity(state: ChatPanelState): string;
  historyRevision(state: ChatPanelState): number;
  invalidateProjectHistory(state: ChatPanelState): void;
  notifyAgents(): void;
  isConductorChat(state: ChatPanelState): boolean;
  openSidebarAgent(state: ChatPanelState, background?: boolean): Promise<void>;
  openControlCenter(state?: ChatPanelState, selection?: { workflowId: string; taskId: string }): Promise<void>;
  openSecretManager(section?: VariablesSection): Promise<void>;
  openConductor(projectRoot: string): Promise<void>;
  createDraftChat(projectRoot: string | undefined, designateConductor?: boolean, column?: vscode.ViewColumn): Promise<void>;
  attach(panel: vscode.WebviewPanel, state: ChatPanelState, runtimeClient?: AgentRuntimeClient): Promise<void>;
  webviewOptions(panelId: string): vscode.WebviewPanelOptions & vscode.WebviewOptions;
  newChatPreferences(role?: "main" | "work" | "verification"): ComposerPreferences;
  controlCenterWindows(): ControlCenterWindows;
  promptShortcuts(): PromptShortcutStore;
  tabLoading(managed: ManagedPanel): boolean;
  refreshTabLoading(managed: ManagedPanel): void;
  setTabRole(managed: ManagedPanel, role: "conductor" | "performer"): void;
  /** The view's report that the chat waits (or no longer waits) for the Human's answer. */
  setTabAsking(managed: ManagedPanel, asking: boolean): void;
  /** The tab became active: a finished run counts as seen. */
  markTabSeen(managed: ManagedPanel): void;
  panelActivity(managed: ManagedPanel): boolean;
  defaultExecutionMode(): ExecutionMode;
  effectiveModel(managed: ManagedPanel): string | undefined;
  concurrentSessions(): number;
  /** The owner window's settings view: its chat-shaped context and its host.initialize. */
  controlSettingsContext(root: string, panel: vscode.WebviewPanel): ManagedPanel;
  initializeControlSettings(root: string, panel: vscode.WebviewPanel): Promise<void>;

  // Feature steps the manager keeps as one-line delegates, so a replaced step is the one every part calls.
  handleMessage(managed: ManagedPanel, rawMessage: unknown): Promise<void>;
  dispatchMessage(managed: ManagedPanel, rawMessage: unknown): Promise<void>;
  ensureController(managed: ManagedPanel): Promise<void>;
  reconnectController(managed: ManagedPanel): Promise<void>;
  ensureSudoBroker(managed: ManagedPanel): Promise<void>;
  sendChat(managed: ManagedPanel, text: string, attachments: Parameters<ChatQueueSend>[2], execution: Parameters<ChatQueueSend>[3], id: string,
    executionMode?: Parameters<ChatQueueSend>[5], executionModeExplicit?: boolean): Promise<void>;
  sendAgentList(managed: ManagedPanel): Promise<void>;
  scheduleAgentList(managed: ManagedPanel, immediate?: boolean): void;
  restoreConversationHistory(managed: ManagedPanel, client: AgentRuntimeClient, before?: string, session?: string): Promise<void>;
  openChildAgent(managed: ManagedPanel, agentId: string, runId?: string): Promise<void>;

  // The agent settings the manager converts with the configuration core.
  agentSettingsFromState(state: ChatPanelState): ChatAgentSettings;
  applyAgentSettings(state: ChatPanelState, settings: ChatAgentSettings, scope: "global" | "project" | "chat", name: string): ChatPanelState;
  assertAgentSettingsCompatible(managed: ManagedPanel, settings: ChatAgentSettings, checkProvider?: boolean): Promise<void>;
  maestroForChat(managed: ManagedPanel, settings: ChatAgentSettings): Promise<ChatAgentSettings>;
  refreshAgentDefaults(managed: ManagedPanel): Promise<void>;
  saveComposerPreferences(state: ChatPanelState): Promise<void>;
  performerStatusItems(): StatusItems;
  saveStatusItems(panel: vscode.WebviewPanel, items: StatusItems, setting?: "statusItems" | "performerStatusItems"): Promise<void>;
  /** The chat's router setting, for a message sent without one. */
  routerModel(state: ChatPanelState): AgentModelSetting | undefined;
}

/** The chat queue's send step, whose parameters the manager's sendChat takes. */
type ChatQueueSend = ConstructorParameters<typeof ChatQueueHost>[0]["sendChat"];
