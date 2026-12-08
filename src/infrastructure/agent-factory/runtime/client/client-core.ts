/**
 * The state the Agent Factory client's features share, and the operations they reach through the client (refactoring
 * unit 30, lane 2). `AgentFactoryClient` holds one `ClientState` and implements `ClientCore`; each feature file
 * (`conversations.ts`, `composer.ts`, `run-tracking.ts`, `children.ts`, `workflows.ts`, `workers.ts`, `team-rooms.ts`,
 * `project-tools.ts`) takes the client as `ClientCore`, so a feature calls another feature, the runtime command and the
 * plugin scripts through the one client object.
 */
import type { Dirent } from "node:fs";
import { lstat } from "node:fs/promises";
import { isAbsolute, join, normalize } from "node:path";
import { AsyncCache } from "../../../../common/async-cache";
import type { WorkProfile } from "../../../../common/types/agent-models";
import type { ExecutionCapabilities, ExecutionOptions } from "../../../../common/types/agent-runtime";
import type { ProjectTaskEntry, TeamActivity } from "../../../../protocol/messages";
import type { ScreenClient } from "../../screen/screen-client";
import { isMissingFile } from "../managed-files";
import type { ProcessOutput } from "../records/process";
import type { ChildAgentReference, ChildAgentSession, ContextUsageSnapshot, ConversationHistory, MainAgentSession, PlanProgress, RunResult, RunStatus, RuntimeImageInput } from "../records/types";
import { ObservedRunCache } from "../runs/observed-run-cache";
import type { RunRecords } from "./run-records";

/** Where this project's runtime records live, as `exec.py init` reported it. */
export interface RuntimeLocation { readonly home: string; readonly projectId: string; readonly agentsRoot: string }

/** What `capabilities` reports for one agent and model. */
export interface Capabilities {
  readonly submit: ExecutionCapabilities;
  readonly send: ExecutionCapabilities;
  readonly executionMode?: "read-only" | "workspace-write" | "danger-full-access" | "bypass";
  /** Whether the provider compacts a conversation in place (`compact-conversation`); absent on older runtimes. */
  readonly compact?: boolean;
}

/** A run as a child agent's card shows it: its state's display fields, card evidence and live progress key. */
export interface LatestRunInfo {
  readonly card?: ChildAgentSession["card"]; readonly provider?: string; readonly updatedAt?: string; readonly status: string;
  readonly runId?: string; readonly verifiedWorkRunId?: string; readonly parentAgentId?: string; readonly parentRunId?: string;
  readonly taskBinding?: Record<string, unknown>; readonly model?: string; readonly reasoningEffort?: string;
  readonly workProfile?: WorkProfile; readonly dispatchedAt?: string; readonly startedAt?: string; readonly finishedAt?: string;
  readonly planProgress?: PlanProgress; readonly activity?: string; readonly progressKey?: string;
  /** The run's last few actions, oldest first, for the helper dock's detail (helper UI 2026-12-06). */
  readonly recentActivities?: readonly RecentActivity[];
}

/** One action of a run as the helper dock lists it: the session view's row and when this host first saw it (absent for
 * the actions read in a projection's first page, whose time no record keeps). */
export type RecentActivity = TeamActivity & { readonly at?: string };

/** One child run's live projection over its `events` snapshot: the last `seq` read, its progress key and activities. */
export interface ChildProjection {
  seq: number;
  progressKey: string;
  readonly activities: Map<string, { order: number; activity?: TeamActivity; at?: string }>;
}

/** The files `exec.py list` names: while none of their identities changes, the list it printed cannot change. */
export interface AgentListWatch { readonly root: string; readonly paths: readonly string[] }

/** The last agent list with its revision; `identities` were taken before the plugin last confirmed that revision. */
export interface KeptAgentList {
  readonly document: Record<string, unknown>;
  readonly revision: string;
  readonly watch?: AgentListWatch;
  readonly identities?: string;
}

/** The list's revision and watch from an `agent-list` answer; undefined from a plugin that names no revision. */
export function keptAgentList(document: Record<string, unknown>, identities?: { readonly watch: AgentListWatch; readonly value: string }): KeptAgentList | undefined {
  const revision = document.revision;
  if (document.kind !== "agent-list" || typeof revision !== "string" || !revision) return undefined;
  const watch = agentListWatch(document.watch);
  // Identities taken before the plugin read this list still describe it when it names the same files.
  const same = watch && identities && watch.root === identities.watch.root && watch.paths.length === identities.watch.paths.length
    && watch.paths.every((path, index) => path === identities.watch.paths[index]);
  return { document, revision, ...(watch ? { watch } : {}), ...(same ? { identities: identities.value } : {}) };
}

