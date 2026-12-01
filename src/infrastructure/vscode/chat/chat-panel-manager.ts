import type * as AgentClientTypes from "../../agent-factory/runtime/agent-client";
import type * as SudoBrokerTypes from "./sudo-broker";
import type * as OwnerMentionsTypes from "../../../modules/chat/owner-mentions";
import type * as WorkChatTypes from "../../../protocol/work-chat";
import type * as MessagesTypes from "../../../protocol/messages";
import { isControlSettingsMessage } from "../../../protocol/control-settings";
import { normalizeGeneralSettings, shouldNotify, type GeneralSettings, type NotificationKind } from "../../../common/types/general-settings";
import { modelAliasReader } from "../../agent-factory/providers/model-aliases";
import type { AgentDefaults } from "../../../core/config/agent-settings";
import { directProfileModel, effectiveResolver, semanticProfileModels } from "../../../core/config/agent-settings";
import { docsAuditDue, parseDocsAuditSchedule, type DocsAuditSchedule, type DocsAuditRecord } from "../../../common/types/docs-audit";
import { BOT_DEFAULT_PROMPTS, resolveBotPrompt } from "../../../modules/chat/bot-prompts";
import { localCompanionAvailable } from "../../../modules/chat/bot-build-policy";
import { CONDUCTOR_CHAT_TITLE, DEMOTED_CONDUCTOR_TITLE, chooseConductorChat, conductorRenameRefusal, recordedConductors } from "../../../modules/chat/conductor-chat";
import type { ConversationFlow } from "../../../modules/chat/message-flow";
import { workUnitContextText, workUnitBranch } from "../work-units/work-unit-context";
import { unitGit, validateUnitBranch, directBranchEvidence } from "../work-units/work-unit-git";
import { CONTROL_CENTER_VIEW_TYPE, ControlCenterWindows, restoredControlCenterRoot, restoredControlCenterView } from "../windows/control-center-window";
import { EmbeddedChatSurface } from "./embedded-chat-surface";
import { hostDialogs } from "../windows/host-dialog";
import { restoreEditorTab } from "../windows/restored-editor-tab";
import { openContractPanel } from "../windows/contract-panel";
import { listContracts } from "../../filesystem/contracts";
import { readAgentDefaults, updateAgentPresetField, updateAgentPresetFastMode, useAgentPreset, ensureAgentPresets, watchAgentSets } from "../settings/agent-settings-store";
import { readMarkdownImage } from "./markdown-image";
import { localize, describeLocalizedMessage } from "../../../common/localization";
import { conductorQueueIngress, taskExecution } from "../../../modules/chat/task-selection";
import { helperNumbers, workflowHelperCalls } from "../../../modules/chat/helper-numbers";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { DocumentLibrary } from "../windows/document-library";
import { ArchifyEditor, pluginScriptsDirectory } from "../windows/archify-editor";
import { readCliTheme } from "../../agent-factory/providers/cli-theme";
import { randomUUID, createHash } from "node:crypto";
import { childReportContext, workflowReportContext, CHILD_REPORT_GUIDANCE, WORKFLOW_REPORT_GUIDANCE, WORKFLOW_DECISION_GUIDANCE } from "../../agent-factory/runtime/workflow-notification";
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { readGitBranch } from "../work-units/git-branch";
import { NoteStore } from "../settings/note-store";
import { NoteBroker } from "./note-broker";
import { NoteAttachmentStore } from "../attachments/note-attachment-store";
import { PromptShortcutError, PromptShortcutStore } from "../settings/prompt-shortcut-store";
import { RunningTitle, shouldShowTabLoading } from "./running-title";
import { idleTabIcon, prepareTabIcons, resolveTabIcon, type TabIconSet } from "./tab-icons";
import * as vscode from "vscode";
import type { StatusItemId } from "../../../core/config/types";
import { resolvePerformerStatusItems } from "../../../core/config/resolver";
import type { AttachmentReference } from "../../../common/types/attachment";
import {
  createDraftChatState,
  restoreChatState,
  PERFORMER_CHAT_TITLE,
  readReasoning,
  type ChatPanelState,
  type CapturedAgentRun,
  type ComposerPreferences,
  type OwnerHelperRole,
  type SessionModel
} from "../../../modules/chat/chat-state";
import type { ChatRejectionReason, HostMessage, VariablesSection } from "../../../protocol/messages";
import { DISPATCH_ID, type ExecutionOptions } from "../../../common/types/agent-runtime";
import { providerMigrationMessage } from "../../../modules/chat/provider-migration";
import { parseClientMessage } from "../../../protocol/validator";
import type { ChatTemplateRenderer } from "./chat-template-renderer";
import type { AgentRuntimeClient, ChildAgentSession, ConversationHistory } from "../../agent-factory/runtime/agent-client";
import { modelSelectionCatalog } from "../../agent-factory/providers/model-catalog";
import { isProviderDetected } from "../../agent-factory/providers/provider-detection";
import { MAESTRO_SET_ID, maestroForProvider } from "../../agent-factory/providers/maestro-selection";
import type { AgentModels, AgentModelSetting } from "../../../common/types/agent-models";
import { exhaustedProviders, fallbackModel, switchRoleModels, type ProviderSwitch } from "../../../modules/chat/provider-switch";
import { ChatSessionController, isInternalMainSession } from "../../../modules/chat/session-controller";
import { ChatSemanticSessions } from "../../codex/semantic-sessions";
import { semanticExecution } from "../../../modules/chat/semantic-dialogue";
import { SudoBroker } from "./sudo-broker";
import { UserShellRunner } from "./user-shell";
import { userShellContext } from "../../../modules/chat/user-shell-context";
import { SecretBroker } from "./secret-broker";
import { SecretManagerWindow } from "../windows/secret-manager";
import { ConductorQueueChannel, type ConductorQueueLine } from "../../agent-factory/projects/conductor-queue-client";
import type { ManagedPanel, PostMessage, RuntimeConnection } from "./managed-panel";
import type { DebugActivity, DebugBridgeHost, DebugChat, DebugDelegation, DebugTap } from "./debug-bridge";
import { modelProvider } from "./managed-panel";
import { diagnostics, describeError } from "../../../common/diagnostics";
import { createRoutingLog, type RoutingLog } from "../../agent-factory/runtime/routing-log";

const hostLog = diagnostics("host.chat");
const dispatchFailure = (error: unknown): OutboxFailure => ({ kind: "dispatch", at: new Date().toISOString(),
  message: error && typeof error === "object" && "message" in error && typeof error.message === "string" ? error.message : String(error) });
import { parseLocalLink, resolveLocalLinkPath, LINK_ATTACHMENTS_PREFIX, type LinkAttachment } from "./local-links";
import { ChatAttachments, assertAttachmentScopeId, imageMediaType, uniqueUris } from "./chat-attachments";
import { ChatOutbox, unclassifiedFailure, type ComposerRequest, type OutboxFailure } from "./chat-outbox";
import { ChatDeploy } from "./chat-deploy";
import { TerminalDeliveries } from "./terminal-deliveries";
import type { RequestTrackingMessage } from "../../../protocol/request-tracking";
import { ChatBots } from "./chat-bots";
import { DesktopBotHost } from "./desktop-bot-host";
import { AccountUsageStore } from "./account-usage";
import { ConductorQueueBridge } from "./conductor-queue-bridge";
import { ProviderHub } from "./provider-hub";
import { TestEnvironmentHub } from "./test-environment-hub";
import { DocsGitOffer } from "./docs-git-offer";
import { createLoadingWebviewPanel, showPanelLoading } from "../webview-loading";
import { everyoneMentionMessage, OwnerMentionWaker, ownerMentionMessage, ownerReservationMessage, RESERVATION_IDLE_CHECK_MS, RESERVATION_LATE_LIMIT_MS, reservationCheckDelay } from "../../../modules/chat/owner-mentions";
export { deployStatusRetryable } from "./chat-deploy";

const GENERAL_SETTINGS_KEY = "agentFactory.general.v1";
const LAST_CHAT_KEY = "agentFactory.mainChat.lastPanel";
/** Per project (workspaceState): the panel ID of the project's one conductor chat. */
const CONDUCTOR_CHATS_KEY = "agentFactory.mainChat.conductorChats";
const CONDUCTOR_ENABLED_KEY = "agentFactory.mainChat.conductorEnabled";
/** Closing the last chat is a layout choice, distinct from shutting down the extension host. */
const LAST_CHAT_CLOSED_KEY = "agentFactory.mainChat.lastChatClosed";
const DELETED_PANELS_KEY = "agentFactory.mainChat.deletedPanels";
const COMPOSER_PREFERENCES_KEY = "agentFactory.mainChat.composerPreferences";
// Per project (workspaceState): the Human's Work isolation toggle, off by default.
const WORK_ISOLATION_KEY = "agentFactory.mainChat.workIsolation";
// A conductor chat's owner session keeps its own Work isolation value (Human 2026-11-12, proposal "전체 탭을 지휘자 기준으로").
const SESSION_WORK_ISOLATION_KEY = "agentFactory.mainChat.sessionWorkIsolation";
/** Per-project periodic documents check: the Human's interval and the last time a Main chat started one. */
const DOCS_AUDIT_KEY = "agentFactory.mainChat.docsAudit";
const DOCS_AUDIT_RECORDS_KEY = "agentFactory.mainChat.docsAudit.records";
const DOCS_AUDIT_CHECK_MS = 60 * 1000;
// agy answers /usage locally without a model turn; refresh it at most this often across panels.
const AGENT_REFRESH_INTERVAL_MS = 2_000;
const AGENT_IDLE_VISIBLE_REFRESH_INTERVAL_MS = 5_000;
const AGENT_IDLE_HIDDEN_REFRESH_INTERVAL_MS = 15_000;
const SIDEBAR_AGENTS_KEY = "agentFactory.sidebar.agents";

export interface SidebarAgent {
  readonly state: ChatPanelState;
  readonly running: boolean;
}

/** The recorded identity of one terminal workflow report: the loop and the state it reported. */
function workflowDeliveryIdentity(flow: Record<string, unknown>): string {
  return JSON.stringify([flow.loopId, flow.status, flow.latestWorkRunId, flow.latestVerificationRunId,
    flow.terminalReason, flow.controlPlaneError, flow.pendingDecision]);
}

/**
 * Error wording, object field order and diagnostic refreshes are not new completion events; a new terminal run is.
 * Existing deliveries keep their original bytes and key.
 */
function workflowDeliveryEvent(value: string): string {
  try {
    const fields = JSON.parse(value);
    const decision = fields[6];
    return JSON.stringify([fields[0], fields[1], fields[2], fields[3], decision?.id, decision?.questionHash, decision?.status]);
  } catch { return value; }
}

/** A history page whose messages name the Main session they came from. */
function withSession(history: ConversationHistory, agentId: string): ConversationHistory {
  // Messages inherited from a forked conversation keep the agent that holds them.
  return { ...history, messages: history.messages.map(message => ({ ...message, agentId: message.agentId ?? agentId })) };
}

export class ChatPanelManager implements vscode.Disposable {
  private readonly openingChats = new Map<string, Promise<void>>();
  private readonly chatTabPanels = new WeakMap<vscode.Tab, vscode.WebviewPanel>();
  private readonly panelChatTabs = new WeakMap<vscode.WebviewPanel, vscode.Tab>();
  private readonly attachments: ChatAttachments;
  private readonly deploy: ChatDeploy;
  private readonly deliveries: TerminalDeliveries;
  private readonly bots: ChatBots;
  /** The one desktop bot on the user's PC; chats link to it from their webviews. */
  public readonly desktopBot: DesktopBotHost;
  private readonly usage: AccountUsageStore;
  private readonly conductor: ConductorQueueBridge;
  private readonly providers: ProviderHub;
  private readonly testEnvironment: TestEnvironmentHub;
  private readonly docsGitOffer: DocsGitOffer;
  private controlCenters?: ControlCenterWindows;
  private readonly workChatPeers = new Map<vscode.WebviewPanel, Map<string, { managed: ManagedPanel; writable: boolean }>>();
  private readonly embeddedChats = new Map<string, EmbeddedChatSurface>();
  private workChatOpening: Promise<void> = Promise.resolve();
  private readonly taskStopsPending = new Set<string>();
  private generalSettingsWrite: Promise<void> = Promise.resolve();
  private secureInputWrite: Promise<void> = Promise.resolve();
  private startupHandled = false;
  private disposed = false;
  /** Serialize ON/OFF transitions, including repeated clicks while opening. */
  private conductorChanges: Promise<void> = Promise.resolve();
  private docsAuditTimer: ReturnType<typeof setInterval> | undefined;
  private docsAuditOfferedAt = 0;
  private docsAuditOfferedTo?: string;
  private docsAuditWrite: Promise<void> = Promise.resolve();
  public readonly viewType = "agentFactory.mainChat";
  private noteStore?: NoteStore;
  private readonly noteBroker = new NoteBroker(
    () => this.noteStore ??= new NoteStore(this.context.globalState, this.context.workspaceState),
    () => new NoteAttachmentStore(this.context.globalStorageUri.fsPath));
  private promptShortcutStore?: PromptShortcutStore;
  private readonly disposedPanels = new WeakSet<vscode.WebviewPanel>();
  private readonly panels = new Map<string, ManagedPanel>();
  /** UI configuration projections only; never registered as chats, sessions or runtime Agents. */
  private readonly settingsPanels = new Map<vscode.WebviewPanel, ManagedPanel>();
  /** Development host only: the chat test bridge observing panel traffic. */
  public debugTap: DebugTap | undefined;
  private activePanelId: string | undefined;
  private tabIcons: TabIconSet | undefined;
  private tabIconPreparation: Promise<void> | undefined;
  private readonly sidebarListeners = new Set<() => void>();
  private sidebarAgentWrite: Promise<void> = Promise.resolve();
  private branchNoticeWrite: Promise<void> = Promise.resolve();
  private readonly agentRefreshes = new WeakMap<AgentRuntimeClient, Map<string, Promise<{
    readonly agents: readonly AgentClientTypes.ChildAgentSession[];
    readonly workflows: readonly Record<string, unknown>[] | undefined;
  }>>>();
  private readonly taskDeletesPending = new Set<string>();
  private readonly workflowActionsPending = new Set<string>();
  private taskHistoryRevision = 0;
  private readonly projectHistoryRevisions = new Map<string, number>();
  private readonly deletingPanels = new Set<string>();
  private readonly deletedAgentIds = new Set<string>();
  private readonly deletedPanels = new Set<string>();
  private readonly secretBroker = new SecretBroker(() => this.context.secrets, () => this.context.workspaceState,
    (names, executable) => hostLog.info("secret.use", { names, executable }));
  /** Composer shell mode: the Human's own commands, run by the host per chat panel. */
  private readonly userShell = new UserShellRunner();
  private readonly sudoBroker = new SudoBroker((runId, agentId) => {
    const active = this.findActivePanel();
    const managed = active && (active.state.role ?? "main") === "main" && active.controller?.running && active.controller.runId === runId && active.state.agentId === agentId ? active :
      [...this.panels.values()].find(candidate => (candidate.state.role ?? "main") === "main" && candidate.controller?.running && candidate.controller.runId === runId && candidate.state.agentId === agentId);
    const cwd = managed?.worktree?.workingDirectory ?? managed?.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    return managed && cwd ? { id: managed.state.panelId, cwd,
      post: (message: SudoBrokerTypes.SudoChallenge | { type: "sudo.closed" }) => {
        if (!managed.panel.visible) managed.panel.reveal(undefined, true);
        return this.post(managed.panel, message);
      } } : undefined;
  });

  public onAgentsChanged(listener: () => void): vscode.Disposable {
    this.sidebarListeners.add(listener);
    return { dispose: () => { this.sidebarListeners.delete(listener); } };
  }

  private notifyAgents(): void {
    for (const listener of this.sidebarListeners) listener();
  }

  private async connectPanelRuntime(managed: ManagedPanel): Promise<RuntimeConnection> {
    // A live conversation keeps its original project's runtime even if the
    // workspace's first folder changes or the discovery cache expires.
    return managed.runtimeClient ? { available: true, client: managed.runtimeClient, projectRoot: managed.state.projectRoot } : this.connectRuntime(managed.state.projectRoot);
  }

  private restoreProjectBinding(state: ChatPanelState): ChatPanelState {
    const saved = this.context.workspaceState?.get<string>(`agentFactory.panel.project.${state.panelId}`);
    const known = typeof saved === "string" && isAbsolute(saved) && !saved.includes("\0") ? saved : undefined;
    const projectRoot = known ?? state.projectRoot ?? this.savedAgents().find(entry => entry.panelId === state.panelId)?.projectRoot;
    return projectRoot ? { ...state, projectRoot } : state;
  }

  private async rememberProjectBinding(state: ChatPanelState): Promise<void> {
    if (state.projectRoot) await this.context.workspaceState?.update(`agentFactory.panel.project.${state.panelId}`, state.projectRoot);
  }

  private async recoverProjectBinding(state: ChatPanelState): Promise<ChatPanelState> {
    state = this.restoreProjectBinding(state);
    if (state.projectRoot) return state;
    const agentId = (state.role ?? "main") === "main" ? state.agentId : state.capturedRun?.parentAgentId;
    if (!agentId) return state;
    const roots = [...new Set([...(vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath),
      ...this.savedAgents().map(entry => entry.projectRoot).filter((root): root is string => Boolean(root))])];
    if (roots.length < 2) return state;
    const matches: { root: string; conversationId?: string }[] = [];
    let unavailable = false;
    for (const root of roots) {
      try {
        const connection = await this.connectRuntime(root);
        if (!connection.available) { unavailable = true; continue; }
        const session = (await connection.client.listSessions()).find(session => session.agentId === agentId);
        if (session) matches.push({ root, conversationId: session.conversationId });
      } catch { unavailable = true; }
    }
    // Old Webview snapshots have no root. Only recorded identity establishes
    // their owner; folder order and an unavailable lookup cannot establish it.
    const conversationMatches = (state.role ?? "main") === "main" && state.conversationId
      ? matches.filter(match => match.conversationId === state.conversationId) : [];
    const selected = conversationMatches.length === 1 ? conversationMatches[0] : matches.length === 1 ? matches[0] : undefined;
    if (unavailable) throw new Error("Stored panel project could not be confirmed because a runtime lookup is unavailable");
    if (selected) return { ...state, projectRoot: selected.root };
    if (matches.length > 1) throw new Error("Stored panel project is ambiguous; its recorded identities match multiple workspace projects");
    return state;
  }

  private sameProject(left: ChatPanelState, right: ChatPanelState): boolean {
    const fallback = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    return (left.projectRoot ?? fallback) === (right.projectRoot ?? fallback);
  }

  private agentIdentity(state: ChatPanelState): string {
    return state.projectRoot ? createHash("sha256").update(state.projectRoot).digest("hex").slice(0, 32) + "." + state.agentId : String(state.agentId);
  }

  private deliveryStorageKey(prefix: string, state: ChatPanelState): string {
    return prefix + this.agentIdentity(state);
  }

  private historyRevision(state: ChatPanelState): number {
    return state.projectRoot ? this.projectHistoryRevisions.get(state.projectRoot) ?? 0 : this.taskHistoryRevision;
  }

  private invalidateProjectHistory(state: ChatPanelState): void {
    if (state.projectRoot) this.projectHistoryRevisions.set(state.projectRoot, this.historyRevision(state) + 1);
    else this.taskHistoryRevision++;
  }

  /** The project's designated conductor chat while it still exists (live, or saved and not deleted). */
  private conductorPanelId(projectRoot: string | undefined): string | undefined {
    if (!projectRoot) return undefined;
    const id = this.context.workspaceState?.get<Record<string, string>>(CONDUCTOR_CHATS_KEY)?.[projectRoot];
    if (typeof id !== "string" || this.deletedPanels.has(id) || this.context.workspaceState?.get<readonly string[]>(DELETED_PANELS_KEY)?.includes(id)) return undefined;
    const live = this.panels.get(id);
    return (live && !live.disposed) || this.savedAgents().some(entry => entry.panelId === id) ? id : undefined;
  }

  /** Whether this Main chat is its project's conductor chat, whose name is fixed. */
  public isConductorChat(state: ChatPanelState): boolean {
    if ((state.role ?? "main") !== "main") return false;
    const root = this.restoreProjectBinding(state).projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    return Boolean(root) && this.conductorPanelId(root) === state.panelId;
  }

  /** Existing projects retain their designated conductor; new projects start OFF. */
  public conductorEnabled(projectRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath): boolean {
    if (!projectRoot) return false;
    return this.context.workspaceState?.get<Record<string, boolean>>(CONDUCTOR_ENABLED_KEY)?.[projectRoot]
      ?? Boolean(this.conductorPanelId(projectRoot));
  }

  public toggleConductor(): Promise<void> {
    return this.setConductorEnabled();
  }

  public setConductorEnabled(enabled?: boolean, projectRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath): Promise<void> {
    if (!projectRoot) return Promise.resolve();
    const change = this.conductorChanges.then(async () => {
      this.startupHandled = true;
      const next = enabled ?? !this.conductorEnabled(projectRoot);
      const map = this.context.workspaceState?.get<Record<string, boolean>>(CONDUCTOR_ENABLED_KEY) ?? {};
      await this.context.workspaceState?.update(CONDUCTOR_ENABLED_KEY, { ...map, [projectRoot]: next });
      try {
        if (next) {
          await this.openConductor(projectRoot);
        } else {
          const id = this.conductorPanelId(projectRoot);
          const saved = this.savedAgents().find(entry => entry.panelId === id);
          if (saved) {
            const restored = this.restoredTabsOf(saved);
            if (restored.length) await vscode.window.tabGroups.close(restored, true);
          }
          if (id) this.panels.get(id)?.panel.dispose();
        }
      } catch (error) {
        await this.context.workspaceState?.update(CONDUCTOR_ENABLED_KEY, map);
        throw error;
      } finally {
        this.updateConductorContext();
        this.notifyAgents();
      }
    });
    this.conductorChanges = change.catch(() => undefined);
    return change;
  }

  /** Designation is explicit: opening a soloist never promotes it to conductor. */
  /**
   * The one place a chat becomes its project's conductor (Human 2026-11-25, message d5ca4c00: "두번쨰 지휘자라는 개념은
   * 없음 무조건 기존 지휘자가 열려야함"). Any record of an existing conductor wins: the owner window's flow records, then
   * the designation, then a saved chat with the conductor's name. `draftPanelId` is designated only when the project
   * has no record of a conductor at all.
   */
  private async ensureConductor(projectRoot: string, draftPanelId?: string): Promise<string | undefined> {
    const recorded = await this.adoptRecordedConductor(projectRoot);
    if (recorded) return recorded;
    const current = this.conductorPanelId(projectRoot);
    if (current) return current;
    const map = this.context.workspaceState?.get<Record<string, string>>(CONDUCTOR_CHATS_KEY) ?? {};
    const designated = map[projectRoot];
    // A designation whose chat left the chat list without being deleted still names the existing conductor.
    if (typeof designated === "string" && !this.deletedPanels.has(designated) && !this.context.workspaceState?.get<readonly string[]>(DELETED_PANELS_KEY)?.includes(designated)
      && !this.conductorSessionGone.has(JSON.stringify([projectRoot, designated]))) return designated;
    const id = projectRoot in map ? draftPanelId
      : chooseConductorChat(this.savedAgents().filter(entry => !this.removedChat(entry)), projectRoot)?.panelId ?? draftPanelId;
    if (!id) return undefined;
    await this.context.workspaceState?.update(CONDUCTOR_CHATS_KEY, { ...map, [projectRoot]: id });
    hostLog.info("conductor.designated", { projectRoot, panelId: id });
    // Conductor records left at this point belong to deleted conductors; their owners must not count beside the new one's.
    if (this.flowRecords(projectRoot).some(flow => flow.sessionRole === "conductor" && flow.chatId !== id)) await this.demoteConductors(projectRoot, id);
    return id;
  }

  /** Recorded conductor chats whose primary session the runtime no longer holds: deleted conductors, never reopened. */
  private readonly conductorSessionGone = new Set<string>();
  private readonly conductorRepairRetries = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly conductorSwitches = new Map<string, ReturnType<typeof setTimeout>>();

  /**
   * One conductor chat per project (Human 2026-11-25, message 776deeaa: "지휘자는 1개여야함"). The chat list and the
   * designation live in workspace state, which VS Code starts empty when it opens the folder under a new workspace
   * identity (observed 2026-11-21: storage c7d29076 → d4a36228, after which ON created a second conductor chat). The
   * owner window's flow records live in global state and the sessions in the runtime, so the earliest recorded
   * conductor chat whose primary session still exists is designated again, restored to the chat list, and every later
   * conductor chat becomes a soloist with its records kept. Returns the kept chat, or undefined when none is recorded.
   */
  private async adoptRecordedConductor(projectRoot: string): Promise<string | undefined> {
    const flows = this.flowRecords(projectRoot);
    if (!flows.some(flow => flow.sessionRole === "conductor")) return undefined;
    const connection = await this.connectRuntime(projectRoot).catch(() => ({ available: false as const }));
    const sessions = connection.available
      ? await connection.client.listSessions().then(list => new Map(list.map(session => [session.agentId, session])), () => undefined) : undefined;
    // Without the runtime, no recorded conductor is taken for deleted: the earliest one opens, and demoting the others
    // waits until the runtime confirms which sessions exist (a retry below), so a wrong guess cannot demote the real one.
    const recorded = recordedConductors(flows, agentId => !sessions || sessions.has(agentId));
    if (sessions) {
      for (const flow of recordedConductors(flows, () => true)) {
        const key = JSON.stringify([projectRoot, flow.chatId]);
        if (sessions.has(flow.agentId)) this.conductorSessionGone.delete(key); else this.conductorSessionGone.add(key);
      }
    } else this.scheduleConductorRepair(projectRoot);
    const keep = recorded.find(chat => !this.removedChat({ panelId: chat.chatId, projectRoot, agentId: chat.agentId } as ChatPanelState));
    if (!keep) return undefined;
    const live = this.panels.get(keep.chatId);
    if (!(live && !live.disposed) && !this.savedAgents().some(entry => entry.panelId === keep.chatId)) {
      await this.rememberAgent({ panelId: keep.chatId, title: CONDUCTOR_CHAT_TITLE, role: "main", projectRoot, agentId: keep.agentId,
        ...(sessions?.get(keep.agentId)?.model ? { model: sessions.get(keep.agentId)!.model } : {}) } as ChatPanelState);
      hostLog.info("conductor.listRestored", { projectRoot, panelId: keep.chatId, agentId: keep.agentId });
    }
    const map = this.context.workspaceState?.get<Record<string, string>>(CONDUCTOR_CHATS_KEY) ?? {};
    if (map[projectRoot] !== keep.chatId) {
      await this.context.workspaceState?.update(CONDUCTOR_CHATS_KEY, { ...map, [projectRoot]: keep.chatId });
      hostLog.info("conductor.recovered", { projectRoot, panelId: keep.chatId, previous: map[projectRoot] });
    }
    if (sessions && flows.some(flow => flow.sessionRole === "conductor" && flow.chatId !== keep.chatId)) await this.demoteConductors(projectRoot, keep.chatId);
    return keep.chatId;
  }

  /** Repeats the repair until the runtime answers, so a demotion deferred while it was unreachable is not left undone. */
  private scheduleConductorRepair(projectRoot: string, delay = 5_000): void {
    if (this.disposed || this.conductorRepairRetries.has(projectRoot)) return;
    this.conductorRepairRetries.set(projectRoot, setTimeout(() => {
      this.conductorRepairRetries.delete(projectRoot);
      void this.connectRuntime(projectRoot).then(connection => {
        if (!connection.available) { this.scheduleConductorRepair(projectRoot, Math.min(delay * 2, 60_000)); return; }
        return this.repairConductorChats(projectRoot);
      }).catch(error => hostLog.warn("conductor.repair.failed", { projectRoot, error: describeError(error) }));
    }, delay));
  }

  /** Work a chat still has in flight: closing its tab now would interrupt it. */
  private panelBusy(panel: ManagedPanel): boolean {
    return Boolean(this.tabLoading(panel) || panel.controller?.queueLength || panel.pendingMessageIds?.size || panel.controllerInitialization ||
      panel.sessionTransition || panel.backgroundContinuation || panel.queueResumeInFlight);
  }

  /**
   * The conductor's own chat, opened. A tab that already shows the conductor's session under another panel ID (opened
   * from the chat list after the list was rebuilt) is that conductor, not a second one: it closes and the conductor's
   * chat opens on the same session; while it is still working, it stays in front and the switch follows when it is idle.
   */
  private async openDesignatedConductor(projectRoot: string, id: string, background = false): Promise<void> {
    const live = this.panels.get(id);
    if (live && !live.disposed) {
      hostLog.info("conductor.reused", { panelId: id });
      await this.presentAsConductor(live);
      if (!background) live.panel.reveal(undefined, false);
      return;
    }
    const saved = this.savedAgents().find(entry => entry.panelId === id);
    const agentId = saved?.agentId ?? recordedConductors(this.flowRecords(projectRoot).filter(flow => flow.chatId === id), () => true)[0]?.agentId;
    const alias = agentId ? [...this.panels.values()].find(panel => !panel.disposed && panel.state.panelId !== id && (panel.state.role ?? "main") === "main"
      && panel.state.agentId === agentId && this.sameProject(panel.state, { projectRoot } as ChatPanelState)) : undefined;
    if (alias) {
      if (this.panelBusy(alias)) {
        hostLog.info("conductor.switch.deferred", { panelId: id, alias: alias.state.panelId });
        if (!background) alias.panel.reveal(undefined, false);
        this.switchWhenIdle(projectRoot, id, alias);
        return;
      }
      hostLog.info("conductor.aliasClosed", { panelId: id, alias: alias.state.panelId, agentId });
      alias.panel.dispose();
    }
    // Only the designation is left: the chat reopens under its own identity, with its session when one is recorded.
    const target = saved ?? { ...createDraftChatState(this.newChatPreferences()), panelId: id, role: "main" as const, projectRoot, title: CONDUCTOR_CHAT_TITLE,
      ...(agentId ? { agentId } : {}) };
    if (!saved) await this.rememberAgent(target);
    hostLog.info("conductor.reopened", { panelId: id });
    await this.openSidebarAgent(target, background);
  }

  /** Finishes a deferred switch once the tab holding the conductor's session has no work in flight. */
  private switchWhenIdle(projectRoot: string, id: string, alias: ManagedPanel): void {
    const key = JSON.stringify([projectRoot, id]);
    if (this.conductorSwitches.has(key)) return;
    this.conductorSwitches.set(key, setTimeout(() => {
      this.conductorSwitches.delete(key);
      if (this.disposed || alias.disposed && this.panels.get(id)) return;
      if (!alias.disposed && this.panelBusy(alias)) { this.switchWhenIdle(projectRoot, id, alias); return; }
      const change = this.conductorChanges.then(async () => {
        if (this.disposed || !this.conductorEnabled(projectRoot) || this.conductorPanelId(projectRoot) !== id) return;
        await this.openDesignatedConductor(projectRoot, id, !alias.panel.active);
        this.updateConductorContext();
        this.notifyAgents();
      });
      this.conductorChanges = change.catch(error => hostLog.warn("conductor.switch.failed", { projectRoot, error: describeError(error) }));
    }, 1_000));
  }

  /** A live chat that just became the conductor shows the conductor's name and screen. */
  private async presentAsConductor(managed: ManagedPanel): Promise<void> {
    if (managed.tabRole === "conductor" && managed.state.title === CONDUCTOR_CHAT_TITLE) return;
    managed.state = { ...managed.state, title: CONDUCTOR_CHAT_TITLE };
    managed.panel.title = CONDUCTOR_CHAT_TITLE;
    this.setTabRole(managed, "conductor");
    await this.rememberAgent(managed.state);
    this.renameFlowChat(managed.state);
    if (!this.panelBusy(managed)) managed.panel.webview.html = await this.templates.render(managed.panel.webview, "chat.html", { initialRole: "conductor" });
  }

  /** The owner window's flow records of the project: its live store once open, else the saved global state. */
  private flowRecords(projectRoot: string): readonly ConversationFlow[] {
    if (this.controlCenters) return this.controlCenters.flowRecords(projectRoot);
    const saved = this.context.globalState?.get<Record<string, readonly ConversationFlow[]>>("agentFactory.controlCenter.messageFlows")?.[projectRoot];
    return Array.isArray(saved) ? saved : [];
  }

  /** Every other conductor chat of the project becomes a soloist named DEMOTED_CONDUCTOR_TITLE; nothing is deleted. */
  private async demoteConductors(projectRoot: string, keepChatId: string): Promise<void> {
    const ids = await this.controlCenterWindows().demoteConductorFlows(projectRoot, keepChatId,
      chat => chat.title === CONDUCTOR_CHAT_TITLE ? DEMOTED_CONDUCTOR_TITLE : chat.title);
    for (const id of ids) {
      hostLog.info("conductor.demoted", { projectRoot, panelId: id, kept: keepChatId });
      const managed = this.panels.get(id);
      if (managed && !managed.disposed) {
        if (managed.state.title === CONDUCTOR_CHAT_TITLE) {
          managed.state = { ...managed.state, title: DEMOTED_CONDUCTOR_TITLE };
          managed.panel.title = DEMOTED_CONDUCTOR_TITLE;
        }
        this.setTabRole(managed, "performer");
        await this.rememberAgent(managed.state);
        // An idle chat reloads as a soloist now; a busy one keeps its screen until its next reload.
        if (!this.tabLoading(managed) && !managed.controller?.queueLength) {
          managed.panel.webview.html = await this.templates.render(managed.panel.webview, "chat.html", { initialRole: "performer" });
        }
        continue;
      }
      const saved = this.savedAgents().find(entry => entry.panelId === id && entry.title === CONDUCTOR_CHAT_TITLE);
      if (saved) await this.rememberAgent({ ...saved, title: DEMOTED_CONDUCTOR_TITLE });
    }
  }

  /**
   * Startup repair of the one-conductor rule for the workspace's project. When it moves the designation away from an
   * open conductor chat, the kept conductor opens beside it in the background.
   */
  public repairConductorChats(projectRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath): Promise<void> {
    if (!projectRoot) return Promise.resolve();
    const change = this.conductorChanges.then(async () => {
      const before = this.conductorPanelId(projectRoot);
      const kept = await this.adoptRecordedConductor(projectRoot);
      const keptLive = kept ? this.panels.get(kept) : undefined;
      if (keptLive && !keptLive.disposed) await this.presentAsConductor(keptLive);
      if (!kept || kept === before) return;
      this.updateConductorContext();
      this.notifyAgents();
      const replaced = before ? this.panels.get(before) : undefined;
      const saved = this.savedAgents().find(entry => entry.panelId === kept);
      if (replaced && !replaced.disposed && saved && this.conductorEnabled(projectRoot)) await this.openSidebarAgent(saved, true);
    });
    this.conductorChanges = change.catch(() => undefined);
    return change;
  }

  /** Tab menus hide Rename while the active tab is a conductor chat. */
  private updateConductorContext(): void {
    const active = this.findActivePanel();
    void vscode.commands?.executeCommand("setContext", "agentFactory.conductorChatActive", Boolean(active && this.isConductorChat(active.state)));
    void vscode.commands?.executeCommand("setContext", "agentFactory.conductorEnabled", this.conductorEnabled());
  }

  /** The renamed chat's name on the flow screen as well. */
  private renameFlowChat(state: ChatPanelState): void {
    state = this.restoreProjectBinding(state);
    if (state.projectRoot) this.controlCenters?.renameFlowChat(state.projectRoot, state.panelId, state.title, this.recordedFlowRole(state));
  }

  /**
   * The role written to the chat's flow record. A record that says conductor keeps saying it while the chat is not the
   * designated conductor (a tab restored after the designation was lost): only an explicit demotion changes it, or the
   * project's conductor record would be lost and a second conductor created.
   */
  private recordedFlowRole(state: ChatPanelState): "conductor" | "soloist" | "performer" | undefined {
    const role = this.flowSessionRole(state);
    if (role === "conductor" || !state.projectRoot) return role;
    return this.flowRecords(state.projectRoot).some(flow => flow.chatId === state.panelId && flow.sessionRole === "conductor") ? undefined : role;
  }

  private flowSessionRole(state: ChatPanelState): "conductor" | "soloist" | "performer" {
    // A Work/Verification agent's chat was recorded without a role and drawn as a conductor row (observed 2026-11-02).
    return (state.role ?? "main") === "main" ? this.isConductorChat(state) ? "conductor" : "soloist" : "performer";
  }

  /** Refuses renaming the conductor chat, or giving another chat its name; true when refused. */
  private async refuseRename(state: ChatPanelState, title: string): Promise<boolean> {
    const refusal = conductorRenameRefusal(this.isConductorChat(state), title);
    if (!refusal) return false;
    await vscode.window.showInformationMessage(localize(refusal === "fixed" ? "conductor.rename.fixed" : "conductor.rename.reserved", CONDUCTOR_CHAT_TITLE));
    return true;
  }

  private savedAgents(): ChatPanelState[] {
    const saved = this.context.workspaceState?.get<unknown>(SIDEBAR_AGENTS_KEY);
    return Array.isArray(saved) ? saved.map(value => restoreChatState(value)) : [];
  }

  private removedChat(state: ChatPanelState): boolean {
    return this.deletedPanels.has(state.panelId) || Boolean(state.agentId && this.deletedAgentIds.has(this.agentIdentity(state))) ||
      Boolean(this.context.workspaceState?.get<readonly string[]>(DELETED_PANELS_KEY)?.includes(state.panelId));
  }

