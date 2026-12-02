import type * as AgentModelsTypes from "../common/types/agent-models";
import type * as BusinessModeTypes from "../common/types/business-mode";
import type * as TaskSelectionTypes from "../modules/chat/task-selection";
import type * as AgentSettingsTypes from "../core/config/agent-settings";
import type * as WorkChatTypes from "./work-chat";
import type * as TestEnvironmentTypes from "./test-environment";
import type * as ControlHomeTypes from "./control-home";
import type * as DocumentContextTypes from "../common/types/document-context";
import type * as DocumentLibraryTypes from "../infrastructure/vscode/windows/document-library";
import type * as NoteStoreTypes from "../infrastructure/vscode/settings/note-store";
import type * as CompanionTypes from "../modules/chat/companion";
import type * as DesktopBotTypes from "../modules/chat/desktop-bot";
import type * as AgentRuntimeTypes from "../common/types/agent-runtime";
import type * as UserShellContextTypes from "../modules/chat/user-shell-context";
import type * as RequestTrackingTypes from "./request-tracking";
import type * as GeneralSettingsTypes from "../common/types/general-settings";
import type * as DocsAuditTypes from "../common/types/docs-audit";
import type * as ProviderTypes from "../common/types/provider";
import type * as HostDialogTypes from "../infrastructure/vscode/windows/host-dialog";
import type * as ArchifyClientTypes from "../infrastructure/agent-factory/projects/archify-client";
import type * as ContractsTypes from "../infrastructure/filesystem/contracts";
import type * as SudoBrokerTypes from "../infrastructure/vscode/chat/sudo-broker";
import type * as SecretBrokerTypes from "../infrastructure/vscode/chat/secret-broker";
import type * as DeployWorkflowsTypes from "../infrastructure/github/deploy-workflows";
import type * as PromptShortcutStoreTypes from "../infrastructure/vscode/settings/prompt-shortcut-store";
import type * as ConductorQueueClientTypes from "../infrastructure/agent-factory/projects/conductor-queue-client";
import type * as ChatStateTypes from "../modules/chat/chat-state";
import type * as CliThemeTypes from "../infrastructure/agent-factory/providers/cli-theme";
import type * as ProviderDetectionTypes from "../infrastructure/agent-factory/providers/setup/detection";
import type * as ProviderSettingsTypes from "../infrastructure/vscode/settings/provider-settings";
import type * as ProviderVersionCatalogTypes from "../infrastructure/agent-factory/providers/setup/version-catalog";
import type * as ProviderAuthenticationTypes from "../infrastructure/vscode/settings/provider-authentication";
import type * as AgentClientTypes from "../infrastructure/agent-factory/runtime/agent-client";
import type * as DecisionApprovalTypes from "../common/types/decision";
import type * as OutputPresenterTypes from "../modules/chat/output-presenter";
import type * as MessageFlowTypes from "../modules/chat/message-flow";
import type * as RequestLedgerTypes from "../modules/chat/request-ledger";
import type * as LocalizationTypes from "../common/localization";
import type { AgentPermissions } from "../common/types/agent-permissions";
import type { AgentModels } from "../common/types/agent-models";
import type { StatusItemId } from "../core/config/types";
import type { AttachmentReference } from "../common/types/attachment";
import type { InterviewQuestion, InterviewAnswerSelection } from "../common/types/business-mode";

/** The Variables window's tabs: prompt shortcuts ("/") and secure keys ("$"). */
export type VariablesSection = "shortcuts" | "secrets";

/** Why a send's acceptance could not be confirmed: no host record, not found in the run records, the lookup failed, or it belongs to another session. */
export type ChatRejectionReason = "no-record" | "not-found" | "lookup-failed" | "other-session";

export type TokenField = "inputTokens" | "cachedInputTokens" | "outputTokens" | "reasoningOutputTokens";
export type TokenCounters = Record<TokenField, number | null>;
export interface MeasurementAttempt {
  attempt: number; tokens: TokenCounters; model?: string; provider?: string; promptVersion?: string;
  metrics: Record<string, number | null>;
}
export interface RunMeasurement {
  provider?: string; model?: string; promptVersions: string[]; tokens: TokenCounters;
  partial: Record<TokenField, boolean>; attempts: MeasurementAttempt[]; retries: number | null;
  checksRun?: boolean; verification?: "pass" | "fail"; metrics: Record<string, number | null>;
}

export interface LogRun {
  measurement?: RunMeasurement;
  agentId: string; runId: string; role?: string; status?: string; title?: string;
  /** Source excerpts for the dashboard; complete documents remain available through exact run links. */
  summary?: string; issue?: string; resultAvailable?: boolean; finishedAt?: string;
  workflowId?: string; taskId?: string; parentAgentId?: string; parentRunId?: string; at?: string;
}
export interface LogIssue { agentId?: string; runId?: string; source: string; status: "missing" | "error" | "pending"; error?: string }
/** Step category shown to people and exported to AI readers; `raw` marks low-level records hidden by default. */
export type LogKind = "request" | "lifecycle" | "message" | "reasoning" | "tool" | "file" | "usage" | "result" | "error" | "record" | "wire";
export interface LogTokens { input?: number; output?: number; cached?: number; context?: number; window?: number }
export interface LogRow extends LogRun {
  id: string; source: string; line: number; at?: string; timeKind?: "recorded" | "file-modified" | "run-start"; event: string; severity: string; body: string;
  kind?: LogKind; summary?: string; durationMs?: number; tokens?: LogTokens; raw?: boolean;
}
export interface UsageResource { name: string; kind: "skill" | "document"; action: "read" | "invoke"; count: number }
export interface UsageRunAnalysis {
  agentId: string; runId: string; resources: UsageResource[]; resourceState: "observed" | "partial" | "missing";
  question?: { id: string; category: string }; questionState?: "observed" | "missing";
}
export interface LogCatalog { runs: LogRun[]; issues: LogIssue[]; analysis?: UsageRunAnalysis[] }
export interface LogPage { rows: LogRow[]; issues: LogIssue[]; /** Absent for the whole-project view, which reads newest runs only as far as the page needs. */ total?: number; next?: number }

export interface RunLogQuery {
  agentId?: string; runId?: string; workflowId?: string; taskId?: string;
  /** Dashboard scope: provider/model identity and an inclusive/exclusive run-start window. Empty identity means unrecorded. */
  provider?: string; providers?: readonly string[]; model?: string; runFrom?: string; runTo?: string;
  /** A chat message reference or a run ID: that request's run and every performer run it started. */
  request?: string;
  search?: string; event?: string; errorsOnly?: boolean; from?: string; to?: string; offset?: number;
  /** Include low-level records (wire messages, stream fragments, mirrored trace events, snapshots). */
  raw?: boolean;
  /** Return every matching row in one page, for export. */
  all?: boolean;
}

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

