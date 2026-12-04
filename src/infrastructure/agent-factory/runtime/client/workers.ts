/**
 * The team view's workers (moved from `agent-client.ts`, unit 30): the roster and history (`loop.py team-*`), a run's
 * request view, and the Human's instructions to a worker (steer, revise, a new task, stop, provider handoff). A
 * worker's loops, their parent run and captured settings come from the project snapshot (`workflows[]`, lane 2); a
 * run's request, state and task loop from the plugin (`screen.py runs`).
 */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runStatus } from "../../../../common/run-status";
import type { ProjectWorkflow } from "../../../../common/types/screen-snapshot";
import type { RequestView, TeamHistory, TeamRoster, TeamWorker } from "../../../../protocol/messages";
import { historyPresentation } from "../../../../modules/timeline";
import { pluginRuntimeEnvironment } from "../../plugin/development-plugin";
import { TEAM_PAGE_LENGTH, teamFailure, teamHistoryTasks, teamWorkers } from "../../projects/team-presentation";
import { MANAGED_ID, readRecord, readRecordOrUndefined, textOf } from "../records/records";
import type { WorkerCommandResult, WorkerCommandTarget } from "../records/types";
import { changeRequestFields, requestFields } from "../request-presentation";
import type { ClientCore } from "./client-core";
import { invalidateDeleted } from "./workflows";

type LoopCommand = "steer" | "revise" | "stop-task" | "start" | "handoff";

/** What the Human reads when the plugin's `workerCommand` verdict refuses an instruction (its `reason` is the code). */
const WORKER_COMMAND_REFUSALS: Readonly<Record<string, string>> = {
  worker_command_ambiguous: "This worker has more than one active task; send from the task instead",
  worker_rework_busy: "The worker is running another task; send the rework after it ends",
  worker_rework_scope: "This task does not belong to the selected worker",
  worker_command_not_ready: "The task has no Work run to receive this yet",
  revision_unavailable: "The task cannot be revised from its latest Work run",
  worker_command_unsupported: "This worker has no recorded task to take its settings from"
};

/** The plugin's team roster (loop.py team-roster). An installed plugin without the command reports "unsupported". */
export async function teamRoster(client: ClientCore): Promise<TeamRoster> {
  try { return await teamLive(client, { status: "ok", workers: teamWorkers(await client.teamCommand(["team-roster"])) }); }
  catch (error) { return teamFailure(error); }
}

/** Re-reads only what a roster's running latest runs are doing now: run state, provider phase and latest activity. */
export async function teamLive(client: ClientCore, roster: TeamRoster): Promise<TeamRoster> {
  if (roster.status !== "ok") return roster;
  const enrich = async (worker: TeamWorker): Promise<TeamWorker> => {
    const latest = worker.latestRun;
    if (latest?.status !== "running") return worker;
    const { progressKey: _phase, liveActivity: _activity, ...recorded } = latest;
    try {
      const live = await client.latestRunInfo(worker.agentId, latest.runId);
      const activity = live.status === "running" ? await client.childLatestActivity(worker.agentId, latest.runId) : undefined;
      return { ...worker, latestRun: { ...recorded, status: live.status,
        ...(live.status === "running" && live.progressKey ? { progressKey: live.progressKey } : {}),
        ...(activity ? { liveActivity: activity } : {}) } };
    } catch {
      // A temporarily missing run state leaves the roster's recorded state intact; no activity is guessed.
      return worker;
    }
  };
  const enriched: TeamWorker[] = [];
  for (let index = 0; index < roster.workers.length; index += 4) {
    enriched.push(...await Promise.all(roster.workers.slice(index, index + 4).map(enrich)));
  }
  return { status: "ok", workers: enriched };
}

/** One worker's every task and run (loop.py team-history), with each run's trigger and request/report/receipt state. */
export async function teamHistory(client: ClientCore, agentId: string): Promise<TeamHistory> {
  if (!MANAGED_ID.test(agentId)) return { status: "error", agentId, error: "invalid agent identifier" };
  try { return { status: "ok", agentId, tasks: teamHistoryTasks(await client.teamCommand(["team-history", "--agent", agentId])) }; }
  catch (error) { const failure = teamFailure(error); return failure.status === "unsupported" ? { status: "unsupported", agentId } : { status: "error", agentId, error: failure.status === "error" ? failure.error : "" }; }
}

