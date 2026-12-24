/**
 * Reads the plugin's screen snapshots (docs/skills/design-plugin-extension-boundary, "화면 스냅숏 계약"). The plugin
 * writes them under the project's runtime `screen/` directory; this is the only extension code that reads them.
 * Unit E4 reads conversation pages and the agent snapshot's history fields, unit E2 its open decision, unit E3 the
 * agent snapshot's runs (status, active run) and the runs' `events` snapshots (the live display). Unit 30 (마무리) reads
 * the project's task list (`tasks`) and the project snapshot's workflows instead of the loop and run records.
 *
 * A read takes the files as they are when the agent snapshot is current: present, of a version this extension draws,
 * within its `freshUntil`, and with no pending change mark (`.changes/agent.<id>`, left by every state write until the
 * plugin publishes it). A conversation page is kept under the agent snapshot's `historyBasis`, so a page found there is
 * current. Otherwise the plugin writes it (`screen.py history`), which also brings the agent snapshot up to date.
 */
import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { SCREEN_FEATURES, SCREEN_SCHEMA_VERSIONS, type AgentDecisionFields, type AgentHistoryFields, type AgentQueueFields, type AgentRunFields, type AgentRunSummary,
  type EventsHeader, type HistoryConversation, type HistorySnapshot, type OrphanQuestion, type ProjectWorkflow, type ScreenEvent,
  type ScreenQueueItem, type ScreenSession, type TasksSnapshot } from "../../../common/types/screen-snapshot";
import type { DecisionVerdict } from "../../../common/types/decision";
import { isMissingFile, readManagedBytes } from "../runtime/managed-files";
import { helperNumbersOf, unnumbered, type HelperNumbers } from "../../../modules/helpers";

/** What the client needs from its owner: run `screen.py` with the project binding, and the project's screen directory. */
export interface ScreenPorts {
  run(args: readonly string[]): Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }>;
  root(): Promise<string>;
}

/** One history page: a conversation (`current`, `none` or an ID), the run it ends before, and its size (none: all). */
export interface HistoryPageRequest {
  readonly conversation: string;
  readonly before?: string;
  readonly limit?: number;
}

/**
 * The plugin's verdict on a Human instruction to one worker (`tasks/loop/commands.worker_command`): add it to the running
 * task (`steer`), revise an ended task (`revise`), or start a new task with the settings of the worker's latest one
 * (`start`); or why not (`reason`: worker_command_ambiguous, worker_rework_busy, worker_rework_scope,
 * worker_command_not_ready, revision_unavailable, worker_command_unsupported).
 */
export type WorkerCommandVerdict =
  | { readonly allowed: true; readonly command: "steer"; readonly loopId: string; readonly taskId: string; readonly runId: string }
  | { readonly allowed: true; readonly command: "revise"; readonly loopId: string; readonly workflowId: string; readonly taskId: string; readonly runId: string }
  | { readonly allowed: true; readonly command: "start"; readonly sourceLoopId: string }
  | { readonly allowed: false; readonly reason: string };

/** The agent snapshot fields this client reads. */
type AgentSnapshot = AgentHistoryFields & AgentDecisionFields & AgentRunFields & AgentQueueFields;

/** The events of a run after a `seq`, and the header naming the run (undefined until the snapshot exists). */
export interface RunEvents {
  readonly header: EventsHeader;
  readonly events: readonly ScreenEvent[];
  /** The last `seq` read: the next read asks for the events after it. */
  readonly seq: number;
}

/** An events snapshot is append-only; a line longer than this is not one the plugin writes. */
const MAX_EVENTS_BYTES = 256 * 1024 * 1024;
/** Where the last read of each followed events file ended, so the next read starts there (a read position, not state). */
const POSITIONS = 64;
type Compatibility = "current" | "previous" | "unsupported";
/** `agentRevision` of an agent with neither a snapshot nor a pending change mark (published revisions start at 1). */
export const ABSENT_AGENT = 0;
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
/**
 * A project-wide snapshot without a contract part this extension needs (an older plugin wrote it, helper-ux HP L2): the
 * plugin and the version it names, and the parts it lacks.
 */
export interface SnapshotMismatch {
  readonly kind: string;
  readonly pluginVersion: string | null;
  readonly missing: readonly string[];
}

/** The contract parts (`SCREEN_FEATURES`) a snapshot of this kind does not name. */
export function missingFeatures(document: Record<string, unknown>): readonly string[] {
  const needed: readonly string[] = SCREEN_FEATURES[document.kind as keyof typeof SCREEN_FEATURES] ?? [];
  const named = Array.isArray(document.features) ? document.features : [];
  return needed.filter(name => !named.includes(name));
}

/** A helper the project snapshot does not number yet brings it up to date at most this often (unit E7). */
const PROJECT_REFRESH_MS = 30_000;
/** Rereads when another window replaced the page between its write and this read. */
const ATTEMPTS = 3;
/** The agents whose run changes change the task list, kept beside it by the plugin (`screen/tasks.py` FOLLOWED). */
const TASKS_FOLLOWED = ".tasks-followed";
/** The task list's changing run fields since its last full write (plugin `screen/tasks.py` `LIVE`, performance D1). */
const TASKS_LIVE = "tasks-live.json";
/** A file changed this recently is read again next time: file times are coarser than the clock that dates the read. */
const RACY_MS = 2_000;
/**
 * The background jobs' last outcomes, the project snapshot's companion file (plugin `screen/project.py` `BACKGROUND`,
 * performance H): a job no longer rewrites the 0.9 MB project snapshot.
 */
const PROJECT_BACKGROUND = "project-background.json";
type JobTimes = { readonly lastRunAt?: string; readonly finishedAt?: string };

/**
 * Each job's times from the project snapshot's `background` and its companion file's `jobs`, the later run of the two
 * (`lastRunAt`) per job: the companion is current for jobs this extension's plugin ran, while the snapshot's value is
 * the one of its last write, and an earlier plugin (another window, before reload) writes only the snapshot.
 */
