/**
 * A Main session's task workflows and the project's task list (moved from `agent-client.ts`, unit 30): observing each
 * loop (`loop.py status` bound to its parent run), the Human's decisions on it, the task list and its record files,
 * task and agent deletion, and the plugin's background jobs. Which loops exist and their parent run come from the
 * project snapshot; each task's record files from the plugin (`screen.py runs --files`, lane 2).
 */
import type * as MessagesTypes from "../../../../protocol/messages";
import type { ProjectTaskEntry } from "../../../../protocol/messages";
import type { ProjectWorkflow } from "../../../../common/types/screen-snapshot";
import type { TaskStopTarget } from "../../../../common/types/agent-runtime";
import { localize } from "../../../../common/localization";
import type { BackgroundJob, BackgroundOutcome } from "../../../../modules/helpers";
import { historyPresentation } from "../../../../modules/timeline";
import { pluginRuntimeEnvironment } from "../../plugin/development-plugin";
import { resultHighlight, resultSummaryLine } from "../../projects/project-tasks";
import { MANAGED_ID, readLoopOutput, readRecord, readRecordOrUndefined, textOf } from "../records/records";
import { REVISION_LIMIT_EXTENSION, type ChildAgentSession, type RevisionLimitDecision } from "../records/types";
import { truncate } from "../runs/events";
import type { ClientCore } from "./client-core";

type DecisionCommand = "close" | "extend-revisions" | "stop-task" | "answer" | "restart" | "workspace";

export async function stopTask(client: ClientCore, mainAgentId: string, target: TaskStopTarget): Promise<Record<string, unknown> | undefined> {
  const agents = await client.listChildSessions(mainAgentId);
  // Read fresh engine state before allowing a direct-run cancel. An omitted Loop binding
  // must not bypass its engine and leave it free to dispatch the next stage.
  const loops = await client.refreshWorkflows(mainAgentId, agents, false, true);
  const owned = loops.filter(loop => (loop.workflow as { id?: string } | undefined)?.id === target.workflowId);
  if (target.loopId) {
    const loop = owned.find(loop => loop.loopId === target.loopId && loop.workAgentId === target.workAgentId);
    if (!loop) throw new Error("Task Loop does not belong to this Main conversation");
    const tasks = (loop.workflow as { tasks?: { id?: string }[] }).tasks;
    if (tasks?.length !== 1 || tasks[0]?.id !== target.taskId) throw new Error("Stopping one task in a multi-task Loop is unsupported");
    return workflowDecision(client, mainAgentId, target.workAgentId!, target.loopId, "stop-task",
      ["--workflow-id", target.workflowId, "--task-id", target.taskId], "Human selected Stop task", "Task stop failed");
  }
  if (owned.length) throw new Error("This task requires its exact Loop binding");
  const agent = agents.find(agent => agent.agentId === target.agentId && agent.runId === target.runId &&
    agent.taskBinding?.workflowId === target.workflowId && agent.taskBinding?.taskId === target.taskId);
  if (!agent || agent.agentId === mainAgentId) throw new Error("Task run does not belong to this Main conversation");
  if (!["accepted", "queued", "starting", "running", "cancelling"].includes(agent.status)) throw new Error("This task run cannot be cancelled in its current state");
  await client.cancel(agent.agentId, agent.runId!);
  return undefined;
}

export function closeWorkflow(client: ClientCore, mainAgentId: string, workAgentId: string, loopId: string): Promise<Record<string, unknown>> {
  return workflowDecision(client, mainAgentId, workAgentId, loopId, "close", [], "Human selected Close failed workflow", "Workflow close failed");
}

/**
 * Starts this Main conversation's failed task again (`loop.py restart`, helper-ux HP L17): the same task, worker and
 * settings in a new Work run, the failed run kept. The plugin allows it only while the project snapshot's `canRestart`
 * does. The reference names the failed run, so a repeated click on the same failure is acknowledged once and never starts
 * the task twice, while a later failure of the restarted task can be restarted again.
 */
