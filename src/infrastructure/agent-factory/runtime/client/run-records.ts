/**
 * Run and session projections from the plugin (`screen.py runs`, refactoring unit 30 lane 2): the client reads an
 * agent's session and its runs' state, card evidence, request, report and record files through them, never from the
 * records. What the plugin printed about an agent stays current while the agent snapshot keeps the revision the answer
 * names and no change of the agent waits (`ScreenClient.agentRevision`), so a refresh that finds nothing changed starts
 * no process; the asked items an agent changed since are read again in one call (while a change of it still waits to be
 * published, at most once a second). An agent with neither a snapshot nor a waiting change (deleted, or never written)
 * keeps its answer until either appears, and is asked again at most once a minute besides.
 *
 * The items asked in one turn of the event loop (a refresh reading many runs and sessions side by side) are read in
 * one `screen.py runs` call with repeated `--run`, `--latest` and `--session`; an item already being read is not asked
 * again. When a joined call fails, each caller's items are read again on their own, so one caller's failure is its own.
 */
import type { ProcessOutput } from "../records/process";

/** A run as the plugin projects it (`runtime/screen/runs.py`). */
export interface RunProjection {
  readonly found: boolean;
  /** Where the run writes its own report (whether or not it has yet). */
  readonly resultFile?: string;
  readonly runId?: string;
  readonly run?: Readonly<Record<string, unknown>>;
  /** Receipt and verification bound to the run, its error message and its report's beginning (`lead`). */
  readonly card?: { readonly receipt?: unknown; readonly verification?: unknown; readonly error?: string;
    readonly result?: { readonly availability: "recorded" | "missing" | "error"; readonly lead?: string } };
  readonly request?: DocumentText;
  readonly result?: DocumentText;
  readonly files?: readonly { readonly name: string; readonly path: string }[];
  readonly loop?: Readonly<Record<string, unknown>> | null;
}

/** A run's request or report text; a report names the path it was read from. */
export interface DocumentText { readonly availability: "recorded" | "missing" | "error"; readonly text?: string; readonly error?: string; readonly path?: string }

/** An agent's session as the plugin projects it. */
export interface SessionProjection { readonly found: boolean; readonly session?: Readonly<Record<string, unknown>> }

/** What one uncached call asks besides the cached run, latest-run and session items. */
export interface DocumentRequest {
  readonly runs: readonly (readonly [string, string])[];
  readonly request?: boolean;
  readonly result?: boolean;
  readonly files?: boolean;
  readonly loop?: boolean;
  readonly loopStates?: readonly (readonly [string, string])[];
}

export interface RunRecordPorts {
  run(args: readonly string[]): Promise<ProcessOutput>;
  /** The agent snapshot revision while no change of the agent waits; 0 while it has neither a snapshot nor a waiting
   * change (`ScreenClient.agentRevision`). */
  revision(agentId: string): Promise<number | undefined>;
}

interface Answer {
  readonly revisions: Readonly<Record<string, number | null>>;
  readonly runs: readonly (RunProjection & { readonly agentId: string; readonly runId: string })[];
  readonly latest: Readonly<Record<string, RunProjection>>;
  readonly sessions: Readonly<Record<string, SessionProjection>>;
  readonly loops: readonly LoopStatePath[];
}

/** A task loop's state file as the plugin found it (`--loop-state`). */
export interface LoopStatePath { readonly workAgentId: string; readonly loopId: string; readonly found: boolean; readonly statePath: string }

/** Cached items kept at most; the oldest is read again when it is asked for. */
const RETAINED = 1_024;
/** An agent whose change waits to be published is read again at most this often (one refresh asks for it several times). */
const REREAD_MS = 1_000;
/** The port's revision of an agent with neither a snapshot nor a waiting change (`ScreenClient.agentRevision`). */
const ABSENT = 0;
/** An absent agent is asked again this often even without a change mark (a mark is a hint the plugin may lose). */
const ABSENT_REREAD_MS = 60_000;