/** The exact run document the run has, as the plugin lists its record files; undefined when it was never written. */
export async function teamRunDocument(client: ClientCore, agentId: string, runId: string, document: "request" | "result" | "receipt"): Promise<string | undefined> {
  if (!MANAGED_ID.test(agentId) || !MANAGED_ID.test(runId)) return undefined;
  const files = (await client.runRecords.documents({ runs: [[agentId, runId]], files: true })).runs[0]?.files ?? [];
  return files.find(file => file.name === (document === "receipt" ? "receipt.json" : `${document}.md`))?.path;
}

export async function requestView(client: ClientCore, agentId: string, runId: string): Promise<RequestView> {
  if (!MANAGED_ID.test(agentId) || !MANAGED_ID.test(runId)) throw new Error("Invalid request identity");
  const projected = (await client.runRecords.documents({ runs: [[agentId, runId]], request: true, loop: true })).runs[0];
  const state = projected?.found && projected.run?.agentId === agentId && projected.run.runId === runId ? projected.run : undefined;
  if (!state || projected?.request?.availability !== "recorded" || typeof projected.request.text !== "string") throw new Error("The recorded request is unavailable");
  const original = projected.request.text;
  const binding = readRecordOrUndefined(state.taskBinding) ?? readRecordOrUndefined(readRecordOrUndefined(state.dispatchTuple)?.taskBinding) ?? {};
  // Main requests include captured app guidance and automatic engine reports.
  // Reuse history's exact envelope recognition; keep bound task briefs intact.
  const description = textOf(binding.description);
  const presented = state.role === "main" && !description ? historyPresentation(original, "direct", false) : undefined;
  // The task loop the binding names, as the plugin found it: the run's own worker's, else one of the same Main.
  const loop = readRecordOrUndefined(projected.loop);
  const history = Array.isArray(loop?.dispatchHistory) ? loop.dispatchHistory.map(readRecordOrUndefined).filter(Boolean) : [];
  const index = history.findIndex(item => item?.runId === runId && item.agentId === agentId);
  const deliveredRuns = new Set((index >= 0 ? history.slice(0, index + 1) : []).map(item => item?.runId));
  const additions = [
    ...(Array.isArray(loop?.userRevisions) ? loop.userRevisions : []).map(value => ({ value, kind: "revision" as const })),
    ...(Array.isArray(loop?.steering) ? loop.steering : []).map(value => ({ value, kind: "addition" as const }))
  ].flatMap<Record<string, unknown> & { kind: "revision" | "addition" }>(({ value, kind }) => {
    const item = readRecordOrUndefined(value);
    if (!item || item.taskId !== binding.taskId || typeof item.message !== "string") return [];
    if (index >= 0 && !deliveredRuns.has(item.continuationRunId)) return [];
    if (index < 0 && typeof state.acceptedAt === "string" && typeof item.createdAt === "string" && item.createdAt > state.acceptedAt) return [];
    return [{ ...item, kind }];
  });
  const changes = additions.map(item => {
    const dispatch = history.find(value => value?.runId === item.continuationRunId && value?.taskId === binding.taskId);
    return { text: String(item.message), kind: item.kind, fields: changeRequestFields(String(item.message)),
      ...(textOf(item.id) ? { id: String(item.id) } : {}),
      ...(textOf(item.continuationRunId) ? { runId: String(item.continuationRunId) } : {}),
      ...(Number.isSafeInteger(dispatch?.requestRevision) ? { requestRevision: Number(dispatch?.requestRevision) } : {}),
      ...(Number.isSafeInteger(item.number) ? { number: Number(item.number) } : {}),
      ...(Number.isSafeInteger(item.baseRequestRevision) ? { baseRevision: Number(item.baseRequestRevision) } : {}),
      ...(textOf(item.createdAt) ? { at: String(item.createdAt) } : {}), ...(textOf(item.status) ? { status: String(item.status) } : {}) };
  });
  return { agentId, runId, title: textOf(binding.title) || runId,
    ...(presented?.submission.backgroundContinuation ? { backgroundContinuation: true } : {}),
    ...(textOf(binding.workflowId) ? { workflowId: String(binding.workflowId) } : {}),
    ...(textOf(binding.taskId) ? { taskId: String(binding.taskId) } : {}),
    fields: requestFields(description || (presented?.text ?? original), textOf(binding.completionCriteria)), changes, original,
    ...(presented ? { humanText: presented.text } : {}),
    metadata: JSON.stringify({ taskBinding: binding, requestHash: state.requestHash, receiptRequestHash: state.receiptRequestHash,
      executionPolicy: state.executionPolicy, humanApprovalPolicy: state.humanApprovalPolicy, workProfile: state.workProfile,
      taskWorkspace: state.taskWorkspace,
      dispatch: history[index], additions }, null, 2) };
}

