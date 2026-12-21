/**
 * The performers a Main session dispatched and what each one is doing (moved from `agent-client.ts`, unit 30): which
 * child agents its runs reference, each child's session and referenced run with its card evidence, and the live
 * progress of a running child from its `events` snapshot. Sessions and run states come from the plugin
 * (`screen.py runs`, lane 2); the run folders and child index files are only listed.
 */
import type * as NodeFsTypes from "node:fs";
import { localize } from "../../../../common/localization";
import { parseWorkProfile } from "../../../../common/types/agent-models";
import { runStatus } from "../../../../common/run-status";
import { TASK_MODES, type TaskMode } from "../../../../common/types/agent-runtime";
import { readPermissionEvent, type PermissionRequest } from "../../../../common/permission-modes";
import { readTodoItems, type TodoItem } from "../../../../protocol/features/run-review";
import { describeError, diagnostics } from "../../../../common/diagnostics";
import type { TeamActivity } from "../../../../protocol/messages";
import { resultSummaryLine } from "../../projects/project-tasks";
import { isMissingFile } from "../managed-files";
import { MANAGED_ID, parsePlanProgress, readRecordOrUndefined, textOf } from "../records/records";
import type { ChildAgentReference, ChildAgentSession } from "../records/types";
import { progressUpdates, providerEvent, truncate } from "../runs/events";
import type { ChildProjection, ClientCore, LatestRunInfo, RecentActivity } from "./client-core";
import type { RunProjection } from "./run-records";
import { ownResultPath } from "./run-tracking";

const log = diagnostics("runtime");
// A referenced agent with no session file is looked up in the full list again after this long.
const ABSENT_SESSION_RECHECK_MS = 60_000;

