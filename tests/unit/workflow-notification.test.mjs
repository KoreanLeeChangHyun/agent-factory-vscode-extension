import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { childReportContext, workflowReportContext } = await importTypeScript("src/infrastructure/agent-factory/runtime/workflow-notification.ts");

test("workflow notification indexes retain every task, outcome and source without repeated task prose", () => {
  const prose = "원문😀를 자르지 않습니다.\n".repeat(600);
  const statuses = ["completed", "failed", "cancelled", "blocked", "pending", "running", "needs-human-decision"];
  const tasks = Array.from({ length: 150 }, (_, index) => ({
    id: "task-" + index, title: "작업 " + index, description: prose, completionCriteria: prose,
    allocation: { reason: prose, inputs: { source: prose } },
    workAgentId: "worker-" + index, workRunId: "run-" + index, workStatus: statuses[index % statuses.length],
    verificationStatus: "pending", verificationDisposition: "not-requested", requestRevision: index + 1,
    requestPath: "/fixture/requests/" + index + ".md", dependsOn: index ? ["task-" + (index - 1)] : [],
    workRun: { agentId: "worker-" + index, runId: "run-" + index, role: "work", status: statuses[index % statuses.length],
      activity: prose, taskBinding: { workflowId: "workflow", taskId: "task-" + index, title: "작업 " + index,
        requestFile: "/fixture/requests/" + index + ".md", description: prose, allocation: { reason: prose } },
      card: { receipt: { outcome: "completed", checksRun: true }, verification: { status: "not-requested" } } }
  }));
  const flow = { loopId: "loop", status: "runtime-error", taskMode: "work-verification", statePath: "/fixture/loop/state.json",
    stateRevision: 27, parentAgentId: "main", parentRunId: "origin", workAgentId: "worker-0", latestWorkRunId: "run-149",
    workflow: { id: "workflow", index: 149, tasks }, controlCenter: { tasks, progress: { workflow: { tasks } },
      consistency: "sequential-observations", pendingFindingIds: ["finding-one"], lastVerificationDecision: "failed" },
    pendingDecision: { id: "decision", questionHash: "exact-hash", decisionKind: "clarification", question: prose },
    terminalReason: { code: "integration_preserved", message: prose }, completion: { work: "completed", integration: "preserved", cleanupPending: true },
    taskWorkspaces: { repositories: [{ worktree: "/fixture/preserved", branch: "af-preserved", resultCommit: "exact-commit", checks: "failed" }] },
    contract: { id: "contract", version: 3, progress: { path: "/fixture/contract-v3.md", owner: "main" } },
    controlPlaneError: { code: "read-failed", message: prose }, recovery: { action: "report" }, novelBlocker: { message: prose },
    modelRecommendation: { reasons: prose }, teamAssignment: { inputs: prose },
    dispatchHistory: tasks.map(task => ({ agentId: task.workAgentId, runId: task.workRunId, taskId: task.id, workflowId: "workflow",
      role: "work", requestPath: task.requestPath, requestRevision: task.requestRevision, trigger: "revision", context: prose })) };
  const before = structuredClone(flow);
  const index = workflowReportContext(flow);
  assert.deepEqual(flow, before, "Only the new model input is projected; runtime/UI records are untouched");
  assert.equal(index.workflow.tasks.length, tasks.length, "No task-count limit");
  assert.equal(index.dispatchHistory.length, flow.dispatchHistory.length, "Every prior run remains addressable");
  for (const key of ["loopId", "status", "taskMode", "statePath", "stateRevision", "parentAgentId", "parentRunId", "workAgentId", "latestWorkRunId",
    "pendingDecision", "terminalReason", "completion", "taskWorkspaces", "contract", "controlPlaneError", "recovery", "novelBlocker"]) {
    assert.deepEqual(index[key], flow[key], key + " is not summarized or truncated");
  }
  assert.deepEqual(index.controlCenter.pendingFindingIds, flow.controlCenter.pendingFindingIds);
  assert.equal(index.controlCenter.lastVerificationDecision, "failed");
  for (const [position, task] of index.workflow.tasks.entries()) {
    const original = tasks[position];
    for (const key of ["id", "title", "workAgentId", "workRunId", "workStatus", "verificationStatus", "verificationDisposition", "requestRevision", "requestPath", "dependsOn"]) {
      assert.deepEqual(task[key], original[key]);
    }
    assert.equal(task.description, undefined);
    assert.equal(task.workRun.taskBinding.description, undefined);
    assert.equal(task.workRun.taskBinding.requestFile ?? task.requestPath, original.requestPath);
    assert.equal(task.workRun.agentId ?? task.workAgentId, original.workAgentId);
    assert.equal(task.workRun.runId ?? task.workRunId, original.workRunId);
    assert.equal(task.workRun.status ?? task.workStatus, original.workStatus);
    assert.deepEqual(task.workRun.card, original.workRun.card, "Completion is not promoted to an independent verification pass");
    assert.equal(index.dispatchHistory[position].runId, original.workRunId);
  }
  assert.ok(Buffer.byteLength(JSON.stringify(index)) < Buffer.byteLength(JSON.stringify(flow)) / 5,
    "Same synthetic workload uses less input by removing duplicated prose, without dropping tasks or outcomes");
});