/**
 * Reads a team command's lossless Unicode pages: every page until nextOffset is null, each bound to the first page's
 * revision. A record that changes between pages restarts the read from offset 0 (a few times at most).
 */
export async function teamCommand(client: ClientCore, command: readonly string[]): Promise<Record<string, unknown>> {
  const location = await client.location();
  for (let attempt = 0; attempt < 3; attempt++) {
    let offset = 0, revision: string | undefined, text = "", restart = false;
    for (;;) {
      const output = await client.scriptProcess("loop.py", [command[0]!, "--project-root", client.projectRoot,
        "--runtime-home", location.home, "--project-id", location.projectId, ...command.slice(1), "--offset", String(offset), "--length", String(TEAM_PAGE_LENGTH),
        ...(revision ? ["--revision", revision] : [])]);
      let page: Record<string, unknown> | undefined;
      try { page = readRecordOrUndefined(JSON.parse(output.stdout)); } catch { page = undefined; }
      const failure = readRecordOrUndefined(page?.error);
      if (failure?.code === "read_revision_changed") { restart = true; break; }
      if (output.exitCode !== 0 || !page || page.kind !== "text-page" || typeof page.text !== "string" || typeof page.revision !== "string") {
        const message = typeof failure?.message === "string" ? failure.message : output.stderr.trim() || `exit code ${output.exitCode}`;
        const unsupported = failure?.code === "invalid_arguments" && /invalid choice: '?team-/.test(message);
        throw Object.assign(new Error(message), { code: unsupported ? "team_unsupported" : typeof failure?.code === "string" ? failure.code : "team_failed" });
      }
      revision ??= page.revision;
      text += page.text;
      if (page.nextOffset === null || page.nextOffset === undefined) break;
      if (typeof page.nextOffset !== "number" || page.nextOffset <= offset) throw Object.assign(new Error("Invalid team page offset"), { code: "team_failed" });
      offset = page.nextOffset;
    }
    if (!restart) return readRecord(JSON.parse(text), command[0]!);
  }
  throw Object.assign(new Error("Team records kept changing while being read"), { code: "team_failed" });
}

/** The worker's task loop as the project snapshot shows it (its parent run and captured settings, lane 2). */
async function workerLoop(client: ClientCore, agentId: string, loopId: string): Promise<ProjectWorkflow | undefined> {
  return (await client.screen.workflows()).find(entry => entry.workAgentId === agentId && entry.loopId === loopId);
}

/**
 * The Human's instruction to a worker, applied as the plugin decides it (unit E8, `workerCommand`): the running task
 * receives it as a bound addition at its next safe Work turn (loop steer), a named ended task is revised, and an idle
 * worker gets a new task in the same session with its latest task's settings (loop start). The target the Human saw
 * must still be the one the plugin names.
 */