export async function restartWorkflow(client: ClientCore, mainAgentId: string, workAgentId: string, loopId: string): Promise<Record<string, unknown>> {
  const entry = await projectWorkflow(client, workAgentId, loopId);
  const verdict = readRecordOrUndefined(readRecordOrUndefined(entry?.actions)?.canRestart);
  if (!entry || verdict?.allowed !== true) {
    throw Object.assign(new Error(`Task restart is not allowed${typeof verdict?.reason === "string" ? ` (${verdict.reason})` : ""}`),
      typeof verdict?.reason === "string" ? { code: verdict.reason } : {});
  }
  const failed = textOf(readRecordOrUndefined((entry as { readonly currentChild?: unknown }).currentChild)?.runId) ?? String(entry.stateRevision ?? "");
  return workflowDecision(client, mainAgentId, workAgentId, loopId, "restart", [], "Human selected Restart failed task", "Task restart failed", `:restart:${failed}`);
}

/**
 * Ends the wait of a task question no chat can answer (project snapshot `orphanQuestions`, helper-ux HP L4): the Main run
 * that started the loop is gone, so `loop.py close` runs without a parent binding. The loop and its records stay.
 */
export async function closeOrphanQuestion(client: ClientCore, workAgentId: string, loopId: string): Promise<Record<string, unknown>> {
  const orphan = (await client.screen.orphanQuestions()).find(entry => entry.workAgentId === workAgentId && entry.loopId === loopId);
  const verdict = readRecordOrUndefined(orphan?.actions?.canClose);
  if (!orphan || verdict?.allowed !== true) throw new Error("The task question is no longer waiting without a chat; reload it");
  const location = await client.location();
  const output = await client.scriptProcess("loop.py", ["close",
    "--project-root", client.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId,
    "--work-agent", workAgentId, "--loop-id", loopId, "--actor", "human",
    "--authorization-reference", `project:orphan:${loopId}`,
    "--decision-evidence", "Human closed a task question whose chat run is gone"], unboundEnvironment(client));
  client.state.workflowSnapshots.delete(workAgentId + "/" + loopId);
  client.state.projectTaskCache.deleteWhere(() => true);
  return readLoopOutput(output, "Task question close failed");
}

/** The plugin runtime environment without a parent run or policy the extension host may have inherited: as the user. */
function unboundEnvironment(client: ClientCore): NodeJS.ProcessEnv {
  const environment = { ...pluginRuntimeEnvironment(client.developmentRoot) };
  delete environment.AGENT_FACTORY_PARENT_STATE;
  delete environment.AGENT_FACTORY_EXECUTION_POLICY;
  return environment;
}

/** The Human's click on a loop stopped at its revision limit: three more revisions, or the end of the loop. */
export function decideRevisionLimit(client: ClientCore, mainAgentId: string, workAgentId: string, loopId: string, decision: RevisionLimitDecision): Promise<Record<string, unknown>> {
  return decision === "continue"
    ? workflowDecision(client, mainAgentId, workAgentId, loopId, "extend-revisions", ["--additional", String(REVISION_LIMIT_EXTENSION)],
      `Human selected Continue at the revision limit (${REVISION_LIMIT_EXTENSION} more revisions)`, "Workflow continuation failed")
    : workflowDecision(client, mainAgentId, workAgentId, loopId, "close", [], "Human selected Stop at the revision limit", "Workflow close failed");
}

export async function answerWorkflow(client: ClientCore, mainAgentId: string, workAgentId: string, loopId: string, decisionId: string, questionHash: string, answer: string): Promise<Record<string, unknown>> {
  // The question's hash and binding as the plugin's project snapshot shows them (unit 30), never the loop record.
  const question = (await projectWorkflow(client, workAgentId, loopId))?.decisionQuestions?.[decisionId];
  if (!question) throw new Error("Workflow decision was not found; reload it before answering");
  if (question.questionHash !== questionHash || !answer.trim()) throw new Error("Decision question changed; reload it before answering");
  const response = { decisionId, questionHash, answer, projectRoot: client.projectRoot, loopId, taskId: question.taskId ?? undefined, runId: question.runId ?? undefined };
  return workflowDecision(client, mainAgentId, workAgentId, loopId, "answer", ["--response-json", JSON.stringify(response)], answer, "Workflow answer failed");
}

