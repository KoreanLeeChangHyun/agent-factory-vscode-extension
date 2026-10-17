import { runMeasurement } from "./run-measurements";
import { readdir, lstat } from "node:fs/promises";
import { join } from "node:path";
import { checkManagedComponents, isMissingFile, readManagedBytes } from "./managed-files";
import { MANAGED_ID } from "./runtime-records";

import type { LogRun, LogIssue, LogRow, LogCatalog, LogPage, RunLogQuery } from "../../../protocol/messages";
export type { LogCatalog, LogPage } from "../../../protocol/messages";
export type LogQuery = RunLogQuery;
const sources = ["request.md", "state.json", "events.jsonl", "trace.jsonl", "provider.jsonl", "receipt.json", "result.md", "trace-error.json"];
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown): string | undefined => typeof value === "string" ? value : undefined;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
async function directories(path: string): Promise<string[]> {
  await checkManagedComponents(path);
  try { return (await readdir(path, { withFileTypes: true })).filter(entry => entry.isDirectory() && MANAGED_ID.test(entry.name)).map(entry => entry.name); }
  catch (error) { if (isMissingFile(error)) return []; throw error; }
}
/** Only the host-bound runtime root is accepted; UI input never supplies paths. */
export async function listLogRuns(agentsRoot: string): Promise<LogCatalog> {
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
        const binding = record(state.taskBinding);
        Object.assign(run, { role: text(state.role), status: text(state.status), title: text(binding.title), workflowId: text(binding.workflowId), taskId: text(binding.taskId),
          parentAgentId: text(state.parentAgentId), parentRunId: text(state.parentRunId), at: text(state.startedAt) || text(state.createdAt) || text(state.updatedAt) });
      } catch (error) { issues.push({ agentId, runId, source: "state.json", status: isMissingFile(error) ? "missing" : "error", error: isMissingFile(error) ? undefined : errorText(error) }); }
      runs.push(run);
    }
  }
  runs.sort((a, b) => (b.at || b.runId).localeCompare(a.at || a.runId) || a.agentId.localeCompare(b.agentId));
  return { runs, issues };
}

/** Pagination limits rendering only; filtering examines every selected source, without truncating bodies. */
export async function readRunLogs(agentsRoot: string, query: LogQuery): Promise<LogPage> {
  for (const id of [query.agentId, query.runId, query.workflowId, query.taskId]) if (id !== undefined && !MANAGED_ID.test(id)) throw new Error("Invalid log identity");
  const catalog = await listLogRuns(agentsRoot);
  let selected = catalog.runs.filter(run => (!query.agentId || run.agentId === query.agentId) && (!query.runId || run.runId === query.runId)
    && (!query.workflowId || run.workflowId === query.workflowId) && (!query.taskId || run.taskId === query.taskId));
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
  const add = (run: LogRun, source: string, line: number, body: string, value: unknown, fallbackAt?: string) => {
    const item = record(value);
    const recordedAt = text(item.observedAt) || text(item.timestamp) || text(item.at) || text(item.updatedAt) || text(item.createdAt);
    const at = recordedAt || fallbackAt;
    const timeKind = recordedAt ? "recorded" : source === "request.md" ? "run-start" : "file-modified";
    const event = text(item.event) || text(item.type) || text(item.stage) || source;
    const payload = record(item.item), message = record(item.message);
    const failed = item.error || payload.error || message.error || [item.status, payload.status].some(status => ["failed", "error", "runtime-error"].includes(String(status)))
      || [item.exit_code, payload.exit_code].some(code => typeof code === "number" && code !== 0);
    const severity = (text(item.severity) || (failed || /fail|error|reject/i.test(event) || source === "trace-error.json" ? "ERROR" : "INFO")).toUpperCase();
    if (query.errorsOnly && !["ERROR", "FATAL", "CRITICAL"].includes(severity)) return;
    if (query.event && !event.toLowerCase().includes(query.event.toLowerCase())) return;
    if (query.search && !(body + " " + event + " " + run.agentId + " " + run.runId).toLowerCase().includes(query.search.toLowerCase())) return;
    if (query.from && (!at || !Number.isFinite(Date.parse(at)) || Date.parse(at) < Date.parse(query.from))) return;
    if (query.to && (!at || !Number.isFinite(Date.parse(at)) || Date.parse(at) > Date.parse(query.to))) return;
    rows.push({ ...run, id: `${run.agentId}/${run.runId}/${source}:${line}`, source, line, at, timeKind, event, severity, body });
  };
  for (const run of selected) {
    const directory = join(agentsRoot, run.agentId, "runs", run.runId);
    let snapshots: string[] = [];
    try {
      await checkManagedComponents(directory);
      snapshots = (await readdir(directory)).filter(name => /^(prompt|evidence)-[a-f0-9]{32}\.json$/.test(name));
    } catch (error) { if (!isMissingFile(error)) issues.push({ agentId: run.agentId, runId: run.runId, source: "snapshots", status: "error", error: errorText(error) }); }
    for (const source of [...sources, ...snapshots]) {
      const path = join(agentsRoot, run.agentId, "runs", run.runId, source);
      try {
        const content = (await readManagedBytes(path, Infinity)).toString("utf8");
        if (source.endsWith(".jsonl")) {
          const lines = content.split("\n");
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i]!;
            if (!line.trim()) continue;
            try { add(run, source, i + 1, line, JSON.parse(line)); }
            catch {
              const pending = i === lines.length - 1 && !content.endsWith("\n");
              issues.push({ agentId: run.agentId, runId: run.runId, source: `${source}:${i + 1}`, status: pending ? "pending" : "error", error: pending ? undefined : "Invalid JSON record" });
              if (!pending) add(run, source, i + 1, line, { event: "log.parse.error", severity: "ERROR" });
            }
          }
        } else if (content) {
          const value = source.endsWith(".json") ? JSON.parse(content) : {};
          const fallback = source === "request.md" ? run.at : (await lstat(path)).mtime.toISOString();
          add(run, source, 1, content, value, fallback);
        }
      } catch (error) { issues.push({ agentId: run.agentId, runId: run.runId, source, status: isMissingFile(error) ? "missing" : "error", error: isMissingFile(error) ? undefined : errorText(error) }); }
    }
  }
  const time = (value?: string) => value && Number.isFinite(Date.parse(value)) ? Date.parse(value) : Infinity;
  rows.sort((a, b) => (time(a.at) - time(b.at)) || a.id.localeCompare(b.id, undefined, { numeric: true }));
  const offset = Math.max(0, query.offset || 0), end = offset + 100;
  return { rows: rows.slice(offset, end), total: rows.length, issues, ...(end < rows.length ? { next: end } : {}) };
}
