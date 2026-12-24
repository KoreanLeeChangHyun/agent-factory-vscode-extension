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
import type { ChildAgentReference, ChildAgentSession, ContextUsageSnapshot, ConversationHistory, MainAgentSession, PlanProgress, RunAcceptance, RunResult, RunStatus, RuntimeImageInput } from "../records/types";
import { ObservedRunCache } from "../runs/observed-run-cache";
import type { RunRecords } from "./run-records";

/** Where this project's runtime records live, as `exec.py init` reported it. */
export interface RuntimeLocation { readonly home: string; readonly projectId: string; readonly agentsRoot: string }

/** What `capabilities` reports for one agent and model. */
export interface Capabilities {
  readonly submit: ExecutionCapabilities;
  readonly send: ExecutionCapabilities;
  readonly executionMode?: "read-only" | "workspace-write" | "danger-full-access" | "bypass";
  /** Whether the provider compacts a conversation (`compact-conversation`); absent on older runtimes. */
  readonly compact?: boolean;
  /** How it compacts and whether it reports its context window (design-main-chat 28.6); absent on older runtimes. */
  readonly compaction?: import("../../../../common/compaction-capability").CompactionCapability;
  /** Permission modes, approval cards and plan review the provider supports (design-main-chat 26.3); absent on older runtimes. */
  readonly permissions?: import("../../../../common/permission-modes").PermissionCapability;
  /** The mode the chat session last ran with. */
  readonly permissionMode?: import("../../../../common/permission-modes").PermissionMode;
  /** The provider's Skills and commands, "@" file references and image limits (design-main-chat 27.6); absent on older runtimes. */
  readonly input?: import("../../../../common/input-capability").InputCapability;
  /** Output styles, recaps and side questions (design-main-chat 31.7); absent on older runtimes. */
  readonly outputStyles?: import("../../../../common/input-capability").SessionCommandsCapability["outputStyles"];
  readonly sessionRecap?: import("../../../../common/input-capability").SessionCommandsCapability["sessionRecap"];
  readonly sideQuestions?: import("../../../../common/input-capability").SessionCommandsCapability["sideQuestions"];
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
  /** A running helper's approval and plan requests still waiting for the Human (design-main-chat 26.6). */
  readonly pendingPermissions?: readonly import("../../../../common/permission-modes").PermissionRequest[];
  /** The helper run's task list as its provider last wrote it (design-main-chat 29.2). */
  readonly todos?: readonly import("../../../../protocol/features/run-review").TodoItem[];
}

/** One action of a run as the helper dock lists it: the session view's row and when this host first saw it (absent for
 * the actions read in a projection's first page, whose time no record keeps). */
export type RecentActivity = TeamActivity & { readonly at?: string };

/** One child run's live projection over its `events` snapshot: the last `seq` read, its progress key and activities. */
export interface ChildProjection {
  seq: number;
  progressKey: string;
  readonly activities: Map<string, { order: number; activity?: TeamActivity; at?: string }>;
  /** Open approval requests by id; a resolved one is removed. */
  readonly permissions?: Map<string, import("../../../../common/permission-modes").PermissionRequest>;
  /** The latest task list of the run (design-main-chat 29.2). */
  todos?: readonly import("../../../../protocol/features/run-review").TodoItem[];
}

/*
 * The kept agent list: every agent's session as `exec.py list` prints it, kept between reads (`AgentFactoryClient.listAgentsDocument`).
 *
 * The plugin names the list's revision and the files whose identity holds it (`watch`): the folder of agents and each
 * agent's session record. While their identities are unchanged the kept list is used without a process. Once some
 * differ, only the agents whose record changed are read again (`list --part --agent ...`) and replace their records in
 * the kept list; the part carries the whole list's revision and watch, so an agent added or removed shows at once.
 */
/** The files `exec.py list` names: while none of their identities changes, the list it printed cannot change. */
export interface AgentListWatch { readonly root: string; readonly paths: readonly string[] }

/** The last agent list with its revision; `identities` (one per watched path) were taken before its records were read. */
export interface KeptAgentList {
  readonly document: Record<string, unknown>;
  readonly revision: string;
  readonly watch?: AgentListWatch;
  readonly identities?: readonly string[];
  /** Each record by the agent folder it was read from (the plugin's `agentNames`); absent when the plugin names none. */
  readonly records?: ReadonlyMap<string, unknown>;
}

/** Runs `exec.py list` with the given options after `--project-root`. */
export type AgentListCommand = (options: readonly string[]) => Promise<Record<string, unknown>>;

/** An identity no file has: a watched path not yet measured is always read. */
const UNMEASURED = "?";
/** Rounds of part reads while agents keep appearing between a read and the next; then the whole list is read. */
const PART_ROUNDS = 3;

