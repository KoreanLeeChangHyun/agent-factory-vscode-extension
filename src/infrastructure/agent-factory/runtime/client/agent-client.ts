/**
 * The Agent Factory runtime client: one object the host and its windows call for every runtime and plugin operation.
 * It keeps the connection (the runtime binding, the plugin script runs) and the shared caches (`ClientState`); each
 * operation is its feature's function over this client (unit 30, lane 2): conversations, composer, run tracking,
 * children, workflows, workers, team rooms and project tools. Run records are read only through the plugin.
 */
import type { Dirent } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { diagnostics, describeError } from "../../../../common/diagnostics";
import { localize } from "../../../../common/localization";
import type { ExperienceAction, ExperienceInput } from "../../../../common/types/document-context";
import type { DecisionVerdict } from "../../../../common/types/decision";
import type { DocsAuditAction, DocsAuditView } from "../../../../common/types/docs-audit";
import type { OrphanQuestion, ScreenQueueItem } from "../../../../common/types/screen-snapshot";
import {
  DISPATCH_ID,
  TASK_MODES,
  type AccountLimits, type ConversationWorktree, type ExecutionCapabilities, type ExecutionMode, type ExecutionOptions,
  type GoalAction, type NativeGoal, type SavedConversation, type TaskMode, type TaskStopTarget, type WorkUnitBranchChoice,
  type WorkUnitMergePreview, type WorktreeOptions, type WorktreeRepository
} from "../../../../common/types/agent-runtime";
import type { BackgroundJob, BackgroundOutcome } from "../../../../modules/helpers";
import type { HomeRun } from "../../../../protocol/features/control-center";
import type { ProjectTaskEntry, RequestView, TeamActivity, TeamHistory, TeamRoomSummary, TeamRoster, ToolCatalogEntry } from "../../../../protocol/messages";
import { pluginRuntimeEnvironment } from "../../plugin/development-plugin";
import { pluginRootOf } from "../../plugin/plugin-locator";
import { readToolCatalog } from "../../plugin/tool-catalog";
import { antigravityExecutable, claudeExecutable, codexExecutable, defaultPythonCommand, runtimePythonCommand } from "../../providers/setup/process-environment";
import { ScreenClient, type SnapshotMismatch } from "../../screen/screen-client";
import { noteHandoffEnvironment } from "../../../vscode/brokers/note-broker";
import { secretHandoffEnvironment } from "../../../vscode/brokers/secret-broker";
import { sudoHandoffEnvironment } from "../../../vscode/brokers/sudo-broker";
import { codexConnectionEnvironment } from "../codex-connection-host";
import { checkManagedComponents, isMissingFile, readManagedBytes, realProjectRoot } from "../managed-files";
import { type ProcessOutput, expectedRuntimeHome, runBoundedProcess } from "../records/process";
import { MANAGED_ID, readRecord, readRecordOrUndefined } from "../records/records";
import type { ChildAgentSession, ConversationCompaction, ConversationHistory, HandoffStatus, MainAgentSession, MainSessionSummary, RevisionLimitDecision, RunAcceptance, RunResult, RunStatus, RunUpdates, RuntimeImageInput, WorkerCommandResult, WorkerCommandTarget } from "../records/types";
import { listLogRuns, readRunLogs, type LogCatalog, type LogPage, type LogQuery, type RunLogPorts } from "../runs/logs";
import * as children from "./children";
import { ClientState, readAgentList, type Capabilities, type ClientCore, type LatestRunInfo, type RuntimeLocation } from "./client-core";
import * as composer from "./composer";
import type { PreparedComposerDispatch } from "./composer";
import * as controlCenter from "./control-center";
import type { DocsGitAction, DocsGitStatus } from "./control-center";
import * as conversations from "./conversations";
import * as projectTools from "./project-tools";
import { RunRecords } from "./run-records";
import * as tracking from "./run-tracking";
import * as rooms from "./team-rooms";
import type { TeamRoomContent } from "./team-rooms";
import * as workers from "./workers";
import * as workflows from "./workflows";

export type { DocsGitAction, DocsGitStatus } from "./control-center";
export type { PreparedComposerDispatch } from "./composer";
export type { TeamRoomContent } from "./team-rooms";
export {
  TASK_MODES,
  type AccountLimits, type ConversationWorktree, type ExecutionCapabilities, type ExecutionMode, type ExecutionOptions,
  type GoalAction, type NativeGoal, type SavedConversation, type TaskMode, type TaskStopTarget, type WorktreeOptions, type WorktreeRepository
};
export { type ActivityDetails, type ChildAgentSession, type ContextObservation, type ConversationHistory, type HandoffStatus, type MainAgentSession, type MainSessionSummary, type PlanProgress, REVISION_LIMIT_EXTENSION, type RevisionLimitDecision, type RunAcceptance, type RunOutcome, type RunResult, type RunStatus, type RunUpdate, type RunUpdates, type RuntimeImageInput, type WorkerCommandResult, type WorkerCommandTarget } from "../records/types";
export { executionPolicyArguments, expectedRuntimeHome, runBoundedProcess } from "../records/process";
export { commandActionDetails, summarizeToolArguments, toolActivityDetails } from "../runs/events";
export { resultHighlight, resultSummaryLine } from "../../projects/project-tasks";
export { readLoopOutput } from "../records/records";
export { teamHistoryTasks, teamWorkers } from "../../projects/team-presentation";

const log = diagnostics("runtime");
const MAX_PROCESS_OUTPUT_BYTES = Infinity;
const COMMAND_TIMEOUT_MS = 0;