/** The Human's merge or discard of an owner's helper worktree that waits for review (`loop.py workspace`, design-main-chat 29.7). */
export function reviewHelperWorkspace(client: ClientCore, mainAgentId: string, workAgentId: string, loopId: string, action: "merge" | "discard"): Promise<Record<string, unknown>> {
  return workflowDecision(client, mainAgentId, workAgentId, loopId, "workspace", ["--action", action],
    `Human selected ${action} of the helper's worktree`, "Helper worktree " + action + " failed", ":workspace:" + action);
}

/** The project snapshot's workflow of this loop (unit 30): the plugin reads the loop and its parent run. */
export async function projectWorkflow(client: ClientCore, workAgentId: string, loopId: string): Promise<ProjectWorkflow | undefined> {
  return (await client.screen.workflows()).find(entry => entry.workAgentId === workAgentId && entry.loopId === loopId);
}

/** Run a Human-only loop command bound to the Main run that started the workflow, with the click as decision evidence. */
async function workflowDecision(client: ClientCore, mainAgentId: string, workAgentId: string, loopId: string, command: DecisionCommand,
  extra: readonly string[], evidence: string, failure: string, reference = ""): Promise<Record<string, unknown>> {
  const location = await client.location();
  const entry = await projectWorkflow(client, workAgentId, loopId);
  if (!entry) throw new Error("Workflow was not found");
  // The plugin names the parent only when the loop's parent state path is that Main run's state file in this project.
  const parent = entry.parent;
  if (!parent || parent.agentId !== mainAgentId || !MANAGED_ID.test(parent.runId) || typeof parent.statePath !== "string") {
    throw new Error("Workflow does not belong to this Main conversation");
  }
  const output = await client.scriptProcess("loop.py", [command,
    "--project-root", client.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId,
    "--work-agent", workAgentId, "--loop-id", loopId, "--actor", "human",
    "--authorization-reference", `chat:${mainAgentId}:workflow:${loopId}${reference}`,
    "--decision-evidence", evidence, ...extra], { ...pluginRuntimeEnvironment(client.developmentRoot),
    AGENT_FACTORY_PARENT_STATE: parent.statePath, AGENT_FACTORY_EXECUTION_POLICY: JSON.stringify(parent.executionPolicy) });
  const snapshot = readLoopOutput(output, failure);
  snapshot.parentConversationId = parent.conversationId ?? null;
  client.state.workflowSnapshots.delete(workAgentId + "/" + loopId);
  return presentWorkflow(client, snapshot, entry.createdAt, mainAgentId, parent.runId);
}

