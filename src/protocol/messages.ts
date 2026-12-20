import type * as AgentModelsTypes from "../common/types/agent-models";
import type * as BusinessModeTypes from "../common/types/business-mode";
import type * as TaskSelectionTypes from "./features/composer-settings";
import type * as AgentSettingsTypes from "../core/config/agent-settings";
import type * as WorkChatTypes from "./features/work-chat";
import type * as TestEnvironmentTypes from "./features/test-environment";
import type * as ControlHomeTypes from "./features/control-center";
import type * as DocumentContextTypes from "../common/types/document-context";
import type * as DesktopBotTypes from "./features/bots";
import type * as AgentRuntimeTypes from "../common/types/agent-runtime";
import type * as UserShellContextTypes from "./features/chat";
import type * as RequestTrackingTypes from "./features/control-center";
import type * as GeneralSettingsTypes from "../common/types/general-settings";
import type * as DocsAuditTypes from "../common/types/docs-audit";
import type * as ProviderTypes from "../common/types/provider";
import type * as HostDialogTypes from "./features/brokers";
import type * as ContractsTypes from "./features/control-center";
import type * as SudoBrokerTypes from "./features/brokers";
import type * as ChatStateTypes from "../modules/chat/chat-state";
import type * as CliThemeTypes from "./features/composer-settings";
import type { OrphanQuestion } from "../common/types/screen-snapshot";
import type * as ProviderDetectionTypes from "../infrastructure/agent-factory/providers/setup/detection";
import type * as ProviderSettingsTypes from "../infrastructure/vscode/settings/provider-settings";
import type * as ProviderVersionCatalogTypes from "./features/composer-settings";
import type * as ProviderAuthenticationTypes from "./features/composer-settings";
import type * as DecisionApprovalTypes from "../common/types/decision";
import type * as OutputPresenterTypes from "../modules/chat/output-presenter";
import type * as MessageFlowTypes from "../modules/chat/message-flow";
import type * as RequestLedgerTypes from "./features/control-center";
import type * as LocalizationTypes from "../common/localization";
import type { AgentPermissions } from "../common/types/agent-permissions";
import type { AgentModels } from "../common/types/agent-models";
import type { StatusItemId } from "../core/config/types";
import type { AttachmentReference } from "../common/types/attachment";
import type { InterviewQuestion, InterviewAnswerSelection } from "../common/types/business-mode";
import type { VariablesSection } from "./features/brokers";
export type { VariablesSection } from "./features/brokers";
import type { ChatRejectionReason, ActivityDetails, MessageSubmission } from "./features/chat";
export type { ChatRejectionReason, ActivityKind, ActivityDetails, MessageSubmission } from "./features/chat";
import type { LogRun, LogIssue, UsageRunAnalysis, ProjectTaskEntry, RequestView } from "./features/control-center";
export type { TokenField, TokenCounters, MeasurementAttempt, RunMeasurement, LogRun, LogIssue, LogKind, LogTokens, LogRow, UsageResource, UsageRunAnalysis, LogCatalog, LogPage, RunLogQuery, ProjectTaskEntry, ProjectTaskHandoff, ProjectTaskCommand, ProjectTaskDetail, TeamTaskRef, TeamHold, TeamActivity, TeamRunRef, TeamWorker, TeamRoster, TeamRoomSummary, TeamMemberProfile, TeamRoomEntryKind, TeamRoomEntry, TeamStatusRow, TeamHistoryTask, RequestView, TeamHistory, ProjectTaskRun, ToolRole, ToolEffect, ToolCatalogEntry } from "./features/control-center";
export type { ConductorOwnerMarks } from "./features/conductor";
import type * as BotsFeature from "./features/bots";
import type * as NotesFeature from "./features/notes";
import type * as BrokersFeature from "./features/brokers";
import type * as PermissionsFeature from "./features/permissions";
import type * as RunReviewFeature from "./features/run-review";
import type * as SideQuestionFeature from "./features/chat";
import type * as ProviderExtensionsFeature from "./features/composer-settings";
import type * as DeployFeature from "./features/deploy";
import type * as AttachmentsFeature from "./features/chat";
import type * as OwnersFeature from "./features/work-chat";
import type * as ControlCenterFeature from "./features/control-center";
export type { AccountUsage, AccountQuotaWindow, ProviderAccountUsage } from "./features/composer-settings";