/** Identifiers of a runtime invocation; flag values other than ids are never recorded. */
function commandSummary(arguments_: readonly string[]): Record<string, unknown> {
  const value = (flag: string) => { const index = arguments_.indexOf(flag); return index >= 0 ? arguments_[index + 1] : undefined; };
  return { command: arguments_.slice(0, 2).filter(part => !part.startsWith("--")).join(" "), agentId: value("--agent"), runId: value("--run-id") ?? value("--run"),
    dispatchId: value("--dispatch-id"), flags: arguments_.filter(part => part.startsWith("--")) };
}

export interface AgentRuntimeClient {
  /** This project's runtime storage directory (`<home>/projects/<project-id>`), as the runtime reported it. */
  runtimeRoot?(): Promise<string>;
  experience?(action: ExperienceAction, input: ExperienceInput): Promise<Record<string, unknown>>;
  /** The periodic documents check (`experience.py docs-audit*`, K26): schedule, due, request text and records. */
  docsAudit?(action: DocsAuditAction, payload: Record<string, unknown>): Promise<DocsAuditView>;
  /** Folders whose documents are records rather than current documents (`catalog_documents.py` `recordRoots`, K28). */
  recordRoots?(): Promise<readonly string[]>;
  /** The messages whose requests the plugin finds stalled now (`chat_queue.py requests`, K31). */
  requestStalls?(): Promise<readonly string[]>;
  /** The branch a Work Unit name gets and whether it can be created (`exec.py worktree branch`, K32). */
  workUnitBranch?(repository: string, name: string): Promise<WorkUnitBranchChoice>;
  /** The merge targets and change summary of the conversation's Work Unit (`exec.py worktree merge-preview`, K32). */
  workUnitMergePreview?(agentId: string, target?: string): Promise<WorkUnitMergePreview>;
  syncDocuments?(planId: string, options?: { reconcile?: boolean }): Promise<Record<string, unknown>>;
  testing?(command: string, options?: { profile?: string; session?: string; input?: Record<string, unknown> }): Promise<Record<string, unknown>>;
  /** Git handling of the managed docs/ tree (`exec.py docs-git`); never creates a repository or changes the index. */
  docsGit?(action: DocsGitAction, mode?: "project" | "separate" | "local"): Promise<DocsGitStatus>;
  projectSessions?(): Promise<readonly HomeRun[]>;
  handoff?(agentId: string, action: "status" | "configure" | "ready" | "switch" | "event", payload?: Record<string, unknown>): Promise<HandoffStatus>;
  worktreeRepositories?(): Promise<readonly WorktreeRepository[]>;
  worktree?(agentId: string, action: "status" | "create" | "merge", options?: WorktreeOptions): Promise<ConversationWorktree>;
  conversations?(agentId: string): Promise<readonly SavedConversation[]>;
  /** Fork a conversation at one finished run into a new Main agent; returns the new agent ID. */
  forkConversation?(sourceAgentId: string, runId: string): Promise<string>;
  rewindConversation?(agentId: string, runId: string, editId: string): Promise<{ conversationId: string; startedAt: string; undoneRuns: readonly string[] }>;
  /** Preview or rewind a question's files and conversation (Human 2026-12-08 interview answer 5); `undoRewind` puts it back. */
  rewindCheckpoint?(agentId: string, runId: string, scope: conversations.RewindScope, apply: boolean): Promise<conversations.CheckpointRewind>;
  undoRewind?(agentId: string, rewindId: string, apply: boolean): Promise<conversations.RewindUndo>;
  history?(agentId: string, options?: { before?: string; limit: number; conversationId?: string | null }): Promise<ConversationHistory>;
  /** The message the agent's running answer replies to, with that run's conversation; no message when none runs. */
  runningRequest?(agentId: string): Promise<ConversationHistory>;
  capabilities(agentId?: string, model?: string): Promise<{ readonly submit: ExecutionCapabilities; readonly send: ExecutionCapabilities; readonly executionMode?: "read-only" | "workspace-write" | "danger-full-access" | "bypass";
    /** Whether the provider compacts a conversation in place (`compact-conversation`); absent on older runtimes. */
    readonly compact?: boolean;
    readonly compaction?: import("../../../../common/compaction-capability").CompactionCapability;
    readonly permissions?: import("../../../../common/permission-modes").PermissionCapability;
    readonly permissionMode?: import("../../../../common/permission-modes").PermissionMode }>;
  submit(agentId: string, message: string, execution: ExecutionOptions, images?: readonly RuntimeImageInput[]): Promise<RunAcceptance>;
  send(agentId: string, message: string, execution: ExecutionOptions, images?: readonly RuntimeImageInput[]): Promise<RunAcceptance>;
  status(agentId: string, runId: string): Promise<RunStatus>;
  runExecution?(agentId: string, runId: string): Promise<{ readonly model?: string; readonly reasoningEffort?: string }>;
  /** A run's last recorded context usage (its state's contextUsage); undefined when the run recorded none. */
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
  /** Answers one open approval or plan request (design-main-chat 26.4); optional for test doubles and older hosts. */
  /** A side question (`/btw`) or recap (`/recap`) answered without tools and outside the conversation (`exec.py side-question`). */
  sideQuestion?(agentId: string, question: string | undefined, recap: boolean): Promise<Record<string, unknown>>;
  /** The conversation's tokens and cost by answer, by helper and in total (`exec.py conversation-usage`, design-main-chat 32.4). */
  conversationUsage?(agentId: string): Promise<Record<string, unknown>>;
  respondPermission?(agentId: string, runId: string, requestId: string, decision: string, message?: string,
    answers?: Readonly<Record<string, readonly string[]>>): Promise<void>;
  latestRunInfo?(agentId: string, runId?: string): Promise<{ readonly parentAgentId?: string; readonly parentRunId?: string }>;
  activeRun(agentId: string): Promise<RunAcceptance | undefined>;
  /** The agent's open decision as the plugin judges it (unit E2); undefined when the next message answers none. */
  pendingDecision?(agentId: string): Promise<DecisionVerdict | undefined>;
  goal(agentId: string, action: GoalAction): Promise<{ readonly goal?: NativeGoal | null; readonly accepted?: RunAcceptance; readonly error?: string }>;
  resetConversation(agentId: string): Promise<{ readonly conversationId: string; readonly startedAt: string }>;
  /** Compacts an idle session's conversation now; it keeps its provider session and the gist of the conversation. */
  compactConversation?(agentId: string, instructions?: string): Promise<ConversationCompaction>;
  /** The context usage a session's last compaction left, with when it was compacted. */
  compactedContext?(agentId: string): Promise<{ readonly usedTokens: number; readonly contextWindowTokens?: number; readonly compactedAt: string } | undefined>;
  listSessions(): Promise<readonly MainAgentSession[]>;
  /** Every Main session's summary for the Agent sidebar (`screen.py sessions`); undefined when the plugin predates it. */
  sessionSummaries?(): Promise<readonly MainSessionSummary[] | undefined>;
  childRun?(mainAgentId: string, agentId: string, runId: string): Promise<ChildAgentSession | undefined>;
  /** The performer session of an exact run, found through the owner that recorded it. */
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
  /** Starts a failed task of this Main conversation again (`loop.py restart`, `canRestart`, helper-ux HP L17). */
  restartWorkflow?(mainAgentId: string, workAgentId: string, loopId: string): Promise<Record<string, unknown>>;
  /** Task questions no chat can answer (project snapshot `orphanQuestions`, helper-ux HP L4) and ending one's wait. */
  orphanQuestions?(): Promise<readonly OrphanQuestion[]>;
  closeOrphanQuestion?(workAgentId: string, loopId: string): Promise<Record<string, unknown>>;
  /** The project snapshot lacks a part this extension needs even from its own plugin (helper-ux HP L2). */
  screenMismatch?(): SnapshotMismatch | undefined;
  decideRevisionLimit?(mainAgentId: string, workAgentId: string, loopId: string, decision: RevisionLimitDecision): Promise<Record<string, unknown>>;
  answerWorkflow?(mainAgentId: string, workAgentId: string, loopId: string, decisionId: string, questionHash: string, answer: string): Promise<Record<string, unknown>>;
  reviewHelperWorkspace?(mainAgentId: string, workAgentId: string, loopId: string, action: "merge" | "discard"): Promise<Record<string, unknown>>;
  advanceWorkflows?(mainAgentId: string, agents: readonly ChildAgentSession[], drive?: boolean): Promise<readonly Record<string, unknown>[]>;
  logRuns?(includeAnalysis?: boolean): Promise<LogCatalog>;
  runLogs?(query: LogQuery): Promise<LogPage>;
  runRecordLines?(agentId: string, runId: string): Promise<{ readonly trace: readonly string[]; readonly events: readonly string[] }>;
  listProjectTasks?(): Promise<readonly ProjectTaskEntry[]>;
  /** The agent's inputs the queue ledger lists (agent snapshot `queue`, unit E11). */
  queueView?(agentId: string): Promise<readonly ScreenQueueItem[]>;
  /** The last outcome of each plugin background job (project snapshot `background`, unit P12). */
  backgroundState?(): Promise<Readonly<Record<string, { readonly lastRunAt?: string; readonly finishedAt?: string }>>>;
  /** Runs one of the plugin's background jobs (`background.py`, unit P12): loop heal and sweep, reports, reservations. */
  backgroundJob?(job: BackgroundJob): Promise<BackgroundOutcome>;
  /** Every owner's helper numbers (owner → helper → number) from the plugin's project snapshot `helpers` (unit E7). */
  helperNumbers?(helpers?: readonly string[]): Promise<Readonly<Record<string, Readonly<Record<string, number>>>>>;
  applyWorkerCommand?(agentId: string, text: string, commandId: string, expected?: WorkerCommandTarget): Promise<WorkerCommandResult>;
  stopWorkerTask?(agentId: string, loopId: string, workflowId: string, taskId: string): Promise<Record<string, unknown>>;
  handoffWorker?(agentId: string, loopId: string, toModel: string, reason: string, reference: string, trigger?: "human" | "quota"): Promise<Record<string, unknown>>;
  settingsCommand?(args: readonly string[]): Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }>;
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
  teamHistory?(agentId: string): Promise<TeamHistory>;
  teamRunDocument?(agentId: string, runId: string, document: "request" | "result" | "receipt"): Promise<string | undefined>;
  requestView?(agentId: string, runId: string): Promise<RequestView>;
  /** The project's team rooms (messages.py rooms); empty when the installed plugin has no team messages. */
  teamRooms?(): Promise<readonly TeamRoomSummary[]>;
  /** The project's versioned artifacts (`artifact.py`, design-main-chat 33), run as the user. */
  artifacts?(arguments_: readonly string[]): Promise<Record<string, unknown>>;
  /** One team room's members and entries, read for display (messages.py room). */
  teamRoom?(room: string): Promise<TeamRoomContent>;
  /** A session's one-to-one conversations with Main sessions of other chats (messages.py dms). */
  teamDirects?(agentId: string): Promise<rooms.TeamDirects>;
  /** A session's one-to-one conversation with another session (messages.py dm). */
  teamDirect?(agentId: string, other: string): Promise<TeamRoomContent>;
  /** The Human's `@S003` message from one owner to another (messages.py mention). */
  teamMention?(agentId: string, to: string, text: string, messageId: string): Promise<Record<string, unknown>>;

  toolCatalog?(): Promise<readonly ToolCatalogEntry[]>;
}