/** Add what the task panel needs beside the runtime snapshot; the pause only where the runtime advertises it. */
export async function presentWorkflow(client: ClientCore, snapshot: Record<string, unknown>, createdAt: unknown, mainAgentId: string, parentRun: string): Promise<Record<string, unknown>> {
  // The parent state path was checked against this Main and exact run by the caller.
  snapshot.parentAgentId = mainAgentId;
  snapshot.parentRunId = parentRun;
  // Loop creation is the dispatch time of its cards; older runtimes omit it from the snapshot.
  const dispatchedAt = typeof snapshot.createdAt === "string" ? snapshot.createdAt : createdAt;
  if (typeof dispatchedAt === "string" && dispatchedAt) snapshot.dispatchedAt = dispatchedAt;
  // Enrich each stage from its own captured run, including earlier tasks no longer in the child list.
  const workflow = readRecordOrUndefined(snapshot.workflow);
  if (workflow && Array.isArray(workflow.tasks)) {
    await Promise.all(workflow.tasks.map(async value => {
      const task = readRecordOrUndefined(value);
      if (!task) return;
      const workspace = readRecordOrUndefined(readRecordOrUndefined(snapshot.taskWorkspaces)?.[String(task.id)]);
      if (workspace && Array.isArray(workspace.repositories)) {
        task.workspaceSummary = workspace.repositories.map(value => {
          const unit = readRecordOrUndefined(value);
          if (!unit) return "";
          return localize("unit.task.detail", String(unit.repositoryRoot), String(unit.branch), String(unit.targetBranch),
            localize("unit.task." + String(unit.phase)), String(unit.path), String(unit.baseCommit),
            unit.mergeCommit ? localize("unit.task.merge", String(unit.mergeCommit)) : "",
            unit.cleanupPending ? localize("unit.task.cleanup.pending") : "");
        }).filter(Boolean).join("\n");
      }
      for (const role of ["work", "verification"] as const) {
        const agentId = task[role + "AgentId"] || snapshot[role + "AgentId"];
        const runId = task[role + "RunId"];
        if (typeof agentId !== "string" || !MANAGED_ID.test(agentId) || typeof runId !== "string" || !MANAGED_ID.test(runId)) continue;
        const captured = await client.latestRunInfo(agentId, runId);
        if (captured.model) task[role + "Model"] = captured.model;
        if (role === "work" && captured.workProfile) task.workProfile = captured.workProfile;
        if (captured.runId === runId && captured.status !== "unknown") task[role + "Run"] = { ...captured, agentId, role };
      }
    }));
  }
  if (snapshot.pause !== undefined && snapshot.pause !== null && !(await revisionLimitPauseAdvertised(client, mainAgentId))) delete snapshot.pause;
  return snapshot;
}

async function revisionLimitPauseAdvertised(client: ClientCore, mainAgentId: string): Promise<boolean> {
  // The cached probe of this conversation; a failed probe keeps the text message only.
  try { return (await client.capabilities(mainAgentId)).submit.revisionLimitPause === true; }
  catch { return false; }
}

export function advanceWorkflows(client: ClientCore, mainAgentId: string, agents: readonly ChildAgentSession[], drive = true): Promise<readonly Record<string, unknown>[]> {
  const identity = [...new Set(agents.filter(agent => agent.role === "work").map(agent => agent.agentId))].sort();
  return client.state.workflowRefreshCache.get(JSON.stringify([mainAgentId, identity, drive]), () => client.refreshWorkflows(mainAgentId, agents, drive, !drive));
}

/**
 * The loops of these workers that this Main conversation started, each observed by `loop.py status` bound to its parent
 * run. Which loops exist, their parent run and whether one changed come from the plugin's project snapshot (unit 30).
 * The loops not observed since they last changed are read in one plugin process (`loop.py status-many`, helper-ux HP
 * L19), with the same status document per loop; a plugin without it is asked one loop at a time as before.
 */