function agentListWatch(value: unknown): AgentListWatch | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { root, paths } = value as Record<string, unknown>;
  if (typeof root !== "string" || !isAbsolute(root) || !Array.isArray(paths)) return undefined;
  const relative = paths.filter((path): path is string => typeof path === "string" && path.length > 0 && !isAbsolute(path)
    && !normalize(path).split(/[\\/]/).includes(".."));
  return relative.length === paths.length ? { root, paths: relative } : undefined;
}

/**
 * The identity of every watched file (device, inode, size and times, read with `lstat` only); a missing file has one
 * too. The extension only compares it with the last one: what the files are is the plugin's to say.
 */
export async function watchedIdentities(watch: AgentListWatch): Promise<string> {
  const identities = await Promise.all(watch.paths.map(async path => {
    try {
      const file = await lstat(join(watch.root, path), { bigint: true });
      return `${file.dev}:${file.ino}:${file.size}:${file.mtimeNs}:${file.ctimeNs}`;
    } catch (error) {
      if (isMissingFile(error)) return "-";
      throw error;
    }
  }));
  return identities.join("|");
}

/** The caches and observations every feature of the client shares. */
export class ClientState {
  public readonly worktreeAgents = new Set<string>();
  public readonly capabilityCache = new AsyncCache<Capabilities>(30_000);
  public readonly statusCache = new AsyncCache<RunStatus>(0, 64);
  public readonly agentListCache: AsyncCache<Record<string, unknown>>;
  /** The last `exec.py list`, its revision and the files the plugin named to watch for its change (`listAgentsDocument`). */
  public agentList?: KeptAgentList;
  public readonly childSessionCache = new AsyncCache<readonly ChildAgentSession[]>(0, 64);
  /** Referenced agent IDs the full list also lacked, until the given time; they no longer trigger a list per refresh. */
  public readonly absentSessions = new Map<string, number>();
  public readonly workflowRefreshCache = new AsyncCache<readonly Record<string, unknown>[]>(0, 32);
  public readonly projectTaskCache = new AsyncCache<readonly ProjectTaskEntry[]>(2_000, 1);
  public readonly contextUsageSnapshots = new Map<string, ContextUsageSnapshot>();
  public readonly observedChildRuns: ObservedRunCache<ReadonlyMap<string, ChildAgentReference>>;
  /** The children the plugin found from the run records of an owner's runs that keep no child index (unit E7). */
  public readonly recordedChildren = new Map<string, Promise<ReadonlyMap<string, ReadonlyMap<string, ChildAgentReference>>>>();
  public readonly directorySnapshots = new Map<string, { signature: string; entries: Dirent[]; checkedAt: number; stable?: boolean }>();
  public directorySnapshotEntries = 0;
  public readonly runStateSnapshots = new Map<string, { signature: string; value: Record<string, unknown>; bytes: number }>();
  public runStateSnapshotBytes = 0;
  /** The last `loop.py status` of each loop (`<worker>/<loop>`), with the project snapshot values it was observed at. */
  public readonly workflowSnapshots = new Map<string, { readonly signature: string; readonly observedAt: number; readonly snapshot: Record<string, unknown> }>();
  /** Each followed child run's progress over its events snapshot (`<agent>/<run>`). */
  public readonly childProjections = new Map<string, ChildProjection>();
  public readonly childProjectionReads = new Map<string, Promise<{ activity?: TeamActivity; progressKey: string; recent: readonly RecentActivity[] }>>();
  /** Each followed run's own result path (`<agent>/<run>`), which never changes. */
  public readonly resultPaths = new Map<string, string>();
  public locationPromise?: Promise<RuntimeLocation>;

  public constructor(now: () => number) {
    this.agentListCache = new AsyncCache<Record<string, unknown>>(1_000, 1, now);
    this.observedChildRuns = new ObservedRunCache<ReadonlyMap<string, ChildAgentReference>>(now);
  }

  /** Forget what was observed of runs while they ran: a new binding, conversation or edit point starts over. */
  public clearRunViews(): void {
    this.childProjections.clear();
    this.contextUsageSnapshots.clear();
  }

