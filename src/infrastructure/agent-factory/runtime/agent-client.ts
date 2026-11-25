import type * as OwnerMentionsTypes from "../../../modules/chat/owner-mentions";
import type * as MessagesTypes from "../../../protocol/messages";
import type * as NodeFsTypes from "node:fs";
import { readProjectSessions } from "./project-sessions";
import { parseExperienceInput, type ExperienceAction, type ExperienceInput } from "../../../common/types/document-context";
import type { HomeRun } from "../../../protocol/control-home";
import { listLogRuns, readRunLogs, type LogCatalog, type LogPage, type LogQuery } from "./run-logs";
import { codexConnectionEnvironment } from "./codex-connection-host";
import { diagnostics, describeError } from "../../../common/diagnostics";

const log = diagnostics("runtime");
/** How often observers ask the plugin to heal one loop; a live driver advances it every 2 s on its own. */
export const LOOP_HEAL_INTERVAL_MS = 15_000;

/**
 * A loop the plugin's `heal` may advance: active (its driver can be gone), or stopped only because its driver could not
 * start or exhausted its retries of a transient read (plugin loop.py DRIVER_ONLY_ERRORS; a plugin replaced under a running
 * driver left loops "running" for hours, 2026-11-15). The plugin rechecks this under the loop lock and skips a live driver.
 */
const DRIVER_ONLY_ERRORS = new Set(["driver_launch_failed", "driver_retry_exhausted"]);
/** Project folder of each managed skill-sync host (plugin sync_documents.py HOST_DIRECTORIES). */
const SYNC_HOST_FOLDERS: Readonly<Record<string, string>> = { codex: ".codex", claude: ".claude", antigravity: ".agents" };
export function driverlessCandidate(state: Record<string, unknown>): boolean {
  if (state.status === "active") return true;
  const error = state.controlPlaneError;
  return state.status === "runtime-error" && error !== null && typeof error === "object" && DRIVER_ONLY_ERRORS.has((error as Record<string, unknown>).code as string);
}