export async function refreshWorkflows(client: ClientCore, mainAgentId: string, agents: readonly ChildAgentSession[], drive: boolean, fullScan = false): Promise<readonly Record<string, unknown>[]> {
  const location = await client.location();
  const observed = client.state.workflowSnapshots;
  const workers = new Set(agents.filter(agent => agent.role === "work").map(agent => agent.agentId));
  const listed = (await client.screen.workflows()).filter(entry => workers.has(entry.workAgentId) && MANAGED_ID.test(entry.loopId));
  type Read = { readonly entry: ProjectWorkflow; readonly parent: WorkflowParent; readonly key: string; readonly signature: string };
  const slots: ({ readonly cached: Record<string, unknown> } | { readonly read: Read })[] = [];
  for (const agentId of workers) {
    const loops = listed.filter(entry => entry.workAgentId === agentId)
      .sort((left, right) => left.loopId < right.loopId ? -1 : left.loopId > right.loopId ? 1 : 0);
    for (const entry of fullScan ? loops : loops.slice(-100)) {
      // The plugin names the parent only when the loop's parent state path is that Main run's state file here.
      const parent = entry.parent;
      if (!entry.workflowId || !parent || parent.agentId !== mainAgentId || !MANAGED_ID.test(parent.runId) || typeof parent.statePath !== "string") continue;
      const key = agentId + "/" + entry.loopId;
      // A later loop that takes a failed one over changes only the failed one's `retriedBy`, so it is part of the signature.
      const signature = JSON.stringify([entry.stateRevision ?? null, entry.updatedAt ?? null, entry.status ?? null, parent, entry.retriedBy ?? null]);
      const cached = observed.get(key);
      // An active loop's child runs move without changing the loop state; it is observed again after a second.
      const advancing = entry.status === "active";
      if (cached?.signature === signature && (!advancing || (!drive && Date.now() - cached.observedAt < 1000))) slots.push({ cached: cached.snapshot });
      else slots.push({ read: { entry, parent, key, signature } });
    }
  }
  const pending = slots.flatMap(slot => "read" in slot ? [slot.read] : []);
  const statuses = await loopStatuses(client, location, pending.map(slot => [slot.entry.workAgentId, slot.entry.loopId, slot.parent] as const));
  const presented = await Promise.all(pending.map(async (slot, index) => {
    const snapshot = statuses[index]!;
    snapshot.parentConversationId = slot.parent.conversationId ?? null;
    // The plugin's verdicts on the task (`canStop`, `workerCommand`, `canRestart`; helper-ux HP L17) for its buttons.
    if (slot.entry.actions) snapshot.taskActions = slot.entry.actions;
    // The loops that took this failed one over (single chat 2026-12-08 retry), as the plugin linked them.
    if (slot.entry.retriedBy?.length) snapshot.retriedBy = slot.entry.retriedBy;
    await presentWorkflow(client, snapshot, slot.entry.createdAt, mainAgentId, slot.parent.runId);
    return snapshot;
  }));
  pending.forEach((slot, index) => {
    observed.set(slot.key, { signature: slot.signature, observedAt: Date.now(), snapshot: presented[index]! });
    while (observed.size > 256) observed.delete(observed.keys().next().value!);
  });
  let next = 0;
  return slots.map(slot => "read" in slot ? presented[next++]! : slot.cached);
}

type WorkflowParent = NonNullable<ProjectWorkflow["parent"]>;
/** Clients whose plugin has no `loop.py status-many` (an older plugin): their loops are read one at a time. */
const singleStatusClients = new WeakSet<ClientCore>();

/** Each loop's `loop.py status` document, in order: one process for all of them when the plugin batches them. */
async function loopStatuses(client: ClientCore, location: { readonly home: string; readonly projectId: string },
  loops: readonly (readonly [string, string, WorkflowParent])[]): Promise<Record<string, unknown>[]> {
  if (!loops.length) return [];
  const base = ["--project-root", client.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId];
  if (loops.length > 1 && !singleStatusClients.has(client)) {
    const output = await client.scriptProcess("loop.py", ["status-many", ...base, ...loops.flatMap(([agentId, loopId]) => ["--loop", `${agentId}/${loopId}`])],
      unboundEnvironment(client));
    let document: Record<string, unknown> | undefined;
    try { document = readRecordOrUndefined(JSON.parse(output.stdout)); } catch { document = undefined; }
    const error = readRecordOrUndefined(document?.error);
    if (document?.kind === "error" && error?.code === "invalid_arguments" && /invalid choice: 'status-many'/.test(String(error.message))) {
      singleStatusClients.add(client);
    } else {
      const entries = Array.isArray(document?.loops) ? document.loops.map(readRecordOrUndefined) : [];
      if (output.exitCode !== 0 || document?.kind !== "loop-status-batch" || entries.length !== loops.length) {
        throw new Error(`Workflow reconciliation failed: ${textOf(error?.message) ?? (output.stderr.trim() || "Runtime returned an invalid response")}`);
      }
      return entries.map((entry, index) => {
        const [agentId, loopId] = loops[index]!;
        const status = readRecordOrUndefined(entry?.status);
        if (entry?.workAgentId !== agentId || entry?.loopId !== loopId || !status) {
          throw new Error(textOf(readRecordOrUndefined(entry?.error)?.message) ?? "Workflow reconciliation failed: Runtime returned an invalid response");
        }
        return status;
      });
    }
  }
  const statuses: Record<string, unknown>[] = [];
  for (const [agentId, loopId, parent] of loops) {
    const policy = readRecord(parent.executionPolicy, "workflow parent execution policy");
    // Bind both values to the same captured run. The runtime validates the snapshot against that run and its session.
    // A loop that lost its driver is healed by the plugin's background job (`background.py heal`, unit E7).
    const output = await client.scriptProcess("loop.py", ["status", ...base, "--work-agent", agentId, "--loop-id", loopId],
      { ...pluginRuntimeEnvironment(client.developmentRoot), AGENT_FACTORY_PARENT_STATE: parent.statePath, AGENT_FACTORY_EXECUTION_POLICY: JSON.stringify(policy) });
    statuses.push(readLoopOutput(output, "Workflow reconciliation failed"));
  }
  return statuses;
}