type Kind = "run" | "latest" | "session";
type Item = readonly [Kind, string, string];
type Value = RunProjection | SessionProjection;
const itemKey = ([kind, agentId, runId]: Item) => `${kind}:${agentId}/${runId}`;
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export class RunRecords {
  private readonly cached = new Map<string, { readonly revision: number; readonly at: number; readonly value: Value }>();
  /** The items asked in this turn of the event loop, read together once it ends. */
  private batch?: { readonly groups: Item[][]; readonly done: Promise<readonly (Map<string, Value> | { readonly error: unknown })[]> };
  /** Items being read by a call already started, and the values it reads. */
  private readonly reading = new Map<string, { readonly read: Promise<Map<string, Value>>; readonly revision: number | undefined }>();

  public constructor(private readonly ports: RunRecordPorts, private readonly now: () => number = Date.now) {}

  /** One run with its card evidence; `found: false` when the plugin has no readable state of it. */
  public async run(agentId: string, runId: string): Promise<RunProjection> {
    return (await this.fetch({ runs: [[agentId, runId]] })).runs.get(`${agentId}/${runId}`)!;
  }

  /** The agent's newest run that has a status (among its newest 100), with its card evidence. */
  public async latest(agentId: string): Promise<RunProjection> {
    return (await this.fetch({ latest: [agentId] })).latest.get(agentId)!;
  }

  public async session(agentId: string): Promise<SessionProjection> {
    return (await this.fetch({ sessions: [agentId] })).sessions.get(agentId)!;
  }

  /** Runs, latest runs and sessions; the items not current in the cache are read with the others asked meanwhile. */
  public async fetch(asked: { readonly runs?: readonly (readonly [string, string])[]; readonly latest?: readonly string[]; readonly sessions?: readonly string[] }): Promise<{
    readonly runs: ReadonlyMap<string, RunProjection>; readonly latest: ReadonlyMap<string, RunProjection>; readonly sessions: ReadonlyMap<string, SessionProjection>;
  }> {
    const items: Item[] = [...(asked.runs ?? []).map(([agentId, runId]) => ["run", agentId, runId] as const),
      ...(asked.latest ?? []).map(agentId => ["latest", agentId, ""] as const),
      ...(asked.sessions ?? []).map(agentId => ["session", agentId, ""] as const)];
    const values = items.length ? await this.join(items) : new Map<string, Value>();
    const read = (item: Item) => values.get(itemKey(item)) ?? { found: false };
    return {
      runs: new Map((asked.runs ?? []).map(([agentId, runId]) => [`${agentId}/${runId}`, read(["run", agentId, runId]) as RunProjection])),
      latest: new Map((asked.latest ?? []).map(agentId => [agentId, read(["latest", agentId, ""]) as RunProjection])),
      sessions: new Map((asked.sessions ?? []).map(agentId => [agentId, read(["session", agentId, ""]) as SessionProjection]))
    };
  }

  /** Adds one caller's items to this turn's batch and answers with their values. */
  private async join(items: Item[]): Promise<Map<string, Value>> {
    let batch = this.batch;
    if (!batch) {
      const groups: Item[][] = [];
      const done = new Promise<void>(resolve => setImmediate(resolve)).then(() => {
        if (this.batch === created) this.batch = undefined;
        return this.settle(groups);
      });
      const created = { groups, done };
      batch = this.batch = created;
    }
    const index = batch.groups.push(items) - 1;
    const answer = (await batch.done)[index]!;
    if (answer instanceof Map) return answer;
    throw (answer as { readonly error: unknown }).error;
  }

  /** Reads the batch's items in one call; when it fails and it joined several callers, each caller's items alone. */
  private async settle(groups: readonly Item[][]): Promise<readonly (Map<string, Value> | { readonly error: unknown })[]> {
    try {
      const values = await this.load(groups.flat());
      return groups.map(() => values);
    } catch (error) {
      if (groups.length === 1) return [{ error }];
      return Promise.all(groups.map(group => this.load(group).catch((failure: unknown) => ({ error: failure }))));
    }
  }

  private async load(items: readonly Item[]): Promise<Map<string, Value>> {
    const unique = [...new Map(items.map(item => [itemKey(item), item])).values()];
    const agents = [...new Set(unique.map(([, agentId]) => agentId))];
    const revisions = new Map(await Promise.all(agents.map(async agentId => [agentId, await this.ports.revision(agentId)] as const)));
    // A call already reading an item answers it when it started under the revision seen now (a change since is read anew).
    const shared = (item: Item) => {
      const reading = this.reading.get(itemKey(item));
      const revision = revisions.get(item[1]);
      return reading && revision !== undefined && Object.is(reading.revision, revision) ? reading.read : undefined;
    };
    const missing = unique.filter(item => !shared(item) && !this.current(item, revisions.get(item[1])));
    const waits = new Set(unique.flatMap(item => shared(item) ?? []));
    if (missing.length) {
      const release = () => {
        for (const item of missing) if (this.reading.get(itemKey(item))?.read === read) this.reading.delete(itemKey(item));
      };
      const read: Promise<Map<string, Value>> = this.call([...missing.flatMap(([kind, agentId, runId]) =>
        kind === "run" ? ["--run", `${agentId}/${runId}`] : kind === "latest" ? ["--latest", agentId] : ["--session", agentId]), "--card"])
        .then(answer => { release(); return this.keep(answer, revisions); }, (error: unknown) => { release(); throw error; });
      for (const item of missing) this.reading.set(itemKey(item), { read, revision: revisions.get(item[1]) });
      waits.add(read);
    }
    const values = new Map<string, Value>();
    for (const answer of await Promise.all(waits)) for (const [key, value] of answer) values.set(key, value);
    for (const item of unique) {
      const key = itemKey(item);
      const kept = this.cached.get(key)?.value;
      if (!values.has(key) && kept) values.set(key, kept);
    }
    return values;
  }

  /** Whether the cached answer of an item still stands at the agent's current revision. */
  private current(item: Item, revision: number | undefined): boolean {
    const kept = this.cached.get(itemKey(item));
    if (!kept) return false;
    // A published change is read at once; one still waiting to be published, at most once a second.
    if (revision === undefined) return this.now() - kept.at < REREAD_MS;
    if (revision === ABSENT && kept.revision === ABSENT) return this.now() - kept.at < ABSENT_REREAD_MS;
    return kept.revision === revision;
  }

  /** Caches the answer's items under the revision the plugin named (or `ABSENT` for an agent still absent). */
  private keep(answer: Answer, asked: ReadonlyMap<string, number | undefined>): Map<string, Value> {
    const values = new Map<string, Value>();
    const put = (kind: Kind, agentId: string, runId: string, value: Value | undefined) => {
      if (!value) return;
      const named = answer.revisions[agentId];
      // An agent the plugin has no snapshot of was absent before the call too: no change of it waited, so a later one
      // leaves a mark. Otherwise a missing revision (NaN matches none) is read again next time.
      let revision = typeof named === "number" ? named : NaN;
      if (named == null && asked.get(agentId) === ABSENT) revision = ABSENT;
      const key = itemKey([kind, agentId, runId]);
      this.cached.delete(key);
      this.cached.set(key, { revision, at: this.now(), value });
      values.set(key, value);
    };
    for (const item of answer.runs) put("run", item.agentId, item.runId, item);
    for (const [agentId, value] of Object.entries(answer.latest)) put("latest", agentId, "", value);
    for (const [agentId, value] of Object.entries(answer.sessions)) put("session", agentId, "", value);
    while (this.cached.size > RETAINED) this.cached.delete(this.cached.keys().next().value!);
    return values;
  }

  /** Runs with their documents, record files or task loop, and task loop state paths; never cached. */
  public async documents(asked: DocumentRequest): Promise<{ readonly runs: readonly RunProjection[]; readonly loops: readonly LoopStatePath[] }> {
    const answer = await this.call([...asked.runs.flatMap(([agentId, runId]) => ["--run", `${agentId}/${runId}`]),
      ...(asked.loopStates ?? []).flatMap(([worker, loopId]) => ["--loop-state", `${worker}/${loopId}`]),
      ...(asked.request ? ["--request"] : []), ...(asked.result ? ["--result"] : []), ...(asked.files ? ["--files"] : []),
      ...(asked.loop ? ["--loop"] : [])]);
    return { runs: answer.runs, loops: answer.loops };
  }

  /** Forget every cached item (a deletion or a new binding). */
  public clear(): void {
    this.cached.clear();
    this.reading.clear();
  }

  private async call(args: readonly string[]): Promise<Answer> {
    const output = await this.ports.run(["runs", ...args]);
    let value: Record<string, unknown> | undefined;
    try { value = record(JSON.parse(output.stdout)); } catch { value = undefined; }
    if (output.exitCode !== 0 || value?.kind !== "screen-runs") {
      const error = record(value?.error);
      throw Object.assign(new Error(typeof error?.message === "string" ? error.message : output.stderr.trim() || "Invalid run projection response."),
        typeof error?.code === "string" ? { code: error.code } : {});
    }
    return { revisions: record(value.revisions) as Answer["revisions"] ?? {}, runs: Array.isArray(value.runs) ? value.runs as Answer["runs"] : [],
      latest: record(value.latest) as Answer["latest"] ?? {}, sessions: record(value.sessions) as Answer["sessions"] ?? {},
      loops: Array.isArray(value.loops) ? value.loops as LoopStatePath[] : [] };
  }
}
