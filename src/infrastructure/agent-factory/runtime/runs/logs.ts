import { stripMarkdownLinks } from "../../../../common/plain-text";
import { runStatus } from "../../../../common/run-status";
import { runMeasurement } from "./measurements";
import { MANAGED_ID } from "../records/records";
import { fileStep, providerStep, traceStep, wireStep, type LogStep } from "./log-steps";
import { historyPresentation } from "../../../../modules/timeline";
import { resultHighlight, resultSummaryLine } from "../../projects/project-tasks";
import { readUsageAnalysis } from "./usage-analysis";
import { logCatalog, logRecords, logRequests, type RecordKind, type RunDocument, type RunLogPorts, type RunRecords } from "./log-records";

import type { LogRun, LogIssue, LogRow, LogCatalog, LogPage, RunLogQuery } from "../../../../protocol/messages";
export type { LogCatalog, LogPage } from "../../../../protocol/messages";
export type { RunLogPorts } from "./log-records";
export type LogQuery = RunLogQuery;
interface Observation { at?: string; durationMs?: number }
/** Runs whose sources the whole-project view asks the plugin for at once, after the newest run alone. */
const PAGE_BATCH = 4;
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown): string | undefined => typeof value === "string" ? value : undefined;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const previews = new Map<string, { stamp: string; title?: string; summary?: string; issue?: string }>();
const excerpt = (value: string | undefined) => stripMarkdownLinks(value ?? "").replace(/[*`]/g, "").replace(/\s+/g, " ").trim().slice(0, 240) || undefined;
/** Thrown for a document the plugin could not read; `source` names it in the issue. */
class DocumentError extends Error { constructor(readonly document: Exclude<RunDocument, { status: "recorded" }>) { super(document.status === "error" ? document.error : "missing"); } }
const missing = (error: unknown) => error instanceof DocumentError && error.document.status === "missing";
function recorded(document: RunDocument): Extract<RunDocument, { status: "recorded" }> {
  if (document.status !== "recorded") throw new DocumentError(document);
  return document;
}
/** Cache only source excerpts, invalidated by the plugin's file stamp; never cache full requests or reports. */
function runPreview(key: string, document: RunDocument, kind: "request" | "result", main: boolean) {
  const found = recorded(document);
  const stamp = [found.stamp, kind, main].join(":");
  const cached = previews.get(key + "/" + kind);
  if (cached?.stamp === stamp) return cached;
  const raw = found.text;
  let value: { stamp: string; title?: string; summary?: string; issue?: string } = { stamp };
  if (kind === "request") {
    const presented = main ? historyPresentation(raw, "direct", false) : undefined;
    if (!presented?.submission.backgroundContinuation) {
      const source = presented?.text ?? raw;
      value.title = excerpt(/^[^\S\r\n]*Title:\s*(.+)$/mi.exec(source)?.[1] ?? resultSummaryLine(source));
    }
  } else {
    value = { stamp, summary: excerpt(resultHighlight(raw) ?? resultSummaryLine(raw)),
      issue: excerpt(raw.split(/\r?\n/).map(line => line.replace(/^(?:[-*+]\s+|#{1,6}\s+)/, "").trim())
        .find(line => /차단|거부|실패|오류|permission|denied|error|failed/i.test(line) && !/^오류 기록[:：]/.test(line))) };
  }
  previews.set(key + "/" + kind, value); return value;
}
/** The plugin reads the runs of the host-bound project only; UI input never supplies paths. */
export async function listLogRuns(ports: RunLogPorts, includeAnalysis = false): Promise<LogCatalog> {
  const catalog = await logCatalog(ports, includeAnalysis);
  const runs: LogRun[] = [], issues: LogIssue[] = [...catalog.issues];
  for (const entry of catalog.runs) {
    const { agentId, runId } = entry;
    const run: LogRun = { agentId, runId };
    try {
      const state = record(JSON.parse(recorded(entry.state).text));
      if (state.agentId !== agentId || state.runId !== runId) throw new Error("Run identity mismatch");
      let receipt: Record<string, unknown> | undefined;
      try { receipt = record(JSON.parse(recorded(entry.receipt).text)); }
      catch (error) { if (!missing(error)) issues.push({ agentId, runId, source: entry.receipt.source, status: "error", error: errorText(error) }); }
      run.measurement = runMeasurement(state, receipt);
      const binding = record(state.taskBinding ?? record(state.dispatchTuple).taskBinding);
      // A helper run names its profile (explore, scribe, ...) so the logs say which kind of helper it is (helper screens L6).
      Object.assign(run, { role: text(state.role), profile: text(state.workProfile), status: text(state.status), title: text(binding.title), workflowId: text(binding.workflowId), taskId: text(binding.taskId),
        parentAgentId: text(state.parentAgentId), parentRunId: text(state.parentRunId), at: text(state.startedAt) || text(state.createdAt) || text(state.updatedAt), finishedAt: text(state.finishedAt) });
      if (!run.title) try {
        run.title = runPreview(agentId + "/" + runId, entry.request, "request", run.role === "main").title;
      } catch (error) { if (!missing(error)) issues.push({ agentId, runId, source: entry.request.source, status: "error", error: errorText(error) }); }
      const failure = record(state.error);
      run.issue = excerpt(text(failure.message) || text(state.error));
      try {
        const preview = runPreview(agentId + "/" + runId, entry.result, "result", run.role === "main");
        run.summary = preview.summary; run.resultAvailable = true;
        if (failure.code === "agent_reported_failure" || !run.issue) run.issue = preview.issue;
      } catch (error) {
        run.resultAvailable = false;
        if (!missing(error)) issues.push({ agentId, runId, source: entry.result.source, status: "error", error: errorText(error) });
      }
    } catch (error) { issues.push({ agentId, runId, source: entry.state.source, status: missing(error) ? "missing" : "error", error: missing(error) ? undefined : errorText(error) }); }
    runs.push(run);
  }
  runs.sort((a, b) => (b.at || b.runId).localeCompare(a.at || a.runId) || a.agentId.localeCompare(b.agentId));
  if (includeAnalysis) {
    const analysis = readUsageAnalysis(catalog.runs, runs);
    return { runs, issues: [...issues, ...analysis.issues], analysis: analysis.runs };
  }
  return { runs, issues };
}

/**
 * A request is a run ID, or the chat message reference its conductor run recorded in its request.
 * The result names that run and every run it started (recursively), so one ID shows the whole request.
 */
async function requestRuns(ports: RunLogPorts, runs: readonly LogRun[], request: string): Promise<ReadonlySet<string>> {
  let roots = runs.filter(run => run.runId === request);
  if (!roots.length) {
    const referenced = new Set((await logRequests(ports, request)).map(run => run.agentId + "/" + run.runId));
    roots = runs.filter(run => !run.parentRunId && referenced.has(run.agentId + "/" + run.runId));
  }
  const keys = new Set(roots.map(run => run.agentId + "/" + run.runId));
  for (let grown = true; grown;) {
    grown = false;
    for (const run of runs) if (run.parentAgentId && run.parentRunId && keys.has(run.parentAgentId + "/" + run.parentRunId) && !keys.has(run.agentId + "/" + run.runId)) { keys.add(run.agentId + "/" + run.runId); grown = true; }
  }
  return keys;
}

/** Pagination limits rendering only; filtering examines every selected source, without truncating bodies. */
export async function readRunLogs(ports: RunLogPorts, query: LogQuery, only?: ReadonlySet<string>, known?: LogCatalog, read?: readonly RunRecords[]): Promise<LogPage> {
  for (const id of [query.agentId, query.runId, query.workflowId, query.taskId, query.request]) if (id !== undefined && !MANAGED_ID.test(id)) throw new Error("Invalid log identity");
  for (const key of ["provider", "model", "runFrom", "runTo"] as const) {
    const value = query[key];
    if (value !== undefined && (typeof value !== "string" || value.includes("\0") || ((key === "runFrom" || key === "runTo") && !Number.isFinite(Date.parse(value))))) throw new Error("Invalid usage log scope");
  }
  if (query.providers !== undefined && (query.provider !== undefined || !Array.isArray(query.providers)
    || query.providers.some(value => typeof value !== "string" || value.length > 4096 || value.includes("\0")))) throw new Error("Invalid usage provider scope");
  if (query.runFrom && query.runTo && Date.parse(query.runFrom) >= Date.parse(query.runTo)) throw new Error("Invalid usage log window");
  const catalog = known ?? await listLogRuns(ports);
  if (query.request) return readRunLogs(ports, { ...query, request: undefined }, await requestRuns(ports, catalog.runs, query.request), catalog);
  // The whole project: newest runs first, each in its own order, reading only as many runs as this page needs.
  // Content filters (search, event, severity, time) still scan everything so their totals stay exact.
  if (!only && !query.all && !query.agentId && !query.runId && !query.workflowId && !query.taskId && !query.search && !query.event && !query.errorsOnly && !query.from && !query.to && query.provider === undefined && query.providers === undefined && query.model === undefined && !query.runFrom && !query.runTo) {
    const offset = Math.max(0, query.offset || 0), end = offset + 100, rows: LogRow[] = [], issues: LogIssue[] = [];
    for (let start = 0; start < catalog.runs.length && rows.length <= end; start += start ? PAGE_BATCH : 1) {
      const batch = catalog.runs.slice(start, start + (start ? PAGE_BATCH : 1));
      const sources = await logRecords(ports, batch, { lowLevel: !!query.raw });
      for (const run of batch) {
        const page = await readRunLogs(ports, { ...query, all: true }, new Set([run.agentId + "/" + run.runId]), catalog, sources);
        rows.push(...page.rows); issues.push(...page.issues);
        if (rows.length > end) break;
      }
    }
    return { rows: rows.slice(offset, end), issues, ...(rows.length > end ? { next: end } : {}) };
  }
  let selected = catalog.runs.filter(run => !only || only.has(run.agentId + "/" + run.runId)).filter(run => (!query.agentId || run.agentId === query.agentId) && (!query.runId || run.runId === query.runId)
    && (!query.workflowId || run.workflowId === query.workflowId) && (!query.taskId || run.taskId === query.taskId)
    && (query.provider === undefined || (run.measurement?.provider || "") === query.provider)
    && (query.providers === undefined || query.providers.includes(run.measurement?.provider || ""))
    && (query.model === undefined || (run.measurement?.model || "") === query.model)
    && (!query.runFrom || Date.parse(run.at || "") >= Date.parse(query.runFrom)) && (!query.runTo || Date.parse(run.at || "") < Date.parse(query.runTo)));
  if (query.workflowId && !query.agentId && !query.runId) {
    const parents = new Set(selected.filter(run => run.parentAgentId && run.parentRunId).map(run => run.parentAgentId + "/" + run.parentRunId));
    const current = new Set(selected.map(run => run.agentId + "/" + run.runId));
    selected.push(...catalog.runs.filter(run => parents.has(run.agentId + "/" + run.runId) && !current.has(run.agentId + "/" + run.runId)));
  }
  // Preserve a requested missing run as missing instead of substituting a newer session run.
  if (!selected.length && query.agentId && query.runId) selected = [{ agentId: query.agentId, runId: query.runId }];
  const keys = new Set(selected.map(run => run.agentId + "/" + run.runId));
  const issues = catalog.issues.filter(issue => !issue.runId || keys.has(issue.agentId + "/" + issue.runId));
  const rows: LogRow[] = [];
  const add = (run: LogRun, kind: RecordKind, source: string, line: number, body: string, value: unknown, fallbackAt?: string, step?: LogStep, observed?: Observation) => {
    const item = record(value);
    const recordedAt = text(item.observedAt) || text(item.timestamp) || text(item.at) || text(item.updatedAt) || text(item.createdAt) || observed?.at;
    const at = recordedAt || fallbackAt;
    const timeKind = recordedAt ? "recorded" : kind === "request" ? "run-start" : "file-modified";
    const event = text(item.event) || text(item.type) || text(item.stage) || source;
    const payload = record(item.item), message = record(item.message);
    const failed = item.error || payload.error || message.error || [item.status, payload.status].some(status => runStatus.logFailure.includes(String(status)))
      || [item.exit_code, payload.exit_code].some(code => typeof code === "number" && code !== 0);
    const severity = (text(item.severity) || (failed || /fail|error|reject/i.test(event) || kind === "trace-error" ? "ERROR" : "INFO")).toUpperCase();
    if (query.errorsOnly && !["ERROR", "FATAL", "CRITICAL"].includes(severity)) return;
    // Low-level records stay out of the step view unless requested or matched by a full-text search.
    if (step?.raw && !query.raw && !query.search) return;
    if (query.event && !event.toLowerCase().includes(query.event.toLowerCase())) return;
    if (query.search && !(body + " " + event + " " + run.agentId + " " + run.runId).toLowerCase().includes(query.search.toLowerCase())) return;
    if (query.from && (!at || !Number.isFinite(Date.parse(at)) || Date.parse(at) < Date.parse(query.from))) return;
    if (query.to && (!at || !Number.isFinite(Date.parse(at)) || Date.parse(at) > Date.parse(query.to))) return;
    const durationMs = step?.durationMs ?? observed?.durationMs;
    rows.push({ ...run, id: `${run.agentId}/${run.runId}/${source}:${line}`, source, line, at, timeKind, event, severity, body,
      ...(step ? { kind: severity === "ERROR" && step.kind !== "error" ? "error" : step.kind, ...(step.summary ? { summary: step.summary } : {}), ...(step.tokens ? { tokens: step.tokens } : {}), ...(step.raw ? { raw: true } : {}) } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}) });
  };
  const ranks = new Map<string, number>();
  const records = new Map((read ?? await logRecords(ports, selected, { search: query.search, event: query.event, errorsOnly: query.errorsOnly, lowLevel: !!(query.raw || query.search) }))
    .map(entry => [entry.agentId + "/" + entry.runId, entry]));
  for (const run of selected) {
    const entry = records.get(run.agentId + "/" + run.runId);
    if (!entry) continue;
    if (entry.snapshots) issues.push({ agentId: run.agentId, runId: run.runId, source: "snapshots", status: "error", error: entry.snapshots.error });
    for (const found of entry.sources) {
      const source = found.source;
      ranks.set(source, found.rank);
      try {
        if (found.status !== "recorded") throw new DocumentError(found.status === "error" ? { source, status: "error", error: found.error ?? "" } : { source, status: "missing" });
        if (found.lines) {
          const completed = new Set(found.completed ?? []);
          for (const { line, text: body, observed, tail } of found.lines) {
            let value: unknown;
            try { value = JSON.parse(body); } catch {
              issues.push({ agentId: run.agentId, runId: run.runId, source: `${source}:${line}`, status: tail ? "pending" : "error", error: tail ? undefined : "Invalid JSON record" });
              if (!tail) add(run, found.record, source, line, body, { event: "log.parse.error", severity: "ERROR" }, undefined, { kind: "error" });
              continue;
            }
            const event = text(record(value).event) || text(record(value).type) || "";
            const step = found.record === "trace" ? traceStep(event, value) : found.record === "provider" ? wireStep(value) : found.record === "events" ? providerStep(value, completed) : undefined;
            add(run, found.record, source, line, body, value, undefined, step, found.record === "events" ? observed : undefined);
          }
        } else if (found.text) {
          const value = source.endsWith(".json") ? JSON.parse(found.text) : {};
          const fallback = found.record === "request" ? run.at : found.modifiedAt;
          add(run, found.record, source, 1, found.text, value, fallback, fileStep(found.record, found.text, value));
        }
      } catch (error) {
        // The plugin says where a missing source should exist: receipts and results belong to delegated
        // (work/verification) runs once they finished; conductor runs answer in their own reply.
        const finished = runStatus.stopped.includes(String(run.status)) && run.role !== "main";
        const expected = found.expected === "always" || (found.expected === "when-finished" && finished);
        if (!missing(error) || expected) issues.push({ agentId: run.agentId, runId: run.runId, source, status: missing(error) ? "missing" : "error", error: missing(error) ? undefined : errorText(error) });
      }
    }
  }
  // Usage is cumulative per run: the step view keeps only each run's latest usage row.
  if (!query.raw) {
    const lastUsage = new Map<string, LogRow>();
    for (const row of rows) if (row.kind === "usage") lastUsage.set(row.agentId + "/" + row.runId, row);
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.kind === "usage" && lastUsage.get(rows[i]!.agentId + "/" + rows[i]!.runId) !== rows[i]) rows.splice(i, 1);
  }
  const time = (value?: string) => value && Number.isFinite(Date.parse(value)) ? Date.parse(value) : Infinity;
  // Untimed provider events (runs without a trace) sort after the latest earlier record of their stream, or at run start; their `at` stays unrecorded.
  const order = new Map<LogRow, number>();
  const starts = new Map(selected.map(run => [run.agentId + "/" + run.runId, time(run.at)]));
  let previous: { key: string; at: number } | undefined;
  for (const row of rows) {
    const key = row.agentId + "/" + row.runId + "/" + row.source;
    const own = time(row.at);
    const inherited = previous?.key === key ? previous.at : starts.get(row.agentId + "/" + row.runId) ?? Infinity;
    order.set(row, Number.isFinite(own) ? own : inherited);
    previous = { key, at: order.get(row)! };
  }
  const rank = (source: string) => ranks.get(source) ?? 0;
  rows.sort((a, b) => (order.get(a)! - order.get(b)!) || (a.agentId + a.runId).localeCompare(b.agentId + b.runId) || (rank(a.source) - rank(b.source)) || a.line - b.line);
  if (query.all) return { rows, total: rows.length, issues };
  const offset = Math.max(0, query.offset || 0), end = offset + 100;
  return { rows: rows.slice(offset, end), total: rows.length, issues, ...(end < rows.length ? { next: end } : {}) };
}