/** One task brief (short-term contract) of this project, read from its loop state in any conversation. */
export interface ProjectTaskEntry {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
  readonly mainAgentId?: string;
  /** The long-term contract this brief executes, when it was bound to one. */
  readonly contract?: { readonly id: string; readonly version?: number };
  readonly loopId?: string;
  readonly workAgentId?: string;
  readonly phase?: string;
  /** "human" when the Human sent this request from the control center; absent for Main dispatch. */
  readonly requestedBy?: "human";
  /** The loop's latest Work run: the only run a running-task addition may target. */
  readonly latestWorkRunId?: string;
  /** Provider handoffs recorded in this loop, oldest first; the earlier session stays read-only. */
  readonly handoffs?: readonly ProjectTaskHandoff[];
  readonly tasks: readonly ProjectTaskDetail[];
}
/** One recorded provider handoff (loop.py handoff); authorization details stay in the loop record. */
export interface ProjectTaskHandoff {
  readonly id: string;
  readonly taskId?: string;
  readonly fromAgentId: string;
  readonly toAgentId: string;
  readonly fromProvider?: string;
  readonly toProvider?: string;
  readonly fromModel?: string;
  readonly toModel?: string;
  readonly reason?: string;
  readonly actor?: string;
  readonly createdAt?: string;
  readonly toRunId?: string;
}
/** One command delivered (or waiting) for a worker, from the loop's managed records only. */
export interface ProjectTaskCommand {
  readonly kind: "request" | "addition" | "revision";
  readonly number?: number;
  readonly baseRevision?: number;
  readonly text: string;
  /** Known sender only: human (recorded actor or control center request) or main (Main's dispatch). */
  readonly sender?: "human" | "main" | "ai";
  readonly at?: string;
  /** queued: accepted, waiting for the next safe Work turn; delivered: sent with runId; undelivered: the task ended first. */
  readonly status: "queued" | "delivered" | "undelivered";
  readonly runId?: string;
}

export interface ProjectTaskDetail {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly completionCriteria?: string;
  readonly userRevisionCount?: number;
  readonly workStatus?: string;
  readonly workAgentId?: string;
  readonly verificationAgentId?: string;
  readonly integration?: readonly { readonly repository: string; readonly phase?: string; readonly mergeCommit?: string }[];
  readonly verificationDisposition?: "not-requested" | "human-skipped";
  readonly verificationStatus?: string;
  readonly allocation?: Readonly<Record<string, unknown>>;
  readonly runs?: readonly ProjectTaskRun[];
  readonly commands?: readonly ProjectTaskCommand[];
}
/** One task reference of the plugin's team roster (loop.py team-roster): what a worker holds now, waits for or failed. */
export interface TeamTaskRef { readonly workflowId?: string; readonly taskId?: string; readonly title?: string; readonly state?: string; readonly latestRunId?: string; readonly parentAgentId?: string }
/** Why a worker is held: a running/queued task, a decision it waits for, or a failed loop. Recorded fields only. */
export interface TeamHold { readonly kind: string; readonly source?: string; readonly runStatus?: string; readonly loopStatus?: string; readonly phase?: string; readonly position?: string; readonly workflowId?: string; readonly taskId?: string; readonly runId?: string }
/** One session-view activity entry without its output, diff or reasoning summary (those stay in the session). */
export type TeamActivity = {
  readonly category: "command" | "file" | "tool";
  readonly phase: "started" | "completed" | "failed";
  readonly text: string;
  readonly title?: string;
} & Omit<ActivityDetails, "summary" | "error">;
export interface TeamRunRef { readonly runId: string; readonly role?: string; readonly status?: string; readonly model?: string; readonly provider?: string; readonly trigger?: string;
  readonly reasoningEffort?: string;
  readonly requestRevision?: number; readonly userRevisionNumber?: number; readonly attempt?: number;
  readonly workflowId?: string; readonly taskId?: string; readonly startedAt?: string; readonly updatedAt?: string; readonly finishedAt?: string;
  /** Localizable phase from this exact running child run's recorded provider events. */
  readonly progressKey?: string;
  /** The latest timeline action of this exact running run, as the session view would show it; never inferred. */
  readonly liveActivity?: TeamActivity;
  /** present | missing | pending, as the plugin reports; never inferred. */
  readonly report?: string; readonly receipt?: string }
/** A compact projection of one team-roster worker; the model is the recorded one (absent means unknown). */
export interface TeamWorker {
  readonly agentId: string; readonly role?: string; readonly workProfile?: string; readonly provider?: string; readonly model?: string; readonly lastModel?: string;
  readonly availability: string;
  readonly current: readonly TeamTaskRef[]; readonly queued: readonly TeamTaskRef[]; readonly failed: readonly TeamTaskRef[];
  readonly holds: readonly TeamHold[]; readonly latestRun?: TeamRunRef; readonly taskCounts: Readonly<Record<string, number>>; readonly runCount: number;
}
/** The team roster as the Control Center consumes it, or why it is not available (an installed plugin without the command). */
export type TeamRoster =
  | { readonly status: "ok"; readonly workers: readonly TeamWorker[] }
  | { readonly status: "unsupported" }
  | { readonly status: "error"; readonly error: string };
/** One conductor's team room (messages.py rooms): its lead agent ID, entry count and latest activity. */
export interface TeamRoomSummary {
  readonly room: string; readonly entries: number; readonly lastAt?: string;
  /** The newest entry's sender (agent id, or "human"/"runtime") and the start of its text. */
  readonly lastFrom?: string; readonly lastText?: string;
  /** The newest entry's form (a post, claim, change notice, release, conflict or signal). */
  readonly lastKind?: string;
  /** The lead's chat name in this window (its session label, else the chat title), when the host knows it. */
  readonly label?: string;
  /** project: the working conductors' room; session: a conductor and the performers it dispatched. */
  readonly kind?: "project" | "session";
}
/** Who a room participant is, for naming it in a conversation. */
export interface TeamMemberProfile { readonly role?: string; readonly workProfile?: string; readonly provider?: string; readonly model?: string }
/** A room entry: a post, a direct message kept in the room, or a project room form (claim, release, change notice or runtime conflict). */
export type TeamRoomEntryKind = "room-post" | "room-direct" | "claim" | "release" | "change" | "conflict";
export interface TeamRoomEntry {
  readonly id: string; readonly kind: TeamRoomEntryKind; readonly text: string; readonly createdAt?: string;
  readonly from: { readonly agentId?: string; readonly role?: string; readonly provider?: string; readonly actor?: string };
  readonly to?: string; readonly mentions?: readonly string[]; readonly replyTo?: string;
  readonly paths?: readonly string[]; readonly claimIds?: readonly string[]; readonly sessions?: readonly string[];
}
/** One working conductor on the project room's status board, read from the records. */
export interface TeamStatusRow {
  readonly conductor: string; readonly active: boolean;
  readonly lastActivity?: string; readonly performers: number; readonly working: readonly string[];
  readonly claims: readonly { readonly id: string; readonly paths: readonly string[]; readonly text: string; readonly createdAt?: string }[];
}
/** One worker's full history (loop.py team-history): every task and every run with its trigger and document state. */
export interface TeamHistoryTask { readonly workflowId?: string; readonly taskId?: string; readonly title?: string; readonly state?: string; readonly lastActivityAt?: string; readonly userRevisionCount?: number; readonly runs: readonly TeamRunRef[] }
/** Read-only baseline and separate delta forms for one exact recorded execution. */
export interface RequestView {
  readonly agentId: string; readonly runId: string; readonly workflowId?: string; readonly taskId?: string; readonly title: string;
  /** An exact recorded internal envelope, not a new user-authored work request. */
  readonly backgroundContinuation?: boolean;
  readonly fields: { readonly goal: string; readonly scope: string; readonly completion: string; readonly references: string; readonly other?: string };
  readonly changes: readonly {
    readonly text: string; readonly number?: number; readonly baseRevision?: number; readonly at?: string; readonly status?: string;
    readonly id?: string; readonly kind?: "revision" | "addition"; readonly runId?: string; readonly requestRevision?: number;
    readonly fields?: { readonly content: string; readonly reason: string; readonly impact: string; readonly completion: string };
  }[];
  readonly original: string; readonly metadata: string;
  /** A Main request as the Human wrote it: the original without recorded guidance; empty for a background report. */
  readonly humanText?: string;
}
export type TeamHistory =
  | { readonly status: "ok"; readonly agentId: string; readonly tasks: readonly TeamHistoryTask[] }
  | { readonly status: "unsupported"; readonly agentId: string }
  | { readonly status: "error"; readonly agentId: string; readonly error: string };
