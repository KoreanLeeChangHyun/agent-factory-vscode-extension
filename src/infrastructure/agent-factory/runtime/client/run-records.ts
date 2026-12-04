/**
 * Run and session projections from the plugin (`screen.py runs`, refactoring unit 30 lane 2): the client reads an
 * agent's session and its runs' state, card evidence, request, report and record files through them, never from the
 * records. What the plugin printed about an agent stays current while the agent snapshot keeps the revision the answer
 * names and no change of the agent waits (`ScreenClient.agentRevision`), so a refresh that finds nothing changed starts
 * no process; the asked items an agent changed since are read again in one call (while a change of it still waits to be
 * published, at most once a second).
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
  /** The agent snapshot revision while no change of the agent waits (`ScreenClient.agentRevision`). */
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
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export class RunRecords {
  private readonly cached = new Map<string, { readonly revision: number; readonly at: number; readonly value: RunProjection | SessionProjection }>();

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

  /** Runs, latest runs and sessions in one call for the items not current in the cache. */
  public async fetch(asked: { readonly runs?: readonly (readonly [string, string])[]; readonly latest?: readonly string[]; readonly sessions?: readonly string[] }): Promise<{
    readonly runs: ReadonlyMap<string, RunProjection>; readonly latest: ReadonlyMap<string, RunProjection>; readonly sessions: ReadonlyMap<string, SessionProjection>;
  }> {
    const keys = [...(asked.runs ?? []).map(([agentId, runId]) => ["run", agentId, runId] as const),
      ...(asked.latest ?? []).map(agentId => ["latest", agentId, ""] as const),
      ...(asked.sessions ?? []).map(agentId => ["session", agentId, ""] as const)];
    const revisions = new Map<string, number | undefined>();
    for (const agentId of new Set(keys.map(([, agentId]) => agentId))) revisions.set(agentId, await this.ports.revision(agentId));
    const missing = keys.filter(([kind, agentId, runId]) => {
      const kept = this.cached.get(`${kind}:${agentId}/${runId}`);
      const current = revisions.get(agentId);
      // A published change is read at once; one still waiting to be published, at most once a second.
      return !kept || (current === undefined ? this.now() - kept.at >= REREAD_MS : kept.revision !== current);
    });
    if (missing.length) {
      const answer = await this.call([...missing.flatMap(([kind, agentId, runId]) =>
        kind === "run" ? ["--run", `${agentId}/${runId}`] : kind === "latest" ? ["--latest", agentId] : ["--session", agentId]), "--card"]);
      const keep = (kind: string, agentId: string, runId: string, value: RunProjection | SessionProjection | undefined) => {
        if (!value) return;
        const revision = answer.revisions[agentId];
        const key = `${kind}:${agentId}/${runId}`;
        this.cached.delete(key);
        // An agent the plugin has no snapshot of (NaN matches no revision) is read again next time.
        this.cached.set(key, { revision: typeof revision === "number" ? revision : NaN, at: this.now(), value });
      };
      for (const item of answer.runs) keep("run", item.agentId, item.runId, item);
      for (const [agentId, value] of Object.entries(answer.latest)) keep("latest", agentId, "", value);
      for (const [agentId, value] of Object.entries(answer.sessions)) keep("session", agentId, "", value);
      while (this.cached.size > RETAINED) this.cached.delete(this.cached.keys().next().value!);
    }
    const read = (kind: string, agentId: string, runId: string) => this.cached.get(`${kind}:${agentId}/${runId}`)?.value ?? { found: false };
    return {
      runs: new Map((asked.runs ?? []).map(([agentId, runId]) => [`${agentId}/${runId}`, read("run", agentId, runId) as RunProjection])),
      latest: new Map((asked.latest ?? []).map(agentId => [agentId, read("latest", agentId, "") as RunProjection])),
      sessions: new Map((asked.sessions ?? []).map(agentId => [agentId, read("session", agentId, "") as SessionProjection]))
    };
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
