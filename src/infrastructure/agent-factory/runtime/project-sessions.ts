import type { HomeRun } from "../../../protocol/features/control-center";
import { MANAGED_ID, readRecordOrUndefined } from "./records/records";

interface SessionReader {
  runs(agentId: string): Promise<readonly string[]>;
  state(agentId: string, runId: string): Promise<Record<string, unknown>>;
}
const active = new Set(["accepted", "queued", "starting", "running", "verifying", "cancelling"]);
/** Read metadata only, across the bound project. Never depend on open panels or read request/result contents. */
export async function readProjectSessions(agents: unknown, reader: SessionReader): Promise<readonly HomeRun[]> {
  if (!Array.isArray(agents)) throw new Error("Invalid project session list");
  const sessions = agents.map(value => {
    const session = readRecordOrUndefined(value);
    if (!session || typeof session.agentId !== "string" || !MANAGED_ID.test(session.agentId)) throw new Error("Invalid project session identity");
    return session;
  }).filter(session => ["main", "work", "verification"].includes(String(session.role)) && session.archived !== true && session.removed !== true);
  const mains = new Map(sessions.filter(session => session.role === "main").map(session => [String(session.agentId), session]));
  const result: HomeRun[] = [];
  const read = async (session: Record<string, unknown>) => {
    const agentId = String(session.agentId), role = session.role as HomeRun["role"];
    const base = role === "main" ? /^(.*)-c[1-9]\d{0,3}$/.exec(agentId)?.[1] : undefined;
    const sessionId = base && mains.has(base) ? base : agentId;
    const primary = mains.get(sessionId);
    // Internal contexts reset with their primary but retain distinct conversation IDs.
    const boundary = sessionId !== agentId && typeof primary?.conversationStartedAt === "string" ? primary.conversationStartedAt : undefined;
    const records: Omit<HomeRun, "latest">[] = [];
    for (const runId of await reader.runs(agentId)) {
      if (!MANAGED_ID.test(runId)) throw new Error("Invalid project run identity");
      const state = await reader.state(agentId, runId);
      if (state.agentId !== agentId || state.runId !== runId) throw new Error("Invalid project run identity");
      if ((state.conversationId ?? null) !== (session.conversationId ?? null)) continue;
      if (boundary) {
        if (typeof state.acceptedAt !== "string") throw new Error("Current session conversation boundary unavailable");
        if (state.acceptedAt < boundary) continue;
      }
      if (typeof state.status !== "string" || !state.status || state.status === "unknown") throw new Error("Current session status unavailable");
      const binding = readRecordOrUndefined(state.taskBinding);
      records.push({ agentId, runId, sessionId, role, status: state.status,
        at: typeof state.acceptedAt === "string" ? state.acceptedAt : runId,
        active: active.has(state.status) && !state.finishedAt,
        ...(typeof binding?.workflowId === "string" ? { workflowId: binding.workflowId } : {}),
        ...(typeof binding?.taskId === "string" ? { taskId: binding.taskId } : {}) });
    }
    records.sort((a, b) => b.at.localeCompare(a.at) || b.runId.localeCompare(a.runId));
    for (const [index, record] of records.entries()) if (index === 0 || record.active) result.push({ ...record, latest: index === 0 });
  };
  // Bound concurrency without limiting which sessions or runs can be read.
  for (let i = 0; i < sessions.length; i += 4) await Promise.all(sessions.slice(i, i + 4).map(read));
  return result;
}