export interface ProjectTaskRun {
  readonly agentId: string;
  readonly runId: string;
  /** Recorded execution session, never inferred from the worker's current session. */
  readonly sessionId?: string;
  /** The instruction captured for this exact attempt, independent of later task revisions. */
  readonly instruction?: string;
  readonly humanRequest?: { readonly agentId: string; readonly runId: string; readonly text: string };
  readonly role: "work" | "verification";
  readonly status: string;
  readonly model?: string;
  readonly reasoningEffort?: string;
  /** Provider that executed the run (claude, codex, agy); identifies a run whose model is the provider default. */
  readonly provider?: string;
  readonly workProfile?: string;
  readonly parentRunId?: string;
  /** Delivered follow-up messages that requested this attempt, overriding the original parent query. */
  readonly sourceMessageIds?: readonly string[];
  readonly acceptedAt?: string;
  readonly startedAt?: string;
  readonly finishedAt?: string;
  readonly updatedAt?: string;
  readonly attempt?: number;
  readonly receipt?: { readonly outcome: string; readonly checksRun?: boolean; readonly checks?: string; readonly changedPaths?: readonly string[] };
  readonly verification?: {
    readonly decision: "pass" | "fail";
    readonly verifiedWorkRunId: string;
    readonly findings: readonly { readonly id: string; readonly path: string; readonly location: string; readonly problem: string; readonly evidence: string; readonly correction: string }[];
  };
  /** highlight: the report's stated outcome (value, count, remaining problem) picked by rule; absent when none is stated. */
  readonly result?: { readonly availability: "recorded" | "missing" | "error"; readonly summary?: string; readonly highlight?: string; readonly error?: string };
  /** Whether this run's request.md (the work request it received) exists; opened by its exact agent/run. */
  readonly request?: { readonly availability: "recorded" | "missing" };
  readonly usage?: Readonly<Record<string, number | null>>;
  readonly context?: Readonly<Record<string, string | number | boolean | null>>;
  readonly handoff?: { readonly slot?: string; readonly epoch?: number };
  readonly errorCode?: string;
}

/** Captured submission intent and app-added guidance, never the full provider prompt. */
/** What one timeline action did and touched; every field is optional and omitted when unobserved. */
export type ActivityKind = "read" | "search" | "list" | "run" | "test" | "git" | "edit" | "web" | "page" | "tool" | "think" | "skill";
export interface ActivityDetails {
  readonly kind?: ActivityKind;
  /** Path, pattern, query, URL or tool identity the action acted on. */
  readonly target?: string;
  /** Where a search/list ran, or a tool's key argument. */
  readonly scope?: string;
  readonly lineStart?: number;
  readonly lineEnd?: number;
  readonly durationMs?: number;
  /** Only nonzero exit codes are reported. */
  readonly exitCode?: number;
  readonly error?: string;
  /** Reasoning summary shown when a thinking row is opened. */
  readonly summary?: string;
}

export interface MessageSubmission {
  readonly backgroundContinuation?: boolean;
  readonly runId?: string;
  readonly acceptedAt?: string;
  readonly taskMode: TaskSelectionTypes.TaskSelection;
  readonly businessMode: BusinessModeTypes.BusinessMode;
  readonly goal: boolean;
  readonly guidance?: string;
}

export type ToolRole = "main" | "work" | "explore" | "verification";
export type ToolEffect = "read" | "records" | "project";
/** One entry of the plugin's tool catalog as the tools screen shows it. */
export interface ToolCatalogEntry {
  readonly name: string;
  readonly script: string;
  readonly command?: string;
  readonly description: string;
  readonly roles: readonly ToolRole[];
  readonly effect: ToolEffect;
  readonly arguments: readonly { readonly name: string; readonly kind: string; readonly required: boolean; readonly description?: string }[];
}

/** What the owner window shows of one open conductor chat's owners beyond its flow records. */
export interface ConductorOwnerMarks {
  readonly chatId: string;
  /** The chat's own primary session, which cannot be closed. */
  readonly primaryAgentId?: string;
  /** Owners another owner named while a limit held them back, until they run again. */
  readonly mentioned: readonly string[];
  readonly reservations: readonly { readonly owner: string; readonly dueAt: string; readonly note?: string; readonly importance?: string }[];
  /** Owners whose conversation is being compacted now. */
  readonly compacting?: readonly string[];
  /** The model each owner chose for itself, by session agent ID; an owner without one keeps the model it last ran with. */
  readonly sessionModels?: Readonly<Record<string, { readonly model?: string; readonly reasoningEffort?: string;
    readonly helpers?: Readonly<Partial<Record<"work" | "workLight", { readonly model: string; readonly reasoningEffort?: string }>>> }>>;
  /** The chat's own Development and Fix helper models, which an owner without its own choice uses (Human 2026-11-19, message 35750b1b). */
  readonly helperDefaults?: Readonly<Partial<Record<"work" | "workLight", { readonly model: string; readonly reasoningEffort?: string }>>>;
  /** The models the owner window may offer, from the detected providers; each owner offers only its own provider's. */
  readonly models?: readonly string[];
}