/** How long after a folder's last change its listing is trusted while the folder's signature is unchanged (2 s covers
 * the coarsest modification time steps of common file systems). */
const STABLE_DIRECTORY_MS = 2_000;

export class AgentFactoryClient implements AgentRuntimeClient, ClientCore {
  /** The connection's caches and observations every feature shares. */
  public readonly state = new ClientState(() => this.now(), () => ({ execPath: this.execPath, projectRoot: this.projectRoot }));
  /** Screen snapshot reads (refactoring unit E4); the ports are called when used, so tests can replace them. */
  public readonly screen = new ScreenClient({ run: args => this.pluginProcess("screen.py", args), root: () => this.screenRoot() }, () => this.now());
  /** Run and session projections (`screen.py runs`, unit 30 lane 2). */
  public readonly runRecords = new RunRecords({ run: args => this.pluginProcess("screen.py", args), revision: agentId => this.screen.agentRevision(agentId) }, () => this.now());
  /** The run log catalog and pages (`screen.py log-*`, unit 30 lane 1). */
  private readonly runLogPorts: RunLogPorts = { run: args => this.pluginProcess("screen.py", args) };

  public constructor(
    public execPath: string,
    public readonly projectRoot: string,
    private readonly initialPythonCommand = defaultPythonCommand(),
    public readonly codexHome = process.env.CODEX_HOME ?? join(homedir(), ".codex"),
    private readonly rediscoverExecPath?: () => Promise<string>,
    public readonly now = Date.now,
    public readonly developmentRoot?: string
  ) {}