export async function readChildSessions(client: ClientCore, mainAgentId: string, runId?: string): Promise<readonly ChildAgentSession[]> {
  const referenced = await client.discoverChildAgents(mainAgentId, runId);
  if (referenced.size === 0) return [];
  const references = [...referenced.values()];
  // One plugin call for what this refresh reads: the sessions, each referenced run and the Main runs that dispatched them.
  const fetched = await client.runRecords.fetch({ sessions: [mainAgentId, ...referenced.keys()],
    runs: [...references.flatMap(reference => !reference.pending && reference.runId ? [[reference.agentId, reference.runId] as const] : []),
      ...[...new Set(references.map(reference => reference.parentRunId).filter((id): id is string => !!id))].map(id => [mainAgentId, id] as const)] });
  const mainSession = fetched.sessions.get(mainAgentId)?.session;
  const sessions = [...referenced.keys()].map(agentId => fetched.sessions.get(agentId)?.session);
  // A referenced ID without a session (deleted, or never created) is usually absent from `list` too. Remember such IDs
  // briefly: falling back to the full list for them re-read every agent about once a second.
  const now = Date.now();
  const absent = client.state.absentSessions;
  const missing = [...referenced.keys()].filter((agentId, index) => !sessions[index] && (absent.get(agentId) ?? 0) <= now);
  const document = missing.length ? await client.listAgentsDocument() : { agents: sessions.filter(Boolean) };
  if (missing.length && Array.isArray(document.agents)) {
    const listed = new Set(document.agents.map(agent => readRecordOrUndefined(agent)?.agentId));
    for (const agentId of missing) if (!listed.has(agentId)) absent.set(agentId, now + ABSENT_SESSION_RECHECK_MS);
    while (absent.size > 256) absent.delete(absent.keys().next().value!);
  }
  if (!Array.isArray(document.agents)) throw new Error(localize("ui.invalid.agent.factory.session.list.response"));
  const agents: ChildAgentSession[] = [];
  const parentModes = new Map<string, TaskMode | undefined>();
  const parentConversations = new Map<string, string | undefined>();
  for (const value of document.agents) {
    const agent = readRecordOrUndefined(value);
    if (!agent || typeof agent.agentId !== "string" || !referenced.has(agent.agentId) || (agent.role !== "work" && agent.role !== "verification")) continue;
    const reference = referenced.get(agent.agentId)!;
    const latest: LatestRunInfo = reference.pending ? { status: "unknown" } : await client.latestRunInfo(agent.agentId, reference.runId);
    // What the helper and the helpers it started wait on the Human for (design-main-chat 26.6): only the Human-facing host
    // can answer them, so they go with the helper to its owner's dock.
    const requests = latest.status === "running" && latest.runId
      ? [...latest.pendingPermissions ?? [], ...await nestedRequests(client, agent.agentId, latest.runId, new Set([mainAgentId, agent.agentId]))] : [];
    // Read-only status commands in later conversation turns are not dispatch authority.
    const parentRunId = latest.parentAgentId === mainAgentId && latest.parentRunId ? latest.parentRunId : reference.parentRunId;
    if (parentRunId && !parentModes.has(parentRunId)) {
      const parent = (fetched.runs.get(`${mainAgentId}/${parentRunId}`) ?? await client.runRecords.run(mainAgentId, parentRunId)).run;
      parentModes.set(parentRunId, TASK_MODES.includes(parent?.taskMode as TaskMode) ? parent!.taskMode as TaskMode : undefined);
      if (parent) parentConversations.set(parentRunId, typeof parent.conversationId === "string" ? parent.conversationId : undefined);
    }
    agents.push({
      parentAgentId: mainAgentId,
      parentRunId,
      ...(parentRunId && (parentConversations.get(parentRunId) !== undefined || mainSession?.conversationId !== undefined)
        ? { parentConversationId: parentConversations.get(parentRunId),
          currentConversation: parentConversations.get(parentRunId) === mainSession?.conversationId } : {}),
      ...(parentRunId && parentModes.get(parentRunId) ? { taskMode: parentModes.get(parentRunId) } : {}),
      agentId: agent.agentId,
      role: agent.role,
      ...(latest.taskBinding ? { taskBinding: latest.taskBinding } : {}),
      status: latest.status,
      ...(latest.card ? { card: latest.card } : {}),
      ...(latest.provider ? { provider: latest.provider } : {}),
      ...(latest.model ? { model: latest.model } : {}),
      ...(latest.reasoningEffort ? { reasoningEffort: latest.reasoningEffort } : {}),
      ...(latest.workProfile ? { workProfile: latest.workProfile } : {}),
      ...(latest.runId ? { runId: latest.runId } : {}),
      ...(latest.verifiedWorkRunId ? { verifiedWorkRunId: latest.verifiedWorkRunId } : {}),
      ...(latest.startedAt ? { startedAt: latest.startedAt } : {}),
      ...(latest.finishedAt ? { finishedAt: latest.finishedAt } : {}),
      ...(latest.planProgress ? { planProgress: latest.planProgress } : {}),
      ...(latest.activity ? { activity: latest.activity } : {}),
      ...(latest.progressKey ? { progressKey: latest.progressKey } : {}),
      ...(requests.length ? { pendingPermissions: requests } : {}),
      ...(typeof agent.updatedAt === "string" ? { updatedAt: agent.updatedAt } : {}),
      ...(latest.updatedAt ? { runUpdatedAt: latest.updatedAt } : {}),
      ...(latest.dispatchedAt ? { dispatchedAt: latest.dispatchedAt } : {})
    });
  }
  return agents.sort((left, right) => (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""));
}

export async function discoverChildAgents(client: ClientCore, mainAgentId: string, runId?: string): Promise<ReadonlyMap<string, ChildAgentReference>> {
  const runsDirectory = await client.managedPath(mainAgentId, "runs");
  const childIds = new Map<string, ChildAgentReference>();
  let runs;
  try {
    runs = (runId ? [{ name: runId, isDirectory: () => true }] : await client.managedDirectoryEntries(runsDirectory))
      .filter((entry) => entry.isDirectory() && MANAGED_ID.test(entry.name) && (runId === undefined || entry.name === runId))
      .sort((left, right) => right.name.localeCompare(left.name));
  } catch (error) {
    if (isMissingFile(error)) return childIds;
    throw error;
  }
  for (const run of runs) {
    const references = await client.discoverRunChildren(mainAgentId, run.name);
    for (const [agentId, reference] of references) if (!childIds.has(agentId)) childIds.set(agentId, reference);
  }
  return childIds;
}

/**
 * The open requests of the running helpers a helper's run started, and of theirs (a nested helper's approval or question
 * waits for the same Human, design-main-chat 26.6). Each request names its own run, where the answer goes. A helper run
 * without a child index started none: the plugin's older run records are not asked for it.
 */