export function backgroundJobs(project: unknown, companion: unknown): Readonly<Record<string, JobTimes>> {
  const times = (value: unknown): JobTimes | undefined => {
    const fields = record(value);
    return fields ? { ...(typeof fields.lastRunAt === "string" ? { lastRunAt: fields.lastRunAt } : {}),
      ...(typeof fields.finishedAt === "string" ? { finishedAt: fields.finishedAt } : {}) } : undefined;
  };
  const at = (value: JobTimes | undefined): number => { const parsed = Date.parse(value?.lastRunAt ?? ""); return Number.isNaN(parsed) ? -Infinity : parsed; };
  const shown = record(project) ?? {}, published = record(companion) ?? {};
  const jobs: Record<string, JobTimes> = {};
  for (const job of new Set([...Object.keys(shown), ...Object.keys(published)])) {
    const [older, newer] = [times(shown[job]), times(published[job])];
    if (older && (!newer || at(older) > at(newer))) jobs[job] = older;
    else if (newer) jobs[job] = newer;
  }
  return jobs;
}

/**
 * The task list as the plugin's full write would give it (plugin `screen/tasks.py` `merged`): the runs' changing fields
 * (`live.fields`) of the live file replace the list's when the live file names this revision as its base, and its
 * freshness is the list's. Parts without a newer value are the list's own objects (the list is never changed).
 */
export function mergeTasks(document: Record<string, unknown>, live: Record<string, unknown> | undefined): Record<string, unknown> {
  const runs = record(live?.runs);
  if (!live || live.kind !== "tasks-live" || live.base !== document.revision || !runs || !Array.isArray(live.fields)) return document;
  const names = live.fields.filter((name): name is string => typeof name === "string");
  const fresh = "freshUntil" in live ? { freshUntil: live.freshUntil } : {};
  if (!Object.keys(runs).length) return { ...document, ...fresh };
  const run = (item: unknown): unknown => {
    const found = record(item);
    const fields = found ? record(runs[`${String(found.agentId)}/${String(found.runId)}`]) : undefined;
    if (!found || !fields) return item;
    const kept = Object.fromEntries(Object.entries(found).filter(([name]) => !names.includes(name) || name in fields));
    return { ...kept, ...Object.fromEntries(names.filter(name => name in fields).map(name => [name, fields[name]])) };
  };
  const list = (items: unknown, each: (item: unknown) => unknown): unknown => {
    if (!Array.isArray(items)) return items;
    const mapped = items.map(each);
    return mapped.some((item, index) => item !== items[index]) ? mapped : items;
  };
  const nested = (item: unknown, key: string, each: (item: unknown) => unknown): unknown => {
    const found = record(item);
    if (!found) return item;
    const next = list(found[key], each);
    return next === found[key] ? item : { ...found, [key]: next };
  };
  return { ...document, briefs: list(document.briefs, brief => nested(brief, "tasks", task => nested(task, "runs", run))), ...fresh };
}
/** The plugin's history basis and page key (contracts/screen.py PAGE_TOKEN). */
const PAGE_TOKEN = /^[0-9a-f]{16,64}$/;

/** Whether this extension draws a snapshot: its kind's current or previous schema version. */
export function compatibility(document: Record<string, unknown>): Compatibility {
  const current = SCREEN_SCHEMA_VERSIONS[document.kind as keyof typeof SCREEN_SCHEMA_VERSIONS];
  const version = document.schemaVersion;
  if (current === undefined || typeof version !== "number" || !Number.isSafeInteger(version)) return "unsupported";
  if (version === current) return "current";
  return version === current - 1 && version >= 1 ? "previous" : "unsupported";
}

/** The file name of one conversation page request (the plugin's `contracts.screen.page_key`). */
export function pageKey(request: HistoryPageRequest): string {
  const text = `${request.conversation}\n${request.before ?? ""}\n${request.limit === undefined ? "all" : request.limit}`;
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 24);
}

function historySnapshot(value: unknown, agentId: string): HistorySnapshot {
  const document = record(value);
  if (!document || document.kind !== "history" || document.agentId !== agentId) throw new Error("Invalid conversation history snapshot.");
  if (compatibility(document) === "unsupported") {
    throw new Error("The conversation history snapshot has a schema version this extension cannot show. Update Agent Factory.");
  }
  const page = record(document.page);
  if (!Number.isSafeInteger(document.revision) || !Array.isArray(document.entries) || !page
      || !document.entries.every(entry => typeof record(entry)?.runId === "string")) {
    throw new Error("Invalid conversation history snapshot.");
  }
  return document as unknown as HistorySnapshot;
}

/** `screen.py conversations` output: the agent's earlier conversations with their requests, under one history basis. */
function conversationList(value: Record<string, unknown> | undefined, agentId: string):
  { readonly basis: string; readonly conversations: readonly HistoryConversation[] } | undefined {
  if (value?.kind !== "screen-conversations" || value.agentId !== agentId || typeof value.basis !== "string"
      || !PAGE_TOKEN.test(value.basis) || !Array.isArray(value.conversations)) return undefined;
  const valid = value.conversations.every(item => {
    const group = record(item);
    return group && (group.conversationId === null || typeof group.conversationId === "string") && typeof group.startedAt === "string"
      && Number.isSafeInteger(group.runCount) && Array.isArray(group.requests) && group.requests.every(entry => {
        const request = record(entry);
        return typeof request?.runId === "string" && (request.request === null || typeof request.request === "string");
      });
  });
  return valid ? { basis: value.basis, conversations: value.conversations as HistoryConversation[] } : undefined;
}