export type ClientMessage =
  | WorkChatTypes.WorkChatRequest
  | WorkChatTypes.SessionLabelRequest
  | WorkChatTypes.SessionReopenRequest
  /** Closes one owner session of this conductor chat after the Human confirms (Human 2026-11-10, message 79079e3b). */
  | { readonly type: "session.reopen"; readonly agentId: string }
  | { readonly type: "session.close"; readonly agentId: string }
  /**
   * Starts one owner session of this conductor chat on a new conversation after the Human confirms (Human 2026-11-15,
   * message fcda0521: reset per owner, not the whole chat). The chat's timeline, numbers and helper work stay.
   */
  | { readonly type: "session.reset"; readonly agentId: string }
  /**
   * Compacts one owner session's conversation now (Human 2026-11-16, message cc65f550): unlike a reset, the session keeps
   * the gist of its conversation and only its context shrinks. No confirmation; a working session is not compacted.
   */
  | { readonly type: "session.compact"; readonly agentId: string }
  | { readonly type: "session.add" }
  /**
   * The work tab's owner window adds, closes or opens the room of a conductor chat's owner sessions (Human 2026-11-15:
   * the chat's session tabs moved to the owner window). Each runs as the chat's own request of the same name.
   */
  | { readonly type: "work.session.add"; readonly chatId: string }
  | { readonly type: "work.session.close"; readonly chatId: string; readonly agentId: string }
  | { readonly type: "work.session.reset"; readonly chatId: string; readonly agentId: string }
  | { readonly type: "work.session.compact"; readonly chatId: string; readonly agentId: string }
  /**
   * The owner window sets the model one owner session runs its next queries on (Human 2026-11-18, messages fa92db87 and
   * f5f79959; first decided 2026-11-09, message 9cc70399). Without a model the owner follows the composer's model again.
   */
  | { readonly type: "work.session.model"; readonly chatId: string; readonly agentId: string;
      /** Whose model: the owner's own (default) or that of the helpers it starts (Human 2026-11-18, message 85bae0d8). */
      readonly role?: "owner" | "work" | "workLight"; readonly model?: string;
      readonly reasoningEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" }
  /**
   * The owner window stops one owner's running turn, or withdraws one of the Human's queries that has not started (waiting
   * for its owner or for the distributor), when it went to the wrong owner (Human 2026-11-17, "담당자별로 … 중지"). The other
   * owners keep working; finished changes and the owner's helpers are not touched.
   */
  | { readonly type: "work.session.stop"; readonly chatId: string; readonly agentId: string }
  | { readonly type: "work.query.cancel"; readonly chatId: string; readonly messageId: string }
  | { readonly type: "work.room.open"; readonly chatId: string }
  /**
   * A helper's request and report together, shown in a modal of the owner window (Human 2026-11-18, message 993f673e). The
   * webview names only the helper and its run; the host reads that run's own files from the runtime store.
   */
  | { readonly type: "work.helper.report"; readonly agentId: string; readonly runId: string }
  | TestEnvironmentTypes.TestEnvironmentRequest
  | ControlHomeTypes.ControlHomeMessage
  | { readonly type: "control.logs.open"; readonly agentId?: string; readonly runId?: string; readonly workflowId?: string; readonly taskId?: string;
      readonly provider?: string; readonly providers?: readonly string[]; readonly model?: string; readonly runFrom?: string; readonly runTo?: string }
  | { readonly type: "worker.chat.open"; readonly agentId: string; readonly runId: string }
  /** `secrets` opens the separate Variables window, not a control-center screen; `section` picks its tab. */
  | { readonly type: "control.view.open"; readonly view: "home" | "performers" | "dashboard" | "flow" | "logs" | "docs" | "notes" | "connections" | "secrets"; readonly section?: VariablesSection }
  | { readonly type: "control.tabs.order"; readonly order: readonly string[] }
  /** Project-scoped conductor session folding; display data only. */
  | { readonly type: "control.flow.sessionLimit"; readonly count: number }
  | { readonly type: "control.flow.collapsed"; readonly ids: readonly string[] }
  | { readonly type: "experience.request"; readonly requestId: number; readonly action: DocumentContextTypes.ExperienceAction | "use"; readonly input: DocumentContextTypes.ExperienceInput }
  /** `reconcile` backs up changed host copies, then rebuilds every managed host from docs/skills under the same plan. */
  | { readonly type: "docs.sync.request"; readonly requestId: number; readonly planId: string; readonly reconcile?: true }
  | { readonly type: "docs.tree.state"; readonly expanded: readonly string[]; readonly collapsed: readonly string[]; readonly scope: "global" | "project" }
  | { readonly type: "docs.list.request"; readonly requestId: number; readonly language?: "ko" | "en" }
  | { readonly type: "tools.request"; readonly requestId: number }
  | { readonly type: "docs.read.request" | "docs.diagram.request"; readonly requestId: number; readonly language?: "ko" | "en"; readonly source: DocumentLibraryTypes.DocumentSource; readonly path: string }
  | { readonly type: "docs.open"; readonly source: DocumentLibraryTypes.DocumentSource; readonly path: string }
  | { readonly type: "usage.request"; readonly requestId: number; readonly analysis?: boolean }
  | { readonly type: "usage.account.request"; readonly requestId: number; readonly force?: boolean }
  | { readonly type: "logs.runs.request"; readonly requestId: number }
  | { readonly type: "logs.read.request"; readonly requestId: number; readonly query: RunLogQuery }
  | { readonly type: "control.center.open"; readonly workflowId?: string; readonly taskId?: string; readonly view?: "notes" | "flow"; readonly messageId?: string; readonly draft?: NoteStoreTypes.NoteDraft }
  | { readonly type: "agent.preset.field"; readonly scope: AgentSettingsTypes.AgentPresetScope; readonly name: string; readonly role: AgentSettingsTypes.AgentRole; readonly field: "model" | "reasoningEffort" | "fast"; readonly value: string | boolean }
  | { readonly type: "agent.preset.fast"; readonly scope: AgentSettingsTypes.AgentPresetScope; readonly name: string; readonly role: AgentSettingsTypes.AgentRole; readonly model: string; readonly value: boolean }
  | { readonly type: "bot.interact"; readonly action: CompanionTypes.CompanionAction }
  | DesktopBotTypes.DesktopBotClientMessage
  | { readonly type: "contract.open"; readonly id: string }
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
  /** Read-only supervision verdicts of unfinished loops (operation_records.py supervise --dry-run). */
  | { readonly type: "supervision.request" }
  /** One worker's team history; requestId lets the view drop a reply that arrives after a newer request. */
  | { readonly type: "team.history.request"; readonly agentId: string; readonly requestId: number }
  /** Open one exact run's request, result or receipt from the team history. */
  | { readonly type: "team.run.open"; readonly agentId: string; readonly runId: string; readonly document: "request" | "result" | "receipt"; readonly raw?: true }
  /** The full result text of one run, read for display (answered with the same type, `text` or `error`). */
  | { readonly type: "team.run.result"; readonly agentId: string; readonly runId: string }
  /** One team room's entries, read for display (answered with `team.room.result`). */
  | { readonly type: "team.room.request"; readonly room: string }
  /**
   * A conductor chat's owners' room (Human decision 2026-11-10): read it. What the Human writes there is a "@전체" mention
   * of every open owner (Human 2026-11-16), sent like any other mention.
   */
  | { readonly type: "owners.room.request" }
  /** The user's own message in the owners' room, posted when it mentions several owners or "@전체" (Human 2026-11-10, message 18de6733). */
  | { readonly type: "owners.room.post"; readonly text: string }
  /** The user cancels an owner's pending reservation. */
  | { readonly type: "owners.reservation.cancel"; readonly id: string }
  /** Detected models a provider handoff may target. */
  | { readonly type: "handoff.models.request" }
  /** Display order of the control center's workers, by agent ID; it changes no worker or run. */
  | { readonly type: "worker.order"; readonly order: readonly string[] }
  | { readonly type: "project.task.open"; readonly workflowId: string; readonly taskId: string; readonly target: "chat" | "run" | "records" | "feedback" | "result" | "request"; readonly agentId?: string; readonly runId?: string }
  | { readonly type: "agent.preset"; readonly action: "save" | "apply" | "copy" | "update" | "delete" | "rename" | "default"; readonly scope: "global" | "project" | "chat"; readonly name: string; readonly newName?: string; readonly sourceName?: string }
  | { readonly type: "agent.defaults.save"; readonly scope: "global" | "project"; readonly role: AgentSettingsTypes.AgentRole; readonly field: "model" | "reasoningEffort" | "fast"; readonly value: string | boolean }
  | { readonly type: "agent.defaults.fast"; readonly scope: "global" | "project"; readonly role: AgentSettingsTypes.AgentRole; readonly model: string; readonly value: boolean }
  | { readonly type: "worktree.create"; readonly repository: string; readonly name: string; readonly base: string }
  | { readonly type: "worktree.merge" | "worktree.refresh" | "worktree.repositories" }
  | { readonly type: "deploy.detect" }
  | { readonly type: "deploy.token"; readonly secret: string }
  | { readonly type: "deploy.run"; readonly workflowId: number; readonly inputs: Readonly<Record<string, string | boolean>> }
  | { readonly type: "notes.folder.create"; readonly scope: NoteStoreTypes.NoteScope; readonly parent: string; readonly name: string; readonly requestId: string }
  | { readonly type: "notes.folder.rename"; readonly scope: NoteStoreTypes.NoteScope; readonly folder: string; readonly name: string; readonly requestId: string }
  | { readonly type: "notes.folder.move"; readonly scope: NoteStoreTypes.NoteScope; readonly folder: string; readonly parent: string; readonly requestId: string }
  | { readonly type: "notes.list"; readonly requestId?: string; readonly scope: NoteStoreTypes.NoteScope }
  | { readonly type: "notes.attachment.add"; readonly scope: NoteStoreTypes.NoteScope; readonly id: string; readonly revision: number; readonly requestId: string }
  | ({ readonly type: "notes.attachment.import"; readonly scope: NoteStoreTypes.NoteScope; readonly id: string; readonly requestId: string }
    & ({ readonly uri: string; readonly clipboard?: true } | { readonly name: string; readonly size: number; readonly data: string }))
  | { readonly type: "notes.attachment.preview" | "notes.attachment.open" | "notes.attachment.download"; readonly scope: NoteStoreTypes.NoteScope; readonly id: string; readonly attachmentId: string; readonly requestId: string }
  | { readonly type: "notes.insert"; readonly text: string; readonly requestId: string; readonly scope?: NoteStoreTypes.NoteScope; readonly attachmentIds?: readonly string[] }
  | { readonly type: "notes.draft.accepted"; readonly id: string; readonly scope: NoteStoreTypes.NoteScope }
  | { readonly type: "promptShortcuts.list" }
  | { readonly type: "promptShortcuts.save"; readonly shortcut: { readonly id: string; readonly name: string; readonly description?: string; readonly body: string; readonly revision: number } }
  | { readonly type: "promptShortcuts.delete"; readonly id: string; readonly revision: number }
  | { readonly type: "notes.save"; readonly requestId?: string; readonly scope: NoteStoreTypes.NoteScope; readonly note: Omit<NoteStoreTypes.Note, "updatedAt"> }
  | { readonly type: "bots.configure"; readonly enabled: boolean }
  | { readonly type: "bot.talk"; readonly requestId: string; readonly text: string }
  | { readonly type: "bot.character.save"; readonly character: "lumi" | "factory" }
  | { readonly type: "bot.model.save"; readonly model: string }
  | { readonly type: "bot.prompt.save"; readonly requestId: string; readonly prompt: string; readonly character?: "lumi" | "factory" }
  | { readonly type: "client.ready"; readonly pendingMessageIds?: readonly string[]; readonly pendingRequests?: readonly Extract<ClientMessage, { type: "chat.send" }>[];
    /** Answers the view still shows unfinished; the host checks whether they ended while it was away. */
    readonly unfinishedRuns?: readonly { readonly agentId: string; readonly runId: string }[] }
  /** A webview-side error or notable event for the host diagnostics log; never chat content. */
  | { readonly type: "client.log"; readonly level: "warn" | "error"; readonly event: string; readonly detail?: string }
  /** Development test bridge only: the chat webview's answer to debug.input or debug.snapshot.request. */
  | { readonly type: "debug.report"; readonly requestId: string; readonly kind: "input" | "snapshot" | "capture"; readonly payload: Readonly<Record<string, unknown>> }
  | { readonly type: "chat.status"; readonly ids: readonly string[]; readonly retry?: boolean; readonly pendingRequests?: readonly Extract<ClientMessage, { type: "chat.send" }>[] }
  | { readonly type: "execution.select"; readonly mode: AgentRuntimeTypes.ExecutionMode }
  | { readonly type: "message.copy"; readonly text: string }
  /** Fork the conversation after this run into a new chat (contract WC-cli-feature-parity F04). */
  | { readonly type: "chat.fork"; readonly runId: string; readonly agentId?: string }
  | { readonly type: "reference.copy"; readonly id: string }
  | { readonly type: "image.resolve"; readonly href: string }
  | { readonly type: "image.displayed"; readonly runId: string; readonly imageId: string; readonly digest: string; readonly displayed: boolean }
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
  | { readonly type: "host.dialog.result"; readonly id: string; readonly confirmed: boolean }
  | { readonly type: "sudo.reply"; readonly id: string; readonly key?: string; readonly iv?: string; readonly data?: string; readonly cancelled?: boolean }
  /** Secure input: the value is sealed with the host's one-time key from secret.challenge; agents only see `name`. */
  | { readonly type: "secret.prepare"; readonly id: string }
  | { readonly type: "secret.store"; readonly id: string; readonly name: string; readonly key: string; readonly iv: string; readonly data: string }
  /** Secure key management page: list registered keys (names and times only) and delete one. */
  | { readonly type: "secret.list" }
  | { readonly type: "secret.delete"; readonly name: string }
  | { readonly type: "decision.approve"; readonly runId: string; readonly language?: "ko" | "en" }
  | { readonly type: "goal.control"; readonly action: AgentRuntimeTypes.GoalAction }
  /** Without agentId the project's value; with it, that owner session's own value in a conductor chat (Human 2026-11-12). */
  | { readonly type: "workIsolation.set"; readonly value: boolean; readonly agentId?: string }
  /** The chat's current role, for its tab icon: a Main chat in conductor mode, or a performer. */
  | { readonly type: "chat.role"; readonly role: "conductor" | "performer" }
  | { readonly type: "general.set"; readonly key: keyof GeneralSettingsTypes.GeneralSettings; readonly value: GeneralSettingsTypes.GeneralSettings[keyof GeneralSettingsTypes.GeneralSettings] }
  | ({ readonly type: "docsAudit.set" } & DocsAuditTypes.DocsAuditSchedule)
  | { readonly type: "docsAudit.started"; readonly messageId?: string }
  | { readonly type: "queue.resume" }
  /** Send the waiting queued messages as the answer to the pending Human decision. */
  | { readonly type: "queue.answer" }
  /**
   * Withdraw a queued message before it runs; `restore` returns its text to the composer for editing.
   * `dismiss` clears a send whose acceptance cannot be confirmed: its record is closed without resending or
   * cancelling anything, so a run that did start keeps its result.
   */
  | { readonly type: "queue.remove"; readonly id: string; readonly restore?: boolean; readonly dismiss?: boolean }
  /** The Human chose a model on another provider: move this chat's conversation there now (Human request 2026-11-10). */
  | { readonly type: "session.migrate"; readonly model: string; readonly reasoningEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" }
  | { readonly type: "conductor.control"; readonly action: "cancel" | "approve" | "resolve-input" | "answer-worker" | "answer-question" | "resolve-area" | "integrate-workspace" | "cleanup-workspace" | "revise"; readonly requestId?: string; readonly delegationId?: string;
      readonly inputId?: string; readonly questionId?: string; readonly area?: { readonly domainId: string }; readonly relation?: "new" | "followup"; readonly expectedVersion?: number; readonly chatId?: string; readonly text?: string }
  | { readonly type: "conductor.resync" }
  | { readonly type: "run.cancel" }
  | { readonly type: "conversation.clear" }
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
  | { readonly type: "workflow.decision"; readonly workAgentId: string; readonly loopId: string; readonly decision: "continue" | "stop" }
  | { readonly type: "workflow.answer"; readonly workAgentId: string; readonly loopId: string; readonly decisionId: string; readonly questionHash: string; readonly answer: string }
  | { readonly type: "conversations.request" }
  | { readonly type: "conversation.read"; readonly conversationId: string | null; readonly before?: string; readonly requestId: string }
  /** One older page of the chat, or of one of its Main sessions for that session's tab (`before` omitted: its newest page). */
  | { readonly type: "history.request"; readonly before?: string; readonly session?: string }
  | { readonly type: "agents.request" }
  | { readonly type: "agent.open"; readonly agentId: string; readonly runId?: string }
  | { readonly type: "attachments.pick" }
  | { readonly type: "attachments.addUris"; readonly requestId?: string; readonly uris: readonly string[] }
  | { readonly type: "attachments.createText"; readonly text: string }
  | { readonly type: "attachments.createImage"; readonly id: string; readonly name: string; readonly mediaType: string; readonly size: number; readonly data: string }
  | { readonly type: "attachments.createFile"; readonly id: string; readonly name: string; readonly size: number; readonly data: string }
  | { readonly type: "attachments.restore"; readonly attachments: readonly { readonly id: string; readonly name: string; readonly target: "composer" | "history" }[] }
  | { readonly type: "attachment.convert"; readonly id: string; readonly name: string; readonly requestId: string; readonly mediaType: string }
  | { readonly type: "attachment.converted"; readonly id: string; readonly name: string; readonly mediaType: string; readonly size: number; readonly data: string }
  | { readonly type: "attachment.revealConverted"; readonly id: string }
  /** Settings image tool: an image already resized or re-encoded in the webview, saved as a new file. */
  | { readonly type: "image.tool.save"; readonly id: string; readonly name: string; readonly mediaType: string; readonly size: number; readonly data: string }
  | { readonly type: "image.tool.reveal"; readonly id: string }
  /** Settings developer tab (Agent Factory source workspace only): apply the working trees to this VS Code server. */
  | { readonly type: "developer.apply" }
  | { readonly type: "developer.reload" }
  | { readonly type: "attachment.conversionFailed"; readonly id: string }
  | { readonly type: "attachment.open"; readonly id: string }
  | { readonly type: "attachment.remove"; readonly id: string }
  | ({ readonly type: "composer.settings" } & ComposerSettingsFields)
  | {
      readonly type: "status.reorder";
      readonly items: readonly StatusItemId[];
      /** Which status bar the list belongs to; the conductor's when absent. */
      readonly scope?: "conductor" | "performer";
    };

/** Latest account-wide limit windows reported by a provider; resets are Unix seconds, reportedAt is epoch ms. */
export interface AccountUsage {
  readonly fiveHourUsedPercent?: number;
  readonly fiveHourResetsAt?: number;
  readonly weeklyUsedPercent?: number;
  readonly weeklyResetsAt?: number;
  readonly reportedAt: number;
}

/** Sanitized provider account observations. Credentials and account identities never cross this boundary. */
export interface AccountQuotaWindow {
  readonly id: string;
  readonly label: string;
  readonly durationMinutes?: number;
  readonly usedPercent: number;
  readonly resetsAt?: number;
}
export interface ProviderAccountUsage {
  readonly provider: "codex" | "claude" | "antigravity";
  readonly source: "codex-app-server" | "claude-oauth" | "agy";
  readonly status: "ok" | "unavailable" | "error";
  /** The latest attempt, successful or not. */
  readonly checkedAt: string;
  /** When the shown windows were read. Older than `checkedAt` when the latest attempt failed for the same account. */
  readonly succeededAt?: string;
  readonly plan?: string;
  readonly issue?: "missing-cli" | "not-signed-in" | "unsupported" | "no-data" | "fetch-failed";
  readonly windows: readonly AccountQuotaWindow[];
  readonly history?: {
    readonly lifetimeTokens?: number;
    readonly scope?: "account" | "local";
    readonly partial?: boolean;
    readonly issue?: "fetch-failed";
    readonly daily: readonly { readonly date: string; readonly tokens: number }[];
  };
}

export type HostMessage =
  | { readonly type: "work.selection"; readonly agentId: string; readonly runId?: string }
  /**
   * The answer to `work.helper.report`: the run's request and, once written, its report, as recorded. `result` is absent
   * while the helper still works; `error` replaces both when the run or its request is not in the records.
   */
  | { readonly type: "work.helper.report.result"; readonly agentId: string; readonly runId: string; readonly request?: string; readonly result?: string; readonly error?: string }
  | WorkChatTypes.WorkChatResponse
  | TestEnvironmentTypes.TestEnvironmentResponse
  | { readonly type: "control.docs.open"; readonly source: DocumentLibraryTypes.DocumentSource; readonly path: string }
  | { readonly type: "control.notes.select"; readonly scope: NoteStoreTypes.NoteScope; readonly id: string }
  | { readonly type: "settings.open"; readonly section: "general" | "providers" }
  | { readonly type: "usage.account.report"; readonly requestId: number; readonly accounts: readonly ProviderAccountUsage[]; readonly refreshing?: boolean }
  | ({ readonly type: "host.dialog"; readonly id: string } & HostDialogTypes.HostDialogRequest)
  | { readonly type: "usage.report"; readonly requestId: number; readonly runs?: readonly LogRun[]; readonly issues?: readonly LogIssue[]; readonly analysis?: readonly UsageRunAnalysis[]; readonly error?: string }
  | { readonly type: "control.logs.selection"; readonly selection: RunLogQuery }
  | { readonly type: "tools.catalog"; readonly requestId: number; readonly tools?: readonly ToolCatalogEntry[]; readonly error?: string }
  | { readonly type: "docs.list"; readonly requestId: number; readonly groups?: readonly DocumentLibraryTypes.DocumentGroup[]; readonly error?: string }
  | Extract<ClientMessage, { type: "docs.tree.state" }>
  | { readonly type: "docs.read"; readonly requestId: number; readonly source: DocumentLibraryTypes.DocumentSource; readonly path: string; readonly text?: string; readonly metadata?: string; readonly image?: string; readonly revision?: string; readonly evidenceError?: string; readonly error?: string }
  | { readonly type: "docs.diagram"; readonly requestId: number; readonly source: DocumentLibraryTypes.DocumentSource; readonly path: string; readonly diagram?: ArchifyClientTypes.ArchifyPreview; readonly error?: string }
  /** A watched Document folder changed; the viewer reloads its list and open document. */
  | { readonly type: "docs.changed" }
  | { readonly type: "docs.sync.result"; readonly requestId: number; readonly data?: Record<string, unknown>; readonly error?: string }
  | { readonly type: "logs.runs"; readonly requestId: number; readonly runs?: readonly LogRun[]; readonly issues?: readonly LogIssue[]; readonly error?: string }
  | { readonly type: "logs.page"; readonly requestId: number; readonly rows?: readonly LogRow[]; readonly issues?: readonly LogIssue[]; readonly total?: number; readonly next?: number; readonly error?: string }
  | { readonly type: "worker.visibility.result"; readonly hiddenWorkers: readonly string[]; readonly error?: string }
  | { readonly type: "experience.result"; readonly requestId: number; readonly action: DocumentContextTypes.ExperienceAction | "use"; readonly data?: Record<string, unknown>; readonly error?: string }
  | { readonly type: "composer.evidence"; readonly title: string; readonly documentContext: DocumentContextTypes.DocumentContext }
  | { readonly type: "composer.reference"; readonly text: string }
  | { readonly type: "interview.question"; readonly question: InterviewQuestion; readonly runId?: string }
  | { readonly type: "usage.accounts"; readonly accounts: Readonly<Record<string, AccountUsage>> }
  | { readonly type: "agent.preset.field.result"; readonly error?: string }
  | { readonly type: "contracts.list"; readonly contracts: readonly ContractsTypes.ContractEntry[]; readonly error?: string }
  | { readonly type: "project.tasks"; readonly entries: readonly ProjectTaskEntry[]; readonly error?: string; readonly helperNumbers?: Readonly<Record<string, Readonly<Record<string, number>>>>; readonly ownerContext?: Readonly<Record<string, { readonly usedTokens: number; readonly contextWindowTokens: number }>>; readonly workerOrder?: readonly string[]; readonly hiddenWorkers?: readonly string[]; readonly modelAliases?: Readonly<Record<string, string>> }
  | { readonly type: "request.view"; readonly view: RequestView }
  | { readonly type: "team.rooms"; readonly rooms: readonly TeamRoomSummary[]; readonly error?: string }
  /** Owners' pending reservations of their own later starts. */
  | { readonly type: "chat.reservations"; readonly reservations: readonly { readonly id: string; readonly owner: string; readonly dueAt: string; readonly note: string; readonly importance?: "high" | "normal" | "low" }[] }
  | { readonly type: "owners.room.result"; readonly room: string; readonly entries?: readonly TeamRoomEntry[]; readonly error?: string }
  | { readonly type: "team.room.result"; readonly room: string; readonly members?: readonly string[]; readonly entries?: readonly TeamRoomEntry[]; readonly profiles?: Readonly<Record<string, TeamMemberProfile>>; readonly unreadable?: number; readonly status?: readonly TeamStatusRow[]; readonly error?: string }
  | { readonly type: "agent.preset.result"; readonly scope?: AgentSettingsTypes.AgentPresetScope; readonly name?: string; readonly settings?: AgentSettingsTypes.AgentDefaults; readonly error?: string }
  | { readonly type: "agent.defaults"; readonly settings: AgentSettingsTypes.AgentDefaultsSnapshot }
  | SudoBrokerTypes.SudoChallenge
  | { readonly type: "sudo.closed" }
  | { readonly type: "secret.challenge"; readonly id: string; readonly publicKey: string }
  | { readonly type: "secret.stored"; readonly id: string; readonly name: string; readonly failed?: true }
  | { readonly type: "secret.entries"; readonly entries: readonly SecretBrokerTypes.SecretEntry[] }
  | { readonly type: "secret.deleted"; readonly name: string; readonly failed?: true }
  /** The Variables window (view "secrets") switches to the tab a chat's "/" or "$" menu asked for. */
  | { readonly type: "variables.section"; readonly section: VariablesSection }
  | { readonly type: "attachment.conversionResult"; readonly id: string; readonly path?: string; readonly error?: string }
  | { readonly type: "image.tool.saved"; readonly id: string; readonly path?: string; readonly error?: string }
  /** Sent only to the settings home of the Agent Factory source workspace; its developer tab stays hidden otherwise. */
  | { readonly type: "developer.tools"; readonly running: boolean }
  | { readonly type: "developer.apply.progress"; readonly stage: "package" | "plugin" | "install" }
  | { readonly type: "developer.apply.result"; readonly error?: string }
  | { readonly type: "attachment.encode"; readonly id: string; readonly source: string; readonly mediaType: string; readonly name: string }
  | { readonly type: "worktree.created"; readonly error?: string; readonly created?: boolean }
  | { readonly type: "worktree.repositories"; readonly repositories: readonly AgentRuntimeTypes.WorktreeRepository[] }
  | { readonly type: "deploy.targets"; readonly target?: DeployWorkflowsTypes.DeployTarget; readonly error?: string }
  | { readonly type: "deploy.status"; readonly run?: DeployWorkflowsTypes.DeployRun; readonly repository?: string; readonly error?: string }
  | { readonly type: "composer.prefill"; readonly text: string }
  | { readonly type: "worktree.updated"; readonly value?: AgentRuntimeTypes.ConversationWorktree; readonly busy?: boolean; readonly supported?: boolean }
  | { readonly type: "promptShortcuts.result"; readonly shortcuts: readonly PromptShortcutStoreTypes.PromptShortcut[];
      readonly action?: "save" | "delete"; readonly id?: string; readonly error?: string; readonly code?: string }
  | { readonly type: "notes.list.result"; readonly folders?: readonly string[]; readonly scope: NoteStoreTypes.NoteScope; readonly notes: readonly NoteStoreTypes.Note[]; readonly error?: string; readonly requestId?: string; readonly folder?: string }
  | { readonly type: "notes.save.result"; readonly requestId?: string; readonly scope: NoteStoreTypes.NoteScope; readonly id: string; readonly note?: NoteStoreTypes.Note; readonly error?: string }
  | { readonly type: "notes.attachment.result"; readonly requestId: string; readonly scope: NoteStoreTypes.NoteScope; readonly id: string; readonly attachment?: NoteStoreTypes.NoteAttachment; readonly uris?: readonly string[]; readonly preview?: string; readonly error?: string }
  | { readonly type: "notes.insert.result"; readonly requestId: string; readonly error?: string }
  | { readonly type: "notes.draft.accepted"; readonly id: string; readonly scope: NoteStoreTypes.NoteScope }
  | { readonly type: "control.notes.open"; readonly draft?: NoteStoreTypes.NoteDraft; readonly chatTitle?: string }
  | { readonly type: "bot.companion"; readonly companion: CompanionTypes.CompanionState; readonly working: number; readonly outcome?: "completed" | "failed"; readonly outcomeUntil: number }
  | { readonly type: "bots.updated"; readonly enabled: boolean; readonly botCharacter?: "lumi" | "factory"; readonly localCompanionAvailable?: boolean; readonly botDefaultPrompt?: string; readonly botModel?: string; readonly botPrompt?: string }
  | DesktopBotTypes.DesktopBotHostMessage
  | { readonly type: "bot.model.saved"; readonly model: string; readonly failed?: boolean }
  | { readonly type: "bot.prompt.saved"; readonly requestId: string; readonly prompt?: string; readonly failed?: boolean }
  | { readonly type: "chat.rejected"; readonly id: string; readonly retryable?: boolean; readonly reason?: ChatRejectionReason }
  | { readonly type: "conversation.edited"; readonly agentId: string; readonly conversationId: string; readonly undoneRuns: readonly string[] }
  | { readonly type: "chat.restored"; readonly requests: readonly Extract<ClientMessage, { type: "chat.send" }>[] }
  | { readonly type: "chat.removed"; readonly id: string; readonly removed: boolean; readonly restore?: boolean; readonly cancelled?: boolean }
  | { readonly type: "conductor.state"; readonly enabled: boolean; readonly targeting?: boolean; readonly role?: string; readonly error?: string }
  | { readonly type: "conductor.snapshot"; readonly snapshot: Readonly<Record<string, unknown>> }
  | { readonly type: "conductor.feed"; readonly cursor: number; readonly entries: readonly ConductorQueueClientTypes.ConductorFeedEntry[]; readonly emittedAt: number }
  | { readonly type: "conductor.accepted"; readonly id: string; readonly text: string; readonly acceptedAt: string; readonly inputId: string }
  | { readonly type: "chat.pending"; readonly id: string }
  | { readonly type: "chat.started"; readonly secureInput?: boolean; readonly submission?: MessageSubmission; readonly id: string; readonly text: string; readonly attachments: readonly AttachmentReference[] }
  | { readonly type: "agent.run.selected"; readonly capturedRun?: ChatStateTypes.CapturedAgentRun }
  | { readonly type: "execution.updated"; readonly mode?: AgentRuntimeTypes.ExecutionMode | "read-only" }
  | { readonly type: "syntax.theme"; readonly selection: CliThemeTypes.CliTheme }
  | { readonly type: "branch.updated"; readonly branch?: string }
  | { readonly type: "goal.updated"; readonly goal: AgentRuntimeTypes.NativeGoal | null; readonly error?: string }
  | { readonly type: "workIsolation.updated"; readonly value: boolean; readonly agentId?: string }
  | { readonly type: "general.updated"; readonly settings: GeneralSettingsTypes.GeneralSettings; readonly error?: string }
  | { readonly type: "notification.sound" }
  | ({ readonly type: "docsAudit.updated" } & DocsAuditTypes.DocsAuditSchedule)
  | { readonly type: "docsAudit.due" }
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
      readonly type: "attachments.add";
      readonly requestId?: string;
      readonly attachments: readonly AttachmentReference[];
    }
  | {
      readonly type: "attachments.restored";
      readonly attachments: readonly (AttachmentReference & { readonly target: "composer" | "history" })[];
    }
  | { readonly type: "attachment.rejected"; readonly id: string }
  | {
      readonly type: "task.stop.result";
      readonly workflowId: string;
      readonly taskId: string;
      readonly error?: string;
    }
  | { readonly type: "task.delete.result"; readonly mainAgentId: string; readonly workflowId: string; readonly taskId: string; readonly error?: string }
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
  | { readonly type: "session.bound"; readonly agentId: string; readonly reset?: boolean; readonly conversationId?: string }
  | { readonly type: "conversation.clearing"; readonly busy: boolean }
  | { readonly type: "conversation.cleared"; readonly conversationId: string }
  /** The chat's primary session started a new conversation by itself; the timeline stays and later pages read under it. */
  | { readonly type: "conversation.rebound"; readonly agentId: string; readonly conversationId: string }
  | { readonly type: "conversations.list"; readonly conversations: readonly AgentRuntimeTypes.SavedConversation[]; readonly error?: string }
  | { readonly type: "conversation.read.result"; readonly requestId: string; readonly history?: AgentClientTypes.ConversationHistory; readonly error?: string }
  | { readonly type: "conversation.history"; readonly agentId: string; readonly history: AgentClientTypes.ConversationHistory; readonly session?: string }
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
  | { readonly type: "chat.route"; readonly route: OutputPresenterTypes.MessageRoute }
  /** This conductor chat's Main sessions with their fixed numbers and roles, for its session tabs. */
  /** The owner session "+" just added and numbered; the chat opens its tab. */
  | { readonly type: "session.added"; readonly agentId: string; readonly number: string }
  | { readonly type: "chat.sessions"; readonly sessions: readonly { readonly visible?: boolean; readonly agentId: string; readonly number?: string; readonly role?: string; readonly model?: string; readonly migrating?: boolean }[];
      /** The work tab's owner-session count and whether the open owner sessions have reached it. */
      readonly limit?: { readonly count: number; readonly full: boolean } }
  | { readonly type: "control.flow.snapshot"; readonly chats: readonly MessageFlowTypes.ConversationFlow[] }
  /** Each open conductor chat's primary session, the owners another owner called and the owners' reservations, for the owner window. */
  | { readonly type: "control.flow.owners"; readonly chats: readonly ConductorOwnerMarks[] }
  /** The owner window asked this conductor chat to show its owners' room. */
  | { readonly type: "owners.room.show" }
  | { readonly type: "control.flow.selection"; readonly chatId: string; readonly messageId?: string }
  /** Tracked requests (one host computation shared by the conductor screen and the chat) and a request to reveal one. */
  | { readonly type: "requests.state"; readonly requests: readonly RequestLedgerTypes.TrackedRequest[] }
  | Extract<RequestTrackingTypes.RequestTrackingMessage, { readonly type: "requests.reveal" }>
  | { readonly type: "chat.assistant"; readonly localization?: { readonly text?: LocalizationTypes.LocalizedMessage }; readonly text: string; readonly phase?: "commentary" | "final"; readonly runId?: string }
  | { readonly type: "chat.delta"; readonly runId: string; readonly stream: "commentary" | "final"; readonly id: string; readonly text: string }
  | { readonly type: "image.resolved"; readonly href: string; readonly src?: string }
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
  | { readonly type: "bot.mood"; readonly unavailable?: boolean; readonly mood?: "calm" | "curious" | "cheerful" | "focused" }
  | { readonly type: "bot.reply.partial"; readonly requestId: string; readonly text: string }
  | { readonly type: "bot.reply"; readonly emotion?: "calm" | "happy" | "shy" | "love" | "surprised" | "playful" | "sleepy"; readonly requestId: string; readonly text?: string; readonly failed?: boolean }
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
