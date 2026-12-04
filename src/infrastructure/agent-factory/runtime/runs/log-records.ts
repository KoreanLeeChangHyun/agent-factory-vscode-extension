/**
 * The run-log screens' records, read by the plugin (unit 30 마무리, lane 1): `screen.py log-catalog`, `log-records` and
 * `log-requests` (plugin runtime/screen/run_logs.py). The plugin opens the run files and reports each one as recorded
 * (with its text), missing or unreadable; this extension names no run file and keeps the presentation: titles,
 * summaries, steps, filters and paging (`logs.ts`, `log-steps.ts`, `usage-analysis.ts`).
 */
import type { LogIssue, UsageResource } from "../../../../protocol/messages";

/** What the screens need from their owner: run `screen.py` with the project binding. */
export interface RunLogPorts {
  run(args: readonly string[]): Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }>;
}

/** One run file as the plugin read it; `source` is the file's name, shown in rows and issues. */
export type RunDocument =
  | { readonly source: string; readonly status: "recorded"; readonly text: string; readonly stamp: string; readonly modifiedAt: string }
  | { readonly source: string; readonly status: "missing" }
  | { readonly source: string; readonly status: "error"; readonly error: string };

/** The skills and documents a run's completed tool calls read, from its provider events. */
export type RunResources =
  | { readonly source: string; readonly status: "recorded"; readonly resources: UsageResource[]; readonly partial: boolean }
  | { readonly source: string; readonly status: "missing" }
  | { readonly source: string; readonly status: "error"; readonly error: string };

export interface CatalogRun {
  readonly agentId: string;
  readonly runId: string;
  readonly state: RunDocument;
  readonly receipt: RunDocument;
  readonly request: RunDocument;
  readonly result: RunDocument;
  readonly analysis?: RunResources;
}

/** What a source records: the run's request, state, receipt, result and trace error, its event streams, or a snapshot. */
export type RecordKind = "request" | "state" | "events" | "trace" | "provider" | "receipt" | "result" | "trace-error" | "snapshot";

/** A non-blank line of a line source; `observed` is when the trace saw a provider event arrive, `tail` a last line without its newline. */
export interface RecordLine {
  readonly line: number;
  readonly text: string;
  readonly observed?: { readonly at?: string; readonly durationMs?: number };
  readonly tail?: true;
}

/**
 * One log source of a run, in the screen's order (`rank`). `expected` says when a missing source is reported: always,
 * when the run finished (receipts and results of delegated runs), or never (sources older runs do not have).
 * A recorded whole file carries `text`, or `omitted` when the filters cannot show it; a line source carries `lines`.
 */
export interface RunSource {
  readonly source: string;
  readonly record: RecordKind;
  readonly rank: number;
  readonly expected: "always" | "when-finished" | "never";
  readonly status: "recorded" | "missing" | "error";
  readonly error?: string;
  readonly modifiedAt?: string;
  readonly text?: string;
  readonly omitted?: true;
  readonly lines?: readonly RecordLine[];
  readonly completed?: readonly string[];
}

export interface RunRecords {
  readonly agentId: string;
  readonly runId: string;
  readonly snapshots?: { readonly status: "error"; readonly error: string };
  readonly sources: readonly RunSource[];
}

/** The screen's filters the plugin pre-selects lines with; the screen applies its own filters again. */
export interface RecordFilters {
  readonly search?: string;
  readonly event?: string;
  readonly errorsOnly?: boolean;
  /** The provider wire transcript's lines, which the step view shows only when asked or searched. */
  readonly lowLevel?: boolean;
}

async function call(ports: RunLogPorts, args: readonly string[]): Promise<Record<string, unknown>> {
  const output = await ports.run(args);
  let value: unknown;
  try { value = JSON.parse(output.stdout); } catch { value = undefined; }
  const result = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  if (output.exitCode !== 0 || !result || result.kind === "error") {
    const failure = result?.error && typeof result.error === "object" ? (result.error as Record<string, unknown>).message : undefined;
    throw new Error(typeof failure === "string" && failure ? failure : output.stderr.trim() || `screen.py ${args[0]} failed`);
  }
  return result;
}

/** Every run with its state, receipt, request and result (and read resources with `analysis`), and the agents whose runs could not be listed. */
export async function logCatalog(ports: RunLogPorts, analysis: boolean): Promise<{ runs: CatalogRun[]; issues: LogIssue[] }> {
  const value = await call(ports, ["log-catalog", ...(analysis ? ["--analysis"] : [])]);
  return { runs: Array.isArray(value.runs) ? value.runs as CatalogRun[] : [], issues: Array.isArray(value.issues) ? value.issues as LogIssue[] : [] };
}

/** The log sources of these runs, in the given order. */
export async function logRecords(ports: RunLogPorts, runs: readonly { agentId: string; runId: string }[], filters: RecordFilters = {}): Promise<RunRecords[]> {
  if (!runs.length) return [];
  const value = await call(ports, ["log-records", ...runs.map(run => `--run=${run.agentId}/${run.runId}`),
    // `--option=value`, so a value that begins with "-" stays a value.
    ...(filters.search ? [`--search=${filters.search}`] : []), ...(filters.event ? [`--event=${filters.event}`] : []),
    ...(filters.errorsOnly ? ["--errors-only"] : []), ...(filters.lowLevel ? ["--low-level"] : [])]);
  return Array.isArray(value.runs) ? value.runs as RunRecords[] : [];
}

/** The runs whose request names this chat message reference. */
export async function logRequests(ports: RunLogPorts, reference: string): Promise<{ agentId: string; runId: string }[]> {
  const value = await call(ports, ["log-requests", `--reference=${reference}`]);
  return Array.isArray(value.runs) ? value.runs as { agentId: string; runId: string }[] : [];
}