/** One `screen.py sessions` entry as the Agent sidebar shows it. */
function validSession(item: unknown): boolean {
  const session = record(item);
  return Boolean(session && typeof session.agentId === "string" && Number.isSafeInteger(session.runCount)
    && typeof session.active === "boolean" && typeof session.waiting === "boolean"
    && (session.lastActivity === null || typeof session.lastActivity === "string") && Number.isSafeInteger(session.workingHelpers)
    && (session.model === undefined || typeof session.model === "string")
    && (session.revision === undefined || typeof session.revision === "string")
    && Array.isArray(session.requests) && session.requests.every(entry => {
      const request = record(entry);
      return typeof request?.runId === "string" && (request.request === null || typeof request.request === "string");
    }));
}

/** `screen.py sessions` output: every Main session as the Agent sidebar shows it; undefined when it is not one. */
function sessionList(value: Record<string, unknown> | undefined): readonly ScreenSession[] | undefined {
  if (value?.kind !== "screen-sessions" || !Array.isArray(value.sessions)) return undefined;
  return value.sessions.every(validSession) ? value.sessions as ScreenSession[] : undefined;
}

/**
 * A session list this window holds with each entry's revision (performance P): the next read names the entries, and
 * the plugin prints only what this window lacks (`screen.py sessions --part --known AGENT=REVISION`).
 */
interface HeldSessions {
  readonly revision: string;
  readonly sessions: readonly ScreenSession[];
  readonly revisions: ReadonlyMap<string, string>;
}

/** The plugin's list revision (`screen.sessions.list_revision`): every entry's id and revision, in order. */
function sessionListRevision(entries: readonly (readonly [string, string])[]): string {
  const digest = createHash("sha256").update("screen-sessions-revision-1");
  for (const [agentId, revision] of entries) digest.update(`\0${agentId}\0${revision}`);
  return digest.digest("hex");
}

/** A list to hold: one whose entries all carry a revision that, with their ids, gives the list's revision. */
function heldSessions(revision: unknown, sessions: readonly ScreenSession[]): HeldSessions | undefined {
  const entries = sessions.map(session => [session.agentId, (session as { readonly revision?: unknown }).revision] as const);
  if (typeof revision !== "string" || !entries.every((entry): entry is readonly [string, string] => typeof entry[1] === "string")) return undefined;
  const revisions = new Map(entries);
  return revisions.size === entries.length && sessionListRevision(entries) === revision ? { revision, sessions, revisions } : undefined;
}

/**
 * The held list after a `sessions --part` answer: unchanged, or every listed id in order with the printed entries
 * replacing the held ones (an added, removed or reordered session shows in `agentIds`). Undefined when the answer is
 * not one, or the merged list does not give the plugin's revision (the full list is read instead).
 */
function mergedSessions(held: HeldSessions, value: Record<string, unknown> | undefined): HeldSessions | undefined {
  if (value?.kind === "screen-sessions-unchanged") return value.revision === held.revision ? held : undefined;
  if (value?.kind !== "screen-sessions-part" || !Array.isArray(value.agentIds) || !Array.isArray(value.sessions)
    || !value.agentIds.every(agentId => typeof agentId === "string") || !value.sessions.every(validSession)) return undefined;
  const printed = new Map((value.sessions as ScreenSession[]).map(session => [session.agentId, session]));
  const kept = new Map(held.sessions.map(session => [session.agentId, session]));
  const sessions = (value.agentIds as string[]).map(agentId => printed.get(agentId) ?? kept.get(agentId));
  return sessions.every((session): session is ScreenSession => session !== undefined) ? heldSessions(value.revision, sessions) : undefined;
}

/** The page the snapshot holds is the one requested (another window may have written another page meanwhile). */
function matches(snapshot: HistorySnapshot, request: HistoryPageRequest): boolean {
  const selected = snapshot.conversation;
  if (!selected) return false;
  const conversation = request.conversation === "current" ? selected.current : request.conversation === "none" ? null : request.conversation;
  return selected.id === conversation && snapshot.page.before === (request.before ?? null)
    && snapshot.page.limit === (request.limit ?? null);
}

/** A `workerCommand` verdict as the plugin wrote it; undefined when it is not one. */
function verdictOf(value: unknown): WorkerCommandVerdict | undefined {
  const verdict = record(value);
  const text = (name: string): boolean => typeof verdict?.[name] === "string" && Boolean(verdict[name]);
  if (verdict?.allowed === false) return { allowed: false, reason: text("reason") ? String(verdict.reason) : "worker_command_unsupported" };
  if (verdict?.allowed !== true) return undefined;
  if (verdict.command === "steer" && text("loopId") && text("taskId") && text("runId")) return verdict as unknown as WorkerCommandVerdict;
  if (verdict.command === "revise" && text("loopId") && text("workflowId") && text("taskId") && text("runId")) return verdict as unknown as WorkerCommandVerdict;
  if (verdict.command === "start" && text("sourceLoopId")) return verdict as unknown as WorkerCommandVerdict;
  return undefined;
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse((await readManagedBytes(path, Infinity)).toString("utf8"));
}

export class ScreenClient {
  /** History pages the plugin writes for one agent: this window asks for them one at a time. */
  private readonly pending = new Map<string, Promise<unknown>>();
  private readonly positions = new Map<string, { readonly identity: string; readonly offset: number; readonly seq: number; readonly header: EventsHeader }>();

  private projectRefreshedAt = -Infinity;
  /**
   * The last parsed `tasks.json` and `project.json` and the identity of the file each was read from: the 9 MB list and the
   * 0.9 MB project snapshot are parsed once per write (performance D1, H).
   */
  private readonly parsed = new Map<string, { readonly identity: string; readonly document: Record<string, unknown> | undefined }>();
  /** Each project-wide kind whose snapshot lacked a needed part after this extension's plugin published it, and when. */
  private readonly mismatches = new Map<string, { readonly at: number; readonly mismatch: SnapshotMismatch }>();
  /** Each agent's last conversation list and the history basis it was read under. */
  private readonly conversationLists = new Map<string, { readonly basis: string; readonly conversations: readonly HistoryConversation[] }>();
  /** The last Main session list with its revisions (performance P); undefined until a plugin giving revisions answered. */
  private sessionList: HeldSessions | undefined;
  /** The plugin predates `sessions --part`: every session read is a full one. */
  private sessionPartsUnsupported = false;