test("equal references inherit once while conflicting snapshots and meaningful false/zero values remain explicit", () => {
  const flow = { loopId: "loop", status: "completed", statePath: "/fixture/agents/worker/loops/loop/state.json", stateRevision: 2,
    parentAgentId: "main", parentRunId: "origin", completion: { work: "completed", cleanupPending: false }, stopPending: false,
    revisionCount: 0, pendingDecision: null, novelField: "", workflow: { id: "flow", title: "Title", tasks: [{ id: "task", title: "Task",
      workAgentId: "worker", workRunId: "run", workStatus: "completed", requestPath: "/fixture/request.md", requestRevision: 2,
      workRun: { agentId: "worker", runId: "run", role: "work", status: "failed", parentAgentId: "main", parentRunId: "origin",
        taskBinding: { workflowId: "flow", taskId: "task", title: "Task", requestFile: "/fixture/request.md", requestRevision: 1 },
        card: { receipt: { outcome: "failed", checksRun: false, changedPaths: [] }, error: "Contradicting observation" } } }] },
    controlCenter: { status: "completed", statePath: "/fixture/agents/worker/loops/loop/state.json", stateRevision: 1,
      completion: { work: "failed", cleanupPending: false }, pendingDecision: { id: "still-pending", question: "Choose" },
      conductor: { agentId: "main", runId: "origin", statePath: "/fixture/agents/main/runs/origin/state.json" },
      goal: { workflowId: "flow", title: "Title", requestPath: "/fixture/original-request.md" } },
    dispatchHistory: [{ workflowId: "flow", agentId: "worker", runId: "run" }, { workflowId: "different", agentId: "other", runId: "older" }] };
  const before = structuredClone(flow), index = workflowReportContext(flow);
  assert.deepEqual(flow, before);
  assert.equal(index.stopPending, false); assert.equal(index.revisionCount, 0); assert.equal(index.novelField, "");
  const run = index.workflow.tasks[0].workRun;
  assert.equal(run.agentId, undefined); assert.equal(run.runId, undefined);
  assert.equal(run.status, "failed", "A conflicting run status cannot inherit the task's completed status");
  assert.equal(run.taskBinding.requestRevision, 1);
  assert.deepEqual(run.card, flow.workflow.tasks[0].workRun.card);
  assert.equal(index.controlCenter.status, undefined);
  assert.equal(index.controlCenter.statePath, undefined);
  assert.equal(index.controlCenter.stateRevision, 1);
  assert.deepEqual(index.controlCenter.completion, flow.controlCenter.completion);
  assert.deepEqual(index.controlCenter.pendingDecision, flow.controlCenter.pendingDecision);
  assert.equal(index.controlCenter.conductor, undefined);
  assert.deepEqual(index.controlCenter.goal, { requestPath: "/fixture/original-request.md" });
  assert.equal(index.dispatchHistory[0].workflowId ?? index.workflow.id, "flow");
  assert.equal(index.dispatchHistory[1].workflowId, "different");
  flow.controlCenter.conductor.statePath = "/fixture/other-project/agents/main/runs/origin/state.json";
  assert.deepEqual(workflowReportContext(flow).controlCenter.conductor, flow.controlCenter.conductor, "Conflicting paths stay visible");
  flow.workflow.tasks[0].workRun.runId = "another-run";
  const different = workflowReportContext(flow).workflow.tasks[0].workRun;
  assert.equal(different.runId, "another-run");
  assert.deepEqual(different.taskBinding, flow.workflow.tasks[0].workRun.taskBinding);
  const malformed = { ...flow, workflow: { tasks: [{ workAgentId: 1, workRunId: 2,
    workRun: { agentId: 1, runId: 2, taskBinding: { description: "Only source" } } }] } };
  const original = structuredClone(malformed);
  assert.deepEqual(workflowReportContext(malformed).workflow.tasks, malformed.workflow.tasks);
  assert.deepEqual(malformed, original, "Malformed identities never mutate the source during projection");
});

test("unresolvable legacy notification shapes retain their complete payload", () => {
  for (const flow of [{ status: "completed", workflow: { tasks: [{ description: "Only source" }] } },
    { statePath: "/fixture/state.json", controlCenter: { tasks: [{ description: "Only task list" }] } }]) {
    assert.equal(workflowReportContext(flow), flow);
  }
  for (const child of [{ agentId: "worker", taskBinding: { description: "No run identity" } },
    { runId: "run", taskBinding: { description: "No agent identity" } }]) assert.equal(childReportContext(child), child);
});

test("child report indexes preserve result/receipt evidence, exact binding references and arbitrary long titles", () => {
  const child = { agentId: "verifier", runId: "verify-run", verifiedWorkRunId: "work-run", role: "verification", status: "failed",
    taskMode: "work-verification", card: { receipt: { outcome: "failed", checksRun: true }, error: "Exact result-read failure" },
    taskBinding: { workflowId: "flow", taskId: "task", title: "긴 제목😀".repeat(1000), requestFile: "/fixture/verify/request.md",
      taskListFile: "/fixture/tasks.json", requestRevision: 4, contract: { id: "contract", version: 2 }, description: "Large brief".repeat(1000) } };
  const before = structuredClone(child);
  const index = childReportContext(child);
  for (const key of ["agentId", "runId", "verifiedWorkRunId", "role", "status", "taskMode", "card"]) assert.deepEqual(index[key], child[key]);
  for (const key of ["workflowId", "taskId", "title", "requestFile", "taskListFile", "requestRevision", "contract"]) {
    assert.deepEqual(index.taskBinding[key], child.taskBinding[key]);
  }
  assert.equal(index.taskBinding.description, undefined);
  assert.deepEqual(child, before);
});