async function nestedRequests(client: ClientCore, agentId: string, runId: string, visited: Set<string>): Promise<PermissionRequest[]> {
  const found: PermissionRequest[] = [];
  let children: ReadonlyMap<string, ChildAgentReference>;
  try { children = await discoverRunChildren(client, agentId, runId, false); }
  catch (error) { log.warn("children.nested.failed", { agentId, runId, error: describeError(error) }); return found; }
  for (const child of children.values()) {
    if (visited.has(child.agentId) || !child.runId) continue;
    visited.add(child.agentId);
    const run = await client.latestRunInfo(child.agentId, child.runId).catch(() => undefined);
    if (run?.status !== "running") continue;
    found.push(...run.pendingPermissions ?? [], ...await nestedRequests(client, child.agentId, child.runId, visited));
  }
  return found;
}

export async function discoverRunChildren(client: ClientCore, mainAgentId: string, runName: string, recorded = true): Promise<ReadonlyMap<string, ChildAgentReference>> {
  const childIds = new Map<string, ChildAgentReference>();
  // A missing children directory is common in legacy histories. Check the
  // containing directory signature, so a newly published index is discovered.
  const runDirectory = await client.managedPath(mainAgentId, "runs", runName);
  let runEntries: NodeFsTypes.Dirent[];
  try { runEntries = await client.managedDirectoryEntries(runDirectory); }
  catch (error) { if (isMissingFile(error)) return childIds; throw error; }
  const observed = client.state.observedChildRuns;
  const cachedRun = observed.get(runDirectory, runEntries);
  if (cachedRun) return cachedRun;
  const hasReferences = runEntries.some(entry => entry.name === "children");
  const referencesPath = hasReferences ? await client.managedPath(mainAgentId, "runs", runName, "children") : undefined;
  const publish = observed.observe(runDirectory, runEntries, referencesPath ? [runDirectory, referencesPath] : [runDirectory]);
  let references: NodeFsTypes.Dirent[] = [];
  try { if (referencesPath) references = await client.managedDirectoryEntries(referencesPath); }
  catch (error) { if (!isMissingFile(error)) throw error; }
  for (const entry of references) {
    if (!entry.isFile() || !entry.name.endsWith(".json") || !MANAGED_ID.test(entry.name)) continue;
    const reference = await client.cachedRunState(await client.managedPath(mainAgentId, "runs", runName, "children", entry.name));
    if (reference && reference.parentAgentId === mainAgentId && reference.parentRunId === runName &&
        typeof reference.agentId === "string" && MANAGED_ID.test(reference.agentId) &&
        typeof reference.runId === "string" && MANAGED_ID.test(reference.runId) && !childIds.has(reference.agentId)) {
      childIds.set(reference.agentId, { agentId: reference.agentId, runId: reference.runId, parentRunId: runName, pending: false });
    }
  }
  // A run without a child index (older runs) has its children from the plugin's run records: the runs that name this
  // owner as their parent (`background.py helpers --agent`, unit E7). The extension reads no shell command. A helper's
  // own run (`recorded` false) is not asked: one that started helpers has the index.
  if (!hasReferences && recorded) addRecordedChildren(childIds, (await ownerRecordedChildren(client, mainAgentId)).get(runName));
  publish(childIds);
  return childIds;
}

function addRecordedChildren(childIds: Map<string, ChildAgentReference>, recorded: ReadonlyMap<string, ChildAgentReference> | undefined): void {
  for (const [agentId, reference] of recorded ?? []) if (!childIds.has(agentId)) childIds.set(agentId, reference);
}

/** Parent run → child agent → its latest run, from the plugin's run records; read once per owner (a recorded parent never changes). */
function ownerRecordedChildren(client: ClientCore, mainAgentId: string): Promise<ReadonlyMap<string, ReadonlyMap<string, ChildAgentReference>>> {
  const recorded = client.state.recordedChildren;
  let known = recorded.get(mainAgentId);
  if (!known) {
    known = (async () => {
      const output = await client.pluginProcess("background.py", ["helpers", "--agent", mainAgentId]);
      const document = readRecordOrUndefined(JSON.parse(output.stdout.trim()));
      if (output.exitCode !== 0 || document?.kind !== "background-helpers" || !Array.isArray(document.children)) {
        throw new Error(`background.py helpers failed: ${(output.stderr || output.stdout).trim().slice(0, 400)}`);
      }
      const byRun = new Map<string, Map<string, ChildAgentReference>>();
      for (const value of document.children) {
        const child = readRecordOrUndefined(value);
        const agentId = textOf(child?.agentId), runId = textOf(child?.runId), parentRunId = textOf(child?.parentRunId);
        if (!agentId || !runId || !parentRunId || ![agentId, runId, parentRunId].every(id => MANAGED_ID.test(id))) continue;
        if (!byRun.has(parentRunId)) byRun.set(parentRunId, new Map());
        byRun.get(parentRunId)!.set(agentId, { agentId, runId, parentRunId, pending: false });
      }
      return byRun;
    })().catch(error => {
      // A plugin without the command, or a failed read, lists the indexed children only.
      log.warn("children.records.failed", { agentId: mainAgentId, error: describeError(error) });
      return new Map();
    });
    recorded.set(mainAgentId, known);
    while (recorded.size > 64) recorded.delete(recorded.keys().next().value!);
  }
  return known;
}