  public constructor(private readonly ports: ScreenPorts, private readonly now: () => number = Date.now) {}

  /**
   * Every owner's helper numbers, from the project snapshot's `helpers` (unit P12): read as last published, without a
   * process. When one of `helpers` has no number there (its loop started since), `screen.py refresh --force` publishes
   * the project snapshot first, at most every 30 seconds.
   */
  public async helperNumbers(helpers: readonly string[] = []): Promise<HelperNumbers> {
    const shown = helperNumbersOf((await this.shownProject())?.helpers);
    const missing = unnumbered(shown, helpers);
    if (!missing.length || this.now() - this.projectRefreshedAt < PROJECT_REFRESH_MS) return shown;
    this.projectRefreshedAt = this.now();
    const output = await this.ports.run(["refresh", "--agent", missing[0]!, "--force"]);
    if (output.exitCode !== 0) return shown;
    return helperNumbersOf((await this.shownProject())?.helpers);
  }

  /**
   * The last outcome of each plugin background job (unit P12), as last published: the companion file
   * `project-background.json` each job writes, or the project snapshot's `background` where that is later
   * (`backgroundJobs`, performance H).
   */
  public async background(): Promise<Readonly<Record<string, JobTimes>>> {
    let companion: Record<string, unknown> | undefined;
    try { companion = record(await readJson(join(await this.ports.root(), PROJECT_BACKGROUND))); }
    catch (error) { if (!isMissingFile(error) && !(error instanceof SyntaxError)) throw error; }
    return backgroundJobs((await this.shownProject())?.background, companion?.kind === "project-background" ? companion.jobs : undefined);
  }

  /**
   * The project's task list (unit 30): read as published when it is current, else published first by
   * `screen.py refresh --project-only`. It is current when no loop change (`tasks` mark) and no run change of an agent it
   * follows (`agent.<id>` mark) waits to be published and it is within its `freshUntil`. Undefined when the plugin
   * publishes none (an older plugin). The list is read merged with its live file (`mergeTasks`, performance D1): the
   * runs' changing fields and the freshness the plugin published since its last full write of `tasks.json`.
   */
  public async tasks(): Promise<TasksSnapshot | undefined> {
    const current = async () => {
      const marks = await this.pendingMarks();
      if (marks.includes("tasks")) return false;
      const agents = marks.filter(mark => mark.startsWith("agent.")).map(mark => mark.slice(6));
      if (!agents.length) return true;
      const followed = await this.followed();
      return followed !== undefined && !followed.some(agent => agents.includes(agent));
    };
    const document = await this.sharedSnapshot("tasks", current);
    return document && Array.isArray(document.briefs) && record(document.origins) ? document as unknown as TasksSnapshot : undefined;
  }

  /**
   * The project's workflows (task loops) from the project snapshot (unit 30), published first by
   * `screen.py refresh --project-only` when a loop change waits (`project` mark) or it is past its `freshUntil`.
   */
  public async workflows(): Promise<readonly ProjectWorkflow[]> {
    const document = await this.sharedSnapshot("project", async () => !(await this.pendingMarks()).includes("project"));
    const workflows = Array.isArray(document?.workflows) ? document.workflows : [];
    return workflows.filter((entry): entry is ProjectWorkflow => typeof record(entry)?.loopId === "string" && typeof record(entry)?.workAgentId === "string");
  }

  /**
   * The orphaned task questions of the project snapshot (helper-ux HP L4): loops waiting for an answer no chat can give.
   * Empty when there are none or the plugin does not list them.
   */
  public async orphanQuestions(): Promise<readonly OrphanQuestion[]> {
    const document = await this.sharedSnapshot("project", async () => !(await this.pendingMarks()).includes("project"));
    const found = Array.isArray(document?.orphanQuestions) ? document.orphanQuestions : [];
    return found.filter((entry): entry is OrphanQuestion => typeof record(entry)?.loopId === "string"
      && typeof record(entry)?.workAgentId === "string" && typeof record(entry)?.reason === "string");
  }

  /**
   * The project-wide snapshot of this kind lacks a contract part this extension needs even after this extension's
   * plugin published it (helper-ux HP L2): the plugin is older than the extension. Undefined when it does not.
   */
  public mismatch(kind: "project" | "tasks" = "project"): SnapshotMismatch | undefined {
    return this.mismatches.get(kind)?.mismatch;
  }

  /** A project-wide snapshot: as published when current, else after the plugin publishes it (a failed publish shows the
   * last published one, if any). A snapshot without a needed contract part (an older plugin wrote it) is not current;
   * when this extension's plugin cannot add the part either, it is read as it is and asked again at most every 30 s. */
  private async sharedSnapshot(kind: "project" | "tasks", current: () => Promise<boolean>): Promise<Record<string, unknown> | undefined> {
    const read = async () => kind === "tasks" ? this.mergedTasks() : this.shownProject();
    const shown = await read();
    const fresh = typeof shown?.freshUntil === "string" ? Date.parse(shown.freshUntil) : undefined;
    const known = this.mismatches.get(kind);
    const complete = shown !== undefined && (!missingFeatures(shown).length
      || (known !== undefined && this.now() - known.at < PROJECT_REFRESH_MS && known.mismatch.pluginVersion === (shown.pluginVersion ?? null)));
    if (shown && complete && (fresh === undefined || fresh >= this.now()) && await current()) return shown;
    // Agent IDs never hold ":", so this queue key is the project's own. A snapshot without a needed part is rebuilt even
    // when the plugin finds it fresh: an older plugin's snapshot may be fresh by its own clock.
    const force = shown !== undefined && missingFeatures(shown).length > 0;
    const output = await this.queued(":project", () => this.ports.run(["refresh", "--project-only", ...(force ? ["--force"] : [])]));
    if (output.exitCode !== 0 && !shown) {
      let result: Record<string, unknown> | undefined;
      try { result = record(JSON.parse(output.stdout)); } catch { result = undefined; }
      const error = record(result?.error);
      throw new Error(typeof error?.message === "string" ? error.message : output.stderr.trim() || "Invalid screen refresh response.");
    }
    const published = await read();
    const missing = published ? missingFeatures(published) : [];
    if (published && missing.length) {
      this.mismatches.set(kind, { at: this.now(), mismatch: { kind, pluginVersion: typeof published.pluginVersion === "string" ? published.pluginVersion : null, missing } });
    } else if (published) this.mismatches.delete(kind);
    return published;
  }

