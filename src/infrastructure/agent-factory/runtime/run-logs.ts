import { stripMarkdownLinks } from "../../../common/plain-text";
import { runMeasurement } from "./run-measurements";
import { readdir, lstat } from "node:fs/promises";
import { join } from "node:path";
import { checkManagedComponents, isMissingFile, readManagedBytes } from "./managed-files";
import { MANAGED_ID } from "./runtime-records";
import { fileStep, providerStep, traceStep, wireStep, type LogStep } from "./run-log-steps";
import { historyPresentation } from "./history-presentation";
import { resultHighlight, resultSummaryLine } from "../projects/project-tasks";
import { readUsageAnalysis } from "./usage-analysis";

import type { LogRun, LogIssue, LogRow, LogCatalog, LogPage, RunLogQuery } from "../../../protocol/messages";
export type { LogCatalog, LogPage } from "../../../protocol/messages";
export type LogQuery = RunLogQuery;
interface Observation { at?: string; durationMs?: number }
const sources = ["request.md", "state.json", "events.jsonl", "trace.jsonl", "provider.jsonl", "receipt.json", "result.md", "trace-error.json"];
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown): string | undefined => typeof value === "string" ? value : undefined;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
async function directories(path: string): Promise<string[]> {
  await checkManagedComponents(path);
  try { return (await readdir(path, { withFileTypes: true })).filter(entry => entry.isDirectory() && MANAGED_ID.test(entry.name)).map(entry => entry.name); }
  catch (error) { if (isMissingFile(error)) return []; throw error; }
}
const previews = new Map<string, { stamp: string; title?: string; summary?: string; issue?: string }>();
const excerpt = (value: string | undefined) => stripMarkdownLinks(value ?? "").replace(/[*`]/g, "").replace(/\s+/g, " ").trim().slice(0, 240) || undefined;
/** Cache only source excerpts, invalidated by file identity/metadata; never cache full requests or reports. */
async function runPreview(path: string, kind: "request" | "result", main: boolean) {
  await checkManagedComponents(path);
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("Unsafe run document");
  const stamp = [info.ino, info.size, info.mtimeMs, info.ctimeMs, kind, main].join(":");
  const cached = previews.get(path);
  if (cached?.stamp === stamp) return cached;
  const raw = (await readManagedBytes(path, Infinity)).toString("utf8");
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
  previews.set(path, value); return value;
}
/** Only the host-bound runtime root is accepted; UI input never supplies paths. */
export async function listLogRuns(agentsRoot: string, includeAnalysis = false): Promise<LogCatalog> {
  const runs: LogRun[] = [], issues: LogIssue[] = [];
  for (const agentId of await directories(agentsRoot)) {
    let ids: string[];
    try { ids = await directories(join(agentsRoot, agentId, "runs")); }
    catch (error) { issues.push({ agentId, source: "runs", status: "error", error: errorText(error) }); continue; }
    for (const runId of ids) {
      const run: LogRun = { agentId, runId };
      try {
        const state = record(JSON.parse((await readManagedBytes(join(agentsRoot, agentId, "runs", runId, "state.json"), Infinity)).toString("utf8")));
        if (state.agentId !== agentId || state.runId !== runId) throw new Error("Run identity mismatch");
        let receipt: Record<string, unknown> | undefined;
        try { receipt = record(JSON.parse((await readManagedBytes(join(agentsRoot, agentId, "runs", runId, "receipt.json"), Infinity)).toString("utf8"))); }
        catch (error) { if (!isMissingFile(error)) issues.push({ agentId, runId, source: "receipt.json", status: "error", error: errorText(error) }); }
        run.measurement = runMeasurement(state, receipt);
        const binding = record(state.taskBinding ?? record(state.dispatchTuple).taskBinding);
        Object.assign(run, { role: text(state.role), status: text(state.status), title: text(binding.title), workflowId: text(binding.workflowId), taskId: text(binding.taskId),
          parentAgentId: text(state.parentAgentId), parentRunId: text(state.parentRunId), at: text(state.startedAt) || text(state.createdAt) || text(state.updatedAt), finishedAt: text(state.finishedAt) });
        if (!run.title) try {
          run.title = (await runPreview(join(agentsRoot, agentId, "runs", runId, "request.md"), "request", run.role === "main")).title;
        } catch (error) { if (!isMissingFile(error)) issues.push({ agentId, runId, source: "request.md", status: "error", error: errorText(error) }); }
        const failure = record(state.error);
        run.issue = excerpt(text(failure.message) || text(state.error));
        try {
          const preview = await runPreview(join(agentsRoot, agentId, "runs", runId, "result.md"), "result", run.role === "main");
          run.summary = preview.summary; run.resultAvailable = true;
          if (failure.code === "agent_reported_failure" || !run.issue) run.issue = preview.issue;
        } catch (error) {
          run.resultAvailable = false;
          if (!isMissingFile(error)) issues.push({ agentId, runId, source: "result.md", status: "error", error: errorText(error) });
        }
      } catch (error) { issues.push({ agentId, runId, source: "state.json", status: isMissingFile(error) ? "missing" : "error", error: isMissingFile(error) ? undefined : errorText(error) }); }
      runs.push(run);
    }
  }
  runs.sort((a, b) => (b.at || b.runId).localeCompare(a.at || a.runId) || a.agentId.localeCompare(b.agentId));
  if (includeAnalysis) {
    const analysis = await readUsageAnalysis(agentsRoot, runs);
    return { runs, issues: [...issues, ...analysis.issues], analysis: analysis.runs };
  }
  return { runs, issues };
}

/**
 * A request is a run ID, or the chat message reference its conductor run recorded in request.md.
 * The result names that run and every run it started (recursively), so one ID shows the whole request.
 */
async function requestRuns(agentsRoot: string, runs: readonly LogRun[], request: string): Promise<ReadonlySet<string>> {
  let roots = runs.filter(run => run.runId === request);
  if (!roots.length) {
    const reference = `Message reference: ${request};`;
    for (const run of runs) {
      if (run.parentRunId) continue;
      try {
        if ((await readManagedBytes(join(agentsRoot, run.agentId, "runs", run.runId, "request.md"), Infinity)).toString("utf8").includes(reference)) roots.push(run);
      } catch { /* A run without its request file cannot match. */ }
    }
  }
  const keys = new Set(roots.map(run => run.agentId + "/" + run.runId));
  for (let grown = true; grown;) {
    grown = false;
    for (const run of runs) if (run.parentAgentId && run.parentRunId && keys.has(run.parentAgentId + "/" + run.parentRunId) && !keys.has(run.agentId + "/" + run.runId)) { keys.add(run.agentId + "/" + run.runId); grown = true; }
  }
  return keys;
}

/** Pagination limits rendering only; filtering examines every selected source, without truncating bodies. */
export async function readRunLogs(agentsRoot: string, query: LogQuery, only?: ReadonlySet<string>, known?: LogCatalog): Promise<LogPage> {
  for (const id of [query.agentId, query.runId, query.workflowId, query.taskId, query.request]) if (id !== undefined && !MANAGED_ID.test(id)) throw new Error("Invalid log identity");
  for (const key of ["provider", "model", "runFrom", "runTo"] as const) {
    const value = query[key];
    if (value !== undefined && (typeof value !== "string" || value.includes("\0") || ((key === "runFrom" || key === "runTo") && !Number.isFinite(Date.parse(value))))) throw new Error("Invalid usage log scope");
  }
  if (query.providers !== undefined && (query.provider !== undefined || !Array.isArray(query.providers)
    || query.providers.some(value => typeof value !== "string" || value.length > 4096 || value.includes("\0")))) throw new Error("Invalid usage provider scope");
  if (query.runFrom && query.runTo && Date.parse(query.runFrom) >= Date.parse(query.runTo)) throw new Error("Invalid usage log window");
  const catalog = known ?? await listLogRuns(agentsRoot);
  if (query.request) return readRunLogs(agentsRoot, { ...query, request: undefined }, await requestRuns(agentsRoot, catalog.runs, query.request), catalog);
  // The whole project: newest runs first, each in its own order, reading only as many runs as this page needs.
  // Content filters (search, event, severity, time) still scan everything so their totals stay exact.
  if (!only && !query.all && !query.agentId && !query.runId && !query.workflowId && !query.taskId && !query.search && !query.event && !query.errorsOnly && !query.from && !query.to && query.provider === undefined && query.providers === undefined && query.model === undefined && !query.runFrom && !query.runTo) {
    const offset = Math.max(0, query.offset || 0), end = offset + 100, rows: LogRow[] = [], issues: LogIssue[] = [];
    for (const run of catalog.runs) {
      const page = await readRunLogs(agentsRoot, { ...query, all: true }, new Set([run.agentId + "/" + run.runId]), catalog);
      rows.push(...page.rows); issues.push(...page.issues);
      if (rows.length > end) break;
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
  const add = (run: LogRun, source: string, line: number, body: string, value: unknown, fallbackAt?: string, step?: LogStep, observed?: Observation) => {
    const item = record(value);
    const recordedAt = text(item.observedAt) || text(item.timestamp) || text(item.at) || text(item.updatedAt) || text(item.createdAt) || observed?.at;
    const at = recordedAt || fallbackAt;
    const timeKind = recordedAt ? "recorded" : source === "request.md" ? "run-start" : "file-modified";
    const event = text(item.event) || text(item.type) || text(item.stage) || source;
    const payload = record(item.item), message = record(item.message);
    const failed = item.error || payload.error || message.error || [item.status, payload.status].some(status => ["failed", "error", "runtime-error"].includes(String(status)))
      || [item.exit_code, payload.exit_code].some(code => typeof code === "number" && code !== 0);
    const severity = (text(item.severity) || (failed || /fail|error|reject/i.test(event) || source === "trace-error.json" ? "ERROR" : "INFO")).toUpperCase();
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
  for (const run of selected) {
    const directory = join(agentsRoot, run.agentId, "runs", run.runId);
    let snapshots: string[] = [];
    try {
      await checkManagedComponents(directory);
      snapshots = (await readdir(directory)).filter(name => /^(prompt|evidence)-[a-f0-9]{32}\.json$/.test(name));
    } catch (error) { if (!isMissingFile(error)) issues.push({ agentId: run.agentId, runId: run.runId, source: "snapshots", status: "error", error: errorText(error) }); }
    const contents = new Map<string, Promise<string>>();
    const load = (source: string) => {
      if (!contents.has(source)) contents.set(source, readManagedBytes(join(agentsRoot, run.agentId, "runs", run.runId, source), Infinity).then(bytes => bytes.toString("utf8")));
      return contents.get(source)!;
    };
    // The runtime trace records when each provider event arrived (by byte offset); events.jsonl itself has no timestamps.
    const observations = new Map<number, Observation>();
    try {
      for (const line of (await load("trace.jsonl")).split("\n")) {
        let item: Record<string, unknown>;
        try { item = record(JSON.parse(line)); } catch { continue; }
        const data = record(item.data), origin = record(data.source);
        if (item.event !== "provider.event" || !String(origin.path || "").endsWith("/events.jsonl") || typeof origin.offsetBytes !== "number") continue;
        const durationMs = typeof data.observedItemDurationMs === "number" ? data.observedItemDurationMs : undefined;
        observations.set(origin.offsetBytes, { at: text(item.observedAt), ...(durationMs !== undefined ? { durationMs } : {}) });
      }
    } catch { /* Reported with the trace source below. */ }
    for (const source of [...sources, ...snapshots]) {
      const path = join(agentsRoot, run.agentId, "runs", run.runId, source);
      try {
        const content = await load(source);
        if (source.endsWith(".jsonl")) {
          const lines = content.split("\n");
          const parsed = lines.map(line => { try { return line.trim() ? { value: JSON.parse(line) as unknown } : undefined; } catch { return { failed: true as const }; } });
          const completed = new Set(parsed.flatMap(entry => {
            const item = record(entry && "value" in entry ? entry.value : undefined);
            return item.type === "item.completed" && typeof record(item.item).id === "string" ? [record(item.item).id as string] : [];
          }));
          let offset = 0;
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i]!, entry = parsed[i], start = offset;
            offset += Buffer.byteLength(line, "utf8") + 1;
            if (!entry) continue;
            if ("value" in entry) {
              const event = text(record(entry.value).event) || text(record(entry.value).type) || "";
              const step = source === "trace.jsonl" ? traceStep(event, entry.value) : source === "provider.jsonl" ? wireStep(entry.value) : source === "events.jsonl" ? providerStep(entry.value, completed) : undefined;
              add(run, source, i + 1, line, entry.value, undefined, step, source === "events.jsonl" ? observations.get(start) : undefined);
              continue;
            }
            const pending = i === lines.length - 1 && !content.endsWith("\n");
            issues.push({ agentId: run.agentId, runId: run.runId, source: `${source}:${i + 1}`, status: pending ? "pending" : "error", error: pending ? undefined : "Invalid JSON record" });
            if (!pending) add(run, source, i + 1, line, { event: "log.parse.error", severity: "ERROR" }, undefined, { kind: "error" });
          }
        } else if (content) {
          const value = source.endsWith(".json") ? JSON.parse(content) : {};
          const fallback = source === "request.md" ? run.at : (await lstat(path)).mtime.toISOString();
          add(run, source, 1, content, value, fallback, fileStep(source, content, value));
        }
      } catch (error) {
        // A missing file is reported only where it should exist: trace-error.json, provider.jsonl and trace.jsonl (absent in older runs) are optional,
        // and a run that has not finished has no receipt or result yet.
        // Receipts and results belong to delegated (work/verification) runs; conductor runs answer in their own reply.
        const finished = ["completed", "failed", "cancelled", "runtime-error", "needs-human-decision"].includes(String(run.status)) && run.role !== "main";
        const expected = !["trace-error.json", "provider.jsonl", "trace.jsonl"].includes(source) && (finished || !["receipt.json", "result.md"].includes(source));
        if (!isMissingFile(error) || expected) issues.push({ agentId: run.agentId, runId: run.runId, source, status: isMissingFile(error) ? "missing" : "error", error: isMissingFile(error) ? undefined : errorText(error) });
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
  const rank = (source: string) => { const index = sources.indexOf(source); return index < 0 ? sources.length : index; };
  rows.sort((a, b) => (order.get(a)! - order.get(b)!) || (a.agentId + a.runId).localeCompare(b.agentId + b.runId) || (rank(a.source) - rank(b.source)) || a.line - b.line);
  if (query.all) return { rows, total: rows.length, issues };
  const offset = Math.max(0, query.offset || 0), end = offset + 100;
  return { rows: rows.slice(offset, end), total: rows.length, issues, ...(end < rows.length ? { next: end } : {}) };
}