  public invalidateCapabilities(agentId: string): void {
    this.capabilityCache.deleteWhere(key => (JSON.parse(key) as unknown[])[1] === agentId);
  }

  /** After a deletion or a forced stop: every list and observation is read again. */
  public invalidateDeletedHistory(): void {
    this.projectTaskCache.deleteWhere(() => true);
    this.agentListCache.deleteWhere(() => true);
    this.agentList = undefined;
    this.childSessionCache.deleteWhere(() => true);
    this.workflowRefreshCache.deleteWhere(() => true);
    this.statusCache.deleteWhere(() => true);
    this.workflowSnapshots.clear();
    this.runStateSnapshots.clear();
    this.runStateSnapshotBytes = 0;
    this.directorySnapshots.clear();
    this.directorySnapshotEntries = 0;
    this.observedChildRuns.dispose();
    this.recordedChildren.clear();
    this.clearRunViews();
  }
}

/** The client as its features use it: the shared state, the runtime and plugin calls, and the features they call. */
export interface ClientCore {
  readonly state: ClientState;
  readonly projectRoot: string;
  readonly execPath: string;
  readonly pythonCommand: string;
  readonly codexHome: string;
  readonly developmentRoot?: string;
  readonly now: () => number;
  readonly screen: ScreenClient;
  readonly runRecords: RunRecords;
  location(): Promise<RuntimeLocation>;
  runtimeRoot(): Promise<string>;
  managedPath(agentId: string, ...members: string[]): Promise<string>;
  managedDirectoryEntries(path: string): Promise<Dirent[]>;
  cachedRunState(path: string, maxBytes?: number): Promise<Record<string, unknown> | undefined>;
  command(arguments_: readonly string[]): Promise<Record<string, unknown>>;
  runRuntimeProcess(arguments_: readonly string[], timeoutMs: number, maxOutputBytes: number): Promise<ProcessOutput>;
  pluginProcess(script: string, args: readonly string[]): Promise<ProcessOutput>;
  pluginCommand(script: string, command: readonly string[]): Promise<Record<string, unknown>>;
  /** A plugin script run with this environment (default: the plugin runtime environment; loop.py adds its parent run). */
  scriptProcess(script: string, args: readonly string[], environment?: NodeJS.ProcessEnv): Promise<ProcessOutput>;
  capabilities(agentId?: string, model?: string): Promise<Capabilities>;
  checkedExecution(command: "submit" | "send", execution: ExecutionOptions, agentId?: string, hasImages?: boolean): Promise<string[]>;
  listAgentsDocument(): Promise<Record<string, unknown>>;
  /** The child runs an owner's runs index (overridable seams of child discovery and sending). */
  discoverChildAgents(mainAgentId: string, runId?: string): Promise<ReadonlyMap<string, ChildAgentReference>>;
  discoverRunChildren(mainAgentId: string, runName: string): Promise<ReadonlyMap<string, ChildAgentReference>>;
  inputCommand(arguments_: string[], message: string, images: readonly RuntimeImageInput[]): Promise<{ document: Record<string, unknown>; preparationGuidance?: string }>;
  rawInputCommand(arguments_: string[], message: string, images: readonly RuntimeImageInput[]): Promise<Record<string, unknown>>;
  listSessions(): Promise<readonly MainAgentSession[]>;
  listChildSessions(mainAgentId: string, runId?: string): Promise<readonly ChildAgentSession[]>;
  chatSessionIds(primaryAgentId: string): Promise<readonly string[]>;
  latestRunInfo(agentId: string, runId?: string): Promise<LatestRunInfo>;
  childLatestActivity(agentId: string, runId: string): Promise<TeamActivity | undefined>;
  childRun(mainAgentId: string, agentId: string, runId: string): Promise<ChildAgentSession | undefined>;
  refreshWorkflows(mainAgentId: string, agents: readonly ChildAgentSession[], drive: boolean, fullScan?: boolean): Promise<readonly Record<string, unknown>[]>;
  listProjectTasks(): Promise<readonly ProjectTaskEntry[]>;
  readProjectTasks(): Promise<readonly ProjectTaskEntry[]>;
  teamCommand(command: readonly string[]): Promise<Record<string, unknown>>;
  cancel(agentId: string, runId: string): Promise<void>;
  result(agentId: string, runId: string): Promise<RunResult>;
  history(agentId: string, options?: { before?: string; limit: number; conversationId?: string | null }, depth?: number): Promise<ConversationHistory>;
}