/**
 * One background job of the plugin (`background.py`, unit P12): what is due and what it changes is the plugin's
 * judgement; the host's timer only calls (unit E7). A job another window runs now answers `busy`. A job that settled
 * or healed a loop drops the task list cache, so the next work-list read shows its new state.
 */
export async function backgroundJob(client: ClientCore, job: BackgroundJob): Promise<BackgroundOutcome> {
  const output = await client.pluginProcess("background.py", [job]);
  let document: Record<string, unknown> | undefined;
  try { document = readRecordOrUndefined(JSON.parse(output.stdout.trim())); } catch { document = undefined; }
  const error = document?.kind === "error" ? readRecordOrUndefined(document.error) : undefined;
  if (output.exitCode !== 0 || !document || error) {
    throw Object.assign(new Error(`background.py ${job} failed: ${textOf(error?.message) ?? (output.stderr || output.stdout).trim().slice(0, 400)}`),
      error?.code ? { code: error.code } : {});
  }
  const outcome = document as unknown as BackgroundOutcome;
  if (outcome.status === "done" && ((outcome.swept ?? 0) > 0 || (outcome.healed ?? 0) > 0)) client.state.projectTaskCache.deleteWhere(() => true);
  return outcome;
}

/**
 * The plugin's task list (`tasks` screen snapshot, unit 30): the plugin reads the loop and run records and projects
 * every brief; the host summarizes each report's beginning and presents each starting Main request once.
 */
export async function readProjectTasks(client: ClientCore): Promise<readonly ProjectTaskEntry[]> {
  const shown = await client.screen.tasks();
  if (!shown) return [];
  const requests = new Map<string, MessagesTypes.ProjectTaskRun["humanRequest"]>();
  const humanRequest = (origin: unknown): MessagesTypes.ProjectTaskRun["humanRequest"] => {
    const found = readRecordOrUndefined(origin);
    const agentId = textOf(found?.agentId), runId = textOf(found?.runId);
    if (!agentId || !runId) return undefined;
    const key = agentId + "/" + runId;
    if (!requests.has(key)) {
      const raw = shown.origins[key]?.request;
      const visible = typeof raw === "string" ? historyPresentation(raw, "direct", false) : undefined;
      // An engine continuation is not a new user request. Do not relabel machine notifications as user text.
      requests.set(key, visible && !visible.submission.backgroundContinuation ? { agentId, runId, text: visible.text } : undefined);
    }
    return requests.get(key);
  };
  const result = (value: unknown): MessagesTypes.ProjectTaskRun["result"] => {
    const found = readRecordOrUndefined(value);
    if (found?.availability === "recorded") {
      // The plugin keeps the report's beginning that the summary line and highlight read (`result.lead`).
      const lead = typeof found.lead === "string" ? found.lead : "";
      const summary = resultSummaryLine(lead);
      const highlight = resultHighlight(lead);
      return { availability: "recorded", ...(summary ? { summary: truncate(summary, 240) } : {}), ...(highlight ? { highlight: truncate(highlight, 160) } : {}) };
    }
    if (found?.availability === "missing") return { availability: "missing" };
    return found?.availability === "error" ? { availability: "error", error: textOf(found.error) ?? "result_unreadable" } : undefined;
  };
  const list = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.map(readRecordOrUndefined).filter(item => item !== undefined) : [];
  return shown.briefs.map(brief => ({ ...brief, tasks: list(brief.tasks).map(task => ({ ...task, runs: list(task.runs).map(run => {
    const { origin, result: recorded, ...fields } = run;
    const request = humanRequest(origin), presented = result(recorded);
    return { ...fields, ...(request ? { humanRequest: request } : {}), ...(presented ? { result: presented } : {}) };
  }) })) })) as unknown as ProjectTaskEntry[];
}

