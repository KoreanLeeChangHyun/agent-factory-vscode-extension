import type { HomeSummary } from "../../../protocol/control-home";
import type { ProjectTaskEntry, TeamWorker } from "../../../protocol/messages";

/** One observation per open chat, or per performer's exact latest run. Never total historical requests/runs. */
export function summarizeHome(chats: readonly { readonly id: string; readonly status: string }[], workers: readonly TeamWorker[], entries: readonly ProjectTaskEntry[]): HomeSummary {
  const summary: { running: number; waiting: number; failed: number } = { running: 0, waiting: 0, failed: 0 };
  const states = new Map(chats.map(chat => [chat.id, chat.status]));
  const current = new Set<string>();
  for (const entry of entries) {
    if (["completed", "cancelled", "failed", "skipped"].includes(entry.status)) continue;
    for (const task of entry.tasks) for (const role of ["work", "verification"] as const) {
      const state = role === "work" ? task.workStatus : task.verificationStatus;
      if (["completed", "cancelled", "skipped"].includes(state ?? "")) continue;
      const run = task.runs?.slice().reverse().find(run => run.role === role);
      const assigned = role === "work" ? task.workAgentId : task.verificationAgentId;
      if (run && (!assigned || assigned === run.agentId)) current.add(JSON.stringify([run.agentId, run.runId]));
    }
  }
  for (const worker of workers) {
    if (worker.removed || states.has(worker.agentId)) continue;
    const run = worker.latestRun;
    if (!run) continue;
    const bound = current.has(JSON.stringify([worker.agentId, run.runId]));
    // A finished run can remain in the roster for years. Only a current task keeps its decision/error relevant.
    if (run.status === "running" && !run.finishedAt || bound && ["needs-human-decision", "failed", "runtime-error"].includes(run.status ?? "")) states.set(worker.agentId, run.status!);
  }
  for (const state of states.values()) {
    if (state === "running") summary.running++;
    else if (state === "needs-human-decision") summary.waiting++;
    else if (state === "failed" || state === "runtime-error") summary.failed++;
  }
  return summary;
}