  public get pythonCommand(): string {
    return runtimePythonCommand(this.initialPythonCommand);
  }

  /** Plugin commands and an agent's ledger inputs: the queue ledger (E11, `chat-queue`) and settings (E5, `composer-settings`). */
  public queueCommand(args: readonly string[]) { return this.pluginProcess("chat_queue.py", args); }
  public queueView(agentId: string): Promise<readonly ScreenQueueItem[]> { return this.screen.queue(agentId); }
  public settingsCommand(args: readonly string[]) { return this.pluginProcess("settings.py", args); }

  // Conversations and sessions (conversations.ts).
  public goal(agentId: string, action: GoalAction) { return conversations.goal(this, agentId, action); }
  public handoff(agentId: string, action: "status" | "configure" | "ready" | "switch" | "event", payload?: Record<string, unknown>): Promise<HandoffStatus> { return conversations.handoff(this, agentId, action, payload); }
  public worktreeRepositories(): Promise<readonly WorktreeRepository[]> { return conversations.worktreeRepositories(this); }
  public worktree(agentId: string, action: "status" | "create" | "merge", options: WorktreeOptions = {}): Promise<ConversationWorktree> { return conversations.worktree(this, agentId, action, options); }
  public resetConversation(agentId: string) { return conversations.resetConversation(this, agentId); }
  public compactConversation(agentId: string, instructions?: string): Promise<ConversationCompaction> { return conversations.compactConversation(this, agentId, instructions); }
  public compactedContext(agentId: string) { return conversations.compactedContext(this, agentId); }
  public conversations(agentId: string): Promise<readonly SavedConversation[]> { return conversations.conversations(this, agentId); }
  public rewindConversation(agentId: string, runId: string, editId: string) { return conversations.rewindConversation(this, agentId, runId, editId); }
  public forkConversation(sourceAgentId: string, runId: string): Promise<string> { return conversations.forkConversation(this, sourceAgentId, runId); }
  public rewindCheckpoint(agentId: string, runId: string, scope: conversations.RewindScope, apply: boolean) { return conversations.rewindCheckpoint(this, agentId, runId, scope, apply); }
  public undoRewind(agentId: string, rewindId: string, apply: boolean) { return conversations.undoRewind(this, agentId, rewindId, apply); }
  public history(agentId: string, options?: { before?: string; limit: number; conversationId?: string | null }, depth = 0): Promise<ConversationHistory> { return conversations.history(this, agentId, options, depth); }
  public runningRequest(agentId: string): Promise<ConversationHistory> { return conversations.runningRequest(this, agentId); }
  public sessionConversationId(agentId: string): Promise<string | undefined> { return conversations.sessionConversationId(this, agentId); }
  public chatSessionIds(primaryAgentId: string): Promise<readonly string[]> { return conversations.chatSessionIds(this, primaryAgentId); }
  public projectSessions(): Promise<readonly HomeRun[]> { return conversations.projectSessions(this); }
  public listSessions(): Promise<readonly MainAgentSession[]> { return conversations.listSessions(this); }
  public sessionSummaries(): Promise<readonly MainSessionSummary[] | undefined> { return conversations.sessionSummaries(this); }
  /**
   * Every agent's session (`exec.py list`). The plugin names the list's revision and the files whose identity holds it:
   * while they are unchanged the last list is kept without a process; once some differ only the changed agents' records
   * are read and replace theirs (`readAgentList`). The kept list outlives this client: the next client of the same
   * plugin and project continues from it. Callers within a second share one read.
   */
  public listAgentsDocument(): Promise<Record<string, unknown>> {
    return this.state.agentListCache.get(this.projectRoot, async () => {
      const { document, kept } = await readAgentList(options => this.command(["list", "--project-root", this.projectRoot, ...options]), this.state.agentList);
      this.state.agentList = kept;
      return document;
    });
  }

