/** Prompt indexes only. The runtime retains the complete records behind these references. */
export const WORKFLOW_REPORT_READ_GUIDANCE = "Reference index only. Read omitted task and execution details from statePath, and exact child results/receipts by agentId and runId, as needed for reporting. ";
export const CHILD_REPORT_READ_GUIDANCE = "Reference index only. Read the exact run's state, request, result and receipt through the installed exec.py using agentId and runId as needed for reporting. ";

// A report run's own status (observed 2026-10-18: a correct report of a failed Worker was itself marked failed and shown
// as "Agent Factory 실행에 실패했습니다").
const REPORT_STATUS = "Your status is this report's: completed once you reported the outcome, even a failure or cancellation; failed only if you could not report it.";
// Main relays the result as reported (Human decision 2026-10-20, replacing result alignment of 2026-10-18) and then continues
// the request's plan instead of stopping at each result (Human decision 2026-11-01, message 05cc11d6; plugin Agent
// prompt/main.md#plan-and-follow-through and orchestration.md#result-relay).
const RELAY = "Report the performer's result exactly as reported: outcome, changed paths, checks, evidence, limitations and open questions, with a link to it. Do not review implementation or rerun tests. Do not compare it with criteria of your own. ";
const FOLLOW_THROUGH = "Then continue the request's plan in this turn: start its next dependent step with this result as a Reference, or send the performer's own reported failure, blocker or unfinished part back to it once (loop.py revise --actor main, or one retry on the work profile). Stop for the Human only for a Human-owned decision, missing input or credential, a performer's question, or a second failure of the same step; report progress against the plan. ";
export const WORKFLOW_REPORT_GUIDANCE = "Reference index only. The engine owns execution. Read omitted task and run details from statePath. " + RELAY + FOLLOW_THROUGH + "Distinguish work, Verification, integration, preservation, cleanup and blockers; Goal completion alone is not a pass. Never restart this loop or grant approval. " + REPORT_STATUS;
const CHILD_REPORT_RULES = "The engine owns transitions inside a loop; do not reconcile or advance a running loop or automatically grant approval. Report the captured route's stage or result, failures and required input; work or Goal completion is not a Verification pass. Preserve IDs and pending user questions. Record terminal tasks and evidence in bound Main progress. ";
// A direct session's own helper is checked and integrated, not relayed (Human decision 2026-11-10, messages 117a5866 and
// eabc2758: owner and single sessions work themselves and may run helpers (보조자, messages 3c46e0ec, f8809aaa) like
// sub-agents; plugin prompt/main.md#direct-helpers).
const HELPER_RESULT = "do not relay it: check its result as you would your own work, send gaps back to it or fix them yourself, and answer the Human once with the integrated result when every part is done; while other helpers still run, end with a one-line progress note. Otherwise: ";
const HELPER = "If you started this helper yourself while working directly (direct mode), " + HELPER_RESULT;
export const CHILD_REPORT_GUIDANCE = "Use installed exec.py with agentId and runId to read needed state/result/receipt records. " + HELPER + RELAY + FOLLOW_THROUGH + CHILD_REPORT_RULES + REPORT_STATUS;
/** Report guidance recorded before helpers were renamed (2026-11-10); restored history keeps hiding notifications written with it. */
export const EXPERT_HELPER_CHILD_REPORT_GUIDANCE = "Use installed exec.py with agentId and runId to read needed state/result/receipt records. "
  + "If you started this expert as your own helper while working directly (direct mode), " + HELPER_RESULT + RELAY + FOLLOW_THROUGH + CHILD_REPORT_RULES + REPORT_STATUS;
/** Report guidance recorded by the 2026-11-01 follow-through release; restored history keeps hiding notifications written with it. */
export const FOLLOW_THROUGH_CHILD_REPORT_GUIDANCE = "Use installed exec.py with agentId and runId to read needed state/result/receipt records. " + RELAY + FOLLOW_THROUGH + CHILD_REPORT_RULES + REPORT_STATUS;
/** Report guidance recorded by the 2026-10-20 relay release; restored history keeps hiding notifications written with it. */
const RELAY_ONLY = "Report the performer's result exactly as reported: outcome, changed paths, checks, evidence, limitations and open questions, with a link to it. Do not review implementation or rerun tests. Do not compare it with criteria of your own or revise the task on your own initiative. ";
export const RELAY_ONLY_WORKFLOW_REPORT_GUIDANCE = "Reference index only. The engine owns execution. Read omitted task and run details from statePath. " + RELAY_ONLY + "Distinguish work, Verification, integration, preservation, cleanup and blockers; Goal completion alone is not a pass. Do not restart, redispatch or grant approval. " + REPORT_STATUS;
export const RELAY_ONLY_CHILD_REPORT_GUIDANCE = "Use installed exec.py with agentId and runId to read needed state/result/receipt records. " + RELAY_ONLY + "The engine owns transitions; do not reconcile or advance the loop; do not automatically grant approval or retry failed work. Do not redispatch. Report the captured route's stage or result, failures and required input; work or Goal completion is not a Verification pass. Preserve IDs and pending user questions. Record terminal tasks and evidence in bound Main progress. " + REPORT_STATUS;
export const WORKFLOW_DECISION_GUIDANCE = "pendingDecision.question is the performer's question. In the Main conversation, relay it to the Human exactly as asked, without rewording, shortening or adding to it, and without inventing an approval request. Preserve loop/decision IDs; relay the Human's answer verbatim only after it is received.";

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function without(value: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  // This is a standalone index, never a state merge. Keep false, zero and empty text.
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => item !== null && item !== undefined && !fields.includes(key)));
}