/** The list's revision and watch from an `agent-list` answer; undefined from a plugin that names no revision. */
export function keptAgentList(document: Record<string, unknown>, measured?: { readonly watch: AgentListWatch; readonly identities: readonly string[] }): KeptAgentList | undefined {
  const revision = document.revision;
  if (document.kind !== "agent-list" || typeof revision !== "string" || !revision) return undefined;
  const watch = agentListWatch(document.watch);
  const records = namedRecords(document);
  // Identities taken before the plugin read this list still describe it when it names the same files.
  const same = watch && measured && sameWatch(watch, measured.watch);
  return { document, revision, ...(watch ? { watch } : {}), ...(same ? { identities: measured.identities } : {}), ...(records ? { records } : {}) };
}

/**
 * The current list and what to keep of it. `kept` is the last kept list, if any: unchanged watched files return it as
 * it is; changed session records are read alone when the kept list names its records; otherwise the plugin is asked
 * with the kept revision and prints the whole list only when it changed.
 */
export async function readAgentList(list: AgentListCommand, kept: KeptAgentList | undefined): Promise<{ readonly document: Record<string, unknown>; readonly kept?: KeptAgentList }> {
  if (!kept) {
    const document = await list([]);
    return { document, kept: keptAgentList(document) };
  }
  // Taken before asking: a write after this read shows as a difference at the next comparison, never hides.
  const identities = kept.watch ? await watchedIdentities(kept.watch).catch(() => undefined) : undefined;
  if (identities !== undefined && kept.identities && sameValues(identities, kept.identities)) return { document: kept.document, kept };
  const named = identities !== undefined ? namedList(kept) : undefined;
  const read = named && identities ? await readChangedRecords(list, named, identities) : undefined;
  if (read) return { document: read.document, kept: read };
  return readWholeList(list, kept, kept.watch && identities !== undefined ? { watch: kept.watch, identities } : undefined);
}

/** Asks with the kept revision: the kept list when it is current, else the whole list. */
async function readWholeList(list: AgentListCommand, kept: KeptAgentList, measured: { readonly watch: AgentListWatch; readonly identities: readonly string[] } | undefined) {
  const answer = await list(["--known-revision", kept.revision]);
  if (answer.kind === "agent-list-unchanged" && answer.revision === kept.revision) {
    return { document: kept.document, kept: { ...kept, ...(measured ? { identities: measured.identities } : {}) } };
  }
  const document = answer.kind === "agent-list-unchanged" ? await list([]) : answer;
  return { document, kept: keptAgentList(document, answer === document ? measured : undefined) };
}

type NamedList = KeptAgentList & { readonly watch: AgentListWatch; readonly identities: readonly string[]; readonly records: ReadonlyMap<string, unknown> };

function namedList(kept: KeptAgentList): NamedList | undefined {
  const { watch, identities, records } = kept;
  return watch && identities && records ? { ...kept, watch, identities, records } : undefined;
}

/**
 * Reads only the records whose watched file changed and puts them in the kept list. An agent that appeared since has
 * no measured file yet: its file is measured and its record read in the next round. Undefined when the plugin's answer
 * cannot be joined to the kept list; the caller then reads the whole list.
 */
async function readChangedRecords(list: AgentListCommand, kept: NamedList, measured: readonly string[]): Promise<NamedList | undefined> {
  let current = kept, identities = measured;
  for (let round = 0; round < PART_ROUNDS; round += 1) {
    const agents = watchedAgents(current.watch);
    if (!agents) return undefined;
    const changed = agents.filter((_, index) => identities[index + 1] !== current.identities[index + 1]);
    const answer = await list(["--known-revision", current.revision, "--part", ...changed.flatMap(agent => ["--agent", agent])]);
    if (answer.kind === "agent-list-unchanged" && answer.revision === current.revision) return { ...current, identities };
    const next = joinPart(current, identities, changed, answer);
    if (!next || !next.identities.includes(UNMEASURED)) return next;
    const remeasured = await watchedIdentities(next.watch).catch(() => undefined);
    if (!remeasured) return undefined;
    current = next;
    identities = remeasured;
  }
  return undefined;
}

/**
 * The kept list with a part's records in place of the changed agents' and the part's revision and watch. A watched
 * file measured before the part was asked keeps that identity; one the kept list did not watch is `UNMEASURED`.
 */
function joinPart(current: NamedList, identities: readonly string[], changed: readonly string[], answer: Record<string, unknown>): NamedList | undefined {
  const watch = answer.kind === "agent-list-part" ? agentListWatch(answer.watch) : undefined;
  const names = watch && watchedAgents(watch);
  const part = namedRecords(answer);
  if (!watch || !names || !part || typeof answer.revision !== "string" || !answer.revision) return undefined;
  const records = new Map(current.records);
  for (const agent of changed) records.delete(agent);
  for (const [agent, record] of part) records.set(agent, record);
  const byPath = new Map(current.watch.paths.map((path, index) => [path, identities[index]!]));
  return { document: listDocument(answer, names, records), revision: answer.revision, watch, records,
    identities: watch.paths.map(path => byPath.get(path) ?? UNMEASURED) };
}