export async function applyWorkerCommand(client: ClientCore, agentId: string, text: string, commandId: string, expected: WorkerCommandTarget = {}): Promise<WorkerCommandResult> {
  if (!MANAGED_ID.test(agentId) || !text.trim() || !/^[A-Za-z0-9-]{8,64}$/.test(commandId) || (expected.rework && (expected.loopId || expected.runId))) throw new Error("Invalid worker command");
  const verdict = await client.screen.workerCommand(agentId, expected.rework);
  const refused = (code: string, message = WORKER_COMMAND_REFUSALS[code] ?? "The worker cannot take this instruction now") => Object.assign(new Error(message), { code });
  if (!verdict.allowed) throw refused(verdict.reason);
  if (expected.rework && verdict.command !== "revise") throw refused("worker_rework_busy");
  const reference = `control-center:${agentId}:${commandId}`;
  const loop = async (loopId: string) => await workerLoop(client, agentId, loopId) ?? (() => { throw refused("worker_command_stale", "The worker's task changed; reload before sending"); })();
  if (verdict.command === "revise") {
    if (expected.rework?.runId && expected.rework.runId !== verdict.runId) throw refused("worker_command_stale", "The task's latest Work run changed; refresh before revising");
    const revised = await controlLoopCommand(client, agentId, verdict.loopId, await loop(verdict.loopId), "revise", ["--actor", "human",
      "--authorization-reference", reference, "--decision-evidence", "Human correction of this exact task from the control center",
      "--workflow-id", verdict.workflowId, "--task-id", verdict.taskId, "--run-id", verdict.runId, "--message", text]);
    client.state.projectTaskCache.deleteWhere(() => true);
    return { mode: "revision", loopId: verdict.loopId, taskId: verdict.taskId,
      ...(textOf(revised.latestWorkRunId) ? { runId: String(revised.latestWorkRunId) } : {}), rework: { workflowId: verdict.workflowId, taskId: verdict.taskId } };
  }
  if (verdict.command === "steer") {
    // The target the Human saw must still be current: a different loop or run means the screen is stale.
    if ((expected.loopId && expected.loopId !== verdict.loopId) || (expected.runId && expected.runId !== verdict.runId)) {
      throw refused("worker_command_stale", "The worker's running task changed; reload before sending");
    }
    await controlLoopCommand(client, agentId, verdict.loopId, await loop(verdict.loopId), "steer", ["--actor", "human", "--authorization-reference", reference,
      "--decision-evidence", "Human instruction from the control center", "--task-id", verdict.taskId, "--run-id", verdict.runId, "--message", text]);
    client.state.projectTaskCache.deleteWhere(() => true);
    return { mode: "addition", loopId: verdict.loopId, runId: verdict.runId, taskId: verdict.taskId };
  }
  if (expected.loopId || expected.runId) throw refused("worker_command_stale", "The worker's task already ended; reload before sending");
  return startWorkerTask(client, agentId, await loop(verdict.sourceLoopId), text, commandId);
}

/** New task in the worker's own session, with the model, effort, approval policy and profile of the given loop. */
async function startWorkerTask(client: ClientCore, agentId: string, source: ProjectWorkflow, text: string, acceptanceId: string): Promise<WorkerCommandResult> {
  const execution = readRecord(source.execution, "loop execution");
  const models = readRecordOrUndefined(readRecordOrUndefined(execution.agentModels)?.work);
  const permissions = readRecordOrUndefined(readRecordOrUndefined(execution.agentPermissions)?.work);
  const options = [
    ...(typeof models?.model === "string" ? ["--work-model", models.model] : []),
    ...(typeof models?.reasoningEffort === "string" ? ["--work-reasoning-effort", models.reasoningEffort] : []),
    ...(typeof permissions?.humanApprovalPolicy === "string" ? ["--work-execution-mode", permissions.humanApprovalPolicy] : []),
    ...(typeof execution.workProfile === "string" ? ["--work-profile", execution.workProfile] : [])];
  const directory = await mkdtemp(join(tmpdir(), "af-worker-command-"));
  try {
    // The instruction's own private file (`--request-file`), not a run record.
    const instruction = join(directory, "instruction.md");
    await writeFile(instruction, text, { mode: 0o600 });
    const started = await controlLoopCommand(client, agentId, undefined, source, "start", ["--requested-by", "human", "--task-mode", "work",
      "--acceptance-id", acceptanceId, "--request-file", instruction, "--receipt-recovery", "auto", ...options]);
    client.state.projectTaskCache.deleteWhere(() => true);
    if (typeof started.loopId !== "string") throw new Error("The new task was not accepted");
    return { mode: "task", loopId: started.loopId };
  } finally { await rm(directory, { recursive: true, force: true }); }
}

/** Stop exactly one worker task: the loop records the Human stop first, then cancels its own current child run. */
export async function stopWorkerTask(client: ClientCore, agentId: string, loopId: string, workflowId: string, taskId: string): Promise<Record<string, unknown>> {
  const loop = await workerLoop(client, agentId, loopId);
  if (!loop || loop.workflowId !== workflowId || !loop.taskIds?.includes(taskId)) {
    throw Object.assign(new Error("This task does not belong to the selected worker"), { code: "worker_stop_scope" });
  }
  const result = await controlLoopCommand(client, agentId, loopId, loop, "stop-task", ["--actor", "human",
    "--authorization-reference", `control-center:${agentId}:${loopId}:stop`, "--decision-evidence", "Human selected Force stop in the control center",
    "--workflow-id", workflowId, "--task-id", taskId]);
  invalidateDeleted(client);
  return result;
}