/** Read-only card evidence the plugin bound to the run; a missing or malformed document never prevents status display. */
function cardOf(evidence: RunProjection["card"]): ChildAgentSession["card"] {
  if (!evidence) return undefined;
  const card: NonNullable<ChildAgentSession["card"]> & Record<string, unknown> = {};
  if (evidence.receipt) Object.assign(card, { receipt: evidence.receipt });
  if (evidence.verification) Object.assign(card, { verification: evidence.verification });
  if (typeof evidence.error === "string") Object.assign(card, { error: evidence.error });
  const result = evidence.result;
  if (result?.availability === "recorded") {
    const summary = resultSummaryLine(result.lead ?? "");
    Object.assign(card, { result: { availability: "recorded", ...(summary ? { summary } : {}) } });
  } else if (result) Object.assign(card, { result: { availability: result.availability } });
  return Object.keys(card).length ? card : undefined;
}

/** The newest (or the given) run of an agent as a child card shows it; `unknown` when the plugin has none. */
export async function latestRunInfo(client: ClientCore, agentId: string, runId?: string): Promise<LatestRunInfo> {
  if (!MANAGED_ID.test(agentId) || (runId !== undefined && !MANAGED_ID.test(runId))) throw new Error(localize("ui.invalid.agent.factory.managed.path"));
  const projected = runId ? await client.runRecords.run(agentId, runId) : await client.runRecords.latest(agentId);
  const state = projected.found ? projected.run : undefined;
  const name = runId ?? projected.runId;
  if (!state || !name || typeof state.status !== "string" || !state.status) return { status: "unknown", ...(runId ? { runId } : {}) };
  const executionOptions = readRecordOrUndefined(state.executionOptions);
  const binding = readRecordOrUndefined(state.taskBinding);
  return {
    ...(binding ? { taskBinding: binding } : {}),
    status: state.status,
    ...(typeof state.provider === "string" ? { provider: state.provider } : {}),
    ...(typeof state.updatedAt === "string" ? { updatedAt: state.updatedAt } : {}),
    ...(runStatus.stopped.includes(state.status) ? { card: cardOf(projected.card) } : {}),
    ...(await liveProgress(client, agentId, name, state.status)),
    runId: name,
    ...(typeof executionOptions?.model === "string" && executionOptions.model ? { model: executionOptions.model } : {}),
    ...(typeof executionOptions?.reasoningEffort === "string" && executionOptions.reasoningEffort ? { reasoningEffort: executionOptions.reasoningEffort } : {}),
    ...(parseWorkProfile(state.workProfile) ? { workProfile: parseWorkProfile(state.workProfile) } : {}),
    ...(typeof state.acceptedAt === "string" && state.acceptedAt ? { dispatchedAt: state.acceptedAt } : {}),
    ...(typeof state.startedAt === "string" ? { startedAt: state.startedAt } : {}),
    ...(typeof state.finishedAt === "string" ? { finishedAt: state.finishedAt } : {}),
    ...(parsePlanProgress(state.planProgress) ? { planProgress: parsePlanProgress(state.planProgress) } : {}),
    ...(typeof state.activity === "string" && state.activity.trim() ? { activity: state.activity.trim().slice(0, 160) } : {}),
    ...(typeof state.parentAgentId === "string" && MANAGED_ID.test(state.parentAgentId) ? { parentAgentId: state.parentAgentId } : {}),
    ...(typeof state.parentRunId === "string" && MANAGED_ID.test(state.parentRunId) ? { parentRunId: state.parentRunId } : {}),
    ...(typeof state.verifiedWorkRunId === "string" && MANAGED_ID.test(state.verifiedWorkRunId) ? { verifiedWorkRunId: state.verifiedWorkRunId } : {})
  };
}