/** The answer a whole `agent-list` read would print: every listed agent's record, in the plugin's folder order. */
function listDocument(answer: Record<string, unknown>, names: readonly string[], records: ReadonlyMap<string, unknown>): Record<string, unknown> {
  const present = names.filter(name => records.has(name));
  return { ...answer, kind: "agent-list", agents: present.map(name => records.get(name)), agentNames: present };
}

/** The agent folder of each watched session record (`<agent>/session.json`) after the agents folder (`.`) itself. */
function watchedAgents(watch: AgentListWatch): readonly string[] | undefined {
  if (watch.paths[0] !== ".") return undefined;
  const agents = watch.paths.slice(1).map(path => /^([^/\\]+)\/session\.json$/.exec(path)?.[1]);
  return agents.every((agent): agent is string => agent !== undefined) ? agents : undefined;
}

function namedRecords(document: Record<string, unknown>): Map<string, unknown> | undefined {
  const { agents, agentNames } = document;
  if (!Array.isArray(agents) || !Array.isArray(agentNames) || agents.length !== agentNames.length) return undefined;
  if (!agentNames.every((name): name is string => typeof name === "string" && name.length > 0)) return undefined;
  const records = new Map(agentNames.map((name, index) => [name, agents[index] as unknown]));
  return records.size === agentNames.length ? records : undefined;
}

function agentListWatch(value: unknown): AgentListWatch | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { root, paths } = value as Record<string, unknown>;
  if (typeof root !== "string" || !isAbsolute(root) || !Array.isArray(paths)) return undefined;
  const relative = paths.filter((path): path is string => typeof path === "string" && path.length > 0 && !isAbsolute(path)
    && !normalize(path).split(/[\\/]/).includes(".."));
  return relative.length === paths.length ? { root, paths: relative } : undefined;
}

function sameWatch(left: AgentListWatch, right: AgentListWatch): boolean {
  return left.root === right.root && sameValues(left.paths, right.paths);
}

function sameValues(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/**
 * The identity of every watched file (device, inode, size and times, read with `lstat` only); a missing file has one
 * too. The extension only compares it with the last one: what the files are is the plugin's to say.
 */
export async function watchedIdentities(watch: AgentListWatch): Promise<readonly string[]> {
  return Promise.all(watch.paths.map(async path => {
    try {
      const file = await lstat(join(watch.root, path), { bigint: true });
      return `${file.dev}:${file.ino}:${file.size}:${file.mtimeNs}:${file.ctimeNs}`;
    } catch (error) {
      if (isMissingFile(error)) return "-";
      throw error;
    }
  }));
}

/**
 * The kept list of each project, shared by every client of the same plugin script: the host replaces its client of a
 * project from time to time, and the new one continues from the list the last one kept instead of reading it whole.
 */
const sharedLists = new Map<string, { readonly execPath: string; readonly kept: KeptAgentList }>();

export interface AgentListOwner { readonly execPath: string; readonly projectRoot: string }

export function sharedAgentList(owner: AgentListOwner): KeptAgentList | undefined {
  const entry = sharedLists.get(owner.projectRoot);
  return entry?.execPath === owner.execPath ? entry.kept : undefined;
}

export function keepSharedAgentList(owner: AgentListOwner, kept: KeptAgentList | undefined): void {
  if (kept) sharedLists.set(owner.projectRoot, { execPath: owner.execPath, kept });
  else sharedLists.delete(owner.projectRoot);
}

/** The caches and observations every feature of the client shares. */
export class ClientState {
  public readonly worktreeAgents = new Set<string>();
  public readonly capabilityCache = new AsyncCache<Capabilities>(30_000);
  public readonly statusCache = new AsyncCache<RunStatus>(0, 64);
  public readonly agentListCache: AsyncCache<Record<string, unknown>>;
  private ownAgentList?: KeptAgentList;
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
  public readonly childProjectionReads = new Map<string, Promise<{ activity?: TeamActivity; progressKey: string; recent: readonly RecentActivity[]; permissions: readonly import("../../../../common/permission-modes").PermissionRequest[] }>>();
  /** Each followed run's own result path (`<agent>/<run>`), which never changes. */
  public readonly resultPaths = new Map<string, string>();
  public locationPromise?: Promise<RuntimeLocation>;

  /** `agentListOwner` names the plugin script and project whose clients share one kept agent list (`sharedAgentList`). */
  public constructor(now: () => number, private readonly agentListOwner?: () => AgentListOwner) {
    this.agentListCache = new AsyncCache<Record<string, unknown>>(1_000, 1, now);
    this.observedChildRuns = new ObservedRunCache<ReadonlyMap<string, ChildAgentReference>>(now);
  }

  /** The last `exec.py list`, its revision and the files the plugin named to watch for its change (`listAgentsDocument`). */
  public get agentList(): KeptAgentList | undefined {
    return this.agentListOwner ? sharedAgentList(this.agentListOwner()) : this.ownAgentList;
  }

  public set agentList(kept: KeptAgentList | undefined) {
    if (this.agentListOwner) keepSharedAgentList(this.agentListOwner(), kept);
    else this.ownAgentList = kept;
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
  activeRun(agentId: string): Promise<RunAcceptance | undefined>;
}