/** The record files of one task: its loop's state, then each run's files in the order the plugin lists them. */
export async function projectTaskRecords(client: ClientCore, workflowId: string, taskId: string): Promise<readonly { name: string; path: string }[]> {
  const entry = (await client.listProjectTasks()).find(value => value.id === workflowId);
  const task = entry?.tasks.find(value => value.id === taskId);
  if (!entry || !task || !entry.workAgentId || !entry.loopId) return [];
  const runs = (task.runs ?? []).filter(run => MANAGED_ID.test(run.agentId) && MANAGED_ID.test(run.runId));
  const found = await client.runRecords.documents({ runs: runs.map(run => [run.agentId, run.runId] as const), files: true,
    loopStates: [[entry.workAgentId, entry.loopId]] });
  const records = found.loops.map(loop => ({ name: "Loop state", path: loop.statePath }));
  for (const [index, run] of runs.entries()) {
    for (const file of found.runs[index]?.files ?? []) records.push({ name: `${run.role} · ${run.runId} · ${file.name}`, path: file.path });
  }
  return records;
}

export async function deleteTask(client: ClientCore, mainAgentId: string, workflowId: string, taskId: string): Promise<Record<string, unknown>> {
  if (![mainAgentId, workflowId, taskId].every(id => MANAGED_ID.test(id))) throw new Error("Invalid task history identity");
  const result = await client.command(["delete-task", "--project-root", client.projectRoot, "--main-agent", mainAgentId,
    "--workflow-id", workflowId, "--task-id", taskId, "--actor", "human",
    "--authorization-reference", `task-history-trash:${mainAgentId}/${workflowId}/${taskId}`]);
  if (result.kind !== "task-history-deleted" || result.mainAgentId !== mainAgentId || result.workflowId !== workflowId || result.taskId !== taskId) {
    throw new Error("Task deletion acknowledgement does not match the selected history");
  }
  invalidateDeleted(client);
  return result;
}

/** Checks deletability without deleting and counts the ended tasks this Main dispatched. */
export async function previewAgentDeletion(client: ClientCore, agentId: string): Promise<{ readonly tasks: number }> {
  if (!MANAGED_ID.test(agentId)) throw new Error("Invalid agent deletion identity");
  const result = await client.command(["delete-agent", "--project-root", client.projectRoot, "--agent", agentId,
    "--actor", "human", "--authorization-reference", `sidebar-trash:${agentId}`, "--preview"]);
  if (result.kind !== "agent-delete-preview" || result.agentId !== agentId || typeof result.tasks !== "number") {
    throw new Error("Agent deletion preview does not match the selected agent");
  }
  return { tasks: result.tasks };
}

export async function deleteAgent(client: ClientCore, agentId: string, options: { readonly withTasks?: boolean } = {}): Promise<Record<string, unknown>> {
  if (!MANAGED_ID.test(agentId)) throw new Error("Invalid agent deletion identity");
  const result = await client.command(["delete-agent", "--project-root", client.projectRoot, "--agent", agentId,
    "--actor", "human", "--authorization-reference", `sidebar-trash:${agentId}`, ...(options.withTasks ? ["--with-tasks"] : [])]);
  if (result.kind !== "agent-deleted" || result.agentId !== agentId) throw new Error("Agent deletion acknowledgement does not match the selected agent");
  invalidateDeleted(client);
  client.state.invalidateCapabilities(agentId);
  return result;
}

/** Every list, observation and plugin answer is read again after a deletion or a forced stop. */
export function invalidateDeleted(client: ClientCore): void {
  client.state.invalidateDeletedHistory();
  client.runRecords.clear();
}