/** Resolve the clicked historical run, retaining Main ownership and its captured options. */
export async function performerRun(client: ClientCore, agentId: string, runId: string): Promise<(ChildAgentSession & { readonly parentAgentId: string }) | undefined> {
  if (![agentId, runId].every(id => MANAGED_ID.test(id))) return undefined;
  const parentAgentId = (await client.latestRunInfo(agentId, runId)).parentAgentId;
  if (typeof parentAgentId !== "string" || !MANAGED_ID.test(parentAgentId)) return undefined;
  const session = await client.childRun(parentAgentId, agentId, runId);
  return session ? { ...session, parentAgentId } : undefined;
}

export async function childRun(client: ClientCore, mainAgentId: string, agentId: string, runId: string): Promise<ChildAgentSession | undefined> {
  if (![mainAgentId, agentId, runId].every(id => MANAGED_ID.test(id))) return undefined;
  const captured = await client.latestRunInfo(agentId, runId);
  if (captured.status === "unknown" || captured.parentAgentId !== mainAgentId) return undefined;
  const document = await client.listAgentsDocument();
  const session = Array.isArray(document.agents) && document.agents.find(value => {
    const agent = readRecordOrUndefined(value);
    return agent?.agentId === agentId && (agent.role === "work" || agent.role === "verification");
  });
  const agent = readRecordOrUndefined(session);
  if (!agent) return undefined;
  // The plugin's judgement goes with the status it judged; a snapshot that shows another status says nothing of this one.
  const shown = await client.screen.run(agentId, runId).catch(() => undefined);
  const judgement = shown?.status === captured.status ? shown.judgement : undefined;
  return { ...captured, agentId, role: agent.role as "work" | "verification", ...(judgement ? { judgement } : {}) };
}

/** How many of a run's last actions the helper dock's detail lists. */
const RECENT_ACTIVITIES = 5;

/**
 * A running run's progress key and last actions; an ended run whose actions this host followed keeps its last actions
 * (read once more to its end). An ended run never followed is not read: its events stay in the session view.
 */
async function liveProgress(client: ClientCore, agentId: string, runId: string, status: string): Promise<Pick<LatestRunInfo, "progressKey" | "recentActivities" | "pendingPermissions" | "todos">> {
  const followed = client.state.childProjections.has(`${agentId}/${runId}`);
  if (status !== "running" && !followed) return {};
  try {
    const { progressKey, recent, permissions, todos } = await childStatusProjection(client, agentId, runId);
    return { ...(status === "running" ? { progressKey } : {}), ...(recent.length ? { recentActivities: recent } : {}),
      ...(status === "running" && permissions.length ? { pendingPermissions: permissions } : {}), ...(todos?.length ? { todos } : {}) };
  } catch { return status === "running" ? { progressKey: "ui.working" } : {}; }
}

/** The newest timeline row of one running child run (undefined before its first action); missing events never hide it. */
export async function childLatestActivity(client: ClientCore, agentId: string, runId: string): Promise<TeamActivity | undefined> {
  try { return (await childStatusProjection(client, agentId, runId)).activity; }
  catch { return undefined; }
}

export async function childProgressKey(client: ClientCore, agentId: string, runId: string): Promise<string> {
  try { return (await childStatusProjection(client, agentId, runId)).progressKey; }
  catch { return "ui.working"; }
}

/**
 * Shared append-only projection over the run's `events` snapshot: each event is processed once, converted exactly as
 * the session view converts the provider event it was normalized from. A row sits where its action's first event
 * arrived, so the newest row is the action whose first event is latest, shown in its latest phase. Diffs, output and
 * reasoning summaries stay in the session.
 */
function childStatusProjection(client: ClientCore, agentId: string, runId: string): Promise<StatusProjection> {
  const key = `${agentId}/${runId}`;
  const reads = client.state.childProjectionReads;
  const pending = reads.get(key);
  if (pending) return pending;
  const read = readChildStatusProjection(client, agentId, runId);
  reads.set(key, read);
  void read.catch(() => undefined).finally(() => { if (reads.get(key) === read) reads.delete(key); });
  return read;
}

type StatusProjection = { activity?: TeamActivity; progressKey: string; recent: readonly RecentActivity[]; permissions: readonly PermissionRequest[]; todos?: readonly TodoItem[] };