  /**
   * The published task list merged with its live file (`mergeTasks`). A live file whose base is newer than the list read
   * means the list was rewritten in between: it is read again. One whose base is older belongs to an earlier list, whose
   * changing fields this list already holds.
   */
  private async mergedTasks(): Promise<Record<string, unknown> | undefined> {
    const root = await this.ports.root();
    let document: Record<string, unknown> | undefined;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      document = await this.published(root, "tasks");
      if (!document) return undefined;
      let live: Record<string, unknown> | undefined;
      try { live = record(await readJson(join(root, TASKS_LIVE))); }
      catch (error) { if (isMissingFile(error) || error instanceof SyntaxError) { return document; } throw error; }
      const base = live?.kind === "tasks-live" ? live.base : undefined;
      if (typeof base !== "number" || typeof document.revision !== "number" || base <= document.revision) return mergeTasks(document, live);
    }
    return document;
  }

  /**
   * A project-wide snapshot as published (`tasks.json`, `project.json`), parsed again only when its file changed (inode,
   * size and times, as `lstat` gives them). Callers never change the document.
   */
  private async published(root: string, kind: "tasks" | "project"): Promise<Record<string, unknown> | undefined> {
    const path = join(root, `${kind}.json`);
    const identity = async () => {
      try {
        const info = await lstat(path, { bigint: true });
        return { text: `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`, changedMs: Number((info.ctimeNs > info.mtimeNs ? info.ctimeNs : info.mtimeNs) / 1_000_000n) };
      } catch (error) { if (isMissingFile(error)) { return undefined; } throw error; }
    };
    const before = await identity();
    if (!before) return undefined;
    const kept = this.parsed.get(kind);
    if (kept?.identity === before.text) return kept.document;
    let document: Record<string, unknown> | undefined;
    try { document = record(await readJson(path)); }
    catch (error) { if (isMissingFile(error) || error instanceof SyntaxError) { return undefined; } throw error; }
    document = document?.kind === kind && compatibility(document) !== "unsupported" ? document : undefined;
    const after = await identity();
    // Kept only when the file did not change while it was read and its last change is older than a file-time tick.
    if (after?.text === before.text && before.changedMs < Date.now() - RACY_MS) this.parsed.set(kind, { identity: before.text, document });
    else this.parsed.delete(kind);
    return document;
  }

  /** The change marks waiting to be published (`screen/.changes`). */
  private async pendingMarks(): Promise<readonly string[]> {
    try { return await readdir(join(await this.ports.root(), ".changes")); }
    catch (error) { if (isMissingFile(error)) { return []; } throw error; }
  }

  /** The agents the published task list follows; undefined (every agent) when unreadable (`screen/tasks.py` `follows`). */
  private async followed(): Promise<readonly string[] | undefined> {
    try { return (await readFile(join(await this.ports.root(), TASKS_FOLLOWED), "utf8")).split(/\s+/).filter(Boolean); }
    catch (error) { return isMissingFile(error) ? [] : undefined; }
  }

  /** The project snapshot as last published, when it is of a version this extension draws (parsed once per write). */
  private async shownProject(): Promise<Record<string, unknown> | undefined> {
    return this.published(await this.ports.root(), "project");
  }

  /** One page of an agent's conversation: read as it is when current, else written by `screen.py history` first. */
  public async history(agentId: string, request: HistoryPageRequest): Promise<HistorySnapshot> {
    const shown = await this.currentAgent(agentId);
    if (shown && typeof shown.historyBasis === "string" && PAGE_TOKEN.test(shown.historyBasis)) {
      const page = await this.storedPage(agentId, shown.historyBasis, request);
      if (page) return page;
    }
    return this.queued(agentId, () => this.writtenPage(agentId, request));
  }

  /**
   * The agent's earlier conversations, newest first, each with its finished runs' requests (`screen.py conversations`,
   * single-uiux H), which title and search the chat's list. The last list is kept while the current agent snapshot
   * shows the history basis it was read under. A plugin without the command gives the agent snapshot's list (brought up
   * to date by `screen.py refresh` when it is not current), without requests.
   */
  public async conversations(agentId: string): Promise<readonly HistoryConversation[]> {
    const kept = this.conversationLists.get(agentId);
    if (kept && (await this.currentAgent(agentId))?.historyBasis === kept.basis) return kept.conversations;
    const output = await this.queued(agentId, () => this.ports.run(["conversations", "--agent", agentId]));
    let result: Record<string, unknown> | undefined;
    try { result = record(JSON.parse(output.stdout)); } catch { result = undefined; }
    const error = record(result?.error);
    if (result?.kind === "error" && error?.code === "invalid_arguments" && /invalid choice: 'conversations'/.test(String(error.message))) {
      const shown = await this.refreshedAgent(agentId, document => Array.isArray(document.conversations));
      if (!shown || !Array.isArray(shown.conversations)) throw new Error("The agent's conversation list is not available. Try again.");
      return shown.conversations;
    }
    const listed = output.exitCode === 0 ? conversationList(result, agentId) : undefined;
    if (!listed) {
      throw Object.assign(new Error(typeof error?.message === "string" ? error.message : output.stderr.trim() || "Invalid conversation list response."),
        typeof error?.code === "string" ? { code: error.code } : {});
    }
    this.conversationLists.set(agentId, listed);
    return listed.conversations;
  }

  /**
   * Every Main session of the project in one call (`screen.py sessions`): run count, running or waiting, last activity,
   * first requests and working helpers. Undefined when the plugin predates the command.
   *
   * Performance P: once a list with revisions is held, each call names the held entries (`--part --known`); the plugin
   * still reads every session and prints only whether the list is unchanged, or the ids with the entries that changed,
   * which replace the held ones. The list returned is the one a full call prints, at the same time.
   */
  public sessions(): Promise<readonly ScreenSession[] | undefined> {
    return this.queued(":sessions", async () => {
      const held = this.sessionPartsUnsupported ? undefined : this.sessionList;
      const merged = held ? await this.sessionPart(held) : undefined;
      return merged ?? this.fullSessions();
    });
  }

  /** The held list after `sessions --part`; undefined (read the full list) when it did not merge or `--part` is unknown. */
  private async sessionPart(held: HeldSessions): Promise<readonly ScreenSession[] | undefined> {
    const output = await this.ports.run(["sessions", "--part",
      ...[...held.revisions].flatMap(([agentId, revision]) => ["--known", `${agentId}=${revision}`])]);
    let result: Record<string, unknown> | undefined;
    try { result = record(JSON.parse(output.stdout)); } catch { result = undefined; }
    const error = record(result?.error);
    if (result?.kind === "error" && error?.code === "invalid_arguments" && /unrecognized arguments: --part/.test(String(error.message))) {
      this.sessionPartsUnsupported = true;
    } else {
      const merged = output.exitCode === 0 ? mergedSessions(held, result) : undefined;
      if (merged) {
        this.sessionList = merged;
        return merged.sessions;
      }
    }
    this.sessionList = undefined;
    return undefined;
  }

  /** The full `screen.py sessions` list, held with its revisions when the plugin gives them. */
  private async fullSessions(): Promise<readonly ScreenSession[] | undefined> {
    const output = await this.ports.run(["sessions"]);
    let result: Record<string, unknown> | undefined;
    try { result = record(JSON.parse(output.stdout)); } catch { result = undefined; }
    const error = record(result?.error);
    if (result?.kind === "error" && error?.code === "invalid_arguments" && /invalid choice: 'sessions'/.test(String(error.message))) return undefined;
    const listed = output.exitCode === 0 ? sessionList(result) : undefined;
    if (!listed) throw new Error(typeof error?.message === "string" ? error.message : output.stderr.trim() || "Invalid session list response.");
    this.sessionList = this.sessionPartsUnsupported ? undefined : heldSessions(result?.revision, listed);
    return listed;
  }

  /**
   * The agent's open decision as the plugin judges it (unit E2): the run whose decision the agent's next message answers
   * (`openDecision.actions.canAnswer` allowed `via: send`) and whether one click may approve it (`canApprove`). Undefined
   * when no decision is open, or when the open one is answered elsewhere (a task loop, `via: loop`).
   */
  public async decision(agentId: string): Promise<DecisionVerdict | undefined> {
    const shown = await this.refreshedAgent(agentId, document => "openDecision" in document);
    if (!shown || !("openDecision" in shown)) throw new Error("The agent's open decision is not available. Try again.");
    const open = record(shown.openDecision);
    const actions = record(open?.actions);
    const answer = record(actions?.canAnswer), approve = record(actions?.canApprove);
    if (!open || typeof open.runId !== "string" || answer?.allowed !== true || answer.via !== "send") return undefined;
    return { runId: open.runId, canApprove: approve?.allowed === true };
  }

  /**
   * The plugin's verdict on a Human instruction to this worker (unit E8): the agent snapshot's `actions.workerCommand`,
   * or for a rework the verdict the project snapshot gives the worker's newest task loop of that workflow and task.
   * Both are published first (`screen.py refresh --force`), so the verdict reads the worker's loops as they are now.
   */
  public async workerCommand(agentId: string, rework?: { readonly workflowId: string; readonly taskId: string }): Promise<WorkerCommandVerdict> {
    const output = await this.queued(agentId, () => this.ports.run(["refresh", "--agent", agentId, "--force"]));
    let result: Record<string, unknown> | undefined;
    try { result = record(JSON.parse(output.stdout)); } catch { result = undefined; }
    if (output.exitCode !== 0 || result?.kind !== "screen-refresh") {
      const error = record(result?.error);
      throw Object.assign(new Error(typeof error?.message === "string" ? error.message : output.stderr.trim() || "Invalid screen refresh response."),
        typeof error?.code === "string" ? { code: error.code } : {});
    }
    const unsupported = { allowed: false, reason: "worker_command_unsupported" } as const;
    if (!rework) return verdictOf(record(record((await this.shownAgent(agentId)) as unknown)?.actions)?.workerCommand) ?? unsupported;
    // Each task loop of the workflow carries the verdict on revising its own task: the one naming this task decides;
    // otherwise a refusal of the workflow's loops (busy worker, nothing to revise) says why; none means another worker's.
    const shown = (await this.shownProject())?.workflows;
    const loops = (Array.isArray(shown) ? shown : []).map(record)
      .filter(entry => entry?.workAgentId === agentId && entry.workflowId === rework.workflowId)
      .sort((left, right) => String(right?.createdAt ?? "").localeCompare(String(left?.createdAt ?? "")))
      .map(entry => ({ task: entry?.currentTaskId, verdict: verdictOf(record(entry?.actions)?.workerCommand) }));
    return loops.find(loop => loop.verdict?.allowed && loop.verdict.command === "revise" && loop.verdict.taskId === rework.taskId)?.verdict
      ?? [...loops.filter(loop => loop.task === rework.taskId), ...loops].find(loop => loop.verdict && !loop.verdict.allowed)?.verdict
      ?? { allowed: false, reason: "worker_rework_scope" };
  }

  /**
   * The run as the agent snapshot last showed it (unit E3), or undefined when the snapshot does not show it (neither
   * active, with an open decision, nor the latest run) or is missing. Each run status transition is published when it
   * happens (CLI commands at exit, the run worker at each transition), so a pending change mark (a progress write) does
   * not leave a shown run's status behind, and a snapshot past its `freshUntil` still shows the last published status.
   */
  public async run(agentId: string, runId: string): Promise<AgentRunSummary | undefined> {
    const shown = await this.shownAgent(agentId);
    if (!shown) return undefined;
    const found = [...(Array.isArray(shown.runs) ? shown.runs : []), ...(shown.latestRun ? [shown.latestRun] : [])]
      .find(run => record(run)?.runId === runId);
    if (!found || typeof found.status !== "string") return undefined;
    // An active run whose snapshot nobody rewrote for its whole `freshUntil`: let the plugin read the run's liveness.
    const fresh = typeof shown.freshUntil === "string" ? Date.parse(shown.freshUntil) : undefined;
    return found.judgement?.active && fresh !== undefined && !(fresh >= this.now()) ? undefined : found;
  }

  /**
   * The agent's inputs the queue ledger lists (unit E11): waiting, being sent, or failed before a run took them. Read
   * from the current agent snapshot (the ledger marks it changed at each write); none when the agent has no snapshot.
   */
  public async queue(agentId: string): Promise<readonly ScreenQueueItem[]> {
    let shown: AgentSnapshot | undefined;
    try { shown = await this.refreshedAgent(agentId, () => true); }
    catch (error) { if ((error as { code?: unknown }).code === "agent_not_found") { return []; } throw error; }
    return Array.isArray(shown?.queue?.items) ? shown.queue.items : [];
  }

  /**
   * The agent's newest active run (plugin `activeRun`, unit P9), read when a chat reconnects: from the current agent
   * snapshot, brought up to date first by `screen.py refresh` when a state change is not published yet.
   */
  public async activeRun(agentId: string): Promise<{ readonly runId: string; readonly acceptedAt?: string } | undefined> {
    let shown: AgentSnapshot | undefined;
    try { shown = await this.refreshedAgent(agentId, document => "activeRun" in document); }
    catch (error) { if ((error as { code?: unknown }).code === "agent_not_found") { return undefined; } throw error; } // No run yet.
    if (!shown || !("activeRun" in shown)) throw new Error("The agent's active run is not available. Try again.");
    const active = record(shown.activeRun);
    return typeof active?.runId === "string" ? { runId: active.runId, ...(typeof active.acceptedAt === "string" ? { acceptedAt: active.acceptedAt } : {}) } : undefined;
  }

  /**
   * A run's display events after `after` (its `seq`), from the run's `events` snapshot. Undefined while the snapshot
   * does not exist yet (the run worker or the next publish writes it); with `ensure`, `screen.py show --kind events`
   * writes it first, for a run no screen followed.
   */
  public async events(agentId: string, runId: string, after: number, ensure = false): Promise<RunEvents | undefined> {
    const path = join(await this.ports.root(), "events", agentId, `${runId}.jsonl`);
    let info;
    try { info = await lstat(path); }
    catch (error) {
      if (!isMissingFile(error)) throw error;
      this.positions.delete(path);
      if (!ensure) return undefined;
      const output = await this.ports.run(["show", "--kind", "events", "--agent", agentId, "--run-id", runId, "--after", "0"]);
      if (output.exitCode !== 0) return undefined;
      return this.events(agentId, runId, after);
    }
    const identity = `${info.dev}:${info.ino}`;
    const known = this.positions.get(path);
    // Resume where the last read ended when it read up to this `seq` of the same file; otherwise read it from the start.
    const resume = known && known.identity === identity && known.seq === after && info.size >= known.offset ? known : undefined;
    if (resume && info.size === resume.offset) return { header: resume.header, events: [], seq: after };
    const start = resume?.offset ?? 0;
    const bytes = await readManagedBytes(path, MAX_EVENTS_BYTES, start, identity);
    const end = bytes.lastIndexOf(10) + 1;
    let header = resume?.header;
    let seq = after;
    const events: ScreenEvent[] = [];
    for (const line of bytes.subarray(0, end).toString("utf8").split("\n")) {
      if (!line.trim()) continue;
      const value = record(JSON.parse(line));
      if (!value || !Number.isSafeInteger(value.seq)) throw new Error("Invalid run events snapshot.");
      if (value.seq === 0) {
        if (value.kind !== "events" || value.agentId !== agentId || value.runId !== runId) throw new Error("Invalid run events snapshot.");
        if (compatibility(value) === "unsupported") {
          throw new Error("The run events snapshot has a schema version this extension cannot show. Update Agent Factory.");
        }
        header = value as unknown as EventsHeader;
      } else if ((value.seq as number) > seq && typeof value.type === "string") {
        events.push(value as ScreenEvent);
        seq = value.seq as number;
      }
    }
    if (!header) return undefined;
    this.positions.delete(path);
    this.positions.set(path, { identity, offset: start + end, seq, header });
    while (this.positions.size > POSITIONS) this.positions.delete(this.positions.keys().next().value!);
    return { header, events, seq };
  }

  /** The agent snapshot as last published: present and of a version this extension draws (change marks and
   * `freshUntil` aside). */
  private async shownAgent(agentId: string): Promise<AgentSnapshot | undefined> {
    let document: Record<string, unknown> | undefined;
    try { document = record(await readJson(join(await this.ports.root(), "agents", `${agentId}.json`))); }
    catch (error) { if (isMissingFile(error)) { return undefined; } throw error; }
    if (!document || document.kind !== "agent" || document.agentId !== agentId || compatibility(document) === "unsupported") return undefined;
    return document as unknown as AgentSnapshot;
  }

  /** The current agent snapshot when it has the fields asked for; otherwise `screen.py refresh` writes it first. */
  private async refreshedAgent(agentId: string, has: (document: AgentSnapshot) => boolean): Promise<AgentSnapshot | undefined> {
    const shown = await this.currentAgent(agentId);
    if (shown && has(shown)) return shown;
    const output = await this.queued(agentId, () => this.ports.run(["refresh", "--agent", agentId, "--force"]));
    let result: Record<string, unknown> | undefined;
    try { result = record(JSON.parse(output.stdout)); } catch { result = undefined; }
    if (output.exitCode !== 0 || result?.kind !== "screen-refresh") {
      const error = record(result?.error);
      throw Object.assign(new Error(typeof error?.message === "string" ? error.message : output.stderr.trim() || "Invalid screen refresh response."),
        typeof error?.code === "string" ? { code: error.code } : {});
    }
    return this.currentAgent(agentId);
  }

  /** The agent snapshot when it is current; undefined when it is missing, behind, past its freshUntil or of another version. */
  private async currentAgent(agentId: string): Promise<AgentSnapshot | undefined> {
    const root = await this.ports.root();
    try {
      await lstat(join(root, ".changes", `agent.${agentId}`));
      return undefined; // A state write the plugin has not published yet.
    } catch (error) { if (!isMissingFile(error)) return undefined; }
    let document: Record<string, unknown> | undefined;
    try { document = record(await readJson(join(root, "agents", `${agentId}.json`))); } catch { return undefined; }
    if (!document || document.kind !== "agent" || document.agentId !== agentId || compatibility(document) === "unsupported") return undefined;
    const fresh = typeof document.freshUntil === "string" ? Date.parse(document.freshUntil) : undefined;
    if (fresh !== undefined && !(fresh >= this.now())) return undefined;
    return document as unknown as AgentSnapshot;
  }

  /**
   * The revision of the agent snapshot when no change of the agent waits to be published (unit 30 lane 2): what the
   * plugin printed about the agent's runs and session (`screen.py runs`) at this revision is still current. Undefined
   * when a change mark waits, or the snapshot is of a version this extension does not draw or unreadable.
   *
   * `ABSENT_AGENT` (0, never a published revision) when neither a snapshot nor a change mark of the agent exists: a
   * deleted or never-written agent. Every state write of an agent leaves its mark (`storage/screen_changes.py`), so
   * nothing printed about it can change until a mark or a snapshot appears, which ends this answer.
   */
  public async agentRevision(agentId: string): Promise<number | undefined> {
    const root = await this.ports.root();
    try { await lstat(join(root, ".changes", `agent.${agentId}`)); return undefined; }
    catch (error) { if (!isMissingFile(error)) return undefined; }
    let document: Record<string, unknown> | undefined;
    try { document = record(await readJson(join(root, "agents", `${agentId}.json`))); }
    catch (error) { return isMissingFile(error) ? ABSENT_AGENT : undefined; }
    if (!document || document.kind !== "agent" || document.agentId !== agentId || compatibility(document) === "unsupported") return undefined;
    const revision = document.revision;
    return typeof revision === "number" && Number.isSafeInteger(revision) && revision > 0 ? revision : undefined;
  }

  /** A page already kept under the agent's current history basis, or undefined. */
  private async storedPage(agentId: string, basis: string, request: HistoryPageRequest): Promise<HistorySnapshot | undefined> {
    const path = join(await this.ports.root(), "history", agentId, basis, `${pageKey(request)}.json`);
    try {
      const page = historySnapshot(await readJson(path), agentId);
      return page.basis === basis && matches(page, request) ? page : undefined;
    } catch { return undefined; }
  }

  private queued<T>(agentId: string, read: () => Promise<T>): Promise<T> {
    const next = (this.pending.get(agentId) ?? Promise.resolve()).catch(() => undefined).then(read);
    this.pending.set(agentId, next);
    void next.catch(() => undefined).finally(() => { if (this.pending.get(agentId) === next) this.pending.delete(agentId); });
    return next;
  }

  private async writtenPage(agentId: string, request: HistoryPageRequest): Promise<HistorySnapshot> {
    const args = ["history", "--agent", agentId, "--conversation", request.conversation, ...(request.before ? ["--before", request.before] : []),
      ...(request.limit === undefined ? ["--all"] : ["--limit", String(request.limit)])];
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const output = await this.ports.run(args);
      let result: Record<string, unknown> | undefined;
      try { result = record(JSON.parse(output.stdout)); } catch { result = undefined; }
      if (output.exitCode !== 0 || result?.kind !== "screen-history") {
        const error = record(result?.error);
        throw new Error(typeof error?.message === "string" ? error.message : output.stderr.trim() || "Invalid conversation history response.");
      }
      const folder = join(await this.ports.root(), "history", agentId) + sep;
      if (typeof result.path !== "string" || !resolve(result.path).startsWith(folder) || !Number.isSafeInteger(result.revision)) {
        throw new Error("Invalid conversation history response.");
      }
      let snapshot: HistorySnapshot;
      try { snapshot = historySnapshot(await readJson(resolve(result.path)), agentId); }
      catch (error) { if (isMissingFile(error)) { continue; } throw error; } // A newer basis removed it meanwhile.
      if (snapshot.revision >= (result.revision as number) && matches(snapshot, request)) return snapshot;
    }
    throw new Error("The conversation history page changed while it was read. Try again.");
  }
}