  // The composer: capabilities and sending (composer.ts).
  public capabilities(agentId?: string, model?: string): Promise<Capabilities> { return composer.capabilities(this, agentId, model); }
  public checkedExecution(command: "submit" | "send", execution: ExecutionOptions, agentId?: string, hasImages = false): Promise<string[]> { return composer.checkedExecution(this, command, execution, agentId, hasImages); }
  public submit(agentId: string, message: string, execution: ExecutionOptions, images: readonly RuntimeImageInput[] = []): Promise<RunAcceptance> { return composer.submit(this, agentId, message, execution, images); }
  public send(agentId: string, message: string, execution: ExecutionOptions, images: readonly RuntimeImageInput[] = []): Promise<RunAcceptance> { return composer.send(this, agentId, message, execution, images); }
  public prepareComposerDispatch(method: "submit" | "send", agentId: string, message: string, execution: ExecutionOptions, images: readonly RuntimeImageInput[] = []): Promise<PreparedComposerDispatch> { return composer.prepareComposerDispatch(this, method, agentId, message, execution, images); }
  public dispatchPreparedComposer(prepared: PreparedComposerDispatch): Promise<RunAcceptance> { return composer.dispatchPreparedComposer(this, prepared); }
  public inputCommand(arguments_: string[], message: string, images: readonly RuntimeImageInput[]) { return composer.inputCommand(this, arguments_, message, images); }
  public rawInputCommand(arguments_: string[], message: string, images: readonly RuntimeImageInput[]) { return composer.rawInputCommand(this, arguments_, message, images); }

  // Following a run (run-tracking.ts).
  public async status(agentId: string, runId: string): Promise<RunStatus> {
    return this.state.statusCache.get(JSON.stringify([agentId, runId]), () => tracking.readStatus(this, agentId, runId));
  }
  public runExecution(agentId: string, runId: string) { return tracking.runExecution(this, agentId, runId); }
  public runContext(agentId: string, runId: string) { return tracking.runContext(this, agentId, runId); }
  public messageAcceptances(ids: readonly string[], mainAgentId?: string): Promise<Record<string, RunAcceptance>> { return tracking.messageAcceptances(this, ids, mainAgentId); }
  public reportRuns(parentRunIds: readonly string[], mainAgentId: string): Promise<Record<string, RunAcceptance>> { return tracking.reportRuns(this, parentRunIds, mainAgentId); }
  public updates(agentId: string, runId: string, cursor: number): Promise<RunUpdates> { return tracking.updates(this, agentId, runId, cursor); }
  public result(agentId: string, runId: string): Promise<RunResult> { return tracking.result(this, agentId, runId); }
  /** The raw lines of one run's timestamped runtime trace and its provider event contents (development test bridge). */
  public runRecordLines(agentId: string, runId: string) { return tracking.runRecordLines(this, agentId, runId); }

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

  public async activeRun(agentId: string): Promise<RunAcceptance | undefined> {
    if (!MANAGED_ID.test(agentId)) throw new Error(localize("ui.invalid.agent.factory.managed.path"));
    const active = await this.screen.activeRun(agentId);
    return active && MANAGED_ID.test(active.runId) ? { agentId, ...active } : undefined;
  }

  /**
   * The agent's open decision from the plugin's agent screen snapshot (`openDecision`, refactoring unit E2): the plugin
   * judges whether a decision is still open (no later run, same conversation) and whether one click may approve it.
   */
  public async pendingDecision(agentId: string): Promise<DecisionVerdict | undefined> {
    if (!MANAGED_ID.test(agentId)) throw new Error("Invalid decision binding.");
    return this.screen.decision(agentId);
  }

  /** The Human's decision on one open approval or plan request of a run (`exec.py permission`, design-main-chat 26.4). */
  public async respondPermission(agentId: string, runId: string, requestId: string, decision: string, message?: string,
    answers?: Readonly<Record<string, readonly string[]>>): Promise<void> {
    await this.command(["permission", "--project-root", this.projectRoot, "--agent", agentId, "--run-id", runId, "--request-id", requestId,
      "--decision", decision, ...(message ? ["--message", message] : []), ...(answers ? ["--answers", JSON.stringify(answers)] : [])]);
  }

  /** One file's hunks, or the Human's accept or revert of the file or one hunk of a run's change (`exec.py changes`, design 29.6). */
  public async runChangeReview(agentId: string, runId: string, path: string, review?: { readonly decision: "accept" | "revert"; readonly hunk?: number }): Promise<Record<string, unknown>> {
    if (!MANAGED_ID.test(agentId) || !MANAGED_ID.test(runId)) throw new Error("Invalid run binding.");
    return await this.command(["changes", "--project-root", this.projectRoot, "--agent", agentId, "--run-id", runId, "--path", path,
      ...(review ? ["--review", review.decision, ...(review.hunk === undefined ? [] : ["--hunk", String(review.hunk)])] : ["--hunks"])]);
  }

  /** The files one run changed and their lines, or one file's content before or after it (`exec.py changes`, design 29.3). */
  public async runChanges(agentId: string, runId: string, file?: { readonly path: string; readonly side: "before" | "after" }): Promise<Record<string, unknown>> {
    if (!MANAGED_ID.test(agentId) || !MANAGED_ID.test(runId)) throw new Error("Invalid run binding.");
    return await this.command(["changes", "--project-root", this.projectRoot, "--agent", agentId, "--run-id", runId,
      ...(file ? ["--path", file.path, "--side", file.side] : [])]);
  }

  /** The provider's Skills, MCP servers and hooks for `/skills`, `/mcp` and `/hooks` (design-main-chat 30); `toggle` switches one server in its own file. */
  public async providerExtensions(binding: { readonly agentId?: string; readonly model?: string }, options: { readonly check?: boolean; readonly server?: string; readonly enabled?: boolean } = {}): Promise<Record<string, unknown>> {
    if (binding.agentId !== undefined && !MANAGED_ID.test(binding.agentId)) throw new Error("Invalid agent binding.");
    // The chat's agent names its provider and worktree; a chat without one yet goes by its model.
    const chat = binding.agentId ? ["--agent", binding.agentId] : [];
    if (!binding.agentId && binding.model) chat.push("--model", binding.model);
    return await this.command(["extensions", "--project-root", this.projectRoot, ...chat,
      ...(options.check ? ["--check"] : []), ...(options.server ? ["--mcp-server", options.server] : []),
      ...(typeof options.enabled === "boolean" ? ["--enabled", String(options.enabled)] : [])]);
  }