  /**
   * Counts the ended tasks deleted with this chat, or undefined when the
   * runtime predates the preview. A refusal is thrown before confirmation.
   */
  public async previewSidebarAgentDeletion(state: ChatPanelState): Promise<number | undefined> {
    const owner = [...this.panels.values()].find(panel => panel.state.panelId === state.panelId);
    const selected = owner?.state ?? this.savedAgents().find(entry => entry.panelId === state.panelId) ?? state;
    if (!selected.agentId) return 0;
    const connection = owner ? await this.connectPanelRuntime(owner) : await this.connectRuntime(selected.projectRoot);
    if (!connection.available || !connection.client.previewAgentDeletion) return undefined;
    try { return (await connection.client.previewAgentDeletion(selected.agentId)).tasks; }
    catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "invalid_arguments") return undefined;
      throw error;
    }
  }

  public async deleteSidebarAgent(state: ChatPanelState, options: { readonly withTasks?: boolean } = {}): Promise<readonly string[]> {
    const matches = [...this.panels.values()].filter(panel => this.sameProject(panel.state, state) && (panel.state.panelId === state.panelId ||
      Boolean(state.agentId && panel.state.agentId === state.agentId)));
    const selected = matches.find(panel => panel.state.panelId === state.panelId)?.state ??
      this.savedAgents().find(entry => entry.panelId === state.panelId) ?? state;
    const ids = new Set([selected.panelId, ...matches.map(panel => panel.state.panelId),
      ...this.savedAgents().filter(entry => this.sameProject(entry, selected) && selected.agentId && entry.agentId === selected.agentId).map(entry => entry.panelId)]);
    if ([...ids].some(id => this.deletingPanels.has(id))) throw new Error(localize("ui.sidebar.delete.pending"));
    if (matches.some(panel => this.tabLoading(panel) || panel.controller?.queueLength || panel.pendingMessageIds?.size ||
        panel.controllerInitialization || panel.sessionTransition || panel.backgroundContinuation || panel.queueResumeInFlight)) {
      throw new Error(localize("ui.sidebar.delete.busy"));
    }
    for (const id of ids) this.deletingPanels.add(id);
    try {
      if (selected.agentId) {
        const owner = matches.find(panel => panel.state.panelId === selected.panelId);
        const connection = owner ? await this.connectPanelRuntime(owner) : await this.connectRuntime(selected.projectRoot);
        if (!connection.available || !connection.client.deleteAgent) throw new Error(localize("ui.sidebar.delete.unavailable"));
        await connection.client.deleteAgent(selected.agentId, { withTasks: options.withTasks });
        this.deletedAgentIds.add(this.agentIdentity(selected));
        this.agentRefreshes.delete(connection.client);
        this.invalidateProjectHistory(selected);
      }
      // UI markers prevent stale serialized drafts from reviving. The runtime
      // records have already been physically deleted before this point.
      for (const id of ids) this.deletedPanels.add(id);
      for (const panel of [...this.panels.values()]) {
        if (ids.has(panel.state.panelId) || (this.sameProject(panel.state, selected) && selected.agentId && (panel.state.agentId === selected.agentId ||
            panel.state.capturedRun?.agentId === selected.agentId))) panel.panel.dispose();
      }
      const write = this.sidebarAgentWrite.then(async () => {
        await this.context.workspaceState?.update(SIDEBAR_AGENTS_KEY, this.savedAgents().filter(entry =>
          !ids.has(entry.panelId) && (!this.sameProject(entry, selected) || !selected.agentId || entry.agentId !== selected.agentId)));
        const deleted = this.context.workspaceState?.get<readonly string[]>(DELETED_PANELS_KEY) ?? [];
        await this.context.workspaceState?.update(DELETED_PANELS_KEY, [...new Set([...deleted, ...ids])]);
        if (ids.has(this.context.workspaceState?.get<string>(LAST_CHAT_KEY) ?? "")) {
          await this.context.workspaceState?.update(LAST_CHAT_KEY, undefined);
        }
        if (selected.agentId) {
          for (const prefix of ["agentFactory.background.", "agentFactory.workflowResults."]) {
            await this.context.workspaceState?.update(this.deliveryStorageKey(prefix, selected), undefined);
          }
        }
      });
      this.sidebarAgentWrite = write.catch(() => undefined);
      await write;
      this.notifyAgents();
      if (selected.agentId) {
        const connection = await this.connectRuntime(selected.projectRoot);
        if (connection.available && connection.client.listProjectTasks) {
          const entries = await connection.client.listProjectTasks();
          for (const panel of this.panels.values()) {
            if (!panel.disposed && this.sameProject(panel.state, selected)) await this.post(panel.panel, { type: "project.tasks", entries });
          }
        }
      }
      return [...ids];
    } finally { for (const id of ids) this.deletingPanels.delete(id); }
  }

  private rememberAgent(state: ChatPanelState): Promise<void> {
    if ((state.role ?? "main") !== "main") return Promise.resolve();
    const snapshot = { ...state };
    const write = this.sidebarAgentWrite.then(async () => {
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
      await this.context.workspaceState?.update(SIDEBAR_AGENTS_KEY, saved);
    });
    this.sidebarAgentWrite = write.catch(() => undefined);
    void write.then(() => this.notifyAgents(), () => undefined);
    return write;
  }

  public async sidebarAgents(): Promise<SidebarAgent[]> {
    await this.sidebarAgentWrite;
    let states = this.savedAgents().filter(state => !this.removedChat(state));
    const fallback = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const roots = new Set([fallback, ...states.map(state => state.projectRoot ?? fallback),
      ...[...this.panels.values()].filter(panel => !panel.disposed).map(panel => panel.state.projectRoot ?? fallback)]);
    for (const projectRoot of roots) {
      const project = { projectRoot } as ChatPanelState;
      const connection = await this.connectRuntime(projectRoot);
      if (!connection.available) continue;
      const listed = await connection.client.listSessions();
      const existing = new Set(listed.map(session => session.agentId));
      // Internal sessions a chat creates for concurrent answers have no window of their own; only chats are listed.
      const sessions = listed.filter(session => !isInternalMainSession(session.agentId, existing));
      states = states.filter(state => !this.sameProject(state, project) || !state.agentId ||
        (existing.has(state.agentId) && !isInternalMainSession(state.agentId, existing)));
      for (const session of sessions) {
        const state = { projectRoot, agentId: session.agentId } as ChatPanelState;
        if (this.deletedAgentIds.has(this.agentIdentity(state))) continue;
        if (!states.some(state => this.sameProject(state, project) && state.agentId === session.agentId)) {
          states.push({ panelId: this.agentIdentity(state), title: session.agentId, role: "main", projectRoot, agentId: session.agentId, model: session.model });
        }
      }
    }
    for (const managed of this.panels.values()) {
      if (managed.disposed || this.removedChat(managed.state)) continue;
      if ((managed.state.role ?? "main") !== "main") continue;
      const index = states.findIndex(state => state.panelId === managed.state.panelId ||
        (this.sameProject(state, managed.state) && state.agentId && state.agentId === managed.state.agentId));
      if (index >= 0) states[index] = managed.state;
      else states.push(managed.state);
    }
    return states.filter(state => !this.isConductorChat(state) || this.conductorEnabled(state.projectRoot)).map(state => ({ state, running: [...this.panels.values()].some(panel =>
      (panel.state.panelId === state.panelId || (this.sameProject(panel.state, state) && state.agentId && panel.state.agentId === state.agentId)) && this.tabLoading(panel)) }));
  }

  /** The chat test bridge's narrow access: chat list, opening, posting, delivering and activity. */
  /** Providers the development test bridge marks as used up, to exercise the automatic switch without spending quota. */
  private readonly simulatedExhausted = new Set<string>();
  private availableModelsCache?: { readonly at: number; readonly ids: readonly string[] };

  /** Providers whose usage limit ran out now (Human decision 2026-10-18, message 73404444: switch automatically). */
  private exhaustedProviders(): Set<string> {
    const exhausted = exhaustedProviders(this.usage.accountUsage());
    for (const provider of this.simulatedExhausted) exhausted.add(provider);
    return exhausted;
  }

  private async availableModels(): Promise<readonly string[]> {
    if (this.availableModelsCache && Date.now() - this.availableModelsCache.at < 60_000) return this.availableModelsCache.ids;
    const ids = (await modelSelectionCatalog().catch(() => undefined))?.candidates.map(candidate => candidate.id) ?? [];
    this.availableModelsCache = { at: Date.now(), ids };
    return ids;
  }

  /**
   * One send's models after the automatic provider switch: every role, the conductor included, whose provider's usage
   * limit ran out takes the same role's model on a provider with quota left. Undefined when nothing switches.
   */
  private async providerSwitch(managed: ManagedPanel, current: { readonly model?: string; readonly reasoningEffort?: string;
    readonly fast?: boolean; readonly agentModels?: AgentModels }): Promise<{ model?: string; reasoningEffort?: AgentModelSetting["reasoningEffort"]; fast?: boolean; agentModels: AgentModels; switches: readonly ProviderSwitch[] } | undefined> {
    const exhausted = this.exhaustedProviders();
    if (!exhausted.size) { await this.announceProviderSwitch(managed, []); return undefined; }
    const main = current.model ? { model: current.model, ...(current.reasoningEffort ? { reasoningEffort: current.reasoningEffort as AgentModelSetting["reasoningEffort"] } : {}),
      ...(current.fast !== undefined ? { fast: current.fast } : {}) } : undefined;
    const roles: Record<string, AgentModelSetting | undefined> = { ...(current.agentModels ?? {}), ...(main ? { main } : {}) };
    const available = await this.availableModels();
    // The notice describes the chat's whole role set, whichever roles this send carries: a report delivery carries only
    // the conductor and otherwise read as a new switch or a return (observed 2026-10-18 in provider-switch).
    const { state } = managed;
    const chatRoles: Record<string, AgentModelSetting | undefined> = { ...(state.agentModels ?? {}),
      ...(state.model ? { main: { model: state.model, ...(state.reasoning ? { reasoningEffort: state.reasoning as AgentModelSetting["reasoningEffort"] } : {}) } } : {}) };
    await this.announceProviderSwitch(managed, switchRoleModels(chatRoles, exhausted, available).switches);
    const { models, switches } = switchRoleModels(roles, exhausted, available);
    if (!switches.length) return undefined;
    const { main: switched, ...agentModels } = models;
    return { model: switched?.model, reasoningEffort: switched?.reasoningEffort, fast: switched?.fast, agentModels: agentModels as AgentModels, switches };
  }

  /** Each change of the switch is told once in the chat: which provider ran out and what each role uses now. */
  private async announceProviderSwitch(managed: ManagedPanel, switches: readonly ProviderSwitch[]): Promise<void> {
    const signature = JSON.stringify(switches.map(item => [item.role, item.to]));
    const previous = managed.providerSwitchSignature ?? "[]";
    if (previous === signature) return;
    managed.providerSwitchSignature = signature;
    hostLog.info("provider.switch", { panelId: managed.state.panelId, switches });
    const text = switches.length
      ? localize("provider.switched", [...new Set(switches.map(item => item.provider))].join(", "),
        switches.map(item => `${localize("ui.role." + item.role)} ${item.from} → ${item.to}`).join(", "))
      : localize("provider.switch.restored");
    await this.post(managed.panel, { type: "host.notice", level: "info", text });
  }

  /**
   * A task stopped because its provider's usage limit ran out continues on another provider in a new session of the
   * same role, at most twice per task (Human decision 2026-10-18). True when the task was moved and nothing is reported.
   */
  private async quotaHandoff(managed: ManagedPanel, flow: Record<string, unknown>): Promise<boolean> {
    const error = flow.controlPlaneError as { code?: unknown } | undefined;
    if (error?.code !== "rate_limit_exceeded" || typeof flow.loopId !== "string" || typeof flow.statePath !== "string") return false;
    const handoffs = (Array.isArray(flow.handoffs) ? flow.handoffs : []) as { trigger?: string; toProvider?: string; fromProvider?: string }[];
    if (handoffs.filter(item => item.trigger === "quota").length >= 2) return false;
    const owner = flow.statePath.split(/[\\/]/).at(-4);
    const connection = await this.connectPanelRuntime(managed);
    if (!owner || !connection.available || !connection.client.handoffWorker) return false;
    const workflow = flow.workflow as { index?: number; tasks?: { title?: string; workAgentId?: string }[] } | undefined;
    const task = workflow?.tasks?.[workflow.index ?? 0];
    const worker = task?.workAgentId ?? (typeof flow.workAgentId === "string" ? flow.workAgentId : owner);
    const failed = (await connection.client.capabilities(worker, undefined).catch(() => undefined))?.send.sessionProvider;
    const exhausted = this.exhaustedProviders();
    if (failed) exhausted.add(failed);
    const role = typeof flow.workProfile === "string" ? flow.workProfile : "work";
    const target = fallbackModel(role, exhausted, await this.availableModels())?.model;
    if (!target || (failed && modelProvider(target) === failed)) return false;
    try {
      await connection.client.handoffWorker(owner, flow.loopId, target, `${failed ?? "provider"} usage limit ran out`,
        "Human decision 2026-10-18, message 73404444: switch providers automatically when quota runs out", "quota");
    } catch (cause) {
      hostLog.warn("provider.handoff.failed", { loopId: flow.loopId, error: describeError(cause) });
      return false;
    }
    hostLog.info("provider.handoff", { loopId: flow.loopId, from: failed, to: target });
    await this.post(managed.panel, { type: "host.notice", level: "info", text: localize("provider.handoff.quota", task?.title ?? flow.loopId, failed ?? "provider", target) });
    return true;
  }

  public debugHost(): DebugBridgeHost {
    const open = (panelId: string) => { const managed = this.panels.get(panelId); return managed && !managed.disposed ? managed : undefined; };
    return {
      chats: async (): Promise<DebugChat[]> => {
        const states = (await this.sidebarAgents()).map(({ state }) => state);
        // Tabs are matched by title, so chats sharing a title (two new 단독자 chats) each see the others' tabs:
        // only tabs beyond one per same-titled chat are duplicates.
        const sharing = (title: string) => states.filter(state => state.title === title).length;
        return states.map(state => {
          const tabs = this.chatTabs(state.title);
          return { panelId: state.panelId, title: state.title, ...(state.agentId ? { agentId: state.agentId } : {}), open: Boolean(open(state.panelId)),
            tabs: Math.max(0, tabs.length - (sharing(state.title) - 1)),
            tabPlaces: tabs.map(tab => `group ${tab.group.viewColumn} ${tab.isActive ? "shown" : "hidden"}`) };
        });
      },
      open: async (panelId: string, forInput = false): Promise<boolean> => {
        if (!open(panelId)) {
          const state = (await this.sidebarAgents()).map(agent => agent.state).find(candidate => candidate.panelId === panelId);
          if (!state) return false;
          await this.openSidebarAgent(state);
        }
        // Opening a webview is a UI action, not long-running work: a panel that never appears is a failure.
        for (let waited = 0; waited < 60_000; waited += 200) {
          const managed = open(panelId);
          if (managed?.themeReady && (!forInput || managed.composerReady)) return true;
          await new Promise(resolve => setTimeout(resolve, 200));
        }
        return false;
      },
      post: async (panelId: string, message: HostMessage): Promise<boolean> => {
        if (panelId.startsWith("control-center:")) return this.controlCenterWindows().debugPost(panelId, message);
        const managed = open(panelId);
        if (!managed) return false;
        await this.post(managed.panel, message);
        return true;
      },
      deliver: async (panelId: string, message: unknown): Promise<void> => {
        const managed = open(panelId);
        if (managed) await this.dispatchMessage(managed, message);
      },
      // Reload the window too so VS Code rebinds serialized chat/work webviews to the new host.
      reload: async () => { await vscode.commands.executeCommand("workbench.action.reloadWindow"); },
      resetSandboxView: reference => this.resetSandboxView(reference),
      close: async (panelId: string): Promise<boolean> => {
        const managed = open(panelId);
        if (!managed) return false;
        managed.panel.dispose();
        for (let waited = 0; waited < 10_000 && !managed.disposed; waited += 100) await new Promise(resolve => setTimeout(resolve, 100));
        return managed.disposed === true;
      },
      simulateExhausted: (providers: readonly string[]) => {
        this.simulatedExhausted.clear();
        for (const provider of providers) this.simulatedExhausted.add(provider);
        hostLog.info("provider.quota.simulated", { providers: [...this.simulatedExhausted] });
        return [...this.simulatedExhausted];
      },
      controlCenter: async (panelId: string, view: string, interactive = false) => {
        const state = (await this.sidebarAgents()).map(agent => agent.state).find(candidate => candidate.panelId === panelId);
        if (!state?.projectRoot) return undefined;
        const windows = this.controlCenterWindows();
        windows.debugTap = { report: (target, message) => this.debugTap?.report(target, message) };
        return windows.debugTarget(state.projectRoot, view, interactive);
      },
      runRecords: async (panelId: string, agentId: string, runId: string) => {
        const managed = open(panelId);
        const connection = managed ? await this.connectPanelRuntime(managed) : undefined;
        return connection?.available && connection.client.runRecordLines ? connection.client.runRecordLines(agentId, runId) : undefined;
      },
      delegation: async (panelId: string, since: number): Promise<DebugDelegation | undefined> => {
        const managed = open(panelId);
        return managed ? this.delegationState(managed.state, since) : undefined;
      },
      activity: (panelId: string): DebugActivity | undefined => {
        const managed = open(panelId);
        return managed ? { running: Boolean(managed.controller?.running), queued: managed.controller?.queueLength ?? 0,
          pending: managed.pendingMessageIds?.size ?? 0, ...(managed.state.agentId ? { agentId: managed.state.agentId } : {}) } : undefined;
      }
    };
  }

  /** Development-only cleanup after the runtime deletion CLI has removed every sandbox Main session. */
  private async resetSandboxView(authorizationReference: string): Promise<Record<string, unknown>> {
    const root = join(dirname(this.context.extensionUri.fsPath), "sandbox");
    if (this.context.extensionMode !== vscode.ExtensionMode.Development || !authorizationReference.trim() ||
        !vscode.workspace.workspaceFolders?.some(folder => folder.uri.fsPath === root)) {
      throw new Error("Sandbox view reset requires the sandbox development host and explicit authorization");
    }
    const connection = await this.connectRuntime(root);
    if (!connection.available || (await connection.client.listSessions()).length) {
      throw new Error("Delete the sandbox runtime conversations before resetting their UI records");
    }
    await this.sidebarAgentWrite;
    const saved = this.savedAgents();
    const selected = saved.filter(state => state.projectRoot === root);
    const live = [...this.panels.values()].filter(panel => panel.state.projectRoot === root && !panel.disposed);
    if (live.some(panel => this.tabLoading(panel) || panel.controller?.queueLength || panel.pendingMessageIds?.size ||
        panel.controllerInitialization || panel.sessionTransition || panel.backgroundContinuation || panel.queueResumeInFlight)) {
      throw new Error("The sandbox still has pending chat activity");
    }
    const ids = new Set([...selected, ...live.map(panel => panel.state)].map(state => state.panelId));
    for (const id of ids) this.deletedPanels.add(id);
    const titles = new Set(selected.map(state => state.title).filter(title => !saved.some(state => state.projectRoot !== root && state.title === title)));
    const tabs = [...titles].flatMap(title => this.chatTabs(title));
    const write = this.sidebarAgentWrite.then(async () => {
      await this.context.workspaceState.update(SIDEBAR_AGENTS_KEY, this.savedAgents().filter(state => state.projectRoot !== root));
      await this.context.workspaceState.update(DELETED_PANELS_KEY, [...new Set([...(this.context.workspaceState.get<string[]>(DELETED_PANELS_KEY) ?? []), ...ids])]);
      if (ids.has(this.context.workspaceState.get<string>(LAST_CHAT_KEY) ?? "")) await this.context.workspaceState.update(LAST_CHAT_KEY, undefined);
      for (const state of selected) for (const prefix of ["agentFactory.background.", "agentFactory.workflowResults."]) {
        await this.context.workspaceState.update(this.deliveryStorageKey(prefix, state), undefined);
      }
    });
    this.sidebarAgentWrite = write.catch(() => undefined);
    await write;
    // Keep a new chat in the left group before closing its old tabs; otherwise closing the last tab removes the split.
    await this.createDraftChat(root, true, vscode.ViewColumn.One);
    for (const panel of live) panel.panel.dispose();
    if (tabs.length) await vscode.window.tabGroups.close(tabs, true);
    const clearedFlows = await this.controlCenterWindows().resetObservations(root, true);
    this.agentRefreshes.delete(connection.client);
    this.invalidateProjectHistory({ projectRoot: root } as ChatPanelState);
    this.notifyAgents();
    hostLog.info("sandbox.view.reset", { root, authorizationReference, clearedChats: ids.size, clearedFlows });
    return { projectRoot: root, clearedChats: ids.size, clearedFlows };
  }

  public async openSidebarAgent(state: ChatPanelState, background = false): Promise<void> {
    state = this.restoreProjectBinding(state);
    if (this.isConductorChat(state) && !this.conductorEnabled(state.projectRoot)) return;
    if (this.removedChat(state) || this.deletingPanels.has(state.panelId)) return;
    state = await this.recoverProjectBinding(state);
    this.startupHandled = true;
    const key = JSON.stringify([state.projectRoot, state.agentId ?? state.panelId]);
    const pending = this.openingChats.get(key);
    if (pending) { await pending; if (!this.disposed) await this.openSidebarAgent(state, background); return; }
    const operation = this.openSidebarPanel(state, background);
    this.openingChats.set(key, operation);
    try { await operation; } finally { if (this.openingChats.get(key) === operation) this.openingChats.delete(key); }
  }

  private async openSidebarPanel(state: ChatPanelState, background: boolean): Promise<void> {
    if (this.disposed) return;
    const existing = [...this.panels.values()].find(panel => this.sameProject(panel.state, state) && (panel.state.panelId === state.panelId ||
      (state.agentId && panel.state.agentId === state.agentId)));
    if (existing) {
      if (!background && this.embeddedChats.has(existing.state.panelId) && existing.state.projectRoot && existing.state.agentId)
        await this.controlCenterWindows().showWork(existing.state.projectRoot, existing.state.agentId, existing.state.capturedRun?.runId);
      else if (!background) existing.panel.reveal(undefined, true);
      return;
    }
    const restored = this.restoredTabsOf(state);
    if (restored.length) {
      const tab = restored.find(candidate => candidate.isActive) ?? restored[0]!;
      await restoreEditorTab(tab, () => Boolean(this.liveDuplicate(state)), background, () => this.disposed);
      const revived = this.liveDuplicate(state);
      if (revived) { if (!background) revived.panel.reveal(undefined, true); return; }
      return;
    }
    // Soloist chats can share a title. Revive their original tabs and use the serialized identity to find this chat;
    // a title alone must never cause a different chat to be closed or a duplicate to be created.
    for (const tab of this.chatTabs(state.title)) {
      await restoreEditorTab(tab, () => {
        const owner = this.chatTabPanels.get(tab);
        return Boolean(owner && [...this.panels.values()].some(managed => !managed.disposed && managed.panel === owner));
      }, background, () => this.disposed);
      const revived = this.liveDuplicate(state);
      if (revived) { if (!background) revived.panel.reveal(undefined, true); return; }
      if (this.disposed) return;
    }
    if (this.disposed) return;
    const viewColumn = vscode.ViewColumn.Active;
    const panel = createLoadingWebviewPanel(this.viewType, state.title,
      background ? { viewColumn, preserveFocus: true } : viewColumn, this.webviewOptions(state.panelId));
    const savedBefore = this.savedAgents();
    await this.attach(panel, restoreChatState(state, this.newChatPreferences(state.role ?? "main")));
    await this.closeRestoredDuplicates(state, savedBefore);
  }

  /**
   * The Variables window: prompt shortcuts and this workspace's secure keys. Without a section it opens the tab last viewed.
   */
  public openSecretManager(section?: VariablesSection): Promise<void> {
    return SecretManagerWindow.open(this.context.extensionUri, this.secretBroker, this.promptShortcuts(), section);
  }

  /**
   * The one prompt shortcut store of this extension host, shared by every chat and the Variables window. Each save or
   * delete, wherever it came from, refreshes the "/" list of every open chat.
   */
  private promptShortcuts(): PromptShortcutStore {
    if (this.promptShortcutStore) return this.promptShortcutStore;
    const store = new PromptShortcutStore(this.context.globalState);
    store.onDidChange(shortcuts => {
      for (const panel of this.panels.values()) if (!panel.disposed) void this.post(panel.panel, { type: "promptShortcuts.result", shortcuts }).catch(() => undefined);
    });
    return this.promptShortcutStore = store;
  }

  public async openControlCenter(state?: ChatPanelState, selection?: { workflowId: string; taskId: string }): Promise<void> {
    const selected = state ?? this.findActivePanel()?.state;
    const root = selected?.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) throw new Error(localize("ui.no.workspace"));
    await this.controlCenterWindows().open(root, selection, selection ? "performers" : "home");
  }

  /** Rebind a control center tab VS Code restored; an unknown or missing project closes it instead of guessing. */
  public async reviveControlCenter(panel: vscode.WebviewPanel, serializedState: unknown): Promise<void> {
    // A restored tab shows the loading screen before the project check and template read.
    showPanelLoading(panel);
    const root = restoredControlCenterRoot(serializedState, (vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath));
    const exists = root ? await stat(root).then(value => value.isDirectory(), () => false) : false;
    if (!root || !exists) { panel.dispose(); return; }
    await this.controlCenterWindows().revive(root, panel, restoredControlCenterView(serializedState));
  }

  /**
   * A conductor chat's session tabs: its numbered Main sessions and their roles (Human 2026-11-08, "지휘자 세션 탭").
   * Posted when the list changes; `force` posts again for a reloaded chat screen.
   */
  /** A conductor chat's owners' room: `owners-<primary session>` (plugin conductor/rooms.py, Human decision 2026-11-10). */
  private ownersRoom(managed: ManagedPanel): string | undefined {
    return managed.state.projectRoot && managed.state.agentId && this.flowSessionRole(managed.state) === "conductor"
      ? "owners-" + managed.state.agentId : undefined;
  }

  /**
   * The owners' room as the chat shows it: its posts and direct messages, with the project room's claims, change notices
   * and conflicts that involve this chat's owners, oldest first.
   */
  private async postOwnersRoom(managed: ManagedPanel): Promise<void> {
    const room = this.ownersRoom(managed);
    if (!room) return;
    const connection = await this.connectPanelRuntime(managed);
    if (!connection.available || !connection.client.teamRoom) {
      await this.post(managed.panel, { type: "owners.room.result", room, error: localize("ownerRoom.unavailable") });
      return;
    }
    const primary = managed.state.agentId!;
    const owner = (agentId?: string) => Boolean(agentId && (agentId === primary || agentId.startsWith(primary + "-c")));
    // A room nobody has written to yet does not exist; it reads as empty.
    const read = (name: string) => connection.client.teamRoom!(name).then(value => value.entries, (error: unknown) =>
      /room_unknown|room_invalid|No conductor is working now/.test(String(error)) ? [] : Promise.reject(error));
    try {
      const [own, project] = await Promise.all([read(room), read("project")]);
      const shared = project.filter(entry => entry.kind !== "room-post" && entry.kind !== "room-direct"
        && (owner(entry.from.agentId) || (entry.sessions ?? []).some(owner)));
      const entries = [...own, ...shared].sort((first, second) => String(first.createdAt ?? "").localeCompare(String(second.createdAt ?? "")));
      await this.post(managed.panel, { type: "owners.room.result", room, entries });
    } catch (error) {
      await this.post(managed.panel, { type: "owners.room.result", room, error: String(error) });
    }
  }

  /** The reservations last shown in each conductor chat, for the owner window's clock marks. */
  private readonly ownerReservations = new WeakMap<ManagedPanel, readonly OwnerMentionsTypes.OwnerReservation[]>();
  /** Chats the owner window asked to show their owners' room, until their composer is ready. */
  private readonly roomRequests = new WeakSet<ManagedPanel>();

  /** The chat's own Development and Fix helper models, shown on an owner that chose none (Human 2026-11-19, message 35750b1b). */
  private helperDefaults(state: ChatPanelState): Pick<MessagesTypes.ConductorOwnerMarks, "helperDefaults"> {
    const defaults: Partial<Record<"work" | "workLight", { model: string; reasoningEffort?: string }>> = {};
    for (const role of ["work", "workLight"] as const) {
      const setting = state.agentModels?.[role];
      if (setting?.model) defaults[role] = { model: setting.model, ...(setting.reasoningEffort ? { reasoningEffort: setting.reasoningEffort } : {}) };
    }
    return Object.keys(defaults).length ? { helperDefaults: defaults } : {};
  }
  /**
   * What the work tab's owner window shows of each conductor chat beyond its flow records (Human 2026-11-15: the chat's
   * session tabs moved there): the primary session, which cannot be closed, and for an open chat the owners another owner
   * called and the owners' pending reservations.
   */
  private ownerMarks(root: string): MessagesTypes.ConductorOwnerMarks[] {
    const marks = new Map<string, MessagesTypes.ConductorOwnerMarks>();
    for (const state of this.savedAgents().map(saved => this.restoreProjectBinding(saved))) {
      if (state.projectRoot !== root || !state.agentId || this.flowSessionRole(state) !== "conductor" || this.removedChat(state)) continue;
      marks.set(state.panelId, { chatId: state.panelId, primaryAgentId: state.agentId, mentioned: [], reservations: [],
        ...(state.sessionModels ? { sessionModels: state.sessionModels } : {}), ...this.helperDefaults(state) });
    }
    for (const managed of this.panels.values()) {
      const state = managed.state;
      if (managed.disposed || state.projectRoot !== root || !state.agentId || this.flowSessionRole(state) !== "conductor") continue;
      const compacting = [...(this.ownerCompactions.get(managed) ?? [])];
      marks.set(state.panelId, { chatId: state.panelId, primaryAgentId: state.agentId, mentioned: [...(managed.ownerWaker?.pending() ?? [])],
        reservations: (this.ownerReservations.get(managed) ?? []).map(item => ({ owner: item.owner, dueAt: item.dueAt, note: item.note, ...(item.importance ? { importance: item.importance } : {}) })),
        ...(compacting.length ? { compacting } : {}), ...(state.sessionModels ? { sessionModels: state.sessionModels } : {}), ...this.helperDefaults(state) });
    }
    // The owner window's model menu offers the detected providers' models; they are read once and then reused.
    const models = this.ownerModelOptions;
    if (!models) this.loadOwnerModelOptions(root);
    return [...marks.values()].map(mark => models?.length ? { ...mark, models } : mark);
  }

  /** The detected providers' models for the owner window's model menu (Human 2026-11-18, messages fa92db87 and f5f79959). */
  private ownerModelOptions?: readonly string[];
  private ownerModelsLoading?: Promise<void>;
  private loadOwnerModelOptions(root: string): void {
    if (this.ownerModelsLoading) return;
    this.ownerModelsLoading = this.providers.providerModels().then(models => {
      this.ownerModelOptions = models ?? [];
      if (models?.length) this.controlCenterWindows().ownersChanged(root);
    }, error => {
      this.ownerModelsLoading = undefined;
      hostLog.warn("owner.models.failed", { error: String(error) });
    });
  }

  /**
   * The model one owner session runs its next queries on (Human 2026-11-18, messages fa92db87 and f5f79959; first decided
   * 2026-11-09, message 9cc70399), or the model of the Expert (work) or Worker (workLight) helpers that owner starts (Human
   * 2026-11-18, message 85bae0d8). Only that owner changes; a turn already running keeps its settings. Without a model the
   * part keeps the model it last ran with (the owner) or the chat's delegated settings (a helper) again. The choice is kept in the
   * chat's state, so it survives reopening the chat, a restart and closing and reopening the owner.
   */
  private async setOwnerModel(managed: ManagedPanel, agentId: string, role: "owner" | OwnerHelperRole, model: string | undefined,
    reasoningEffort: ChatPanelState["reasoning"]): Promise<void> {
    const root = managed.state.projectRoot;
    const known = agentId === managed.state.agentId
      || Boolean(root && this.controlCenterWindows().sessionIdentities(root, managed.state.panelId).some(item => item.agentId === agentId));
    if (!known) throw new Error(localize("work.owner.model.unavailable"));
    const offered = this.ownerModelOptions;
    if (model && offered?.length && !offered.includes(model)) throw new Error(localize("work.owner.model.unavailable"));
    const chosen = model ? { model, ...(reasoningEffort ? { reasoningEffort } : {}) } : undefined;
    const previous = managed.state.sessionModels?.[agentId];
    await this.storeOwnerModel(managed, agentId, role, chosen);
    hostLog.info("session.model", { panelId: managed.state.panelId, agentId, role, model: model ?? null, reasoningEffort: reasoningEffort ?? null,
      previous: (role === "owner" ? previous?.model : previous?.helpers?.[role]?.model) ?? null });
  }

  /** Replaces one part of an owner's models (undefined: back to the default) and keeps the chat's state. */
  private async storeOwnerModel(managed: ManagedPanel, agentId: string, role: "owner" | OwnerHelperRole,
    chosen: { readonly model: string; readonly reasoningEffort?: ChatPanelState["reasoning"] } | undefined): Promise<void> {
    const { [agentId]: current, ...others } = managed.state.sessionModels ?? {};
    let next: SessionModel;
    if (role === "owner") {
      next = { ...(current?.helpers ? { helpers: current.helpers } : {}), ...chosen };
    } else {
      const { [role]: _replaced, ...helpers } = current?.helpers ?? {};
      const kept = chosen ? { ...helpers, [role]: chosen } : helpers;
      next = { ...(current?.model ? { model: current.model } : {}), ...(current?.reasoningEffort ? { reasoningEffort: current.reasoningEffort } : {}),
        ...(Object.keys(kept).length ? { helpers: kept } : {}) };
    }
    const sessionModels = next.model || next.helpers ? { ...others, [agentId]: next } : others;
    managed.state = { ...managed.state, sessionModels: Object.keys(sessionModels).length ? sessionModels : undefined };
    await this.rememberAgent(managed.state);
    const root = managed.state.projectRoot;
    if (root) this.controlCenterWindows().ownersChanged(root);
  }

  /**
   * The owner's own models for the run starting now. A model whose provider can no longer run it (its usage limit ran out
   * or the provider is no longer detected) is let go: that part follows its default again and the chat says so once, as
   * the provider switch does (Human 2026-11-18, message f5f79959).
   */
  private ownerSessionModel(managed: ManagedPanel, agentId: string): SessionModel | undefined {
    const chosen = managed.state.sessionModels?.[agentId];
    const conductor = this.flowSessionRole(managed.state) === "conductor";
    let usable: SessionModel = chosen ?? {};
    for (const role of ["owner", "work", "workLight"] as const) {
      const model = role === "owner" ? usable.model : usable.helpers?.[role]?.model;
      const reason = model ? this.ownerModelUnusable(model) : undefined;
      if (!reason) continue;
      // A conductor chat's owner never moves to another model by itself (Human 2026-11-30): it keeps the model and says so.
      if (role === "owner" && conductor) { void this.noticeOwnerModelUnusable(managed, agentId, model!, reason); continue; }
      void this.resetOwnerModel(managed, agentId, role, reason);
      if (role === "owner") { const { model: _model, reasoningEffort: _effort, ...rest } = usable; usable = rest; }
      else { const { [role]: _dropped, ...helpers } = usable.helpers ?? {}; usable = { ...usable, helpers }; }
    }
    usable = this.withRecordedOwnerModel(managed, agentId, usable);
    return usable.model || Object.keys(usable.helpers ?? {}).length ? usable : undefined;
  }

  /** Why a provider cannot run this model now (not detected, or its usage limit ran out); undefined when it can. */
  private ownerModelUnusable(model: string): string | undefined {
    const provider = modelProvider(model);
    if (!provider || !isProviderDetected(provider)) return "undetected";
    return this.exhaustedProviders().has(provider) ? "exhausted" : undefined;
  }

  /**
   * A conductor chat's composer chooses the Conductor only (Human 2026-11-30: "지휘자만 선택하게 바꾸고 세션의 모델은 다르게
   * 설정이 되야"). An owner session without its own model keeps the model it last ran with, as its header shows, so a
   * message, a mention, a follow-up or a restored chat never moves it to the composer's model or provider. A session with
   * no recorded run yet starts on the composer's model. A recorded model whose provider cannot run now is kept as well
   * (Human 2026-11-30: no move to another model without the Human's change), and the chat says so once.
   */
  private withRecordedOwnerModel(managed: ManagedPanel, agentId: string, chosen: SessionModel): SessionModel {
    const root = managed.state.projectRoot;
    if (chosen.model || !root || this.flowSessionRole(managed.state) !== "conductor") return chosen;
    const recorded = this.controlCenterWindows().sessionModel(root, managed.state.panelId, agentId);
    if (!recorded?.model) return chosen;
    const reason = this.ownerModelUnusable(recorded.model);
    if (reason) void this.noticeOwnerModelUnusable(managed, agentId, recorded.model, reason);
    const reasoningEffort = readReasoning(recorded.reasoningEffort);
    return { ...chosen, model: recorded.model, ...(reasoningEffort ? { reasoningEffort } : {}) };
  }

  /** Owners already told that their model cannot run now, by chat: "agentId model reason". */
  private readonly ownerModelNotices = new WeakMap<ManagedPanel, Set<string>>();

  /**
   * An owner whose model cannot run now keeps it: the chat says once that it stays and how to change it, instead of
   * moving the owner to another model (Human 2026-11-30). Told again only when the model or the reason changes.
   */
  private async noticeOwnerModelUnusable(managed: ManagedPanel, agentId: string, model: string, reason: string): Promise<void> {
    const told = this.ownerModelNotices.get(managed) ?? new Set<string>();
    this.ownerModelNotices.set(managed, told);
    const key = [agentId, model, reason].join(" ");
    if (told.has(key)) return;
    for (const value of [...told]) if (value.startsWith(agentId + " ")) told.delete(value);
    told.add(key);
    hostLog.info("session.model.unusable.kept", { panelId: managed.state.panelId, agentId, model, reason });
    const root = managed.state.projectRoot;
    const name = (root ? this.controlCenterWindows().sessionIdentity(root, managed.state.panelId, agentId)?.number : undefined) ?? agentId;
    await this.post(managed.panel, { type: "host.notice", level: "warning", text: localize("work.owner.model.unusable", name, model) });
  }

  private async resetOwnerModel(managed: ManagedPanel, agentId: string, role: "owner" | OwnerHelperRole, reason: string): Promise<void> {
    const current = managed.state.sessionModels?.[agentId];
    const model = role === "owner" ? current?.model : current?.helpers?.[role]?.model;
    if (!model) return;
    await this.storeOwnerModel(managed, agentId, role, undefined);
    hostLog.info("session.model.reset", { panelId: managed.state.panelId, agentId, role, model, reason });
    const root = managed.state.projectRoot;
    const name = (root ? this.controlCenterWindows().sessionIdentity(root, managed.state.panelId, agentId)?.number : undefined) ?? agentId;
    const text = role === "owner" ? localize("work.owner.model.reset", name, model)
      : localize("work.owner.helperModel.reset", name, localize("work.owner.helper." + role), model);
    await this.post(managed.panel, { type: "host.notice", level: "info", text });
  }

  /** The open (or reopened) conductor chat the owner window names. */
  private async conductorPanel(root: string, chatId: string, background: boolean): Promise<ManagedPanel | undefined> {
    const find = () => [...this.panels.values()].find(panel => !panel.disposed && panel.state.projectRoot === root && panel.state.panelId === chatId
      && !this.removedChat(panel.state) && !this.deletingPanels.has(panel.state.panelId));
    let target = find();
    if (!target) {
      const saved = this.savedAgents().map(state => this.restoreProjectBinding(state)).find(state => state.projectRoot === root && state.panelId === chatId);
      if (!saved || this.removedChat(saved) || this.deletingPanels.has(saved.panelId)) return undefined;
      await this.openSidebarAgent(saved, background);
      target = find();
    }
    return target && this.flowSessionRole(target.state) === "conductor" ? target : undefined;
  }

  /**
   * The owner window's requests for a conductor chat: adding a session opens the chat, whose composer then starts with the
   * new session's mention; the room opens in the chat in place of the conversation; closing asks as the chat's own close
   * does. Each runs as the chat's own request, with its checks and confirmations.
   */
  private async ownerSessionRequest(root: string, request: Extract<MessagesTypes.ClientMessage, { type: "work.session.add" | "work.session.close" | "work.session.reset" | "work.session.compact" | "work.session.stop" | "work.session.model" | "work.query.cancel" | "work.room.open" }>): Promise<void> {
    const target = await this.conductorPanel(root, request.chatId, request.type === "work.session.close" || request.type === "work.session.reset" || request.type === "work.session.compact"
      || request.type === "work.session.stop" || request.type === "work.session.model" || request.type === "work.query.cancel");
    if (!target) throw new Error(localize("requests.chatClosed"));
    if (request.type === "work.session.close") { await this.handleMessage(target, { type: "session.close", agentId: request.agentId }); return; }
    if (request.type === "work.session.reset") { await this.handleMessage(target, { type: "session.reset", agentId: request.agentId }); return; }
    if (request.type === "work.session.compact") { await this.handleMessage(target, { type: "session.compact", agentId: request.agentId }); return; }
    if (request.type === "work.session.stop") { await this.stopOwnerSession(target, request.agentId); return; }
    if (request.type === "work.session.model") { await this.setOwnerModel(target, request.agentId, request.role ?? "owner", request.model, request.reasoningEffort); return; }
    if (request.type === "work.query.cancel") { await this.cancelOwnerQuery(target, request.messageId); return; }
    target.panel.reveal(undefined, false);
    if (request.type === "work.session.add") { await this.handleMessage(target, { type: "session.add" }); return; }
    if (target.composerReady) await this.post(target.panel, { type: "owners.room.show" });
    else this.roomRequests.add(target);
  }

  /**
   * Withdraws one message still waiting in the host queue; a dispatched one keeps running. `cancelled` marks a withdrawal
   * the Human made from the owner window (Human 2026-11-17): the chat keeps the message, marked cancelled.
   */
  private async withdrawQueued(managed: ManagedPanel, message: { readonly id: string; readonly restore?: boolean; readonly dismiss?: boolean },
    cancelled = false): Promise<boolean> {
    const outbox = this.chatOutbox(managed);
    await outbox?.remove(message.id);
    let removed = managed.controller?.removeQueued(message.id) === true || outbox?.get(message.id)?.phase === "removed";
    // An unconfirmed send is cleared only when this host is not sending it now and has not seen it start.
    if (!removed && message.dismiss && !managed.pendingMessageIds?.has(message.id) && !managed.startedMessages?.some(event => event.id === message.id)) {
      removed = outbox ? await outbox.dismiss(message.id) : true;
      if (removed) hostLog.info("queue.unconfirmed.dismissed", { panelId: managed.state.panelId, id: message.id, restore: message.restore === true });
    }
    if (removed) {
      managed.pendingMessageIds?.delete(message.id);
      if (managed.state.projectRoot) {
        const centers = this.controlCenterWindows();
        if (centers.pendingQuery(managed.state.projectRoot, managed.state.panelId, message.id)) {
          await centers.dismissPendingQuery(managed.state.projectRoot, managed.state.panelId, message.id);
        }
      }
    }
    await this.post(managed.panel, { type: "chat.removed", id: message.id, removed, ...(message.restore ? { restore: true } : {}), ...(removed && cancelled ? { cancelled: true } : {}) });
    await this.post(managed.panel, { type: "queue.updated", count: managed.controller?.queueLength ?? 0 });
    return removed;
  }

  /**
   * Stops one owner's running turn from the owner window (Human 2026-11-17, "담당자별로 … 중지"), as the chat's stop does for
   * every session: the other owners keep working, finished changes stay and the owner's helpers are not touched. An owner
   * not working now has nothing to stop.
   */
  private async stopOwnerSession(managed: ManagedPanel, agentId: string): Promise<void> {
    const root = managed.state.projectRoot;
    const known = agentId === managed.state.agentId
      || Boolean(root && this.controlCenterWindows().sessionIdentities(root, managed.state.panelId).some(item => item.agentId === agentId));
    if (!known) throw new Error(localize("work.owner.stop.unavailable"));
    const controller = managed.controller;
    if (!controller?.sessionRunning(agentId)) return;
    hostLog.info("session.stop", { panelId: managed.state.panelId, agentId });
    await controller.stopSession(agentId);
  }

  /** Withdraws one of the Human's queries that has not started, from the owner window; it never runs (Human 2026-11-17). */
  private async cancelOwnerQuery(managed: ManagedPanel, messageId: string): Promise<void> {
    if ((managed.state.role ?? "main") !== "main" || managed.state.capturedRun) throw new Error(localize("work.query.cancel.unavailable"));
    hostLog.info("query.cancel.requested", { panelId: managed.state.panelId, messageId });
    if (!await this.withdrawQueued(managed, { id: messageId }, true)) throw new Error(localize("work.query.cancel.unavailable"));
  }

  /** Output arrives per streamed chunk; the session list is rebuilt at most once per interval for it. */
  private readonly sessionPosts = new WeakMap<ManagedPanel, ReturnType<typeof setTimeout>>();
  private scheduleSessions(managed: ManagedPanel): void {
    if (this.sessionPosts.has(managed)) return;
    this.sessionPosts.set(managed, setTimeout(() => { this.sessionPosts.delete(managed); this.postSessions(managed); }, 200));
  }

  private postSessions(managed: ManagedPanel, force = false): void {
    if (!managed.state.projectRoot || this.flowSessionRole(managed.state) !== "conductor") return;
    const identities = this.controlCenterWindows().sessionIdentities(managed.state.projectRoot, managed.state.panelId);
    // An owner named while a limit held it back is marked on its tab until it runs again.
    const waiting = managed.ownerWaker?.pending();
    const display = this.controlCenterWindows().sessionDisplay(managed.state.projectRoot);
    const sessions = identities.map(session => ({ ...session, visible: display.agentIds.includes(session.agentId), ...(waiting?.has(session.agentId) ? { mentioned: true } : {}) }));
    void this.recordOwnerNumbers(managed, identities);
    // "+" adds no session once the open owner sessions reach the work tab's owner-session count (Human 2026-11-14, message 32f4b0f5).
    const limit = { count: display.count, full: display.open >= display.count };
    const signature = JSON.stringify([sessions, limit]);
    if (!force && managed.sessionsSignature === signature) return;
    managed.sessionsSignature = signature;
    void this.post(managed.panel, { type: "chat.sessions", sessions, limit });
    this.controlCenterWindows().ownersChanged(managed.state.projectRoot);
  }

  /** Records the numbers the chat shows in its owners' room, so owners can call each other by them ("@A02"). */
  private async recordOwnerNumbers(managed: ManagedPanel, identities: readonly { readonly agentId: string; readonly number?: string }[]): Promise<void> {
    const room = this.ownersRoom(managed);
    const numbers = identities.filter(session => session.number).map(session => `${session.number}=${session.agentId}`);
    const signature = JSON.stringify(numbers);
    if (!room || !numbers.length || managed.ownerNumbersSignature === signature) return;
    managed.ownerNumbersSignature = signature;
    try {
      const connection = await this.connectPanelRuntime(managed);
      if (!connection.available || !connection.client.teamNumbers) { managed.ownerNumbersSignature = undefined; return; }
      await connection.client.teamNumbers(room, numbers);
    } catch (error) {
      managed.ownerNumbersSignature = undefined;
      hostLog.warn("owners.numbers.failed", { panelId: managed.state.panelId, error: String(error) });
    }
  }

  /**
   * Checks owners' reservations while a conductor chat is open (Human 2026-11-10, message 9621b2e8), as closely as the
   * most important pending one asks: every 5, 10 or 30 seconds (message 3c7c9976).
   */
  private watchReservations(managed: ManagedPanel): void {
    if (managed.reservationWatch || !this.ownersRoom(managed)) return;
    managed.reservationWatch = true;
    const check = () => {
      managed.reservationTimer = undefined;
      void this.checkReservations(managed).then(pending => pending, error => {
        hostLog.warn("owners.reservations.failed", { panelId: managed.state.panelId, error: String(error) });
        return undefined;
      }).then(pending => {
        if (managed.disposed) return;
        managed.reservationTimer = setTimeout(check, pending ? reservationCheckDelay(pending) : RESERVATION_IDLE_CHECK_MS);
      });
    };
    managed.reservationTimer = setTimeout(check, 0);
  }

  /**
   * Starts each owner whose reservation is due, once, when that owner is idle; lets go of one more than a day overdue
   * (the chat was closed); and shows the pending ones in the chat.
   */
  private async checkReservations(managed: ManagedPanel): Promise<readonly OwnerMentionsTypes.OwnerReservation[] | undefined> {
    const room = this.ownersRoom(managed), controller = managed.controller, root = managed.state.projectRoot;
    if (managed.disposed || !room || !root) return undefined;
    const connection = await this.connectPanelRuntime(managed);
    if (!connection.available || !connection.client.teamReservations || !connection.client.teamReservationClose) return undefined;
    const client = connection.client;
    const identities = this.controlCenterWindows().sessionIdentities(root, managed.state.panelId);
    const number = (agentId: string) => identities.find(session => session.agentId === agentId)?.number ?? agentId;
    let pending = await client.teamReservations!(room);
    const now = Date.now();
    for (const reservation of pending) {
      const due = Date.parse(reservation.dueAt);
      if (!Number.isFinite(due) || due > now) continue;
      if (now - due > RESERVATION_LATE_LIMIT_MS) {
        await client.teamReservationClose!(room, reservation.id, "skipped");
        hostLog.info("owners.reservation.skipped", { panelId: managed.state.panelId, agentId: reservation.owner, id: reservation.id });
        void this.post(managed.panel, { type: "host.notice", level: "info", text: localize("ownerReservations.skipped", number(reservation.owner), reservation.note) });
        continue;
      }
      // A working owner starts when it is idle; the reservation waits for it.
      if (!controller || controller.sessionBusy(reservation.owner)) continue;
      // Recorded first, so a reload never starts it twice.
      await client.teamReservationClose!(room, reservation.id, "fired");
      hostLog.info("owners.reservation.fired", { panelId: managed.state.panelId, agentId: reservation.owner, id: reservation.id });
      void controller.send(ownerReservationMessage(reservation), [], { taskMode: "direct", sessionTarget: reservation.owner },
        undefined, error => hostLog.warn("owners.reservation.start.failed", { agentId: reservation.owner, error: String(error) }));
    }
    pending = pending.filter(reservation => Date.parse(reservation.dueAt) > now || (controller?.sessionBusy(reservation.owner) && now - Date.parse(reservation.dueAt) <= RESERVATION_LATE_LIMIT_MS));
    const signature = JSON.stringify(pending);
    if (managed.reservationsSignature === signature) return pending;
    managed.reservationsSignature = signature;
    void this.post(managed.panel, { type: "chat.reservations", reservations: pending });
    this.ownerReservations.set(managed, pending);
    this.controlCenterWindows().ownersChanged(root);
    return pending;
  }

  /**
   * One copy of a "@전체" mention (Human 2026-11-16) for an owner in a turn: it reads the message between its tool calls
   * through the team message a running agent already receives that way (issue #24), instead of waiting until the turn
   * ends. The copy is then recorded as accepted, so a reload never sends it again. An idle owner, a copy with
   * attachments, an already known message or a failed delivery returns false and takes the ordinary path once.
   */
  private async deliverEveryoneMention(managed: ManagedPanel, message: Extract<MessagesTypes.ClientMessage, { type: "chat.send" }>): Promise<boolean> {
    const target = message.execution.sessionTarget;
    if (!target || !managed.state.projectRoot || (managed.state.role ?? "main") !== "main" || this.flowSessionRole(managed.state) !== "conductor"
      || message.attachments.length || message.secureInput) return false;
    const previous = managed.startedMessages?.find(item => item.id === message.id);
    if (previous) { await this.post(managed.panel, previous); return true; }
    if (managed.pendingMessageIds?.has(message.id) || this.chatOutbox(managed)?.get(message.id)) return false;
    await this.ensureController(managed);
    if (!managed.controller?.sessionInTurn(target)) return false;
    try {
      const connection = await this.connectPanelRuntime(managed);
      if (!connection.available || !connection.client.teamSend) return false;
      await connection.client.teamSend(target, everyoneMentionMessage(message.text, message.execution.mentionGroup ?? []));
    } catch (error) {
      hostLog.warn("owners.everyone.deliver.failed", { panelId: managed.state.panelId, agentId: target, id: message.id, error: describeError(error) });
      return false;
    }
    const event: Extract<HostMessage, { type: "chat.started" }> = { type: "chat.started", id: message.id, text: message.text, attachments: [],
      submission: { taskMode: message.execution.taskMode ?? "direct", businessMode: message.execution.businessMode ?? "normal", goal: false } };
    (managed.startedMessages ??= []).push(event);
    const outbox = this.chatOutbox(managed);
    try {
      await outbox?.enqueue(message, managed.executionMode ?? this.defaultExecutionMode(), Boolean(managed.executionModeExplicit),
        { agentId: managed.state.agentId, conversationId: managed.state.conversationId });
      await outbox?.started(event);
    } catch (error) { hostLog.error("queue.ack.persist.failed", { error: describeError(error) }); }
    hostLog.info("owners.everyone.delivered", { panelId: managed.state.panelId, agentId: target, id: message.id });
    await this.post(managed.panel, event);
    return true;
  }

  /**
   * Reads the owners' room after an owner's run ends and starts the idle owners another owner named there, once each,
   * within the limits of owner-mentions.ts (Human 2026-11-10, message 7ad508f1).
   */
  private scheduleOwnerScan(managed: ManagedPanel): void {
    if (managed.ownerScan || !this.ownersRoom(managed)) return;
    managed.ownerScan = setTimeout(() => { managed.ownerScan = undefined; void this.scanOwnerMentions(managed).catch(error =>
      hostLog.warn("owners.mentions.failed", { panelId: managed.state.panelId, error: String(error) })); }, 1500);
  }

  private async scanOwnerMentions(managed: ManagedPanel): Promise<void> {
    const room = this.ownersRoom(managed), controller = managed.controller, root = managed.state.projectRoot;
    if (!room || !controller || !root || !managed.ownerWaker) return;
    const connection = await this.connectPanelRuntime(managed);
    if (!connection.available || !connection.client.teamRoom) return;
    const entries = await connection.client.teamRoom(room).then(value => value.entries, () => []);
    const identities = this.controlCenterWindows().sessionIdentities(root, managed.state.panelId);
    const owners = new Set(identities.map(session => session.agentId));
    const number = (agentId: string) => identities.find(session => session.agentId === agentId)?.number;
    const finished = [...(managed.ownersFinished ?? [])];
    managed.ownersFinished?.clear();
    const { wakes, stopped } = managed.ownerWaker.plan(entries, owners, agentId => controller.sessionBusy(agentId));
    for (const owner of finished) if (!wakes.some(wake => wake.owner === owner)) managed.ownerWaker.answered(owner);
    for (const wake of wakes) {
      hostLog.info("owners.mentions.wake", { panelId: managed.state.panelId, agentId: wake.owner, entries: wake.entries.map(entry => entry.id) });
      void controller.send(ownerMentionMessage(wake.entries, number), [], { taskMode: "direct", sessionTarget: wake.owner },
        undefined, error => hostLog.warn("owners.mentions.start.failed", { agentId: wake.owner, error: String(error) }));
    }
    for (const stop of stopped) {
      hostLog.info("owners.mentions.stopped", { panelId: managed.state.panelId, agentId: stop.owner, from: stop.from, reason: stop.reason });
      void this.post(managed.panel, { type: "host.notice", level: "info", text: localize(stop.reason === "per-message" ? "ownerMentions.stopped.message" : "ownerMentions.stopped.pair",
        number(stop.from) ?? stop.from, number(stop.owner) ?? stop.owner) });
    }
    if (stopped.length) this.postSessions(managed);
  }

  /**
   * Move one idle session of this chat to the provider of the chosen model (Human request 2026-11-10, message 171d5b20).
   * The same session continues there; its first run on the new provider reads the recorded conversation.
   */
  private async migrateChatSession(managed: ManagedPanel, client: AgentRuntimeClient, agentId: string, model: string,
    reasoningEffort: ExecutionOptions["reasoningEffort"]): Promise<void> {
    if (!client.migrateSession) throw new Error(localize("session.migrate.unavailable"));
    const root = managed.state.projectRoot;
    const number = root ? this.controlCenterWindows().sessionIdentities(root, managed.state.panelId).find(item => item.agentId === agentId)?.number : undefined;
    hostLog.info("session.migrate.started", { panelId: managed.state.panelId, agentId, model });
    const moved = await client.migrateSession(agentId, model, reasoningEffort, `chat:${managed.state.panelId}:model:${new Date().toISOString()}`);
    hostLog.info("session.migrate.prepared", { panelId: managed.state.panelId, agentId, from: moved.fromProvider, to: moved.toProvider, turns: moved.turns });
    await this.post(managed.panel, { type: "host.notice", level: "info",
      text: localize(number ? "session.migrate.done.owner" : "session.migrate.done", number ?? "", moved.fromProvider, moved.toProvider, moved.turns) });
    if (agentId === managed.state.agentId) {
      const capabilities = await client.capabilities(agentId, model).catch(() => undefined);
      if (capabilities && !managed.disposed) await this.post(managed.panel, { type: "capabilities.updated", capabilities });
    }
  }

  /**
   * The Human chose a model on another provider for this chat: move its idle primary session at once and let the new
   * provider session read the recorded conversation in the background, so the next reply does not wait for it.
   * A busy session moves before its next message instead.
   */
  private async migrateNow(managed: ManagedPanel, model: string, reasoningEffort?: ExecutionOptions["reasoningEffort"]): Promise<void> {
    const controller = managed.controller;
    if (!controller?.primaryAgentId) return;
    try {
      if (!controller.primaryIdle()) {
        await this.post(managed.panel, { type: "host.notice", level: "info", text: localize("session.migrate.later") });
        return;
      }
      if (!await controller.migratePrimary(model, reasoningEffort)) return;
      void controller.send(providerMigrationMessage(model), [], { taskMode: "direct", sessionTarget: controller.primaryAgentId, ownerWork: true, model,
        ...(reasoningEffort ? { reasoningEffort } : {}) }, undefined, error => hostLog.warn("session.migrate.read.failed", { error: String(error) }));
    } catch (error) {
      hostLog.warn("session.migrate.failed", { panelId: managed.state.panelId, error: describeError(error) });
      await this.post(managed.panel, { type: "host.notice", level: "error", text: localize("session.migrate.failed", error instanceof Error ? error.message : String(error)) });
    }
  }

  private controlCenterWindows(): ControlCenterWindows {
    this.noteStore ??= new NoteStore(this.context.globalState, this.context.workspaceState);
    if (this.controlCenters) return this.controlCenters;
    this.controlCenters = new ControlCenterWindows(this.templates, async projectRoot => {
      const connection = await this.controlCenterRuntime(projectRoot);
      if (!connection.available) throw new Error(connection.diagnostic);
      if (!connection.client.listProjectTasks) throw new Error("Project task records are unavailable in this runtime");
      return connection.client.listProjectTasks();
    }, (projectRoot, action) => this.openProjectTask(projectRoot, action), {
      openChat: (projectRoot, agentId, runId) => this.openPerformerChat(projectRoot, agentId, runId),
      command: async (projectRoot, action) => {
        const client = await this.controlCenterClient(projectRoot);
        if (!client.sendWorkerCommand) throw Object.assign(new Error("Worker commands are unavailable in this runtime"), { code: "worker_control_unavailable" });
        return client.sendWorkerCommand(action.agentId, action.text, action.commandId, { loopId: action.loopId, runId: action.runId, rework: action.rework });
      },
      stop: async (projectRoot, action) => {
        const client = await this.controlCenterClient(projectRoot);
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
        const client = await this.controlCenterClient(projectRoot);
        if (!client.handoffWorker) throw Object.assign(new Error("Provider handoff is unavailable in this runtime"), { code: "worker_control_unavailable" });
        return client.handoffWorker(action.agentId, action.loopId, action.toModel, action.reason, reference);
      },
      supervise: async projectRoot => {
        const client = await this.controlCenterClient(projectRoot);
        if (!client.superviseProject) throw new Error("Supervision is unavailable in this runtime");
        return client.superviseProject();
      },
      models: async () => (await modelSelectionCatalog()).candidates.map(candidate => ({ id: candidate.id, provider: candidate.provider }))
    }, this.context.globalState, {
      // Team records come from the bound runtime's own loop.py; an installed plugin without them reports "unsupported".
      roster: async projectRoot => {
        const client = await this.controlCenterClient(projectRoot);
        return client.teamRoster ? client.teamRoster() : { status: "unsupported" };
      },
      history: async (projectRoot, agentId) => {
        const client = await this.controlCenterClient(projectRoot);
        return client.teamHistory ? client.teamHistory(agentId) : { status: "unsupported", agentId };
      },
      logRuns: async (projectRoot, includeAnalysis) => {
        const client = await this.controlCenterClient(projectRoot);
        if (!client.logRuns) throw new Error("Log reader unavailable");
        return client.logRuns(includeAnalysis);
      },
      runLogs: async (projectRoot, query) => {
        const client = await this.controlCenterClient(projectRoot);
        if (!client.runLogs) throw new Error("Log reader unavailable");
        return client.runLogs(query);
      },
      runDocument: async (projectRoot, agentId, runId, document) => (await this.controlCenterClient(projectRoot)).teamRunDocument?.(agentId, runId, document),
      runResult: async (projectRoot, agentId, runId) => (await (await this.controlCenterClient(projectRoot)).result(agentId, runId)).text,
      rooms: async projectRoot => {
        const client = await this.controlCenterClient(projectRoot);
        return client.teamRooms ? client.teamRooms() : [];
      },
      toolCatalog: async projectRoot => {
        const client = await this.controlCenterClient(projectRoot);
        if (!client.toolCatalog) throw new Error(localize("tools.unavailable"));
        return client.toolCatalog();
      },
      room: async (projectRoot, room) => {
        const client = await this.controlCenterClient(projectRoot);
        if (!client.teamRoom) throw new Error("Team room reader unavailable");
        return client.teamRoom(room);
      },
      runStatus: async (projectRoot, agentId, runId) => (await (await this.controlCenterClient(projectRoot)).status(agentId, runId)).status,
      runExecution: async (projectRoot, agentId, runId) => (await this.controlCenterClient(projectRoot)).runExecution?.(agentId, runId),
      runContext: async (projectRoot, agentId, runId) => (await this.controlCenterClient(projectRoot)).runContext?.(agentId, runId),
      compactedContext: async (projectRoot, agentId) => (await this.controlCenterClient(projectRoot)).compactedContext?.(agentId),
      docsAudits: projectRoot => this.docsAuditRecords(projectRoot),
      messageRuns: async (projectRoot, conductorId, messageIds) => {
        const client = await this.controlCenterClient(projectRoot);
        if (!client.messageAcceptances) throw new Error("Message references are unavailable in this runtime");
        return client.messageAcceptances(messageIds, conductorId);
      },
      reportRuns: async (projectRoot, conductorId, parentRunIds) => {
        const client = await this.controlCenterClient(projectRoot);
        if (!client.reportRuns) throw new Error("Report references are unavailable in this runtime");
        return client.reportRuns(parentRunIds, conductorId);
      },
      requestView: async (projectRoot, agentId, runId) => {
        const client = await this.controlCenterClient(projectRoot);
        if (!client.requestView) throw new Error("Request presentation is unavailable");
        return client.requestView(agentId, runId);
      },
      live: async (projectRoot, roster) => {
        const client = await this.controlCenterClient(projectRoot);
        return client.teamLive ? client.teamLive(roster) : roster;
      }
    }, {
      // The control center reads the same conductor queue projection as the chats, across every chat of the project.
      enabled: () => this.conductor.conductorQueueEnabled(),
      board: async projectRoot => await this.conductor.conductorQueue(projectRoot).request("board") as Record<string, unknown>,
      role: projectRoot => this.conductor.conductorQueue(projectRoot).role,
      subscribe: listener => this.conductor.onConductorLine(listener),
      control: async (projectRoot, chatId, control) => {
        await this.conductor.conductorQueue(projectRoot).request("ingest", { chatId, class: "control", payload: { commandId: randomUUID(), ...control }, sentAt: Date.now() / 1000 });
      },
      openChat: async (projectRoot, chatId) => {
        const managed = [...this.panels.values()].find(panel => !panel.disposed && panel.state.projectRoot === projectRoot && this.conductor.conductorChatId(panel) === chatId);
        if (!managed) return false;
        managed.panel.reveal(undefined, false);
        return true;
      }
    }, {
      store: this.noteStore,
      attachments: new NoteAttachmentStore(this.context.globalStorageUri.fsPath),
      insert: async (projectRoot, text, sourceChatId, files = []) => {
        const candidates = [...this.panels.values()].filter(panel => !panel.disposed && (panel.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath) === projectRoot);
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
        if (files.length) await this.attachments.addNamedFiles(target, files);
      },
      draftAccepted: async (sourceChatId, draft) => {
        const target = this.panels.get(sourceChatId);
        if (target && !target.disposed) await this.post(target.panel, { type: "notes.draft.accepted", id: draft.id, scope: draft.scope });
      }
    }, modelAliasReader(), {
      // The plugin's own skills are the plugin folder above its scripts directory.
      library: new DocumentLibrary(async () => dirname(await pluginScriptsDirectory(this.context))),
      experience: async (root, action, input) => {
        if (!vscode.workspace.isTrusted) throw new Error(localize("docs.untrusted"));
        const client = await this.controlCenterClient(root);
        if (!client.experience) throw new Error(localize("experience.unavailable"));
        return client.experience(action, input);
      },
      sync: async (root, planId, options) => {
        if (!vscode.workspace.isTrusted) throw new Error(localize("docs.untrusted"));
        const client = await this.controlCenterClient(root);
        if (!client.syncDocuments) throw new Error(localize("experience.unavailable"));
        return client.syncDocuments(planId, options);
      },
      stageEvidence: async (root, title, documentContext) => {
        const candidates = [...this.panels.values()].filter(panel => !panel.disposed && panel.state.role !== "work" &&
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
      const target = [...this.panels.values()].find(panel => !panel.disposed && panel.state.projectRoot === root && panel.state.role !== "work");
      if (target) {
        target.panel.reveal(undefined, false);
        await this.post(target.panel, { type: "settings.open", section });
      } else await vscode.commands.executeCommand("workbench.action.openSettings", "@ext:agent-factory.agent-factory-main-chat");
    }, {
      initialize: (root, panel) => this.initializeControlSettings(root, panel),
      handle: async (root, panel, message) => {
        if (!isControlSettingsMessage(message)) return false;
        const managed = this.controlSettingsContext(root, panel);
        await this.handleMessage(managed, message);
        if (message.type.startsWith("agent.preset")) await this.refreshAgentDefaults(managed);
        if (message.type === "docsAudit.set") await this.post(panel, { ...this.docsAudit(), type: "docsAudit.updated" });
        return true;
      },
      dispose: panel => { const context = this.settingsPanels.get(panel); if (context) context.disposed = true; this.settingsPanels.delete(panel); this.disposedPanels.add(panel); }
    });
    // Restore roles for closed chats too; a message's direct mode does not identify a soloist session.
    for (const state of this.savedAgents()) this.renameFlowChat(state);
    for (const managed of this.panels.values()) if (!managed.disposed) this.renameFlowChat(managed.state);
    this.controlCenters.setWorkChatBridge((root, panel, request) => {
      if (request.type === "work.chat.message") return this.workChatMessage(root, panel, request);
      const opened = this.workChatOpening.then(() => this.workChatMessage(root, panel, request));
      this.workChatOpening = opened.catch(() => undefined); return opened;
    });
    this.controlCenters.setRequestBridge({
      publish: (projectRoot, requests) => {
        for (const panel of this.panels.values()) if (!panel.disposed && panel.state.projectRoot === projectRoot) {
          void this.post(panel.panel, { type: "requests.state", requests: requests.filter(request => request.chatId === panel.state.panelId) });
        }
      },
      reveal: (projectRoot, request) => this.revealTrackedRequest(projectRoot, request)
    });
    this.controlCenters.ownerMarks = root => this.ownerMarks(root);
    this.controlCenters.setOwnerSessionBridge((root, request) => this.ownerSessionRequest(root, request));
    this.controlCenters.sessionsChanged = (root, chatId) => {
      // A change of the shown owners also moves messages waiting for an owner that was just hidden (Human 2026-11-25).
      for (const managed of this.panels.values()) if (managed.state.projectRoot === root && managed.state.panelId === chatId) { this.postSessions(managed); managed.controller?.ownersChanged(); }
    };
    return this.controlCenters;
  }

  /** Restore the source owner once, without opening an editor or altering its saved send settings. */
  private async workChatOwner(root: string, panel: vscode.WebviewPanel, request: { chatId?: string; agentId?: string; runId?: string }): Promise<ManagedPanel> {
    let managed = [...this.panels.values()].find(item => !item.disposed && item.state.projectRoot === root
      && (!request.runId || !item.state.capturedRun || item.state.capturedRun.runId === request.runId)
      && (request.chatId ? item.state.panelId === request.chatId : item.state.agentId === request.agentId));
    if (!managed) {
      const saved = (await this.sidebarAgents()).find(item => item.state.projectRoot === root
        && (!request.runId || !item.state.capturedRun || item.state.capturedRun.runId === request.runId)
      && (request.chatId ? item.state.panelId === request.chatId : item.state.agentId === request.agentId))?.state;
      let state = saved;
      let client: AgentRuntimeClient | undefined;
      if (!state && request.agentId) {
        client = await this.controlCenterClient(root);
        const main = client.projectSessions
          ? (await client.projectSessions()).some(item => item.role === "main" && item.sessionId === request.agentId)
          : (await client.listSessions()).some(item => item.agentId === request.agentId);
        const child = !main && request.runId ? await client.performerRun?.(request.agentId, request.runId) : undefined;
        if (!main && !child) throw new Error(localize("ui.unable.to.find.the.work.or.verification.session.called.by.main.agent"));
        state = { ...createDraftChatState(this.newChatPreferences(child ? child.role : "main")), projectRoot: root,
          agentId: request.agentId, role: child ? child.role : "main", title: request.agentId,
          ...(child && request.runId ? { capturedRun: { parentAgentId: child.parentAgentId, agentId: child.agentId, runId: request.runId,
            model: child.model, reasoningEffort: child.reasoningEffort, workProfile: child.workProfile }, verifiedWorkRunId: child.verifiedWorkRunId } : {}) };
      }
      if (!state) throw new Error(localize("requests.chatClosed"));
      const id = state.panelId;
      const surface = new EmbeddedChatSurface(panel, async message => { await this.forwardWorkChat(id, message); return true; });
      this.embeddedChats.set(id, surface);
      await this.attach(surface.panel, state, client);
      managed = this.panels.get(id);
    }
    if (!managed || managed.disposed) throw new Error(localize("requests.chatClosed"));
    return managed;
  }

  /** Shares the ordinary chat owner and send pipeline with an inline view; never creates an editor tab. */
  private async workChatMessage(root: string, panel: vscode.WebviewPanel, request: WorkChatTypes.WorkChatRequest): Promise<void> {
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
      if (!peer.writable && ["chat.send", "queue.resume", "queue.answer", "queue.remove", "run.cancel", "goal.control"].includes(message.type)) return;
      await this.dispatchMessage(peer.managed, message); return;
    }
    try {
      const managed = await this.workChatOwner(root, panel, request);
      const id = managed.state.panelId;
      const canWrite = (managed.state.role ?? "main") === "main" && !managed.state.capturedRun;
      const writable = canWrite && request.writable === true;
      peers.set(id, { managed, writable });
      const nonce = panel.webview.html.match(/nonce="([^"]+)"/)?.[1];
      const html = await this.templates.render(panel.webview, "chat.html", { nonce, initialRole: this.isConductorChat(managed.state) ? "conductor" : "performer", embedded: { chatId: id, state: managed.state, writable } });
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
      const centers = this.controlCenterWindows();
      if (!centers.pendingQuery(root, request.chatId, request.messageId)) throw new Error(localize("work.pending.unavailable"));
      const managed = await this.workChatOwner(root, panel, request);
      if ((managed.state.role ?? "main") !== "main" || managed.state.capturedRun) throw new Error(localize("work.pending.unavailable"));
      await managed.chatSendPreparation;
      await managed.queueReconciliation;
      const outbox = this.chatOutbox(managed), entry = outbox?.get(request.messageId);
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
          const connection = await this.connectPanelRuntime(managed);
          if (!connection.available) throw new Error(connection.diagnostic);
          if (!connection.client.messageAcceptances || (await connection.client.messageAcceptances([request.messageId]))[request.messageId]) {
            throw new Error(localize("work.pending.unavailable"));
          }
          if (!centers.pendingQuery(root, request.chatId, request.messageId) || outbox?.get(request.messageId)?.phase !== "removed") {
            throw new Error(localize("work.pending.unavailable"));
          }
          await outbox!.enqueue(entry.request, entry.executionMode, entry.executionModeExplicit, entry.scope);
        }
        await this.reconcileChatRequests(managed, [request.messageId], true);
        if (!managed.pendingMessageIds?.has(request.messageId) && !outbox?.get(request.messageId)?.started) {
          throw new Error(outbox?.get(request.messageId)?.failure?.message || localize("work.pending.retryFailed"));
        }
      } else {
        if (unclassifiedFailure(entry)) {
          // A legacy failure without a recorded cause still needs its runtime acceptance checked.
          const connection = await this.connectPanelRuntime(managed);
          if (!connection.available) throw new Error(connection.diagnostic);
          if (!connection.client.messageAcceptances || (await connection.client.messageAcceptances([request.messageId]))[request.messageId]) {
            throw new Error(localize("work.pending.unavailable"));
          }
        }
        await this.handleMessage(managed, { type: "queue.remove", id: request.messageId });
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

  private async forwardWorkChat(chatId: string, message: unknown): Promise<void> {
    for (const [panel, peers] of this.workChatPeers) if (peers.has(chatId)) {
      await panel.webview.postMessage({ type: "work.chat.view", chatId, message }).then(undefined, () => { this.workChatPeers.delete(panel); });
    }
  }

  private async controlCenterClient(projectRoot: string) {
    const connection = await this.controlCenterRuntime(projectRoot);
    if (!connection.available) throw new Error(connection.diagnostic);
    return connection.client;
  }

  private async controlCenterRuntime(projectRoot: string): Promise<RuntimeConnection> {
    const bound = [...this.panels.values()].find(panel => panel.state.projectRoot === projectRoot && panel.runtimeClient);
    return bound ? this.connectPanelRuntime(bound) : this.connectRuntime(projectRoot);
  }

  private async openProjectTask(projectRoot: string, message: Extract<MessagesTypes.ClientMessage, { type: "project.task.open" }>): Promise<void> {
    const connection = await this.controlCenterRuntime(projectRoot);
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
        await this.controlCenterWindows().showRequest(projectRoot, await connection.client.requestView(run.agentId, run.runId));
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
    const main = (await this.sidebarAgents()).find(value => value.state.projectRoot === projectRoot && value.state.agentId === entry.mainAgentId);
    if (!main) throw new Error("The recorded Main conversation is unavailable");
    await this.openSidebarAgent(main.state);
    const owner = [...this.panels.values()].find(value => !value.disposed && value.state.projectRoot === projectRoot && value.state.agentId === entry.mainAgentId);
    if (!owner) return;
    if (message.target === "feedback") {
      const ids = (task.runs ?? []).map(run => `${run.agentId}/${run.runId}`).join(", ");
      const text = localize("maestro.feedback.reference", new Date().toISOString(), entry.id, task.id, ids || localize("maestro.unrecorded"));
      if (owner.composerReady) await this.post(owner.panel, { type: "composer.reference", text });
      else (owner.composerReferences ??= []).push(text);
    } else if (message.target === "run") {
      const run = message.agentId ? task.runs?.find(value => value.agentId === message.agentId && value.runId === message.runId)
        : task.runs?.find(value => value.role === "work") ?? task.runs?.[0];
      if (!run) throw new Error("The recorded run is unavailable");
      if (run) await this.openChildAgent(owner, run.agentId, run.runId);
    }
  }

  public async renameSidebarAgent(state: ChatPanelState, title: string): Promise<void> {
    if (await this.refuseRename(state, title)) return;
    const updated = { ...state, title };
    for (const managed of this.panels.values()) {
      if (!this.sameProject(managed.state, state) || (managed.state.panelId !== state.panelId && (!state.agentId || managed.state.agentId !== state.agentId))) continue;
      managed.state = { ...managed.state, title };
      managed.panel.title = title;
      if (this.tabLoading(managed)) managed.runningTitle?.refresh();
      await this.post(managed.panel, { type: "chat.renamed", title });
      this.renameFlowChat(managed.state);
    }
    await this.rememberAgent(updated);
  }

  public constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly templates: ChatTemplateRenderer,
    private readonly statusItems: () => readonly StatusItemId[],
    private readonly connectRuntime: (projectRoot?: string) => Promise<RuntimeConnection>
  ) {
    const post: PostMessage = (panel, message) => this.post(panel, message);
    const panels = () => this.panels.values();
    this.attachments = new ChatAttachments(context, post);
    this.deploy = new ChatDeploy(post);
    this.deliveries = new TerminalDeliveries(context);
    this.bots = new ChatBots(context, () => this.configurationPanels(), post);
    this.desktopBot = new DesktopBotHost(context, panels, post,
      (event, detail) => hostLog.info(event, detail));
    this.usage = new AccountUsageStore(context, () => this.configurationPanels(), post);
    this.conductor = new ConductorQueueBridge({ panels, post, runtime: projectRoot => this.controlCenterRuntime(projectRoot),
      defaultExecutionMode: () => this.defaultExecutionMode(), workIsolation: () => this.workIsolation() });
    this.providers = new ProviderHub({ context, panels: () => this.configurationPanels(), post, broadcast: async message => { await this.broadcast(message); await Promise.all([...this.settingsPanels.values()].map(target => this.post(target.panel, message))); },
      connectPanelRuntime: managed => this.connectPanelRuntime(managed), effectiveModel: managed => this.effectiveModel(managed), exhaustedProviders: () => this.exhaustedProviders() });
    this.testEnvironment = new TestEnvironmentHub({ post, runtime: managed => this.connectPanelRuntime(managed) });
    this.docsGitOffer = new DocsGitOffer(context.globalState, (event, detail) => hostLog.info(event, detail));
    const listener = vscode.workspace.onDidChangeConfiguration?.(event => {
      if (event.affectsConfiguration("agentFactory.agents")) {
        for (const managed of this.configurationPanels()) void this.refreshAgentDefaults(managed);
      }
      if (event.affectsConfiguration("agentFactory.conductorQueue")) {
        for (const managed of this.panels.values()) void this.conductor.syncConductorQueue(managed);
        this.controlCenters?.conductorChanged();
      }
    });
    if (listener) this.context.subscriptions.push(listener);
    const setsListener = watchAgentSets(context, () => {
      for (const managed of this.configurationPanels()) void this.refreshAgentDefaults(managed).catch(cause => {
        void this.post(managed.panel, {type: "host.notice", level: "error", text: cause instanceof Error ? cause.message : String(cause)});
      });
    });
    if (setsListener) this.context.subscriptions.push(setsListener);
  }

  public refreshFactoryDependencies(): Promise<void> {
    return this.providers.publishSetupState();
  }

  /** Put Python, Git, Node.js and PyYAML into the recommended tools folder when they are missing. */
  public ensureManagedSoftware(): Promise<void> {
    return this.providers.ensureManagedSoftware();
  }

  public async openStartup(): Promise<void> {
    if (this.startupHandled || this.disposed) return;
    this.startupHandled = true;
    this.updateConductorContext();
    // VS Code owns the restored groups, tab order and selected editors. Startup preferences only fill an absent layout.
    if (this.hasRestoredPanelLayout()) return;
    if (this.generalSettings().startup === "new") { await this.openDraft(); return; }
    if (this.context.workspaceState?.get<boolean>(LAST_CHAT_CLOSED_KEY)) return;
    const last = this.context.workspaceState?.get<string>(LAST_CHAT_KEY);
    const saved = this.savedAgents().filter(entry => !this.isConductorChat(entry) || this.conductorEnabled(entry.projectRoot));
    const state = saved.find(entry => entry.panelId === last) ?? saved.at(-1);
    if (state) await this.openSidebarAgent(state);
  }

  /**
   * A chat with work still waiting when the host stopped resumes it without waiting for its tab to be shown: VS Code
   * revives a restored chat tab only then (observed 2026-10-18: three queued messages waited 3 minutes, and an
   * Explorer's result was not reported until the chat was opened). Waiting work is a queued message, or delegated
   * work of the current conversation that is still running or whose result is not reported yet. The chat opens in
   * the background; a restored tab shown later joins it instead of duplicating it.
   */
  public async resumePendingQueues(): Promise<void> {
    for (const saved of this.savedAgents()) {
      const state = this.restoreProjectBinding(saved);
      if (!state.projectRoot || !state.panelId || this.removedChat(state) || this.liveDuplicate(state)) continue;
      const entries = this.context.workspaceState?.get<Record<string, { readonly phase?: string }>>(
        `agentFactory.composerOutbox.${JSON.stringify([state.projectRoot, state.panelId])}`) ?? {};
      const queued = Object.values(entries).some(entry => ["queued", "dispatching"].includes(entry?.phase ?? ""));
      const reason = queued ? "queued" : await this.pendingDelegation(state).catch(() => false) ? "delegation" : undefined;
      if (!reason || this.liveDuplicate(state)) continue;
      hostLog.info("queue.resume.background", { panelId: state.panelId, agentId: state.agentId, reason });
      await this.openSidebarAgent(state, true);
    }
  }

  /** Delegated work of the chat's current conversation that is still running or whose result was not reported yet. */
  private async pendingDelegation(state: ChatPanelState): Promise<boolean> {
    return (await this.delegationState(state)).pending;
  }

  /**
   * The chat's delegated runs and whether any of them is still running or not yet reported to the session that
   * dispatched it. With `since`, only work dispatched from then on counts, so an old unreported task cannot hold a test.
   */
  private async delegationState(state: ChatPanelState, since?: number): Promise<DebugDelegation> {
    const runs: DebugDelegation["runs"][number][] = [];
    let pending = false;
    if (!state.agentId || (state.role ?? "main") !== "main") return { pending, runs };
    const connection = await this.connectRuntime(state.projectRoot);
    if (!connection.available) return { pending, runs };
    const client = connection.client;
    const recent = (agent: ChildAgentSession | undefined) => since === undefined ||
      (agent !== undefined && Date.parse(agent.dispatchedAt ?? agent.startedAt ?? agent.updatedAt ?? "") >= since);
    const terminal = new Set(["completed", "failed", "cancelled", "needs-human-decision"]);
    const children = this.context.workspaceState?.get<Record<string, unknown>>(this.deliveryStorageKey("agentFactory.background.", state)) ?? {};
    const results = this.context.workspaceState?.get<Record<string, unknown>>(this.deliveryStorageKey("agentFactory.workflowResults.", state)) ?? {};
    // A loop ends again after a revision; only a delivered report of its current terminal state counts (observed
    // 2026-10-18: Main's result-alignment revision reported again, but the first report was taken for it).
    const delivered = (stored: unknown, flow: Record<string, unknown>) => {
      const recorded = typeof stored === "string" ? stored : typeof stored === "object" && stored !== null ? (stored as { identity?: unknown }).identity : undefined;
      if (typeof recorded !== "string" || workflowDeliveryEvent(recorded) !== workflowDeliveryEvent(workflowDeliveryIdentity(flow))) return false;
      return typeof stored === "string" || ["completed", "blocked", "failed"].includes(String((stored as { state?: unknown }).state));
    };
    for (const sessionId of await client.chatSessionIds?.(state.agentId) ?? [state.agentId]) {
      const conversation = sessionId === state.agentId ? state.conversationId : await client.sessionConversationId?.(sessionId);
      const agents = await client.listChildSessions(sessionId);
      const flows = await client.advanceWorkflows?.(sessionId, agents, false) ?? [];
      const byId = new Map(agents.map(agent => [agent.agentId, agent]));
      const owned = new Set<string>();
      for (const flow of flows) {
        for (const id of [flow.workAgentId, flow.verificationAgentId]) if (typeof id === "string") owned.add(id);
        if ((flow.parentConversationId ?? undefined) !== conversation) continue;
        const work = typeof flow.workAgentId === "string" ? byId.get(flow.workAgentId) : undefined;
        // A flow whose performer is not listed yet is still being dispatched; it counts whatever `since` says.
        if (work && !recent(work)) continue;
        if (flow.status === "active" || !delivered(results[String(flow.loopId)], flow)) pending = true;
      }
      for (const agent of agents) {
        if (!agent.runId || agent.currentConversation === false || !recent(agent)) continue;
        // One child can be listed under more than one of the chat's sessions (observed 2026-10-18 in a parallel test).
        if (runs.some(run => run.agentId === agent.agentId && run.runId === agent.runId)) continue;
        runs.push({ agentId: agent.agentId, runId: agent.runId, status: agent.status, sessionAgentId: sessionId,
          ...(agent.workProfile ? { profile: agent.workProfile } : {}), ...(agent.provider ? { provider: agent.provider } : {}),
          ...(agent.model ? { model: agent.model } : {}), ...(agent.reasoningEffort ? { reasoningEffort: agent.reasoningEffort } : {}),
          ...(agent.dispatchedAt ? { dispatchedAt: agent.dispatchedAt } : {}), ...(agent.finishedAt ? { finishedAt: agent.finishedAt } : {}) });
        if (owned.has(agent.agentId)) continue;
        const stored = children[`${agent.agentId}/${agent.runId}`];
        if (!terminal.has(agent.status) || (typeof stored === "string" && !terminal.has(stored)) ||
            (typeof stored === "object" && stored !== null && (stored as { state?: unknown }).state === "prepared")) pending = true;
      }
    }
    return { pending, runs };
  }

  /** Editor tabs titled as this chat, live or restored-but-not-revived. */
  private chatTabs(title: string): vscode.Tab[] {
    if (["Main Agent", "수행자"].includes(title)) title = PERFORMER_CHAT_TITLE;
    return (vscode.window.tabGroups?.all ?? []).flatMap(group => group.tabs).filter(tab => {
      const viewType = (tab.input as { viewType?: unknown } | undefined)?.viewType;
      return typeof viewType === "string" && viewType.endsWith(this.viewType)
        && (tab.label === title || (title === PERFORMER_CHAT_TITLE && ["Main Agent", "수행자"].includes(tab.label)));
    });
  }

  /** Capture a panel's native tab while it is selected. Tab and panel activation notifications arrive separately:
   * a panel already bound to another surviving tab must never be mistaken for the newly selected tab. */
  private rememberChatTab(panel: vscode.WebviewPanel, title?: string): void {
    if (this.disposedPanels.has(panel) || !panel.active) return;
    const previous = this.panelChatTabs.get(panel);
    if (previous?.group.tabs.includes(previous)) return;
    const tab = this.chatTabs(title ?? panel.title).find(candidate => candidate.isActive && candidate.group.viewColumn === panel.viewColumn);
    if (!tab) return;
    const owner = this.chatTabPanels.get(tab);
    if (owner && !this.disposedPanels.has(owner)) return;
    this.chatTabPanels.set(tab, panel);
    this.panelChatTabs.set(panel, tab);
  }

  /** Includes both lazy restored tabs and panels whose serializer has already run. */
  private hasRestoredPanelLayout(): boolean {
    if ([...this.panels.values()].some(panel => !panel.disposed)) return true;
    return (vscode.window.tabGroups?.all ?? []).some(group => group.tabs.some(tab => {
      const type = (tab.input as { viewType?: unknown } | undefined)?.viewType;
      return [this.viewType, CONTROL_CENTER_VIEW_TYPE].some(view => type === view || type === `mainThreadWebview-${view}`);
    }));
  }

  /**
   * Tabs VS Code restored for this chat that no live panel backs yet. Tabs carry only a title, so a title another saved
   * chat shares, or more than one live panel with it, is ambiguous and yields none: nothing is closed or replaced then.
   */
  private restoredTabsOf(state: ChatPanelState, saved: readonly ChatPanelState[] = this.savedAgents()): vscode.Tab[] {
    const title = restoreChatState(state).title;
    if (!title || saved.filter(entry => entry.title === title).length > 1) return [];
    const tabs = this.chatTabs(title);
    const live = [...this.panels.values()].filter(panel => !panel.disposed && panel.panel.title === title);
    if (live.length > 1 || tabs.length <= live.length) return [];
    const own = live[0]?.panel;
    if (!own) return tabs;
    // The live panel's own tab is the one in its group with its active state; the others are stale.
    return tabs.filter(tab => tab.group.viewColumn !== own.viewColumn || tab.isActive !== own.active);
  }

  /** After a chat is bound, close stale restored copies of it that are not shown; a shown copy revives and merges itself. */
  /** `saved` is the sidebar list before binding: a conductor's fixed name must not hide that another chat shared its old one. */
  private async closeRestoredDuplicates(state: ChatPanelState, saved?: readonly ChatPanelState[]): Promise<void> {
    const stale = this.restoredTabsOf(state, saved).filter(tab => !tab.isActive);
    if (!stale.length) return;
    hostLog.info("tabs.duplicate.closed", { panelId: state.panelId, count: stale.length });
    await vscode.window.tabGroups.close(stale, true);
  }

  /** A live panel already bound to the same chat: the same panel ID, or the same Agent in the same project. */
  private liveDuplicate(state: ChatPanelState, panel?: vscode.WebviewPanel): ManagedPanel | undefined {
    return [...this.panels.values()].find(candidate => !candidate.disposed && candidate.panel !== panel && this.sameProject(candidate.state, state) &&
      !(this.embeddedChats.has(state.panelId) && state.capturedRun && candidate.state.capturedRun?.runId !== state.capturedRun.runId) &&
      (candidate.state.panelId === state.panelId || Boolean(state.agentId && candidate.state.agentId === state.agentId)));
  }

  private generalSettings(): GeneralSettings {
    return normalizeGeneralSettings(this.context.globalState.get(GENERAL_SETTINGS_KEY));
  }

  private configurationPanels(): ManagedPanel[] { return [...this.panels.values(), ...this.settingsPanels.values()].filter(panel => !panel.disposed); }

  private controlSettingsContext(root: string, panel: vscode.WebviewPanel): ManagedPanel {
    const previous = this.settingsPanels.get(panel);
    if (previous) { if (previous.state.projectRoot !== root) throw new Error("Settings project changed"); return previous; }
    const state = { ...createDraftChatState(this.newChatPreferences("main")), projectRoot: root, title: localize("ui.settings") };
    const managed: ManagedPanel = { panel, state, subscriptions: [], imageAttachments: new Map(), imageMutation: Promise.resolve(), chatSendPreparation: Promise.resolve() };
    this.settingsPanels.set(panel, managed);
    return managed;
  }

  private async initializeControlSettings(root: string, panel: vscode.WebviewPanel): Promise<void> {
    const managed = this.controlSettingsContext(root, panel);
    await ensureAgentPresets(this.context.globalState, this.context.workspaceState, managed.state.panelId, this.agentSettingsFromState(managed.state));
    await this.post(panel, { type: "host.initialize", panelId: managed.state.panelId, title: localize("control.home"), role: "main",
      projectName: root.split(/[\\/]/).filter(Boolean).at(-1) ?? root, runtimeAvailable: false, running: false, queueCount: 0,
      agentSettingsVersion: 1, generalSettings: this.generalSettings(), workIsolation: this.workIsolation(), docsAuditSchedule: this.docsAudit(),
      docsAuditInterval: this.docsAudit().interval ?? "off", statusItems: this.statusItems(), performerStatusItems: this.performerStatusItems(),
      botsEnabled: this.bots.botsEnabled(), botsAvailable: true, companionAvailable: this.bots.botCharacter() === "lumi", localCompanionAvailable,
      botCharacter: this.bots.botCharacter(), botModel: this.bots.botModel(), botDefaultPrompt: BOT_DEFAULT_PROMPTS[this.bots.botCharacter()],
      botPrompt: resolveBotPrompt(this.bots.botCharacter(), this.bots.botPrompt()), maestroMode: true, taskMode: "direct", goalMode: false,
      workLoopMode: false, fastMode: false, businessMode: "normal", agentSettingsScope: "chat", agentSettingsSet: "Chat" });
    await this.refreshAgentDefaults(managed);
    await this.providers.sendModelList(managed);
    await this.post(panel, { type: "usage.accounts", accounts: this.usage.accountUsage() });
  }

  private async updateGeneralSetting(managed: ManagedPanel, key: keyof GeneralSettings, value: GeneralSettings[keyof GeneralSettings]): Promise<void> {
    const write = this.generalSettingsWrite.then(async () => {
      await this.context.globalState.update(GENERAL_SETTINGS_KEY, { ...this.generalSettings(), [key]: value });
      for (const target of this.configurationPanels()) await this.post(target.panel, { type: "general.updated", settings: this.generalSettings() });
    });
    this.generalSettingsWrite = write.catch(() => undefined);
    try { await write; }
    catch (error) { await this.post(managed.panel, { type: "general.updated", settings: this.generalSettings(), error: String(error) }); }
  }

  private notifyRun(managed: ManagedPanel, kind: NotificationKind, identity: string): void {
    if (managed.disposed || !identity) return;
    const runId = identity.split(":")[0];
    if (managed.notificationRunId !== runId) { managed.notificationRunId = runId; managed.notificationKeys = new Set(); }
    const key = `${identity}:${kind}`;
    const keys = managed.notificationKeys ??= new Set();
    if (keys.has(key)) return;
    keys.add(key);
    const settings = this.generalSettings();
    if (!shouldNotify(settings, kind, managed.panel.active && vscode.window.state?.focused !== false)) return;
    if (settings.notifySound) void this.post(managed.panel, { type: "notification.sound" });
    const text = localize(`general.notice.${kind}`, managed.state.title);
    const open = localize("general.notice.open");
    const notification = kind === "failed" ? vscode.window.showErrorMessage(text, open) : vscode.window.showInformationMessage(text, open);
    // A notification awaiting dismissal must never block completion or queue processing.
    void notification.then(choice => {
      if (choice === open && !managed.disposed) managed.panel.reveal(undefined, false);
    }, () => {});
  }

  /** Both + buttons always create a new soloist chat. */
  public async openDraft(): Promise<void> {
    this.startupHandled = true;
    await this.createDraftChat(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
  }

  private async openConductor(projectRoot: string): Promise<void> {
    const id = await this.ensureConductor(projectRoot);
    if (id) { await this.openDesignatedConductor(projectRoot, id); return; }
    await this.createDraftChat(projectRoot, true);
  }

  private async createDraftChat(projectRoot: string | undefined, designateConductor = false, column = vscode.ViewColumn.Active): Promise<void> {
    const draft = { ...createDraftChatState(this.newChatPreferences()), role: "main" as const, projectRoot };
    const designated = designateConductor && projectRoot ? await this.ensureConductor(projectRoot, draft.panelId) : undefined;
    // A conductor recorded meanwhile is opened instead; the draft is never a second conductor, nor a stray soloist.
    if (designated && designated !== draft.panelId) { await this.openDesignatedConductor(projectRoot!, designated); return; }
    const conductor = Boolean(designated);
    const state = conductor ? { ...draft, title: CONDUCTOR_CHAT_TITLE } : draft;
    const panel = createLoadingWebviewPanel(
      this.viewType,
      state.title,
      column,
      this.webviewOptions(state.panelId)
    );
    await this.attach(panel, state);
  }

  public async revive(panel: vscode.WebviewPanel, serializedState: unknown): Promise<void> {
    // A restored tab shows the loading screen before its project binding, runtime connection and template read.
    showPanelLoading(panel);
    let state = this.restoreProjectBinding(restoreChatState(serializedState, this.newChatPreferences()));
    this.rememberChatTab(panel, panel.title || state.title);
    if (this.removedChat(state)) { panel.dispose(); return; }
    state = await this.recoverProjectBinding(state);
    if (this.isConductorChat(state) && !this.conductorEnabled(state.projectRoot)) { panel.dispose(); return; }
    const panelMatch = this.panels.get(state.panelId);
    const existing = (panelMatch && !panelMatch.disposed && this.sameProject(panelMatch.state, state) ? panelMatch : undefined) ?? [...this.panels.values()].find(candidate =>
      Boolean(!candidate.disposed && this.sameProject(candidate.state, state) && state.agentId && candidate.state.agentId === state.agentId));
    if (existing) {
      if (state.capturedRun) {
        const capturedRun = await this.restoreCapturedRun(state.capturedRun, state).catch(() => undefined);
        existing.state = { ...existing.state, capturedRun };
        await this.post(existing.panel, { type: "agent.run.selected", capturedRun });
      }
      panel.dispose();
      return;
    }
    if (state.agentId && (state.role ?? "main") === "main") {
      const connection = await this.connectRuntime(state.projectRoot);
      if (connection.available && !(await connection.client.listSessions()).some(session => session.agentId === state.agentId)) {
        panel.dispose(); return;
      }
    }
    const savedBefore = this.savedAgents();
    await this.attach(panel, state);
    this.rememberChatTab(panel);
    // A Main chat saved in performer mode shows its soloist icon until its view reports the current role.
    const revived = this.panels.get(state.panelId);
    if (revived && !revived.tabRole && (serializedState as { orchestrateMode?: unknown } | undefined)?.orchestrateMode === false) this.setTabRole(revived, "performer");
    await this.closeRestoredDuplicates(state, savedBefore);
  }

  public async requestResume(): Promise<void> {
    let managed = this.findActivePanel() ?? this.panels.values().next().value as ManagedPanel | undefined;
    if (!managed) {
      await this.openDraft();
      managed = this.findActivePanel() ?? this.panels.values().next().value as ManagedPanel | undefined;
    }
    if (managed) {
      managed.panel.reveal(undefined, true);
      await this.post(managed.panel, { type: "sessions.open" });
    }
  }

  public async renameActive(): Promise<void> {
    const managed = this.findActivePanel();
    if (!managed) {
      await vscode.window.showInformationMessage(localize("ui.select.the.main.agent.chat.tab.to.rename.first"));
      return;
    }
    if (await this.refuseRename(managed.state, managed.state.title)) return;

    const title = await vscode.window.showInputBox({
      title: localize("ui.rename.main.agent"),
      prompt: localize("ui.enter.the.name.to.display.on.this.chat.tab"),
      value: managed.state.title,
      valueSelection: [0, managed.state.title.length],
      validateInput(value) {
        const length = value.trim().length;
        if (length === 0) {
          return localize("ui.enter.a.name");
        }
        if (length > 80) {
          return localize("ui.the.name.must.be.no.more.than.80.characters");
        }
        if (conductorRenameRefusal(false, value)) return localize("conductor.rename.reserved", CONDUCTOR_CHAT_TITLE);
        return undefined;
      }
    });
    if (title === undefined) {
      return;
    }

    const normalizedTitle = title.trim();
    managed.state = { ...managed.state, title: normalizedTitle };
    managed.panel.title = normalizedTitle;
    if (this.tabLoading(managed)) managed.runningTitle?.refresh();
    await this.post(managed.panel, { type: "chat.renamed", title: normalizedTitle });
    this.renameFlowChat(managed.state);
    this.rememberAgent(managed.state);
  }

  public async clearActiveConversation(): Promise<void> {
    const managed = this.findActivePanel();
    if (!managed) {
      await vscode.window.showInformationMessage(localize("ui.select.the.main.agent.chat.tab.to.clear.first"));
      return;
    }
    await this.transitionConversation(managed);
  }

  public dispose(): void {
    this.disposed = true;
    for (const timer of [...this.conductorRepairRetries.values(), ...this.conductorSwitches.values()]) clearTimeout(timer);
    if (this.docsAuditTimer) clearInterval(this.docsAuditTimer);
    this.conductor.dispose();
    this.userShell.dispose();
    this.sudoBroker.dispose();
    this.secretBroker.dispose();
    this.noteBroker.dispose();
    this.controlCenters?.dispose();
    this.providers.dispose();
    for (const managed of this.panels.values()) {
      managed.disposed = true;
      this.disposedPanels.add(managed.panel);
      if (managed.agentRefreshTimer) clearTimeout(managed.agentRefreshTimer);
      managed.lunaBot?.dispose();
      for (const subscription of managed.subscriptions) {
        subscription.dispose();
      }
      managed.panel.dispose();
    }
    this.panels.clear();
  }

  private tabIcon(name: string): vscode.Uri | { light: vscode.Uri; dark: vscode.Uri } {
    this.tabIconPreparation ??= prepareTabIcons(this.context.extensionUri, this.context.globalStorageUri).then(icons => {
      this.tabIcons = icons;
      for (const managed of this.panels.values()) {
        if (!managed.disposed && !this.tabLoading(managed)) managed.panel.iconPath = this.tabIcon(idleTabIcon(managed.state.role, managed.tabRole));
      }
    }).catch(() => undefined);
    return resolveTabIcon(this.tabIcons ?? { root: vscode.Uri.joinPath(this.context.extensionUri, "static", "images"), files: {} }, name);
  }

  private setTabRole(managed: ManagedPanel, role: "conductor" | "performer"): void {
    managed.tabRole = role;
    // A running tab keeps its loading frames; the idle icon follows the role once the run ends.
    if (!managed.disposed && !this.tabLoading(managed)) managed.panel.iconPath = this.tabIcon(idleTabIcon(managed.state.role, role));
  }

  private tabLoading(managed: ManagedPanel): boolean {
    if ((managed.state.role ?? "main") === "main" && managed.tabRole === "conductor") return Boolean(managed.semanticActiveRoles?.size);
    return shouldShowTabLoading(managed.controller?.running === true, managed.activeChildRuns);
  }

  private refreshTabLoading(managed: ManagedPanel): void {
    managed.runningTitle?.setRunning(this.tabLoading(managed));
  }

  private async attach(panel: vscode.WebviewPanel, state: ChatPanelState, runtimeClient?: AgentRuntimeClient): Promise<void> {
    state = this.restoreProjectBinding(state);
    const legacyState = state;
    state = {...state, agentSettingsVersion: 1, projectRoot: state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath};
    // The conductor's name is fixed: a saved or restored older name returns to it on every open.
    const conductor = this.isConductorChat(state);
    if (conductor && state.title !== CONDUCTOR_CHAT_TITLE) {
      hostLog.info("conductor.title.fixed", { panelId: state.panelId });
      state = { ...state, title: CONDUCTOR_CHAT_TITLE };
    } else if (!conductor && state.title === CONDUCTOR_CHAT_TITLE && state.projectRoot && (state.role ?? "main") === "main" &&
      this.flowRecords(state.projectRoot).some(chat => chat.chatId === state.panelId && chat.title === DEMOTED_CONDUCTOR_TITLE)) {
      // A demoted conductor's restored tab still carries the conductor's name.
      state = { ...state, title: DEMOTED_CONDUCTOR_TITLE };
    }
    await this.rememberProjectBinding(state);
    if (this.context.globalState) await ensureAgentPresets(this.context.globalState, this.context.workspaceState, state.panelId, this.agentSettingsFromState(state));
    panel.title = state.title;
    panel.iconPath = this.tabIcon(idleTabIcon(state.role, conductor ? "conductor" : "performer"));
    panel.webview.options = this.webviewOptions(state.panelId);

    const subscriptions: vscode.Disposable[] = [];
    const managed: ManagedPanel = {
      panel,
      state,
      tabRole: conductor ? "conductor" : "performer",
      runtimeClient,
      subscriptions,
      imageAttachments: new Map(),
      imageMutation: Promise.resolve(),
      chatSendPreparation: Promise.resolve()
    };
    managed.runningTitle = new RunningTitle(() => managed.state.title, (title, frame) => {
      panel.title = title;
      const icon = frame === undefined ? idleTabIcon(managed.state.role, managed.tabRole) : `loading-squares-${frame}.svg`;
      panel.iconPath = this.tabIcon(icon);
    });
    subscriptions.push(managed.runningTitle);
    subscriptions.push(new vscode.Disposable(() => {
      managed.disposed = true;
      this.disposedPanels.add(panel);
      managed.controller?.dispose();
      managed.semanticSessions?.dispose();
      managed.branchRefreshStarted = false;
      managed.themeReady = false;
      managed.themeRevision = (managed.themeRevision ?? 0) + 1;
      if (managed.themeTimer) clearTimeout(managed.themeTimer);
      if (managed.branchRefreshTimer) clearTimeout(managed.branchRefreshTimer);
    }));
    const codexHome = process.env.CODEX_HOME || join(homedir(), ".codex");
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(codexHome), "{config.toml,themes/*.tmTheme}")
    );
    const refreshTheme = () => {
      if (managed.themeTimer) clearTimeout(managed.themeTimer);
      managed.themeTimer = setTimeout(() => { void this.refreshTheme(managed); }, 150);
    };
    subscriptions.push(watcher, watcher.onDidChange(refreshTheme), watcher.onDidCreate(refreshTheme), watcher.onDidDelete(refreshTheme));
    // Restoration and startup can both pass their checks across the awaits above; the first bound tab keeps the chat.
    const duplicate = this.liveDuplicate(state, panel);
    if (duplicate) {
      for (const subscription of subscriptions) subscription.dispose();
      panel.dispose();
      return;
    }
    this.panels.set(state.panelId, managed);
    this.rememberChatTab(panel);
    if ((state.role ?? "main") === "main") void this.context.workspaceState?.update(LAST_CHAT_CLOSED_KEY, false);
    // The first chat of a project asks once how its docs/ tree joins Git.
    if ((state.role ?? "main") === "main" && state.projectRoot) {
      const projectRoot = state.projectRoot;
      void this.connectPanelRuntime(managed).then(connection => connection.available ? this.docsGitOffer.check(projectRoot, connection.client) : undefined)
        .catch(error => hostLog.warn("docsGit.offer.failed", { error: describeError(error) }));
    }
    if (!legacyState.projectRoot && state.projectRoot && state.agentId) {
      // Old snapshots belonged to the workspace's default project. Copy their
      // delivery cache into that binding without replacing newer acknowledgements.
      for (const prefix of ["agentFactory.background.", "agentFactory.workflowResults."]) {
        const legacy = this.context.workspaceState?.get<Record<string, unknown>>(prefix + state.agentId);
        if (legacy) await this.deliveries.persistTerminalDeliveries(this.deliveryStorageKey(prefix, state), legacy, () => !managed.disposed, true);
      }
    }
    await this.rememberAgent(state);
    this.renameFlowChat(state);
    if (panel.active) {
      this.activePanelId = state.panelId;
      this.updateConductorContext();
      if ((state.role ?? "main") === "main") void this.context.workspaceState?.update(LAST_CHAT_KEY, state.panelId);
    }

    subscriptions.push(
      panel.onDidDispose(() => {
        managed.disposed = true;
        if (managed.reservationTimer) clearTimeout(managed.reservationTimer);
        this.sudoBroker.cancelPanel(managed.state.panelId);
        this.userShell.stopOwner(managed.state.panelId);
        this.disposedPanels.add(panel);
        managed.lunaBot?.dispose();
        if (managed.agentRefreshTimer) clearTimeout(managed.agentRefreshTimer);
        const owner = this.panels.get(state.panelId) === managed;
        if (owner) this.panels.delete(state.panelId);
        if (owner && !this.disposed && (managed.state.role ?? "main") === "main" &&
          ![...this.panels.values()].some(other => !other.disposed && (other.state.role ?? "main") === "main")) {
          void this.context.workspaceState?.update(LAST_CHAT_CLOSED_KEY, true);
        }
        this.bots.broadcastCompanion();
        this.notifyAgents();
        if (this.activePanelId === state.panelId) {
          this.activePanelId = undefined;
        }
        for (const subscription of subscriptions) {
          subscription.dispose();
        }
      }),
      panel.onDidChangeViewState((event) => {
        if (event.webviewPanel.active) {
          this.rememberChatTab(panel);
          this.activePanelId = state.panelId;
          this.updateConductorContext();
          if ((managed.state.role ?? "main") === "main") void this.context.workspaceState?.update(LAST_CHAT_KEY, state.panelId);
          void this.refreshTheme(managed);
          // Keeps the chat title the desktop bot lists in step with renames.
          void this.desktopBot.sendConfig(managed);
        }
        if (event.webviewPanel.visible) this.scheduleAgentList(managed, true);
      }),
      panel.webview.onDidReceiveMessage(async (rawMessage: unknown) => {
        await this.dispatchMessage(managed, rawMessage);
      })
    );

    try {
      panel.webview.html = await this.templates.render(panel.webview, "chat.html", { initialRole: conductor ? "conductor" : "performer" });
    } catch (error) {
      if (this.panels.get(state.panelId) === managed) this.panels.delete(state.panelId);
      this.bots.broadcastCompanion();
      panel.webview.html = fallbackHtml(error);
    }
  }

  private async refreshTheme(managed: ManagedPanel): Promise<void> {
    if (!managed.themeReady) return;
    const revision = managed.themeRevision = (managed.themeRevision ?? 0) + 1;
    const selection = await readCliTheme();
    if (!managed.themeReady || revision !== managed.themeRevision) return;
    const signature = JSON.stringify(selection);
    if (signature === managed.themeSignature) return;
    managed.themeSignature = signature;
    await this.post(managed.panel, { type: "syntax.theme", selection });
  }

  private async refreshBranch(managed: ManagedPanel): Promise<void> {
    if (!managed.branchRefreshStarted) return;
    try {
      if (managed.panel.visible) {
        const branch = await readGitBranch(managed.worktree?.workingDirectory ?? managed.state?.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
        if (managed.branchRefreshStarted) {
          await this.post(managed.panel, { type: "branch.updated", branch });
        }
      }
    } finally {
      if (managed.branchRefreshStarted) {
        managed.branchRefreshTimer = setTimeout(() => { void this.refreshBranch(managed); }, 3_000);
      }
    }
  }

  private async ensureSudoBroker(managed: ManagedPanel): Promise<void> {
    if (this.context.extensionPath) {
      try { await this.noteBroker.start(join(this.context.extensionPath, "static", "note-read.py")); }
      catch (error) {
        await this.post(managed.panel, { type: "host.notice", level: "warning",
          text: localize("notes.access.failed", error instanceof Error ? error.message : String(error)) });
      }
    }
    if (!this.context.extensionPath || process.platform === "win32") return;
    try {
      await this.sudoBroker.start(join(this.context.extensionPath, "static", "sudo-request.py"));
    } catch (error) {
      await this.post(managed.panel, { type: "host.notice", level: "warning",
        text: localize("sudo.unavailable", error instanceof Error ? error.message : String(error)) });
    }
    // Secure values share the handoff lifetime: agents get key names and the helper, never values.
    try {
      await this.secretBroker.start(join(this.context.extensionPath, "static", "secret-run.py"));
    } catch (error) {
      await this.post(managed.panel, { type: "host.notice", level: "warning",
        text: localize("secureInput.unavailable", error instanceof Error ? error.message : String(error)) });
    }
  }

  /** Reports a failed chat request in the log and the chat instead of leaving an unhandled rejection. */
  /** Request tracking reads and navigates; acknowledging a delivered result is a UI record, never an execution. */
  private async revealTrackedRequest(projectRoot: string, request: Extract<RequestTrackingMessage, { type: "requests.reveal" }>): Promise<boolean> {
    const find = () => [...this.panels.values()].find(panel => !panel.disposed && panel.state.projectRoot === projectRoot && panel.state.panelId === request.chatId
      && !this.removedChat(panel.state) && !this.deletingPanels.has(panel.state.panelId));
    let target = find();
    if (!target) {
      const saved = this.savedAgents().map(state => this.restoreProjectBinding(state)).find(state => state.projectRoot === projectRoot && state.panelId === request.chatId);
      if (!saved || this.removedChat(saved) || this.deletingPanels.has(saved.panelId)) return false;
      await this.openSidebarAgent(saved);
      target = find();
    }
    if (!target) return false;
    target.requestReveal = request;
    target.panel.reveal(undefined, false);
    // Reopened chats restore their timeline before receiving the navigation request.
    if (target.composerReady) await this.post(target.panel, request);
    return true;
  }

  private async requestTracking(managed: ManagedPanel, message: RequestTrackingMessage): Promise<void> {
    const root = managed.state?.projectRoot;
    if (!root || managed.disposed || managed.state.role === "work") return;
    if (message.type === "requests.reveal.result") {
      if (message.chatId !== managed.state.panelId || message.messageId !== managed.requestReveal?.messageId) return;
      managed.requestReveal = undefined;
      if (!message.found) void vscode.window.showInformationMessage(localize("requests.chatClosed"));
      return;
    }
    const centers = this.controlCenterWindows();
    if (message.type === "requests.acknowledge") {
      // A chat confirms only its own requests.
      if (message.chatId === managed.state.panelId) centers.acknowledgeRequest(root, message.chatId, message.messageId);
      return;
    }
    if (message.type !== "requests.request") return;
    await this.post(managed.panel, { type: "requests.state", requests: centers.trackedRequests(root).filter(request => request.chatId === managed.state.panelId) });
    await centers.refreshRequests(root);
  }

  private async dispatchMessage(managed: ManagedPanel, rawMessage: unknown): Promise<void> {
    const started = Date.now();
    this.debugTap?.inbound(managed.state?.panelId, rawMessage);
    try {
      await this.handleMessage(managed, rawMessage);
      const durationMs = Date.now() - started;
      if (durationMs > 2_000) hostLog.warn("message.slow", { type: requestType(rawMessage), panelId: managed.state?.panelId, durationMs });
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      // Log the protocol operation only, never chat text, attachments or credentials.
      console.error("[Agent Factory] Chat request failed", { type: requestType(rawMessage), error: text });
      hostLog.error("message.failed", { type: requestType(rawMessage), panelId: managed.state?.panelId, agentId: managed.state?.agentId, error: describeError(error) });
      if (managed.disposed) return;
      try { await this.post(managed.panel, { type: "host.notice", level: "error", text }); }
      catch (notice) { console.error("[Agent Factory] Chat request failure could not be shown", { type: requestType(rawMessage), error: String(notice) }); }
    }
  }

  /** Initializes a loaded chat view; host.initialize is sent even when a preparation step fails. */
  private async initializeClient(managed: ManagedPanel, pendingMessageIds: readonly string[], pendingRequests: readonly ComposerRequest[] = [],
    unfinishedRuns: readonly { readonly agentId: string; readonly runId: string }[] = []): Promise<void> {
    // A failed step must not prevent host.initialize; the chat reports it afterwards.
    const runtimeErrors = new Set<string>();
    const runtimeError = (error: unknown) => { runtimeErrors.add(error instanceof Error ? error.message : String(error)); return undefined; };
    const guard = async <T>(step: () => Promise<T>): Promise<T | undefined> => {
      try { return await step(); } catch (error) { return runtimeError(error); }
    };
    await guard(() => this.ensureSudoBroker(managed));
    void this.deploy.detectDeploy(managed, true);
    managed.lunaBot?.cancelTalk();
    const pendingSudo = this.sudoBroker.challengeFor(managed.state.panelId);
    if (pendingSudo) await guard(() => this.post(managed.panel, pendingSudo));
    if (!managed.state.agentId) managed.executionMode ??= this.defaultExecutionMode();
    await guard(() => this.post(managed.panel, { type: "execution.updated", mode: managed.executionMode }));
    managed.themeReady = true;
    managed.themeSignature = undefined;
    await guard(() => this.refreshTheme(managed));
    const connection: RuntimeConnection = await this.connectPanelRuntime(managed)
      .catch(error => ({ available: false as const, diagnostic: error instanceof Error ? error.message : String(error) }));
    await guard(async () => {
      await ensureAgentPresets(this.context.globalState, this.context.workspaceState, managed.state.panelId, this.agentSettingsFromState(managed.state));
      await this.post(managed.panel, { type: "agent.defaults", settings: readAgentDefaults(this.context.globalState, this.context.workspaceState, managed.state.panelId) });
    });
    await guard(() => this.post(managed.panel, { type: "usage.accounts", accounts: this.usage.accountUsage() }));
    void this.usage.refreshAntigravityUsage();
    const selected = managed.state.capturedRun;
    if (selected) {
      const capturedRun = await this.restoreCapturedRun(selected, managed.state).catch(runtimeError);
      if (managed.state.capturedRun === selected) managed.state = { ...managed.state, capturedRun };
    }
    const capabilities = connection.available
      ? await connection.client.capabilities(managed.state.agentId, this.effectiveModel(managed)).catch(runtimeError) : undefined;
    this.bots.broadcastCompanion();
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
    const restored = Object.values(this.chatOutbox(managed)?.entries() ?? {}).filter(entry =>
      !["accepted", "removed"].includes(entry.phase) &&
      (!entry.scope?.agentId || entry.scope.agentId === managed.state.agentId) &&
      (!entry.scope?.conversationId || entry.scope.conversationId === managed.state.conversationId));
    if (restored.length) await guard(() => this.post(managed.panel, { type: "chat.restored", requests: restored.map(entry => entry.request) }));
    await guard(() => this.reconcileChatRequests(managed, [...new Set([...pendingMessageIds, ...restored.map(entry => entry.request.id)])], false, pendingRequests));
    if (managed.state.agentId && !managed.executionMode) {
      await guard(() => this.post(managed.panel, { type: "execution.updated", mode: capabilities?.executionMode }));
    }
    await this.post(managed.panel, {
      type: "host.initialize",
      agentSettingsVersion: 1,
      capturedRun: managed.state.capturedRun,
      agentId: managed.state.agentId,
      panelId: managed.state.panelId,
      title: managed.state.title,
      role: managed.state.role ?? "main",
      conductorChat: this.isConductorChat(managed.state),
      verifiedWorkRunId: managed.state.verifiedWorkRunId,
      projectName: workspaceName(),
      runtimeAvailable: connection.available,
      capabilities,
      workIsolation: this.workIsolation(),
      sessionWorkIsolation: this.sessionWorkIsolation(),
      generalSettings: this.generalSettings(),
      docsAuditInterval: this.docsAudit().interval ?? "off",
      docsAuditSchedule: this.docsAudit(),
      running: managed.controller?.running ?? Boolean(managed.state.agentId && connection.available),
      statusItems: this.statusItems(),
      performerStatusItems: this.performerStatusItems(),
      botsEnabled: this.bots.botsEnabled(),
      botsAvailable: true,
      companionAvailable: this.bots.botCharacter() === "lumi",
      localCompanionAvailable, botCharacter: this.bots.botCharacter(),
      botModel: this.bots.botModel(), botDefaultPrompt: BOT_DEFAULT_PROMPTS[this.bots.botCharacter()], botPrompt: resolveBotPrompt(this.bots.botCharacter(), this.bots.botPrompt()),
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
    if ((managed.state.role ?? "main") === "main" && connection.available) {
      this.ensureDocsAuditTimer();
      await guard(() => this.offerDocsAudit());
    }
    if (!connection.available) {
      await this.post(managed.panel, {
        type: "host.notice",
        level: "error",
        text: connection.diagnostic
      });
    }
    for (const text of runtimeErrors) await this.post(managed.panel, { type: "host.notice", level: "error", text });
    runtimeErrors.clear();
    try {
      await guard(() => this.providers.sendModelList(managed));
      if (managed.state.agentId) await this.post(managed.panel, { type: "session.bound", agentId: managed.state.agentId });
      if (managed.state.agentId && connection.available) {
        // A history failure must not leave the active run unchecked.
        await guard(() => this.restoreConversationHistory(managed, connection.client));
        await this.ensureController(managed);
        managed.controller?.replayPresentation();
        try {
          await managed.controller?.reconnect();
          // Answers the chat still showed unfinished may have ended while the host was away.
          if (unfinishedRuns.length) await managed.controller?.reconcileRuns(unfinishedRuns);
        }
        catch (error) {
          await this.post(managed.panel, { type: "host.notice", level: "error", text: localize("ui.unable.to.check.the.active.run.0", error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error)) });
        }
      }
      await guard(() => this.refreshWorktree(managed));
      managed.composerReady = true;
      if (managed.requestReveal) await this.post(managed.panel, managed.requestReveal);
      if (this.roomRequests.delete(managed)) await this.post(managed.panel, { type: "owners.room.show" });
      for (const text of managed.composerReferences?.splice(0) ?? []) await this.post(managed.panel, { type: "composer.reference", text });
      if (managed.initialPrompt) { await this.post(managed.panel, { type: "composer.prefill", text: managed.initialPrompt }); managed.initialPrompt = undefined; }
    } finally {
      this.scheduleAgentList(managed, true);
      if (!managed.branchRefreshStarted) {
        managed.branchRefreshStarted = true;
        void this.refreshBranch(managed);
      }
    }
    for (const text of runtimeErrors) await this.post(managed.panel, { type: "host.notice", level: "error", text });
  }

  private async handleMessage(managed: ManagedPanel, rawMessage: unknown): Promise<void> {
    const message = parseClientMessage(rawMessage);
    if (message) {
      // Operation names and identifiers only; the chat text and attachments stay out of the log.
      hostLog.debug("message.received", { type: message.type, panelId: managed.state?.panelId, agentId: managed.state?.agentId,
        ...("id" in message && typeof message.id === "string" ? { messageId: message.id } : {}) });
    }
    if (message && (managed.disposed || (managed.state && (this.removedChat(managed.state) || this.deletingPanels.has(managed.state.panelId))))) {
      hostLog.warn("message.ignored", { type: message.type, panelId: managed.state?.panelId, reason: managed.disposed ? "panel-disposed" : "chat-removed" });
      if (message.type === "chat.send") await this.post(managed.panel, { type: "chat.rejected", id: message.id });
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
        await this.post(managed.panel, { type: "chat.status.failed" });
        return;
      }
      // A rejected upload must release its pending composer chip, or sending stays blocked.
      if ((type === "attachments.createImage" || type === "attachments.createFile")
          && typeof rawMessage === "object" && rawMessage !== null && "id" in rawMessage && typeof rawMessage.id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(rawMessage.id)) {
        await this.post(managed.panel, { type: "attachment.rejected", id: rawMessage.id });
      }
      await this.post(managed.panel, {
        type: "host.notice",
        level: "error",
        text: localize("ui.received.an.invalid.message.from.the.chat.view")
      });
      return;
    }

    switch (message.type) {
      case "worktree.repositories": {
        const connection = await this.connectPanelRuntime(managed);
        try {
          const repositories = connection.available ? await connection.client.worktreeRepositories?.() ?? [] : [];
          await this.post(managed.panel, { type: "worktree.repositories", repositories });
        } catch (error) { await this.post(managed.panel, { type: "host.notice", level: "error", text: String(error) }); }
        return;
      }
      case "worktree.refresh":
        await this.refreshWorktree(managed);
        return;
      case "deploy.detect":
      case "deploy.run":
      case "deploy.token":
        await this.deploy.handleMessage(managed, message);
        return;
      case "worktree.create":
      case "worktree.merge": {
        if (managed.sessionTransition) return;
        const transition = this.changeWorktree(managed, message.type === "worktree.create" ? "create" : "merge", message.type === "worktree.create" ? message : undefined);
        managed.sessionTransition = transition;
        try { await transition; }
        finally { if (managed.sessionTransition === transition) managed.sessionTransition = undefined; }
        return;
      }
      case "chat.status":
        try { await this.reconcileChatRequests(managed, message.ids, message.retry, message.pendingRequests); }
        catch (error) {
          hostLog.warn("queue.status.failed", { panelId: managed.state?.panelId, error: describeError(error) });
          await this.post(managed.panel, { type: "chat.status.failed" });
        }
        return;
      case "debug.report":
        if (managed.state?.panelId) this.debugTap?.report(managed.state.panelId, message);
        return;
      case "client.log":
        hostLog.child("webview")[message.level](message.event, { panelId: managed.state?.panelId, agentId: managed.state?.agentId, detail: message.detail });
        return;
      case "client.ready": {
        hostDialogs.register(managed.panel);
        // A reloaded chat marks its running shell blocks as interrupted; their commands end with them.
        if (managed.state?.panelId) this.userShell.stopOwner(managed.state.panelId);
        // Share the per-panel order with chat.send so a reload cannot interleave
        // with an earlier send or reset the conversation boundary under a later one.
        const ready = (managed.chatSendPreparation ?? Promise.resolve()).then(() => this.initializeClient(managed, message.pendingMessageIds ?? [], message.pendingRequests, message.unfinishedRuns));
        managed.chatSendPreparation = ready.then(() => undefined, () => undefined);
        await ready;
        await this.conductor.syncConductorQueue(managed);
        await this.desktopBot.sendConfig(managed);
        this.postSessions(managed, true);
        managed.reservationsSignature = undefined;
        this.watchReservations(managed);
        return;
      }
      case "conductor.resync":
      case "conductor.control":
        await this.conductor.handleMessage(managed, message);
        return;
      case "message.copy":
        await vscode.env.clipboard.writeText(message.text);
        return;
      case "shell.run":
        this.runUserShell(managed, message.id, message.command);
        return;
      case "shell.stop":
        if (managed.state?.panelId) this.userShell.stop(managed.state.panelId, message.id);
        return;
      case "chat.fork":
        await this.forkChat(managed, message.runId, message.agentId);
        return;
      case "requests.request":
      case "requests.acknowledge":
      case "requests.reveal":
      case "requests.reveal.result":
        await this.requestTracking(managed, message);
        return;
      case "reference.copy":
        await vscode.env.clipboard.writeText(message.id);
        return;
      case "image.displayed":
        managed.controller?.imageDisplayed(message.runId, message.imageId, message.digest, message.displayed);
        return;
      case "image.resolve":
        await this.post(managed.panel, { type: "image.resolved", href: message.href, src: await readMarkdownImage(message.href, [...(managed.worktree ? [managed.worktree.workingDirectory] : []), ...(vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath)]) });
        return;
      case "link.open":
        await this.openLink(managed, message.href);
        return;
      case "execution.select":
        await this.selectExecutionMode(managed, message.mode);
        return;
      case "sudo.reply":
        this.sudoBroker.respond(managed.state.panelId, message);
        return;
      case "secret.list":
        await this.post(managed.panel, { type: "secret.entries", entries: this.secretBroker.entries() });
        return;
      case "host.dialog.result":
        hostDialogs.respond(message.id, message.confirmed);
        return;
      case "chat.send": {
        // A message from the user starts a new chain of owners starting owners.
        if (this.ownersRoom(managed)) (managed.ownerWaker ??= new OwnerMentionWaker(new Date().toISOString())).humanMessage();
        if (message.secureInput) {
          try { await this.rememberSecureInput(managed, message.id); }
          catch {
            await this.post(managed.panel, { type: "chat.rejected", id: message.id, retryable: true });
            return;
          }
        }
        if (message.execution.docsAudit && !await this.recordDocsAudit(managed, message.id)) {
          await this.post(managed.panel, { type: "chat.rejected", id: message.id });
          return;
        }
        // A "@전체" copy reaches an owner in a turn between its tool calls; an idle owner starts with it below.
        if (message.execution.everyone && await this.deliverEveryoneMention(managed, message)) return;
        if (!message.execution.editRunId && !message.execution.docsAudit && !message.execution.intentAnswer && !message.execution.documentContext && this.conductor.conductorQueueEnabled() && conductorQueueIngress(message.execution)) {
          // Conductor-mode messages enter the conductor queue: durable acceptance first, routing and answers follow on the feed.
          // Direct, workflow and Goal messages keep the existing Main session below.
          try { await this.conductor.sendConductorMessage(managed, message); }
          catch (error) {
            await this.post(managed.panel, { type: "chat.rejected", id: message.id });
            await this.post(managed.panel, { type: "host.notice", level: "error", text: error instanceof Error ? error.message : String(error) });
          }
          return;
        }
        // Reserve identity before any asynchronous preparation or status snapshot.
        const previous = managed.startedMessages?.find(item => item.id === message.id);
        if (previous) { await this.post(managed.panel, previous); return; }
        if (managed.pendingMessageIds?.has(message.id)) {
          await this.post(managed.panel, { type: "chat.pending", id: message.id });
          return;
        }
        const saved = this.chatOutbox(managed)?.get(message.id);
        if (saved && !["failed", "removed"].includes(saved.phase)) {
          await this.reconcileChatRequests(managed, [message.id]);
          return;
        }
        (managed.pendingMessageIds ??= new Set()).add(message.id);
        const executionMode = managed.executionMode ?? this.defaultExecutionMode();
        const executionModeExplicit = managed.executionModeExplicit || !managed.state.agentId;
        // Serialize the whole preparation, preserving arrival order even when probes differ in latency.
        const sendPreparation = (managed.chatSendPreparation ?? Promise.resolve()).then(async () => {
          await this.refreshWorktree(managed);
          await this.chatOutbox(managed)?.enqueue({ ...message, execution: { ...message.execution,
            workIsolation: message.execution.workIsolation ?? this.workIsolation() } }, executionMode, Boolean(executionModeExplicit),
          { agentId: managed.state.agentId, conversationId: managed.state.conversationId });
          if (managed.worktree?.worktree?.workUnit && managed.worktree.worktree.phase === "merged") {
            throw new Error(localize("unit.archived"));
          }
          await this.warnDirectBranch(managed);
          await this.ensureSudoBroker(managed);
          await this.sendChat(managed, message.text, message.attachments, this.chatOutbox(managed)?.get(message.id)?.request.execution ?? message.execution, message.id, executionMode, executionModeExplicit);
        });
        managed.chatSendPreparation = sendPreparation.then(() => undefined, () => undefined);
        try {
          await sendPreparation;
        } catch (error) {
          managed.pendingMessageIds?.delete(message.id);
          if (message.execution.docsAudit && managed.state.projectRoot) await this.failDocsAudit(managed.state.projectRoot, message.id);
          await this.chatOutbox(managed)?.fail(message.id).catch(() => undefined);
          await this.post(managed.panel, { type: "chat.rejected", id: message.id, retryable: true });
          await this.post(managed.panel, { type: "host.notice", level: "error", text: error instanceof Error ? error.message : String(error) });
          await this.post(managed.panel, { type: "run.state", running: managed.controller?.running === true });
          await this.post(managed.panel, { type: "queue.updated", count: managed.controller?.queueLength ?? 0 });
        }
        return;
      }
      case "decision.approve":
        if (!managed.controller?.approveDecision(message.runId, {
          ...((managed.state.role ?? "main") === "main" && (!managed.state.agentId || managed.executionModeExplicit) ? { executionMode: managed.executionMode ?? this.defaultExecutionMode() } : {}),
          ...(managed.state.verifiedWorkRunId ? { verifiedWorkRunId: managed.state.verifiedWorkRunId } : {})
        }, message.language)) {
          await this.post(managed.panel, { type: "decision.pending", runId: null });
          await this.post(managed.panel, { type: "host.notice", level: "warning", text: localize("ui.this.request.has.already.been.answered.or.has.expired.reply.directly.in.the.current.conversation") });
        }
        return;
      case "agent.preset.field": {
        try {
          await updateAgentPresetField(this.context.globalState, this.context.workspaceState, managed.state.panelId, message.scope, message.name, message.role, message.field, message.value);
          await this.post(managed.panel, {type: "agent.preset.field.result"});
          for (const panel of this.configurationPanels()) await this.refreshAgentDefaults(panel);
        } catch (cause) {
          await this.post(managed.panel, {type: "agent.preset.field.result", error: cause instanceof Error ? cause.message : String(cause)});
          await this.refreshAgentDefaults(managed);
        }
        return;
      }
      case "agent.preset.fast": {
        try {
          await updateAgentPresetFastMode(this.context.globalState, this.context.workspaceState, managed.state.panelId, message.scope, message.name, message.role, message.model, message.value);
          await this.post(managed.panel, {type: "agent.preset.field.result"});
          for (const panel of this.configurationPanels()) await this.refreshAgentDefaults(panel);
        } catch (cause) {
          await this.post(managed.panel, {type: "agent.preset.field.result", error: cause instanceof Error ? cause.message : String(cause)});
          await this.refreshAgentDefaults(managed);
        }
        return;
      }
      case "agent.preset": {
        let error: string | undefined;
        let settings: AgentDefaults | undefined;
        const copyToChat = message.action === "copy" || (message.action === "apply" && message.scope === "chat");
        try {
          if (message.action === "save" && !readAgentDefaults(this.context.globalState).presets?.some(set => set.name === message.sourceName)) {
            throw new Error(localize("preset.missing"));
          }
          settings = await useAgentPreset(this.context.globalState, this.context.workspaceState, managed.state.panelId, message.action, message.scope, message.name, this.agentSettingsFromState(managed.state), message.newName, message.action === "save" ? message.sourceName : undefined);
          if (settings && copyToChat) {
            // Copying writes nothing, so the copied values are checked before the chat takes them. A provider-bound
            // chat accepts any set that keeps its own model's provider (Human report 2026-10-17).
            const preset = readAgentDefaults(this.context.globalState, this.context.workspaceState, managed.state.panelId).presets?.find(item => item.name === message.name);
            if (preset?.id === MAESTRO_SET_ID) settings = await this.maestroForChat(managed, settings);
            await this.assertAgentSettingsCompatible(managed, settings);
            managed.state = this.applyAgentSettings(managed.state, settings, "global", message.name);
            await this.rememberAgent(managed.state);
          } else if (message.action === "rename" && managed.state.agentSettingsScope === message.scope && managed.state.agentSettingsSet === message.name) {
            managed.state = {...managed.state, agentSettingsSet: message.newName};
            await this.rememberAgent(managed.state);
          }
        } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
        finally {
          await this.post(managed.panel, {type: "agent.preset.result", scope: copyToChat ? "global" : message.scope, name: message.action === "rename" && message.newName ? message.newName : message.name, ...(settings && copyToChat && !error ? {settings} : {}), ...(error ? {error} : {})});
          for (const panel of this.configurationPanels()) await this.refreshAgentDefaults(panel);
        }
        return;
      }
      case "agent.defaults.save":
      case "agent.defaults.fast":
        // Retired scope editors must not mutate the single set library.
        await this.refreshAgentDefaults(managed);
        throw new Error(localize("preset.scope.retired"));
      case "general.set":
        await this.updateGeneralSetting(managed, message.key, message.value);
        return;
      case "docsAudit.set": {
        const schedule = parseDocsAuditSchedule(message)!;
        // Enabling starts the first period now. Calendar schedules begin at their next occurrence.
        await this.writeDocsAudit(() => this.context.workspaceState?.update(DOCS_AUDIT_KEY, { ...schedule, ...(schedule.interval === "off" ? {} : { lastRunAt: Date.now() }) }));
        this.docsAuditOfferedTo = undefined;
        this.docsAuditOfferedAt = 0;
        for (const panel of this.panels.values()) {
          if (panel !== managed && !panel.disposed) await this.post(panel.panel, { ...schedule, type: "docsAudit.updated" });
        }
        return;
      }
      case "docsAudit.started":
        await this.recordDocsAudit(managed, message.messageId);
        return;
      case "chat.role":
        this.setTabRole(managed, this.isConductorChat(managed.state) ? "conductor" : "performer");
        return;
      case "workIsolation.set":
        if (message.agentId) {
          await this.context.workspaceState?.update(SESSION_WORK_ISOLATION_KEY, { ...this.sessionWorkIsolation(), [message.agentId]: message.value });
        } else await this.context.workspaceState?.update(WORK_ISOLATION_KEY, message.value);
        for (const panel of this.panels.values()) {
          if (panel !== managed && !panel.disposed) {
            await this.post(panel.panel, { type: "workIsolation.updated", value: message.value, ...(message.agentId ? { agentId: message.agentId } : {}) });
          }
        }
        return;
      case "composer.settings": {
        const locked = managed.state.agentSettingsScope === "global" && message.agentSettingsScope === "global";
        try {
          // The composer saves the Conductor model with every message, but a direct message runs on the performer
          // model and a message on another provider goes to that provider's session (sendOnProvider). A provider lock
          // here rejected every save of a chat whose Conductor and performer providers differ, posting the notice on
          // each message (observed 2026-11-05), so composer saves skip the provider check.
          await this.assertAgentSettingsCompatible(managed, {
            [managed.state.role ?? "main"]: { model: message.model, reasoningEffort: message.reasoning }
          }, false);
        } catch (cause) {
          await this.post(managed.panel, { type: "host.notice", level: "error", text: cause instanceof Error ? cause.message : String(cause) });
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
        await this.saveComposerPreferences(managed.state);
        await this.rememberAgent(managed.state);
        {
          const selectedModel = this.effectiveModel(managed);
          const connection = await this.connectPanelRuntime(managed);
          if (connection.available) {
            const capabilities = await connection.client.capabilities(managed.state.agentId, selectedModel).catch(() => undefined);
            if (capabilities && !managed.disposed && this.effectiveModel(managed) === selectedModel) {
              await this.post(managed.panel, { type: "capabilities.updated", capabilities });
            }
          }
        }
        return;
      }
      case "goal.control":
        if ((managed.state.role ?? "main") !== "main") return;
        await this.ensureController(managed);
        void managed.controller?.controlGoal(message.action);
        return;
      case "queue.remove":
        await this.withdrawQueued(managed, message);
        return;
      case "session.migrate":
        // A conductor chat's composer chooses the Conductor only; its owners move only by their own model menu.
        if (this.flowSessionRole(managed.state) === "conductor") { hostLog.info("session.migrate.ignored", { panelId: managed.state.panelId, reason: "conductor-composer" }); return; }
        await this.migrateNow(managed, message.model, message.reasoningEffort);
        return;
      case "queue.resume":
        if (managed.queueResumeInFlight) return;
        managed.queueResumeInFlight = true;
        try {
          if (!managed.controller) throw new Error("Chat controller is unavailable");
          await managed.controller.reconnect();
        } catch (error) {
          console.error("[Agent Factory] Queue resume failed", error);
          hostLog.error("queue.resume.failed", { panelId: managed.state.panelId, error: describeError(error) });
          await this.post(managed.panel, { type: "host.notice", level: "error", text: localize("ui.queue.resume.failed") });
        } finally {
          managed.queueResumeInFlight = false;
        }
        return;
      case "queue.answer":
        if (!managed.controller?.answerDecisionWithQueued()) {
          await this.post(managed.panel, { type: "host.notice", level: "warning", text: localize("ui.queue.answer.unavailable") });
        }
        return;
      case "run.cancel":
        if (!managed.controller) {
          await this.post(managed.panel, { type: "run.state", running: false });
        } else {
          await managed.controller.cancel();
        }
        return;
      case "conversation.clear": {
        // A conductor chat resets one owner at a time from the owner window (Human 2026-11-15, message fcda0521); an
        // older screen's whole-chat reset would end every owner's conversation.
        if (this.flowSessionRole(managed.state) === "conductor") {
          await this.post(managed.panel, { type: "host.notice", level: "warning", text: localize("conversation.clear.conductor") });
          return;
        }
        await this.transitionConversation(managed);
        return;
      }
      case "sessions.request":
        await this.sendSessionList(managed);
        return;
      case "models.request":
        await this.providers.sendModelList(managed);
        return;
      case "testing.request":
        await this.testEnvironment.handleMessage(managed, message);
        return;
      case "usage.refresh":
        await this.usage.refreshAntigravityUsage();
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
        await this.providers.handleMessage(managed, message);
        return;
      case "task.delete": {
        const mainAgentId = message.mainAgentId || managed.state.agentId;
        if (!mainAgentId || (managed.state.role ?? "main") !== "main") return;
        const ownerState = managed.state;
        const current = () => !managed.disposed && !managed.sessionTransition && managed.state.agentId === ownerState.agentId &&
          managed.state.conversationId === ownerState.conversationId && this.sameProject(managed.state, ownerState);
        const key = this.agentIdentity({ ...ownerState, agentId: mainAgentId }) + "/" + message.workflowId + "/" + message.taskId;
        if (this.taskDeletesPending.has(key)) return;
        this.taskDeletesPending.add(key);
        try {
          const connection = await this.connectPanelRuntime(managed);
          if (!current()) return;
          if (!connection.available || !connection.client.deleteTask) throw new Error("Task history deletion is unavailable in this runtime");
          // Project history uses the recorded owner, checked again against fresh
          // runtime data. The screen cannot select an arbitrary Main session.
          if (mainAgentId !== managed.state.agentId) {
            const entry = (await connection.client.listProjectTasks?.())?.find(entry => entry.id === message.workflowId && entry.mainAgentId === mainAgentId);
            if (!entry?.tasks.some(task => task.id === message.taskId)) throw new Error("Task does not belong to the selected project history");
          }
          if (!current()) return;
          await connection.client.deleteTask(mainAgentId, message.workflowId, message.taskId);
          this.invalidateProjectHistory(ownerState);
          this.agentRefreshes.delete(connection.client);
          for (const panel of this.panels.values()) {
            if (panel.disposed || !this.sameProject(panel.state, ownerState) ||
                (!ownerState.projectRoot && !panel.state.projectRoot && panel.runtimeClient && panel.runtimeClient !== connection.client)) continue;
            await this.post(panel.panel, { type: "task.delete.result", mainAgentId, workflowId: message.workflowId, taskId: message.taskId });
            if (!panel.disposed && panel.state.agentId === mainAgentId) void this.sendAgentList(panel);
          }
        } catch (error) {
          if (!current()) return;
          await this.post(managed.panel, { type: "task.delete.result", mainAgentId, workflowId: message.workflowId, taskId: message.taskId, error: String(error) });
          await this.post(managed.panel, { type: "host.notice", level: "error", text: String(error) });
        } finally { this.taskDeletesPending.delete(key); }
        return;
      }
      case "task.stop": {
        if (!managed.state.agentId || (managed.state.role ?? "main") !== "main") return;
        const agentId = managed.state.agentId, conversationId = managed.state.conversationId;
        const revision = this.historyRevision(managed.state), projectRoot = managed.state.projectRoot;
        const current = () => !managed.disposed && !managed.sessionTransition && managed.state.agentId === agentId &&
          managed.state.conversationId === conversationId && managed.state.projectRoot === projectRoot && revision === this.historyRevision(managed.state);
        const key = this.agentIdentity(managed.state) + "/" + message.workflowId + "/" + message.taskId;
        if (this.taskStopsPending.has(key)) return;
        this.taskStopsPending.add(key);
        try {
          const connection = await this.connectPanelRuntime(managed);
          if (!current()) return;
          if (!connection.available || !connection.client.stopTask) throw new Error("Task stop is unavailable in this runtime");
          const snapshot = await connection.client.stopTask(agentId, message);
          if (!current()) return;
          const agents = await this.chatChildSessions(connection.client, agentId);
          if (!current()) return;
          await this.post(managed.panel, { type: "agents.list", agents,
            ...(snapshot ? { workflows: [snapshot] } : {}) });
          if (!current()) return;
          await this.post(managed.panel, { type: "task.stop.result", workflowId: message.workflowId, taskId: message.taskId });
        } catch (error) {
          if (!current()) return;
          await this.post(managed.panel, { type: "task.stop.result", workflowId: message.workflowId, taskId: message.taskId, error: String(error) });
        } finally { this.taskStopsPending.delete(key); }
        return;
      }
      // These actions share one asynchronous conversation boundary and replay guard.
      case "workflow.close":
      case "workflow.answer":
      case "workflow.decision": {
        // Reaches the runtime only from a Human's click in this Main chat; no Agent output produces this message.
        if (!managed.state.agentId || (managed.state.role ?? "main") !== "main") return;
        const agentId = managed.state.agentId, conversationId = managed.state.conversationId;
        const revision = this.historyRevision(managed.state), projectRoot = managed.state.projectRoot;
        const current = () => !managed.disposed && !managed.sessionTransition && managed.state.agentId === agentId &&
          managed.state.conversationId === conversationId && managed.state.projectRoot === projectRoot && revision === this.historyRevision(managed.state);
        const key = JSON.stringify([this.agentIdentity(managed.state), message]);
        if (this.workflowActionsPending.has(key)) return;
        this.workflowActionsPending.add(key);
        try {
          const connection = await this.connectPanelRuntime(managed);
          if (!current()) return;
          let snapshot: Record<string, unknown>;
          if (message.type === "workflow.close") {
            if (!connection.available || !connection.client.closeWorkflow) throw new Error("Workflow closure is unavailable in this runtime");
            snapshot = await connection.client.closeWorkflow(agentId, message.workAgentId, message.loopId);
          } else if (message.type === "workflow.answer") {
            if (!connection.available || !connection.client.answerWorkflow) throw new Error("Workflow answers are unavailable in this runtime");
            snapshot = await connection.client.answerWorkflow(agentId, message.workAgentId, message.loopId, message.decisionId, message.questionHash, message.answer);
          } else {
            if (!connection.available || !connection.client.decideRevisionLimit) throw new Error("Revision-limit decisions are unavailable in this runtime");
            snapshot = await connection.client.decideRevisionLimit(agentId, message.workAgentId, message.loopId, message.decision);
          }
          if (!current()) return;
          const agents = await this.chatChildSessions(connection.client, agentId);
          if (!current()) return;
          await this.post(managed.panel, { type: "agents.list", agents, workflows: [snapshot] });
        } catch (error) {
          if (!current()) return;
          await this.post(managed.panel, { type: "host.notice", level: "error", text: String(error) });
        } finally { this.workflowActionsPending.delete(key); }
        return;
      }
      case "contract.open": {
        const roots = contractRoots(managed.worktree?.workingDirectory, managed.state.projectRoot);
        const root = roots.find(candidate => existsSync(join(candidate, "docs", "progress", message.id))) ?? roots[0];
        if (!root) return;
        try { await openContractPanel(this.context.extensionUri, root, message.id, async () => {
          const connection = await this.connectPanelRuntime(managed);
          if (!connection.available || !managed.state.agentId) throw new Error("Runtime unavailable; execution status could not be refreshed");
          return (await this.sharedAgentRefresh(connection.client, managed.state.agentId)).workflows ?? [];
        }, async agentId => {
          if (agentId === managed.state.agentId) await this.openSidebarAgent(managed.state);
          else await this.openChildAgent(managed, agentId);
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
          await this.post(managed.panel, { type: "contracts.list", contracts });
        } catch (error) {
          await this.post(managed.panel, { type: "contracts.list", contracts: [], error: String(error) });
        }
        return;
      }
      case "control.logs.open": {
        const root = managed.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (!root) throw new Error(localize("ui.no.workspace"));
        const { type: _type, ...selection } = message;
        await this.controlCenterWindows().showLogs(root, selection);
        return;
      }
      case "control.home.settings": {
        const root = managed.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (root) await this.controlCenterWindows().showSettings(root, message.section);
        return;
      }
      case "control.view.open": {
        if (message.view === "secrets") { await this.openSecretManager(message.section); return; }
        // A chat may open one control-center screen as its own editor for the chat's project.
        const root = managed.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (!root) throw new Error(localize("ui.no.workspace"));
        await this.controlCenterWindows().open(root, undefined, message.view);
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
      case "control.center.open": {
        if (message.view === "flow") {
          const root = managed.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
          if (!root) throw new Error(localize("ui.no.workspace"));
          await this.controlCenterWindows().showFlow(root, managed.state.panelId, message.messageId);
          return;
        }
        if (message.view === "notes") {
          const root = managed.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
          if (!root) throw new Error(localize("ui.no.workspace"));
          await this.controlCenterWindows().showNotes(root, { sourceChatId: managed.state.panelId, chatTitle: managed.state.title, draft: message.draft });
          return;
        }
        const selection = message.workflowId && message.taskId ? { workflowId: message.workflowId, taskId: message.taskId } : undefined;
        await this.openControlCenter(managed.state, selection);
        return;
      }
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
      case "project.task.open": {
        const root = managed.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (!root) throw new Error(localize("ui.no.workspace"));
        await this.openProjectTask(root, message);
        return;
      }
      case "project.tasks.request": {
        const historyRevision = this.historyRevision(managed.state), projectRoot = managed.state.projectRoot;
        try {
          const connection = await this.connectPanelRuntime(managed);
          if (!connection.available) throw new Error(connection.diagnostic);
          const entries = await connection.client.listProjectTasks?.() ?? [];
          if (managed.disposed || managed.state.projectRoot !== projectRoot || historyRevision !== this.historyRevision(managed.state)) return;
          await this.post(managed.panel, { type: "project.tasks", entries });
        } catch (error) {
          if (managed.disposed || managed.state.projectRoot !== projectRoot || historyRevision !== this.historyRevision(managed.state)) return;
          await this.post(managed.panel, { type: "project.tasks", entries: [], error: String(error) });
        }
        return;
      }
      case "conversations.request":
      case "conversation.read": {
        const agentId = managed.state.agentId;
        try {
          if (!agentId) {
            if (message.type === "conversations.request") await this.post(managed.panel, { type: "conversations.list", conversations: [] });
            return;
          }
          const connection = await this.connectPanelRuntime(managed);
          if (!connection.available) throw new Error(connection.diagnostic);
          if (message.type === "conversations.request") {
            if (!connection.client.conversations) throw new Error("Conversation history is unavailable.");
            const conversations = await connection.client.conversations(agentId);
            if (managed.state.agentId === agentId) await this.post(managed.panel, { type: "conversations.list", conversations });
          } else {
            if (!connection.client.history) throw new Error("Conversation history is unavailable.");
            const history = await connection.client.history(agentId, { limit: 50, conversationId: message.conversationId, before: message.before });
            if (managed.state.agentId === agentId) await this.post(managed.panel, { type: "conversation.read.result", requestId: message.requestId, history });
          }
        } catch (error) {
          if (managed.state.agentId !== agentId) return;
          const detail = error instanceof Error ? error.message : String(error);
          await this.post(managed.panel, message.type === "conversations.request"
            ? { type: "conversations.list", conversations: [], error: detail }
            : { type: "conversation.read.result", requestId: message.requestId, error: detail });
        }
        return;
      }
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
        const store = this.promptShortcuts();
        try {
          // A save or delete reaches every other open chat and the Variables window through the store's change event.
          if (message.type === "promptShortcuts.save") await store.save(message.shortcut);
          else if (message.type === "promptShortcuts.delete") await store.delete(message.id, message.revision);
          const shortcuts = await store.list();
          await this.post(managed.panel, { type: "promptShortcuts.result" as const, shortcuts, ...(message.type !== "promptShortcuts.list" ? { action: message.type === "promptShortcuts.save" ? "save" as const : "delete" as const, id: message.type === "promptShortcuts.save" ? message.shortcut.id : message.id } : {}) });
        } catch (error) {
          await this.post(managed.panel, { type: "promptShortcuts.result", shortcuts: await store.list(), action: message.type === "promptShortcuts.delete" ? "delete" : message.type === "promptShortcuts.save" ? "save" : undefined,
            ...(message.type === "promptShortcuts.save" ? { id: message.shortcut.id } : message.type === "promptShortcuts.delete" ? { id: message.id } : {}),
            error: error instanceof Error ? error.message : String(error), ...(error instanceof PromptShortcutError ? { code: error.code } : {}) });
        }
        return;
      }
      case "owners.room.request":
        await this.postOwnersRoom(managed);
        return;
      case "owners.reservation.cancel": {
        const room = this.ownersRoom(managed);
        const connection = room ? await this.connectPanelRuntime(managed) : undefined;
        if (!room || !connection?.available || !connection.client.teamReservationClose) throw new Error(localize("ownerRoom.unavailable"));
        await connection.client.teamReservationClose(room, message.id, "cancelled");
        managed.reservationsSignature = undefined;
        await this.checkReservations(managed);
        return;
      }
      case "owners.room.post": {
        // A message that mentions several owners is the user's own post in the owners' room, so the owners answer there.
        const room = this.ownersRoom(managed);
        const connection = room ? await this.connectPanelRuntime(managed) : undefined;
        if (!room || !connection?.available || !connection.client.teamPost) throw new Error(localize("ownerRoom.unavailable"));
        await connection.client.teamPost(room, message.text);
        await this.postOwnersRoom(managed);
        return;
      }
      case "session.add": {
        // "+" numbers a new owner session at once (Human 2026-11-13, message b2566df0); its first message starts it.
        const root = managed.state.projectRoot;
        if (!root || this.flowSessionRole(managed.state) !== "conductor") throw new Error(localize("sessionTabs.add.unavailable"));
        const display = this.controlCenterWindows().sessionDisplay(root);
        if (display.open >= display.count) {
          this.postSessions(managed, true);
          throw new Error(localize("sessionTabs.add.full", String(display.count)));
        }
        await this.ensureController(managed);
        const agentId = managed.controller?.addSession();
        const number = agentId ? await this.controlCenterWindows().addSession(root, managed.state.panelId, agentId) : undefined;
        if (!agentId || !number) throw new Error(localize("sessionTabs.add.unavailable"));
        hostLog.info("session.added", { panelId: managed.state.panelId, agentId, number });
        // A chat the owner window just opened is not listening yet: its composer starts with the mention instead.
        if (!managed.composerReady) managed.initialPrompt ??= "@" + number + " ";
        await this.post(managed.panel, { type: "session.added", agentId, number });
        return;
      }
      case "session.reopen": {
        const root = managed.state.projectRoot;
        if (!root || this.flowSessionRole(managed.state) !== "conductor") return;
        await this.controlCenterWindows().setSessionClosed(root, managed.state.panelId, message.agentId, false);
        return;
      }
      case "session.close": {
        // The Human closes one owner session of this conductor chat (Human 2026-11-10, message 79079e3b). The chat's own
        // primary session stays; a working session either finishes first or stops now, as the Human chooses.
        const root = managed.state.projectRoot;
        const session = root && this.flowSessionRole(managed.state) === "conductor" && message.agentId !== managed.state.agentId
          ? this.controlCenterWindows().sessionIdentities(root, managed.state.panelId).find(item => item.agentId === message.agentId && !item.closed) : undefined;
        if (!root || !session) throw new Error(localize("sessionTabs.close.unavailable"));
        const name = session.number ?? message.agentId;
        const running = managed.controller?.sessionRunning(message.agentId) === true;
        const close = localize("sessionTabs.close.confirm"), after = localize("sessionTabs.close.after"), stop = localize("sessionTabs.close.stop");
        const choice = await vscode.window.showWarningMessage(localize(running ? "sessionTabs.close.running" : "sessionTabs.close.question", name),
          { modal: true, detail: localize("sessionTabs.close.detail") }, ...(running ? [after, stop] : [close]));
        if (!choice) return;
        if (!await this.controlCenterWindows().setSessionClosed(root, managed.state.panelId, message.agentId, true)) throw new Error(localize("sessionTabs.close.unavailable"));
        hostLog.info("session.closed", { panelId: managed.state.panelId, agentId: message.agentId, stop: choice === stop });
        if (choice === stop) await managed.controller?.stopSession(message.agentId);
        return;
      }
      case "session.reset":
        await this.resetOwnerSession(managed, message.agentId);
        return;
      case "session.compact":
        await this.compactOwnerSession(managed, message.agentId);
        return;
      case "history.request": {
        const connection = await this.connectPanelRuntime(managed);
        if (connection.available) await this.restoreConversationHistory(managed, connection.client, message.before, message.session);
        return;
      }
      case "agents.request":
        await this.sendAgentList(managed);
        return;
      case "agent.open":
        await this.openChildAgent(managed, message.agentId, message.runId);
        return;
      case "session.select":
        if (managed.sessionTransition) {
          await this.post(managed.panel, { type: "host.notice", level: "warning", text: localize("ui.another.session.is.loading") });
          return;
        }
        const transition = this.selectSession(managed, message.agentId);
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
        await this.attachments.handleMessage(managed, message);
        return;
      case "bot.interact":
      case "bots.configure":
      case "bot.talk":
      case "bot.character.save":
      case "bot.model.save":
      case "bot.prompt.save":
        await this.bots.handleMessage(managed, message);
        return;
      case "desktopBot.reveal":
      case "desktopBot.status":
        this.desktopBot.handleMessage(managed, message);
        return;
      case "status.reorder":
        await this.saveStatusItems(managed.panel, message.items, message.scope === "performer" ? "performerStatusItems" : "statusItems");
        return;
    }
  }

  private async openLink(managed: ManagedPanel, href: string): Promise<void> {
    try {
      if (/^(?:https?:\/\/|mailto:)/i.test(href)) {
        await vscode.env.openExternal(vscode.Uri.parse(href, true));
        return;
      }

      const target = parseLocalLink(href);
      const workspaceRoot = managed.worktree?.workingDirectory ?? managed.state?.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      const roots = [...new Set([...(workspaceRoot ? [workspaceRoot] : []),
        ...(vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath),
        ...(managed.state?.panelId ? ["chat-images", "uploaded-files", "pasted-text"].map(folder =>
          vscode.Uri.joinPath(this.attachments.storageRoot(), folder, managed.state.panelId).fsPath) : [])])];
      const stored = managed.state?.panelId
        ? this.context.workspaceState?.get<Record<string, LinkAttachment>>(LINK_ATTACHMENTS_PREFIX + managed.state.panelId) : undefined;
      const filePath = await resolveLocalLinkPath(target.path, roots, [...Object.values(stored ?? {}), ...managed.linkAttachments?.values() ?? []]);
      const uri = vscode.Uri.file(filePath);
      // Archives are downloadable artifacts, not text documents or editor previews.
      if (/\.(?:zip|7z|rar|tar|tgz|gz|bz2|xz)$/i.test(filePath)) {
        const destination = await vscode.window.showSaveDialog({ defaultUri: uri });
        if (!destination) return;
        if (destination.scheme === uri.scheme && destination.authority === uri.authority && destination.path === uri.path) return;
        await vscode.workspace.fs.copy(uri, destination, { overwrite: true });
        return;
      }
      // Let VS Code select the file's editor (including the remote image viewer).
      // Explicit line links still require a text editor for selection/reveal.
      if (target.line === undefined) {
        await vscode.commands.executeCommand("vscode.open", uri, { preview: true });
        return;
      }
      const document = await vscode.workspace.openTextDocument(uri);
      const editor = await vscode.window.showTextDocument(document, { preview: true });
      if (target.line !== undefined) {
        const position = new vscode.Position(Math.max(0, target.line - 1), Math.max(0, (target.column ?? 1) - 1));
        editor.selection = new vscode.Selection(position, position);
        editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      }
    } catch (error) {
      await this.post(managed.panel, {
        type: "host.notice",
        level: "error",
        text: localize("ui.unable.to.open.the.link.0", error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error))
      });
    }
  }

  private defaultExecutionMode(): AgentClientTypes.ExecutionMode {
    const value = vscode.workspace.getConfiguration?.("agentFactory.mainChat").get<string>("executionMode", "danger-full-access");
    return value === "cli-default" || value === "workspace-write" || value === "bypass" ? value : "danger-full-access";
  }

  private async selectExecutionMode(
    managed: ManagedPanel,
    mode: AgentClientTypes.ExecutionMode
  ): Promise<void> {
    if (managed.controller?.running || (managed.state.role ?? "main") !== "main") return;
    managed.executionMode = mode;
    managed.executionModeExplicit = true;
    await vscode.workspace.getConfiguration("agentFactory.mainChat").update("executionMode", mode,
      vscode.ConfigurationTarget.Global);
    await this.post(managed.panel, { type: "execution.updated", mode });
  }

  private async sendSessionList(managed: ManagedPanel): Promise<void> {
    const connection = await this.connectPanelRuntime(managed);
    if (!connection.available) {
      await this.post(managed.panel, { type: "sessions.list", sessions: [] });
      await this.post(managed.panel, { type: "host.notice", level: "error", text: connection.diagnostic });
      return;
    }
    try {
      const listed = await connection.client.listSessions();
      const known = new Set(listed.map(session => session.agentId));
      const sessions = listed.filter(session => !isInternalMainSession(session.agentId, known) &&
        !this.removedChat({ ...managed.state, agentId: session.agentId }));
      await this.post(managed.panel, { type: "sessions.list", sessions });
    } catch (error) {
      await this.post(managed.panel, { type: "sessions.list", sessions: [] });
      await this.post(managed.panel, {
        type: "host.notice",
        level: "error",
        text: error instanceof Error ? error.message : String(error)
      });
    }
  }

  private async broadcast(message: HostMessage): Promise<void> {
    await Promise.all([...this.panels.values()].filter(managed => !managed.disposed).map(managed => this.post(managed.panel, message)));
  }

  private async sendAgentList(managed: ManagedPanel): Promise<void> {
    if (!managed.state.agentId || (managed.state.role ?? "main") !== "main") {
      managed.activeChildRuns = [];
      this.refreshTabLoading(managed);
      await this.post(managed.panel, { type: "agents.list", agents: [] });
      return;
    }
    const agentId = managed.state.agentId;
    const conversationId = managed.state.conversationId;
    const historyRevision = this.historyRevision(managed.state), projectRoot = managed.state.projectRoot;
    if (managed.disposed || managed.agentRefreshInFlight) return;
    managed.agentRefreshInFlight = true;
    try {
      const connection = await this.connectPanelRuntime(managed);
      if (!connection.available) return;
      const { agents, workflows } = await this.sharedAgentRefresh(connection.client, agentId);
      if (managed.disposed || managed.sessionTransition || managed.state.agentId !== agentId ||
          managed.state.conversationId !== conversationId || managed.state.projectRoot !== projectRoot || historyRevision !== this.historyRevision(managed.state)) return;
      managed.activeChildRuns = agents;
      this.refreshTabLoading(managed);
      this.notifyAgents();
      await this.post(managed.panel, { type: "agents.list", agents, workflows, ...(workflows ? { workflowsComplete: true, helperNumbers: helperNumbers(workflowHelperCalls(workflows)) } : {}) });
      if (workflows) managed.contractWorkflows = workflows;
      if (workflows) await this.reportWorkflowResults(managed, workflows, connection.client);
      await this.continueBackgroundWork(managed, agents.filter(agent => !workflows?.some(flow => flow.workAgentId === agent.agentId || flow.verificationAgentId === agent.agentId ||
        (Array.isArray((flow.workflow as { tasks?: unknown[] } | undefined)?.tasks) &&
          ((flow.workflow as { tasks: { workAgentId?: string; verificationAgentId?: string }[] }).tasks).some(task =>
            task.workAgentId === agent.agentId || task.verificationAgentId === agent.agentId)))), connection.client);
    } catch (error) {
      if (managed.disposed || managed.sessionTransition || managed.state.agentId !== agentId ||
          managed.state.conversationId !== conversationId || managed.state.projectRoot !== projectRoot || historyRevision !== this.historyRevision(managed.state)) return;
      await this.post(managed.panel, {
        type: "host.notice",
        level: "error",
        text: error instanceof Error ? error.message : String(error)
      });
    } finally {
      managed.agentRefreshInFlight = false;
      managed.lastAgentRefreshAt = Date.now();
      if (!managed.disposed && managed.state.agentId === agentId) this.scheduleAgentList(managed);
    }
  }

  private sharedAgentRefresh(client: AgentRuntimeClient, agentId: string): Promise<{
    readonly agents: readonly AgentClientTypes.ChildAgentSession[];
    readonly workflows: readonly Record<string, unknown>[] | undefined;
  }> {
    let byAgent = this.agentRefreshes.get(client);
    if (!byAgent) {
      byAgent = new Map();
      this.agentRefreshes.set(client, byAgent);
    }
    const existing = byAgent.get(agentId);
    if (existing) return existing;
    const refresh = (async () => {
      // The chat's internal sessions dispatch work as well; each session's children and workflows are read under
      // that session (observed 2026-10-18: a Scribe dispatched by -c6 was never listed or reported).
      const sessionIds = await client.chatSessionIds?.(agentId) ?? [agentId];
      const parts = await Promise.all(sessionIds.map(async sessionId => {
        const agents = await client.listChildSessions(sessionId);
        // The runtime loop driver owns progression. UI refresh observes status only.
        return { agents, workflows: await client.advanceWorkflows?.(sessionId, agents, false) };
      }));
      if (parts.length === 1) return parts[0]!;
      return { agents: uniqueChildren(parts.flatMap(part => part.agents)),
        workflows: parts.every(part => part.workflows === undefined) ? undefined : parts.flatMap(part => part.workflows ?? []) };
    })();
    byAgent.set(agentId, refresh);
    void refresh.finally(() => {
      if (byAgent?.get(agentId) === refresh) byAgent.delete(agentId);
    }).catch(() => {});
    return refresh;
  }

  /** Children of every Main session of the chat: its primary and its internal sessions. */
  private async chatChildSessions(client: AgentRuntimeClient, agentId: string): Promise<readonly ChildAgentSession[]> {
    const sessionIds = await client.chatSessionIds?.(agentId) ?? [agentId];
    if (sessionIds.length === 1) return client.listChildSessions(sessionIds[0]!);
    return uniqueChildren((await Promise.all(sessionIds.map(sessionId => client.listChildSessions(sessionId)))).flat());
  }

  /** Why a finished workflow's report waits, logged once per change so a report that never arrives can be traced. */
  private readonly reportDeferrals = new Map<string, string>();
  private deferReport(loopId: string, reason: string, detail: Record<string, unknown> = {}): void {
    if (this.reportDeferrals.get(loopId) === reason) return;
    this.reportDeferrals.set(loopId, reason);
    hostLog.info("workflow.report.deferred", { loopId, reason, ...detail });
  }

  private async reportWorkflowResults(managed: ManagedPanel, workflows: readonly Record<string, unknown>[], owner: object = this): Promise<void> {
    owner = this.deliveries.projectDeliveryOwner(managed.state, owner);
    const agentId = managed.state.agentId;
    const conversationId = managed.state.conversationId;
    const revision = this.historyRevision(managed.state), projectRoot = managed.state.projectRoot;
    const current = () => !managed.disposed && !managed.sessionTransition && managed.state.agentId === agentId &&
      managed.state.conversationId === conversationId && managed.state.projectRoot === projectRoot && this.historyRevision(managed.state) === revision;
    const key = this.deliveryStorageKey("agentFactory.workflowResults.", managed.state);
    type Delivery = { identity: string; state: "prepared" | "accepted" | "completed" | "failed" | "blocked";
      dispatchId: string; message: string; attempt: number; runId?: string; error?: string };
    for (const flow of workflows) {
      if (typeof flow.loopId !== "string" || typeof flow.status !== "string" || flow.status === "active") continue;
      if (current() && await this.quotaHandoff(managed, flow)) continue;
      const eligible = () => current() && ![...this.taskDeletesPending].some(key =>
        key.startsWith(`${this.agentIdentity(managed.state)}/${(flow.workflow as { id?: string } | undefined)?.id}/`));
      // A workflow dispatched by one of the chat's internal sessions reports back to that session, which holds its
      // delegation context (observed 2026-10-18: a -c6 workflow was never reported).
      const session = typeof flow.parentAgentId === "string" ? flow.parentAgentId : agentId;
      const internal = Boolean(agentId && session !== agentId && session?.startsWith(agentId + "-c") && isInternalMainSession(session));
      if (!eligible() || !session || (session !== agentId && !internal)) { this.deferReport(flow.loopId, "not-this-chat", { session }); continue; }
      // Internal sessions reset with their primary but keep their own conversation identity.
      const sessionConversation = internal ? await this.connectPanelRuntime(managed)
        .then(connection => connection.available ? connection.client.sessionConversationId?.(session) : undefined).catch(() => null) : conversationId;
      if (sessionConversation === null || (flow.parentConversationId ?? undefined) !== sessionConversation) {
        this.deferReport(flow.loopId, "conversation-mismatch", { session, sessionConversation, parentConversationId: flow.parentConversationId });
        continue;
      }
      const identity = workflowDeliveryIdentity(flow);
      const eventIdentity = workflowDeliveryEvent;
      const states = { ...this.context.workspaceState?.get<Record<string, Delivery | string>>(key) };
      const stored = states[flow.loopId];
      if (typeof stored === "string" && eventIdentity(stored) === eventIdentity(identity)) continue;
      let previous = typeof stored === "object" && eventIdentity(stored.identity) === eventIdentity(identity) ? stored : undefined;
      if (previous && ["completed", "blocked", "failed"].includes(previous.state)) continue;
      const persistDelivery = async (value: Delivery): Promise<void> => {
        await this.deliveries.persistTerminalDeliveries(key, { [flow.loopId as string]: value }, eligible);
      };
      if (previous && !previous.runId && previous.dispatchId.startsWith("dispatch-")) {
        const connection = await this.connectPanelRuntime(managed);
        if (!connection.available || !connection.client.dispatchAcceptance || !agentId) continue;
        // A lost ACK may already own a run. Observe it without sending the same
        // notification through the controller again (which replays its output).
        const accepted = await connection.client.dispatchAcceptance(session, previous.dispatchId);
        if (!current()) return;
        if (accepted) {
          previous = { ...previous, state: "accepted", runId: accepted.runId };
          await persistDelivery(previous);
        }
      }
      if (previous?.runId && previous.state !== "failed" && managed.state.agentId) {
        const connection = await this.connectPanelRuntime(managed);
        if (!connection.available) continue;
        // A failed task can have a successfully delivered failure report. A
        // transport failure or missing result is not a delivered report.
        try {
          // Ask the cached status first; the result command fails with result_not_ready until the report ends.
          if (!["completed", "failed", "cancelled", "needs-human-decision"].includes((await connection.client.status(session, previous.runId)).status)) continue;
          const report = await connection.client.result(session, previous.runId);
          if (!["completed", "failed", "cancelled", "needs-human-decision"].includes(report.status)) continue;
          const delivered = ["completed", "failed", "needs-human-decision"].includes(report.status)
            && !report.error && !report.goalError && Boolean(report.text.trim());
          previous = { ...previous, state: delivered ? "completed" : "failed" };
          await persistDelivery(previous);
          // Cancellation/failure ends this report attempt; polling must not
          // create another Main run. A Human can request a report explicitly.
          continue;
        } catch (error) {
          // Observation loss never establishes submission failure, but a deleted report run never answers.
          if ((error as { code?: unknown } | undefined)?.code === "file_not_found") await persistDelivery({ ...previous, state: "failed" });
          continue;
        }
      }
      if (!eligible() || managed.backgroundContinuation || managed.controller?.running ||
          managed.pendingMessageIds?.size || !managed.controller || managed.controller.reportBlockedReason(internal ? session : undefined)) {
        this.deferReport(flow.loopId, "chat-busy", { session, backgroundContinuation: Boolean(managed.backgroundContinuation), running: Boolean(managed.controller?.running),
          pendingMessages: managed.pendingMessageIds?.size ?? 0, blocked: managed.controller?.reportBlockedReason(internal ? session : undefined) });
        continue;
      }
      const releaseClaim = this.deliveries.claimTerminalDelivery(owner, `${managed.state.agentId}:workflow:${eventIdentity(identity)}`);
      if (!releaseClaim) continue;
      const attempt = previous?.attempt ?? 1;
      const message = previous?.message ?? `[Engine workflow result — not a new Human request]
${JSON.stringify(workflowReportContext(flow))}
${WORKFLOW_REPORT_GUIDANCE}${flow.pendingDecision ? "\n" + WORKFLOW_DECISION_GUIDANCE : ""}`;
      let delivery: Delivery = previous ?? {
        identity, state: "prepared", attempt, message,
        dispatchId: "dispatch-report-" + createHash("sha256").update(eventIdentity(identity)).digest("hex").slice(0, 32) + "-" + attempt
      };
      // Old report-* keys were rejected before dispatch acceptance. Only migrate
      // the exact legacy key without acceptance evidence; keep text and attempt.
      const legacyId = "report-" + createHash("sha256").update(delivery.identity).digest("hex").slice(0, 32) + "-" + attempt;
      if (delivery.state === "prepared" && !delivery.runId && delivery.dispatchId === legacyId) {
        delivery = { ...delivery, dispatchId: "dispatch-" + legacyId };
      }
      if (!DISPATCH_ID.test(delivery.dispatchId)) {
        const error = localize("workflow.report.invalid.dispatch");
        try {
          await persistDelivery({ ...delivery, state: "blocked", error });
          await this.post(managed.panel, { type: "host.notice", level: "error", text: error });
        } finally { releaseClaim(); }
        continue;
      }
      managed.backgroundContinuation = true;
      try {
        if (!previous && agentId) {
          const connection = await this.connectPanelRuntime(managed);
          if (!eligible()) { managed.backgroundContinuation = false; releaseClaim(); return; }
          if (!connection.available) { managed.backgroundContinuation = false; releaseClaim(); continue; }
          if (connection.client.dispatchAcceptance) {
            // The latest event's local record can have replaced an earlier one.
            // Runtime acceptance is the durable ledger for out-of-order replay.
            let acceptedId = delivery.dispatchId;
            let accepted = await connection.client.dispatchAcceptance(session, acceptedId);
            if (!accepted) {
              acceptedId = "dispatch-" + legacyId;
              accepted = await connection.client.dispatchAcceptance(session, acceptedId);
            }
            if (accepted) {
              await persistDelivery({ ...delivery, dispatchId: acceptedId, state: "accepted", runId: accepted.runId });
              managed.backgroundContinuation = false;
              releaseClaim();
              continue;
            }
          }
        }
        // Persist intent before sending. A lost ACK reuses both text and dispatch
        // identity, so the runtime adopts the accepted run instead of duplicating it.
        await persistDelivery(delivery);
      } catch (error) {
        managed.backgroundContinuation = false;
        releaseClaim();
        throw error;
      }
      if (!eligible()) { managed.backgroundContinuation = false; releaseClaim(); return; }
      let persisted: PromiseLike<void> | undefined;
      let failure: { error: unknown } | undefined;
      const controller = managed.controller;
      const switched = await this.providerSwitch(managed, { model: managed.state.model, reasoningEffort: managed.state.reasoning });
      void controller.send(delivery.message, [], { taskMode: "direct", deliveryId: delivery.dispatchId, ...(internal ? { sessionAgentId: session } : {}),
        ...(switched?.model ? { model: switched.model, reasoningEffort: switched.reasoningEffort } : {}) }, submission => {
        const runId = submission?.runId ?? controller.runId;
        delivery = { ...delivery, state: "accepted", ...(runId ? { runId } : {}) };
        persisted = persistDelivery(delivery);
      }, error => { failure = { error }; }).then(async () => {
        await persisted;
        if (!eligible()) return;
        if (failure) throw failure.error;
        if (!delivery.runId || !agentId) return;
        const connection = await this.connectPanelRuntime(managed);
        if (!connection.available || !eligible()) return;
        const report = await connection.client.result(session, delivery.runId);
        if (!["completed", "failed", "cancelled", "needs-human-decision"].includes(report.status)) return;
        const delivered = ["completed", "failed", "needs-human-decision"].includes(report.status)
          && !report.error && !report.goalError && Boolean(report.text.trim());
        await persistDelivery({ ...delivery, state: delivered ? "completed" : "failed" });
      }).catch(async error => {
        if (!eligible()) return;
        const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
        const text = String(error);
        const rejected = !delivery.runId && (["invalid_dispatch_id", "dispatch_id_collision", "request_invalid"].includes(String(code))
          || /^Error: dispatch id must match dispatch-/.test(text));
        // Permanent request errors cannot recover by replaying the same request.
        // Ambiguous failures retain the exact key for runtime deduplication.
        await persistDelivery({ ...delivery, ...(rejected ? { state: "blocked" as const } : {}), error: text });
        if (eligible() && delivery.error !== text) await this.post(managed.panel, { type: "host.notice", level: "error", text });
      }).finally(() => { managed.backgroundContinuation = false; releaseClaim(); });
    }
  }

  private async continueBackgroundWork(managed: ManagedPanel, agents: readonly AgentClientTypes.ChildAgentSession[], owner: object = this): Promise<void> {
    owner = this.deliveries.projectDeliveryOwner(managed.state, owner);
    const agentId = managed.state.agentId;
    const conversationId = managed.state.conversationId;
    const revision = this.historyRevision(managed.state), projectRoot = managed.state.projectRoot;
    const current = () => !managed.disposed && !managed.sessionTransition && managed.state.agentId === agentId &&
      managed.state.conversationId === conversationId && managed.state.projectRoot === projectRoot && this.historyRevision(managed.state) === revision;
    const key = this.deliveryStorageKey("agentFactory.background.", managed.state);
    type Delivery = { identity: string; state: "prepared" | "accepted" | "blocked";
      dispatchId: string; message: string; runId?: string; error?: string };
    const saved = this.context.workspaceState?.get<Record<string, string | Delivery>>(key);
    const states = { ...saved };
    const differentStatus = (stored: Delivery, child: AgentClientTypes.ChildAgentSession): boolean => {
      try {
        const captured: unknown = JSON.parse(stored.identity);
        return Array.isArray(captured) && captured.length === 4 &&
          captured[0] === agentId && captured[1] === child.agentId && captured[2] === child.runId && captured[3] !== child.status;
      } catch { return false; }
    };
    const observed: Record<string, string> = {};
    const terminal = new Set(["completed", "failed", "cancelled", "needs-human-decision"]);
    const pending = [];
    for (const agent of agents) {
      if (!agent.runId) continue;
      // A child of an internal session belongs to that session's own current conversation (currentConversation).
      const internal = Boolean(agentId && agent.parentAgentId && agent.parentAgentId !== agentId);
      if (agent.currentConversation === false || (!internal && agent.parentConversationId !== conversationId) ||
          [...this.taskDeletesPending].some(key => key === `${this.agentIdentity(managed.state)}/${agent.taskBinding?.workflowId}/${agent.taskBinding?.taskId}`)) continue;
      const id = `${agent.agentId}/${agent.runId}`;
      if (!saved) observed[id] = states[id] = agent.status;
      else if (terminal.has(agent.status) && states[id] !== agent.status
          // Legacy attempts had no dispatch identity. Their acceptance cannot be
          // reconstructed safely; preserve their duplicate suppression.
          && states[id] !== `delivery-error:${agent.status}`) pending.push(agent);
      else if (!terminal.has(agent.status) && typeof states[id] !== "object") observed[id] = states[id] = agent.status;
    }
    if (Object.keys(observed).length || !saved) {
      await this.deliveries.persistTerminalDeliveries(key, observed, current);
      Object.assign(states, this.context.workspaceState?.get<Record<string, string | Delivery>>(key));
    }
    if (!current() || managed.backgroundContinuation || managed.controller?.running ||
        managed.pendingMessageIds?.size || !managed.controller || !pending.length) return;
    const reporter = managed.controller;
    const child = pending.find(child => {
      const stored = states[`${child.agentId}/${child.runId}`];
      // An open Human decision holds only the reports of the session that asked it.
      const reportSession = child.parentAgentId && child.parentAgentId !== agentId ? child.parentAgentId : undefined;
      return child.taskMode && child.taskMode !== "direct" && !reporter.reportBlockedReason(reportSession) &&
        !(typeof stored === "object" && !differentStatus(stored, child) && ["accepted", "blocked"].includes(stored.state));
    });
    if (!child) return;
    const eligible = () => current() && !this.taskDeletesPending.has(`${this.agentIdentity(managed.state)}/${child.taskBinding?.workflowId}/${child.taskBinding?.taskId}`);
    const id = `${child.agentId}/${child.runId}`;
    // The report continues the session that dispatched the work.
    const session = child.parentAgentId ?? agentId;
    const identity = JSON.stringify([managed.state.agentId, child.agentId, child.runId, child.status]);
    const stored = states[id];
    const previous = typeof stored === "object" && !differentStatus(stored, child) ? stored : undefined;
    const releaseClaim = this.deliveries.claimTerminalDelivery(owner,
      `${managed.state.agentId}:child:${child.agentId}:${child.runId}:${child.status}`);
    if (!releaseClaim) return;
    managed.backgroundContinuation = true;
    const notification = previous?.message ?? `[Background workflow continuation — not a new Human request]
${JSON.stringify(childReportContext(child))}
${CHILD_REPORT_GUIDANCE}`;
    let delivery: Delivery = previous ?? { identity, state: "prepared", message: notification,
      dispatchId: "dispatch-child-" + createHash("sha256").update(identity).digest("hex").slice(0, 32) };
    const persistDelivery = async (value: Delivery): Promise<void> => {
      await this.deliveries.persistTerminalDeliveries(key, { [id]: value }, eligible);
    };
    let persisted: PromiseLike<void> | undefined;
    let failure: { error: unknown } | undefined;
    const finish = () => { managed.backgroundContinuation = false; releaseClaim(); };
    const fail = async (error: unknown): Promise<void> => {
      if (!eligible()) return;
      const code = error && typeof error === "object" && "code" in error ? String(error.code) : undefined;
      const text = String(error);
      const blocked = !delivery.runId && ["invalid_dispatch_id", "dispatch_id_collision", "request_invalid"].includes(code ?? "");
      await persistDelivery({ ...delivery, ...(blocked ? { state: "blocked" as const } : {}), error: text });
      if (eligible() && delivery.error !== text) await this.post(managed.panel, { type: "host.notice", level: "error", text });
    };
    try {
      {
        // Query before replay: lost ACKs may already own a run. Observation
        // failure or an old runtime without lookup never proves absence.
        const connection = await this.connectPanelRuntime(managed);
        if (!eligible()) { finish(); return; }
        if (connection.available && connection.client.dispatchAcceptance && agentId) {
          const accepted = await connection.client.dispatchAcceptance(session!, delivery.dispatchId);
          if (accepted) {
            await persistDelivery({ ...delivery, state: "accepted", runId: accepted.runId });
            finish();
            return;
          }
        } else if (previous) {
          finish(); return;
        }
      }
      await persistDelivery(delivery);
    } catch (error) {
      try { await fail(error); } finally { finish(); }
      return;
    }
    if (!eligible()) { finish(); return; }
    const controller = managed.controller;
    const switched = await this.providerSwitch(managed, { model: managed.state.model, reasoningEffort: managed.state.reasoning });
    void controller.send(delivery.message, [], { taskMode: "direct", deliveryId: delivery.dispatchId,
      ...(session && session !== agentId ? { sessionAgentId: session } : {}),
      ...(switched?.model ? { model: switched.model, reasoningEffort: switched.reasoningEffort } : {}) }, submission => {
      const runId = submission?.runId ?? controller.runId;
      delivery = { ...delivery, state: "accepted", ...(runId ? { runId } : {}) };
      persisted = persistDelivery(delivery);
    }, error => { failure = { error }; }).then(async () => {
      await persisted;
      if (!eligible()) return;
      if (failure) throw failure.error;
      if (delivery.state !== "accepted") throw new Error(localize("ui.background.continuation.failed", child.agentId, child.runId!));
    }).catch(fail).finally(finish)
      .catch(async error => { if (eligible()) await this.post(managed.panel, { type: "host.notice", level: "error", text: String(error) }); });
  }

  private scheduleAgentList(managed: ManagedPanel, immediate = false): void {
    if (managed.disposed || !managed.state.agentId || (managed.state.role ?? "main") !== "main") return;
    const elapsed = Date.now() - (managed.lastAgentRefreshAt ?? 0);
    const interval = this.tabLoading(managed)
      ? AGENT_REFRESH_INTERVAL_MS
      : managed.panel.visible ? AGENT_IDLE_VISIBLE_REFRESH_INTERVAL_MS : AGENT_IDLE_HIDDEN_REFRESH_INTERVAL_MS;
    const delay = immediate ? 0 : Math.max(0, interval - elapsed);
    if (managed.agentRefreshTimer) {
      if (!immediate) return;
      clearTimeout(managed.agentRefreshTimer);
    }
    managed.agentRefreshTimer = setTimeout(() => {
      managed.agentRefreshTimer = undefined;
      void this.sendAgentList(managed);
    }, delay);
  }

  private async restoreCapturedRun(selected: CapturedAgentRun, state?: ChatPanelState): Promise<CapturedAgentRun | undefined> {
    const connection = await this.connectRuntime(state?.projectRoot);
    if (!connection.available) return selected;
    if (!connection.client.childRun) return undefined;
    const child = await connection.client.childRun(selected.parentAgentId, selected.agentId, selected.runId);
    if (!child || child.agentId !== selected.agentId || child.runId !== selected.runId) return undefined;
    return { parentAgentId: selected.parentAgentId, agentId: child.agentId, runId: child.runId,
      ...(child.model ? { model: child.model } : {}),
      ...(child.reasoningEffort ? { reasoningEffort: child.reasoningEffort } : {}),
      ...(child.workProfile ? { workProfile: child.workProfile } : {}) };
  }

  /** Opens a performer's chat from the control center; its conductor is read from the run record. */
  /** Open a new chat that continues this conversation from the end of one finished run (contract WC-cli-feature-parity F04). */
  private async forkChat(managed: ManagedPanel, runId: string, agentId?: string): Promise<void> {
    const source = agentId ?? managed.state.agentId;
    const projectRoot = managed.state.projectRoot;
    try {
      if (!source || !projectRoot) throw new Error(localize("chat.fork.unavailable"));
      const connection = await this.connectPanelRuntime(managed);
      if (!connection.available) throw new Error(connection.diagnostic);
      if (!connection.client.forkConversation) throw new Error(localize("chat.fork.unavailable"));
      const forked = await connection.client.forkConversation(source, runId);
      await this.openSidebarAgent({ ...createDraftChatState(this.newChatPreferences("main")), agentId: forked, role: "main", projectRoot,
        title: localize("chat.fork.title", managed.state.title || localize("messageFlow.tab")) });
    } catch (error) {
      void vscode.window.showErrorMessage(localize("chat.fork.failed", error instanceof Error ? error.message : String(error)));
    }
  }

  private async openPerformerChat(projectRoot: string, agentId: string, runId: string): Promise<void> {
    // A performer link opens that session's own conversation tab; embedded control-center frames are not tabs.
    const existing = [...this.panels.values()].find(candidate => !candidate.disposed && !this.embeddedChats.has(candidate.state.panelId)
      && (candidate.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath) === projectRoot && candidate.state.agentId === agentId);
    if (existing) { existing.panel.reveal(undefined, false); return; }
    // Dashboard decisions also link to conductor chats that are saved but currently closed.
    const conductor = (await this.sidebarAgents()).find(candidate => candidate.state.agentId === agentId
      && (candidate.state.role ?? "main") === "main"
      && (candidate.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath) === projectRoot);
    if (conductor) { await this.openSidebarAgent(conductor.state); return; }
    const client = await this.controlCenterClient(projectRoot);
    const sessions = client.projectSessions ? await client.projectSessions() : undefined;
    // An internal conductor session has no window of its own; it opens the chat that owns it.
    const owner = sessions?.find(session => session.role === "main" && session.agentId === agentId && session.sessionId !== agentId)?.sessionId;
    if (owner) { await this.openPerformerChat(projectRoot, owner, runId); return; }
    const mainSession = sessions
      ? sessions.some(session => session.role === "main" && session.sessionId === agentId)
      : (await client.listSessions()).some(session => session.agentId === agentId);
    if (mainSession) {
      await this.openSidebarAgent({ ...createDraftChatState(this.newChatPreferences("main")), agentId, role: "main", projectRoot,
        title: `${localize("messageFlow.tab")} · ${agentId}` });
      return;
    }
    const child = await client.performerRun?.(agentId, runId);
    if (!child) throw new Error(localize("ui.unable.to.find.the.work.or.verification.session.called.by.main.agent"));
    const capturedRun = { parentAgentId: child.parentAgentId, agentId: child.agentId, runId,
      ...(child.model ? { model: child.model } : {}), ...(child.reasoningEffort ? { reasoningEffort: child.reasoningEffort } : {}),
      ...(child.workProfile ? { workProfile: child.workProfile } : {}) };
    const state: ChatPanelState = {
      ...createDraftChatState(this.newChatPreferences(child.role)),
      title: `${child.role === "work" ? "Work agent" : "Verification agent"} · ${child.agentId}`,
      agentId: child.agentId, projectRoot, capturedRun, role: child.role,
      ...(child.verifiedWorkRunId ? { verifiedWorkRunId: child.verifiedWorkRunId } : {})
    };
    const panel = createLoadingWebviewPanel(this.viewType, state.title, vscode.ViewColumn.Active, this.webviewOptions(state.panelId));
    await this.attach(panel, state, client);
  }

  private async openChildAgent(managed: ManagedPanel, agentId: string, runId?: string): Promise<void> {
    if (!managed.state.agentId || (managed.state.role ?? "main") !== "main") return;
    const connection = await this.connectPanelRuntime(managed);
    if (!connection.available) {
      await this.post(managed.panel, { type: "host.notice", level: "error", text: connection.diagnostic });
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
        child = (await this.chatChildSessions(connection.client, managed.state.agentId))
          .find(candidate => candidate.agentId === agentId && (!runId || candidate.runId === runId));
      }
      if (!child) {
        await this.post(managed.panel, {
          type: "host.notice",
          level: "warning",
          text: localize("ui.unable.to.find.the.work.or.verification.session.called.by.main.agent")
        });
        return;
      }
      const capturedRun = child.runId ? { parentAgentId: child.parentAgentId ?? managed.state.agentId, agentId: child.agentId, runId: child.runId,
        ...(child.model ? { model: child.model } : {}),
        ...(child.reasoningEffort ? { reasoningEffort: child.reasoningEffort } : {}),
        ...(child.workProfile ? { workProfile: child.workProfile } : {}) } : undefined;
      const existing = [...this.panels.values()].find(candidate =>
        !candidate.disposed && this.sameProject(candidate.state, managed.state) && candidate.state.agentId === child.agentId);
      if (existing) {
        if (capturedRun) {
          existing.state = { ...existing.state, capturedRun };
          await this.post(existing.panel, { type: "agent.run.selected", capturedRun });
        }
        existing.panel.reveal(undefined, false);
        return;
      }
      const label = child.role === "work" ? "Work agent" : "Verification agent";
      const state: ChatPanelState = {
        ...createDraftChatState(this.newChatPreferences(child.role)),
        title: `${label} · ${child.agentId}`,
        agentId: child.agentId,
        projectRoot: managed.state.projectRoot,
        capturedRun,
        role: child.role,
        ...(child.verifiedWorkRunId ? { verifiedWorkRunId: child.verifiedWorkRunId } : {})
      };
      const panel = createLoadingWebviewPanel(
        this.viewType,
        state.title,
        vscode.ViewColumn.Active,
        this.webviewOptions(state.panelId)
      );
      await this.attach(panel, state, connection.client);
    } catch (error) {
      await this.post(managed.panel, {
        type: "host.notice",
        level: "error",
        text: error instanceof Error ? error.message : String(error)
      });
    }
  }

  private effectiveModel(managed: ManagedPanel): string | undefined {
    return managed.state.model;
  }

  private async assertAgentSettingsCompatible(managed: ManagedPanel, settings: AgentDefaults, checkProvider = true): Promise<void> {
    if (!managed.state.agentId) return;
    const role = managed.state.role ?? "main";
    const next = settings[role];
    if (!next?.model && !next?.reasoningEffort) return;
    const connection = await this.connectPanelRuntime(managed);
    if (!connection.available) return;
    const resolved = await connection.client.capabilities(managed.state.agentId, managed.state.model).catch(() => undefined);
    if (!resolved) return;
    const capabilities = resolved.send;
    const lockedProvider = capabilities.sessionProvider;
    if (checkProvider && next.model && lockedProvider && modelProvider(next.model) !== lockedProvider) {
      throw new Error(localize("ui.model.provider.fixed"));
    }
    if (next.model && next.model !== managed.state.model && capabilities.model !== true) {
      throw new Error(localize("ui.model.change.unavailable.active.chat"));
    }
    if (next.reasoningEffort && next.reasoningEffort !== managed.state.reasoning && capabilities.reasoning !== true) {
      throw new Error(localize("ui.reasoning.change.unavailable.active.chat"));
    }
  }

  /** Maestro selected in a provider-bound chat keeps the chat's own model on that provider. */
  private async maestroForChat(managed: ManagedPanel, settings: AgentDefaults): Promise<AgentDefaults> {
    const role = managed.state.role ?? "main";
    const own = settings[role]?.model;
    if (!managed.state.agentId) return settings;
    const connection = await this.connectPanelRuntime(managed);
    if (!connection.available) return settings;
    const provider = (await connection.client.capabilities(managed.state.agentId, managed.state.model).catch(() => undefined))?.send.sessionProvider;
    if (!provider || (own && modelProvider(own) === provider)) return settings;
    const available = (await modelSelectionCatalog()).candidates.map(candidate => candidate.id);
    const current = { ...(managed.state.model ? { model: managed.state.model } : {}), ...(managed.state.reasoning ? { reasoningEffort: managed.state.reasoning } : {}) };
    return maestroForProvider(settings, role, provider, available, current);
  }

  private async refreshAgentDefaults(managed: ManagedPanel): Promise<void> {
    if (managed.disposed) return;
    await ensureAgentPresets(this.context.globalState, this.context.workspaceState, managed.state.panelId, this.agentSettingsFromState(managed.state));
    await this.post(managed.panel, { type: "agent.defaults", settings: readAgentDefaults(this.context.globalState, this.context.workspaceState, managed.state.panelId) });
    if (this.settingsPanels.has(managed.panel)) return;
    const model = this.effectiveModel(managed);
    const connection = await this.connectPanelRuntime(managed);
    if (connection.available) {
      // The defaults were already saved and posted; a failed capability probe must not report them as failed.
      const capabilities = await connection.client.capabilities(managed.state.agentId, model).catch(() => undefined);
      if (capabilities && !managed.disposed && model === this.effectiveModel(managed)) await this.post(managed.panel, { type: "capabilities.updated", capabilities });
    }
  }

  private composerPreferences(): ComposerPreferences {
    const { agentPermissions } = restoreChatState(
      this.context.globalState.get(COMPOSER_PREFERENCES_KEY), {});
    // Model settings come from the selected defaults. Session identity and usage
    // restored from older preference snapshots must never enter a new draft.
    return { agentPermissions };
  }

  private newChatPreferences(role: "main" | "work" | "verification" = "main"): ComposerPreferences {
    const defaults = readAgentDefaults(this.context.globalState, this.context.workspaceState);
    const source = defaults.presets?.find(set => set.id === defaults.defaultSetId)?.settings ?? {};
    const own = source[role] ?? {};
    return {
      ...this.composerPreferences(),
      ...(own.model ? { model: own.model } : {}),
      ...(own.reasoningEffort ? { reasoning: own.reasoningEffort } : {}),
      fastMode: (own.model ? source.fastByRoleModel?.[role]?.[own.model] : undefined) ?? own.fast ?? false,
      agentFastModes: JSON.parse(JSON.stringify(source.fastByRoleModel ?? {})),
      agentSettingsScope: "chat",
      agentSettingsSet: "Chat",
      ...(role === "main" ? { agentModels: {
        direct: directProfileModel(source),
        ...semanticProfileModels(source),
        ...(source.work ? { work: { ...source.work } } : {}),
        ...(source.workLight || source.work ? { workLight: { ...(source.work ?? {}), ...(source.workLight ?? {}) } } : {}),
        ...(source.verification ? { verification: { ...source.verification } } : {}),
        ...restrictedProfileModels(source),
        ...(source.designer ? { designer: { ...source.designer } } : {}),
        // The chat keeps the set's effective Resolver: its explicit row, or the provider default.
        ...(effectiveResolver(source).setting ? { resolver: { ...effectiveResolver(source).setting } } : {})
      } } : {})
    };
  }

  private agentSettingsFromState(state: ChatPanelState): AgentDefaults {
    if ((state.role ?? "main") !== "main") return { [state.role!]: { model: state.model, reasoningEffort: state.reasoning } };
    return {
      main: { model: state.model, reasoningEffort: state.reasoning, fast: state.fastMode === true },
      direct: { ...state.agentModels?.direct },
      router: { ...state.agentModels?.router },
      work: { ...state.agentModels?.work },
      workLight: { ...state.agentModels?.workLight },
      verification: { ...state.agentModels?.verification },
      explore: { ...state.agentModels?.explore },
      scribe: { ...state.agentModels?.scribe },
      designer: { ...state.agentModels?.designer },
      resolver: { ...state.agentModels?.resolver },
      ...(state.agentFastModes ? {fastByRoleModel: state.agentFastModes} : {})
    };
  }

  private applyAgentSettings(state: ChatPanelState, settings: AgentDefaults, scope: "global" | "project" | "chat", name: string): ChatPanelState {
    const role = state.role ?? "main";
    const own = settings[role === "main" ? "main" : role] ?? {};
    return {
      ...state,
      ...(own.model ? {model: own.model} : {}),
      ...(own.reasoningEffort ? {reasoning: own.reasoningEffort} : {}),
      fastMode: (own.model ? settings.fastByRoleModel?.[role]?.[own.model] : undefined) ?? own.fast ?? false,
      agentFastModes: JSON.parse(JSON.stringify(settings.fastByRoleModel ?? {})),
      ...(role === "main" ? {agentModels: {
        direct: directProfileModel(settings),
        ...semanticProfileModels(settings),
        ...(settings.work ? {work: {...settings.work}} : {}),
        ...(settings.workLight || settings.work ? {workLight: {...(settings.work ?? {}), ...(settings.workLight ?? {})}} : {}),
        ...(settings.verification ? {verification: {...settings.verification}} : {}),
        ...restrictedProfileModels(settings),
        ...(settings.designer ? {designer: {...settings.designer}} : {})
      }} : {}),
      agentSettingsScope: scope,
      agentSettingsSet: name
    };
  }

  private docsAudit(): DocsAuditSchedule & { readonly lastRunAt?: number } {
    const value = this.context.workspaceState?.get<DocsAuditSchedule & { lastRunAt?: number }>(DOCS_AUDIT_KEY);
    return { ...(parseDocsAuditSchedule(value) ?? { interval: "off" }), ...(typeof value?.lastRunAt === "number" ? { lastRunAt: value.lastRunAt } : {}) };
  }

  private writeDocsAudit(write: () => Thenable<void> | undefined | Promise<void>): Promise<void> {
    const pending = this.docsAuditWrite.then(write);
    this.docsAuditWrite = pending.catch(() => undefined);
    return pending;
  }

  /** Scheduler metadata only: the run and its report remain owned by the runtime. */
  private async recordDocsAudit(managed: ManagedPanel, messageId?: string): Promise<boolean> {
    const root = managed.state.projectRoot, agentId = managed.state.agentId;
    if (!root || !agentId || !messageId) return false;
    const recorded = this.context.workspaceState?.get<Record<string, readonly DocsAuditRecord[]>>(DOCS_AUDIT_RECORDS_KEY)?.[root];
    if (recorded?.some(record => record.messageId === messageId)) return true;
    if (this.docsAuditOfferedTo !== managed.state.panelId) return false;
    let accepted = false;
    await this.writeDocsAudit(async () => {
      if (!docsAuditDue(this.docsAudit(), Date.now())) return;
      const records = this.context.workspaceState?.get<Record<string, readonly DocsAuditRecord[]>>(DOCS_AUDIT_RECORDS_KEY) ?? {};
      const existing = records[root] ?? [];
      if (existing.some(record => record.messageId === messageId)) { accepted = true; return; }
      const requestedAt = Date.now();
      await this.context.workspaceState?.update(DOCS_AUDIT_RECORDS_KEY, { ...records, [root]: [...existing, { messageId, requestedAt, agentId }] });
      await this.context.workspaceState?.update(DOCS_AUDIT_KEY, { ...this.docsAudit(), lastRunAt: requestedAt });
      this.docsAuditOfferedTo = undefined;
      accepted = true;
    });
    this.controlCenters?.documentsChanged(root);
    return accepted;
  }

  private async failDocsAudit(root: string, messageId: string): Promise<void> {
    await this.writeDocsAudit(async () => {
      const records = this.context.workspaceState?.get<Record<string, readonly DocsAuditRecord[]>>(DOCS_AUDIT_RECORDS_KEY) ?? {};
      if (!records[root]?.some(record => record.messageId === messageId)) return;
      await this.context.workspaceState?.update(DOCS_AUDIT_RECORDS_KEY, { ...records, [root]: records[root]!.map(record => record.messageId === messageId ? { ...record, submissionFailed: true } : record) });
    });
    this.controlCenters?.documentsChanged(root);
  }

  /** Resolve message references through the runtime, including routed sessions, without copying result text. */
  private async docsAuditRecords(root: string): Promise<readonly DocsAuditRecord[]> {
    await this.docsAuditWrite;
    const records = this.context.workspaceState?.get<Record<string, readonly DocsAuditRecord[]>>(DOCS_AUDIT_RECORDS_KEY)?.[root] ?? [];
    if (!records.length) return [];
    const client = await this.controlCenterClient(root).catch(() => undefined);
    if (!client) return records.map(record => ({ ...record, status: !record.runId && record.submissionFailed ? "failed" : "unavailable" }));
    const resolved = new Map<string, { agentId: string; runId: string }>();
    const failed = new Set<string>();
    for (const agentId of new Set(records.filter(record => !record.runId).map(record => record.agentId))) {
      try {
        if (!client.messageAcceptances) throw new Error("Message references are unavailable in this runtime");
        const found = await client.messageAcceptances(records.filter(record => !record.runId && record.agentId === agentId).map(record => record.messageId), agentId);
        for (const [id, run] of Object.entries(found)) resolved.set(id, { agentId: run.agentId, runId: run.runId });
      } catch { failed.add(agentId); }
    }
    // Cache only durable acceptance identities. Never cache status or report text as another source of truth.
    if (resolved.size) await this.writeDocsAudit(async () => {
      const saved = this.context.workspaceState?.get<Record<string, readonly DocsAuditRecord[]>>(DOCS_AUDIT_RECORDS_KEY) ?? {};
      await this.context.workspaceState?.update(DOCS_AUDIT_RECORDS_KEY, { ...saved, [root]: (saved[root] ?? []).map(record => ({ ...record, ...resolved.get(record.messageId) })) });
    });
    return Promise.all(records.map(async record => {
      const accepted = { ...record, ...resolved.get(record.messageId) };
      const status = accepted.runId ? await client.status(accepted.agentId, accepted.runId).then(run => run.status, () => "unavailable")
        : record.submissionFailed ? "failed" : failed.has(record.agentId) ? "unavailable" : "pending";
      return { ...accepted, status };
    }));
  }

  /** Offer a due periodic check to one open Main chat; the webview sends it when the chat is idle. */
  private async offerDocsAudit(): Promise<void> {
    const now = Date.now();
    if (!docsAuditDue(this.docsAudit(), now) || now - this.docsAuditOfferedAt < DOCS_AUDIT_CHECK_MS) return;
    const panels = [...this.panels.values()].filter(panel => !panel.disposed && (panel.state.role ?? "main") === "main" && panel.state.agentId);
    const target = panels.find(panel => panel.state.panelId === this.docsAuditOfferedTo)
      ?? panels.find(panel => panel.state.panelId === this.activePanelId) ?? panels[0];
    if (!target) return;
    this.docsAuditOfferedTo = target.state.panelId;
    this.docsAuditOfferedAt = now;
    await this.post(target.panel, { type: "docsAudit.due" });
  }

  private ensureDocsAuditTimer(): void {
    if (this.docsAuditTimer) return;
    this.docsAuditTimer = setInterval(() => { void this.offerDocsAudit().catch(() => undefined); }, DOCS_AUDIT_CHECK_MS);
    (this.docsAuditTimer as { unref?: () => void }).unref?.();
  }

  private workIsolation(): boolean {
    return this.context.workspaceState?.get<boolean>(WORK_ISOLATION_KEY) === true;
  }

  /** Owner sessions with their own Work isolation value; a session without one uses the project's value. */
  private sessionWorkIsolation(): Readonly<Record<string, boolean>> {
    const stored = this.context.workspaceState?.get<unknown>(SESSION_WORK_ISOLATION_KEY);
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
    return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
  }

  private async saveComposerPreferences(state: ChatPanelState): Promise<void> {
    // A child chat override must not replace the Main composer defaults.
    if (state.role && state.role !== "main") return;
    await this.context.globalState.update(COMPOSER_PREFERENCES_KEY, {
      agentPermissions: state.agentPermissions,
      agentFastModes: state.agentFastModes,
      businessMode: "normal",
      taskMode: "direct",
      fastMode: state.fastMode === true,
      goalMode: false,
      workLoopMode: false
    } satisfies ComposerPreferences);
  }

  private async selectSession(managed: ManagedPanel, agentId: string): Promise<void> {
    if ((managed.state.role ?? "main") !== "main") {
      await this.post(managed.panel, {
        type: "host.notice",
        level: "warning",
        text: localize("ui.other.main.agent.sessions.can.only.be.loaded.from.a.main.agent.panel")
      });
      return;
    }
    if (managed.controllerInitialization) await managed.controllerInitialization;
    if (managed.disposed) return;
    if (managed.controller?.running || managed.controller?.queueLength || managed.pendingMessageIds?.size) {
      await this.post(managed.panel, {
        type: "host.notice",
        level: "warning",
        text: localize("ui.load.another.session.after.the.current.run.finishes")
      });
      return;
    }
    const existing = [...this.panels.values()].find(candidate =>
      candidate !== managed && !candidate.disposed && this.sameProject(candidate.state, managed.state) && candidate.state.agentId === agentId);
    if (existing) {
      existing.panel.reveal(undefined, true);
      return;
    }
    const connection = await this.connectPanelRuntime(managed);
    if (managed.disposed) return;
    if (!connection.available) {
      await this.post(managed.panel, { type: "host.notice", level: "error", text: connection.diagnostic });
      return;
    }
    try {
      const sessions = await connection.client.listSessions();
      if (managed.disposed) return;
      const selectedSession = sessions.find((session) => session.agentId === agentId && !this.removedChat({ ...managed.state, agentId }));
      if (!selectedSession) {
        await this.post(managed.panel, {
          type: "host.notice",
          level: "warning",
          text: localize("ui.the.selected.main.agent.session.was.not.found.in.the.current.project")
        });
        await this.post(managed.panel, { type: "sessions.list", sessions });
        return;
      }
      if (managed.controller?.running || managed.controller?.queueLength || managed.pendingMessageIds?.size) {
        await this.post(managed.panel, {
          type: "host.notice",
          level: "warning",
          text: localize("ui.load.another.session.after.the.current.run.finishes")
        });
        return;
      }
      const claimed = [...this.panels.values()].find(candidate =>
        candidate !== managed && !candidate.disposed && this.sameProject(candidate.state, managed.state) && candidate.state.agentId === agentId);
      if (claimed) {
        claimed.panel.reveal(undefined, true);
        return;
      }
      managed.controller?.dispose();
      managed.startedMessages = [];
      managed.semanticSessions?.dispose();
      managed.semanticSessions = undefined;
      managed.controller = undefined;
      managed.runtimeClient = connection.client;
      managed.executionMode = undefined;
      managed.executionModeExplicit = false;
      managed.state = {
        ...managed.state, agentId, conversationId: selectedSession.conversationId,
        contextUsedTokens: undefined, contextWindowTokens: undefined, weeklyUsedPercent: undefined, fiveHourUsedPercent: undefined,
        weeklyResetsAt: undefined, fiveHourResetsAt: undefined
      };
      await this.post(managed.panel, { type: "execution.updated", mode: managed.executionMode });
      if (managed.disposed) return;
      await this.rememberAgent(managed.state);
      if (managed.disposed) return;
      await this.post(managed.panel, { type: "session.bound", agentId, reset: true, conversationId: selectedSession.conversationId });
      if (managed.disposed) return;
      await this.restoreConversationHistory(managed, connection.client);
      if (managed.disposed) return;
      await this.reconnectController(managed);
      if (managed.disposed) return;
      await this.refreshWorktree(managed);
      const capabilities = await connection.client.capabilities(agentId);
      if (managed.disposed) return;
      await this.post(managed.panel, { type: "capabilities.updated", capabilities });
      if (managed.disposed) return;
      await this.post(managed.panel, { type: "execution.updated", mode: capabilities.executionMode });
      if (managed.disposed) return;
      const observed = await connection.client.goal(agentId, "get");
      if (managed.disposed) return;
      await this.post(managed.panel, { type: "goal.updated", goal: observed.goal ?? null, error: observed.error });
    } catch (error) {
      if (managed.disposed) return;
      await this.post(managed.panel, {
        type: "host.notice",
        level: "error",
        text: error instanceof Error ? error.message : String(error)
      });
    }
  }

  private async ensureController(managed: ManagedPanel): Promise<void> {
    if (managed.disposed || managed.controller) return;
    if (!managed.controllerInitialization) {
      managed.controllerInitialization = this.createController(managed).finally(() => { managed.controllerInitialization = undefined; });
    }
    await managed.controllerInitialization;
  }

  private async reconnectController(managed: ManagedPanel): Promise<void> {
    if (managed.disposed) return;
    await this.ensureController(managed);
    if (managed.disposed) return;
    await managed.controller?.reconnect();
  }

  private async createController(managed: ManagedPanel): Promise<void> {
    if (!managed.disposed && !managed.controller) {
      const connection = await this.connectPanelRuntime(managed);
      if (managed.disposed) return;
      if (!connection.available) {
        await this.post(managed.panel, { type: "host.notice", level: "error", text: connection.diagnostic });
        await this.post(managed.panel, { type: "run.state", running: false });
        return;
      }
      if (!managed.state.projectRoot && connection.projectRoot) {
        managed.state = { ...managed.state, projectRoot: connection.projectRoot };
        await this.rememberProjectBinding(managed.state);
        await this.rememberAgent(managed.state);
        if (managed.disposed) return;
      }
      managed.runtimeClient = connection.client;
      const controllerLog = hostLog.child("controller");
      managed.controller = new ChatSessionController(this.chatOutbox(managed)?.wrap(connection.client) ?? connection.client, {
        onBound: (agentId) => {
          controllerLog.info("session.bound", { panelId: managed.state.panelId, agentId });
          managed.state = { ...managed.state, agentId, contextUsedTokens: undefined, contextWindowTokens: undefined, weeklyUsedPercent: undefined, fiveHourUsedPercent: undefined,
            weeklyResetsAt: undefined, fiveHourResetsAt: undefined };
          this.rememberAgent(managed.state);
          const key = this.deliveryStorageKey("agentFactory.background.", managed.state);
          if (!this.context.workspaceState?.get(key)) void this.deliveries.persistTerminalDeliveries(key, {}, () => !managed.disposed, true);
          void this.post(managed.panel, { type: "execution.updated", mode: managed.executionMode ?? this.defaultExecutionMode() });
          void this.post(managed.panel, { type: "session.bound", agentId });
          this.scheduleAgentList(managed, true);
        },
        onRunningChanged: (running) => {
          controllerLog.info("run.state", { panelId: managed.state.panelId, agentId: managed.state.agentId, running, runId: managed.controller?.runId, queued: managed.controller?.queueLength });
          this.notifyAgents();
          if (running) managed.botContext = "working";
          else if (managed.botContext === "working") managed.botContext = "idle";
          this.bots.reactBot(managed);
          this.bots.broadcastCompanion();
          // When Main stops, keep its current frame until the immediate durable child refresh
          // confirms whether delegated Work or Verification is still active.
          if (running || !managed.state.agentId || (managed.state.role ?? "main") !== "main") {
            this.refreshTabLoading(managed);
          }
          void this.post(managed.panel, { type: "run.state", running });
          this.scheduleAgentList(managed, !running);
          if (!running) void this.refreshWorktree(managed);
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
          void this.post(managed.panel, { type: "queue.updated", count });
        },
        onOutput: (output) => {
          void this.post(managed.panel, { type: "chat.output", output });
          // Owners named in the owners' room are read after an owner's run ends (Human 2026-11-10, message 7ad508f1).
          if (managed.ownerWaker) {
            for (const run of output.runs) {
              if (!run.agentId) continue;
              // The room is read before an ended answer is forgotten, so a reply in it does not start its starter again.
              if (run.final) (managed.ownersFinished ??= new Set()).add(run.agentId);
              else if (managed.ownerWaker.pending().has(run.agentId)) { managed.ownerWaker.ran(run.agentId); this.postSessions(managed); }
            }
            if (output.runs.some(run => run.final)) this.scheduleOwnerScan(managed);
          }
          if (managed.state.projectRoot) this.controlCenterWindows().recordFlow(managed.state.projectRoot, managed.state.panelId, managed.state.title, { output }, this.recordedFlowRole(managed.state));
          this.scheduleSessions(managed);
        },
        onRoute: (route) => {
          void this.recordRoutingFailure(managed, route);
          void this.post(managed.panel, { type: "chat.route", route });
          if (managed.state.projectRoot) this.controlCenterWindows().recordFlow(managed.state.projectRoot, managed.state.panelId, managed.state.title, { route }, this.recordedFlowRole(managed.state));
          this.postSessions(managed);
        },
        onAssistantText: (responseText, phase, runId, localization) => {
          void this.post(managed.panel, { type: "chat.assistant", text: responseText, phase, runId, ...(localization ? { localization: { text: localization } } : {}) });
        },
        onAssistantDelta: (delta) => {
          void this.post(managed.panel, { type: "chat.delta", ...delta });
        },
        onInterviewQuestion: (question, runId) => {
          this.notifyRun(managed, "decision", `${runId}:${question.id}`);
          void this.post(managed.panel, { type: "interview.question", question, runId });
        },
        onDecision: (runId, canApprove, approval) => {
          controllerLog.info("decision.pending", { panelId: managed.state.panelId, agentId: managed.state.agentId, runId, canApprove, irreversible: approval?.irreversible?.length });
          if (runId) this.notifyRun(managed, "decision", runId);
          void this.post(managed.panel, { type: "decision.pending", runId, canApprove, ...(approval ? { approval } : {}) });
        },
        onHumanDecision: (text, submission) => {
          void this.post(managed.panel, { type: "chat.human-decision", text, submission });
        },
        onProgress: (progressText) => {
          void this.post(managed.panel, { type: "run.progress", text: progressText });
        },
        onUsage: (usedTokens, contextWindowTokens, weeklyUsedPercent, fiveHourUsedPercent, weeklyResetsAt, fiveHourResetsAt) => {
          const limits = { weeklyUsedPercent, fiveHourUsedPercent, weeklyResetsAt, fiveHourResetsAt };
          managed.state = { ...managed.state, contextUsedTokens: usedTokens, contextWindowTokens, ...limits };
          void this.post(managed.panel, { type: "context.usage", usedTokens, contextWindowTokens, ...limits });
        },
        onAccountLimits: (limits) => void this.usage.recordAccountLimits(limits),
        onActivity: (activity) => {
          void this.post(managed.panel, { type: "run.activity", ...activity });
        },
        onGoal: (goal, error) => {
          void this.post(managed.panel, { type: "goal.updated", goal, error });
        },
        onStatusObserved: (status) => {
          controllerLog.info("run.status", { panelId: managed.state.panelId, agentId: managed.state.agentId, runId: managed.controller?.runId, status });
          if (managed.state.projectRoot && ["completed", "failed", "cancelled", "needs-human-decision"].includes(status)) this.controlCenters?.documentsChanged(managed.state.projectRoot);
          if ((status === "completed" || status === "failed") && managed.controller?.runId) this.notifyRun(managed, status, managed.controller.runId);
          if (status === "completed" || status === "failed") {
            managed.botContext = status;
            this.bots.recordOutcome(status);
          }
          this.bots.broadcastCompanion();
          void this.post(managed.panel, { type: "run.observed", status });
          this.scheduleAgentList(managed);
        },
        onError: (message, level = "error") => {
          controllerLog[level === "cancelled" ? "info" : "error"]("run.error", { panelId: managed.state.panelId, agentId: managed.state.agentId, runId: managed.controller?.runId, level, notice: message });
          void this.post(managed.panel, { type: "host.notice", level, text: message });
        }
      }, managed.state.agentId, {
        maxSessions: (managed.state.role ?? "main") === "main" ? this.concurrentSessions() : 1,
        conductorChat: (managed.state.role ?? "main") === "main" && this.isConductorChat(managed.state),
        sessionLabel: agentId => managed.state.projectRoot
          ? this.controlCenterWindows().sessionLabel(managed.state.projectRoot, managed.state.panelId, agentId) : undefined,
        sessionByNumber: number => managed.state.projectRoot
          ? this.controlCenterWindows().sessionIdentities(managed.state.projectRoot, managed.state.panelId).find(session => session.number === number)?.agentId : undefined,
        sessionIdentity: agentId => managed.state.projectRoot
          ? this.controlCenterWindows().sessionIdentity(managed.state.projectRoot, managed.state.panelId, agentId) : undefined,
        sessionOwners: () => managed.state.projectRoot
          ? this.controlCenterWindows().sessionIdentities(managed.state.projectRoot, managed.state.panelId) : [],
        sessionClosed: agentId => Boolean(managed.state.projectRoot)
          && this.controlCenterWindows().sessionClosed(managed.state.projectRoot!, managed.state.panelId, agentId),
        // "숨긴 담당자" (Human 2026-11-25, message c405bef5): the owner window's saved owner count, read at each decision.
        sessionHidden: agentId => Boolean(managed.state.projectRoot)
          && this.controlCenterWindows().sessionHidden(managed.state.projectRoot!, agentId),
        sessionsFull: () => {
          if (!managed.state.projectRoot) return false;
          const display = this.controlCenterWindows().sessionDisplay(managed.state.projectRoot);
          return display.open >= display.count;
        },
        sessionStarted: agentId => !managed.state.projectRoot
          || this.controlCenterWindows().sessionStarted(managed.state.projectRoot, managed.state.panelId, agentId),
        sessionWorkIsolation: agentId => this.sessionWorkIsolation()[agentId],
        // The owner window's per-owner model (Human 2026-11-18, messages fa92db87 and f5f79959).
        sessionModel: agentId => this.ownerSessionModel(managed, agentId),
        sessionModelReset: agentId => { void this.resetOwnerModel(managed, agentId, "owner", "provider-moved"); },
        ...((managed.state.role ?? "main") === "main" ? { routingRecord: this.routingLog(managed, connection.client).record } : {}),
        refreshSessionLabels: () => managed.state.projectRoot
          ? this.controlCenterWindows().refreshConductorLabels(managed.state.projectRoot) : Promise.resolve(),
        ...((managed.state.role ?? "main") === "main" ? { migrateSession: (agentId: string, model: string, reasoningEffort: ExecutionOptions["reasoningEffort"]) =>
          this.migrateChatSession(managed, connection.client, agentId, model, reasoningEffort) } : {}),
        ...((managed.state.role ?? "main") === "main" ? { sessionProvider: async (agentId: string) =>
          (await connection.client.capabilities(agentId, undefined))?.send.sessionProvider } : {}),
        ...((managed.state.role ?? "main") === "main" ? { semanticInference: async (prompt, schema, execution, signal, role) => {
          const settings = semanticExecution({ ...(execution.model ? execution : { ...execution, model: managed.state.model,
            reasoningEffort: managed.state.reasoning, fast: managed.state.fastMode }),
            agentModels: execution.agentModels ?? semanticProfileModels(this.agentSettingsFromState(managed.state)) }, role);
          // The development test bridge records router/editor input, every attempt and the outcome for its chat only.
          const panelId = managed.state.panelId, started = Date.now(), call = randomUUID();
          const tap = (record: Record<string, unknown>) => this.debugTap?.inference(panelId, { call, role, messageId: execution.messageId, ...record });
          tap({ phase: "started", model: settings.model, reasoningEffort: settings.reasoningEffort, fast: settings.fast, prompt, schema });
          try {
            const sessions = managed.semanticSessions ??= new ChatSemanticSessions(event => {
              this.debugTap?.inference(panelId, { kind: "session", ...event });
              if (managed.disposed || managed.semanticSessions !== sessions) return;
              const active = managed.semanticActiveRoles ??= new Set<string>();
              if (event.phase === "started") active.add(event.role);
              if (["completed", "failed"].includes(event.phase)) active.delete(event.role);
              this.refreshTabLoading(managed);
            });
            const value = await sessions.run(role, prompt, schema, settings, signal, attempt => tap({ phase: "attempt", ...attempt }));
            tap({ phase: "completed", durationMs: Date.now() - started, value });
            return value;
          } catch (error) {
            tap({ phase: "failed", durationMs: Date.now() - started, error: describeError(error) });
            throw error;
          }
        } } : {})
      });
    }
  }

  private async refreshWorktree(managed: ManagedPanel): Promise<void> {
    try {
      const connection = await this.connectPanelRuntime(managed);
      if (!connection.available || managed.disposed) return;
      const supported = (await connection.client.capabilities(managed.state.agentId)).submit.worktrees === true && (managed.state.role ?? "main") === "main";
      const agentId = managed.state.agentId;
      const value = supported && agentId && connection.client.worktree ? await connection.client.worktree(agentId, "status") : undefined;
      if (managed.disposed || managed.state.agentId !== agentId) return;
      managed.worktree = value;
      await this.post(managed.panel, { type: "worktree.updated", value, supported });
      if (value) await this.post(managed.panel, { type: "branch.updated", branch: value.branch ?? undefined });
    } catch (error) {
      await this.post(managed.panel, { type: "host.notice", level: "error", text: localize("worktree.failed", error instanceof Error ? error.message : String(error)) });
    }
  }

  private async warnDirectBranch(managed: ManagedPanel): Promise<void> {
    const pending = this.branchNoticeWrite.then(() => this.updateDirectBranchNotice(managed));
    this.branchNoticeWrite = pending.catch(() => {});
    await pending;
  }

  private async updateDirectBranchNotice(managed: ManagedPanel): Promise<void> {
    if (!vscode.workspace.getConfiguration("agentFactory").get<boolean>("workUnits.warnDefaultBranch", true)) return;
    const root = managed.worktree?.workingDirectory ?? managed.state?.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) return;
    try {
      const evidence = await directBranchEvidence(root);
      const key = "agentFactory.workUnit.warning." + evidence.key;
      const previous = this.context.globalState.get<{ shown: boolean; operations: string[] }>(key);
      const completed = previous && evidence.operations.some(operation => !previous.operations.includes(operation));
      const shown = previous?.shown && !completed;
      if (["main", "master"].includes(evidence.branch) && !shown) {
        await this.context.globalState.update(key, { shown: true, operations: evidence.operations });
        // This is an informational notice, not a submission approval. VS Code
        // resolves it on dismissal; holding the shared chain would stall all sends.
        void vscode.window.showInformationMessage(localize("unit.direct.notice", evidence.branch)).then(undefined, () => {});
      } else await this.context.globalState.update(key, { shown: Boolean(shown), operations: evidence.operations });
    } catch { /* Without Git evidence, do not infer a completed push or merge. */ }
  }

  private async changeWorktree(managed: ManagedPanel, action: "create" | "merge", draft?: { repository: string; name: string; base: string }): Promise<void> {
    let targetPanel = managed;
    try {
      if ((managed.state.role ?? "main") !== "main" || managed.pendingMessageIds?.size || managed.controller?.running || managed.controller?.queueLength) throw new Error(localize("worktree.busy"));
      const connection = await this.connectPanelRuntime(managed);
      if (!connection.available) throw new Error(connection.diagnostic);
      const repositories = await connection.client.worktreeRepositories?.();
      if (!repositories) throw new Error(localize("worktree.unsupported"));
      await this.post(managed.panel, { type: "worktree.updated", value: managed.worktree, busy: true });
      let options: AgentClientTypes.WorktreeOptions;
      if (action === "create") {
        const repo = repositories.find(r => r.path === draft?.repository);
        if (!repo || !draft) throw new Error(localize("unit.pick.repository"));
        const name = draft.name.trim(), branch = workUnitBranch(name);
        if (!name) throw new Error(localize("unit.name.required"));
        if (!repo.branches.includes(draft.base)) throw new Error(localize("unit.base"));
        const invalid = await validateUnitBranch(repo.path, branch);
        if (invalid) throw new Error(invalid);
        let summary = "";
        if (managed.state.agentId && connection.client.history) {
          const history = await connection.client.history(managed.state.agentId, { limit: 50 });
          summary = history.messages.filter(m => m.type === "user" || m.phase === "final").slice(-8)
            .map(m => {
              const text = workUnitContextText(m.text);
              return text ? `${localize(m.type === "user" ? "unit.summary.request" : "unit.summary.result")}: ${text}` : "";
            }).filter(Boolean).join("\n\n");
        }
        const state = { ...createDraftChatState(this.newChatPreferences()), role: "main" as const, title: name.trim(), projectRoot: managed.state.projectRoot };
        const panel = createLoadingWebviewPanel(this.viewType, state.title, vscode.ViewColumn.Active, this.webviewOptions(state.panelId));
        await this.attach(panel, state, connection.client);
        targetPanel = this.panels.get(state.panelId)!;
        targetPanel.initialPrompt = summary;
        targetPanel.executionMode = managed.executionMode ?? this.defaultExecutionMode();
        await this.ensureController(targetPanel);
        options = { repository: repo.path, name: name.trim(), branch, base: draft.base, changes: "keep" };
      } else {
        await this.ensureController(managed);
        const tree = managed.worktree?.worktree;
        const repo = repositories.find(r => r.path === tree?.repositoryRoot) ?? repositories[0];
        if (!tree || !repo) throw new Error(localize("unit.merge.missing"));
        const target = await vscode.window.showQuickPick(repo.branches.filter(b => b !== tree.branch).sort((a, b) => Number(b === tree.targetBranch) - Number(a === tree.targetBranch)).map(label => ({ label, picked: label === tree.targetBranch })), { title: localize("unit.merge.target"), placeHolder: tree.targetBranch });
        if (!target) return;
        const diff = await unitGit(repo.path, ["diff", "--stat", `refs/heads/${target.label}...refs/heads/${tree.branch}`, "--"]);
        const confirmed = await vscode.window.showWarningMessage(localize("unit.merge.review", tree.branch, target.label, diff || localize("unit.merge.empty")), { modal: true }, localize("unit.merge.confirm"));
        if (!confirmed) return;
        options = { target: target.label };
      }
      if (!targetPanel.controller) throw new Error(localize("worktree.unsupported"));
      targetPanel.worktree = await targetPanel.controller.changeWorktree(action, { ...options,
        executionMode: targetPanel.executionMode ?? this.defaultExecutionMode(), ...(targetPanel.state.model ? { model: targetPanel.state.model } : {}) });
      const tree = targetPanel.worktree.worktree;
      if (action === "create" && tree) {
        const folders = vscode.workspace.workspaceFolders ?? [];
        if (!folders.some(f => f.uri.fsPath === tree.path) && !vscode.workspace.updateWorkspaceFolders(folders.length, 0, { uri: vscode.Uri.file(tree.path), name: tree.name ?? tree.branch })) throw new Error(localize("unit.explorer.add.failed"));
        if (targetPanel.initialPrompt) { await this.post(targetPanel.panel, { type: "composer.prefill", text: targetPanel.initialPrompt }); targetPanel.initialPrompt = undefined; }
      } else if (tree?.cleaned) {
        const index = vscode.workspace.workspaceFolders?.findIndex(f => f.uri.fsPath === tree.path) ?? -1;
        if (index >= 0 && !vscode.workspace.updateWorkspaceFolders(index, 1)) throw new Error(localize("unit.explorer.remove.failed"));
      }
      if (action === "create") await this.post(managed.panel, { type: "worktree.created", created: true });
      await this.post(targetPanel.panel, { type: "host.notice", level: "info", text: localize(action === "create" ? "worktree.created.notice" : "worktree.merged.notice") });
    } catch (error) {
      if (action === "create") {
        await this.post(managed.panel, { type: "worktree.created", created: Boolean(targetPanel !== managed && targetPanel.worktree?.worktree), error: error instanceof Error ? error.message : String(error) });
        if (targetPanel !== managed && !targetPanel.worktree?.worktree) targetPanel.panel.dispose();
      } else await this.post(targetPanel.panel, { type: "host.notice", level: "error", text: localize("worktree.failed", error instanceof Error ? error.message : String(error)) });
    } finally {
      await this.refreshWorktree(targetPanel);
      await this.post(managed.panel, { type: "worktree.updated", value: managed.worktree, busy: false });
    }
  }

  private readonly conversationClears = new WeakMap<ManagedPanel, Promise<void>>();

  /**
   * The Human resets one owner session's conversation of a conductor chat, the primary one included (Human 2026-11-15,
   * message fcda0521: per owner, not the whole chat). The chat's timeline, waiting messages, numbers and helper work stay;
   * a working owner stops first when the Human chooses so. The timeline keeps reading the owner's earlier conversation.
   */
  private async resetOwnerSession(managed: ManagedPanel, agentId: string): Promise<void> {
    const root = managed.state.projectRoot;
    const conductor = Boolean(root) && this.flowSessionRole(managed.state) === "conductor";
    const session = conductor
      ? this.controlCenterWindows().sessionIdentities(root!, managed.state.panelId).find(item => item.agentId === agentId && !item.closed) : undefined;
    if (!conductor || !session && agentId !== managed.state.agentId) throw new Error(localize("sessionTabs.reset.unavailable"));
    await this.ensureController(managed);
    const controller = managed.controller;
    if (!controller) throw new Error(localize("sessionTabs.reset.unavailable"));
    const name = session?.number ?? agentId;
    const running = controller.sessionRunning(agentId);
    const confirm = localize(running ? "sessionTabs.reset.stop" : "sessionTabs.reset.confirm");
    const choice = await vscode.window.showWarningMessage(localize("sessionTabs.reset.question", name),
      { modal: true, detail: localize("sessionTabs.reset.detail") }, confirm);
    if (choice !== confirm || managed.disposed || managed.controller !== controller) return;
    const primary = agentId === managed.state.agentId;
    hostLog.info("session.reset.requested", { panelId: managed.state.panelId, agentId, primary, stop: running });
    const failed = (error: unknown) => this.post(managed.panel, { type: "host.notice", level: "error",
      text: localize("sessionTabs.reset.failed", name, error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error)) });
    try {
      const connection = await this.connectPanelRuntime(managed);
      const previous = (connection.available ? await connection.client.sessionConversationId?.(agentId).catch(() => undefined) : undefined)
        ?? (primary ? managed.state.conversationId : undefined);
      if (running) await controller.stopSession(agentId);
      const reset = await controller.resetSession(agentId);
      if (managed.disposed || managed.controller !== controller) return;
      if (reset) {
        const earlier = managed.state.sessionConversations?.[agentId] ?? [];
        const sessionConversations = previous && previous !== reset.conversationId && !earlier.includes(previous)
          ? { ...managed.state.sessionConversations, [agentId]: [...earlier, previous] } : managed.state.sessionConversations;
        const before = managed.state.conversationId;
        managed.state = { ...managed.state, ...(sessionConversations ? { sessionConversations } : {}),
          // The primary session's conversation is the chat's; inputs still waiting move with it.
          ...(primary ? { conversationId: reset.conversationId, contextUsedTokens: undefined, contextWindowTokens: undefined } : {}) };
        if (primary && before) {
          await managed.chatSendPreparation?.catch(() => undefined);
          await this.chatOutbox(managed)?.rescope(before, reset.conversationId);
        }
        await this.rememberAgent(managed.state);
        if (managed.disposed) return;
        if (primary) await this.post(managed.panel, { type: "conversation.rebound", agentId, conversationId: reset.conversationId });
      }
      hostLog.info("session.reset", { panelId: managed.state.panelId, agentId, conversationId: reset?.conversationId });
      await this.post(managed.panel, { type: "host.notice", level: "info", text: localize("sessionTabs.reset.done", name) });
      this.postSessions(managed, true);
    } catch (error) {
      hostLog.warn("session.reset.failed", { panelId: managed.state.panelId, agentId, error: describeError(error) });
      if (!managed.disposed) await failed(error);
    }
  }

  /** Owners whose conversation is being compacted now, per chat, for the owner window's progress mark. */
  private readonly ownerCompactions = new WeakMap<ManagedPanel, Set<string>>();

  /**
   * The Human compacts one owner session's conversation now (Human 2026-11-16, message cc65f550), the primary one included.
   * Unlike a reset nothing is asked first: the owner keeps the gist of its conversation and only its context shrinks. A
   * working owner is not compacted and nothing is stopped for it. The outcome is one line in the chat.
   */
  private async compactOwnerSession(managed: ManagedPanel, agentId: string): Promise<void> {
    const root = managed.state.projectRoot;
    const conductor = Boolean(root) && this.flowSessionRole(managed.state) === "conductor";
    const session = conductor
      ? this.controlCenterWindows().sessionIdentities(root!, managed.state.panelId).find(item => item.agentId === agentId && !item.closed) : undefined;
    if (!conductor || !session && agentId !== managed.state.agentId) throw new Error(localize("sessionTabs.compact.unavailable"));
    await this.ensureController(managed);
    const controller = managed.controller;
    if (!controller) throw new Error(localize("sessionTabs.compact.unavailable"));
    const name = session?.number ?? agentId, primary = agentId === managed.state.agentId;
    const compacting = this.ownerCompactions.get(managed) ?? new Set<string>();
    this.ownerCompactions.set(managed, compacting);
    if (compacting.has(agentId)) throw new Error(localize("sessionTabs.compact.busy"));
    compacting.add(agentId);
    this.controlCenterWindows().ownersChanged(root!);
    hostLog.info("session.compact.requested", { panelId: managed.state.panelId, agentId, primary });
    const notice = (level: "info" | "error", text: string) => managed.disposed ? Promise.resolve() : this.post(managed.panel, { type: "host.notice", level, text });
    try {
      const result = await controller.compactSession(agentId);
      hostLog.info("session.compact", { panelId: managed.state.panelId, agentId, status: result.status, before: result.before?.usedTokens, after: result.after?.usedTokens });
      if (result.status !== "compacted") {
        const reason = localize(result.status === "busy" ? "sessionTabs.compact.running" : result.status === "unsupported" ? "sessionTabs.compact.unsupported" : "sessionTabs.compact.empty");
        await notice("error", localize("sessionTabs.compact.failed", name, reason));
        return;
      }
      if (primary && result.after && !managed.disposed) {
        managed.state = { ...managed.state, contextUsedTokens: result.after.usedTokens,
          ...(result.after.contextWindowTokens ? { contextWindowTokens: result.after.contextWindowTokens } : {}) };
        await this.rememberAgent(managed.state);
      }
      await notice("info", result.before && result.after
        ? localize("sessionTabs.compact.doneTokens", name, tokenCount(result.before.usedTokens), tokenCount(result.after.usedTokens))
        : localize("sessionTabs.compact.done", name));
    } catch (error) {
      hostLog.warn("session.compact.failed", { panelId: managed.state.panelId, agentId, error: describeError(error) });
      await notice("error", localize("sessionTabs.compact.failed", name, error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error)));
    } finally {
      compacting.delete(agentId);
      this.controlCenterWindows().ownersChanged(root!);
      this.controlCenterWindows().ownerContextChanged(root!);
      if (!managed.disposed) this.postSessions(managed, true);
    }
  }

  private async transitionConversation(managed: ManagedPanel): Promise<void> {
    const clearing = this.conversationClears.get(managed);
    if (clearing) return clearing;
    if (managed.sessionTransition) await managed.sessionTransition;
    const transition = Promise.resolve().then(async () => {
      try {
        await this.post(managed.panel, { type: "conversation.clearing", busy: true });
        await this.clearConversation(managed);
      } catch (error) {
        await this.post(managed.panel, {
          type: "host.notice", level: "error",
          text: localize("ui.unable.to.clear.the.conversation.0", error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error))
        });
      } finally {
        await this.post(managed.panel, { type: "conversation.clearing", busy: false });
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

  private async clearConversation(managed: ManagedPanel): Promise<void> {
    await this.ensureController(managed);
    if (!managed.controller) return;
    const controller = managed.controller, ownerState = managed.state;
    let conversationId = ownerState.conversationId;
    const current = () => !managed.disposed && managed.controller === controller && managed.state.agentId === ownerState.agentId &&
      managed.state.conversationId === conversationId && this.sameProject(managed.state, ownerState);
    if (!current()) return;
    try {
      if (!current()) return;
      const reset = await controller.resetConversation();
      if (!current()) return;
      managed.semanticSessions?.dispose();
      managed.semanticSessions = undefined;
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
      await this.rememberAgent(managed.state);
      if (!current()) return;
      await this.post(managed.panel, { type: "conversation.cleared", conversationId: reset.conversationId });
      const refreshedConnection = await this.connectPanelRuntime(managed);
      const refreshed = refreshedConnection.available
        ? await refreshedConnection.client.capabilities(managed.state.agentId, managed.state.model).catch(() => undefined)
        : undefined;
      if (!current()) return;
      if (refreshed) await this.post(managed.panel, { type: "capabilities.updated", capabilities: refreshed });
      this.scheduleAgentList(managed, true);
    } catch (error) {
      if (!current()) return;
      await this.post(managed.panel, {
        type: "host.notice", level: "error",
        text: localize("ui.unable.to.clear.the.conversation.0", error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error))
      });
    }
  }

  private async restoreConversationHistory(managed: ManagedPanel, client: AgentClientTypes.AgentRuntimeClient, before?: string, session?: string): Promise<void> {
    const agentId = managed.state.agentId;
    if (!agentId || !client.history) return;
    try {
      // A session tab pages through exactly one Main session of this chat (Human 2026-11-08, "지휘자 세션 탭").
      if (session && !(await client.chatSessionIds?.(agentId).catch(() => [agentId]) ?? [agentId]).includes(session)) return;
      const history = session ? await this.sessionHistory(client, session, before, managed.state.conversationId, managed.state.sessionConversations?.[session])
        : await this.chatHistory(client, agentId, before, managed.state.sessionConversations);
      if (managed.disposed || managed.state.agentId !== agentId ||
          history.conversationId !== managed.state.conversationId) return;
      await this.post(managed.panel, { type: "conversation.history", agentId, history, ...(session ? { session } : {}) });
    } catch (error) {
      if (managed.disposed || managed.state.agentId !== agentId) return;
      await this.post(managed.panel, { type: "host.notice", level: "error",
        text: `Unable to restore conversation history: ${error instanceof Error ? error.message : String(error)}` });
    }
  }

  /**
   * One page of the chat's finished runs across its primary and internal sessions, in run order. Internal sessions
   * answer the same chat, so a chat reopened without its cached view still shows their answers (observed 2026-10-18:
   * after a restart only the primary session's turns came back).
   */
  private async chatHistory(client: AgentRuntimeClient, agentId: string, before?: string, earlier?: ChatPanelState["sessionConversations"]): Promise<ConversationHistory> {
    const limit = 50, page = { limit, ...(before ? { before } : {}) };
    // Each message keeps the session it came from, so the chat's session tabs can show it (Human 2026-11-08).
    const primary = withSession(await client.history!(agentId, page), agentId);
    const sessionIds = await client.chatSessionIds?.(agentId).catch(() => [agentId]) ?? [agentId];
    // A session reset alone started a new conversation; the chat's timeline still shows what it said before.
    const archived = (id: string) => (earlier?.[id] ?? []).map(conversationId =>
      client.history!(id, { ...page, conversationId }).then(part => withSession(part, id)).catch(() => undefined));
    if (sessionIds.length < 2 && !earlier?.[agentId]?.length) return primary;
    const internal = await Promise.all([...archived(agentId), ...sessionIds.filter(id => id !== agentId).flatMap(id =>
      [client.history!(id, page).then(part => withSession(part, id)).catch(() => undefined), ...archived(id)])]);
    const parts = [primary, ...internal.filter((part): part is ConversationHistory => Boolean(part))];
    // Run identities sort by creation time across sessions.
    const runs = [...new Set(parts.flatMap(part => part.messages.map(message => message.runId)))].sort();
    const kept = new Set(runs.slice(-limit));
    const more = runs.length > kept.size || parts.some(part => part.nextBefore);
    const messages = parts.flatMap(part => part.messages).filter(message => kept.has(message.runId))
      .sort((left, right) => left.runId.localeCompare(right.runId));
    const nextBefore = more ? [...kept][0] : undefined;
    return { ...(primary.conversationId ? { conversationId: primary.conversationId } : {}), messages, ...(nextBefore ? { nextBefore } : {}) };
  }

  /** One page of a single Main session of this chat, under the chat's conversation, for that session's tab. */
  private async sessionHistory(client: AgentRuntimeClient, session: string, before: string | undefined, conversationId: string | undefined, earlier: readonly string[] = []): Promise<ConversationHistory> {
    const limit = 50, page = { limit, ...(before ? { before } : {}) };
    const part = withSession(await client.history!(session, page), session);
    if (!earlier.length) return { ...(conversationId ? { conversationId } : {}), messages: part.messages, ...(part.nextBefore ? { nextBefore: part.nextBefore } : {}) };
    // The session's conversations before its own resets, newest page across all of them.
    const parts = [part, ...(await Promise.all(earlier.map(id => client.history!(session, { ...page, conversationId: id }).then(value => withSession(value, session)).catch(() => undefined))))
      .filter((value): value is ConversationHistory => Boolean(value))];
    const runs = [...new Set(parts.flatMap(value => value.messages.map(message => message.runId)))].sort();
    const kept = new Set(runs.slice(-limit));
    const more = runs.length > kept.size || parts.some(value => value.nextBefore);
    const messages = parts.flatMap(value => value.messages).filter(message => kept.has(message.runId)).sort((left, right) => left.runId.localeCompare(right.runId));
    const nextBefore = more ? [...kept][0] : undefined;
    return { ...(conversationId ? { conversationId } : {}), messages, ...(nextBefore ? { nextBefore } : {}) };
  }

  private chatOutbox(managed: ManagedPanel): ChatOutbox | undefined {
    if (!this.context.workspaceState || !managed.state.projectRoot || !managed.state.panelId) return undefined;
    // Panel identity survives initial agent binding and Webview reload. Projects stay isolated.
    const key = `agentFactory.composerOutbox.${JSON.stringify([managed.state.projectRoot, managed.state.panelId])}`;
    if (managed.outboxKey !== key) {
      managed.outbox = new ChatOutbox(this.context.workspaceState, key);
      managed.outboxKey = key;
    }
    return managed.outbox;
  }

  /**
   * A failed routing is final for that input: record it in the outbox at once, so a reload or reconnect offers an
   * explicit retry instead of resending it (observed 2026-11-08: messages whose routing failed on 11-05 and 11-07 ran
   * again on reconnect, because the failure was written only when the send settled).
   */
  private async recordRoutingFailure(managed: ManagedPanel, route: { readonly messageId: string; readonly status: string; readonly explanation?: string }): Promise<void> {
    if (route.status !== "failed") return;
    await this.chatOutbox(managed)?.fail(route.messageId, dispatchFailure(new Error(route.explanation || "Routing failed"))).catch(() => undefined);
  }

  /** The recorded failed routing of this chat's input, if its routing failed. */
  private routingFailed(managed: ManagedPanel, id: string): ReturnType<ControlCenterWindows["recordedRoute"]> {
    if (!managed.state.projectRoot) return undefined;
    // An unreadable flow record is no evidence of a failure: recovery then keeps its earlier behavior.
    let route: ReturnType<ControlCenterWindows["recordedRoute"]>;
    try { route = this.controlCenterWindows().recordedRoute(managed.state.projectRoot, managed.state.panelId, id); } catch { return undefined; }
    return route?.status === "failed" ? route : undefined;
  }

  private async reconcileChatRequests(managed: ManagedPanel, ids: readonly string[], retry = false, snapshots: readonly ComposerRequest[] = []): Promise<void> {
    // Serialize recovery without waiting on chatSendPreparation: client.ready already owns it.
    if (managed.queueReconciliation) { await managed.queueReconciliation; return; }
    const recovery = Promise.resolve().then(async () => {
      const outbox = this.chatOutbox(managed);
      let connection: RuntimeConnection | undefined;
      const runtime = async () => {
        connection ??= await this.connectPanelRuntime(managed);
        if (!connection.available) throw new Error(connection.diagnostic);
        return connection.client;
      };
      const known = (id: string) => managed.pendingMessageIds?.has(id) === true || managed.startedMessages?.some(event => event.id === id) === true;
      // Input only an earlier Webview kept, plus input an earlier host marked failed without ever
      // dispatching it: both need the acceptance record checked before anything else happens.
      const missing = snapshots.filter(item => ids.includes(item.id) && !outbox?.get(item.id) && !known(item.id));
      const unclassified = outbox ? [...new Set(ids)].filter(id => unclassifiedFailure(outbox.get(id)) && !known(id)) : [];
      const candidates = [...missing.map(item => item.id), ...unclassified.filter(id => !missing.some(item => item.id === id))];
      const unverified = new Set<string>();
      if (candidates.length && outbox) {
        try {
          const client = await runtime();
          if (!client.messageAcceptances) throw new Error("Runtime cannot reconcile legacy message identities");
          // Routing may have placed the input on another Main session of this project: search every Main session.
          const accepted = await client.messageAcceptances(candidates);
          const linked: string[] = [], requeued: string[] = [];
          for (const id of candidates) {
            const stored = outbox.get(id);
            const request = stored?.request ?? missing.find(item => item.id === id)!;
            // Legacy inputs have no trustworthy host permission snapshot. Inherit the session
            // unless the input itself captured a permission choice; never grant today's default.
            const executionMode = stored?.executionMode ?? request.execution.agentPermissions?.main ?? "cli-default";
            const executionModeExplicit = stored ? stored.executionModeExplicit : Boolean(request.execution.agentPermissions?.main);
            // A confirmed-unsent input returns to the queue under its original identity, order and
            // settings; the loop below dispatches it like any other queued input.
            await outbox.enqueue(request, executionMode, executionModeExplicit,
              stored?.scope ?? { agentId: managed.state.agentId, conversationId: managed.state.conversationId });
            const prior = accepted[id];
            if (prior) {
              await outbox.started({ type: "chat.started", id, text: request.text, attachments: request.attachments,
                submission: { taskMode: request.execution.taskMode ?? "direct", businessMode: request.execution.businessMode ?? "normal", goal: request.execution.goal, runId: prior.runId } }, prior.agentId);
              linked.push(id);
            } else requeued.push(id);
          }
          hostLog.info("queue.recovery.reconciled", { panelId: managed.state.panelId, linked, requeued });
        } catch (error) {
          // An unavailable/incomplete runtime is unknown, not proof that input was never sent.
          for (const id of candidates) unverified.add(id);
          hostLog.warn("queue.legacy.reconcile.failed", { panelId: managed.state.panelId, ids: candidates, error: describeError(error) });
        }
      }
      for (const id of new Set(ids)) {
        if (managed.disposed) return;
        if (unverified.has(id)) { await this.post(managed.panel, { type: "chat.rejected", id, reason: "lookup-failed" }); continue; }
        const scope = outbox?.get(id)?.scope;
        if ((scope?.agentId && scope.agentId !== managed.state.agentId) ||
            (scope?.conversationId && scope.conversationId !== managed.state.conversationId)) {
          await this.post(managed.panel, { type: "chat.rejected", id, reason: "other-session" });
          continue;
        }
        const started = managed.startedMessages?.find(item => item.id === id) ?? outbox?.get(id)?.started;
        if (started) {
          const acceptedAgentId = outbox?.get(id)?.acceptedAgentId;
          if (!managed.state.agentId && acceptedAgentId) {
            managed.state = { ...managed.state, agentId: acceptedAgentId };
            await this.rememberAgent(managed.state);
            await this.post(managed.panel, { type: "session.bound", agentId: acceptedAgentId });
          }
          await this.post(managed.panel, started);
          continue;
        }
        if (managed.pendingMessageIds?.has(id)) { await this.post(managed.panel, { type: "chat.pending", id }); continue; }
        const entry = outbox?.get(id);
        let reason: ChatRejectionReason = entry ? "not-found" : "no-record";
        try {
          if (entry?.phase === "dispatching") {
            const event = await outbox!.recover(id, await runtime(), true);
            if (event) {
              if (!managed.state.agentId && entry.dispatch) {
                managed.state = { ...managed.state, agentId: entry.dispatch.args[0] };
                await this.rememberAgent(managed.state);
                await this.post(managed.panel, { type: "session.bound", agentId: managed.state.agentId! });
              }
              await this.post(managed.panel, event);
              await this.reconnectController(managed);
              continue;
            }
          } else if (entry?.phase === "queued" && !retry && this.routingFailed(managed, id)) {
            // Its routing already failed (recorded before a reload or crash left it queued): it waits for the Human's
            // explicit retry instead of running again on reconnect (observed 2026-11-08 with inputs from 11-05 and 11-07).
            const route = this.routingFailed(managed, id)!;
            await outbox!.fail(id, dispatchFailure(new Error(route.explanation || "Routing failed")));
            hostLog.info("queue.routing.failed.kept", { panelId: managed.state.panelId, id });
          } else if (entry?.phase === "queued" || (entry?.phase === "failed" && retry)) {
            const request = entry.request;
            (managed.pendingMessageIds ??= new Set()).add(id);
            if (entry.phase === "failed") await outbox!.enqueue(request, entry.executionMode, entry.executionModeExplicit);
            await this.refreshWorktree(managed);
            if (managed.worktree?.worktree?.workUnit && managed.worktree.worktree.phase === "merged") throw new Error(localize("unit.archived"));
            await this.ensureSudoBroker(managed);
            await this.ensureController(managed);
            await managed.controller?.reconnect();
            await this.sendChat(managed, request.text, request.attachments, request.execution, id, entry.executionMode, entry.executionModeExplicit);
            await this.post(managed.panel, { type: "chat.pending", id });
            continue;
          }
        } catch (error) {
          hostLog.warn("queue.reconcile.failed", { id, error: describeError(error) });
          managed.pendingMessageIds?.delete(id);
          reason = "lookup-failed";
          await outbox?.fail(id, dispatchFailure(error)).catch(() => undefined);
        }
        await this.post(managed.panel, { type: "chat.rejected", id, ...(outbox?.get(id)?.phase === "failed" ? { retryable: true } : { reason }) });
      }
    });
    managed.queueReconciliation = recovery;
    try { await recovery; }
    finally { if (managed.queueReconciliation === recovery) managed.queueReconciliation = undefined; }
  }

  private async sendChat(
    managed: ManagedPanel,
    text: string,
    attachments: readonly AttachmentReference[],
    execution: Extract<MessagesTypes.ClientMessage, { type: "chat.send" }>["execution"],
    id: string,
    executionMode = managed.executionMode ?? this.defaultExecutionMode(),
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
    const goalMode = (managed.state.role ?? "main") === "main" && execution.taskMode !== "verification" && execution.goal;
    const goalObjective = goalMode ? text.trim() : undefined;
    if (goalMode && (!goalObjective)) {
      throw new Error(localize("ui.describe.the.goal.you.want.to.achieve.for.example.make.the.attached.page.usable.on.mobile"));
    }
    await this.ensureController(managed);
    if (!managed.controller) throw new Error(localize("ui.unable.to.connect.to.the.runtime.queued.messages.have.been.preserved"));
    const preparedAttachments = await Promise.all(attachments.map(async (attachment) => {
      if (attachment.kind !== "image") return attachment;
      const uri = await this.attachments.imageAttachmentPath(managed.state.panelId, attachment.id);
      if (!uri) throw new Error(localize("ui.unable.to.locate.the.original.image.attachment.0", attachment.name));
      const mediaType = imageMediaType(uri.fsPath);
      if (!mediaType) throw new Error(localize("ui.unsupported.image.attachment.0", attachment.name));
      const info = await vscode.workspace.fs.stat(uri);
      return { ...attachment, uri: uri.toString(), mediaType, size: info.size, previewUri: undefined };
    }));
    if (execution.editRunId) {
      const owner = managed.state.agentId, target = execution.sessionTarget;
      const connection = await this.connectPanelRuntime(managed);
      if (!owner || !target || !connection.available || (managed.state.role ?? "main") !== "main"
        || !(await connection.client.chatSessionIds?.(owner) ?? [owner]).includes(target)) throw new Error(localize("chat.edit.unavailable"));
      const result = await managed.controller.rewindConversation(target, execution.editRunId, id);
      if (target === owner) {
        managed.state = { ...managed.state, conversationId: result.conversationId };
        await this.rememberAgent(managed.state);
      }
      managed.semanticSessions?.dispose(); managed.semanticSessions = undefined;
      await this.post(managed.panel, { type: "conversation.edited", agentId: target,
        conversationId: result.conversationId, undoneRuns: result.undoneRuns });
    }
    if (this.context.workspaceState && managed.state.agentId && (managed.state.role ?? "main") === "main") {
      const key = this.deliveryStorageKey("agentFactory.background.", managed.state);
      if (!this.context.workspaceState?.get(key)) {
        const agentId = managed.state.agentId, conversationId = managed.state.conversationId, projectRoot = managed.state.projectRoot;
        const current = () => !managed.disposed && managed.state.agentId === agentId && managed.state.conversationId === conversationId && managed.state.projectRoot === projectRoot;
        const connection = await this.connectPanelRuntime(managed);
        if (connection.available) {
          const existing = await this.chatChildSessions(connection.client, agentId);
          await this.deliveries.persistTerminalDeliveries(key, Object.fromEntries(existing.filter(child => child.runId).map(child => [`${child.agentId}/${child.runId}`, child.status])), current, true);
        }
        if (!current()) return;
      }
    }
    let started = false;
    let failure: OutboxFailure | undefined;
    const switched = (managed.state.role ?? "main") === "main"
      ? await this.providerSwitch(managed, { model: execution.model, reasoningEffort: execution.reasoningEffort, fast: execution.fast, agentModels: execution.agentModels })
      : undefined;
    if (switched) execution = { ...execution, ...(switched.model ? { model: switched.model, reasoningEffort: switched.reasoningEffort as typeof execution.reasoningEffort,
      fast: switched.fast === true } : {}), agentModels: switched.agentModels as typeof execution.agentModels };
    const providerSwitch = switched?.switches.filter(item => item.role !== "main") ?? [];
    void managed.controller.send(text, preparedAttachments, {
      messageId: id, receivedAt: this.chatOutbox(managed)?.get(id)?.receivedAt ?? new Date().toISOString(),
      ...(execution.intentAnswer ? { intentAnswer: execution.intentAnswer } : {}),
      ...(execution.interviewAnswer ? { interviewAnswer: execution.interviewAnswer } : {}),
      ...(execution.documentContext ? { documentContext: execution.documentContext } : {}),
      ...((managed.state.role ?? "main") === "main" && (!managed.state.agentId || executionModeExplicit) ? { executionMode } : {}),
      ...((managed.state.role ?? "main") === "main" ? { ...taskExecution(execution.taskMode), businessMode: execution.businessMode ?? "normal" } : {}),
      model: execution.model,
      agentModels: execution.agentModels,
      agentPermissions: execution.agentPermissions,
      // Only Main delegates; a message sent before the stored toggle loaded falls back to it.
      ...((managed.state.role ?? "main") === "main" ? { workIsolation: execution.workIsolation ?? this.workIsolation() } : {}),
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
    }, (submission) => {
      started = true;
      managed.pendingMessageIds?.delete(id);
      const event: Extract<HostMessage, { type: "chat.started" }> = { type: "chat.started", id, text, attachments, submission };
      (managed.startedMessages ??= []).push(event);
      // Retain accepted identities for this panel/conversation so delayed confirmations
      // and explicit recovery cannot turn an already accepted request into a new run.
      void (async () => {
        await this.chatOutbox(managed)?.started(event);
        await this.post(managed.panel, event);
      })().catch(error => hostLog.error("queue.ack.persist.failed", { error: describeError(error) }));
    }).catch(error => {
      failure = dispatchFailure(error);
      if (this.chatOutbox(managed)?.get(id)?.phase === "removed") return;
      void this.post(managed.panel, { type: "host.notice", level: "error", text: String(error) });
    }).finally(() => {
      if (managed.disposed) return;
      if (!started) {
        managed.pendingMessageIds?.delete(id);
        void (async () => {
          if (execution.docsAudit && managed.state.projectRoot) await this.failDocsAudit(managed.state.projectRoot, id);
          const outbox = this.chatOutbox(managed);
          // Record why dispatch stopped so a later reload asks for an explicit retry instead of resending.
          await outbox?.fail(id, failure ?? dispatchFailure(new Error("The host did not dispatch this input")));
          if (outbox?.get(id)?.phase === "removed") return;
          await this.post(managed.panel, { type: "chat.rejected", id, retryable: outbox?.get(id)?.phase === "failed" });
        })().catch(error => hostLog.error("queue.failure.persist.failed", { error: describeError(error) }));
        return;
      }
      for (const item of attachments) {
        if (item.kind === "image") managed.imageAttachments.delete(item.id);
      }
    });
  }

  private statusItemsWrite: Promise<void> = Promise.resolve();
  private pendingStatusWrites = 0;

  /**
   * Composer shell mode (Human 2026-11-15, "! 누르면 쉘 실행 … 클로드 코드와 같은 방식"): the host runs the command itself, in
   * the folder the chat's agent works in — its Work isolation worktree while one is connected, else the project — and
   * never through a model, the router or a runtime session. Logs name the operation only, never the command or output.
   */
  private runUserShell(managed: ManagedPanel, id: string, command: string): void {
    const owner = managed.state?.panelId;
    if (!owner) return;
    const cwd = managed.worktree?.workingDirectory ?? managed.state.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? homedir();
    hostLog.info("shell.run", { panelId: owner, id });
    this.userShell.start(owner, id, command, cwd, {
      started: () => { void this.post(managed.panel, { type: "shell.started", id, cwd }); },
      output: snapshot => { void this.post(managed.panel, { type: "shell.output", id, output: snapshot.output, truncated: snapshot.truncated }); },
      finished: result => {
        hostLog.info("shell.finished", { panelId: owner, id, exitCode: result.exitCode, signal: result.signal, stopped: result.stopped, durationMs: result.durationMs, failed: Boolean(result.error) });
        void this.post(managed.panel, { type: "shell.finished", id, exitCode: result.exitCode, signal: result.signal, durationMs: result.durationMs,
          output: result.output, truncated: result.truncated, stopped: result.stopped, ...(result.error ? { error: result.error } : {}) });
      }
    });
  }

  /** Detect provider CLIs again and bring every open chat up to date without a window reload. */
  public refreshProviders(): Promise<void> {
    return this.providers.refreshProviders();
  }

  /** Update Agent Factory plugins for all detected providers. */
  public updateProviderPluginsNow(version?: string): Promise<void> {
    return this.providers.updateProviderPluginsNow(version);
  }

  public async refreshBots(): Promise<void> {
    await this.bots.refreshBots();
    await this.desktopBot.refresh();
  }

  /** One runtime process per project; its feed fans out to every bound chat and to the control center. */
  public conductorQueue(projectRoot: string): ConductorQueueChannel {
    return this.conductor.conductorQueue(projectRoot);
  }

  public onConductorLine(listener: (projectRoot: string, line: ConductorQueueLine) => void): () => void {
    return this.conductor.onConductorLine(listener);
  }

  public async refreshStatusItems(): Promise<void> {
    if (this.pendingStatusWrites > 0) return;
    const items = this.statusItems();
    const performerItems = this.performerStatusItems();
    await Promise.all(this.configurationPanels().map(managed =>
      this.post(managed.panel, { type: "status.updated", items, performerItems })));
  }

  private performerStatusItems(): readonly StatusItemId[] {
    return resolvePerformerStatusItems(vscode.workspace?.getConfiguration?.("agentFactory.mainChat")?.get?.<readonly unknown[]>("performerStatusItems"));
  }

  private async saveStatusItems(
    panel: vscode.WebviewPanel,
    items: readonly StatusItemId[],
    setting: "statusItems" | "performerStatusItems" = "statusItems"
  ): Promise<void> {
    // Serialize rapid checkbox/drop changes so the last edit remains authoritative.
    this.pendingStatusWrites += 1;
    this.statusItemsWrite = this.statusItemsWrite.then(async () => {
      const target = vscode.workspace.workspaceFolders?.length
        ? vscode.ConfigurationTarget.Workspace
        : vscode.ConfigurationTarget.Global;
      try {
        await vscode.workspace.getConfiguration("agentFactory.mainChat").update(setting, items, target);
      } catch {
        await this.post(panel, { type: "host.notice", level: "warning", text: localize("ui.unable.to.save.status.bar.settings.reloading.the.saved.settings") });
      } finally {
        this.pendingStatusWrites -= 1;
        await this.refreshStatusItems();
      }
    }).catch(() => undefined);
    await this.statusItemsWrite;
  }

  private webviewOptions(panelId: string): vscode.WebviewPanelOptions & vscode.WebviewOptions {
    assertAttachmentScopeId(panelId, "panel");
    // Register the panel image tree before HTML loads. Changing Webview options
    // during image preparation can reload the document and discard live input.
    return {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: uniqueUris([
        ...this.templates.localResourceRoots,
        vscode.Uri.joinPath(this.attachments.storageRoot(), "chat-images", panelId)
      ])
    };
  }

  /** Main sessions one chat may run at once; Work/Verification chats keep one. */
  private concurrentSessions(): number {
    const value = vscode.workspace.getConfiguration("agentFactory").get<number>("chat.concurrentSessions", 2);
    return Number.isInteger(value) ? Math.min(4, Math.max(1, value)) : 2;
  }

  /**
   * The durable distributor record of one chat (Human 2026-11-15, message 10a88815): `routing/YYYY-MM-DD.jsonl` in the
   * project's runtime storage, or in this extension's global storage per project when the runtime cannot name it.
   */
  private routingLog(managed: ManagedPanel, client: AgentRuntimeClient): RoutingLog {
    const projectRoot = managed.state.projectRoot ?? "";
    return createRoutingLog({ chatId: managed.state.panelId,
      directory: async () => {
        if (client.runtimeRoot) {
          try { return join(await client.runtimeRoot(), "routing"); }
          catch (error) { hostLog.warn("routing.record.location", { panelId: managed.state.panelId, error: describeError(error) }); }
        }
        return join(this.context.globalStorageUri.fsPath, "routing", createHash("sha256").update(projectRoot).digest("hex").slice(0, 16));
      },
      // Secure-input messages are recorded as "[hidden]"; their text never reaches the record.
      hidden: messageId => this.secureInputIds(managed).includes(messageId) });
  }

  /** Only screen-presentation IDs live here, never an additional copy of the original text. */
  private secureInputIds(managed: ManagedPanel): readonly string[] {
    return this.context.workspaceState.get<readonly string[]>("agentFactory.screenMasks:" + (managed.state.projectRoot ?? ""), []);
  }

  private rememberSecureInput(managed: ManagedPanel, id: string): Promise<void> {
    const write = this.secureInputWrite.then(async () => {
      const ids = this.secureInputIds(managed);
      if (!ids.includes(id)) await this.context.workspaceState.update(
        "agentFactory.screenMasks:" + (managed.state.projectRoot ?? ""), [...ids, id]);
    });
    this.secureInputWrite = write.catch(() => undefined);
    return write;
  }

  private async post(panel: vscode.WebviewPanel, message: HostMessage): Promise<void> {
    if (this.disposedPanels.has(panel)) return;
    // Only messages that carry the Human's own text need the secure-input masks.
    const masked = message.type === "host.initialize" || message.type === "chat.started" ||
      message.type === "conversation.history" || message.type === "conversation.read.result";
    const maskOwner = masked ? [...this.panels.values()].find(item => item.panel === panel) : undefined;
    if (maskOwner) {
      const ids = this.secureInputIds(maskOwner);
      if (message.type === "host.initialize") message = { ...message, secureMessageIds: ids };
      if (message.type === "chat.started" && ids.includes(message.id)) {
        if (message.submission?.runId) await this.rememberSecureInput(maskOwner, "history-user-" + message.submission.runId);
        message = { ...message, secureInput: true };
      }
      if ((message.type === "conversation.history" || message.type === "conversation.read.result") && message.history) {
        const runs = new Set(Object.values(this.chatOutbox(maskOwner)?.entries() ?? {})
          .filter(entry => entry.request.secureInput || ids.includes(entry.request.id))
          .map(entry => entry.started?.submission?.runId).filter(Boolean));
        message = { ...message, history: { ...message.history, messages: message.history.messages.map(item =>
          item.type === "user" && (ids.includes(item.id) || runs.has(item.runId)) ? { ...item, secureInput: true } : item) } };
      }
    }
    if (this.disposedPanels.has(panel)) return;
    if (this.debugTap) this.debugTap.outbound([...this.panels.values()].find(managed => managed.panel === panel)?.state.panelId, message);
    const text = (message.type === "host.notice" || message.type === "run.progress")
      ? describeLocalizedMessage(message.text) : message.type === "chat.assistant" ? message.localization?.text : undefined;
    const error = message.type === "goal.updated" && message.error ? describeLocalizedMessage(message.error) : undefined;
    const localized: MessagesTypes.LocalizedHostMessage = text || error
      ? { ...message, localization: { ...(text ? { text } : {}), ...(error ? { error } : {}) } }
      : message;
    try {
      await panel.webview.postMessage(localized);
      const managed = [...this.panels.values()].find(item => item.panel === panel);
      if (managed && !this.embeddedChats.has(managed.state.panelId)) await this.forwardWorkChat(managed.state.panelId, localized);
    } catch (error) {
      // A pending send may reject after the panel disposal callback has run.
      if (!this.disposedPanels.has(panel)) throw error;
    }
  }

  private findActivePanel(): ManagedPanel | undefined {
    if (this.activePanelId) {
      const managed = this.panels.get(this.activePanelId);
      if (managed?.panel.active) {
        return managed;
      }
    }
    return [...this.panels.values()].find((managed) => managed.panel.active);
  }
}

/** One entry per performer; the session listed first (the primary) wins. */
function uniqueChildren(children: readonly ChildAgentSession[]): ChildAgentSession[] {
  const seen = new Set<string>();
  return children.filter(child => !seen.has(child.agentId) && Boolean(seen.add(child.agentId)));
}

function workspaceName(): string {
  return vscode.workspace.name ?? localize("ui.no.workspace");
}

/** The protocol operation of a chat request, safe to log. */
function requestType(rawMessage: unknown): string {
  return rawMessage && typeof rawMessage === "object" && "type" in rawMessage
    && typeof rawMessage.type === "string" && /^[a-z.]{1,64}$/.test(rawMessage.type)
    ? rawMessage.type : "unknown";
}

function fallbackHtml(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const escaped = message
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return `<!doctype html><html><body><p>${localize("ui.unable.to.load.the.chat.view")}</p><pre>${escaped}</pre></body></html>`;
}

/** The isolated chat branch first (its newer versions), then the project root; each root once. */
function contractRoots(worktree: string | undefined, projectRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath): string[] {
  return [...new Set([worktree, projectRoot].filter((root): root is string => Boolean(root)))];
}

/** Explorer and Scribe settings: their own fields over the Worker's (workLight, else work). */
function restrictedProfileModels(settings: AgentDefaults): Pick<AgentDefaults, "explore" | "scribe"> {
  const light = { ...(settings.work ?? {}), ...(settings.workLight ?? {}) };
  if (!settings.explore && !settings.scribe && !Object.keys(light).length) return {};
  return { explore: { ...light, ...(settings.explore ?? {}) }, scribe: { ...light, ...(settings.scribe ?? {}) } };
}

/** A token count as the chat shows it: 950, 6.2k, 180k. */
function tokenCount(value: number): string {
  if (value < 1000) return String(value);
  if (value < 10_000) return `${(value / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${Math.round(value / 1000)}k`;
}