async function readChildStatusProjection(client: ClientCore, agentId: string, runId: string): Promise<StatusProjection> {
  const key = `${agentId}/${runId}`;
  const projections = client.state.childProjections;
  const projection: ChildProjection = projections.get(key) ?? { seq: 0, progressKey: "ui.working", activities: new Map(), permissions: new Map() };
  const page = await client.screen.events(agentId, runId, projection.seq);
  if (page) {
    // Actions first seen in a later page are stamped with when this host saw them; the first page's backlog has no time.
    const seenAt = projection.seq > 0 ? new Date(client.now()).toISOString() : undefined;
    const root = page.header.workingDirectory ?? client.projectRoot;
    const ownResult = page.events.length ? await ownResultPath(client, agentId, runId) : "";
    for (const event of page.events) {
      // A helper's approval requests wait on its owner's screen until answered (design-main-chat 26.6).
      const permission = readPermissionEvent(event);
      if (permission?.kind === "request") projection.permissions?.set(permission.request.id, permission.request);
      else if (permission?.kind === "resolved") projection.permissions?.delete(permission.id);
      // Its task list, shown in the helper's detail (design-main-chat 29.2).
      if (event.type === "plan") projection.todos = readTodoItems(event.items) ?? projection.todos;
      const provider = providerEvent(event);
      if (!provider) continue;
      const progress = childEventProgressKey(provider);
      if (progress) projection.progressKey = progress;
      if (provider.type !== "item.started" && provider.type !== "item.completed") continue;
      const id = readRecordOrUndefined(provider.item)?.id;
      if (typeof id !== "string" || !id) continue;
      const update = (await progressUpdates(JSON.stringify(provider), root, ownResult, false)).find(value => value.kind === "activity");
      let activity: TeamActivity | undefined;
      if (update?.kind === "activity") {
        const { kind: _update, id: _id, activityKind, output: _output, diff: _diff, summary: _summary, error: _error, ...fields } = update;
        activity = { ...fields, text: truncate(fields.text, 2000), ...(activityKind ? { kind: activityKind } : {}) };
      }
      const known = projection.activities.get(id);
      const at = known ? known.at : seenAt;
      projection.activities.set(id, { order: known?.order ?? event.seq, activity, ...(at ? { at } : {}) });
    }
    projection.seq = page.seq;
    projections.delete(key); projections.set(key, projection);
    // This is a replayable projection cache, not a limit on accepted events or runs.
    while (projections.size > 16) projections.delete(projections.keys().next().value!);
  }
  let newest: { order: number; activity?: TeamActivity } | undefined;
  for (const value of projection.activities.values()) if (value.activity && (!newest || value.order > newest.order)) newest = value;
  // The helper dock's steps are its actions; its thinking between them stays in the session view.
  const recent = [...projection.activities.values()].filter(value => value.activity && value.activity.kind !== "think").sort((left, right) => left.order - right.order)
    .slice(-RECENT_ACTIVITIES).map(value => ({ ...value.activity!, text: truncate(value.activity!.text, 160), ...(value.at ? { at: value.at } : {}) }));
  return { activity: newest?.activity, progressKey: projection.progressKey, recent, permissions: [...projection.permissions?.values() ?? []],
    ...(projection.todos ? { todos: projection.todos } : {}) };
}

function childEventProgressKey(event: Record<string, unknown>): string | undefined {
  if (event.type === "turn.started") return "flow.activity.analyzing";
  if (event.type === "thread.started" || event.type === "native.commentary") return "ui.working";
  if (event.type === "turn.completed") return "ui.finalizing.response";
  if (event.type === "native.delta" && event.stream === "final") return "ui.finalizing.response";
  if (event.type !== "item.started" && event.type !== "item.completed") return undefined;
  const item = readRecordOrUndefined(event.item);
  if (!item) return undefined;
  const completed = event.type === "item.completed";
  const failed = item.status === "failed" || item.status === "declined" || (completed && typeof item.exit_code === "number" && item.exit_code !== 0);
  if (item.type === "reasoning") return "flow.activity.reasoning";
  if (item.type === "agent_message") return "ui.finalizing.response";
  if (item.type === "command_execution") return failed ? "ui.checking.command.failure" : completed ? "ui.analyzing.results" : "ui.running.command";
  if (item.type === "mcp_tool_call") return failed || (completed && item.error != null) ? "ui.checking.connected.tool.failure" : completed ? "ui.analyzing.results" : "ui.running.connected.tool";
  if (item.type === "file_change") return completed ? "ui.checking.git.changes" : "ui.applying.git.changes";
  if (item.type === "webSearch" || item.type === "web_search") return completed ? "ui.analyzing.results" : "ui.searching.the.web";
  if (item.type === "contextCompaction") return completed ? "ui.context.compaction.completed" : "ui.context.compaction.started";
  return undefined;
}