export async function handoffWorker(client: ClientCore, agentId: string, loopId: string, toModel: string, reason: string, reference: string, trigger: "human" | "quota" = "human"): Promise<Record<string, unknown>> {
  if (!MANAGED_ID.test(agentId) || !MANAGED_ID.test(loopId)) throw new Error("Invalid worker identity");
  const loop = await workerLoop(client, agentId, loopId);
  if (!loop || runStatus.closed.includes(String(loop.status))) {
    throw Object.assign(new Error("This worker has no running or stopped task in that loop"), { code: "worker_handoff_scope" });
  }
  // A new session ID for the receiving side; the earlier session and its records stay unchanged. A quota stop moves the
  // task on the conductor's own authority (Human decision 2026-10-18, message 73404444).
  const toAgent = `work-handoff-${new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15)}-${randomUUID().slice(0, 8)}`;
  const result = await controlLoopCommand(client, agentId, loopId, loop, "handoff", [
    ...(trigger === "quota" ? ["--actor", "main", "--trigger", "quota"] : ["--actor", "human"]), "--authorization-reference", reference,
    "--decision-evidence", trigger === "quota" ? "The provider's usage limit ran out; automatic provider switch" : "Human selected Provider handoff in the control center",
    "--to-agent", toAgent, "--to-model", toModel, "--reason", reason]);
  client.state.projectTaskCache.deleteWhere(() => true);
  return readRecordOrUndefined(result.handoff) ?? { toAgentId: toAgent, toModel };
}

/**
 * The Human moves the current Work task of one loop to a new session on another provider or model. The loop must
 * belong to this worker and not have ended; the plugin stops the current Work run first and records the handoff.
 */
export async function migrateSession(client: ClientCore, agentId: string, toModel: string, reasoningEffort: string | undefined, reference: string): Promise<{ readonly fromProvider: string; readonly toProvider: string; readonly turns: number; readonly transcriptPath: string }> {
  if (!MANAGED_ID.test(agentId)) throw new Error("Invalid session identity");
  const document = await client.command(["migrate", "--project-root", client.projectRoot, "--agent", agentId, "--to-model", toModel,
    ...(reasoningEffort ? ["--reasoning-effort", reasoningEffort] : []), "--authorization-reference", reference]);
  client.state.invalidateCapabilities(agentId);
  if (document.kind !== "provider-migration" || typeof document.toProvider !== "string" || typeof document.fromProvider !== "string") {
    throw new Error("Invalid provider migration response");
  }
  return { fromProvider: document.fromProvider, toProvider: document.toProvider, turns: Number(document.turns) || 0, transcriptPath: String(document.transcriptPath ?? "") };
}

/**
 * Run loop.py for a worker with the loop's own parent Main run and policy. The project snapshot names the parent only
 * when its state file lies inside this project's records and is readable; otherwise the loop's captured policy applies.
 */
async function controlLoopCommand(client: ClientCore, agentId: string, loopId: string | undefined, loop: ProjectWorkflow, command: LoopCommand, extra: readonly string[]): Promise<Record<string, unknown>> {
  const location = await client.location();
  const environment: Record<string, string | undefined> = { ...pluginRuntimeEnvironment(client.developmentRoot) };
  // Only this loop's own parent and policy apply; never ones inherited from the extension host's environment.
  delete environment.AGENT_FACTORY_PARENT_STATE;
  delete environment.AGENT_FACTORY_EXECUTION_POLICY;
  if (loop.parent && typeof loop.parent.statePath === "string") {
    environment.AGENT_FACTORY_PARENT_STATE = loop.parent.statePath;
    if (loop.parent.executionPolicy) environment.AGENT_FACTORY_EXECUTION_POLICY = JSON.stringify(loop.parent.executionPolicy);
  }
  const policy = readRecordOrUndefined(loop.execution)?.executionPolicy;
  if (!environment.AGENT_FACTORY_EXECUTION_POLICY && policy) environment.AGENT_FACTORY_EXECUTION_POLICY = JSON.stringify(policy);
  const output = await client.scriptProcess("loop.py", [command,
    "--project-root", client.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId,
    "--work-agent", agentId, ...(loopId ? ["--loop-id", loopId] : []), ...extra], environment);
  let value: Record<string, unknown> | undefined;
  try { value = readRecordOrUndefined(JSON.parse(output.stdout)); } catch { value = undefined; }
  const failure = readRecordOrUndefined(value?.error);
  if (output.exitCode !== 0 || !value || value.kind === "error") {
    throw Object.assign(new Error(typeof failure?.message === "string" ? failure.message : output.stderr.trim() || `exit code ${output.exitCode}`),
      { code: typeof failure?.code === "string" ? failure.code : "worker_control_failed" });
  }
  return value;
}