  /** A side question or a one-line recap of the conversation (`exec.py side-question`, design-main-chat 31.3, 31.4). */
  public async sideQuestion(agentId: string, question: string | undefined, recap: boolean): Promise<Record<string, unknown>> {
    if (!MANAGED_ID.test(agentId)) throw new Error("Invalid side question binding.");
    return await this.command(["side-question", "--project-root", this.projectRoot, "--agent", agentId, ...(recap ? ["--recap"] : ["--question", question ?? ""])]);
  }

  public async conversationUsage(agentId: string): Promise<Record<string, unknown>> {
    if (!MANAGED_ID.test(agentId)) throw new Error("Invalid conversation usage binding.");
    return await this.command(["conversation-usage", "--project-root", this.projectRoot, "--agent", agentId]);
  }

  public async cancel(agentId: string, runId: string): Promise<void> {
    await this.command(["cancel", "--project-root", this.projectRoot, "--agent", agentId, "--run-id", runId]);
  }

  // Child sessions and their runs (children.ts).
  public async listChildSessions(mainAgentId: string, runId?: string): Promise<readonly ChildAgentSession[]> {
    if (!MANAGED_ID.test(mainAgentId)) throw new Error(localize("ui.invalid.main.agent.identifier"));
    if (runId !== undefined && !MANAGED_ID.test(runId)) throw new Error(localize("ui.invalid.main.agent.run.identifier"));
    return this.state.childSessionCache.get(JSON.stringify([mainAgentId, runId ?? ""]), () => children.readChildSessions(this, mainAgentId, runId));
  }
  public performerRun(agentId: string, runId: string) { return children.performerRun(this, agentId, runId); }
  public childRun(mainAgentId: string, agentId: string, runId: string): Promise<ChildAgentSession | undefined> { return children.childRun(this, mainAgentId, agentId, runId); }
  public latestRunInfo(agentId: string, runId?: string): Promise<LatestRunInfo> { return children.latestRunInfo(this, agentId, runId); }
  public childLatestActivity(agentId: string, runId: string): Promise<TeamActivity | undefined> { return children.childLatestActivity(this, agentId, runId); }
  public discoverChildAgents(mainAgentId: string, runId?: string) { return children.discoverChildAgents(this, mainAgentId, runId); }
  public discoverRunChildren(mainAgentId: string, runName: string) { return children.discoverRunChildren(this, mainAgentId, runName); }

  // Task workflows, the task list and deletions (workflows.ts).
  public stopTask(mainAgentId: string, target: TaskStopTarget) { return workflows.stopTask(this, mainAgentId, target); }
  public closeWorkflow(mainAgentId: string, workAgentId: string, loopId: string) { return workflows.closeWorkflow(this, mainAgentId, workAgentId, loopId); }
  public restartWorkflow(mainAgentId: string, workAgentId: string, loopId: string) { return workflows.restartWorkflow(this, mainAgentId, workAgentId, loopId); }
  public orphanQuestions(): Promise<readonly OrphanQuestion[]> { return this.screen.orphanQuestions(); }
  public closeOrphanQuestion(workAgentId: string, loopId: string) { return workflows.closeOrphanQuestion(this, workAgentId, loopId); }
  public screenMismatch(): SnapshotMismatch | undefined { return this.screen.mismatch("project"); }
  public decideRevisionLimit(mainAgentId: string, workAgentId: string, loopId: string, decision: RevisionLimitDecision) { return workflows.decideRevisionLimit(this, mainAgentId, workAgentId, loopId, decision); }
  public answerWorkflow(mainAgentId: string, workAgentId: string, loopId: string, decisionId: string, questionHash: string, answer: string) { return workflows.answerWorkflow(this, mainAgentId, workAgentId, loopId, decisionId, questionHash, answer); }
  public reviewHelperWorkspace(mainAgentId: string, workAgentId: string, loopId: string, action: "merge" | "discard") { return workflows.reviewHelperWorkspace(this, mainAgentId, workAgentId, loopId, action); }
  public advanceWorkflows(mainAgentId: string, agents: readonly ChildAgentSession[], drive = true) { return workflows.advanceWorkflows(this, mainAgentId, agents, drive); }
  public refreshWorkflows(mainAgentId: string, agents: readonly ChildAgentSession[], drive: boolean, fullScan = false) { return workflows.refreshWorkflows(this, mainAgentId, agents, drive, fullScan); }
  public listProjectTasks(): Promise<readonly ProjectTaskEntry[]> {
    return this.state.projectTaskCache.get("project", () => this.readProjectTasks());
  }
  public readProjectTasks(): Promise<readonly ProjectTaskEntry[]> { return workflows.readProjectTasks(this); }
  public projectTaskRecords(workflowId: string, taskId: string) { return workflows.projectTaskRecords(this, workflowId, taskId); }
  public backgroundJob(job: BackgroundJob): Promise<BackgroundOutcome> { return workflows.backgroundJob(this, job); }
  public deleteTask(mainAgentId: string, workflowId: string, taskId: string) { return workflows.deleteTask(this, mainAgentId, workflowId, taskId); }
  public previewAgentDeletion(agentId: string) { return workflows.previewAgentDeletion(this, agentId); }
  public deleteAgent(agentId: string, options: { readonly withTasks?: boolean } = {}) { return workflows.deleteAgent(this, agentId, options); }
  /**
   * Every owner's helper numbers from the plugin's project snapshot (`helpers`, unit P12). The snapshot as last published
   * is read without a process; when a helper asked for has no number there yet (a loop started since), the plugin
   * publishes the project snapshot first.
   */
  public async helperNumbers(helpers: readonly string[] = []): Promise<Readonly<Record<string, Readonly<Record<string, number>>>>> {
    return this.screen.helperNumbers(helpers);
  }
  public async backgroundState(): Promise<Readonly<Record<string, { readonly lastRunAt?: string; readonly finishedAt?: string }>>> {
    return this.screen.background();
  }