/** Identifiers of a runtime invocation; flag values other than ids are never recorded. */
function commandSummary(arguments_: readonly string[]): Record<string, unknown> {
  const value = (flag: string) => { const index = arguments_.indexOf(flag); return index >= 0 ? arguments_[index + 1] : undefined; };
  return { command: arguments_.slice(0, 2).filter(part => !part.startsWith("--")).join(" "), agentId: value("--agent"), runId: value("--run-id") ?? value("--run"),
    dispatchId: value("--dispatch-id"), flags: arguments_.filter(part => part.startsWith("--")) };
}
import { randomUUID } from "node:crypto";
import { ObservedRunCache } from "./observed-run-cache";
import { localize } from "../../../common/localization";
import { submissionContext } from "./submission-context";
import { historyPresentation, secureValuesGuidance, sharedNotesGuidance } from "./history-presentation";
import { parseWorkProfile, type WorkProfile } from "../../../common/types/agent-models";
import { constants as fsConstants, type Dirent } from "node:fs";
import { antigravityExecutable, claudeExecutable, codexExecutable, defaultPythonCommand, runtimeEnvironment, runtimePythonCommand } from "../providers/process-environment";
import { sudoHandoffEnvironment } from "../../vscode/chat/sudo-broker";
import { secretHandoffEnvironment, secretHandoffKeys } from "../../vscode/chat/secret-broker";
import { noteHandoffEnvironment } from "../../vscode/chat/note-broker";
import { pluginRuntimeEnvironment } from "../plugin/development-plugin";
import type { ConductorQueueCommand } from "../projects/conductor-queue-client";
import { lstat, mkdtemp, open as openFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { AsyncCache } from "../../../common/async-cache";
import { parseInterviewQuestion } from "../../../common/types/business-mode";
import type { ProjectTaskEntry, TeamHistory, TeamActivity, TeamMemberProfile, TeamRoomEntry, TeamRoomEntryKind, TeamRoomSummary, TeamRoster, TeamStatusRow, TeamWorker } from "../../../protocol/messages";
import type { RequestView, ToolCatalogEntry } from "../../../protocol/messages";
import { readToolCatalog } from "../plugin/tool-catalog";
import { pluginRootOf } from "../plugin/plugin-locator";
import { changeRequestFields, requestFields } from "./request-presentation";
import {
  DISPATCH_ID,
  TASK_MODES,
  type AccountLimits, type ConversationWorktree, type ExecutionCapabilities, type ExecutionMode, type ExecutionOptions,
  type GoalAction, type NativeGoal, type SavedConversation, type TaskMode, type TaskStopTarget, type WorktreeOptions, type WorktreeRepository
} from "../../../common/types/agent-runtime";

export {
  TASK_MODES,
  type AccountLimits, type ConversationWorktree, type ExecutionCapabilities, type ExecutionMode, type ExecutionOptions,
  type GoalAction, type NativeGoal, type SavedConversation, type TaskMode, type TaskStopTarget, type WorktreeOptions, type WorktreeRepository
};

import { type ChildAgentSession, type ContextUsage, type ContextUsageSnapshot, type ConversationCompaction, COMPACTION_STATUSES, type ConversationHistory, type HandoffStatus, type MainAgentSession, type PlanProgress, REVISION_LIMIT_EXTENSION, type RevisionLimitDecision, type RunAcceptance, type RunOutcome, type RunResult, type RunStatus, type RunUpdate, type RunUpdates, type RuntimeImageInput, type WorkerCommandResult, type WorkerCommandTarget } from "./runtime-types";
import { type ChildAgentReference, childAgentReferencesFromCommand } from "./child-agent-references";
import { MANAGED_ID, parsePlanProgress, readAcceptance, readLoopOutput, readRecord, readRecordOrUndefined, readRunStatus, runDiagnostics, textOf } from "./runtime-records";
import { type ProcessOutput, executionArguments, executionPolicyArguments, expectedRuntimeHome, runBoundedProcess } from "./runtime-process";
import { TEAM_PAGE_LENGTH, teamFailure, teamHistoryTasks, teamWorkers } from "../projects/team-presentation";
import { accountLimits, findSessionRollout, isTurnCompletedLine, progressUpdates, readLatestTokenCount, readNativeGoal, readResetsAt, readTokenCount, readUsedPercent, truncate, usageWindow } from "./run-events";
import { generatedImages } from "./generated-images";
import type { GeneratedImage } from "../../../common/types/generated-image";
import { checkManagedComponents, isMissingFile, readManagedBytes, realProjectRoot } from "./managed-files";
import { projectSupervision, projectTaskCommands, projectTaskEntry, projectTaskRun, resultHighlight, resultSummaryLine } from "../projects/project-tasks";

export { type ActivityDetails, type ChildAgentSession, type ContextObservation, type ConversationHistory, type HandoffStatus, type MainAgentSession, type PlanProgress, REVISION_LIMIT_EXTENSION, type RevisionLimitDecision, type RunAcceptance, type RunOutcome, type RunResult, type RunStatus, type RunUpdate, type RunUpdates, type RuntimeImageInput, type WorkerCommandResult, type WorkerCommandTarget } from "./runtime-types";
export { executionPolicyArguments, expectedRuntimeHome, runBoundedProcess } from "./runtime-process";
export { commandActionDetails, summarizeToolArguments, toolActivityDetails } from "./run-events";
export { resultHighlight, resultSummaryLine } from "../projects/project-tasks";
export { readLoopOutput } from "./runtime-records";
export { teamHistoryTasks, teamWorkers } from "../projects/team-presentation";

const MAX_PROCESS_OUTPUT_BYTES = Infinity;
const ROOM_ENTRY_KINDS = ["room-post", "room-direct", "claim", "release", "change", "conflict"] as const;
/** A room as messages.py room returns it; the project room adds its status board. */
export interface TeamRoomContent {
  readonly members: readonly string[]; readonly entries: readonly TeamRoomEntry[]; readonly profiles: Readonly<Record<string, TeamMemberProfile>>;
  readonly unreadable?: number; readonly status?: readonly TeamStatusRow[];
}
function statusRow(item: unknown): TeamStatusRow[] {
  const row = readRecordOrUndefined(item);
  if (!row || typeof row.conductor !== "string") return [];
  const strings = (value: unknown) => Array.isArray(value) ? value.filter((name): name is string => typeof name === "string") : [];
  const claims = (Array.isArray(row.claims) ? row.claims : []).flatMap(claim => {
    const value = readRecordOrUndefined(claim);
    return value && typeof value.id === "string" && typeof value.text === "string"
      ? [{ id: value.id, text: value.text, paths: strings(value.paths), ...(typeof value.createdAt === "string" ? { createdAt: value.createdAt } : {}) }] : [];
  });
  return [{ conductor: row.conductor, active: row.active === true,
    performers: Number.isSafeInteger(row.performers) ? row.performers as number : 0, working: strings(row.working), claims,
    ...(typeof row.lastActivity === "string" ? { lastActivity: row.lastActivity } : {}) }];
}
const MAX_RESULT_BYTES = Infinity;
const MAX_EVENTS_BYTES = Infinity;
const COMMAND_TIMEOUT_MS = 0;
const CONTEXT_USAGE_REFRESH_INTERVAL_MS = 1_000;
// A referenced agent with no session file is looked up in the full list again after this long.
const ABSENT_SESSION_RECHECK_MS = 60_000;

export interface DocsGitStatus {
  readonly repository: boolean;
  readonly docsRepository: boolean;
  readonly mode: "project" | "separate" | "local" | null;
  readonly suggestedMode: "project" | "separate" | "local";
  readonly managed: boolean;
  readonly trackedIgnored: readonly string[];
  /** In project mode, a rule outside Agent Factory's block that still ignores all of docs/. */
  readonly conflict: { readonly file: string; readonly line: number; readonly pattern: string; readonly removable: boolean } | null;
}

export interface PreparedComposerDispatch {
  readonly agentId: string;
  readonly arguments_: string[];
  readonly message: string;
  readonly images: readonly RuntimeImageInput[];
  readonly preparationGuidance?: string;
}

export interface AgentRuntimeClient {
  /** This project's runtime storage directory (`<home>/projects/<project-id>`), as the runtime reported it. */
  runtimeRoot?(): Promise<string>;
  experience?(action: ExperienceAction, input: ExperienceInput): Promise<Record<string, unknown>>;
  syncDocuments?(planId: string, options?: { reconcile?: boolean }): Promise<Record<string, unknown>>;
  testing?(command: string, options?: { profile?: string; session?: string; input?: Record<string, unknown> }): Promise<Record<string, unknown>>;
  /** Git handling of the managed docs/ tree (`exec.py docs-git`); never creates a repository or changes the index. */
  docsGit?(action: "status" | "apply" | "unignore", mode?: "project" | "separate" | "local"): Promise<DocsGitStatus>;
  projectSessions?(): Promise<readonly HomeRun[]>;
  handoff?(agentId: string, action: "status" | "configure" | "ready" | "switch" | "event", payload?: Record<string, unknown>): Promise<HandoffStatus>;
  worktreeRepositories?(): Promise<readonly WorktreeRepository[]>;
  worktree?(agentId: string, action: "status" | "create" | "merge", options?: WorktreeOptions): Promise<ConversationWorktree>;
  conversations?(agentId: string): Promise<readonly SavedConversation[]>;
  /** Fork a conversation at one finished run into a new Main agent; returns the new agent ID. */
  forkConversation?(sourceAgentId: string, runId: string): Promise<string>;
  rewindConversation?(agentId: string, runId: string, editId: string): Promise<{ conversationId: string; startedAt: string; undoneRuns: readonly string[] }>;
  history?(agentId: string, options?: { before?: string; limit: number; conversationId?: string | null }): Promise<ConversationHistory>;
  capabilities(agentId?: string, model?: string): Promise<{ readonly submit: ExecutionCapabilities; readonly send: ExecutionCapabilities; readonly executionMode?: "read-only" | "workspace-write" | "danger-full-access" | "bypass";
    /** Whether the provider compacts a conversation in place (`compact-conversation`); absent on older runtimes. */
    readonly compact?: boolean }>;
  submit(agentId: string, message: string, execution: ExecutionOptions, images?: readonly RuntimeImageInput[]): Promise<RunAcceptance>;
  send(agentId: string, message: string, execution: ExecutionOptions, images?: readonly RuntimeImageInput[]): Promise<RunAcceptance>;
  status(agentId: string, runId: string): Promise<RunStatus>;
  runExecution?(agentId: string, runId: string): Promise<{ readonly model?: string; readonly reasoningEffort?: string }>;
  /** A run's last recorded context usage (state.json contextUsage); undefined when the run recorded none. */
  runContext?(agentId: string, runId: string): Promise<{ readonly usedTokens: number; readonly contextWindowTokens: number } | undefined>;
  /** Resolve a durable dispatch. Only an explicit not-found response proves absence. */
  dispatchAcceptance?(agentId: string, dispatchId: string): Promise<RunAcceptance | undefined>;
  messageAcceptances?(ids: readonly string[], mainAgentId?: string): Promise<Record<string, RunAcceptance>>;
  reportRuns?(parentRunIds: readonly string[], mainAgentId: string): Promise<Record<string, RunAcceptance>>;
  prepareComposerDispatch?(method: "submit" | "send", agentId: string, message: string, execution: ExecutionOptions, images?: readonly RuntimeImageInput[]): Promise<PreparedComposerDispatch>;
  dispatchPreparedComposer?(prepared: PreparedComposerDispatch): Promise<RunAcceptance>;
  updates(agentId: string, runId: string, cursor: number): Promise<RunUpdates>;
  result(agentId: string, runId: string): Promise<RunResult>;
  cancel(agentId: string, runId: string): Promise<void>;
  activeRun(agentId: string): Promise<RunAcceptance | undefined>;
  pendingDecision?(agentId: string): Promise<{ readonly runId: string } | undefined>;
  goal(agentId: string, action: GoalAction): Promise<{ readonly goal?: NativeGoal | null; readonly accepted?: RunAcceptance; readonly error?: string }>;
  resetConversation(agentId: string): Promise<{ readonly conversationId: string; readonly startedAt: string }>;
  /** Compacts an idle session's conversation now; it keeps its provider session and the gist of the conversation. */
  compactConversation?(agentId: string): Promise<ConversationCompaction>;
  /** The context usage a session's last compaction left, with when it was compacted. */
  compactedContext?(agentId: string): Promise<{ readonly usedTokens: number; readonly contextWindowTokens?: number; readonly compactedAt: string } | undefined>;
  listSessions(): Promise<readonly MainAgentSession[]>;
  childRun?(mainAgentId: string, agentId: string, runId: string): Promise<ChildAgentSession | undefined>;
  /** The performer session of an exact run, found through the conductor that recorded it. */
  performerRun?(agentId: string, runId: string): Promise<(ChildAgentSession & { readonly parentAgentId: string }) | undefined>;
  listChildSessions(mainAgentId: string, runId?: string): Promise<readonly ChildAgentSession[]>;
  /** A chat's Main sessions: its primary and the internal sessions (`<primary>-cN`) that answer it concurrently. */
  chatSessionIds?(primaryAgentId: string): Promise<readonly string[]>;
  /** The conversation a Main session is in now; internal sessions reset with their primary but keep their own IDs. */
  sessionConversationId?(agentId: string): Promise<string | undefined>;
  stopTask?(mainAgentId: string, target: TaskStopTarget): Promise<Record<string, unknown> | undefined>;
  deleteTask?(mainAgentId: string, workflowId: string, taskId: string): Promise<Record<string, unknown>>;
  deleteAgent?(agentId: string, options?: { readonly withTasks?: boolean }): Promise<Record<string, unknown>>;
  previewAgentDeletion?(agentId: string): Promise<{ readonly tasks: number }>;
  closeWorkflow?(mainAgentId: string, workAgentId: string, loopId: string): Promise<Record<string, unknown>>;
  decideRevisionLimit?(mainAgentId: string, workAgentId: string, loopId: string, decision: RevisionLimitDecision): Promise<Record<string, unknown>>;
  answerWorkflow?(mainAgentId: string, workAgentId: string, loopId: string, decisionId: string, questionHash: string, answer: string): Promise<Record<string, unknown>>;
  advanceWorkflows?(mainAgentId: string, agents: readonly ChildAgentSession[], drive?: boolean): Promise<readonly Record<string, unknown>[]>;
  logRuns?(includeAnalysis?: boolean): Promise<LogCatalog>;
  runLogs?(query: LogQuery): Promise<LogPage>;
  runRecordLines?(agentId: string, runId: string): Promise<{ readonly trace: readonly string[]; readonly events: readonly string[] }>;
  listProjectTasks?(): Promise<readonly ProjectTaskEntry[]>;
  /** Settles every loop still `active` whose current child already ended or lost its worker; resolves to how many changed. */
  sweepStaleLoops?(): Promise<number>;
  sendWorkerCommand?(agentId: string, text: string, commandId: string, expected?: WorkerCommandTarget): Promise<WorkerCommandResult>;
  stopWorkerTask?(agentId: string, loopId: string, workflowId: string, taskId: string): Promise<Record<string, unknown>>;
  handoffWorker?(agentId: string, loopId: string, toModel: string, reason: string, reference: string, trigger?: "human" | "quota"): Promise<Record<string, unknown>>;
  /**
   * Move an idle Main conversation to a model on another provider (Human request 2026-11-09, message 9cc70399). The same
   * agent continues; its next run starts a new provider session that first reads the recorded conversation.
   */
  migrateSession?(agentId: string, toModel: string, reasoningEffort: string | undefined, reference: string): Promise<{ readonly fromProvider: string; readonly toProvider: string; readonly turns: number; readonly transcriptPath: string }>;
  superviseProject?(): Promise<Record<string, unknown>>;
  projectTaskRecords?(workflowId: string, taskId: string): Promise<readonly { readonly name: string; readonly path: string }[]>;
  teamRoster?(): Promise<TeamRoster>;
  /** The same roster with its running runs' state, phase and latest activity read again. */
  teamLive?(roster: TeamRoster): Promise<TeamRoster>;
  /** The plugin's conductor queue runtime (conductor_queue.py serve), or undefined when the plugin has none. */
  conductorQueueCommand?(): Promise<ConductorQueueCommand | undefined>;
  teamHistory?(agentId: string): Promise<TeamHistory>;
  teamRunDocument?(agentId: string, runId: string, document: "request" | "result" | "receipt"): Promise<string | undefined>;
  requestView?(agentId: string, runId: string): Promise<RequestView>;
  /** The project's team rooms (messages.py rooms); empty when the installed plugin has no team messages. */
  teamRooms?(): Promise<readonly TeamRoomSummary[]>;
  /** One team room's members and entries, read for display (messages.py room). */
  teamRoom?(room: string): Promise<TeamRoomContent>;
  /** Posts the user's own text to a room. */
  teamPost?(room: string, text: string): Promise<void>;
  /** Sends the user's own message to one agent (messages.py send); a working agent receives it between its tool calls. */
  teamSend?(agentId: string, text: string): Promise<void>;
  /** Pending reservations owners of a conductor chat made of their own later starts. */
  teamReservations?(room: string): Promise<readonly OwnerMentionsTypes.OwnerReservation[]>;
  /** Records a reservation the chat started (fired), let go (skipped) or the user cancelled. */
  teamReservationClose?(room: string, id: string, status: "fired" | "skipped" | "cancelled"): Promise<void>;
  /** Records the owner numbers a conductor chat shows ("A01=<agent id>") in its owners' room. */
  teamNumbers?(room: string, numbers: readonly string[]): Promise<void>;

  toolCatalog?(): Promise<readonly ToolCatalogEntry[]>;
}

/** The run's own report of changed paths and checks; absent for runs recorded before the field existed. */
function runOutcome(value: unknown): RunOutcome | undefined {
  const outcome = readRecordOrUndefined(value);
  if (!outcome || !Array.isArray(outcome.changedPaths) || !["passed", "failed", "not-run"].includes(outcome.checks as string)) return undefined;
  return { changedPaths: outcome.changedPaths.filter((path): path is string => typeof path === "string" && path.length > 0), checks: outcome.checks as RunOutcome["checks"] };
}

export class AgentFactoryClient implements AgentRuntimeClient {
  private readonly worktreeAgents = new Set<string>();
  private readonly capabilityCache = new AsyncCache<Awaited<ReturnType<AgentRuntimeClient["capabilities"]>>>(30_000);
  private readonly statusSnapshots = new Map<string, { signature: string; observedAt: number; value: RunStatus }>();
  private readonly statusCache = new AsyncCache<RunStatus>(0, 64);
  private readonly agentListCache = new AsyncCache<Record<string, unknown>>(1_000, 1);
  private readonly childSessionCache = new AsyncCache<readonly ChildAgentSession[]>(0, 64);
  /** Referenced agent IDs the full list also lacked, until the given time; they no longer trigger a list per refresh. */
  private readonly absentSessions = new Map<string, number>();
  private readonly workflowRefreshCache = new AsyncCache<readonly Record<string, unknown>[]>(0, 32);
  private readonly projectTaskCache = new AsyncCache<readonly ProjectTaskEntry[]>(2_000, 1);
  /** Last `loop.py heal` per loop state path, so every observer together asks at most once per interval. */
  private readonly healAttempts = new Map<string, number>();
  private readonly contextUsageSnapshots = new Map<string, ContextUsageSnapshot>();
  private readonly observedChildRuns = new ObservedRunCache<ReadonlyMap<string, ChildAgentReference>>(() => this.now());
  private readonly childEventSnapshots = new Map<string, { readonly signature: string; readonly references: readonly ChildAgentReference[] }>();
  private readonly directorySnapshots = new Map<string, { signature: string; entries: Dirent[]; checkedAt: number }>();
  private directorySnapshotEntries = 0;
  private readonly runStateSnapshots = new Map<string, { signature: string; value: Record<string, unknown>; bytes: number }>();
  private runStateSnapshotBytes = 0;
  private readonly workflowSnapshots = new Map<string, { readonly signature: string; readonly observedAt: number; readonly state: Record<string, unknown>; readonly snapshot: Record<string, unknown> }>();
  private locationPromise?: Promise<{ home: string; projectId: string; agentsRoot: string }>;

  private async location(): Promise<{ home: string; projectId: string; agentsRoot: string }> {
    if (!this.locationPromise) {
      this.locationPromise = this.loadLocation().catch((error) => {
        this.locationPromise = undefined;
        this.eventSnapshots.clear(); this.eventPositions.clear(); this.childProjections.clear();
        this.contextUsageSnapshots.clear();
        throw error;
      });
    }
    return this.locationPromise;
  }

  public async runtimeRoot(): Promise<string> {
    const location = await this.location();
    return join(location.home, "projects", location.projectId);
  }

  private async loadLocation(): Promise<{ home: string; projectId: string; agentsRoot: string }> {
    // Runs on the workspace extension host, including SSH/container hosts.
    const value = await this.command(["init", "--project-root", this.projectRoot]);
    if (value.kind !== "runtime-location" || value.schemaVersion !== 1 || value.registered !== true
        || typeof value.home !== "string" || !isAbsolute(value.home)
        || typeof value.projectId !== "string" || !/^project-[a-f0-9]{32}$/.test(value.projectId)
        || value.projectRoot !== await realProjectRoot(this.projectRoot)
        || value.runtimeRoot !== join(value.home, "projects", value.projectId)
        || value.agentsRoot !== join(value.home, "projects", value.projectId, "agents")) {
      throw new Error(localize("ui.invalid.agent.factory.storage.location.response"));
    }
    if (value.home !== expectedRuntimeHome()) throw new Error(localize("ui.agent.factory.storage.home.binding.does.not.match"));
    await checkManagedComponents(value.agentsRoot as string);
    this.eventSnapshots.clear(); this.eventPositions.clear(); this.childProjections.clear();
    this.contextUsageSnapshots.clear();
    return { home: value.home, projectId: value.projectId, agentsRoot: value.agentsRoot as string };
  }

  private async managedPath(agentId: string, ...members: string[]): Promise<string> {
    if (!MANAGED_ID.test(agentId) || members.some((member) => !MANAGED_ID.test(member))) {
      throw new Error(localize("ui.invalid.agent.factory.managed.path"));
    }
    const location = await this.location();
    const path = join(location.agentsRoot, agentId, ...members);
    await checkManagedComponents(path);
    return path;
  }

  private readonly eventSnapshots = new Map<string, { readonly signature: string; readonly lines: readonly string[]; readonly bytes: number; readonly offset: number; readonly identity: string }>();
  // Polling positions survive body-cache eviction. A large log must still read only its new byte tail.
  private readonly eventPositions = new Map<string, { signature: string; bytes: number; offset: number; identity: string; count: number }>();

  public async capabilities(agentId?: string, model?: string): ReturnType<AgentRuntimeClient["capabilities"]> {
    return this.capabilityCache.get(JSON.stringify([this.execPath, agentId ?? "", model ?? "", codexExecutable()]), () => this.readCapabilities(agentId, model));
  }

  private async readCapabilities(agentId?: string, model?: string): ReturnType<AgentRuntimeClient["capabilities"]> {
    const document = await this.command(["capabilities", "--project-root", this.projectRoot, ...(agentId ? ["--agent", agentId] : []), ...(model ? ["--model", model] : [])]);
    if (document.kind !== "execution-capabilities" || document.schemaVersion !== "0.1.0") {
      throw new Error(localize("ui.update.to.an.agent.factory.runtime.that.provides.native.capability.information"));
    }
    const readCapabilities = (value: unknown): ExecutionCapabilities => {
      const record = readRecord(value, "execution capabilities");
      for (const key of ["model", "reasoning", "fast", "goal"]) {
        if (typeof record[key] !== "boolean") throw new Error(localize("ui.invalid.codex.capability.response.format"));
      }
      if (record.sessionProvider !== undefined && !["codex", "claude", "antigravity"].includes(String(record.sessionProvider))) {
        throw new Error(localize("ui.invalid.codex.capability.response.format"));
      }
      return {
        ...record,
        roleDirectExceptions: record.roleDirectExceptions === true,
        taskAllocation: record.taskAllocation === true,
        modelRecommendation: record.modelRecommendation === true,
        providerHandoff: record.providerHandoff === true,
        conductorGuidance: record.conductorGuidance === true,
        roleModelCandidates: record.roleModelCandidates === true,
        ...(record.intentUnderstanding === true ? { intentUnderstanding: true } : {}),
        // Missing image metadata means an older runtime contract; an explicit
        // false is a provider limitation (or an unavailable provider CLI).
        images: typeof record.images === "boolean" ? record.images : undefined,
        taskModes: Array.isArray(record.taskModes) ? record.taskModes.filter((mode): mode is TaskMode => TASK_MODES.includes(mode as TaskMode)) : [],
        ...(typeof document.diagnostic === "string" ? { diagnostic: document.diagnostic } : {})
      } as unknown as ExecutionCapabilities;
    };
    return {
      submit: readCapabilities(document.submit), send: readCapabilities(document.send),
      ...(document.executionMode === "read-only" || document.executionMode === "workspace-write" || document.executionMode === "danger-full-access" || document.executionMode === "bypass"
        ? { executionMode: document.executionMode } : {}),
      ...(typeof readRecordOrUndefined(document.compact)?.supported === "boolean" ? { compact: readRecordOrUndefined(document.compact)!.supported as boolean } : {})
    };
  }

  public async goal(agentId: string, action: GoalAction): Promise<{ goal?: NativeGoal | null; accepted?: RunAcceptance; error?: string }> {
    const document = await this.command(["goal", "--project-root", this.projectRoot, "--agent", agentId, action]);
    if (document.kind === "ack") {
      if (action === "get") throw new Error(localize("ui.agent.factory.goal.control.accepted.an.unexpected.run"));
      return { accepted: readAcceptance(document, agentId) };
    }
    if (document.kind === "goal-control") return {};
    return { goal: readNativeGoal(document.goal), ...(typeof document.error === "string" ? { error: document.error } : {}) };
  }

  public async handoff(agentId: string, action: "status" | "configure" | "ready" | "switch" | "event", payload?: Record<string, unknown>): Promise<HandoffStatus> {
    const input = payload ? join(tmpdir(), `agent-factory-handoff-${randomUUID()}.json`) : undefined;
    try {
      if (input) await writeFile(input, JSON.stringify(payload), { encoding: "utf8", flag: "wx", mode: 0o600 });
      const value = await this.command(["handoff", "--project-root", this.projectRoot, "--agent", agentId, action,
        ...(input ? ["--input", input] : [])]);
      const state = readRecordOrUndefined(value.state);
      if (value.kind !== "handoff" || value.schemaVersion !== 1 ||
          (value.state !== null && (!state || !["A", "B"].includes(String(state.owner)) || !Number.isInteger(state.epoch)))) {
        throw new Error("Invalid experimental handoff response");
      }
      return value as unknown as HandoffStatus;
    } finally {
      if (input) await rm(input, { force: true });
    }
  }

  public async worktreeRepositories(): Promise<readonly WorktreeRepository[]> {
    const value = await this.command(["worktree", "--project-root", this.projectRoot, "--agent", "main-discovery", "repositories"]);
    if (value.kind !== "worktree-repositories" || value.schemaVersion !== 1 || !Array.isArray(value.repositories) ||
      !value.repositories.every((r: any) => typeof r.path === "string" && isAbsolute(r.path) && Array.isArray(r.branches) &&
        r.branches.every((b: unknown) => typeof b === "string") && (r.defaultBranch === null || typeof r.defaultBranch === "string"))) throw new Error(localize("worktree.invalid"));
    return value.repositories as unknown as readonly WorktreeRepository[];
  }

  public async worktree(agentId: string, action: "status" | "create" | "merge", options: WorktreeOptions = {}): Promise<ConversationWorktree> {
    const value = await this.command(["worktree", "--project-root", this.projectRoot, "--agent", agentId, action,
      ...(options.changes ? ["--changes", options.changes] : []),
      ...(options.path ? ["--path", options.path] : []),
      ...(["repository", "name", "branch", "base", "target"] as const).flatMap(key => options[key] ? [`--${key}`, options[key]!] : []),
      ...(options.model ? ["--model", options.model] : []),
      ...executionPolicyArguments(options.executionMode)]);
    if (value.kind !== "worktree" || value.schemaVersion !== 1 || value.agentId !== agentId ||
        typeof value.workspaceRoot !== "string" || typeof value.workingDirectory !== "string" ||
        !isAbsolute(value.workingDirectory) || typeof value.available !== "boolean" || typeof value.dirty !== "boolean" ||
        !(value.branch === null || typeof value.branch === "string") || !Array.isArray(value.conflicts) ||
        !value.conflicts.every(item => typeof item === "string")) throw new Error(localize("worktree.invalid"));
    const tree = readRecordOrUndefined(value.worktree);
    if (value.worktree !== null && (!tree || !["creating", "active", "merging", "conflict", "merged"].includes(String(tree.phase)) ||
        !["id", "path", "branch", "targetBranch"].every(key => typeof tree[key] === "string"))) throw new Error(localize("worktree.invalid"));
    return value as unknown as ConversationWorktree;
  }

  private async workingDirectory(agentId: string): Promise<string> {
    const path = await this.managedPath(agentId, "session.json");
    let session: Record<string, unknown>;
    try { session = readRecord(JSON.parse((await readManagedBytes(path, MAX_RESULT_BYTES)).toString("utf8")), "session"); }
    catch (error) { if (isMissingFile(error)) return this.projectRoot; throw error; }
    const tree = readRecordOrUndefined(session.worktree);
    return tree && tree.phase !== "merged" && typeof tree.path === "string" ? tree.path : this.projectRoot;
  }

  public async resetConversation(agentId: string): Promise<{ conversationId: string; startedAt: string }> {
    const document = await this.command([
      "reset-conversation", "--project-root", this.projectRoot, "--agent", agentId
    ]);
    if (document.kind !== "conversation-reset" || document.agentId !== agentId ||
        typeof document.conversationId !== "string" || !MANAGED_ID.test(document.conversationId) ||
        typeof document.startedAt !== "string" || document.historyRetained !== true) {
      throw new Error(localize("ui.the.agent.factory.runtime.returned.an.invalid.conversation.reset.response"));
    }
    this.invalidateCapabilities(agentId);
    this.childSessionCache.deleteWhere(key => (JSON.parse(key) as unknown[])[0] === agentId);
    this.contextUsageSnapshots.clear();
    this.eventSnapshots.clear(); this.eventPositions.clear(); this.childProjections.clear();
    return { conversationId: document.conversationId, startedAt: document.startedAt };
  }

  public async compactConversation(agentId: string): Promise<ConversationCompaction> {
    const document = await this.command(["compact-conversation", "--project-root", this.projectRoot, "--agent", agentId]);
    const status = String(document.status);
    if (document.kind !== "conversation-compaction" || document.agentId !== agentId || !COMPACTION_STATUSES.includes(status as ConversationCompaction["status"])) {
      throw new Error(localize("sessionTabs.compact.invalid"));
    }
    const tokens = (value: unknown) => {
      const record = readRecordOrUndefined(value), usedTokens = readTokenCount(record?.usedTokens), window = readTokenCount(record?.contextWindowTokens);
      return usedTokens === undefined ? undefined : { usedTokens, ...(window ? { contextWindowTokens: window } : {}) };
    };
    const before = tokens(document.before), after = tokens(document.after);
    if (status === "compacted") this.contextUsageSnapshots.clear();
    return { status: status as ConversationCompaction["status"], ...(typeof document.provider === "string" ? { provider: document.provider } : {}),
      ...(typeof document.reason === "string" ? { reason: document.reason } : {}), ...(before ? { before } : {}), ...(after ? { after } : {}),
      ...(typeof document.compactedAt === "string" ? { compactedAt: document.compactedAt } : {}) };
  }

  public async compactedContext(agentId: string): Promise<{ readonly usedTokens: number; readonly contextWindowTokens?: number; readonly compactedAt: string } | undefined> {
    const path = await this.managedPath(agentId, "session.json");
    let session: Record<string, unknown>;
    try { session = readRecord(JSON.parse((await readManagedBytes(path, MAX_RESULT_BYTES)).toString("utf8")), "session"); }
    catch (error) { if (isMissingFile(error)) return undefined; throw error; }
    const record = readRecordOrUndefined(session.lastCompaction), after = readRecordOrUndefined(record?.after);
    const usedTokens = readTokenCount(after?.usedTokens), window = readTokenCount(after?.contextWindowTokens);
    if (!record || record.sessionId !== session.sessionId || usedTokens === undefined || typeof record.compactedAt !== "string") return undefined;
    return { usedTokens, ...(window ? { contextWindowTokens: window } : {}), compactedAt: record.compactedAt };
  }

  private invalidateCapabilities(agentId: string): void {
    this.capabilityCache.deleteWhere((key) => (JSON.parse(key) as unknown[])[1] === agentId);
  }

  private async checkedExecution(command: "submit" | "send", execution: ExecutionOptions, agentId?: string, hasImages = false): Promise<string[]> {
    const supported = (await this.capabilities(agentId, execution.model))[command];
    if (execution.documentContext && supported.documentContext !== true) throw new Error(localize("experience.unavailable"));
    if (execution.intentAnswer && supported.intentUnderstanding !== true) {
      throw new Error("This runtime does not support linked clarification answers");
    }
    if (agentId && supported.worktrees === true) this.worktreeAgents.add(agentId);
    else if (agentId) this.worktreeAgents.delete(agentId);
    if (execution.taskMode && !supported.taskModes?.includes(execution.taskMode)) {
      throw new Error(localize("ui.update.the.agent.factory.plugin.and.codex.to.versions.that.support.the.selected.task.mode"));
    }
    if (hasImages && supported.images !== true) {
      if (supported.images === false) {
        throw new Error(supported.diagnostic
          ? localize("ui.image.input.unavailable.0", supported.diagnostic)
          : localize("ui.provider.does.not.support.image.input"));
      }
      throw new Error(
        localize("ui.the.current.agent.factory.runtime.has.an.incompatible.0.image.transfer.contract", command) +
        localize("ui.install.or.update.the.agent.factory.plugin.to.a.version.compatible.with.this.extension.then") +
        localize("ui.reload.the.vs.code.extension.host.and.try.attaching.the.images.again")
      );
    }
    const unsupported = [
      execution.model && !supported.model ? localize("host.setting.model") : "",
      execution.reasoningEffort && !supported.reasoning ? localize("host.setting.reasoning") : "",
      execution.fast && !supported.fast ? localize("ui.fast") : "",
      execution.goalMode && !supported.goal ? localize("ui.goal") : ""
    ].filter(Boolean);
    if (unsupported.length) throw new Error(localize("ui.the.current.runtime.0.command.does.not.support.these.settings.1", command, unsupported.join(", ")));
    // Role model settings reach the runtime only where it captures them; older runtimes keep the guidance text alone.
    return executionArguments(execution, supported.roleModelCandidates === true);
  }
  public constructor(
    private execPath: string,
    private readonly projectRoot: string,
    private readonly initialPythonCommand = defaultPythonCommand(),
    private readonly codexHome = process.env.CODEX_HOME ?? join(homedir(), ".codex"),
    private readonly rediscoverExecPath?: () => Promise<string>,
    private readonly now = Date.now,
    private readonly developmentRoot?: string,
    private readonly afterChildEventRead?: (path: string) => Promise<void>
  ) {}

  private get pythonCommand(): string {
    return runtimePythonCommand(this.initialPythonCommand);
  }

  public async docsGit(action: "status" | "apply" | "unignore", mode?: "project" | "separate" | "local"): Promise<DocsGitStatus> {
    if (action === "apply" && !mode) throw new Error("docs-git apply needs a mode");
    const value = await this.command(["docs-git", action, "--project-root", this.projectRoot, ...(mode ? ["--mode", mode] : [])]);
    const modes = ["project", "separate", "local"];
    if (value.kind !== "docs-git" || typeof value.repository !== "boolean" || !modes.includes(String(value.suggestedMode))
        || !(value.mode === null || modes.includes(String(value.mode))) || !Array.isArray(value.trackedIgnored)
        || !value.trackedIgnored.every(item => typeof item === "string")) throw new Error("Invalid docs Git status");
    const found = readRecordOrUndefined(value.conflict);
    const conflict = found && typeof found.file === "string" && typeof found.pattern === "string" && Number.isSafeInteger(found.line)
      ? { file: found.file, line: found.line as number, pattern: found.pattern, removable: found.removable === true } : null;
    return { repository: value.repository, docsRepository: value.docsRepository === true, mode: value.mode as DocsGitStatus["mode"],
      suggestedMode: value.suggestedMode as DocsGitStatus["suggestedMode"], managed: value.managed === true, trackedIgnored: value.trackedIgnored as string[], conflict };
  }

  public async experience(action: ExperienceAction, input: ExperienceInput): Promise<Record<string, unknown>> {
    if (!["runs", "lessons", "read", "select", "sync-status"].includes(action) || !parseExperienceInput(action, input)) throw new Error("Invalid experience request");
    const location = await this.location();
    const script = join(dirname(this.execPath), "experience.py");
    if (!await lstat(script).then(info => info.isFile() && !info.isSymbolicLink(), () => false)) throw new Error(localize("experience.unavailable"));
    const output = await runBoundedProcess(this.pythonCommand, [script, action, "--project-root", this.projectRoot,
      "--runtime-home", location.home, "--project-id", location.projectId, "--input-json", JSON.stringify(input)],
    0, Infinity, pluginRuntimeEnvironment(this.developmentRoot));
    const value = readRecord(JSON.parse(output.stdout || "{}"), "project experience");
    const failure = readRecordOrUndefined(value.error);
    if (output.exitCode !== 0 || failure) throw new Error(typeof failure?.message === "string" ? failure.message : output.stderr || "Experience request failed");
    if (value.kind !== "project-experience" || value.schemaVersion !== 1 || value.action !== action) throw new Error("Invalid experience response");
    if (action === "sync-status") await this.addSyncTimes(value);
    return value;
  }

  /**
   * The status has no clock, so each host row gets `lastSyncedAt`: the newer modification time of the host's sync
   * manifest and batch record, both written only when a sync changes that copy.
   */
  private async addSyncTimes(status: Record<string, unknown>): Promise<void> {
    if (!Array.isArray(status.hosts)) return;
    await Promise.all(status.hosts.map(async entry => {
      const row = readRecordOrUndefined(entry);
      const host = String(row?.host);
      const folder = Object.hasOwn(SYNC_HOST_FOLDERS, host) ? SYNC_HOST_FOLDERS[host] : undefined;
      if (!row || !folder) return;
      const times = await Promise.all(["manifest.json", "batch.json"].map(name => lstat(join(this.projectRoot, folder, ".document-sync", name))
        .then(info => info.isFile() ? info.mtimeMs : 0, () => 0)));
      const newest = Math.max(...times);
      if (newest > 0) row.lastSyncedAt = new Date(newest).toISOString();
    }));
  }

  /**
   * Applies the status plan to every managed host. `reconcile` backs up changed copies first and rebuilds them from
   * docs/skills; the result then reports the backed-up hosts and backup folders beside the new status.
   */
  public async syncDocuments(planId: string, options: { reconcile?: boolean } = {}): Promise<Record<string, unknown>> {
    if (!/^[a-f0-9]{64}$/.test(planId)) throw new Error("Invalid document sync plan");
    const reconcile = options.reconcile === true;
    // Re-read managed targets in this bound project; webview input supplies no paths or recovery flags.
    const current = await this.experience("sync-status", {});
    const hosts = current.syncHosts;
    if (current.syncPlanId !== planId) throw new Error(localize("sync.stale"));
    if (!Array.isArray(hosts) || !hosts.length || !hosts.every(host => ["codex", "claude", "antigravity"].includes(String(host))) ||
        new Set(hosts).size !== hosts.length) throw new Error(localize("sync.noTargets"));
    const script = join(dirname(this.execPath), "sync_documents.py");
    if (!await lstat(script).then(info => info.isFile() && !info.isSymbolicLink(), () => false)) throw new Error(localize("experience.unavailable"));
    const output = await runBoundedProcess(this.pythonCommand, [script, "--project-root", this.projectRoot,
      ...hosts.flatMap(host => ["--host", String(host)]), ...(reconcile ? ["--reconcile"] : []), "--expect-plan", planId],
    0, Infinity, pluginRuntimeEnvironment(this.developmentRoot));
    if (output.exitCode !== 0) {
      let message = output.stderr || output.stdout;
      try { const failure = JSON.parse(message); if (typeof failure.error === "string") message = failure.error; } catch { /* Preserve the process diagnostic. */ }
      throw new Error(message || localize("sync.failed"));
    }
    const status = await this.experience("sync-status", {});
    if (!reconcile) return status;
    let changes: unknown = [];
    try { changes = readRecord(JSON.parse(output.stdout || "{}"), "document sync").changes; } catch { /* The new status still shows the result. */ }
    const backups = (Array.isArray(changes) ? changes : []).flatMap(change => {
      const item = readRecordOrUndefined(change);
      return item?.action === "backup" && typeof item.path === "string" ? [item.path] : [];
    });
    const reconciled = hosts.map(String).filter(host => backups.some(path => path.split(/[\\/]/)[0] === SYNC_HOST_FOLDERS[host]));
    return { ...status, reconciled: { hosts: reconciled, backups } };
  }

  public async testing(command: string, options: { profile?: string; session?: string; input?: Record<string, unknown> } = {}): Promise<Record<string, unknown>> {
    const commands = ["doctor", "setup", "catalog", "environments", "configure", "start", "status", "reset", "review", "finish", "check"];
    if (!commands.includes(command)) throw new Error("Unsupported test settings command");
    const location = await this.location();
    const args = [join(dirname(this.execPath), "testing.py"), command,
      ...(command === "catalog" ? [] : ["--project-root", this.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId]),
      ...(options.profile ? ["--profile", options.profile] : []), ...(options.session ? ["--session", options.session] : []),
      ...(options.input ? ["--input-json", JSON.stringify(options.input)] : [])];
    const output = await runBoundedProcess(this.pythonCommand, args, command === "setup" ? 1_800_000 : 180_000,
      8 * 1024 * 1024, pluginRuntimeEnvironment(this.developmentRoot));
    const value = readRecord(JSON.parse(output.stdout || "{}"), "test environment");
    const failure = readRecordOrUndefined(value.error);
    // A failed environment is still an owned session with evidence and a finish
    // action. Keep its ID and cause available to the settings screen.
    if (!failure && typeof value.session === "string" && ["failed", "interrupted"].includes(String(value.executionStatus))) return value;
    if (failure || ![0, 2].includes(output.exitCode)) throw new Error(typeof failure?.message === "string" ? failure.message : output.stderr.trim() || `Test command exited ${output.exitCode}`);
    return value;
  }

  public async diagnose(): Promise<{ readonly available: true } | { readonly available: false; readonly diagnostic: string }> {
    try {
      const output = await this.runRuntimeProcess(["--help"], 5_000, 64 * 1024);
      if (output.exitCode === 0) {
        await this.location();
        return { available: true };
      }
      return {
        available: false,
        diagnostic: output.stderr.trim() || localize("ui.unable.to.run.agent.factory.exec.py")
      };
    } catch (error) {
      return {
        available: false,
        diagnostic: error instanceof Error ? error.message : String(error)
      };
    }
  }

  public async submit(agentId: string, message: string, execution: ExecutionOptions, images: readonly RuntimeImageInput[] = []): Promise<RunAcceptance> {
    if (execution.composerDispatchId !== undefined && !DISPATCH_ID.test(execution.composerDispatchId)) throw new Error("Invalid composer dispatch identity");
    const { document, preparationGuidance } = await this.inputCommand([
      "submit",
      "--project-root",
      this.projectRoot,
      "--agent",
      agentId,
      "--role",
      "main",
      ...(execution.composerDispatchId ? ["--dispatch-id", execution.composerDispatchId] : []),
      ...executionPolicyArguments(execution.executionMode),
      ...await this.checkedExecution("submit", execution, undefined, images.length > 0)
    ], message, images);
    this.invalidateCapabilities(agentId);
    return { ...readAcceptance(document, agentId), ...(preparationGuidance ? { preparationGuidance } : {}) };
  }

  public async send(agentId: string, message: string, execution: ExecutionOptions, images: readonly RuntimeImageInput[] = []): Promise<RunAcceptance> {
    if (execution.composerDispatchId !== undefined && !DISPATCH_ID.test(execution.composerDispatchId)) throw new Error("Invalid composer dispatch identity");
    if (execution.deliveryId !== undefined && !DISPATCH_ID.test(execution.deliveryId)) {
      throw Object.assign(new Error("Invalid engine dispatch identity"), { code: "invalid_dispatch_id" });
    }
    const { document, preparationGuidance } = await this.inputCommand([
      "send",
      "--project-root",
      this.projectRoot,
      "--agent",
      agentId,
      ...(execution.deliveryId ?? execution.composerDispatchId ? ["--dispatch-id", (execution.deliveryId ?? execution.composerDispatchId)!] : []),
      ...executionPolicyArguments(execution.executionMode),
      ...await this.checkedExecution("send", execution, agentId, images.length > 0)
    ], message, images);
    this.invalidateCapabilities(agentId);
    return { ...readAcceptance(document, agentId), ...(preparationGuidance ? { preparationGuidance } : {}) };
  }

  public async prepareComposerDispatch(method: "submit" | "send", agentId: string, message: string, execution: ExecutionOptions, images: readonly RuntimeImageInput[] = []): Promise<PreparedComposerDispatch> {
    if (!execution.composerDispatchId || !DISPATCH_ID.test(execution.composerDispatchId) || execution.deliveryId) throw new Error("Invalid composer dispatch identity");
    const arguments_ = [method, "--project-root", this.projectRoot, "--agent", agentId,
      ...(method === "submit" ? ["--role", "main"] : []), "--dispatch-id", execution.composerDispatchId,
      ...executionPolicyArguments(execution.executionMode),
      ...await this.checkedExecution(method, execution, method === "send" ? agentId : undefined, images.length > 0)];
    const prepared = await this.prepareInput(arguments_, message, true);
    return { agentId, arguments_, images, ...prepared };
  }

  public async dispatchPreparedComposer(prepared: PreparedComposerDispatch): Promise<RunAcceptance> {
    const document = await this.rawInputCommand(prepared.arguments_, prepared.message, prepared.images);
    this.invalidateCapabilities(prepared.agentId);
    return { ...readAcceptance(document, prepared.agentId), ...(prepared.preparationGuidance ? { preparationGuidance: prepared.preparationGuidance } : {}) };
  }

  private async inputCommand(arguments_: string[], message: string, images: readonly RuntimeImageInput[]): Promise<{ document: Record<string, unknown>; preparationGuidance?: string }> {
    const prepared = await this.prepareInput(arguments_, message);
    return { document: await this.rawInputCommand(arguments_, prepared.message, images), preparationGuidance: prepared.preparationGuidance };
  }

  private async prepareInput(arguments_: string[], message: string, includeHandoffs = !arguments_.includes("--dispatch-id")): Promise<{ message: string; preparationGuidance?: string }> {
    let preparationGuidance: string | undefined;
    const modeIndex = arguments_.indexOf("--task-mode");
    if (modeIndex >= 0 && arguments_[modeIndex + 1] !== "direct") {
      const agentIndex = arguments_.indexOf("--agent");
      const agent = arguments_[agentIndex + 1]!;
      const directory = arguments_[0] === "send" && this.worktreeAgents.has(agent) ? await this.workingDirectory(agent) : this.projectRoot;
      preparationGuidance = await submissionContext(directory, this.execPath);
    }
    const helper = includeHandoffs ? sudoHandoffEnvironment().AGENT_FACTORY_SUDO_HELPER : undefined;
    const sudoGuidance = helper ? `
[Agent Factory administrator command handoff]
When a command needs sudo and the Human has requested it, use python3 ${JSON.stringify(helper)} -- <executable> <arguments...>. This opens a protected password form in the current Main chat. Pass exact argument tokens, never a shell command string. Wait for the command result before reporting completion. Never ask for the password in a normal chat message.
` : "";
    const secretHelper = includeHandoffs ? secretHandoffEnvironment().AGENT_FACTORY_SECRET_HELPER : undefined;
    const secretKeys = secretHelper ? secretHandoffKeys() : [];
    const secretGuidance = secretHelper && secretKeys.length ? secureValuesGuidance(secretHelper, secretKeys) : "";
    const noteHelper = includeHandoffs ? noteHandoffEnvironment().AGENT_FACTORY_NOTES_HELPER : undefined;
    preparationGuidance = (preparationGuidance ?? "") + sudoGuidance + secretGuidance + (noteHelper ? sharedNotesGuidance(noteHelper) : "");
    return { message: message + preparationGuidance, preparationGuidance };
  }

  private async rawInputCommand(arguments_: string[], message: string, images: readonly RuntimeImageInput[]): Promise<Record<string, unknown>> {
    const contextIndex = arguments_.indexOf("--document-context-json");
    if (contextIndex < 0 && images.length === 0 && Buffer.byteLength(message, "utf8") <= 64 * 1024) return this.command([...arguments_, "--message", message]);
    if (images.length > 8) throw new Error(localize("ui.you.can.attach.up.to.8.images"));
    // macOS /var and redirected Windows TEMP roots can be filesystem aliases.
    // The runtime rejects symlinks in caller paths; canonicalize our staging
    // root without weakening its validation of the contract or sibling images.
    const directory = await mkdtemp(join(await realpath(tmpdir()), "agent-factory-input-"));
    try {
      if (contextIndex >= 0) {
        // Selection counts are not limited by OS command-line length. Reuse the existing private input staging.
        const contextPath = join(directory, "document-context.json");
        await writeFile(contextPath, arguments_[contextIndex + 1]!, { mode: 0o600, flag: "wx" });
        arguments_ = [...arguments_];
        arguments_.splice(contextIndex, 2, "--document-context-file", contextPath);
      }
      if (images.length === 0) {
        const requestPath = join(directory, "request.md");
        await writeFile(requestPath, message, { mode: 0o600, flag: "wx" });
        return await this.command([...arguments_, "--request-file", requestPath]);
      }
      const contractImages: { path: string; mediaType: string }[] = [];
      for (const [index, image] of images.entries()) {
        const suffix = imageSuffix(image.mediaType);
        const source = await openFile(image.path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
        let content: Buffer;
        try {
          const before = await source.stat();
          if (!before.isFile() || before.size < 1) throw new Error(localize("ui.image.file.size.is.outside.the.allowed.range"));
          content = await source.readFile();
          const after = await source.stat();
          if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error(localize("ui.the.image.file.changed.while.being.read"));
        } finally { await source.close(); }

        const name = `${String(index).padStart(2, "0")}${suffix}`;
        await writeFile(join(directory, name), content, { mode: 0o600, flag: "wx" });
        contractImages.push({ path: name, mediaType: image.mediaType });
      }
      const contractPath = join(directory, "input.json");
      await writeFile(contractPath, JSON.stringify({ schemaVersion: "0.1.0", kind: "agent-input", message, images: contractImages }), { mode: 0o600, flag: "wx" });
      return await this.command([...arguments_, "--input-file", contractPath]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  public async status(agentId: string, runId: string): Promise<RunStatus> {
    return this.statusCache.get(JSON.stringify([agentId, runId]), () => this.readStatus(agentId, runId));
  }

  /** Exact recorded execution options, including completed runs absent from the current session roster. */
  public async runExecution(agentId: string, runId: string): Promise<{ readonly model?: string; readonly reasoningEffort?: string }> {
    const path = await this.managedPath(agentId, "runs", runId, "state.json");
    const state = await this.cachedRunState(path, Infinity);
    if (!state || state.agentId !== agentId || state.runId !== runId) throw new Error("Invalid execution metadata binding");
    const execution = readRecordOrUndefined(state.executionOptions);
    return {
      ...(typeof execution?.model === "string" && execution.model ? { model: execution.model } : {}),
      ...(typeof execution?.reasoningEffort === "string" && execution.reasoningEffort ? { reasoningEffort: execution.reasoningEffort } : {})
    };
  }

  /** A run's last recorded context usage, read through the same signature cache as its state. */
  public async runContext(agentId: string, runId: string): Promise<{ readonly usedTokens: number; readonly contextWindowTokens: number } | undefined> {
    const path = await this.managedPath(agentId, "runs", runId, "state.json");
    const state = await this.cachedRunState(path);
    if (!state || state.agentId !== agentId || state.runId !== runId) return undefined;
    const recorded = readRecordOrUndefined(state.contextUsage);
    const usedTokens = readTokenCount(recorded?.usedTokens), contextWindowTokens = readTokenCount(recorded?.contextWindowTokens);
    return usedTokens !== undefined && contextWindowTokens !== undefined && contextWindowTokens > 0 ? { usedTokens, contextWindowTokens } : undefined;
  }

  /** Migration for queues saved by older Webviews, before durable dispatch keys existed.
   * Include active runs; history() deliberately omits them. A read failure is not absence.
   */
  public async messageAcceptances(ids: readonly string[], mainAgentId?: string): Promise<Record<string, RunAcceptance>> {
    const found: Record<string, RunAcceptance> = {};
    for (const session of await this.listSessions()) {
      if (mainAgentId && session.agentId !== mainAgentId && !session.agentId.startsWith(`${mainAgentId}-c`)) continue;
      const runsPath = await this.managedPath(session.agentId, "runs");
      const runs = await this.managedDirectoryEntries(runsPath).catch(error => { if (isMissingFile(error)) return []; throw error; });
      for (const run of runs.filter(item => item.isDirectory() && !item.isSymbolicLink() && MANAGED_ID.test(item.name))) {
        const statePath = await this.managedPath(session.agentId, "runs", run.name, "state.json");
        const state = readRecord(JSON.parse((await readManagedBytes(statePath, 256 * 1024)).toString("utf8")), "composer acceptance");
        if (state.agentId !== session.agentId || state.runId !== run.name) throw new Error("Invalid composer acceptance binding");
        const path = await this.managedPath(session.agentId, "runs", run.name, "request.md");
        const request = (await readManagedBytes(path, 8 * 1024 * 1024)).toString("utf8");
        for (const id of ids) if (request.includes(`[Message reference: ${id}; receivedAt:`)) {
          found[id] ??= { agentId: session.agentId, runId: run.name };
        }
      }
    }
    return found;
  }

  /**
   * The engine report runs that continue the given conductor runs, keyed by the delegating run ID. A report carries no
   * message reference; its request's first lines are the report marker and a JSON index naming the parent run.
   */
  public async reportRuns(parentRunIds: readonly string[], mainAgentId: string): Promise<Record<string, RunAcceptance>> {
    const found: Record<string, RunAcceptance> = {};
    const wanted = new Set(parentRunIds);
    // A report starts after the run it continues, and run IDs begin with their UTC start time: older runs are skipped
    // without reading their requests.
    const earliest = [...wanted].every(id => /^run-\d{8}T\d+/.test(id)) ? [...wanted].sort()[0] : undefined;
    for (const session of await this.listSessions()) {
      if (session.agentId !== mainAgentId && !session.agentId.startsWith(`${mainAgentId}-c`)) continue;
      const runsPath = await this.managedPath(session.agentId, "runs");
      const runs = await this.managedDirectoryEntries(runsPath).catch(error => { if (isMissingFile(error)) return []; throw error; });
      for (const run of runs.filter(item => item.isDirectory() && !item.isSymbolicLink() && MANAGED_ID.test(item.name)).sort((a, b) => a.name.localeCompare(b.name))) {
        if (earliest && run.name.localeCompare(earliest) <= 0) continue;
        const path = await this.managedPath(session.agentId, "runs", run.name, "request.md");
        const request = await readManagedBytes(path, 8 * 1024 * 1024).then(bytes => bytes.toString("utf8"), error => { if (isMissingFile(error)) return ""; throw error; });
        const [marker, index] = request.split("\n", 2);
        if (marker !== "[Engine workflow result — not a new Human request]") continue;
        let parent: unknown;
        try { parent = (JSON.parse(index ?? "") as Record<string, unknown>).parentRunId; } catch { continue; }
        if (typeof parent === "string" && wanted.has(parent)) found[parent] = { agentId: session.agentId, runId: run.name };
      }
    }
    return found;
  }

  public async dispatchAcceptance(agentId: string, dispatchId: string): Promise<RunAcceptance | undefined> {
    if (!DISPATCH_ID.test(dispatchId)) throw Object.assign(new Error("Invalid engine dispatch identity"), { code: "invalid_dispatch_id" });
    try {
      const document = await this.command(["status", "--project-root", this.projectRoot,
        "--agent", agentId, "--dispatch-id", dispatchId]);
      const run = readRecord(document.run, "dispatch run");
      if (run.agentId !== agentId || run.dispatchId !== dispatchId || !MANAGED_ID.test(agentId)
          || typeof run.runId !== "string" || !MANAGED_ID.test(run.runId)) {
        throw new Error("Invalid dispatch acceptance response");
      }
      return { agentId, runId: run.runId };
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "dispatch_not_found") return undefined;
      throw error;
    }
  }

  private async readStatus(agentId: string, runId: string): Promise<RunStatus> {
    const key = JSON.stringify([agentId, runId]);
    const path = await this.managedPath(agentId, "runs", runId, "state.json");
    const signatureOf = async () => {
      try { const info = await lstat(path); return `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`; }
      catch (error) { if (isMissingFile(error)) return undefined; throw error; }
    };
    const signature = await signatureOf();
    const cached = this.statusSnapshots.get(key);
    // Refresh active liveness at least once per second even without state writes.
    if (signature && cached?.signature === signature && Date.now() - cached.observedAt < 1000) return cached.value;
    const document = await this.command([
      "status",
      "--project-root",
      this.projectRoot,
      "--agent",
      agentId,
      "--run-id",
      runId
    ]);
    const run = readRecord(document.run, "status run");
    const value = { status: readRunStatus(document), ...runDiagnostics(run),
      ...(TASK_MODES.includes(run.taskMode as TaskMode) ? { taskMode: run.taskMode as TaskMode } : {}) };
    if (signature && await signatureOf() === signature) {
      this.statusSnapshots.delete(key);
      this.statusSnapshots.set(key, { signature, observedAt: Date.now(), value });
      while (this.statusSnapshots.size > 64) this.statusSnapshots.delete(this.statusSnapshots.keys().next().value!);
    } else this.statusSnapshots.delete(key);
    return value;
  }

  public async activeRun(agentId: string): Promise<RunAcceptance | undefined> {
    const path = await this.managedPath(agentId, "runs");
    let entries;
    try { entries = await this.managedDirectoryEntries(path); }
    catch (error) { if (isMissingFile(error)) return undefined; throw error; }
    const active = new Set(["accepted", "queued", "starting", "running", "verifying", "cancelling"]);
    for (const entry of entries.filter(entry => entry.isDirectory() && MANAGED_ID.test(entry.name))
      .sort((a, b) => b.name.localeCompare(a.name))) {
      const statePath = await this.managedPath(agentId, "runs", entry.name, "state.json");
      let state: Record<string, unknown> | undefined;
      try { state = await this.cachedRunState(statePath); }
      catch (error) { if (isMissingFile(error)) continue; throw error; }
      if (state?.agentId === agentId && state.runId === entry.name && typeof state.status === "string" && active.has(state.status)) {
        return { agentId, runId: entry.name };
      }
    }
    return undefined;
  }

  public async pendingDecision(agentId: string): Promise<{ readonly runId: string } | undefined> {
    let conversationId: unknown;
    try {
      const sessionPath = await this.managedPath(agentId, "session.json");
      conversationId = readRecord(JSON.parse((await readManagedBytes(sessionPath, 256 * 1024)).toString("utf8")), "decision session").conversationId;
    } catch (error) { if (!isMissingFile(error)) throw error; }
    const path = await this.managedPath(agentId, "runs");
    let entries;
    try { entries = await this.managedDirectoryEntries(path); }
    catch (error) { if (isMissingFile(error)) return undefined; throw error; }
    let latest: { readonly key: string; readonly runId: string; readonly status: string } | undefined;
    for (const entry of entries) {
      if (!entry.isDirectory() || !MANAGED_ID.test(entry.name)) continue;
      const statePath = await this.managedPath(agentId, "runs", entry.name, "state.json");
      let state: Record<string, unknown> | undefined;
      try { state = await this.cachedRunState(statePath); }
      catch (error) { if (isMissingFile(error)) continue; throw error; }
      if (state?.agentId !== agentId || state.runId !== entry.name || typeof state.status !== "string") continue;
      if (state.conversationId !== conversationId) continue;
      const key = typeof state.acceptedAt === "string" ? state.acceptedAt : entry.name;
      if (!latest || key > latest.key) latest = { key, runId: entry.name, status: state.status };
    }
    return latest?.status === "needs-human-decision" ? { runId: latest.runId } : undefined;
  }

  public async conversations(agentId: string): Promise<readonly SavedConversation[]> {
    const sessionPath = await this.managedPath(agentId, "session.json");
    const session = readRecord(JSON.parse((await readManagedBytes(sessionPath, 256 * 1024)).toString("utf8")), "history session");
    if (session.agentId !== agentId) throw new Error("Invalid conversation history binding.");
    const current = session.conversationId ?? null;
    const groups = new Map<string | null, SavedConversation>();
    const runsPath = await this.managedPath(agentId, "runs");
    const entries = await this.managedDirectoryEntries(runsPath).catch(error => {
      if (isMissingFile(error)) return [];
      throw error;
    });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || !MANAGED_ID.test(entry.name)) continue;
      const path = await this.managedPath(agentId, "runs", entry.name, "state.json");
      let state: Record<string, unknown>;
      try { state = readRecord(JSON.parse((await readManagedBytes(path, 256 * 1024)).toString("utf8")), "history run"); }
      catch (error) { if (isMissingFile(error)) continue; throw error; }
      if (state.agentId !== agentId || state.runId !== entry.name) throw new Error("Invalid conversation history run binding.");
      const id = typeof state.conversationId === "string" ? state.conversationId : null;
      if (id === current || (id !== null && !MANAGED_ID.test(id))) continue;
      if (!["completed", "failed", "cancelled", "needs-human-decision"].includes(String(state.status))) continue;
      const startedAt = typeof state.acceptedAt === "string" ? state.acceptedAt : entry.name;
      const previous = groups.get(id);
      groups.set(id, { conversationId: id, startedAt: previous && previous.startedAt < startedAt ? previous.startedAt : startedAt, runCount: (previous?.runCount ?? 0) + 1 });
    }
    return [...groups.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  /**
   * Fork an agent's conversation at one of its finished runs into a new Main agent (contract WC-cli-feature-parity F04).
   * The plugin's fork.py copies the source settings and binds the fork point; the new agent's first run forks the
   * provider session (Claude --fork-session, Codex thread/fork) or, without that, receives the earlier conversation.
   */
  public async rewindConversation(agentId: string, runId: string, editId: string): Promise<{ conversationId: string; startedAt: string; undoneRuns: readonly string[] }> {
    if (![agentId, runId, editId].every(value => MANAGED_ID.test(value))) throw new Error("Invalid edit point");
    const location = await this.location();
    const output = await runBoundedProcess(this.pythonCommand, [join(dirname(this.execPath), "rewind.py"), "conversation",
      "--project-root", this.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId,
      "--agent", agentId, "--to-run", runId, "--edit-id", editId, "--apply"], COMMAND_TIMEOUT_MS, MAX_PROCESS_OUTPUT_BYTES,
      pluginRuntimeEnvironment(this.developmentRoot));
    let record: Record<string, unknown> | undefined;
    try { record = readRecordOrUndefined(JSON.parse(output.stdout)); } catch { record = undefined; }
    if (output.exitCode !== 0 || record?.kind !== "rewind-conversation-result" || record.agentId !== agentId || record.runId !== runId
      || record.applied !== true || typeof record.conversationId !== "string" || !MANAGED_ID.test(record.conversationId)
      || typeof record.startedAt !== "string" || !Array.isArray(record.undoneRuns)
      || !record.undoneRuns.every(value => typeof value === "string" && MANAGED_ID.test(value))) {
      const error = readRecordOrUndefined(record?.error);
      throw new Error(typeof error?.message === "string" ? error.message : output.stderr.trim() || "Invalid conversation edit response");
    }
    this.invalidateCapabilities(agentId);
    this.contextUsageSnapshots.clear(); this.eventSnapshots.clear(); this.eventPositions.clear(); this.childProjections.clear();
    return { conversationId: record.conversationId, startedAt: record.startedAt, undoneRuns: record.undoneRuns as string[] };
  }

  public async forkConversation(sourceAgentId: string, runId: string): Promise<string> {
    if (!MANAGED_ID.test(sourceAgentId) || !MANAGED_ID.test(runId)) throw new Error("Invalid fork point");
    const location = await this.location();
    // A live answer names only its run; in a chat with several sessions the run belongs to one of them.
    for (const candidate of await this.chatSessionIds(sourceAgentId)) {
      try {
        await lstat(await this.managedPath(candidate, "runs", runId, "state.json"));
        sourceAgentId = candidate;
        break;
      } catch (error) { if (!isMissingFile(error)) throw error; }
    }
    const agentId = `main-${randomUUID()}`;
    const output = await runBoundedProcess(this.pythonCommand, [join(dirname(this.execPath), "fork.py"), "create",
      "--project-root", this.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId,
      "--from-agent", sourceAgentId, "--from-run", runId, "--agent", agentId], COMMAND_TIMEOUT_MS, MAX_PROCESS_OUTPUT_BYTES,
      pluginRuntimeEnvironment(this.developmentRoot));
    let record: Record<string, unknown> | undefined;
    try { record = readRecordOrUndefined(JSON.parse(output.stdout)); } catch { record = undefined; }
    if (output.exitCode !== 0 || record?.kind !== "fork-result" || record.agentId !== agentId) {
      const nested = readRecordOrUndefined(record?.error);
      throw new Error(typeof nested?.message === "string" ? nested.message : output.stderr.trim() || "The conversation could not be forked");
    }
    return agentId;
  }

  /** The source conversation of a fork up to its fork run, each message naming the agent that holds it. */
  private async forkedHistory(fork: Record<string, unknown>, depth: number): Promise<ConversationHistory["messages"]> {
    const source = fork.agentId, runId = fork.runId;
    if (typeof source !== "string" || !MANAGED_ID.test(source) || typeof runId !== "string" || !MANAGED_ID.test(runId) || depth > 4) return [];
    try {
      const state = readRecord(JSON.parse((await readManagedBytes(await this.managedPath(source, "runs", runId, "state.json"), 256 * 1024)).toString("utf8")), "fork run");
      const runs = await this.managedDirectoryEntries(await this.managedPath(source, "runs"));
      const before = runs.filter(entry => entry.isDirectory() && MANAGED_ID.test(entry.name) && entry.name > runId)
        .map(entry => entry.name).sort()[0];
      const conversationId = typeof state.conversationId === "string" ? state.conversationId : null;
      const page = await this.history(source, { limit: 100, conversationId, ...(before ? { before } : {}) }, depth + 1);
      return page.messages.map(message => ({ ...message, agentId: message.agentId ?? source }));
    } catch (error) {
      log.warn("history.fork-source-unavailable", { agentId: source, runId, error: describeError(error) });
      return [];
    }
  }

  public async history(agentId: string, options?: { before?: string; limit: number; conversationId?: string | null }, depth = 0): Promise<ConversationHistory> {
    if (options && (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100 ||
        (options.before !== undefined && !MANAGED_ID.test(options.before)))) throw new Error("Invalid history page");
    if (options?.conversationId != null && !MANAGED_ID.test(options.conversationId)) throw new Error("Invalid conversation ID");
    const sessionPath = await this.managedPath(agentId, "session.json");
    const readSession = async () => readRecord(JSON.parse((await readManagedBytes(sessionPath, 256 * 1024)).toString("utf8")), "history session");
    const session = await readSession();
    if (session.agentId !== agentId) throw new Error("Invalid conversation history binding.");
    const currentConversationId = typeof session.conversationId === "string" ? session.conversationId : undefined;
    const conversationId = options?.conversationId !== undefined ? options.conversationId ?? undefined : currentConversationId;
    const runsPath = await this.managedPath(agentId, "runs");
    const entries = await this.managedDirectoryEntries(runsPath).catch(error => {
      if (isMissingFile(error)) return [];
      throw error;
    });
    const messages: ConversationHistory["messages"][number][] = [];
    const ordered = entries.filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && MANAGED_ID.test(entry.name) &&
      (!options?.before || entry.name < options.before)).sort((a, b) => a.name.localeCompare(b.name));
    // Pages count only finished runs of the selected conversation, current or archived. Runs from before a
    // conversation reset are not part of it, so they never make an empty "load earlier messages" page.
    const selected = [];
    if (options) {
      for (const entry of ordered) {
        const path = await this.managedPath(agentId, "runs", entry.name, "state.json");
        let state: Record<string, unknown>;
        try { state = readRecord(JSON.parse((await readManagedBytes(path, 256 * 1024)).toString("utf8")), "history run"); }
        catch (error) { if (isMissingFile(error)) continue; throw error; }
        if (state.agentId !== agentId || state.runId !== entry.name) throw new Error("Invalid conversation history run binding.");
        if ((state.conversationId ?? undefined) === conversationId && ["completed", "failed", "cancelled", "needs-human-decision"].includes(String(state.status))) selected.push(entry);
      }
    } else selected.push(...ordered);
    const page = options ? selected.slice(-options.limit) : selected;
    const nextBefore = options && page.length < selected.length ? page[0]?.name : undefined;
    for (const entry of page) {
      const statePath = await this.managedPath(agentId, "runs", entry.name, "state.json");
      let state: Record<string, unknown>;
      try { state = readRecord(JSON.parse((await readManagedBytes(statePath, 256 * 1024)).toString("utf8")), "history run"); }
      catch (error) { if (isMissingFile(error)) continue; throw error; }
      if (state.agentId !== agentId || state.runId !== entry.name) throw new Error("Invalid conversation history run binding.");
      if ((state.conversationId ?? undefined) !== conversationId) continue;
      // The controller replays active-run events separately after history is restored.
      if (!["completed", "failed", "cancelled", "needs-human-decision"].includes(String(state.status))) continue;
      const requestPath = await this.managedPath(agentId, "runs", entry.name, "request.md");
      const request = (await readManagedBytes(requestPath, 8 * 1024 * 1024)).toString("utf8");

      const taskMode = TASK_MODES.includes(state.taskMode as TaskMode) ? state.taskMode as TaskMode : "direct";
      const options = readRecordOrUndefined(state.executionOptions);
      messages.push({ type: "user", id: `history-user-${entry.name}`, runId: entry.name,
        ...historyPresentation(request, taskMode, options?.goalMode === true) });
      if (["completed", "failed", "cancelled", "needs-human-decision"].includes(String(state.status))) {
        const eventsPath = await this.managedPath(agentId, "runs", entry.name, "events.jsonl");
        try {
          const rawEvents = (await readManagedBytes(eventsPath, MAX_EVENTS_BYTES)).toString("utf8");
          for (const [index, line] of rawEvents.split("\n").entries()) {
            if (!line.trim()) continue;
            const event = readRecordOrUndefined(JSON.parse(line));
            const question = event?.type === "interview.question" ? parseInterviewQuestion(event.question) : undefined;
            if (question) messages.push({ type: "interview", id: `history-interview-${entry.name}-${index}`,
              runId: entry.name, text: question.text, question });
          }
        } catch (error) { if (!isMissingFile(error)) throw error; }
        const resultPath = await this.managedPath(agentId, "runs", entry.name, "result.md");
        let response = "";
        try { response = await this.readManagedResult(resultPath, agentId, entry.name); }
        catch (error) { if (!isMissingFile(error)) throw error; }

        const images = await this.readGeneratedImages(agentId, entry.name);
        if (response || images.length) messages.push({ type: "assistant", id: `history-assistant-${entry.name}`, runId: entry.name, text: response, phase: "final", ...(images.length ? { images } : {}) });
      }
    }
    if (((await readSession()).conversationId ?? undefined) !== currentConversationId) {
      throw new Error("The conversation changed while history was loading. Reopen the conversation.");
    }
    // A forked conversation starts with its source conversation up to the fork point, once its own runs are all shown.
    const fork = readRecordOrUndefined(session.forkFrom);
    if (fork && !nextBefore && conversationId === currentConversationId) messages.unshift(...await this.forkedHistory(fork, depth));
    return { conversationId, messages, ...(nextBefore ? { nextBefore } : {}) };
  }

  public async updates(agentId: string, runId: string, cursor: number): Promise<RunUpdates> {
    if (!MANAGED_ID.test(agentId) || !MANAGED_ID.test(runId) || !Number.isInteger(cursor) || cursor < 0) {
      throw new Error(localize("ui.invalid.agent.factory.progress.event.request"));
    }
    const path = await this.managedPath(agentId, "runs", runId, "events.jsonl");
    const page = await this.readEventPage(path, cursor);
    if (!page) return { cursor, updates: [] };
    const updates: RunUpdate[] = [];
    const newLines = page.lines;
    let runWorkingDirectory: unknown;
    if (newLines.length) {
      try { runWorkingDirectory = (await this.cachedRunState(join(dirname(path), "state.json")))?.workingDirectory; }
      catch (error) { if (!isMissingFile(error)) throw error; }
    }
    for (const line of newLines) {
      updates.push(...await progressUpdates(line, typeof runWorkingDirectory === "string" ? runWorkingDirectory : this.projectRoot, join(dirname(path), "result.md")));
    }
    const { usage, limits } = await this.readContextUsageUpdate(agentId, runId, newLines.some(isTurnCompletedLine));
    if (usage) updates.push({ kind: "usage", ...usage });
    if (limits) updates.push({ kind: "accountLimits", limits });
    return { cursor: page.cursor, updates };
  }

  private async readEventPage(path: string, cursor: number): Promise<{ lines: readonly string[]; cursor: number } | undefined> {
    const position = this.eventPositions.get(path);
    if (position && cursor === position.count) {
      try {
        const info = await lstat(path);
        if (!info.isFile()) throw new Error(localize("ui.unsafe.agent.factory.file.path.or.size"));
        const identity = `${info.dev}:${info.ino}`;
        const signature = `${identity}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
        if (signature === position.signature) return { lines: [], cursor };
        if (identity === position.identity && info.size > position.bytes) {
          const bytes = await readManagedBytes(path, MAX_EVENTS_BYTES, position.offset, identity);
          const end = bytes.lastIndexOf(10) + 1;
          const lines = bytes.subarray(0, end).toString("utf8").split("\n").filter(line => line.trim().length > 0);
          const after = await lstat(path);
          if (`${after.dev}:${after.ino}:${after.size}:${after.mtimeMs}:${after.ctimeMs}` === signature) {
            this.eventPositions.set(path, { signature, identity, bytes: info.size, offset: position.offset + end, count: cursor + lines.length });
          }
          return { lines, cursor: cursor + lines.length };
        }
      } catch (error) {
        if (isMissingFile(error)) { this.eventPositions.delete(path); return undefined; }
        throw error;
      }
    }
    // Replays, replacement and truncation revalidate and read the original log; no history is discarded.
    const lines = await this.readEventLines(path, cursor);
    return lines ? { lines: lines.slice(Math.min(cursor, lines.length)), cursor: lines.length } : undefined;
  }

  private async readEventLines(path: string, cursor?: number): Promise<readonly string[] | undefined> {
    let lines: readonly string[];
    try {
      const info = await lstat(path);
      if (!info.isFile() || info.size > MAX_EVENTS_BYTES) {
        throw new Error(localize("ui.the.agent.factory.event.file.is.missing.or.exceeds.the.size.limit"));
      }
      const signature = `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
      const cached = this.eventSnapshots.get(path);
      if (cached?.signature === signature) {
        this.eventSnapshots.delete(path);
        this.eventSnapshots.set(path, cached);
        lines = cached.lines;
      } else {
        // Runtime event logs are append-only. Re-read the unfinished byte tail so
        // split UTF-8 characters are decoded only after their newline arrives.
        const identity = `${info.dev}:${info.ino}`;
        const incremental = cached && (cursor === undefined || (cursor > 0 && cursor >= cached.lines.length))
          && cached.identity === identity && info.size > cached.bytes;
        const offset = incremental ? cached.offset : 0;
        const bytes = await readManagedBytes(path, MAX_EVENTS_BYTES, offset, identity);
        const end = bytes.lastIndexOf(10) + 1;
        const parsed = bytes.subarray(0, end).toString("utf8").split("\n").filter(line => line.trim().length > 0);
        lines = incremental ? [...cached.lines, ...parsed] : parsed;
        // A changed read must never be cached under a newer file signature.
        const after = await lstat(path);
        const observed = `${after.dev}:${after.ino}:${after.size}:${after.mtimeMs}:${after.ctimeMs}`;
        this.eventSnapshots.delete(path);
        if (observed === signature) {
          this.eventSnapshots.set(path, { signature, lines, bytes: info.size, offset: offset + end, identity });
          this.eventPositions.set(path, { signature, bytes: info.size, offset: offset + end, identity, count: lines.length });
        }
        let retained = [...this.eventSnapshots.values()].reduce((sum, item) => sum + item.bytes, 0);
        while (this.eventSnapshots.size > 16 || retained > 16 * 1024 * 1024) {
          const oldest = this.eventSnapshots.keys().next().value!;
          retained -= this.eventSnapshots.get(oldest)!.bytes;
          this.eventSnapshots.delete(oldest);
        }
      }
    } catch (error) {
      if (isMissingFile(error)) {
        this.eventSnapshots.clear(); this.eventPositions.clear(); this.childProjections.clear();
        return undefined;
      }
      throw error;
    }
    return lines;
  }

  private async readContextUsageUpdate(
    agentId: string,
    runId: string,
    force: boolean
  ): Promise<{ readonly usage?: ContextUsage; readonly limits?: AccountLimits }> {
    const key = `${agentId}/${runId}`;
    const previous = this.contextUsageSnapshots.get(key);
    const checkedAt = this.now();
    if (!force && previous && checkedAt - previous.checkedAt < CONTEXT_USAGE_REFRESH_INTERVAL_MS) return {};

    let rolloutPath = previous?.rolloutPath;
    if (!rolloutPath && (force || checkedAt >= (previous?.nextLookupAt ?? 0))) {
      rolloutPath = await this.findCurrentRolloutPath(agentId, runId);
    }
    let signature: string | undefined;
    if (rolloutPath) {
      try {
        const info = await lstat(rolloutPath);
        signature = `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
      } catch { rolloutPath = undefined; }
    }
    let usage: ContextUsage | undefined;
    let limits: AccountLimits | undefined;
    if (rolloutPath && (force || signature !== previous?.signature)) {
      usage = await readLatestTokenCount(rolloutPath).catch(() => undefined);
      limits = usage && accountLimits("codex", usage);
    } else if (!rolloutPath) {
      // Claude runs have no Codex rollout; the runtime records their context usage in the run state.
      ({ usage, limits } = await this.readRecordedContextUsage(agentId, runId));
    }
    const limitsSignature = limits ? JSON.stringify(limits) : previous?.limitsSignature;
    if (limits && limitsSignature === previous?.limitsSignature) limits = undefined;
    const latestUsage = usage ?? previous?.usage;
    this.contextUsageSnapshots.set(key, {
      checkedAt,
      ...(limitsSignature ? { limitsSignature } : {}),
      nextLookupAt: rolloutPath ? 0 : (previous?.nextLookupAt && previous.nextLookupAt > checkedAt
        ? previous.nextLookupAt : checkedAt + 10_000),
      ...(signature ? { signature } : {}),
      ...(rolloutPath ? { rolloutPath } : {}),
      ...(latestUsage ? { usage: latestUsage } : {})
    });
    while (this.contextUsageSnapshots.size > 128) this.contextUsageSnapshots.delete(this.contextUsageSnapshots.keys().next().value!);
    if (!usage || (previous?.usage?.usedTokens === usage.usedTokens &&
        previous.usage.contextWindowTokens === usage.contextWindowTokens &&
        previous.usage.weeklyUsedPercent === usage.weeklyUsedPercent &&
        previous.usage.fiveHourUsedPercent === usage.fiveHourUsedPercent &&
        previous.usage.weeklyResetsAt === usage.weeklyResetsAt &&
        previous.usage.fiveHourResetsAt === usage.fiveHourResetsAt)) return { limits };
    return { usage, limits };
  }

  private async readRecordedContextUsage(
    agentId: string,
    runId: string
  ): Promise<{ readonly usage?: ContextUsage; readonly limits?: AccountLimits }> {
    try {
      const statePath = await this.managedPath(agentId, "runs", runId, "state.json");
      const info = await lstat(statePath);
      if (!info.isFile() || info.size > 256 * 1024) return {};
      const state = readRecordOrUndefined(JSON.parse((await readManagedBytes(statePath, 256 * 1024)).toString("utf8")));
      const recorded = readRecordOrUndefined(state?.contextUsage);
      const usedTokens = readTokenCount(recorded?.usedTokens);
      const contextWindowTokens = readTokenCount(recorded?.contextWindowTokens);
      const windows = {
        ...usageWindow("weekly", readUsedPercent(recorded?.weeklyUsedPercent), readResetsAt(recorded?.weeklyResetsAt)),
        ...usageWindow("fiveHour", readUsedPercent(recorded?.fiveHourUsedPercent), readResetsAt(recorded?.fiveHourResetsAt))
      };
      // Limits are account-wide, so they are reported even before the run records context tokens.
      const limits = typeof state?.provider === "string" ? accountLimits(state.provider, windows) : undefined;
      if (usedTokens === undefined || contextWindowTokens === undefined) return { limits };
      return { usage: { usedTokens, contextWindowTokens, ...windows }, limits };
    } catch {
      return {};
    }
  }

  private async findCurrentRolloutPath(agentId: string, runId: string): Promise<string | undefined> {
    const statePath = await this.managedPath(agentId, "runs", runId, "state.json");
    try {
      const info = await lstat(statePath);
      if (!info.isFile() || info.size > 256 * 1024) return undefined;
      const state = readRecordOrUndefined(JSON.parse((await readManagedBytes(statePath, 256 * 1024)).toString("utf8")));
      const sessionId = typeof state?.sessionId === "string" && MANAGED_ID.test(state.sessionId)
        ? state.sessionId
        : undefined;
      if (!sessionId) return undefined;
      return findSessionRollout(join(this.codexHome, "sessions"), sessionId);
    } catch {
      return undefined;
    }
  }

  public async result(agentId: string, runId: string): Promise<RunResult> {
    const document = await this.command([
      "result",
      "--project-root",
      this.projectRoot,
      "--agent",
      agentId,
      "--run-id",
      runId
    ]);
    const status = readRunStatus(document);
    const run = readRecord(document.run, "result run");
    const resultPath = typeof run.resultPath === "string" ? run.resultPath : undefined;
    let text = "";
    if (resultPath) {
      try {
        text = await this.readManagedResult(resultPath, agentId, runId);
      } catch (error) {
        if (status !== "cancelled" && status !== "failed") throw error;
      }
    }
    this.contextUsageSnapshots.delete(`${agentId}/${runId}`);
    let diagnostics = runDiagnostics(run);
    if (status === "failed" && diagnostics.error?.code === "codex_failed") {
      const message = await this.readFailureMessage(agentId, runId);
      if (message) diagnostics = { ...diagnostics, error: { ...diagnostics.error, message } };
    }
    const images = resultPath ? await this.readGeneratedImages(agentId, runId) : [];
    return {
      ...diagnostics,
      status,
      ...(status === "needs-human-decision" && (run.decisionKind === "approval" || run.decisionKind === "clarification") ? { decisionKind: run.decisionKind } : {}),
      ...(runOutcome(run.workOutcome) ? { outcome: runOutcome(run.workOutcome) } : {}),
      text,
      ...(images.length ? { images } : {})
    };
  }

  /** Rebuild artifacts from durable provider events, including final events beyond a live polling page. */
  private async readGeneratedImages(agentId: string, runId: string): Promise<GeneratedImage[]> {
    const images = new Map<string, GeneratedImage>();
    const path = await this.managedPath(agentId, "runs", runId, "events.jsonl");
    try {
      const state = await this.cachedRunState(join(dirname(path), "state.json"));
      const root = typeof state?.workingDirectory === "string" ? state.workingDirectory : this.projectRoot;
      const content = (await readManagedBytes(path, MAX_EVENTS_BYTES)).toString("utf8");
      for (const line of content.split("\n")) {
        let event: Record<string, unknown> | undefined;
        try { event = readRecordOrUndefined(JSON.parse(line)); } catch { continue; }
        if (!event) continue;
        for (const image of await generatedImages(event, root, join(dirname(path), "result.md"))) {
          if (image.phase !== "generating" || !images.has(image.id)) images.set(image.id, image);
        }
      }
    } catch (error) { if (!isMissingFile(error)) throw error; }
    return [...images.values()].map(image => image.phase === "generating" ? { ...image, phase: "failed" } : image);
  }

  private async readFailureMessage(agentId: string, runId: string): Promise<string | undefined> {
    try {
      const path = await this.managedPath(agentId, "runs", runId, "events.jsonl");
      const content = (await readManagedBytes(path, MAX_EVENTS_BYTES)).toString("utf8");
      let message: string | undefined;
      for (const line of content.split("\n").slice(0, -1)) {
        let event: Record<string, unknown> | undefined;
        try { event = readRecordOrUndefined(JSON.parse(line)); } catch { continue; }
        if (!event) continue;
        if (event.type === "thread.started" || event.type === "turn.started" || event.type === "turn.completed") {
          message = undefined;
        } else if (event.type === "error" || event.type === "turn.failed") {
          const detail = event.type === "error" ? event.message : readRecordOrUndefined(event.error)?.message;
          if (typeof detail === "string" && detail.trim()) message = detail.trim().slice(0, 4096);
        }
      }
      return message;
    } catch {
      // The runtime diagnostic remains available when event details cannot be read.
      return undefined;
    }
  }

  public async cancel(agentId: string, runId: string): Promise<void> {
    await this.command([
      "cancel",
      "--project-root",
      this.projectRoot,
      "--agent",
      agentId,
      "--run-id",
      runId
    ]);
  }

  public async projectSessions(): Promise<readonly HomeRun[]> {
    const document = await this.listAgentsDocument();
    return readProjectSessions(document.agents, {
      runs: async agentId => {
        try { return (await this.managedDirectoryEntries(await this.managedPath(agentId, "runs")))
          .filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && MANAGED_ID.test(entry.name)).map(entry => entry.name); }
        catch (error) { if (isMissingFile(error)) return []; throw error; }
      },
      state: async (agentId, runId) => {
        const state = await this.cachedRunState(await this.managedPath(agentId, "runs", runId, "state.json"), Infinity);
        if (!state) throw new Error("Current session state unavailable");
        return state;
      }
    });
  }

  public async listSessions(): Promise<readonly MainAgentSession[]> {
    const document = await this.listAgentsDocument();
    if (!Array.isArray(document.agents) || document.agents.length > 1_000) {
      throw new Error(localize("ui.invalid.agent.factory.session.list.response"));
    }
    return document.agents.flatMap((value) => {
      const agent = readRecordOrUndefined(value);
      if (
        !agent ||
        agent.role !== "main" ||
        typeof agent.agentId !== "string" ||
        !MANAGED_ID.test(agent.agentId) ||
        (agent.sessionId !== null && (typeof agent.sessionId !== "string" || !agent.sessionId))
      ) {
        return [];
      }
      return [{
        agentId: agent.agentId,
        ...(typeof agent.sessionId === "string" ? { sessionId: agent.sessionId } : {}),
        ...(typeof agent.conversationId === "string" && MANAGED_ID.test(agent.conversationId)
          ? { conversationId: agent.conversationId } : {}),
        ...(typeof agent.updatedAt === "string" ? { updatedAt: agent.updatedAt } : {}),
        ...(typeof agent.model === "string" && agent.model ? { model: agent.model } : {})
      }];
    }).sort((left, right) => (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""));
  }

  private listAgentsDocument(): Promise<Record<string, unknown>> {
    return this.agentListCache.get(this.projectRoot, () => this.command(["list", "--project-root", this.projectRoot]));
  }

  public async deleteTask(mainAgentId: string, workflowId: string, taskId: string): Promise<Record<string, unknown>> {
    if (![mainAgentId, workflowId, taskId].every(id => MANAGED_ID.test(id))) throw new Error("Invalid task history identity");
    const result = await this.command(["delete-task", "--project-root", this.projectRoot, "--main-agent", mainAgentId,
      "--workflow-id", workflowId, "--task-id", taskId, "--actor", "human",
      "--authorization-reference", `task-history-trash:${mainAgentId}/${workflowId}/${taskId}`]);
    if (result.kind !== "task-history-deleted" || result.mainAgentId !== mainAgentId || result.workflowId !== workflowId || result.taskId !== taskId) {
      throw new Error("Task deletion acknowledgement does not match the selected history");
    }
    this.invalidateDeletedHistory();
    return result;
  }

  /** Checks deletability without deleting and counts the ended tasks this Main dispatched. */
  public async previewAgentDeletion(agentId: string): Promise<{ readonly tasks: number }> {
    if (!MANAGED_ID.test(agentId)) throw new Error("Invalid agent deletion identity");
    const result = await this.command(["delete-agent", "--project-root", this.projectRoot, "--agent", agentId,
      "--actor", "human", "--authorization-reference", `sidebar-trash:${agentId}`, "--preview"]);
    if (result.kind !== "agent-delete-preview" || result.agentId !== agentId || typeof result.tasks !== "number") {
      throw new Error("Agent deletion preview does not match the selected agent");
    }
    return { tasks: result.tasks };
  }

  public async deleteAgent(agentId: string, options: { readonly withTasks?: boolean } = {}): Promise<Record<string, unknown>> {
    if (!MANAGED_ID.test(agentId)) throw new Error("Invalid agent deletion identity");
    const result = await this.command(["delete-agent", "--project-root", this.projectRoot, "--agent", agentId,
      "--actor", "human", "--authorization-reference", `sidebar-trash:${agentId}`, ...(options.withTasks ? ["--with-tasks"] : [])]);
    if (result.kind !== "agent-deleted" || result.agentId !== agentId) {
      throw new Error("Agent deletion acknowledgement does not match the selected agent");
    }
    this.invalidateDeletedHistory();
    this.capabilityCache.deleteWhere(key => (JSON.parse(key) as unknown[])[1] === agentId);
    return result;
  }

  private invalidateDeletedHistory(): void {
    this.projectTaskCache.deleteWhere(() => true);
    this.agentListCache.deleteWhere(() => true);
    this.childSessionCache.deleteWhere(() => true);
    this.workflowRefreshCache.deleteWhere(() => true);
    this.statusCache.deleteWhere(() => true);
    this.workflowSnapshots.clear();
    this.statusSnapshots.clear();
    this.runStateSnapshots.clear();
    this.runStateSnapshotBytes = 0;
    this.directorySnapshots.clear();
    this.directorySnapshotEntries = 0;
    this.observedChildRuns.dispose();
    this.childEventSnapshots.clear();
    this.eventSnapshots.clear(); this.eventPositions.clear(); this.childProjections.clear();
    this.contextUsageSnapshots.clear();
  }

  public async stopTask(mainAgentId: string, target: TaskStopTarget): Promise<Record<string, unknown> | undefined> {
    const agents = await this.listChildSessions(mainAgentId);
    // Read fresh engine state before allowing a direct-run cancel. An omitted Loop binding
    // must not bypass its engine and leave it free to dispatch the next stage.
    const loops = await this.refreshWorkflows(mainAgentId, agents, false, true);
    const owned = loops.filter(loop => (loop.workflow as { id?: string } | undefined)?.id === target.workflowId);
    if (target.loopId) {
      const loop = owned.find(loop => loop.loopId === target.loopId && loop.workAgentId === target.workAgentId);
      if (!loop) throw new Error("Task Loop does not belong to this Main conversation");
      const tasks = (loop.workflow as { tasks?: { id?: string }[] }).tasks;
      if (tasks?.length !== 1 || tasks[0]?.id !== target.taskId) throw new Error("Stopping one task in a multi-task Loop is unsupported");
      return this.workflowDecision(mainAgentId, target.workAgentId!, target.loopId, "stop-task",
        ["--workflow-id", target.workflowId, "--task-id", target.taskId], "Human selected Stop task", "Task stop failed");
    }
    if (owned.length) throw new Error("This task requires its exact Loop binding");
    const agent = agents.find(agent => agent.agentId === target.agentId && agent.runId === target.runId &&
      agent.taskBinding?.workflowId === target.workflowId && agent.taskBinding?.taskId === target.taskId);
    if (!agent || agent.agentId === mainAgentId) throw new Error("Task run does not belong to this Main conversation");
    if (!["accepted", "queued", "starting", "running", "cancelling"].includes(agent.status)) throw new Error("This task run cannot be cancelled in its current state");
    await this.cancel(agent.agentId, agent.runId!);
    return undefined;
  }

  public closeWorkflow(mainAgentId: string, workAgentId: string, loopId: string): Promise<Record<string, unknown>> {
    return this.workflowDecision(mainAgentId, workAgentId, loopId, "close", [], "Human selected Close failed workflow", "Workflow close failed");
  }

  /** The Human's click on a loop stopped at its revision limit: three more revisions, or the end of the loop. */
  public decideRevisionLimit(mainAgentId: string, workAgentId: string, loopId: string, decision: RevisionLimitDecision): Promise<Record<string, unknown>> {
    return decision === "continue"
      ? this.workflowDecision(mainAgentId, workAgentId, loopId, "extend-revisions", ["--additional", String(REVISION_LIMIT_EXTENSION)],
        `Human selected Continue at the revision limit (${REVISION_LIMIT_EXTENSION} more revisions)`, "Workflow continuation failed")
      : this.workflowDecision(mainAgentId, workAgentId, loopId, "close", [], "Human selected Stop at the revision limit", "Workflow close failed");
  }

  public async answerWorkflow(mainAgentId: string, workAgentId: string, loopId: string, decisionId: string, questionHash: string, answer: string): Promise<Record<string, unknown>> {
    const path = await this.managedPath(workAgentId, "loops", loopId, "state.json");
    const state = readRecord(JSON.parse((await readManagedBytes(path, MAX_RESULT_BYTES)).toString("utf8")), "workflow");
    const decisions = readRecord(state.decisions, "workflow decisions");
    const decision = readRecord(decisions[decisionId], "workflow decision");
    if (decision.questionHash !== questionHash || !answer.trim()) throw new Error("Decision question changed; reload it before answering");
    const task = readRecord(decision.taskBinding, "decision task");
    const response = { decisionId, questionHash, answer, projectRoot: this.projectRoot, loopId, taskId: task.taskId, runId: decision.runId };
    return this.workflowDecision(mainAgentId, workAgentId, loopId, "answer", ["--response-json", JSON.stringify(response)], answer, "Workflow answer failed");
  }

  /** Run a Human-only loop command bound to the Main run that started the workflow, with the click as decision evidence. */
  private async workflowDecision(mainAgentId: string, workAgentId: string, loopId: string, command: "close" | "extend-revisions" | "stop-task" | "answer",
    extra: readonly string[], evidence: string, failure: string): Promise<Record<string, unknown>> {
    const location = await this.location();
    const path = await this.managedPath(workAgentId, "loops", loopId, "state.json");
    const state = readRecord(JSON.parse((await readManagedBytes(path, MAX_RESULT_BYTES)).toString("utf8")), "workflow");
    const parentPath = typeof state.parentStatePath === "string" ? state.parentStatePath : "";
    const parentRun = parentPath.split(sep).at(-2);
    if (!parentRun || !MANAGED_ID.test(parentRun) || parentPath !== await this.managedPath(mainAgentId, "runs", parentRun, "state.json")) {
      throw new Error("Workflow does not belong to this Main conversation");
    }
    const parent = readRecord(JSON.parse((await readManagedBytes(parentPath, MAX_RESULT_BYTES)).toString("utf8")), "workflow parent");
    const output = await runBoundedProcess(this.pythonCommand, [join(dirname(this.execPath), "loop.py"), command,
      "--project-root", this.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId,
      "--work-agent", workAgentId, "--loop-id", loopId, "--actor", "human",
      "--authorization-reference", `chat:${mainAgentId}:workflow:${loopId}`,
      "--decision-evidence", evidence, ...extra], COMMAND_TIMEOUT_MS, MAX_PROCESS_OUTPUT_BYTES,
      { ...pluginRuntimeEnvironment(this.developmentRoot), AGENT_FACTORY_PARENT_STATE: parentPath,
        AGENT_FACTORY_EXECUTION_POLICY: JSON.stringify(parent.executionPolicy) });
    const snapshot = readLoopOutput(output, failure);
    snapshot.parentConversationId = parent.conversationId ?? null;
    this.workflowSnapshots.delete(path);
    return this.presentWorkflow(snapshot, state, mainAgentId, parentRun);
  }

  /** Add what the task panel needs beside the runtime snapshot; the pause only where the runtime advertises it. */
  private async presentWorkflow(snapshot: Record<string, unknown>, state: Record<string, unknown>, mainAgentId: string, parentRun: string): Promise<Record<string, unknown>> {
    // The parent state path was checked against this Main and exact run by the caller.
    snapshot.parentAgentId = mainAgentId;
    snapshot.parentRunId = parentRun;
    // Loop creation is the dispatch time of its cards; older runtimes omit it from the snapshot.
    const dispatchedAt = typeof snapshot.createdAt === "string" ? snapshot.createdAt : state.createdAt;
    if (typeof dispatchedAt === "string" && dispatchedAt) snapshot.dispatchedAt = dispatchedAt;
    // Enrich each stage from its own captured run, including earlier tasks no longer in the child list.
    const workflow = readRecordOrUndefined(snapshot.workflow);
    if (workflow && Array.isArray(workflow.tasks)) {
      await Promise.all(workflow.tasks.map(async value => {
        const task = readRecordOrUndefined(value);
        if (!task) return;
        const workspace = readRecordOrUndefined(readRecordOrUndefined(snapshot.taskWorkspaces)?.[String(task.id)]);
        if (workspace && Array.isArray(workspace.repositories)) {
          task.workspaceSummary = workspace.repositories.map(value => {
            const unit = readRecordOrUndefined(value);
            if (!unit) return "";
            return localize("unit.task.detail", String(unit.repositoryRoot), String(unit.branch), String(unit.targetBranch),
              localize("unit.task." + String(unit.phase)), String(unit.path), String(unit.baseCommit),
              unit.mergeCommit ? localize("unit.task.merge", String(unit.mergeCommit)) : "",
              unit.cleanupPending ? localize("unit.task.cleanup.pending") : "");
          }).filter(Boolean).join("\n");
        }
        for (const role of ["work", "verification"] as const) {
          const agentId = task[role + "AgentId"] || snapshot[role + "AgentId"];
          const runId = task[role + "RunId"];
          if (typeof agentId !== "string" || !MANAGED_ID.test(agentId) || typeof runId !== "string" || !MANAGED_ID.test(runId)) continue;
          const captured = await this.latestRunInfo(agentId, runId);
          if (captured.model) task[role + "Model"] = captured.model;
          if (role === "work" && captured.workProfile) task.workProfile = captured.workProfile;
          if (captured.runId === runId && captured.status !== "unknown") task[role + "Run"] = { ...captured, agentId, role };
        }
      }));
    }
    if (snapshot.pause !== undefined && snapshot.pause !== null && !(await this.revisionLimitPauseAdvertised(mainAgentId))) delete snapshot.pause;
    return snapshot;
  }

  private async revisionLimitPauseAdvertised(mainAgentId: string): Promise<boolean> {
    // The cached probe of this conversation; a failed probe keeps the text message only.
    try { return (await this.capabilities(mainAgentId)).submit.revisionLimitPause === true; }
    catch { return false; }
  }

  public async advanceWorkflows(mainAgentId: string, agents: readonly ChildAgentSession[], drive = true): Promise<readonly Record<string, unknown>[]> {
    const identity = [...new Set(agents.filter(agent => agent.role === "work").map(agent => agent.agentId))].sort();
    return this.workflowRefreshCache.get(JSON.stringify([mainAgentId, identity, drive]), () => this.refreshWorkflows(mainAgentId, agents, drive, !drive));
  }

  private async refreshWorkflows(mainAgentId: string, agents: readonly ChildAgentSession[], drive: boolean, fullScan = false): Promise<readonly Record<string, unknown>[]> {
    const location = await this.location();
    const snapshots: Record<string, unknown>[] = [];
    for (const agentId of new Set(agents.filter(agent => agent.role === "work").map(agent => agent.agentId))) {
      // Reuse the parent listing while its identity/timestamps are unchanged.
      // Creating or removing loops changes this signature, so absence is not
      // cached on a timer and newly accepted workflows remain discoverable.
      const agentDirectory = await this.managedPath(agentId);
      const agentEntries = await this.managedDirectoryEntries(agentDirectory).catch(error => {
        if (isMissingFile(error)) return [];
        throw error;
      });
      if (!agentEntries.some(entry => entry.name === "loops")) continue;
      const directory = await this.managedPath(agentId, "loops");
      const entries = await this.managedDirectoryEntries(directory).catch(error => {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      });
      for (const entry of fullScan ? entries : entries.slice(-100)) {
        if (!entry.isDirectory() || !MANAGED_ID.test(entry.name)) continue;
        const path = await this.managedPath(agentId, "loops", entry.name, "state.json");
        // The runtime creates the loop directory before publishing its state;
        // a loop without state yet is listed on a later refresh.
        let info;
        try { info = await lstat(path); }
        catch (error) { if (isMissingFile(error)) continue; throw error; }
        if (info.size > MAX_RESULT_BYTES) throw new Error("Workflow state exceeds limit");
        const fileSignature = `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
        const cached = this.workflowSnapshots.get(path);
        let state: Record<string, unknown>;
        if (cached?.signature.startsWith(fileSignature + "|")) state = cached.state;
        else {
          try { state = readRecord(JSON.parse((await readManagedBytes(path, MAX_RESULT_BYTES)).toString("utf8")), "workflow"); }
          catch (error) { if (isMissingFile(error)) continue; throw error; }
        }
        if (!state.workflow || typeof state.parentStatePath !== "string") continue;
        const parentRun = state.parentStatePath.split(sep).at(-2);
        if (!parentRun || !MANAGED_ID.test(parentRun) || state.parentStatePath !== await this.managedPath(mainAgentId, "runs", parentRun, "state.json")) continue;
        const parentInfo = await lstat(state.parentStatePath);
        const signature = `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}|${parentInfo.dev}:${parentInfo.ino}:${parentInfo.size}:${parentInfo.mtimeMs}:${parentInfo.ctimeMs}`;
        // A loop stopped only for lack of a driver is observed like an active one, so `heal` can resume it.
        const advancing = driverlessCandidate(state);
        if (cached?.signature === signature && (!advancing ||
          (!drive && Date.now() - cached.observedAt < 1000))) {
          snapshots.push(cached.snapshot);
          continue;
        }
        const parent = readRecord(JSON.parse((await readManagedBytes(state.parentStatePath, MAX_RESULT_BYTES)).toString("utf8")), "workflow parent run");
        const policy = readRecord(parent.executionPolicy, "workflow parent execution policy");
        // Bind both values to the same captured run. The runtime validates the
        // snapshot against that run and its session before advancing any work.
        // `heal` returns the same snapshot as `status` after advancing a loop that lost its driver.
        const parentStatePath = state.parentStatePath;
        const observe = (command: "heal" | "status") => runBoundedProcess(this.pythonCommand, [join(dirname(this.execPath), "loop.py"),
          command, "--project-root", this.projectRoot,
          "--runtime-home", location.home, "--project-id", location.projectId,
          "--work-agent", agentId, "--loop-id", entry.name], COMMAND_TIMEOUT_MS, MAX_PROCESS_OUTPUT_BYTES,
          { ...pluginRuntimeEnvironment(this.developmentRoot),
            AGENT_FACTORY_PARENT_STATE: parentStatePath,
            AGENT_FACTORY_EXECUTION_POLICY: JSON.stringify(policy) });
        let snapshot: Record<string, unknown>;
        if (advancing && this.healDue(path)) {
          try { snapshot = readLoopOutput(await observe("heal"), "Workflow heal failed"); }
          catch (error) {
            log.warn("loop.heal.failed", { loopId: entry.name, error: describeError(error) });
            snapshot = readLoopOutput(await observe("status"), "Workflow reconciliation failed");
          }
          if (snapshot.status !== state.status) log.info("loop.healed", { loopId: entry.name, from: state.status, to: snapshot.status });
        } else snapshot = readLoopOutput(await observe("status"), "Workflow reconciliation failed");
        snapshot.parentConversationId = parent.conversationId ?? null;
        await this.presentWorkflow(snapshot, state, mainAgentId, parentRun);
        this.workflowSnapshots.set(path, { signature, observedAt: Date.now(), state, snapshot });
        while (this.workflowSnapshots.size > 256) this.workflowSnapshots.delete(this.workflowSnapshots.keys().next().value!);
        snapshots.push(snapshot);
      }
    }
    return snapshots;
  }

  /**
   * Every task brief of this project, read from the loop states of every conversation. The listing itself is read-only;
   * a loop that may have lost its driver is handed to the plugin's `heal` in the background, and the next read shows it.
   */
  public listProjectTasks(): Promise<readonly ProjectTaskEntry[]> {
    return this.projectTaskCache.get("project", () => this.readProjectTasks());
  }

  /**
   * The periodic stale-loop cleanup (Human decision 2026-11-15, issue #25): every loop of this project that is still
   * `active` with a current child goes to the plugin's `loop.py sweep`, which changes it only when that child's run already
   * ended or its worker process is gone. A running child, a stopped loop and an unconfirmed dispatch are left alone.
   * A settled loop drops the task list cache, so the next work-list read shows its new state.
   */
  public async sweepStaleLoops(): Promise<number> {
    const location = await this.location();
    let swept = 0;
    for (const agent of await this.managedDirectoryEntries(location.agentsRoot)) {
      if (!agent.isDirectory() || !MANAGED_ID.test(agent.name)) continue;
      const members = await this.managedDirectoryEntries(await this.managedPath(agent.name)).catch(error => {
        if (isMissingFile(error)) return [];
        throw error;
      });
      if (!members.some(entry => entry.name === "loops" && entry.isDirectory())) continue;
      for (const loop of await this.managedDirectoryEntries(await this.managedPath(agent.name, "loops"))) {
        if (!loop.isDirectory() || !MANAGED_ID.test(loop.name)) continue;
        let state: Record<string, unknown> | undefined;
        try { state = readRecordOrUndefined(JSON.parse((await readManagedBytes(await this.managedPath(agent.name, "loops", loop.name, "state.json"), MAX_RESULT_BYTES)).toString("utf8"))); }
        catch (error) { if (isMissingFile(error) || error instanceof SyntaxError) continue; throw error; }
        if (state?.status !== "active" || !readRecordOrUndefined(state.currentChild) || readRecordOrUndefined(state.pendingDispatch)) continue;
        try {
          const result = await this.controlLoopCommand(agent.name, loop.name, state, "sweep", []);
          if (result.swept !== true) continue;
          swept += 1;
          log.info("loop.swept", { loopId: loop.name, from: state.status, to: result.status });
        } catch (error) {
          log.warn("loop.sweep.failed", { loopId: loop.name, error: describeError(error) });
        }
      }
    }
    if (swept) this.projectTaskCache.deleteWhere(() => true);
    return swept;
  }

  private async readProjectTasks(): Promise<readonly ProjectTaskEntry[]> {
    const location = await this.location();
    const latest = new Map<string, ProjectTaskEntry>();
    const origins = new Map<string, Promise<MessagesTypes.ProjectTaskRun["humanRequest"]>>();
    const humanRequest = (run: Record<string, unknown>) => {
      const agentId = textOf(run.parentAgentId), runId = textOf(run.parentRunId);
      if (!agentId || !runId || !MANAGED_ID.test(agentId) || !MANAGED_ID.test(runId)) return undefined;
      const key = agentId + "/" + runId;
      if (!origins.has(key)) origins.set(key, (async () => {
        const parent = await this.cachedRunState(await this.managedPath(agentId, "runs", runId, "state.json"), Infinity);
        if (parent?.role !== "main" || parent.agentId !== agentId || parent.runId !== runId) return undefined;
        const raw = (await readManagedBytes(await this.managedPath(agentId, "runs", runId, "request.md"), Infinity)).toString("utf8");
        const visible = historyPresentation(raw, "direct", false);
        // An engine continuation is not a new user request. Do not relabel machine notifications as user text.
        return visible.submission.backgroundContinuation ? undefined : { agentId, runId, text: visible.text };
      })().catch(error => { if (isMissingFile(error)) return undefined; throw error; }));
      return origins.get(key);
    };
    for (const agent of await this.managedDirectoryEntries(location.agentsRoot)) {
      if (!agent.isDirectory() || !MANAGED_ID.test(agent.name)) continue;
      const members = await this.managedDirectoryEntries(await this.managedPath(agent.name)).catch(error => {
        if (isMissingFile(error)) return [];
        throw error;
      });
      if (!members.some(entry => entry.name === "loops" && entry.isDirectory())) continue;
      for (const loop of await this.managedDirectoryEntries(await this.managedPath(agent.name, "loops"))) {
        if (!loop.isDirectory() || !MANAGED_ID.test(loop.name)) continue;
        let state: Record<string, unknown> | undefined;
        const statePath = await this.managedPath(agent.name, "loops", loop.name, "state.json");
        try { state = await this.cachedRunState(statePath, Infinity); }
        catch (error) { if (isMissingFile(error)) continue; throw error; }
        if (state && driverlessCandidate(state) && this.healDue(statePath)) {
          const loopState = state;
          void this.controlLoopCommand(agent.name, loop.name, loopState, "heal", []).then(
            healed => { if (healed.status !== loopState.status) log.info("loop.healed", { loopId: loop.name, from: loopState.status, to: healed.status }); },
            error => log.warn("loop.heal.failed", { loopId: loop.name, error: describeError(error) }));
        }
        const entry = state && projectTaskEntry(state, agent.name, loop.name);
        if (entry) for (const task of entry.tasks) {
          const original = (readRecordOrUndefined(state?.workflow)?.tasks as Record<string, unknown>[]).find(value => value.id === task.id);
          const runs: MessagesTypes.ProjectTaskRun[] = [];
          const messageSources = new Map<string, Set<string>>();
          for (const value of [...(Array.isArray(state?.steering) ? state.steering : []), ...(Array.isArray(state?.userRevisions) ? state.userRevisions : [])]) {
            const change = readRecordOrUndefined(value);
            const messageId = textOf(change?.authorizationReference)?.match(/^message:([A-Za-z0-9][A-Za-z0-9_-]*)$/)?.[1];
            const continuationRunId = textOf(change?.continuationRunId);
            if (change?.taskId !== task.id || change.status !== "delivered" || !continuationRunId || !messageId) continue;
            if (!messageSources.has(continuationRunId)) messageSources.set(continuationRunId, new Set());
            messageSources.get(continuationRunId)!.add(messageId);
          }
          const references = new Map<string, { role: "work" | "verification"; agentId: unknown; runId: unknown }>();
          for (const role of ["work", "verification"] as const) {
            const agentId = original?.[role + "AgentId"] ?? state?.[role + "AgentId"];
            const runId = original?.[role + "RunId"];
            if (typeof agentId === "string" && typeof runId === "string") references.set(agentId + "/" + runId, { role, agentId, runId });
          }
          for (const value of Array.isArray(state?.dispatchHistory) ? state.dispatchHistory : []) {
            const item = readRecordOrUndefined(value);
            if (item?.workflowId !== entry.id || item.taskId !== task.id || !["work", "verification"].includes(String(item.role))) continue;
            references.set(String(item.agentId) + "/" + String(item.runId), { role: item.role as "work" | "verification", agentId: item.agentId, runId: item.runId });
          }
          for (const value of Array.isArray(state?.userRevisions) ? state.userRevisions : []) {
            const item = readRecordOrUndefined(value);
            if (item?.taskId !== task.id || typeof item.previousRunId !== "string") continue;
            const agentId = item.agentId ?? original?.workAgentId ?? state?.workAgentId;
            references.set(String(agentId) + "/" + item.previousRunId, { role: "work", agentId, runId: item.previousRunId });
          }
          for (const { role, agentId, runId } of references.values()) {
            if (typeof agentId !== "string" || !MANAGED_ID.test(agentId) || typeof runId !== "string" || !MANAGED_ID.test(runId)) continue;
            const run = await this.cachedRunState(await this.managedPath(agentId, "runs", runId, "state.json"), Infinity).catch(error => { if (isMissingFile(error)) return undefined; throw error; });
            if (!run || run.agentId !== agentId || run.runId !== runId || run.role !== role) continue;
            const binding = readRecordOrUndefined(run.taskBinding);
            if (binding?.workflowId !== entry.id || binding?.taskId !== task.id) continue;
            const receipt = await this.cachedRunState(await this.managedPath(agentId, "runs", runId, "receipt.json"), Infinity).catch(error => { if (isMissingFile(error)) return undefined; throw error; });
            const projected = projectTaskRun(run, receipt, role === "verification" && typeof run.verifiedWorkRunId === "string" ? run.verifiedWorkRunId : undefined);
            // Use the existing managed result reader; a missing/error result is distinct from an empty result.
            let result: MessagesTypes.ProjectTaskRun["result"];
            if (typeof run.resultPath === "string") {
              try {
                const text = await this.readManagedResult(run.resultPath, agentId, runId);
                const summary = resultSummaryLine(text);
                const highlight = resultHighlight(text);
                result = { availability: "recorded", ...(summary ? { summary: truncate(summary, 240) } : {}), ...(highlight ? { highlight: truncate(highlight, 160) } : {}) };
              } catch (error) {
                result = isMissingFile(error) ? { availability: "missing" } : { availability: "error", error: String(error) };
              }
            }
            // The request this run received; only its presence is projected, the text opens from the exact run.
            const requestPath = await this.managedPath(agentId, "runs", runId, "request.md");
            const request = await lstat(requestPath).then(() => ({ availability: "recorded" as const }), error => {
              if (isMissingFile(error)) return { availability: "missing" as const };
              throw error;
            });
            const origin = await humanRequest(run);
            const sourceRunId = role === "verification" ? textOf(run.verifiedWorkRunId) : runId;
            const sourceMessageIds = sourceRunId ? [...messageSources.get(sourceRunId) ?? []] : [];
            runs.push({ ...projected, ...(sourceMessageIds.length ? { sourceMessageIds } : {}),
              ...(origin ? { humanRequest: origin } : {}), ...(result ? { result } : {}), request });
          }
          runs.sort((left, right) => (left.acceptedAt ?? left.startedAt ?? "").localeCompare(right.acceptedAt ?? right.startedAt ?? "") || left.runId.localeCompare(right.runId));
          const workspace = readRecordOrUndefined(readRecordOrUndefined(state?.taskWorkspaces)?.[task.id]);
          const integration = Array.isArray(workspace?.repositories) ? workspace.repositories.flatMap(value => {
            const unit = readRecordOrUndefined(value);
            if (!unit || typeof unit.repositoryRoot !== "string") return [];
            return [{ repository: unit.repositoryRoot, ...(typeof unit.phase === "string" ? { phase: unit.phase } : {}),
              ...(typeof unit.mergeCommit === "string" ? { mergeCommit: unit.mergeCommit } : {}) }];
          }) : undefined;
          Object.assign(task, { runs, ...(integration ? { integration } : {}), commands: projectTaskCommands(state ?? {}, task, runs) });
        }
        // A brief keeps its newest task state, but earlier loops' executions remain in its session history.
        if (entry) {
          const known = latest.get(entry.id);
          const newer = known && (known.updatedAt ?? "") > (entry.updatedAt ?? "") ? known : entry;
          const older = newer === entry ? known : entry;
          const tasks = new Map(newer.tasks.map(task => [task.id, task]));
          for (const old of older?.tasks ?? []) {
            const current = tasks.get(old.id);
            if (!current) { tasks.set(old.id, old); continue; }
            const runs = new Map([...(old.runs ?? []), ...(current.runs ?? [])].map(run => [run.agentId + "/" + run.runId, run]));
            tasks.set(old.id, { ...current, runs: [...runs.values()].sort((a, b) => (a.acceptedAt ?? a.startedAt ?? "").localeCompare(b.acceptedAt ?? b.startedAt ?? "") || a.runId.localeCompare(b.runId)) });
          }
          latest.set(entry.id, { ...newer, tasks: [...tasks.values()] });
        }
      }
    }
    return [...latest.values()].sort((left, right) => (right.createdAt ?? "").localeCompare(left.createdAt ?? "") || left.id.localeCompare(right.id));
  }

  public async conductorQueueCommand(): Promise<ConductorQueueCommand | undefined> {
    const script = join(dirname(this.execPath), "conductor_queue.py");
    try { await lstat(script); } catch (error) { if (isMissingFile(error)) return undefined; throw error; }
    const location = await this.location();
    return { executable: this.pythonCommand, args: [script, "serve", "--project-root", this.projectRoot, "--runtime-home", location.home,
      "--project-id", location.projectId], env: runtimeEnvironment(pluginRuntimeEnvironment(this.developmentRoot)) };
  }

  /** The plugin's team roster (loop.py team-roster). An installed plugin without the command reports "unsupported". */
  public async teamRoster(): Promise<TeamRoster> {
    try { return await this.teamLive({ status: "ok", workers: teamWorkers(await this.teamCommand(["team-roster"])) }); }
    catch (error) { return teamFailure(error); }
  }

  /** Re-reads only what a roster's running latest runs are doing now: run state, provider phase and latest activity. */
  public async teamLive(roster: TeamRoster): Promise<TeamRoster> {
    if (roster.status !== "ok") return roster;
    const enrich = async (worker: TeamWorker): Promise<TeamWorker> => {
      const latest = worker.latestRun;
      if (latest?.status !== "running") return worker;
      const { progressKey: _phase, liveActivity: _activity, ...recorded } = latest;
      try {
        const live = await this.latestRunInfo(worker.agentId, latest.runId);
        const activity = live.status === "running" ? await this.childLatestActivity(worker.agentId, latest.runId) : undefined;
        return { ...worker, latestRun: { ...recorded, status: live.status,
          ...(live.status === "running" && live.progressKey ? { progressKey: live.progressKey } : {}),
          ...(activity ? { liveActivity: activity } : {}) } };
      } catch {
        // A temporarily missing run state leaves the roster's recorded state intact; no activity is guessed.
        return worker;
      }
    };
    const enriched: TeamWorker[] = [];
    for (let index = 0; index < roster.workers.length; index += 4) {
      enriched.push(...await Promise.all(roster.workers.slice(index, index + 4).map(enrich)));
    }
    return { status: "ok", workers: enriched };
  }

  /** One worker's every task and run (loop.py team-history), with each run's trigger and request/report/receipt state. */
  public async teamHistory(agentId: string): Promise<TeamHistory> {
    if (!MANAGED_ID.test(agentId)) return { status: "error", agentId, error: "invalid agent identifier" };
    try { return { status: "ok", agentId, tasks: teamHistoryTasks(await this.teamCommand(["team-history", "--agent", agentId])) }; }
    catch (error) { const failure = teamFailure(error); return failure.status === "unsupported" ? { status: "unsupported", agentId } : { status: "error", agentId, error: failure.status === "error" ? failure.error : "" }; }
  }

  /** The exact run file inside this project's managed records, or undefined when it was never written. */
  public async logRuns(includeAnalysis = false): Promise<LogCatalog> { return listLogRuns((await this.location()).agentsRoot, includeAnalysis); }
  public async runLogs(query: LogQuery): Promise<LogPage> { return readRunLogs((await this.location()).agentsRoot, query); }
  /** The raw lines of one run's timestamped runtime trace and its provider event contents (development test bridge). */
  public async runRecordLines(agentId: string, runId: string): Promise<{ readonly trace: readonly string[]; readonly events: readonly string[] }> {
    if (!MANAGED_ID.test(agentId) || !MANAGED_ID.test(runId)) throw new Error("Invalid run identity");
    const read = async (name: string) => {
      try { return (await readManagedBytes(await this.managedPath(agentId, "runs", runId, name), MAX_EVENTS_BYTES)).toString("utf8").split("\n").filter(line => line.trim()); }
      catch (error) { if (isMissingFile(error)) return []; throw error; }
    };
    return { trace: await read("trace.jsonl"), events: await read("events.jsonl") };
  }

  public async teamRunDocument(agentId: string, runId: string, document: "request" | "result" | "receipt"): Promise<string | undefined> {
    if (!MANAGED_ID.test(agentId) || !MANAGED_ID.test(runId)) return undefined;
    const path = await this.managedPath(agentId, "runs", runId, document === "receipt" ? "receipt.json" : document + ".md");
    try { await lstat(path); return path; } catch (error) { if (isMissingFile(error)) return undefined; throw error; }
  }

  public async requestView(agentId: string, runId: string): Promise<RequestView> {
    if (!MANAGED_ID.test(agentId) || !MANAGED_ID.test(runId)) throw new Error("Invalid request identity");
    const state = await this.cachedRunState(await this.managedPath(agentId, "runs", runId, "state.json"), Infinity);
    if (!state || state.agentId !== agentId || state.runId !== runId) throw new Error("The recorded request is unavailable");
    const original = (await readManagedBytes(await this.managedPath(agentId, "runs", runId, "request.md"), Infinity)).toString("utf8");
    const binding = readRecordOrUndefined(state.taskBinding) ?? readRecordOrUndefined(readRecordOrUndefined(state.dispatchTuple)?.taskBinding) ?? {};
    // Main requests include captured app guidance and automatic engine reports.
    // Reuse history's exact envelope recognition; keep bound task briefs intact.
    const description = textOf(binding.description);
    const presented = state.role === "main" && !description ? historyPresentation(original, "direct", false) : undefined;
    const matches = (value: { state: Record<string, unknown> }) => {
      const workflow = readRecordOrUndefined(value.state.workflow);
      return !!workflow && workflow.id === binding.workflowId && Array.isArray(workflow.tasks)
        && workflow.tasks.some(task => readRecordOrUndefined(task)?.id === binding.taskId);
    };
    let loop = (await this.workerLoops(agentId)).find(matches);
    if (!loop && textOf(binding.workflowId) && textOf(binding.taskId)) {
      const entry = (await this.listProjectTasks()).find(value => value.id === binding.workflowId
        && value.tasks.some(task => task.id === binding.taskId)
        && (!state.parentAgentId || value.mainAgentId === state.parentAgentId));
      if (entry?.workAgentId && entry.workAgentId !== agentId) loop = (await this.workerLoops(entry.workAgentId)).find(matches);
    }
    const history = Array.isArray(loop?.state.dispatchHistory) ? loop.state.dispatchHistory.map(readRecordOrUndefined).filter(Boolean) : [];
    const index = history.findIndex(item => item?.runId === runId && item.agentId === agentId);
    const deliveredRuns = new Set((index >= 0 ? history.slice(0, index + 1) : []).map(item => item?.runId));
    const additions = [
      ...(Array.isArray(loop?.state.userRevisions) ? loop.state.userRevisions : []).map(value => ({ value, kind: "revision" as const })),
      ...(Array.isArray(loop?.state.steering) ? loop.state.steering : []).map(value => ({ value, kind: "addition" as const }))
    ].flatMap<Record<string, unknown> & { kind: "revision" | "addition" }>(({ value, kind }) => {
        const item = readRecordOrUndefined(value);
        if (!item || item.taskId !== binding.taskId || typeof item.message !== "string") return [];
        if (index >= 0 && !deliveredRuns.has(item.continuationRunId)) return [];
        if (index < 0 && typeof state.acceptedAt === "string" && typeof item.createdAt === "string" && item.createdAt > state.acceptedAt) return [];
        return [{ ...item, kind }];
      });
    const changes = additions.map(item => {
      const dispatch = history.find(value => value?.runId === item.continuationRunId && value?.taskId === binding.taskId);
      return { text: String(item.message), kind: item.kind, fields: changeRequestFields(String(item.message)),
      ...(textOf(item.id) ? { id: String(item.id) } : {}),
      ...(textOf(item.continuationRunId) ? { runId: String(item.continuationRunId) } : {}),
      ...(Number.isSafeInteger(dispatch?.requestRevision) ? { requestRevision: Number(dispatch?.requestRevision) } : {}),
      ...(Number.isSafeInteger(item.number) ? { number: Number(item.number) } : {}),
      ...(Number.isSafeInteger(item.baseRequestRevision) ? { baseRevision: Number(item.baseRequestRevision) } : {}),
      ...(textOf(item.createdAt) ? { at: String(item.createdAt) } : {}), ...(textOf(item.status) ? { status: String(item.status) } : {}) };
    });
    return { agentId, runId, title: textOf(binding.title) || runId,
      ...(presented?.submission.backgroundContinuation ? { backgroundContinuation: true } : {}),
      ...(textOf(binding.workflowId) ? { workflowId: String(binding.workflowId) } : {}),
      ...(textOf(binding.taskId) ? { taskId: String(binding.taskId) } : {}),
      fields: requestFields(description || (presented?.text ?? original), textOf(binding.completionCriteria)), changes, original,
      ...(presented ? { humanText: presented.text } : {}),
      metadata: JSON.stringify({ taskBinding: binding, requestHash: state.requestHash, receiptRequestHash: state.receiptRequestHash,
        executionPolicy: state.executionPolicy, humanApprovalPolicy: state.humanApprovalPolicy, workProfile: state.workProfile,
        taskWorkspace: state.taskWorkspace,
        dispatch: history[index], additions }, null, 2) };
  }

  /**
   * Reads a team command's lossless Unicode pages: every page until nextOffset is null, each bound to the first page's
   * revision. A record that changes between pages restarts the read from offset 0 (a few times at most).
   */
  private async teamCommand(command: readonly string[]): Promise<Record<string, unknown>> {
    const location = await this.location();
    for (let attempt = 0; attempt < 3; attempt++) {
      let offset = 0, revision: string | undefined, text = "", restart = false;
      for (;;) {
        const output = await runBoundedProcess(this.pythonCommand, [join(dirname(this.execPath), "loop.py"), command[0]!, "--project-root", this.projectRoot,
          "--runtime-home", location.home, "--project-id", location.projectId, ...command.slice(1), "--offset", String(offset), "--length", String(TEAM_PAGE_LENGTH),
          ...(revision ? ["--revision", revision] : [])], COMMAND_TIMEOUT_MS, MAX_PROCESS_OUTPUT_BYTES, pluginRuntimeEnvironment(this.developmentRoot));
        let page: Record<string, unknown> | undefined;
        try { page = readRecordOrUndefined(JSON.parse(output.stdout)); } catch { page = undefined; }
        const failure = readRecordOrUndefined(page?.error);
        if (failure?.code === "read_revision_changed") { restart = true; break; }
        if (output.exitCode !== 0 || !page || page.kind !== "text-page" || typeof page.text !== "string" || typeof page.revision !== "string") {
          const message = typeof failure?.message === "string" ? failure.message : output.stderr.trim() || `exit code ${output.exitCode}`;
          const unsupported = failure?.code === "invalid_arguments" && /invalid choice: '?team-/.test(message);
          throw Object.assign(new Error(message), { code: unsupported ? "team_unsupported" : typeof failure?.code === "string" ? failure.code : "team_failed" });
        }
        revision ??= page.revision;
        text += page.text;
        if (page.nextOffset === null || page.nextOffset === undefined) break;
        if (typeof page.nextOffset !== "number" || page.nextOffset <= offset) throw Object.assign(new Error("Invalid team page offset"), { code: "team_failed" });
        offset = page.nextOffset;
      }
      if (!restart) return readRecord(JSON.parse(text), command[0]!);
    }
    throw Object.assign(new Error("Team records kept changing while being read"), { code: "team_failed" });
  }

  /**
   * The Human's instruction to a worker. A running loop of this worker receives it as a bound addition at the next
   * safe Work turn (loop steer, recorded as queued then delivered). An idle worker gets a new task in the same session
   * through loop start, reusing its latest loop's model, effort, permissions and parent policy.
   */
  public async sendWorkerCommand(agentId: string, text: string, commandId: string, expected: WorkerCommandTarget = {}): Promise<WorkerCommandResult> {
    if (!MANAGED_ID.test(agentId) || !text.trim() || !/^[A-Za-z0-9-]{8,64}$/.test(commandId)) throw new Error("Invalid worker command");
    const loops = await this.workerLoops(agentId);
    const active = loops.filter(loop => loop.state.status === "active");
    if (active.length > 1) throw Object.assign(new Error("This worker has more than one active task; send from the task instead"), { code: "worker_command_ambiguous" });
    const reference = `control-center:${agentId}:${commandId}`;
    // Rework names an accepted task explicitly; a fresh worker command remains an independent task.
    if (expected.rework) {
      if (expected.loopId || expected.runId) throw new Error("Invalid worker command");
      if (active.length) throw Object.assign(new Error("The worker is running another task; send the rework after it ends"), { code: "worker_rework_busy" });
      const { workflowId, taskId } = expected.rework;
      const origin = loops.filter(loop => {
        const workflow = readRecordOrUndefined(loop.state.workflow);
        return workflow?.id === workflowId && Array.isArray(workflow.tasks) && workflow.tasks.some(task => readRecordOrUndefined(task)?.id === taskId);
      }).sort((left, right) => String(right.state.createdAt ?? "").localeCompare(String(left.state.createdAt ?? "")))[0];
      if (!origin) throw Object.assign(new Error("This task does not belong to the selected worker"), { code: "worker_rework_scope" });
      const task = readRecord((readRecord(origin.state.workflow, "loop workflow").tasks as unknown[]).find(value => readRecordOrUndefined(value)?.id === taskId), "task");
      const runId = textOf(task.workRunId) || textOf(origin.state.latestWorkRunId);
      if (!runId) throw Object.assign(new Error("The task has no ended Work run to revise"), { code: "worker_command_not_ready" });
      if (expected.rework.runId && expected.rework.runId !== runId) throw Object.assign(new Error("The task's latest Work run changed; refresh before revising"), { code: "worker_command_stale" });
      const revised = await this.controlLoopCommand(agentId, origin.id, origin.state, "revise", ["--actor", "human",
        "--authorization-reference", reference, "--decision-evidence", "Human correction of this exact task from the control center",
        "--workflow-id", workflowId, "--task-id", taskId, "--run-id", runId, "--message", text]);
      this.projectTaskCache.deleteWhere(() => true);
      return { mode: "revision", loopId: origin.id, taskId,
        ...(textOf(revised.latestWorkRunId) ? { runId: String(revised.latestWorkRunId) } : {}), rework: { workflowId, taskId } };
    }
    if (active[0]) {
      const { id, state } = active[0];
      const task = readRecord(readRecord(state.execution, "loop execution").taskBinding, "task binding");
      const runId = state.latestWorkRunId;
      if (typeof runId !== "string" || typeof task.taskId !== "string") throw Object.assign(new Error("The running task has no Work run to receive an addition yet"), { code: "worker_command_not_ready" });
      // The target the Human saw must still be current: a different loop or run means the screen is stale.
      if ((expected.loopId && expected.loopId !== id) || (expected.runId && expected.runId !== runId)) {
        throw Object.assign(new Error("The worker's running task changed; reload before sending"), { code: "worker_command_stale" });
      }
      await this.controlLoopCommand(agentId, id, state, "steer", ["--actor", "human", "--authorization-reference", reference,
        "--decision-evidence", "Human instruction from the control center", "--task-id", task.taskId, "--run-id", runId, "--message", text]);
      this.projectTaskCache.deleteWhere(() => true);
      return { mode: "addition", loopId: id, runId, taskId: task.taskId };
    }
    if (expected.loopId || expected.runId) throw Object.assign(new Error("The worker's task already ended; reload before sending"), { code: "worker_command_stale" });
    const latest = loops.sort((left, right) => String(right.state.createdAt ?? "").localeCompare(String(left.state.createdAt ?? "")))[0];
    if (!latest) throw Object.assign(new Error("This worker has no recorded task to take its settings from"), { code: "worker_command_unsupported" });
    return this.startWorkerTask(agentId, latest.state, text, commandId);
  }

  /** New task in the worker's own session, with the model, effort, approval policy and profile of the given loop. */
  private async startWorkerTask(agentId: string, source: Record<string, unknown>, text: string, acceptanceId: string): Promise<WorkerCommandResult> {
    const execution = readRecord(source.execution, "loop execution");
    const models = readRecordOrUndefined(readRecordOrUndefined(execution.agentModels)?.work);
    const permissions = readRecordOrUndefined(readRecordOrUndefined(execution.agentPermissions)?.work);
    const options = [
      ...(typeof models?.model === "string" ? ["--work-model", models.model] : []),
      ...(typeof models?.reasoningEffort === "string" ? ["--work-reasoning-effort", models.reasoningEffort] : []),
      ...(typeof permissions?.humanApprovalPolicy === "string" ? ["--work-execution-mode", permissions.humanApprovalPolicy] : []),
      ...(typeof execution.workProfile === "string" ? ["--work-profile", execution.workProfile] : [])];
    const directory = await mkdtemp(join(tmpdir(), "af-worker-command-"));
    try {
      const request = join(directory, "request.md");
      await writeFile(request, text, { mode: 0o600 });
      const started = await this.controlLoopCommand(agentId, undefined, source, "start", ["--requested-by", "human", "--task-mode", "work",
        "--acceptance-id", acceptanceId, "--request-file", request, "--receipt-recovery", "auto", ...options]);
      this.projectTaskCache.deleteWhere(() => true);
      if (typeof started.loopId !== "string") throw new Error("The new task was not accepted");
      return { mode: "task", loopId: started.loopId };
    } finally { await rm(directory, { recursive: true, force: true }); }
  }

  /** Stop exactly one worker task: the loop records the Human stop first, then cancels its own current child run. */
  public async stopWorkerTask(agentId: string, loopId: string, workflowId: string, taskId: string): Promise<Record<string, unknown>> {
    const loop = (await this.workerLoops(agentId)).find(value => value.id === loopId);
    const workflow = readRecordOrUndefined(loop?.state.workflow);
    if (!loop || workflow?.id !== workflowId || !(Array.isArray(workflow.tasks) && workflow.tasks.some(task => readRecordOrUndefined(task)?.id === taskId))) {
      throw Object.assign(new Error("This task does not belong to the selected worker"), { code: "worker_stop_scope" });
    }
    const result = await this.controlLoopCommand(agentId, loopId, loop.state, "stop-task", ["--actor", "human",
      "--authorization-reference", `control-center:${agentId}:${loopId}:stop`, "--decision-evidence", "Human selected Force stop in the control center",
      "--workflow-id", workflowId, "--task-id", taskId]);
    this.invalidateDeletedHistory();
    return result;
  }

  private async workerLoops(agentId: string): Promise<{ id: string; state: Record<string, unknown> }[]> {
    const directory = await this.managedPath(agentId, "loops").catch(error => { if (isMissingFile(error)) return undefined; throw error; });
    if (!directory) return [];
    const loops: { id: string; state: Record<string, unknown> }[] = [];
    for (const entry of await this.managedDirectoryEntries(directory).catch(error => { if (isMissingFile(error)) return []; throw error; })) {
      if (!entry.isDirectory() || !MANAGED_ID.test(entry.name)) continue;
      const path = await this.managedPath(agentId, "loops", entry.name, "state.json");
      try { loops.push({ id: entry.name, state: readRecord(JSON.parse((await readManagedBytes(path, MAX_RESULT_BYTES)).toString("utf8")), "loop") }); }
      catch (error) { if (!isMissingFile(error)) throw error; }
    }
    return loops;
  }

  /** Whether this loop's heal is due; claims the slot so concurrent observers do not repeat it. */
  private healDue(statePath: string): boolean {
    const now = this.now(), last = this.healAttempts.get(statePath);
    if (last !== undefined && now - last < LOOP_HEAL_INTERVAL_MS) return false;
    this.healAttempts.delete(statePath);
    this.healAttempts.set(statePath, now);
    while (this.healAttempts.size > 512) this.healAttempts.delete(this.healAttempts.keys().next().value!);
    return true;
  }

  /** Run loop.py for a worker with the loop's own parent Main run and policy, verified to lie inside this project's records. */
  private async controlLoopCommand(agentId: string, loopId: string | undefined, state: Record<string, unknown>, command: "steer" | "revise" | "stop-task" | "start" | "handoff" | "heal" | "sweep", extra: readonly string[]): Promise<Record<string, unknown>> {
    const location = await this.location();
    const environment: Record<string, string | undefined> = { ...pluginRuntimeEnvironment(this.developmentRoot) };
    // Only this loop's own parent and policy apply; never ones inherited from the extension host's environment.
    delete environment.AGENT_FACTORY_PARENT_STATE;
    delete environment.AGENT_FACTORY_EXECUTION_POLICY;
    const parentPath = typeof state.parentStatePath === "string" ? state.parentStatePath : "";
    const parts = parentPath.split(sep);
    if (parentPath && parts.at(-3) === "runs" && MANAGED_ID.test(parts.at(-4) ?? "") && MANAGED_ID.test(parts.at(-2) ?? "")
        && parentPath === await this.managedPath(parts.at(-4)!, "runs", parts.at(-2)!, "state.json")) {
      // A Main run whose records are gone cannot be the parent; the loop's own captured policy then applies.
      const parent = await readManagedBytes(parentPath, MAX_RESULT_BYTES).then(bytes => readRecordOrUndefined(JSON.parse(bytes.toString("utf8"))),
        error => { if (isMissingFile(error)) return undefined; throw error; });
      if (parent) environment.AGENT_FACTORY_PARENT_STATE = parentPath;
      if (parent?.executionPolicy) environment.AGENT_FACTORY_EXECUTION_POLICY = JSON.stringify(parent.executionPolicy);
    }
    const policy = readRecordOrUndefined(state.execution)?.executionPolicy;
    if (!environment.AGENT_FACTORY_EXECUTION_POLICY && policy) environment.AGENT_FACTORY_EXECUTION_POLICY = JSON.stringify(policy);
    const output = await runBoundedProcess(this.pythonCommand, [join(dirname(this.execPath), "loop.py"), command,
      "--project-root", this.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId,
      "--work-agent", agentId, ...(loopId ? ["--loop-id", loopId] : []), ...extra], COMMAND_TIMEOUT_MS, MAX_PROCESS_OUTPUT_BYTES, environment);
    let value: Record<string, unknown> | undefined;
    try { value = readRecordOrUndefined(JSON.parse(output.stdout)); } catch { value = undefined; }
    const failure = readRecordOrUndefined(value?.error);
    if (output.exitCode !== 0 || !value || value.kind === "error") {
      throw Object.assign(new Error(typeof failure?.message === "string" ? failure.message : output.stderr.trim() || `exit code ${output.exitCode}`),
        { code: typeof failure?.code === "string" ? failure.code : "worker_control_failed" });
    }
    return value;
  }

  /**
   * The Human moves the current Work task of one loop to a new session on another provider or model. The loop must
   * belong to this worker and not have ended; the plugin stops the current Work run first and records the handoff.
   */
  public async migrateSession(agentId: string, toModel: string, reasoningEffort: string | undefined, reference: string): Promise<{ readonly fromProvider: string; readonly toProvider: string; readonly turns: number; readonly transcriptPath: string }> {
    if (!MANAGED_ID.test(agentId)) throw new Error("Invalid session identity");
    const document = await this.command(["migrate", "--project-root", this.projectRoot, "--agent", agentId, "--to-model", toModel,
      ...(reasoningEffort ? ["--reasoning-effort", reasoningEffort] : []), "--authorization-reference", reference]);
    this.capabilityCache.deleteWhere(key => (JSON.parse(key) as unknown[])[1] === agentId);
    if (document.kind !== "provider-migration" || typeof document.toProvider !== "string" || typeof document.fromProvider !== "string") {
      throw new Error("Invalid provider migration response");
    }
    return { fromProvider: document.fromProvider, toProvider: document.toProvider, turns: Number(document.turns) || 0, transcriptPath: String(document.transcriptPath ?? "") };
  }

  public async handoffWorker(agentId: string, loopId: string, toModel: string, reason: string, reference: string, trigger: "human" | "quota" = "human"): Promise<Record<string, unknown>> {
    if (!MANAGED_ID.test(agentId) || !MANAGED_ID.test(loopId)) throw new Error("Invalid worker identity");
    const loop = (await this.workerLoops(agentId)).find(value => value.id === loopId);
    if (!loop || ["completed", "cancelled"].includes(String(loop.state.status))) {
      throw Object.assign(new Error("This worker has no running or stopped task in that loop"), { code: "worker_handoff_scope" });
    }
    // A new session ID for the receiving side; the earlier session and its records stay unchanged.
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    const toAgent = `work-handoff-${stamp}-${randomUUID().slice(0, 8)}`;
    // A quota stop moves the task on the conductor's own authority (Human decision 2026-10-18, message 73404444).
    const quota = trigger === "quota";
    const result = await this.controlLoopCommand(agentId, loopId, loop.state, "handoff", [
      ...(quota ? ["--actor", "main", "--trigger", "quota"] : ["--actor", "human"]), "--authorization-reference", reference,
      "--decision-evidence", quota ? "The provider's usage limit ran out; automatic provider switch" : "Human selected Provider handoff in the control center",
      "--to-agent", toAgent, "--to-model", toModel, "--reason", reason]);
    this.projectTaskCache.deleteWhere(() => true);
    return readRecordOrUndefined(result.handoff) ?? { toAgentId: toAgent, toModel };
  }

  /** Read-only supervision verdicts of every unfinished loop; --dry-run appends no report. */
  public async superviseProject(): Promise<Record<string, unknown>> {
    const location = await this.location();
    const output = await runBoundedProcess(this.pythonCommand, [join(dirname(this.execPath), "operation_records.py"), "supervise",
      "--project-root", this.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId, "--dry-run"],
    COMMAND_TIMEOUT_MS, MAX_PROCESS_OUTPUT_BYTES, pluginRuntimeEnvironment(this.developmentRoot));
    let value: Record<string, unknown> | undefined;
    try { value = readRecordOrUndefined(JSON.parse(output.stdout)); } catch { value = undefined; }
    const failure = readRecordOrUndefined(value?.error);
    if (output.exitCode !== 0 || !value || value.kind !== "supervision") {
      throw Object.assign(new Error(typeof failure?.message === "string" ? failure.message : output.stderr.trim() || `exit code ${output.exitCode}`),
        { code: typeof failure?.code === "string" ? failure.code : "supervision_failed" });
    }
    return projectSupervision(value);
  }

  /** The tools agents may call, from the bound plugin's generated catalog. */
  public async toolCatalog(): Promise<readonly ToolCatalogEntry[]> {
    return readToolCatalog(pluginRootOf(this.execPath));
  }

  public async teamRooms(): Promise<readonly TeamRoomSummary[]> {
    const script = join(dirname(this.execPath), "messages.py");
    try { await lstat(script); } catch (error) { if (isMissingFile(error)) return []; throw error; }
    const rooms = (await this.pluginCommand("messages.py", ["rooms"])).rooms;
    return (Array.isArray(rooms) ? rooms : []).flatMap(item => {
      const value = readRecordOrUndefined(item);
      const text = (key: "lastAt" | "lastFrom" | "lastKind" | "lastText") => value && typeof value[key] === "string" ? { [key]: value[key] as string } : {};
      const kind = value && ["project", "session"].includes(value.kind as string) ? { kind: value.kind as "project" | "session" } : {};
      return value && typeof value.room === "string" && typeof value.entries === "number"
        ? [{ room: value.room, entries: value.entries, ...kind, ...text("lastAt"), ...text("lastFrom"), ...text("lastKind"), ...text("lastText") }] : [];
    });
  }

  public async teamReservations(room: string): Promise<readonly OwnerMentionsTypes.OwnerReservation[]> {
    const value = await this.pluginCommand("messages.py", ["reservations", "--room", room]);
    return (Array.isArray(value.reservations) ? value.reservations : []).flatMap(item => {
      const entry = readRecordOrUndefined(item);
      return entry && typeof entry.id === "string" && typeof entry.owner === "string" && typeof entry.dueAt === "string" && typeof entry.note === "string"
        ? [{ id: entry.id, owner: entry.owner, dueAt: entry.dueAt, note: entry.note,
          ...(entry.importance === "high" || entry.importance === "normal" || entry.importance === "low" ? { importance: entry.importance } : {}) }] : [];
    });
  }

  public async teamReservationClose(room: string, id: string, status: "fired" | "skipped" | "cancelled"): Promise<void> {
    await this.pluginCommand("messages.py", status === "cancelled" ? ["unreserve", "--room", room, "--id", id, "--actor", "human"]
      : ["reservation-done", "--room", room, "--id", id, "--status", status, "--actor", "human"]);
  }

  public async teamNumbers(room: string, numbers: readonly string[]): Promise<void> {
    await this.pluginCommand("messages.py", ["numbers", "--room", room, "--actor", "human", "--set", ...numbers]);
  }

  public async teamPost(room: string, text: string): Promise<void> {
    await this.pluginCommand("messages.py", ["post", "--room", room, "--message", text, "--actor", "human"]);
  }

  public async teamSend(agentId: string, text: string): Promise<void> {
    await this.pluginCommand("messages.py", ["send", "--to", agentId, "--message", text, "--actor", "human"]);
  }

  public async teamRoom(room: string): Promise<TeamRoomContent> {
    const value = await this.pluginCommand("messages.py", ["room", "--room", room, "--limit", "0"]);
    const members = Array.isArray(value.members) ? value.members.filter((item): item is string => typeof item === "string") : [];
    const entries = (Array.isArray(value.entries) ? value.entries : []).flatMap((item): TeamRoomEntry[] => {
      const entry = readRecordOrUndefined(item), from = readRecordOrUndefined(entry?.from);
      if (!entry || typeof entry.id !== "string" || typeof entry.text !== "string" || !from) return [];
      const text = (key: string, source: Record<string, unknown>) => typeof source[key] === "string" ? { [key]: source[key] as string } : {};
      const list = (key: "mentions" | "paths" | "claimIds" | "sessions") =>
        Array.isArray(entry[key]) ? { [key]: (entry[key] as unknown[]).filter((name): name is string => typeof name === "string") } : {};
      const kind = (ROOM_ENTRY_KINDS as readonly string[]).includes(entry.kind as string) ? entry.kind as TeamRoomEntryKind : "room-post";
      return [{ id: entry.id, kind, text: entry.text,
        from: { ...text("agentId", from), ...text("role", from), ...text("provider", from), ...text("actor", from) },
        ...text("createdAt", entry), ...text("to", entry), ...text("replyTo", entry),
        ...list("mentions"), ...list("paths"), ...list("claimIds"), ...list("sessions") }];
    });
    const profiles: Record<string, TeamMemberProfile> = {};
    for (const [agentId, item] of Object.entries(readRecordOrUndefined(value.profiles) ?? {})) {
      const profile = readRecordOrUndefined(item);
      if (!profile || !MANAGED_ID.test(agentId)) continue;
      const field = (key: keyof TeamMemberProfile) => typeof profile[key] === "string" ? { [key]: profile[key] as string } : {};
      profiles[agentId] = { ...field("role"), ...field("workProfile"), ...field("provider"), ...field("model") };
    }
    // Files the plugin could not read are counted, never silently dropped.
    const unreadable = Number.isSafeInteger(value.unreadable) && Number(value.unreadable) > 0 ? { unreadable: value.unreadable as number } : {};
    const status = Array.isArray(value.status) ? { status: value.status.flatMap(statusRow) } : {};
    return { members, entries, profiles, ...unreadable, ...status };
  }

  /** Run a plugin script whose first argument is its subcommand; a failure reports the script's own error. */
  private async pluginCommand(script: string, command: readonly string[]): Promise<Record<string, unknown>> {
    const location = await this.location();
    // The extension reads as the user, never as an agent run, whatever environment the host inherited.
    const environment = pluginRuntimeEnvironment(this.developmentRoot);
    delete environment.AGENT_FACTORY_PARENT_STATE;
    const output = await runBoundedProcess(this.pythonCommand, [join(dirname(this.execPath), script), ...command.slice(0, 1),
      "--project-root", this.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId, ...command.slice(1)],
    COMMAND_TIMEOUT_MS, MAX_PROCESS_OUTPUT_BYTES, environment);
    let value: Record<string, unknown> | undefined;
    try { value = readRecordOrUndefined(JSON.parse(output.stdout)); } catch { value = undefined; }
    const failure = readRecordOrUndefined(value?.error);
    if (output.exitCode !== 0 || !value || value.kind === "error") {
      const code = typeof failure?.code === "string" ? failure.code : typeof value?.code === "string" ? value.code : "";
      const message = typeof failure?.message === "string" ? failure.message : typeof value?.message === "string" ? value.message : output.stderr.trim() || `exit code ${output.exitCode}`;
      throw Object.assign(new Error(message), { code });
    }
    return value;
  }

  public async projectTaskRecords(workflowId: string, taskId: string): Promise<readonly { name: string; path: string }[]> {
    const entry = (await this.listProjectTasks()).find(value => value.id === workflowId);
    const task = entry?.tasks.find(value => value.id === taskId);
    if (!entry || !task || !entry.workAgentId || !entry.loopId) return [];
    const records = [{ name: "Loop state", path: await this.managedPath(entry.workAgentId, "loops", entry.loopId, "state.json") }];
    for (const run of task.runs ?? []) for (const name of ["request.md", "state.json", "events.jsonl", "result.md", "receipt.json"]) {
      const path = await this.managedPath(run.agentId, "runs", run.runId, name);
      try { await lstat(path); records.push({ name: `${run.role} · ${run.runId} · ${name}`, path }); }
      catch (error) { if (!isMissingFile(error)) throw error; }
    }
    return records;
  }

  /** Resolve the clicked historical run, retaining Main ownership and its captured options. */
  public async performerRun(agentId: string, runId: string): Promise<(ChildAgentSession & { readonly parentAgentId: string }) | undefined> {
    if (![agentId, runId].every(id => MANAGED_ID.test(id))) return undefined;
    const parentAgentId = (await this.latestRunInfo(agentId, runId)).parentAgentId;
    if (typeof parentAgentId !== "string" || !MANAGED_ID.test(parentAgentId)) return undefined;
    const session = await this.childRun(parentAgentId, agentId, runId);
    return session ? { ...session, parentAgentId } : undefined;
  }

  public async childRun(mainAgentId: string, agentId: string, runId: string): Promise<ChildAgentSession | undefined> {
    if (![mainAgentId, agentId, runId].every(id => MANAGED_ID.test(id))) return undefined;
    const captured = await this.latestRunInfo(agentId, runId);
    if (captured.status === "unknown" || captured.parentAgentId !== mainAgentId) return undefined;
    const document = await this.listAgentsDocument();
    const session = Array.isArray(document.agents) && document.agents.find(value => {
      const agent = readRecordOrUndefined(value);
      return agent?.agentId === agentId && (agent.role === "work" || agent.role === "verification");
    });
    const agent = readRecordOrUndefined(session);
    if (!agent) return undefined;
    return { ...captured, agentId, role: agent.role as "work" | "verification" };
  }

  public async sessionConversationId(agentId: string): Promise<string | undefined> {
    const session = await this.managedPath(agentId, "session.json").then(path => this.cachedRunState(path)).catch(error => {
      if (isMissingFile(error)) return undefined;
      throw error;
    });
    const conversationId = readRecordOrUndefined(session)?.conversationId;
    return typeof conversationId === "string" ? conversationId : undefined;
  }

  public async chatSessionIds(primaryAgentId: string): Promise<readonly string[]> {
    if (!MANAGED_ID.test(primaryAgentId)) throw new Error(localize("ui.invalid.main.agent.identifier"));
    const location = await this.location();
    const prefix = primaryAgentId + "-c";
    const internal = (await this.managedDirectoryEntries(location.agentsRoot)).flatMap(entry => {
      const index = entry.isDirectory() && entry.name.startsWith(prefix) ? entry.name.slice(prefix.length) : "";
      return /^[1-9]\d{0,3}$/.test(index) && MANAGED_ID.test(entry.name) ? [[Number(index), entry.name] as const] : [];
    });
    return [primaryAgentId, ...internal.sort((left, right) => left[0] - right[0]).map(([, agentId]) => agentId)];
  }

  public async listChildSessions(mainAgentId: string, runId?: string): Promise<readonly ChildAgentSession[]> {
    if (!MANAGED_ID.test(mainAgentId)) {
      throw new Error(localize("ui.invalid.main.agent.identifier"));
    }
    if (runId !== undefined && !MANAGED_ID.test(runId)) throw new Error(localize("ui.invalid.main.agent.run.identifier"));
    return this.childSessionCache.get(JSON.stringify([mainAgentId, runId ?? ""]), () => this.readChildSessions(mainAgentId, runId));
  }

  private async readChildSessions(mainAgentId: string, runId?: string): Promise<readonly ChildAgentSession[]> {
    const referenced = await this.discoverChildAgents(mainAgentId, runId);
    if (referenced.size === 0) return [];
    const mainSession = await this.managedPath(mainAgentId, "session.json").then(path => this.cachedRunState(path)).catch(error => {
      if (isMissingFile(error)) return undefined;
      throw error;
    });
    const sessions = await Promise.all([...referenced.keys()].map(async agentId => {
      try { return await this.cachedRunState(await this.managedPath(agentId, "session.json")); }
      catch (error) { if (isMissingFile(error)) return undefined; throw error; }
    }));
    // A referenced ID without session.json (deleted, or never created) is usually absent from `list` too. Remember
    // such IDs briefly: falling back to the full list for them re-read every agent about once a second.
    const now = Date.now();
    const missing = [...referenced.keys()].filter((agentId, index) => !sessions[index] && (this.absentSessions.get(agentId) ?? 0) <= now);
    const document = missing.length ? await this.listAgentsDocument() : { agents: sessions.filter(Boolean) };
    if (missing.length && Array.isArray(document.agents)) {
      const listed = new Set(document.agents.map(agent => readRecordOrUndefined(agent)?.agentId));
      for (const agentId of missing) if (!listed.has(agentId)) this.absentSessions.set(agentId, now + ABSENT_SESSION_RECHECK_MS);
      while (this.absentSessions.size > 256) this.absentSessions.delete(this.absentSessions.keys().next().value!);
    }
    if (!Array.isArray(document.agents)) {
      throw new Error(localize("ui.invalid.agent.factory.session.list.response"));
    }
    const agents: ChildAgentSession[] = [];
    const parentModes = new Map<string, TaskMode | undefined>();
    const parentConversations = new Map<string, string | undefined>();
    for (const value of document.agents) {
      const agent = readRecordOrUndefined(value);
      if (
        !agent ||
        typeof agent.agentId !== "string" ||
        !referenced.has(agent.agentId) ||
        (agent.role !== "work" && agent.role !== "verification")
      ) {
        continue;
      }
      const reference = referenced.get(agent.agentId)!;
      const latest = reference.pending
        ? { status: "unknown" }
        : await this.latestRunInfo(agent.agentId, reference.runId);
      // Read-only status commands in later conversation turns are not dispatch authority.
      const parentRunId = latest.parentAgentId === mainAgentId && latest.parentRunId ? latest.parentRunId : reference.parentRunId;
      if (parentRunId && !parentModes.has(parentRunId)) {
        const path = await this.managedPath(mainAgentId, "runs", parentRunId, "state.json");
        try {
          const parent = readRecord(await this.cachedRunState(path), "parent run");
          parentModes.set(parentRunId, TASK_MODES.includes(parent.taskMode as TaskMode) ? parent.taskMode as TaskMode : undefined);
          parentConversations.set(parentRunId, typeof parent.conversationId === "string" ? parent.conversationId : undefined);
        } catch (error) {
          if (!isMissingFile(error)) throw error;
          parentModes.set(parentRunId, undefined);
        }
      }
      agents.push({
        parentAgentId: mainAgentId,
        parentRunId,
        ...(parentRunId && (parentConversations.get(parentRunId) !== undefined || mainSession?.conversationId !== undefined)
          ? { parentConversationId: parentConversations.get(parentRunId),
          currentConversation: parentConversations.get(parentRunId) === mainSession?.conversationId } : {}),
        ...(parentRunId && parentModes.get(parentRunId) ? { taskMode: parentModes.get(parentRunId) } : {}),
        agentId: agent.agentId,
        role: agent.role,
        ...(latest.taskBinding ? { taskBinding: latest.taskBinding } : {}),
        status: latest.status,
        ...(latest.card ? { card: latest.card } : {}),
        ...(latest.provider ? { provider: latest.provider } : {}),
        ...(latest.model ? { model: latest.model } : {}),
        ...(latest.reasoningEffort ? { reasoningEffort: latest.reasoningEffort } : {}),
        ...(latest.workProfile ? { workProfile: latest.workProfile } : {}),
        ...(latest.runId ? { runId: latest.runId } : {}),
        ...(latest.verifiedWorkRunId ? { verifiedWorkRunId: latest.verifiedWorkRunId } : {}),
        ...(latest.startedAt ? { startedAt: latest.startedAt } : {}),
        ...(latest.finishedAt ? { finishedAt: latest.finishedAt } : {}),
        ...(latest.planProgress ? { planProgress: latest.planProgress } : {}),
        ...(latest.activity ? { activity: latest.activity } : {}),
        ...(latest.progressKey ? { progressKey: latest.progressKey } : {}),
        ...(typeof agent.updatedAt === "string" ? { updatedAt: agent.updatedAt } : {}),
        ...(latest.updatedAt ? { runUpdatedAt: latest.updatedAt } : {}),
        ...(latest.dispatchedAt ? { dispatchedAt: latest.dispatchedAt } : {})
      });
    }
    return agents.sort((left, right) => (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""));
  }

  private async discoverChildAgents(mainAgentId: string, runId?: string): Promise<ReadonlyMap<string, ChildAgentReference>> {
    const runsDirectory = await this.managedPath(mainAgentId, "runs");
    const childIds = new Map<string, ChildAgentReference>();
    let runs;
    try {
      runs = (runId ? [{ name: runId, isDirectory: () => true }] : await this.managedDirectoryEntries(runsDirectory))
        .filter((entry) => entry.isDirectory() && MANAGED_ID.test(entry.name) && (runId === undefined || entry.name === runId))
        .sort((left, right) => right.name.localeCompare(left.name));
    } catch (error) {
      if (isMissingFile(error)) return childIds;
      throw error;
    }
    for (const run of runs) {
      const references = await this.discoverRunChildren(mainAgentId, run.name);
      for (const [agentId, reference] of references) if (!childIds.has(agentId)) childIds.set(agentId, reference);
    }
    return childIds;
  }

  private async discoverRunChildren(mainAgentId: string, runName: string): Promise<ReadonlyMap<string, ChildAgentReference>> {
    const childIds = new Map<string, ChildAgentReference>();
      // A missing children directory is common in legacy histories. Check the
      // containing directory signature, so a newly published index is discovered.
      const runDirectory = await this.managedPath(mainAgentId, "runs", runName);
      let runEntries: Dirent[];
      try { runEntries = await this.managedDirectoryEntries(runDirectory); }
      catch (error) { if (isMissingFile(error)) return childIds; throw error; }
      const cachedRun = this.observedChildRuns.get(runDirectory, runEntries);
      if (cachedRun) return cachedRun;
      const hasReferences = runEntries.some(entry => entry.name === "children");
      const referencesPath = hasReferences ? await this.managedPath(mainAgentId, "runs", runName, "children") : undefined;
      const publish = this.observedChildRuns.observe(runDirectory, runEntries,
        referencesPath ? [runDirectory, referencesPath] : [runDirectory]);
      let references: NodeFsTypes.Dirent[] = [];
      try { if (referencesPath) references = await this.managedDirectoryEntries(referencesPath); }
      catch (error) { if (!isMissingFile(error)) throw error; }
      for (const entry of references) {
        if (!entry.isFile() || !entry.name.endsWith(".json") || !MANAGED_ID.test(entry.name)) continue;
        const reference = await this.cachedRunState(await this.managedPath(mainAgentId, "runs", runName, "children", entry.name));
        if (reference && reference.parentAgentId === mainAgentId && reference.parentRunId === runName &&
            typeof reference.agentId === "string" && MANAGED_ID.test(reference.agentId) &&
            typeof reference.runId === "string" && MANAGED_ID.test(reference.runId) && !childIds.has(reference.agentId)) {
          childIds.set(reference.agentId, { agentId: reference.agentId, runId: reference.runId, parentRunId: runName, pending: false });
        }
      }
      // The fresh directory signature also detects a newly created legacy log.
      if (!runEntries.some(entry => entry.name === "events.jsonl")) { publish(childIds); return childIds; }
      const eventsPath = await this.managedPath(mainAgentId, "runs", runName, "events.jsonl");
      let content: string;
      let observedSignature = "";
      const runChildren = new Map<string, ChildAgentReference>();
      try {
        let info = await lstat(eventsPath);
        if (!info.isFile() || info.size > MAX_EVENTS_BYTES) return childIds;
        let signature = `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
        const cached = this.childEventSnapshots.get(eventsPath);
        if (cached?.signature === signature) {
          for (const reference of cached.references) runChildren.set(reference.agentId, { ...reference, parentRunId: runName });
          for (const [agentId, reference] of runChildren) if (!childIds.has(agentId)) childIds.set(agentId, reference);
          publish(childIds);
          return childIds;
        }
        content = "";
        for (let attempt = 0; attempt < 2; attempt += 1) {
          content = (await readManagedBytes(eventsPath, MAX_EVENTS_BYTES)).toString("utf8");
          await this.afterChildEventRead?.(eventsPath);
          const after = await lstat(eventsPath);
          observedSignature = `${after.dev}:${after.ino}:${after.size}:${after.mtimeMs}:${after.ctimeMs}`;
          if (signature === observedSignature) break;
          observedSignature = "";
          if (attempt === 0) {
            info = after;
            if (!info.isFile() || info.size > MAX_EVENTS_BYTES) break;
            signature = `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
          }
        }
        this.childEventSnapshots.delete(eventsPath);
      } catch (error) {
        if (isMissingFile(error)) { this.childEventSnapshots.delete(eventsPath); return childIds; }
        throw error;
      }
      for (const line of content.split("\n")) {
        let event: unknown;
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        const item = readRecordOrUndefined(readRecordOrUndefined(event)?.item);
        if (item?.type !== "command_execution" || typeof item.command !== "string") continue;
        for (const reference of childAgentReferencesFromCommand(item.command, this.execPath, this.projectRoot)) {
          const output = typeof item.aggregated_output === "string" ? item.aggregated_output : item.aggregatedOutput;
          if (reference.pending && typeof output === "string") {
            for (const outputLine of output.split("\n")) {
              try {
                const ack = readRecordOrUndefined(JSON.parse(outputLine));
                if (ack?.kind === "ack" && ack.agentId === reference.agentId && typeof ack.runId === "string" && MANAGED_ID.test(ack.runId)) {
                  reference.runId = ack.runId;
                  reference.pending = false;
                }
              } catch { /* Command output may also contain ordinary log lines. */ }
            }
          }
          reference.parentRunId = runName;
          runChildren.set(reference.agentId, reference);
        }
      }
      if (observedSignature) {
        this.childEventSnapshots.set(eventsPath, {
          signature: observedSignature,
          references: [...runChildren.values()].map(reference => ({ ...reference, parentRunId: undefined }))
        });
      }
      while (this.childEventSnapshots.size > 1_000) this.childEventSnapshots.delete(this.childEventSnapshots.keys().next().value!);
      for (const [agentId, reference] of runChildren) {
        if (!childIds.has(agentId)) childIds.set(agentId, reference);
      }
    publish(childIds);
    return childIds;
  }

  private async managedDirectoryEntries(path: string): Promise<Dirent[]> {
    const before = await lstat(path);
    if (!before.isDirectory() || before.isSymbolicLink()) throw new Error("Unsafe managed directory");
    const signature = `${before.dev}:${before.ino}:${before.mtimeMs}:${before.ctimeMs}`;
    const cached = this.directorySnapshots.get(path);
    if (cached?.signature === signature && this.now() - cached.checkedAt < 10_000) return cached.entries;
    const entries = await readdir(path, { withFileTypes: true });
    const after = await lstat(path);
    this.directorySnapshotEntries -= this.directorySnapshots.get(path)?.entries.length ?? 0;
    this.directorySnapshots.delete(path);
    if (signature === `${after.dev}:${after.ino}:${after.mtimeMs}:${after.ctimeMs}`) {
      this.directorySnapshots.set(path, { signature, entries, checkedAt: this.now() });
      // Bound retained directory entries as well as the number of directories.
      this.directorySnapshotEntries += entries.length;
      while (this.directorySnapshots.size > 1_024 || this.directorySnapshotEntries > 10_000) {
        const oldest = this.directorySnapshots.keys().next().value!;
        this.directorySnapshotEntries -= this.directorySnapshots.get(oldest)!.entries.length;
        this.directorySnapshots.delete(oldest);
      }
    }
    return entries;
  }

  private async cachedRunState(path: string, maxBytes = 256 * 1024): Promise<Record<string, unknown> | undefined> {
    const before = await lstat(path);
    if (!before.isFile() || before.size > maxBytes) {
      this.deleteRunStateSnapshot(path);
      return undefined;
    }
    const signature = `${before.dev}:${before.ino}:${before.size}:${before.mtimeMs}:${before.ctimeMs}`;
    const cached = this.runStateSnapshots.get(path);
    if (cached?.signature === signature) return cached.value;
    const content = await readManagedBytes(path, maxBytes);
    const value = readRecordOrUndefined(JSON.parse(content.toString("utf8")));
    const after = await lstat(path);
    this.deleteRunStateSnapshot(path);
    if (value && signature === `${after.dev}:${after.ino}:${after.size}:${after.mtimeMs}:${after.ctimeMs}`) {
      this.runStateSnapshots.set(path, { signature, value, bytes: content.length });
      this.runStateSnapshotBytes += content.length;
      // A history scan can use four records per run (reference, session,
      // child state, parent state). Bound source bytes separately so larger
      // records cannot consume the old entry-only budget of up to 256 MiB.
      while (this.runStateSnapshots.size > 2_048 || this.runStateSnapshotBytes > 8 * 1024 * 1024) {
        this.deleteRunStateSnapshot(this.runStateSnapshots.keys().next().value!);
      }
    }
    return value;
  }

  private deleteRunStateSnapshot(path: string): void {
    const previous = this.runStateSnapshots.get(path);
    if (previous) this.runStateSnapshotBytes -= previous.bytes;
    this.runStateSnapshots.delete(path);
  }

  /**
   * The newest timeline row of one run, converted exactly as the session view converts its events; undefined when the
   * run has recorded no action yet. A row sits where its action's first event arrived, so the newest row is the action
   * whose first event is latest, shown in its latest phase. Diffs, output and reasoning summaries stay in the session.
   */
  private readonly childProjections = new Map<string, { signature: string; identity: string; bytes: number; cursor: number; progressKey: string; activities: Map<string, { order: number; activity?: TeamActivity }> }>();
  private readonly childProjectionReads = new Map<string, Promise<{ activity?: TeamActivity; progressKey: string }>>();

  private async childLatestActivity(agentId: string, runId: string): Promise<TeamActivity | undefined> {
    try { return (await this.childStatusProjection(agentId, runId)).activity; }
    catch { return undefined; } // Missing or unsafe events never hide the performer.
  }

  private async childProgressKey(agentId: string, runId: string): Promise<string> {
    try { return (await this.childStatusProjection(agentId, runId)).progressKey; }
    catch { return "ui.working"; }
  }

  /** Shared append-only projection: each complete event is processed once, with full replay
   * after replacement/truncation. Native deltas cannot push the latest action out of view. */
  private async childStatusProjection(agentId: string, runId: string): Promise<{ activity?: TeamActivity; progressKey: string }> {
    const path = await this.managedPath(agentId, "runs", runId, "events.jsonl");
    const pending = this.childProjectionReads.get(path);
    if (pending) return pending;
    const read = this.readChildStatusProjection(path);
    this.childProjectionReads.set(path, read);
    try { return await read; }
    finally { if (this.childProjectionReads.get(path) === read) this.childProjectionReads.delete(path); }
  }

  private async readChildStatusProjection(path: string): Promise<{ activity?: TeamActivity; progressKey: string }> {
    const info = await lstat(path);
    if (!info.isFile()) throw new Error(localize("ui.unsafe.agent.factory.file.path.or.size"));
    const identity = `${info.dev}:${info.ino}`;
    const signature = `${identity}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
    const cached = this.childProjections.get(path);
    const reusable = cached && (cached.signature === signature || (cached.identity === identity && info.size > cached.bytes));
    const projection = reusable ? cached : { signature: "", identity, bytes: 0, cursor: 0, progressKey: "ui.working", activities: new Map<string, { order: number; activity?: TeamActivity }>() };
    if (projection.signature !== signature) {
      const page = await this.readEventPage(path, projection.cursor);
      let workingDirectory: unknown;
      try { workingDirectory = (await this.cachedRunState(join(dirname(path), "state.json")))?.workingDirectory; }
      catch (error) { if (!isMissingFile(error)) throw error; }
      const lines = page?.lines || [];
      for (const [index, line] of lines.entries()) {
        let event: Record<string, unknown> | undefined;
        try { event = readRecordOrUndefined(JSON.parse(line)); } catch { continue; }
        if (!event) continue;
        const key = this.childEventProgressKey(event);
        if (key) projection.progressKey = key;
        if (event.type !== "item.started" && event.type !== "item.completed") continue;
        const id = readRecordOrUndefined(event.item)?.id;
        if (typeof id !== "string" || !id) continue;
        const updates = await progressUpdates(line, typeof workingDirectory === "string" ? workingDirectory : this.projectRoot, join(dirname(path), "result.md"), false);
        const update = updates.find(value => value.kind === "activity");
        let activity: TeamActivity | undefined;
        if (update?.kind === "activity") {
          const { kind: _update, id: _id, activityKind, output: _output, diff: _diff, summary: _summary, error: _error, ...fields } = update;
          activity = { ...fields, text: truncate(fields.text, 2000), ...(activityKind ? { kind: activityKind } : {}) };
        }
        projection.activities.set(id, { order: projection.activities.get(id)?.order ?? projection.cursor + index, activity });
      }
      projection.cursor = page?.cursor ?? 0;
      const after = await lstat(path);
      if (`${after.dev}:${after.ino}:${after.size}:${after.mtimeMs}:${after.ctimeMs}` === signature) {
        projection.signature = signature; projection.bytes = info.size;
        this.childProjections.delete(path); this.childProjections.set(path, projection);
        // This is a replayable projection cache, not a limit on accepted events or runs.
        while (this.childProjections.size > 16) this.childProjections.delete(this.childProjections.keys().next().value!);
      } else this.childProjections.delete(path);
    }
    let newest: { order: number; activity?: TeamActivity } | undefined;
    for (const value of projection.activities.values()) if (value.activity && (!newest || value.order > newest.order)) newest = value;
    return { activity: newest?.activity, progressKey: projection.progressKey };
  }

  private childEventProgressKey(event: Record<string, unknown>): string | undefined {
    if (event.type === "turn.started") return "flow.activity.analyzing";
    if (event.type === "thread.started" || event.type === "native.commentary") return "ui.working";
    if (event.type === "turn.completed") return "ui.finalizing.response";
    if (event.type === "native.delta" && event.stream === "final") return "ui.finalizing.response";
    if (event.type !== "item.started" && event.type !== "item.completed") return undefined;
    const item = readRecordOrUndefined(event.item);
    if (!item) return undefined;
    const completed = event.type === "item.completed";
    const failed = item.status === "failed" || item.status === "declined" ||
      (completed && typeof item.exit_code === "number" && item.exit_code !== 0);
    if (item.type === "reasoning") return "flow.activity.reasoning";
    if (item.type === "agent_message") return "ui.finalizing.response";
    if (item.type === "command_execution") return failed ? "ui.checking.command.failure" : completed ? "ui.analyzing.results" : "ui.running.command";
    if (item.type === "mcp_tool_call") return failed || (completed && item.error != null) ? "ui.checking.connected.tool.failure" : completed ? "ui.analyzing.results" : "ui.running.connected.tool";
    if (item.type === "file_change") return completed ? "ui.checking.git.changes" : "ui.applying.git.changes";
    if (item.type === "webSearch" || item.type === "web_search") return completed ? "ui.analyzing.results" : "ui.searching.the.web";
    if (item.type === "contextCompaction") return completed ? "ui.context.compaction.completed" : "ui.context.compaction.started";
    return undefined;
  }

  /** Read-only evidence. A missing/malformed document never prevents status display. */
  private async runCardEvidence(state: Record<string, unknown>, agentId: string, runId: string): Promise<ChildAgentSession["card"]> {
    const card: { result?: MessagesTypes.ProjectTaskRun["result"]; receipt?: MessagesTypes.ProjectTaskRun["receipt"]; verification?: MessagesTypes.ProjectTaskRun["verification"]; error?: string } = {};
    // Do not attach a different run's receipt or result to this card.
    if (state.agentId !== agentId || state.runId !== runId) return undefined;
    try {
      const receipt = await this.cachedRunState(await this.managedPath(agentId, "runs", runId, "receipt.json"), Infinity);
      const projected = projectTaskRun(state, receipt);
      const expectedHash = state.receiptRequestHash ?? state.requestHash;
      if (projected.receipt && typeof expectedHash === "string" && expectedHash) card.receipt = projected.receipt;
      if (projected.verification) card.verification = projected.verification;
    } catch { /* Missing or invalid evidence remains unconfirmed. */ }
    const error = readRecordOrUndefined(state.error);
    if (typeof error?.message === "string") card.error = error.message;
    if (typeof state.resultPath === "string") {
      try {
        const text = await this.readManagedResult(state.resultPath, agentId, runId);
        const summary = resultSummaryLine(text);
        card.result = { availability: "recorded", ...(summary ? { summary } : {}) };
      } catch (error) {
        card.result = { availability: isMissingFile(error) ? "missing" : "error" };
      }
    }
    return Object.keys(card).length ? card : undefined;
  }

  private async latestRunInfo(agentId: string, runId?: string): Promise<{ readonly card?: ChildAgentSession["card"]; readonly provider?: string; readonly updatedAt?: string; readonly status: string; readonly runId?: string; readonly verifiedWorkRunId?: string; readonly parentAgentId?: string; readonly parentRunId?: string; readonly taskBinding?: Record<string, unknown>; readonly model?: string; readonly reasoningEffort?: string; readonly workProfile?: WorkProfile; readonly dispatchedAt?: string; readonly startedAt?: string; readonly finishedAt?: string; readonly planProgress?: PlanProgress; readonly activity?: string; readonly progressKey?: string }> {
    const runsDirectory = await this.managedPath(agentId, "runs");
    try {
      const runs = runId ? [{ name: runId }] : (await this.managedDirectoryEntries(runsDirectory))
        .filter((entry) => entry.isDirectory() && MANAGED_ID.test(entry.name) && (runId === undefined || entry.name === runId))
        .sort((left, right) => right.name.localeCompare(left.name));
      for (const run of runs.slice(0, 100)) {
        const statePath = await this.managedPath(agentId, "runs", run.name, "state.json");
        try {
          // Task descriptions can exceed the ordinary metadata budget. Keep the
          // cache bounded, but preserve full task data for indexing and detail UI.
          const state = await this.cachedRunState(statePath, Infinity);
          if (typeof state?.status === "string" && state.status) {
            const executionOptions = readRecordOrUndefined(state.executionOptions);
            return {
              ...(readRecordOrUndefined(state.taskBinding) ? { taskBinding: readRecordOrUndefined(state.taskBinding) } : {}),
              status: state.status,
              ...(typeof state.provider === "string" ? { provider: state.provider } : {}),
              ...(typeof state.updatedAt === "string" ? { updatedAt: state.updatedAt } : {}),
              ...(["completed", "failed", "cancelled", "needs-human-decision", "runtime-error"].includes(state.status)
                ? { card: await this.runCardEvidence(state, agentId, run.name) } : {}),
              ...(state.status === "running" ? { progressKey: await this.childProgressKey(agentId, run.name) } : {}),
              runId: run.name,
              ...(typeof executionOptions?.model === "string" && executionOptions.model ? { model: executionOptions.model } : {}),
              ...(typeof executionOptions?.reasoningEffort === "string" && executionOptions.reasoningEffort ? { reasoningEffort: executionOptions.reasoningEffort } : {}),
              ...(parseWorkProfile(state.workProfile) ? { workProfile: parseWorkProfile(state.workProfile) } : {}),
              ...(typeof state.acceptedAt === "string" && state.acceptedAt ? { dispatchedAt: state.acceptedAt } : {}),
              ...(typeof state.startedAt === "string" ? { startedAt: state.startedAt } : {}),
              ...(typeof state.finishedAt === "string" ? { finishedAt: state.finishedAt } : {}),
              ...(parsePlanProgress(state.planProgress) ? { planProgress: parsePlanProgress(state.planProgress) } : {}),
              ...(typeof state.activity === "string" && state.activity.trim() ? { activity: state.activity.trim().slice(0, 160) } : {}),
              ...(typeof state.parentAgentId === "string" && MANAGED_ID.test(state.parentAgentId) ? { parentAgentId: state.parentAgentId } : {}),
              ...(typeof state.parentRunId === "string" && MANAGED_ID.test(state.parentRunId) ? { parentRunId: state.parentRunId } : {}),
              ...(typeof state.verifiedWorkRunId === "string" && MANAGED_ID.test(state.verifiedWorkRunId)
                ? { verifiedWorkRunId: state.verifiedWorkRunId }
                : {})
            };
          }
        } catch (error) {
          if (!isMissingFile(error)) continue;
        }
      }
    } catch (error) {
      if (!isMissingFile(error)) throw error;
    }
    return { status: "unknown", ...(runId ? { runId } : {}) };
  }

  private async command(arguments_: readonly string[]): Promise<Record<string, unknown>> {
    const binding = arguments_[0] === "init" ? undefined : await this.location();
    const summary = commandSummary(arguments_);
    const started = Date.now();
    let output: ProcessOutput;
    try {
      output = await this.runRuntimeProcess(
        [...arguments_, ...(binding ? ["--runtime-home", binding.home, "--project-id", binding.projectId] : [])],
        COMMAND_TIMEOUT_MS,
        MAX_PROCESS_OUTPUT_BYTES
      );
    } catch (error) {
      log.error("command.spawn-failed", { ...summary, durationMs: Date.now() - started, error: describeError(error) });
      throw error;
    }
    const durationMs = Date.now() - started;
    // Status polling is frequent; only its failures and slow calls are kept.
    const routine = ["status", "updates"].includes(arguments_[0] ?? "") && output.exitCode === 0 && durationMs < 1_500;
    if (!routine) log[output.exitCode === 0 ? "info" : "warn"]("command.finished", { ...summary, exitCode: output.exitCode, durationMs, stdoutBytes: output.stdout.length,
      stderr: output.exitCode === 0 ? undefined : output.stderr.trim().slice(-600) });
    if (output.exitCode !== 0 && ["submit", "send"].includes(arguments_[0] ?? "") && arguments_.includes("--approval-policy") &&
      /unrecognized arguments|unknown option|no such option/i.test(output.stderr)) {
      throw new Error(localize("ui.the.current.agent.factory.runtime.does.not.support.execution.permission.selection.update.the.plugin.and.try.again"));
    }
    let document: unknown;
    try {
      document = JSON.parse(output.stdout);
    } catch {
      throw new Error(output.stderr.trim() || localize("ui.the.agent.factory.runtime.did.not.return.a.valid.json.response"));
    }
    const record = readRecord(document, "runtime response");
    if (output.exitCode !== 0 || record.kind === "error") {
      const nested = readRecordOrUndefined(record.error);
      const message = typeof nested?.message === "string" ? nested.message : typeof record.message === "string" ? record.message : output.stderr.trim();
      throw Object.assign(new Error(message || localize("ui.the.agent.factory.runtime.command.failed.with.exit.code.0", output.exitCode)), {
        code: typeof nested?.code === "string" ? nested.code : typeof record.code === "string" ? record.code : undefined
      });
    }
    return record;
  }

  private async runRuntimeProcess(
    arguments_: readonly string[],
    timeoutMs: number,
    maxOutputBytes: number
  ): Promise<ProcessOutput> {
    // Every turn uses the host's current CLI selection, including resumed conversations.
    if (codexExecutable() !== "codex" && ["submit", "send", "capabilities", "worktree"].includes(arguments_[0] ?? "") && !arguments_.includes("--codex")) {
      arguments_ = [...arguments_, "--codex", codexExecutable()];
    }
    if (claudeExecutable() !== "claude" && ["submit", "capabilities", "worktree"].includes(arguments_[0] ?? "") && !arguments_.includes("--claude")) {
      arguments_ = [...arguments_, "--claude", claudeExecutable()];
    }
    if (antigravityExecutable() !== "agy" && ["submit", "capabilities", "worktree"].includes(arguments_[0] ?? "") && !arguments_.includes("--agy")) {
      arguments_ = [...arguments_, "--agy", antigravityExecutable()];
    }
    try {
      const info = await lstat(this.execPath);
      if (!info.isFile()) throw new Error(localize("ui.agent.factory.exec.py.is.not.a.regular.file"));
    } catch (error) {
      if (!isMissingFile(error)) throw error;
      await this.refreshExecPath(error);
    }
    try {
      return await runBoundedProcess(this.pythonCommand, [this.execPath, ...arguments_], timeoutMs, maxOutputBytes, await this.connectionEnvironment(arguments_));
    } catch (error) {
      if (!this.rediscoverExecPath || !isMissingFile(error)) throw error;
      await this.refreshExecPath(error);
      return runBoundedProcess(this.pythonCommand, [this.execPath, ...arguments_], timeoutMs, maxOutputBytes, await this.connectionEnvironment(arguments_));
    }
  }

  private async connectionEnvironment(arguments_: readonly string[]): Promise<NodeJS.ProcessEnv> {
    const environment = pluginRuntimeEnvironment(this.developmentRoot, { ...process.env, ...sudoHandoffEnvironment(), ...secretHandoffEnvironment(), ...noteHandoffEnvironment() });
    return ["submit", "send"].includes(arguments_[0] ?? "")
      ? codexConnectionEnvironment(this.pythonCommand, this.execPath, environment)
      : environment;
  }

  private async refreshExecPath(originalError: unknown): Promise<void> {
    if (!this.rediscoverExecPath) throw originalError;
    const previous = this.execPath;
    const refreshed = await this.rediscoverExecPath();
    if (refreshed === previous) throw originalError;
    this.execPath = refreshed;
    this.locationPromise = undefined;
    this.eventSnapshots.clear(); this.eventPositions.clear(); this.childProjections.clear();
    this.contextUsageSnapshots.clear();
  }

  private async readManagedResult(path: string, agentId: string, runId: string): Promise<string> {
    const expectedPath = await this.managedPath(agentId, "runs", runId, "result.md");
    const resolvedPath = resolve(path);
    if (resolvedPath !== expectedPath) {
      throw new Error(localize("ui.the.agent.factory.runtime.returned.a.result.path.outside.the.expected.scope"));
    }
    const info = await lstat(resolvedPath);
    if (!info.isFile() || info.size > MAX_RESULT_BYTES) {
      throw new Error(localize("ui.the.agent.factory.result.file.is.missing.or.exceeds.the.size.limit"));
    }
    return (await readManagedBytes(resolvedPath, MAX_RESULT_BYTES)).toString("utf8");
  }
}

function imageSuffix(mediaType: RuntimeImageInput["mediaType"]): string {
  const suffix = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp" }[mediaType];
  if (!suffix) throw new Error(localize("ui.unsupported.image.format"));
  return suffix;
}
