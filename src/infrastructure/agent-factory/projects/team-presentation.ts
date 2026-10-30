/** Team roster and history projections for the control center. */
import type { TeamHistoryTask, TeamHold, TeamRunRef, TeamTaskRef, TeamWorker } from "../../../protocol/messages";
import { readRecordOrUndefined, textOf } from "../runtime/runtime-records";

export const TEAM_PAGE_LENGTH = 4_000_000;
export function teamFailure(error: unknown): { readonly status: "unsupported" } | { readonly status: "error"; readonly error: string } {
  return error && typeof error === "object" && (error as { code?: unknown }).code === "team_unsupported" ? { status: "unsupported" }
    : { status: "error", error: error instanceof Error ? error.message : String(error) };
}
export function teamTask(value: unknown): TeamTaskRef | undefined {
  const task = readRecordOrUndefined(value);
  if (!task) return undefined;
  return Object.fromEntries((["workflowId", "taskId", "title", "state", "latestRunId", "parentAgentId"] as const).flatMap(key => textOf(task[key]) ? [[key, task[key]]] : [])) as TeamTaskRef;
}
export function teamRun(value: unknown): TeamRunRef | undefined {
  const run = readRecordOrUndefined(value);
  if (!run || !textOf(run.runId)) return undefined;
  return { ...Object.fromEntries((["runId", "role", "status", "model", "reasoningEffort", "provider", "trigger", "workflowId", "taskId", "startedAt", "updatedAt", "finishedAt", "report", "receipt"] as const)
    .flatMap(key => textOf(run[key]) ? [[key, run[key]]] : [])),
    ...Object.fromEntries((["requestRevision", "userRevisionNumber", "attempt"] as const)
      .flatMap(key => Number.isSafeInteger(run[key]) && Number(run[key]) >= 0 ? [[key, Number(run[key])]] : [])) } as unknown as TeamRunRef;
}
/** Only the fields the Control Center shows; record paths and hashes stay in the plugin and are reached by agent/run ID. */
export function teamWorkers(roster: Record<string, unknown>): readonly TeamWorker[] {
  const list = (value: unknown) => Array.isArray(value) ? value.map(teamTask).filter((item): item is TeamTaskRef => Boolean(item)) : [];
  return (Array.isArray(roster.workers) ? roster.workers : []).flatMap((value): TeamWorker[] => {
    const worker = readRecordOrUndefined(value);
    if (!worker || !textOf(worker.agentId)) return [];
    const domain = readRecordOrUndefined(worker.domain);
    const holds = (Array.isArray(worker.holds) ? worker.holds : []).flatMap((item): TeamHold[] => {
      const hold = readRecordOrUndefined(item);
      return hold && textOf(hold.kind) ? [Object.fromEntries((["kind", "source", "runStatus", "loopStatus", "phase", "position", "workflowId", "taskId", "runId"] as const)
        .flatMap(key => textOf(hold[key]) ? [[key, hold[key]]] : [])) as unknown as TeamHold] : [];
    });
    const counts = readRecordOrUndefined(worker.taskCounts) ?? {};
    const latestRun = teamRun(worker.latestRun);
    return [{ agentId: String(worker.agentId), ...(textOf(worker.role) ? { role: String(worker.role) } : {}), ...(textOf(worker.workProfile) ? { workProfile: String(worker.workProfile) } : {}),
      ...(textOf(worker.provider) ? { provider: String(worker.provider) } : {}), ...(textOf(worker.model) ? { model: String(worker.model) } : {}), ...(textOf(worker.lastModel) ? { lastModel: String(worker.lastModel) } : {}),
      availability: textOf(worker.availability) ?? "uncertain", removed: worker.removed === true,
      ...(domain ? { domain: { ...(textOf(domain.domainId) ? { domainId: String(domain.domainId) } : {}), ...(textOf(domain.name) ? { name: String(domain.name) } : {}) } } : {}),
      current: list(worker.currentTasks), queued: list(worker.queuedTasks), failed: list(worker.failedTasks), holds, ...(latestRun ? { latestRun } : {}),
      taskCounts: Object.fromEntries(Object.entries(counts).filter(([, count]) => Number.isSafeInteger(count))) as Record<string, number>,
      runCount: Number.isSafeInteger(worker.runCount) ? Number(worker.runCount) : 0 }];
  });
}
export function teamHistoryTasks(history: Record<string, unknown>): readonly TeamHistoryTask[] {
  return (Array.isArray(history.tasks) ? history.tasks : []).flatMap((value): TeamHistoryTask[] => {
    const task = readRecordOrUndefined(value);
    if (!task) return [];
    return [{ ...teamTask(task), ...(textOf(task.lastActivityAt) ? { lastActivityAt: String(task.lastActivityAt) } : {}),
      ...(Number.isSafeInteger(task.userRevisionCount) ? { userRevisionCount: Number(task.userRevisionCount) } : {}),
      runs: (Array.isArray(task.runs) ? task.runs : []).map(teamRun).filter((run): run is TeamRunRef => Boolean(run)) }];
  });
}