  // Workers (workers.ts).
  public teamRoster(): Promise<TeamRoster> { return workers.teamRoster(this); }
  public teamLive(roster: TeamRoster): Promise<TeamRoster> { return workers.teamLive(this, roster); }
  public teamHistory(agentId: string): Promise<TeamHistory> { return workers.teamHistory(this, agentId); }
  public teamRunDocument(agentId: string, runId: string, document: "request" | "result" | "receipt") { return workers.teamRunDocument(this, agentId, runId, document); }
  public requestView(agentId: string, runId: string): Promise<RequestView> { return workers.requestView(this, agentId, runId); }
  public teamCommand(command: readonly string[]): Promise<Record<string, unknown>> { return workers.teamCommand(this, command); }
  public applyWorkerCommand(agentId: string, text: string, commandId: string, expected: WorkerCommandTarget = {}): Promise<WorkerCommandResult> { return workers.applyWorkerCommand(this, agentId, text, commandId, expected); }
  public stopWorkerTask(agentId: string, loopId: string, workflowId: string, taskId: string) { return workers.stopWorkerTask(this, agentId, loopId, workflowId, taskId); }
  public handoffWorker(agentId: string, loopId: string, toModel: string, reason: string, reference: string, trigger: "human" | "quota" = "human") { return workers.handoffWorker(this, agentId, loopId, toModel, reason, reference, trigger); }
  public migrateSession(agentId: string, toModel: string, reasoningEffort: string | undefined, reference: string) { return workers.migrateSession(this, agentId, toModel, reasoningEffort, reference); }

  // Team rooms (team-rooms.ts).
  public teamRooms(): Promise<readonly TeamRoomSummary[]> { return rooms.teamRooms(this); }
  public artifacts(arguments_: readonly string[]): Promise<Record<string, unknown>> { return this.pluginCommand("artifact.py", arguments_); }
  public teamRoom(room: string): Promise<TeamRoomContent> { return rooms.teamRoom(this, room); }
  public teamDirects(agentId: string): Promise<rooms.TeamDirects> { return rooms.teamDirects(this, agentId); }
  public teamDirect(agentId: string, other: string): Promise<TeamRoomContent> { return rooms.teamDirect(this, agentId, other); }
  public teamMention(agentId: string, to: string, text: string, messageId: string): Promise<Record<string, unknown>> { return rooms.teamMention(this, agentId, to, text, messageId); }

  // Project tools (project-tools.ts), the control center (control-center.ts) and run logs (runs/logs.ts).
  public experience(action: ExperienceAction, input: ExperienceInput) { return projectTools.experience(this, action, input); }
  public syncDocuments(planId: string, options: { reconcile?: boolean } = {}) { return projectTools.syncDocuments(this, planId, options); }
  public testing(command: string, options: { profile?: string; session?: string; input?: Record<string, unknown> } = {}) { return projectTools.testing(this, command, options); }
  public diagnose() { return projectTools.diagnose(this); }
  /** Read-only supervision verdicts of every unfinished loop; --dry-run appends no report. */
  public superviseProject() { return projectTools.superviseProject(this); }
  /** The tools agents may call, from the bound plugin's generated catalog. */
  public async toolCatalog(): Promise<readonly ToolCatalogEntry[]> { return readToolCatalog(pluginRootOf(this.execPath)); }
  public docsGit(action: DocsGitAction, mode?: "project" | "separate" | "local"): Promise<DocsGitStatus> { return controlCenter.docsGit(this.plugin, action, mode); }
  public docsAudit(action: DocsAuditAction, payload: Record<string, unknown>): Promise<DocsAuditView> { return controlCenter.docsAudit(this.plugin, action, payload); }
  public recordRoots(): Promise<readonly string[]> { return controlCenter.recordRoots(this.plugin); }
  public requestStalls(): Promise<readonly string[]> { return controlCenter.requestStalls(this.plugin); }
  public workUnitBranch(repository: string, name: string): Promise<WorkUnitBranchChoice> { return controlCenter.workUnitBranch(this.plugin, repository, name); }
  public workUnitMergePreview(agentId: string, target?: string): Promise<WorkUnitMergePreview> { return controlCenter.workUnitMergePreview(this.plugin, agentId, target); }
  public logRuns(includeAnalysis = false): Promise<LogCatalog> { return listLogRuns(this.runLogPorts, includeAnalysis); }
  public runLogs(query: LogQuery): Promise<LogPage> { return readRunLogs(this.runLogPorts, query); }

  /** The plugin script runs the control center's calls use (client/control-center.ts). */
  private get plugin(): controlCenter.PluginRunner {
    return { projectRoot: this.projectRoot,
      scripts: () => dirname(this.execPath),
      command: args => this.command(args),
      bound: (script, args) => this.pluginProcess(script, args),
      unbound: (script, args) => runBoundedProcess(this.pythonCommand, [join(dirname(this.execPath), script), ...args], 0, Infinity, pluginRuntimeEnvironment(this.developmentRoot)) };
  }

  // The connection: the runtime binding, managed paths and the runtime and plugin processes.
  public async location(): Promise<RuntimeLocation> {
    if (!this.state.locationPromise) {
      this.state.locationPromise = this.loadLocation().catch((error) => {
        this.state.locationPromise = undefined;
        this.state.clearRunViews();
        throw error;
      });
    }
    return this.state.locationPromise;
  }

  public async runtimeRoot(): Promise<string> {
    const location = await this.location();
    return join(location.home, "projects", location.projectId);
  }

  private async loadLocation(): Promise<RuntimeLocation> {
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
    this.state.clearRunViews();
    return { home: value.home, projectId: value.projectId, agentsRoot: value.agentsRoot as string };
  }

