/** Prompt indexes only. The runtime retains the complete records behind these references. */
import { WORKFLOW_REPORT_READ_GUIDANCE, CHILD_REPORT_READ_GUIDANCE, WORKFLOW_REPORT_GUIDANCE, CHILD_REPORT_GUIDANCE, EXPERT_HELPER_CHILD_REPORT_GUIDANCE,
  FOLLOW_THROUGH_CHILD_REPORT_GUIDANCE, RELAY_ONLY_WORKFLOW_REPORT_GUIDANCE, RELAY_ONLY_CHILD_REPORT_GUIDANCE, WORKFLOW_DECISION_GUIDANCE } from "../../../common/request-envelope";

export { WORKFLOW_REPORT_READ_GUIDANCE, CHILD_REPORT_READ_GUIDANCE, WORKFLOW_REPORT_GUIDANCE, CHILD_REPORT_GUIDANCE, EXPERT_HELPER_CHILD_REPORT_GUIDANCE,
  FOLLOW_THROUGH_CHILD_REPORT_GUIDANCE, RELAY_ONLY_WORKFLOW_REPORT_GUIDANCE, RELAY_ONLY_CHILD_REPORT_GUIDANCE, WORKFLOW_DECISION_GUIDANCE };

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