/** Composer settings the webview sends as `composer.settings` and the host restores in `host.initialize`. */
interface ComposerSettingsFields {
  readonly model?: string;
  readonly agentModels?: AgentModels;
  readonly modelFastModes?: AgentModelsTypes.ModelFastModes;
  readonly agentFastModes?: AgentModelsTypes.AgentFastModes;
  readonly agentPermissions?: AgentPermissions;
  readonly reasoning?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
  readonly maestroMode?: boolean;
  readonly fastMode: boolean;
  readonly goalMode: boolean;
  readonly workLoopMode?: boolean;
  readonly businessMode?: BusinessModeTypes.BusinessMode;
  readonly taskMode?: TaskSelectionTypes.TaskSelection;
  readonly agentSettingsScope?: AgentSettingsTypes.AgentPresetScope;
  readonly agentSettingsSet?: string;
}

export type ClientMessage =
  | ControlCenterFeature.ControlCenterClientMessage
  | OwnersFeature.OwnersClientMessage
  | AttachmentsFeature.AttachmentsClientMessage
  | DeployFeature.DeployClientMessage
  | BrokersFeature.BrokersClientMessage
  | PermissionsFeature.PermissionsClientMessage
  | RunReviewFeature.RunReviewClientMessage
  | SideQuestionFeature.SideQuestionClientMessage
  | ProviderExtensionsFeature.ProviderExtensionsClientMessage
  | NotesFeature.NotesClientMessage
  | BotsFeature.BotsClientMessage
  | WorkChatTypes.WorkChatRequest
  | WorkChatTypes.SessionLabelRequest
  | WorkChatTypes.SessionReopenRequest
  | TestEnvironmentTypes.TestEnvironmentRequest
  | ControlHomeTypes.ControlHomeMessage
  | { readonly type: "worker.chat.open"; readonly agentId: string; readonly runId: string }
  | { readonly type: "usage.request"; readonly requestId: number; readonly analysis?: boolean }
  | { readonly type: "agent.preset.field"; readonly scope: AgentSettingsTypes.AgentPresetScope; readonly name: string; readonly role: AgentSettingsTypes.AgentRole; readonly field: "model" | "reasoningEffort" | "fast"; readonly value: string | boolean }
  | { readonly type: "agent.preset.fast"; readonly scope: AgentSettingsTypes.AgentPresetScope; readonly name: string; readonly role: AgentSettingsTypes.AgentRole; readonly model: string; readonly value: boolean }
  | DesktopBotTypes.DesktopBotClientMessage
  | { readonly type: "contracts.request" }
  | { readonly type: "project.tasks.request" }
  | { readonly type: "worker.command"; readonly agentId: string; readonly text: string; readonly commandId: string; readonly loopId?: string; readonly runId?: string;
      /** Correction of this exact accepted task, preserving its identity and captured authority. */
      readonly rework?: { readonly workflowId: string; readonly taskId: string; readonly runId?: string } }
  | { readonly type: "worker.stop"; readonly agentId: string; readonly loopId: string; readonly workflowId: string; readonly taskId: string }
  /** Project-scoped display preference; never a runtime worker action. */
  | { readonly type: "worker.visibility"; readonly agentId: string; readonly hidden: boolean }
  /** The Human moves the current Work task of this loop to a new session on the chosen detected model. */
  | { readonly type: "worker.handoff"; readonly agentId: string; readonly loopId: string; readonly toModel: string; readonly reason: string }
  /** Display order of the control center's workers, by agent ID; it changes no worker or run. */
  | { readonly type: "worker.order"; readonly order: readonly string[] }
  | { readonly type: "project.task.open"; readonly workflowId: string; readonly taskId: string; readonly target: "chat" | "run" | "records" | "feedback" | "result" | "request"; readonly agentId?: string; readonly runId?: string }
  | { readonly type: "agent.preset"; readonly action: "save" | "apply" | "copy" | "update" | "delete" | "rename" | "default"; readonly scope: "global" | "project" | "chat"; readonly name: string; readonly newName?: string; readonly sourceName?: string }
  | { readonly type: "agent.defaults.save"; readonly scope: "global" | "project"; readonly role: AgentSettingsTypes.AgentRole; readonly field: "model" | "reasoningEffort" | "fast"; readonly value: string | boolean }
  | { readonly type: "agent.defaults.fast"; readonly scope: "global" | "project"; readonly role: AgentSettingsTypes.AgentRole; readonly model: string; readonly value: boolean }
  | { readonly type: "client.ready"; readonly pendingMessageIds?: readonly string[]; readonly pendingRequests?: readonly Extract<ClientMessage, { type: "chat.send" }>[];
    /** Answers the view still shows unfinished; the host checks whether they ended while it was away. */
    readonly unfinishedRuns?: readonly { readonly agentId: string; readonly runId: string }[] }
  /** A webview-side error or notable event for the host diagnostics log; never chat content. */
  | { readonly type: "client.log"; readonly level: "warn" | "error"; readonly event: string; readonly detail?: string }
  /** Development test bridge only: the chat webview's answer to debug.input or debug.snapshot.request. */
  | { readonly type: "debug.report"; readonly requestId: string; readonly kind: "input" | "snapshot" | "capture"; readonly payload: Readonly<Record<string, unknown>> }
  | { readonly type: "chat.status"; readonly ids: readonly string[]; readonly retry?: boolean; readonly pendingRequests?: readonly Extract<ClientMessage, { type: "chat.send" }>[] }
  | { readonly type: "message.copy"; readonly text: string }
  /** Fork the conversation after this run into a new chat (contract WC-cli-feature-parity F04). */
  | { readonly type: "chat.fork"; readonly runId: string; readonly agentId?: string }
  /** Rewind the files and conversation to before this question; the host asks the Human first (2026-12-08 answer 5). */
  | { readonly type: "chat.rewind"; readonly runId: string; readonly agentId?: string }
  | { readonly type: "image.resolve"; readonly href: string }
  | { readonly type: "link.open"; readonly href: string }
  | {
      readonly type: "chat.send";
      /** Legacy screen masking of an earlier message; its text is transmitted and stored as typed. */
      readonly secureInput?: boolean;
      readonly conductorTarget?: { readonly relation: "new" | "followup"; readonly requestId?: string };
      readonly id: string;
      readonly text: string;
      readonly attachments: readonly AttachmentReference[];
      readonly execution: {
        readonly documentContext?: DocumentContextTypes.DocumentContext;
        /** A scheduler-generated, report-only check uses the Main runtime rather than a conversation queue. */
        readonly docsAudit?: true;
        readonly intentAnswer?: BusinessModeTypes.IntentAnswerBinding;
        readonly businessMode?: BusinessModeTypes.BusinessMode;
      readonly taskMode?: TaskSelectionTypes.TaskSelection;
        readonly model?: string;
        readonly agentModels?: AgentModels;
  readonly agentPermissions?: AgentPermissions;
        /** The project's Work isolation toggle when the message was sent. */
        readonly workIsolation?: boolean;
        /** The chat's permission mode when the message was sent (design-main-chat 26); queued messages keep it. */
        readonly permissionMode?: import("../common/permission-modes").PermissionMode;
        /** The chat's output style when the message was sent (design-main-chat 31.2); helpers run in it too. */
        readonly outputStyle?: string;
        readonly reasoningEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        readonly fast: boolean;
        readonly goal: boolean;
        readonly goalObjective?: string;
        /** Sent while a request runs: "current" continues it; omitted or "new" is an independent message. */
        readonly conversationTarget?: "current" | "new";
        /** The exact Main session chosen in this chat's session tab; it receives the message without routing. */
        readonly sessionTarget?: string;
        readonly editRunId?: string;
        /** The session target is the session conducting the open interview. */
        readonly interviewTarget?: true;
        readonly interviewAnswer?: InterviewAnswerSelection;
        /** The owner numbers ("A01") one message mentioned together; each receives it and they answer in the owners' room. */
        readonly mentionGroup?: readonly string[];
        /** This copy is one of a "@전체" mention of every open owner; a working owner receives it between its tool calls. */
        readonly everyone?: true;
        /** Sent from the "+" session tab: this message starts a new Main session of the chat without routing. */
        readonly newSession?: true;
        /** Shell commands the Human ran in this chat since the previous message; they go with this message once. */
        readonly shellResults?: readonly UserShellContextTypes.UserShellRecord[];
      };
    }
  /** Composer shell mode ("!"): the host runs the Human's command directly, without a model, the router or a session. */
  | { readonly type: "shell.run"; readonly id: string; readonly command: string }
  /** The command block's stop button: end the command's process group. */
  | { readonly type: "shell.stop"; readonly id: string }
  /** Request tracking: read, navigate and record the Human's confirmation of a delivered result (no execution). */
  | RequestTrackingTypes.RequestTrackingMessage
  | { readonly type: "decision.approve"; readonly runId: string; readonly language?: "ko" | "en" }
  | { readonly type: "goal.control"; readonly action: AgentRuntimeTypes.GoalAction }
  /** The chat's current role, for its tab icon: a Main chat in conductor mode, or a performer. */
  | { readonly type: "chat.role"; readonly role: "conductor" | "performer" }
  /** The chat waits (or no longer waits) for the Human's answer: the tab icon's asking dot. */
  | { readonly type: "tab.attention"; readonly asking: boolean }
  | { readonly type: "queue.resume" }
  /** Send the waiting queued messages as the answer to the pending Human decision. */
  | { readonly type: "queue.answer" }
  /**
   * Withdraw a queued message before it runs; `restore` returns its text to the composer for editing.
   * `dismiss` clears a send whose acceptance cannot be confirmed: its record is closed without resending or
   * cancelling anything, so a run that did start keeps its result.
   */
  | { readonly type: "queue.remove"; readonly id: string; readonly restore?: boolean; readonly dismiss?: boolean }
  /** Send a waiting message now: it moves to the front of the queue and the current run stops (no confirmation). */
  | { readonly type: "queue.sendNow"; readonly id: string }
  | { readonly type: "run.cancel" }
  | { readonly type: "conversation.clear" }
  /** Composer "/compact" and "@" (design-main-chat 27.6): compact the single's conversation, list the workspace files. */
  | { readonly type: "conversation.compact"; readonly instructions?: string }
  | { readonly type: "fileReferences.list" }
  | { readonly type: "sessions.request" }
  | { readonly type: "models.request" }
  | { readonly type: "usage.refresh" }
  | { readonly type: "providers.request" | "providers.detect" | "providers.versions.request" }
  | { readonly type: "providers.update"; readonly version?: string }
  | { readonly type: "providers.cli.install"; readonly provider: "codex" | "claude"; readonly version: string }
  | { readonly type: "providers.configure"; readonly provider: ProviderTypes.ProviderId; readonly path: string }
  | { readonly type: "providers.pick"; readonly provider: ProviderTypes.ProviderId }
  | { readonly type: "providers.updateMode.select"; readonly mode: ProviderTypes.PluginUpdateMode }
  | { readonly type: "providers.auth.request" }
  | { readonly type: "providers.login"; readonly provider: ProviderTypes.ProviderId }
  | { readonly type: "providers.setup"; readonly targets: readonly ProviderTypes.SetupTarget[] }
  | { readonly type: "providers.dependencies.detect" }
  | { readonly type: "providers.testTools.detect" }
  | { readonly type: "providers.managed.install" }
  | { readonly type: "providers.testTools.setup" }
  | { readonly type: "providers.dependencies.configure"; readonly dependency: ProviderTypes.FactorySoftwareId; readonly path: string }
  | { readonly type: "providers.dependencies.pick"; readonly dependency: ProviderTypes.FactorySoftwareId }
  | { readonly type: "session.select"; readonly agentId: string }
  | ({ readonly type: "task.stop" } & AgentRuntimeTypes.TaskStopTarget)
  | { readonly type: "task.delete"; readonly workflowId: string; readonly taskId: string; readonly mainAgentId?: string }
  | { readonly type: "workflow.close"; readonly workAgentId: string; readonly loopId: string }
  | { readonly type: "workflow.restart"; readonly workAgentId: string; readonly loopId: string }
  | { readonly type: "task.orphan.close"; readonly workAgentId: string; readonly loopId: string }
  | { readonly type: "workflow.decision"; readonly workAgentId: string; readonly loopId: string; readonly decision: "continue" | "stop" }
  | { readonly type: "workflow.answer"; readonly workAgentId: string; readonly loopId: string; readonly decisionId: string; readonly questionHash: string; readonly answer: string }
  /** The lines an ended helper's changed files differ by from HEAD (`key`: its `<agent>/<run>`), for the helper dock. */
  | { readonly type: "helper.changes.request"; readonly key: string; readonly paths: readonly string[] }
  /** One of a helper's changed files (project-relative) in a VS Code diff against HEAD. */
  | { readonly type: "helper.change.open"; readonly path: string }
  | { readonly type: "conversations.request" }
  | { readonly type: "conversation.read"; readonly conversationId: string | null; readonly before?: string; readonly requestId: string }
  /** One older page of the chat, or of one of its Main sessions for that session's tab (`before` omitted: its newest page). */
  | { readonly type: "history.request"; readonly before?: string; readonly session?: string }
  | { readonly type: "agents.request" }
  | { readonly type: "agent.open"; readonly agentId: string; readonly runId?: string }
  | { readonly type: "attachments.pick" }
  /** Settings developer tab (Agent Factory source workspace only): apply the working trees to this VS Code server. */
  | { readonly type: "developer.apply" }
  | { readonly type: "developer.reload" }
  | ({ readonly type: "composer.settings" } & ComposerSettingsFields)
  | {
      readonly type: "status.reorder";
      readonly items: readonly StatusItemId[];
      /** Which status bar the list belongs to; the conductor's when absent. */
      readonly scope?: "conductor" | "performer";
    };