/** Only equal captured values inherit their enclosing reference; conflicts stay explicit. */
function inherited(value: Record<string, unknown>, parent: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key, item]) =>
    !(key in parent) || JSON.stringify(item) !== JSON.stringify(parent[key])));
}

/** A run identity provides access to the full binding; no request text is shortened or rewritten. */
export function childReportContext(child: object): object {
  const value = record(child);
  if (!value || typeof value.agentId !== "string" || !value.agentId || typeof value.runId !== "string" || !value.runId) return child;
  const context = without(value, ["activity", "planProgress", "progressKey", "provider", "model", "reasoningEffort", "workProfile",
    "updatedAt", "runUpdatedAt", "dispatchedAt", "startedAt", "finishedAt"]);
  const binding = record(value.taskBinding);
  if (binding) context.taskBinding = Object.fromEntries([
    "workflowId", "taskId", "title", "taskListFile", "taskListPath", "requestFile", "requestPath", "requestRevision", "contract"
  ].filter(key => key in binding).map(key => [key, binding[key]]));
  return context;
}

/** Remove repeated prose and UI graphs only when the full loop source can be read on demand. */
export function workflowReportContext(flow: Record<string, unknown>): Record<string, unknown> {
  if (typeof flow.statePath !== "string" || !flow.statePath) return flow;
  const workflow = record(flow.workflow);
  if (!workflow || !Array.isArray(workflow.tasks)) return flow;
  const context = without(flow, ["modelRecommendation", "teamAssignment", "kind", "schemaVersion", "operation", "createdAt",
    "dispatchedAt", "maxRevisions", "progressProjection"]);
  context.workflow = {
    ...workflow,
    tasks: workflow.tasks.map(value => {
      const task = record(value);
      if (!task) return value;
      const summary = without(task, ["description", "completionCriteria", "allocation", "requestHash"]);
      for (const role of ["workRun", "verificationRun"]) {
        const run = record(task[role]);
        if (!run) continue;
        const prefix = role === "workRun" ? "work" : "verification";
        const detail = record(childReportContext(run))!;
        // Matching task/run identities are necessary before sharing any binding fields.
        if (typeof run.agentId === "string" && typeof run.runId === "string" && run.agentId && run.runId &&
            run.agentId === task[prefix + "AgentId"] && run.runId === task[prefix + "RunId"]) {
          const binding = record(detail.taskBinding);
          if (binding) detail.taskBinding = inherited(binding, { workflowId: workflow.id, taskId: task.id, title: task.title,
            requestFile: task.requestPath, requestPath: task.requestPath, requestRevision: task.requestRevision });
          summary[role] = inherited(detail, { agentId: task[prefix + "AgentId"], runId: task[prefix + "RunId"],
            status: task[prefix + "Status"], role: prefix, parentAgentId: flow.parentAgentId, parentRunId: flow.parentRunId });
        } else summary[role] = detail;
      }
      return summary;
    })
  };
  const center = record(flow.controlCenter);
  if (center) {
    const detail = inherited(without(center, ["tasks", "progress", "kind", "schemaVersion", "source", "observedAt"]), flow);
    const conductor = record(detail.conductor);
    const agentsIndex = flow.statePath.lastIndexOf("/agents/");
    const parentStatePath = agentsIndex >= 0 ? `${flow.statePath.slice(0, agentsIndex)}/agents/${flow.parentAgentId}/runs/${flow.parentRunId}/state.json` : undefined;
    if (conductor && conductor.agentId === flow.parentAgentId && conductor.runId === flow.parentRunId &&
        conductor.agentId && conductor.runId && (!conductor.statePath || conductor.statePath === parentStatePath) &&
        Object.keys(conductor).every(key => ["agentId", "runId", "statePath"].includes(key))) {
      delete detail.conductor; // The same parent run is already addressable by its exact IDs.
    }
    const goal = record(detail.goal);
    if (goal) detail.goal = inherited(without(goal, ["requestHash"]), { workflowId: workflow.id, title: workflow.title });
    context.controlCenter = detail;
  }
  if (Array.isArray(flow.dispatchHistory)) context.dispatchHistory = flow.dispatchHistory.map(value => {
    const entry = record(value);
    return entry ? inherited(without(entry, ["context", "requestHash", "receiptRequestHash"]), { workflowId: workflow.id }) : value;
  });
  return context;
}