  public async managedPath(agentId: string, ...members: string[]): Promise<string> {
    if (!MANAGED_ID.test(agentId) || members.some((member) => !MANAGED_ID.test(member))) {
      throw new Error(localize("ui.invalid.agent.factory.managed.path"));
    }
    const location = await this.location();
    const path = join(location.agentsRoot, agentId, ...members);
    await checkManagedComponents(path);
    return path;
  }

  /** The project's screen snapshot directory. */
  private async screenRoot(): Promise<string> {
    return join(await this.runtimeRoot(), "screen");
  }

  public async managedDirectoryEntries(path: string): Promise<Dirent[]> {
    const state = this.state;
    const before = await lstat(path);
    if (!before.isDirectory() || before.isSymbolicLink()) throw new Error("Unsafe managed directory");
    const signature = `${before.dev}:${before.ino}:${before.mtimeMs}:${before.ctimeMs}`;
    const cached = state.directorySnapshots.get(path);
    // A listing read well after the folder's last change stays current while the signature does: any later change
    // gets a later modification time even on coarse timestamps. One read close to it is confirmed again after 10 s.
    if (cached?.signature === signature && (cached.stable || this.now() - cached.checkedAt < 10_000)) return cached.entries;
    const readAt = Date.now();
    const entries = await readdir(path, { withFileTypes: true });
    const after = await lstat(path);
    state.directorySnapshotEntries -= state.directorySnapshots.get(path)?.entries.length ?? 0;
    state.directorySnapshots.delete(path);
    if (signature === `${after.dev}:${after.ino}:${after.mtimeMs}:${after.ctimeMs}`) {
      const stable = readAt - Math.max(before.mtimeMs, before.ctimeMs) >= STABLE_DIRECTORY_MS;
      state.directorySnapshots.set(path, { signature, entries, checkedAt: this.now(), stable });
      // Bound retained directory entries as well as the number of directories.
      state.directorySnapshotEntries += entries.length;
      while (state.directorySnapshots.size > 1_024 || state.directorySnapshotEntries > 10_000) {
        const oldest = state.directorySnapshots.keys().next().value!;
        state.directorySnapshotEntries -= state.directorySnapshots.get(oldest)!.entries.length;
        state.directorySnapshots.delete(oldest);
      }
    }
    return entries;
  }

  /** A small managed JSON record (a run's child index), kept while its file signature is unchanged. */
  public async cachedRunState(path: string, maxBytes = 256 * 1024): Promise<Record<string, unknown> | undefined> {
    const state = this.state;
    const before = await lstat(path);
    if (!before.isFile() || before.size > maxBytes) {
      this.deleteRunStateSnapshot(path);
      return undefined;
    }
    const signature = `${before.dev}:${before.ino}:${before.size}:${before.mtimeMs}:${before.ctimeMs}`;
    const cached = state.runStateSnapshots.get(path);
    if (cached?.signature === signature) return cached.value;
    const content = await readManagedBytes(path, maxBytes);
    const value = readRecordOrUndefined(JSON.parse(content.toString("utf8")));
    const after = await lstat(path);
    this.deleteRunStateSnapshot(path);
    if (value && signature === `${after.dev}:${after.ino}:${after.size}:${after.mtimeMs}:${after.ctimeMs}`) {
      state.runStateSnapshots.set(path, { signature, value, bytes: content.length });
      state.runStateSnapshotBytes += content.length;
      // Bound source bytes separately so larger records cannot consume an entry-only budget.
      while (state.runStateSnapshots.size > 2_048 || state.runStateSnapshotBytes > 8 * 1024 * 1024) {
        this.deleteRunStateSnapshot(state.runStateSnapshots.keys().next().value!);
      }
    }
    return value;
  }

  private deleteRunStateSnapshot(path: string): void {
    const previous = this.state.runStateSnapshots.get(path);
    if (previous) this.state.runStateSnapshotBytes -= previous.bytes;
    this.state.runStateSnapshots.delete(path);
  }

  /** Runs a plugin script (`screen.py`, `chat_queue.py`) with this project's runtime binding. */
  public async pluginProcess(script: string, args: readonly string[]): Promise<ProcessOutput> {
    const { home, projectId } = await this.location();
    return runBoundedProcess(this.pythonCommand, [join(dirname(this.execPath), script), ...args, "--project-root", this.projectRoot,
      "--runtime-home", home, "--project-id", projectId], COMMAND_TIMEOUT_MS, MAX_PROCESS_OUTPUT_BYTES, pluginRuntimeEnvironment(this.developmentRoot));
  }

  /** A plugin script run as given, with the plugin runtime environment unless the caller names its own. */
  public scriptProcess(script: string, args: readonly string[], environment: NodeJS.ProcessEnv = pluginRuntimeEnvironment(this.developmentRoot)): Promise<ProcessOutput> {
    return runBoundedProcess(this.pythonCommand, [join(dirname(this.execPath), script), ...args], COMMAND_TIMEOUT_MS, MAX_PROCESS_OUTPUT_BYTES, environment);
  }

  /** Run a plugin script whose first argument is its subcommand; a failure reports the script's own error. */
  public async pluginCommand(script: string, command: readonly string[]): Promise<Record<string, unknown>> {
    const location = await this.location();
    // The extension reads as the user, never as an agent run, whatever environment the host inherited.
    const environment = pluginRuntimeEnvironment(this.developmentRoot);
    delete environment.AGENT_FACTORY_PARENT_STATE;
    const output = await this.scriptProcess(script, [...command.slice(0, 1),
      "--project-root", this.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId, ...command.slice(1)], environment);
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

  public async command(arguments_: readonly string[]): Promise<Record<string, unknown>> {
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

  public async runRuntimeProcess(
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
    this.state.locationPromise = undefined;
    this.state.clearRunViews();
  }
}