export type HostMessage =
  | ControlCenterFeature.ControlCenterHostMessage
  | OwnersFeature.OwnersHostMessage
  | AttachmentsFeature.AttachmentsHostMessage
  | DeployFeature.DeployHostMessage
  | BrokersFeature.BrokersHostMessage
  | PermissionsFeature.PermissionsHostMessage
  | RunReviewFeature.RunReviewHostMessage
  | SideQuestionFeature.SideQuestionHostMessage
  | ProviderExtensionsFeature.ProviderExtensionsHostMessage
  | NotesFeature.NotesHostMessage
  | BotsFeature.BotsHostMessage
  | WorkChatTypes.WorkChatResponse
  | TestEnvironmentTypes.TestEnvironmentResponse
  | { readonly type: "settings.open"; readonly section: "general" | "providers" }
  | ({ readonly type: "host.dialog"; readonly id: string } & HostDialogTypes.HostDialogRequest)
  | { readonly type: "usage.report"; readonly requestId: number; readonly runs?: readonly LogRun[]; readonly issues?: readonly LogIssue[]; readonly analysis?: readonly UsageRunAnalysis[]; readonly error?: string }
  | Extract<ClientMessage, { type: "docs.tree.state" }>
  | { readonly type: "worker.visibility.result"; readonly hiddenWorkers: readonly string[]; readonly error?: string }
  | { readonly type: "composer.evidence"; readonly title: string; readonly documentContext: DocumentContextTypes.DocumentContext }
  | { readonly type: "composer.reference"; readonly text: string }
  | { readonly type: "interview.question"; readonly question: InterviewQuestion; readonly runId?: string }
  | { readonly type: "agent.preset.field.result"; readonly error?: string }
  | { readonly type: "contracts.list"; readonly contracts: readonly ContractsTypes.ContractEntry[]; readonly error?: string }
  | { readonly type: "project.tasks"; readonly entries: readonly ProjectTaskEntry[]; readonly error?: string; readonly orphanQuestions?: readonly OrphanQuestion[]; readonly helperNumbers?: Readonly<Record<string, Readonly<Record<string, number>>>>; readonly ownerContext?: Readonly<Record<string, { readonly usedTokens: number; readonly contextWindowTokens: number }>>; readonly workerOrder?: readonly string[]; readonly hiddenWorkers?: readonly string[]; readonly modelAliases?: Readonly<Record<string, string>> }
  | { readonly type: "request.view"; readonly view: RequestView }
  /** Owners' pending reservations of their own later starts. */
  | { readonly type: "chat.reservations"; readonly reservations: readonly { readonly id: string; readonly owner: string; readonly dueAt: string; readonly note: string; readonly importance?: "high" | "normal" | "low" }[] }
  | { readonly type: "agent.preset.result"; readonly scope?: AgentSettingsTypes.AgentPresetScope; readonly name?: string; readonly settings?: AgentSettingsTypes.AgentDefaults; readonly error?: string }
  | { readonly type: "agent.defaults"; readonly settings: AgentSettingsTypes.AgentDefaultsSnapshot }
  | SudoBrokerTypes.SudoChallenge
  /** The Variables window (view "secrets") switches to the tab a chat's "/" or "$" menu asked for. */
  | { readonly type: "variables.section"; readonly section: VariablesSection }
  | { readonly type: "composer.prefill"; readonly text: string }
  | DesktopBotTypes.DesktopBotHostMessage
  | { readonly type: "chat.rejected"; readonly id: string; readonly retryable?: boolean; readonly reason?: ChatRejectionReason }
  /** `questionRunId`: a question rewound to its checkpoint (2026-12-08 answer 5), put back in an empty composer. */
  | { readonly type: "conversation.edited"; readonly agentId: string; readonly conversationId: string; readonly undoneRuns: readonly string[]; readonly questionRunId?: string }
  | { readonly type: "chat.restored"; readonly requests: readonly Extract<ClientMessage, { type: "chat.send" }>[] }
  | { readonly type: "chat.removed"; readonly id: string; readonly removed: boolean; readonly restore?: boolean; readonly cancelled?: boolean }
  /** The answer to `queue.sendNow`: `sent` false when the message no longer waited (a batch already took it). */
  | { readonly type: "chat.sendNow"; readonly id: string; readonly sent: boolean }
  | { readonly type: "chat.pending"; readonly id: string }
  | { readonly type: "chat.started"; readonly secureInput?: boolean; readonly submission?: MessageSubmission; readonly id: string; readonly text: string; readonly attachments: readonly AttachmentReference[] }
  | { readonly type: "agent.run.selected"; readonly capturedRun?: ChatStateTypes.CapturedAgentRun }
  | { readonly type: "execution.updated"; readonly mode?: AgentRuntimeTypes.ExecutionMode | "read-only" }
  | { readonly type: "syntax.theme"; readonly selection: CliThemeTypes.CliTheme }
  | { readonly type: "branch.updated"; readonly branch?: string }
  | { readonly type: "goal.updated"; readonly goal: AgentRuntimeTypes.NativeGoal | null; readonly error?: string }
  | { readonly type: "notification.sound" }
  /** A helper notification's action: open that helper in the chat's helper dock (single-uiux L; above the composer since 2026-12-05). */
  | { readonly type: "helper.reveal"; readonly agentId: string; readonly loopId: string }
  | { readonly type: "capabilities.updated"; readonly capabilities: { readonly submit: AgentRuntimeTypes.ExecutionCapabilities; readonly send: AgentRuntimeTypes.ExecutionCapabilities } }
  | { readonly type: "models.list"; readonly models: readonly string[];
      readonly fallbacks?: Readonly<Record<string, Readonly<Record<string, AgentModelsTypes.AgentModelSetting>>>>; readonly roleFallback?: Readonly<Record<string, string>>;
      /** Providers whose account can run Fast now; Claude's fast mode needs usage credits (Human decision 2026-11-10). */
      readonly fastProviders?: readonly string[] }
  | {
      readonly type: "providers.status";
      readonly providers: readonly ProviderDetectionTypes.ProviderStatus[];
      readonly busy?: boolean;
      readonly errors?: Partial<Readonly<Record<ProviderTypes.ProviderId, string>>>;
      readonly pluginUpdateMode?: ProviderTypes.PluginUpdateMode;
      readonly versions?: Partial<Readonly<Record<ProviderTypes.ProviderId, ProviderSettingsTypes.ProviderVersions>>>;
    }
  | { readonly type: "providers.catalog"; readonly catalog: ProviderVersionCatalogTypes.ProviderVersionCatalog }
  | { readonly type: "providers.testTools"; readonly busy: boolean; readonly error?: string;
      readonly tools?: readonly { readonly id: "playwright" | "chromium"; readonly available: boolean; readonly version?: string; readonly path?: string; readonly error?: string;
        /** The path chosen by hand in Providers, when one replaces detection. */
        readonly configuredPath?: string;
        /** Chromium is downloaded but cannot start until its Linux system libraries are installed. */
        readonly systemLibraries?: boolean }[] }
  | ({ readonly type: "providers.auth" } & ProviderAuthenticationTypes.ProviderAuthSnapshot)
  /** Python availability for the plugin runtime and whether an installer terminal is still running. */
  | { readonly type: "providers.setup.state"; readonly python: boolean; readonly running: boolean; readonly installable: readonly ProviderTypes.SetupTarget[];
      readonly dependencyErrors?: Partial<Readonly<Record<ProviderTypes.FactorySoftwareId, string>>>;
      readonly dependencies?: readonly ProviderTypes.FactoryDependencyStatus[];
      /** The Agent Factory plugin root the runtime uses, or why none could be found. */
      readonly runtime?: ({ readonly path: string } | { readonly error: string }) & {
        /** Each detected provider's own copy of the plugin, at the version it reports. */
        readonly copies?: readonly { readonly provider: "codex" | "claude" | "antigravity"; readonly version: string; readonly path?: string }[];
        /**
         * The agent tool server of the copy chats run (scripts/tool_server.py). Every run uses that one copy's server,
         * so only it matters: "outdated" when this extension needs a server the copy lacks and the plugin is updated.
         */
        readonly toolServer?: "present" | "missing" | "outdated" };
      /** The recommended tools folder and the install of Python, Git, Node.js and PyYAML into it. */
      readonly managed?: { readonly root: string; readonly state: "ready" | "installing" | "failed"; readonly step?: string; readonly error?: string } }
  | { readonly type: "runtime.updated"; readonly runtimeAvailable: boolean; readonly capabilities?: { readonly submit: AgentRuntimeTypes.ExecutionCapabilities; readonly send: AgentRuntimeTypes.ExecutionCapabilities } }
  | ({
      readonly type: "host.initialize";
      readonly secureMessageIds?: readonly string[];
      readonly conductorChat?: boolean;
      readonly agentSettingsVersion?: 1;
      readonly agentId?: string;
      readonly capturedRun?: ChatStateTypes.CapturedAgentRun;
      readonly panelId: string;
      readonly title: string;
      readonly role: "main" | "work" | "verification";
      readonly verifiedWorkRunId?: string;
      readonly projectName: string;
      readonly runtimeAvailable: boolean;
      readonly capabilities?: { readonly submit: AgentRuntimeTypes.ExecutionCapabilities; readonly send: AgentRuntimeTypes.ExecutionCapabilities };
      /** Per-project Work isolation toggle; off unless the Human turned it on. */
      readonly workIsolation?: boolean;
      /** A conductor chat's owner sessions that have their own Work isolation value; the others use workIsolation. */
      readonly sessionWorkIsolation?: Readonly<Record<string, boolean>>;
      readonly generalSettings?: GeneralSettingsTypes.GeneralSettings;
      /** Per-project periodic documents check interval; off unless the Human turned it on. */
      readonly docsAuditInterval?: DocsAuditTypes.DocsAuditInterval;
      readonly docsAuditSchedule?: DocsAuditTypes.DocsAuditSchedule;
      readonly running: boolean;
      readonly botsEnabled?: boolean;
      readonly botsAvailable?: boolean;
      readonly companionAvailable?: boolean;
      readonly botCharacter?: "lumi" | "factory"; readonly localCompanionAvailable?: boolean; readonly botDefaultPrompt?: string; readonly botModel?: string; readonly botPrompt?: string;
      readonly statusItems: readonly StatusItemId[];
      /** The performer status bar: performer chats and a Main chat in performer mode. */
      readonly performerStatusItems?: readonly StatusItemId[];
      readonly contextUsedTokens?: number;
      readonly contextWindowTokens?: number;
      readonly fiveHourUsedPercent?: number;
      readonly weeklyUsedPercent?: number;
      readonly fiveHourResetsAt?: number;
      readonly weeklyResetsAt?: number;
      readonly queueCount: number;
      readonly conversationId?: string;
      readonly resetConversation?: boolean;
      readonly pendingMessageIds?: readonly string[];
    } & ComposerSettingsFields)
  | {
      readonly type: "task.stop.result";
      readonly workflowId: string;
      readonly taskId: string;
      readonly error?: string;
    }
  | { readonly type: "task.delete.result"; readonly mainAgentId: string; readonly workflowId: string; readonly taskId: string; readonly error?: string }
  /** The answer to `helper.changes.request`: each path with its added and removed lines when the working tree shows them. */
  | { readonly type: "helper.changes"; readonly key: string; readonly files: readonly { readonly path: string; readonly added?: number; readonly removed?: number }[] }
  | {
      readonly type: "host.notice";
      readonly level: "info" | "warning" | "error" | "cancelled";
      readonly text: string;
    }
  /** Recovery transport failed. Keep inputs and expose one queue-level check action. */
  | { readonly type: "chat.status.failed" }
  /** A shell-mode command started in this working folder. */
  | { readonly type: "shell.started"; readonly id: string; readonly cwd: string }
  /** A running command's output so far: its start and end within the kept limit. */
  | { readonly type: "shell.output"; readonly id: string; readonly output: string; readonly truncated: boolean }
  | {
      readonly type: "shell.finished";
      readonly id: string;
      readonly exitCode: number | null;
      readonly signal: string | null;
      readonly durationMs: number;
      readonly output: string;
      readonly truncated: boolean;
      readonly stopped: boolean;
      readonly error?: string;
    }
  /** Development test bridge only: submit this text through the chat's own composer, as if typed. */
  | { readonly type: "debug.input"; readonly requestId: string; readonly text: string }
  /** Development test bridge only: report the rendered timeline and composer state. */
  | { readonly type: "debug.snapshot.request"; readonly requestId: string }
  /** Development test bridge only: serialize the rendered document after optional clicks, which are undone unless restore is false. */
  | { readonly type: "debug.capture.request"; readonly requestId: string; readonly clicks?: readonly string[]; readonly restore?: boolean;
      readonly controls?: readonly { readonly kind: "fill" | "select"; readonly selector: string; readonly value: string }[] }
  | {
      readonly type: "status.updated";
      readonly items: readonly StatusItemId[];
      readonly performerItems?: readonly StatusItemId[];
    }
  | {
      readonly type: "chat.renamed";
      readonly title: string;
    }
  | { readonly type: "conversation.clearing"; readonly busy: boolean }
  | { readonly type: "conversation.cleared"; readonly conversationId: string }
  | { readonly type: "conversation.compacted"; readonly status: string; readonly reason?: string; readonly before?: number; readonly after?: number;
      readonly contextWindow?: number; readonly mode?: "in-place" | "continue"; readonly instructions?: string; readonly summary?: string }
  | { readonly type: "fileReferences.result"; readonly files: readonly string[]; readonly directories: readonly string[]; readonly error?: string }
  /** The chat's primary session started a new conversation by itself; the timeline stays and later pages read under it. */
  | { readonly type: "conversation.rebound"; readonly agentId: string; readonly conversationId: string }
  | { readonly type: "conversations.list"; readonly conversations: readonly AgentRuntimeTypes.SavedConversation[]; readonly error?: string }
  | { readonly type: "conversation.read.result"; readonly requestId: string; readonly history?: AgentRuntimeTypes.ConversationHistory; readonly error?: string }
  | { readonly type: "conversation.history"; readonly agentId: string; readonly history: AgentRuntimeTypes.ConversationHistory; readonly session?: string }
  | { readonly type: "sessions.open" }
  | {
      readonly type: "sessions.list";
      readonly sessions: readonly {
        readonly agentId: string;
        readonly updatedAt?: string;
        readonly model?: string;
      }[];
    }
  | {
      readonly type: "agents.list";
      readonly workflows?: readonly Record<string, unknown>[];
      readonly workflowsComplete?: boolean;
      /** Each owner session's helpers numbered by first dispatch (owner → helper → number), from the same loops. */
      readonly helperNumbers?: Readonly<Record<string, Readonly<Record<string, number>>>>;
      readonly agents: readonly {
        readonly agentId: string;
        readonly role: "work" | "verification";
        readonly status: string;
        readonly model?: string;
        readonly reasoningEffort?: string;
        readonly workProfile?: AgentModelsTypes.WorkProfile;
        readonly updatedAt?: string;
        readonly dispatchedAt?: string;
        readonly startedAt?: string;
        readonly finishedAt?: string;
        readonly planProgress?: { readonly completed: number; readonly total: number };
        readonly activity?: string;
        readonly progressKey?: string;
      }[];
    }
  | { readonly type: "decision.pending"; readonly runId: string | null; readonly canApprove?: boolean; readonly approval?: DecisionApprovalTypes.DecisionApproval }
  | { readonly type: "chat.human-decision"; readonly submission?: MessageSubmission; readonly text: string }
  | { readonly type: "chat.output"; readonly output: OutputPresenterTypes.ChatOutput }
  /** Text appended to one run of the output the webview holds at `revision - 1` (OutputPresenterTypes.webviewOutputMessage). */
  | { readonly type: "chat.output.append"; readonly id: string; readonly producer: string; readonly revision: number } & OutputPresenterTypes.OutputAppend
  | { readonly type: "chat.route"; readonly route: OutputPresenterTypes.MessageRoute }
  | { readonly type: "chat.sessions"; readonly sessions: readonly { readonly visible?: boolean; readonly agentId: string; readonly number?: string; readonly role?: string; readonly model?: string; readonly migrating?: boolean }[];
      /** The work tab's owner-session count and whether the open owner sessions have reached it. */
      readonly limit?: { readonly count: number; readonly full: boolean };
      /** The chat's held `#N` target (the plugin's owner set); null for automatic assignment (`#0`). */
      readonly target?: { readonly agentId: string; readonly number: string } | null }
  | { readonly type: "control.flow.snapshot"; readonly chats: readonly MessageFlowTypes.ConversationFlow[] }
  /** Tracked requests (one host computation shared by the conductor screen and the chat) and a request to reveal one. */
  | { readonly type: "requests.state"; readonly requests: readonly RequestLedgerTypes.TrackedRequest[] }
  | Extract<RequestTrackingTypes.RequestTrackingMessage, { readonly type: "requests.reveal" }>
  | { readonly type: "chat.assistant"; readonly localization?: { readonly text?: LocalizationTypes.LocalizedMessage }; readonly text: string; readonly phase?: "commentary" | "final"; readonly runId?: string }
  | { readonly type: "chat.delta"; readonly runId: string; readonly stream: "commentary" | "final"; readonly id: string; readonly text: string }
  | { readonly type: "run.progress"; readonly text: string }
  | {
      readonly type: "context.usage";
      readonly usedTokens: number;
      readonly contextWindowTokens: number;
      readonly fiveHourUsedPercent?: number;
      readonly weeklyUsedPercent?: number;
      readonly fiveHourResetsAt?: number;
      readonly weeklyResetsAt?: number;
    }
  | ({
      readonly type: "run.activity";
      readonly id: string;
      readonly category: "command" | "file" | "tool";
      readonly phase: "started" | "completed" | "failed";
      readonly text: string;
      readonly title?: string;
      readonly diff?: string;
      readonly output?: string;
    } & ActivityDetails)
  | {
      readonly type: "run.state";
      readonly running: boolean;
    }
  | { readonly type: "run.observed"; readonly status: string }
  | { readonly type: "queue.updated"; readonly count: number }
  | {
      readonly type: "workUnits.summary";
      readonly activeUnits: number;
      readonly workActive: number;
      readonly verificationActive: number;
      readonly totalCalled: number;
    };

/** Optional display metadata never alters the underlying runtime or message payload. */
export type LocalizedHostMessage = HostMessage & {
  readonly localization?: {
    readonly text?: LocalizationTypes.LocalizedMessage;
    readonly error?: LocalizationTypes.LocalizedMessage;
  };
};
