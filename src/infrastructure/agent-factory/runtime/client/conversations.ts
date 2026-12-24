/**
 * An agent's conversation and sessions (moved from `agent-client.ts`, unit 30): the native goal, the experimental
 * handoff, its work tree, reset, compaction, rewind and fork, its history pages and the project's sessions. A session's
 * conversation, work tree and last compaction, and every run state the session list reads, come from the plugin
 * (`screen.py runs`, lane 2).
 */
import { randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { diagnostics, describeError } from "../../../../common/diagnostics";
import { localize } from "../../../../common/localization";
import type { ConversationWorktree, GoalAction, NativeGoal, SavedConversation, WorktreeOptions, WorktreeRepository } from "../../../../common/types/agent-runtime";
import type { HistoryFork, ScreenSession } from "../../../../common/types/screen-snapshot";
import { conversationQuestions, endsCurrentConversation, historyMessages, historyPage, savedConversations } from "../../../../modules/timeline";
import type { HomeRun } from "../../../../protocol/features/control-center";
import { isMissingFile } from "../managed-files";
import { readProjectSessions } from "../project-sessions";
import { executionPolicyArguments } from "../records/process";
import { MANAGED_ID, readAcceptance, readRecordOrUndefined } from "../records/records";
import { COMPACTION_STATUSES, type ConversationCompaction, type ConversationHistory, type HandoffStatus, type MainAgentSession, type MainSessionSummary, type RunAcceptance } from "../records/types";
import { readNativeGoal, readTokenCount } from "../runs/events";
import type { ClientCore } from "./client-core";

const log = diagnostics("runtime");

export async function goal(client: ClientCore, agentId: string, action: GoalAction): Promise<{ goal?: NativeGoal | null; accepted?: RunAcceptance; error?: string }> {
  const document = await client.command(["goal", "--project-root", client.projectRoot, "--agent", agentId, action]);
  if (document.kind === "ack") {
    if (action === "get") throw new Error(localize("ui.agent.factory.goal.control.accepted.an.unexpected.run"));
    return { accepted: readAcceptance(document, agentId) };
  }
  if (document.kind === "goal-control") return {};
  return { goal: readNativeGoal(document.goal), ...(typeof document.error === "string" ? { error: document.error } : {}) };
}

export async function handoff(client: ClientCore, agentId: string, action: "status" | "configure" | "ready" | "switch" | "event", payload?: Record<string, unknown>): Promise<HandoffStatus> {
  const input = payload ? join(tmpdir(), `agent-factory-handoff-${randomUUID()}.json`) : undefined;
  try {
    if (input) await writeFile(input, JSON.stringify(payload), { encoding: "utf8", flag: "wx", mode: 0o600 });
    const value = await client.command(["handoff", "--project-root", client.projectRoot, "--agent", agentId, action,
      ...(input ? ["--input", input] : [])]);
    const state = readRecordOrUndefined(value.state);
    if (value.kind !== "handoff" || value.schemaVersion !== 1 ||
        (value.state !== null && (!state || !["A", "B"].includes(String(state.owner)) || !Number.isInteger(state.epoch)))) {
      throw new Error("Invalid experimental handoff response");
    }
    return value as unknown as HandoffStatus;
  } finally {
    if (input) await rm(input, { force: true });
  }
}

export async function worktreeRepositories(client: ClientCore): Promise<readonly WorktreeRepository[]> {
  const value = await client.command(["worktree", "--project-root", client.projectRoot, "--agent", "main-discovery", "repositories"]);
  if (value.kind !== "worktree-repositories" || value.schemaVersion !== 1 || !Array.isArray(value.repositories) ||
    !value.repositories.every((r: any) => typeof r.path === "string" && isAbsolute(r.path) && Array.isArray(r.branches) &&
      r.branches.every((b: unknown) => typeof b === "string") && (r.defaultBranch === null || typeof r.defaultBranch === "string"))) throw new Error(localize("worktree.invalid"));
  return value.repositories as unknown as readonly WorktreeRepository[];
}

export async function worktree(client: ClientCore, agentId: string, action: "status" | "create" | "merge", options: WorktreeOptions = {}): Promise<ConversationWorktree> {
  const value = await client.command(["worktree", "--project-root", client.projectRoot, "--agent", agentId, action,
    ...(options.changes ? ["--changes", options.changes] : []),
    ...(options.path ? ["--path", options.path] : []),
    ...(["repository", "name", "branch", "base", "target"] as const).flatMap(key => options[key] ? [`--${key}`, options[key]!] : []),
    ...(options.model ? ["--model", options.model] : []),
    ...executionPolicyArguments(options.executionMode)]);
  if (value.kind !== "worktree" || value.schemaVersion !== 1 || value.agentId !== agentId ||
      typeof value.workspaceRoot !== "string" || typeof value.workingDirectory !== "string" ||
      !isAbsolute(value.workingDirectory) || typeof value.available !== "boolean" || typeof value.dirty !== "boolean" ||
      !(value.branch === null || typeof value.branch === "string") || !Array.isArray(value.conflicts) ||
      !value.conflicts.every(item => typeof item === "string")) throw new Error(localize("worktree.invalid"));
  const tree = readRecordOrUndefined(value.worktree);
  if (value.worktree !== null && (!tree || !["creating", "active", "merging", "conflict", "merged"].includes(String(tree.phase)) ||
      !["id", "path", "branch", "targetBranch"].every(key => typeof tree[key] === "string"))) throw new Error(localize("worktree.invalid"));
  return value as unknown as ConversationWorktree;
}

export async function resetConversation(client: ClientCore, agentId: string): Promise<{ conversationId: string; startedAt: string }> {
  const document = await client.command([
    "reset-conversation", "--project-root", client.projectRoot, "--agent", agentId
  ]);
  if (document.kind !== "conversation-reset" || document.agentId !== agentId ||
      typeof document.conversationId !== "string" || !MANAGED_ID.test(document.conversationId) ||
      typeof document.startedAt !== "string" || document.historyRetained !== true) {
    throw new Error(localize("ui.the.agent.factory.runtime.returned.an.invalid.conversation.reset.response"));
  }
  client.state.invalidateCapabilities(agentId);
  client.state.childSessionCache.deleteWhere(key => (JSON.parse(key) as unknown[])[0] === agentId);
  client.state.clearRunViews();
  return { conversationId: document.conversationId, startedAt: document.startedAt };
}

export async function compactConversation(client: ClientCore, agentId: string, instructions?: string): Promise<ConversationCompaction> {
  const document = await client.command(["compact-conversation", "--project-root", client.projectRoot, "--agent", agentId,
    ...(instructions ? ["--instructions", instructions] : [])]);
  const status = String(document.status);
  if (document.kind !== "conversation-compaction" || document.agentId !== agentId || !COMPACTION_STATUSES.includes(status as ConversationCompaction["status"])) {
    throw new Error(localize("sessionTabs.compact.invalid"));
  }
  const tokens = (value: unknown) => {
    const record = readRecordOrUndefined(value), usedTokens = readTokenCount(record?.usedTokens), window = readTokenCount(record?.contextWindowTokens);
    return usedTokens === undefined ? undefined : { usedTokens, ...(window ? { contextWindowTokens: window } : {}) };
  };
  const before = tokens(document.before), after = tokens(document.after);
  if (status === "compacted") client.state.contextUsageSnapshots.clear();
  return { status: status as ConversationCompaction["status"], ...(typeof document.provider === "string" ? { provider: document.provider } : {}),
    ...(typeof document.reason === "string" ? { reason: document.reason } : {}), ...(before ? { before } : {}), ...(after ? { after } : {}),
    ...(typeof document.compactedAt === "string" ? { compactedAt: document.compactedAt } : {}),
    ...(document.mode === "in-place" || document.mode === "continue" ? { mode: document.mode } : {}),
    ...(typeof document.instructions === "string" && document.instructions ? { instructions: document.instructions } : {}),
    ...(typeof document.summary === "string" && document.summary ? { summary: document.summary } : {}) };
}

/** The session's last compaction of its current provider session (the plugin's `compactedContext`). */
export async function compactedContext(client: ClientCore, agentId: string): Promise<{ readonly usedTokens: number; readonly contextWindowTokens?: number; readonly compactedAt: string } | undefined> {
  const record = readRecordOrUndefined((await client.runRecords.session(agentId)).session?.compactedContext);
  const usedTokens = readTokenCount(record?.usedTokens), window = readTokenCount(record?.contextWindowTokens);
  if (!record || usedTokens === undefined || typeof record.compactedAt !== "string") return undefined;
  return { usedTokens, ...(window ? { contextWindowTokens: window } : {}), compactedAt: record.compactedAt };
}

/** The agent's earlier conversations, from the plugin's `history` screen snapshot (refactoring unit E4). */
export async function conversations(client: ClientCore, agentId: string): Promise<readonly SavedConversation[]> {
  if (!MANAGED_ID.test(agentId)) throw new Error("Invalid conversation history binding.");
  return savedConversations({ conversations: await client.screen.conversations(agentId) });
}

/**
 * Fork an agent's conversation at one of its finished runs into a new Main agent (contract WC-cli-feature-parity F04).
 * The plugin's fork.py copies the source settings and binds the fork point; the new agent's first run forks the
 * provider session (Claude --fork-session, Codex thread/fork) or, without that, receives the earlier conversation.
 */
export async function rewindConversation(client: ClientCore, agentId: string, runId: string, editId: string): Promise<{ conversationId: string; startedAt: string; undoneRuns: readonly string[] }> {
  if (![agentId, runId, editId].every(value => MANAGED_ID.test(value))) throw new Error("Invalid edit point");
  const location = await client.location();
  const output = await client.scriptProcess("rewind.py", ["conversation",
    "--project-root", client.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId,
    "--agent", agentId, "--to-run", runId, "--edit-id", editId, "--apply"]);
  let record: Record<string, unknown> | undefined;
  try { record = readRecordOrUndefined(JSON.parse(output.stdout)); } catch { record = undefined; }
  if (output.exitCode !== 0 || record?.kind !== "rewind-conversation-result" || record.agentId !== agentId || record.runId !== runId
    || record.applied !== true || typeof record.conversationId !== "string" || !MANAGED_ID.test(record.conversationId)
    || typeof record.startedAt !== "string" || !Array.isArray(record.undoneRuns)
    || !record.undoneRuns.every(value => typeof value === "string" && MANAGED_ID.test(value))) {
    const error = readRecordOrUndefined(record?.error);
    throw new Error(typeof error?.message === "string" ? error.message : output.stderr.trim() || "Invalid conversation edit response");
  }
  client.state.invalidateCapabilities(agentId);
  client.state.clearRunViews();
  return { conversationId: record.conversationId, startedAt: record.startedAt, undoneRuns: record.undoneRuns as string[] };
}

export async function forkConversation(client: ClientCore, sourceAgentId: string, runId: string): Promise<string> {
  if (!MANAGED_ID.test(sourceAgentId) || !MANAGED_ID.test(runId)) throw new Error("Invalid fork point");
  const location = await client.location();
  // A live answer names only its run; in a chat with several sessions the run belongs to one of them (the first whose
  // records the plugin finds).
  const candidates = await client.chatSessionIds(sourceAgentId);
  const found = (await client.runRecords.documents({ runs: candidates.map(candidate => [candidate, runId] as const) })).runs;
  sourceAgentId = candidates.find((_candidate, index) => found[index]?.found) ?? sourceAgentId;
  const agentId = `main-${randomUUID()}`;
  const output = await client.scriptProcess("fork.py", ["create",
    "--project-root", client.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId,
    "--from-agent", sourceAgentId, "--from-run", runId, "--agent", agentId]);
  let record: Record<string, unknown> | undefined;
  try { record = readRecordOrUndefined(JSON.parse(output.stdout)); } catch { record = undefined; }
  if (output.exitCode !== 0 || record?.kind !== "fork-result" || record.agentId !== agentId) {
    const nested = readRecordOrUndefined(record?.error);
    throw new Error(typeof nested?.message === "string" ? nested.message : output.stderr.trim() || "The conversation could not be forked");
  }
  return agentId;
}

/** The source conversation of a fork up to its fork run, each message naming the agent that holds it. */
async function forkedHistory(client: ClientCore, fork: HistoryFork, depth: number): Promise<ConversationHistory["messages"]> {
  const source = fork.agentId, runId = fork.runId;
  if (!MANAGED_ID.test(source) || !MANAGED_ID.test(runId) || depth > 4) return [];
  try {
    if (!fork.available) throw new Error("The fork source run is not readable.");
    const page = await client.history(source, { limit: 100, conversationId: fork.conversationId ?? null, ...(fork.before ? { before: fork.before } : {}) }, depth + 1);
    return page.messages.map(message => ({ ...message, agentId: message.agentId ?? source }));
  } catch (error) {
    log.warn("history.fork-source-unavailable", { agentId: source, runId, error: describeError(error) });
    return [];
  }
}

/**
 * One page of an agent's conversation (refactoring unit E4): the plugin's `history` screen snapshot selects the
 * conversation's finished runs and reads their records; the timeline module turns them into messages. Without
 * options, the whole current conversation.
 */
export async function history(client: ClientCore, agentId: string, options?: { before?: string; limit: number; conversationId?: string | null }, depth = 0): Promise<ConversationHistory> {
  if (options && (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100 ||
      (options.before !== undefined && !MANAGED_ID.test(options.before)))) throw new Error("Invalid history page");
  if (options?.conversationId != null && !MANAGED_ID.test(options.conversationId)) throw new Error("Invalid conversation ID");
  if (!MANAGED_ID.test(agentId)) throw new Error("Invalid conversation history binding.");
  const conversation = options?.conversationId === undefined ? "current" : options.conversationId ?? "none";
  const snapshot = await client.screen.history(agentId, { conversation, ...(options?.before ? { before: options.before } : {}),
    ...(options ? { limit: options.limit } : {}) });
  const page = historyPage(snapshot);
  // A forked conversation starts with its source conversation up to the fork point, once its own runs are all shown.
  if (snapshot.fork && endsCurrentConversation(snapshot)) return { ...page, messages: [...await forkedHistory(client, snapshot.fork, depth), ...page.messages] };
  return page;
}

/**
 * The message an agent's running answer replies to. The history snapshot holds finished runs only and a run's events do
 * not repeat its request, so a chat reopened during an answer takes the request from here. Nothing when no run is active.
 */
export async function runningRequest(client: ClientCore, agentId: string): Promise<ConversationHistory> {
  const active = await client.activeRun(agentId);
  if (!active) return { messages: [] };
  const found = (await client.runRecords.documents({ runs: [[agentId, active.runId]], request: true })).runs[0];
  if (!found?.run || found.request?.availability !== "recorded") return { messages: [] };
  const { taskMode, conversationId } = found.run;
  return { ...(typeof conversationId === "string" ? { conversationId } : {}),
    messages: historyMessages([{ runId: active.runId, ...(typeof taskMode === "string" ? { taskMode } : {}), request: found.request.text ?? "", result: null }]) };
}

export async function sessionConversationId(client: ClientCore, agentId: string): Promise<string | undefined> {
  const conversationId = (await client.runRecords.session(agentId)).session?.conversationId;
  return typeof conversationId === "string" ? conversationId : undefined;
}

/** The agents folder's session names, worked out once per listing (`managedDirectoryEntries` keeps an unchanged one). */
interface AgentFolderIndex { readonly internal: Map<string, readonly string[]> }
const agentFolderIndexes = new WeakMap<readonly Dirent[], AgentFolderIndex>();

function agentFolderIndex(entries: readonly Dirent[]): AgentFolderIndex {
  let index = agentFolderIndexes.get(entries);
  if (!index) {
    index = { internal: new Map() };
    agentFolderIndexes.set(entries, index);
  }
  return index;
}

export async function chatSessionIds(client: ClientCore, primaryAgentId: string): Promise<readonly string[]> {
  if (!MANAGED_ID.test(primaryAgentId)) throw new Error(localize("ui.invalid.main.agent.identifier"));
  const location = await client.location();
  const prefix = primaryAgentId + "-c";
  const entries = await client.managedDirectoryEntries(location.agentsRoot);
  const folder = agentFolderIndex(entries);
  // Its own `-c<N>` sessions in number order (the listing's part).
  let numbered = folder.internal.get(primaryAgentId);
  if (!numbered) {
    numbered = entries.flatMap(entry => {
      const index = entry.isDirectory() && entry.name.startsWith(prefix) ? entry.name.slice(prefix.length) : "";
      return /^[1-9]\d{0,3}$/.test(index) && MANAGED_ID.test(entry.name) ? [[Number(index), entry.name] as const] : [];
    }).sort((left, right) => left[0] - right[0]).map(([, agentId]) => agentId);
    folder.internal.set(primaryAgentId, numbered);
  }
  return [primaryAgentId, ...numbered];
}

/**
 * Every session's current runs across the project. The run folders of the sessions the list shows are listed first;
 * the plugin then projects all their states in one call (`screen.py runs`), which the session reader reads from.
 */
export async function projectSessions(client: ClientCore): Promise<readonly HomeRun[]> {
  const document = await client.listAgentsDocument();
  const listed = new Map<string, readonly string[]>();
  for (const value of Array.isArray(document.agents) ? document.agents : []) {
    const session = readRecordOrUndefined(value);
    const agentId = session?.agentId;
    if (typeof agentId !== "string" || !MANAGED_ID.test(agentId) || !["main", "work", "verification"].includes(String(session?.role))
        || session?.archived === true || session?.removed === true) continue;
    try { listed.set(agentId, (await client.managedDirectoryEntries(await client.managedPath(agentId, "runs")))
      .filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && MANAGED_ID.test(entry.name)).map(entry => entry.name)); }
    catch (error) { if (isMissingFile(error)) listed.set(agentId, []); else throw error; }
  }
  const pairs = [...listed].flatMap(([agentId, runs]) => runs.map(runId => [agentId, runId] as const));
  const projected = pairs.length ? (await client.runRecords.documents({ runs: pairs })).runs : [];
  const states = new Map(pairs.map(([agentId, runId], index) => [`${agentId}/${runId}`, projected[index]?.found ? projected[index]!.run : undefined]));
  return readProjectSessions(document.agents, {
    runs: async agentId => listed.get(agentId) ?? [],
    state: async (agentId, runId) => {
      const state = states.get(`${agentId}/${runId}`);
      if (!state) throw new Error("Current session state unavailable");
      return state as Record<string, unknown>;
    }
  });
}

export async function listSessions(client: ClientCore): Promise<readonly MainAgentSession[]> {
  const document = await client.listAgentsDocument();
  if (!Array.isArray(document.agents) || document.agents.length > 1_000) {
    throw new Error(localize("ui.invalid.agent.factory.session.list.response"));
  }
  return document.agents.flatMap((value) => {
    const agent = readRecordOrUndefined(value);
    if (
      !agent ||
      agent.role !== "main" ||
      typeof agent.agentId !== "string" ||
      !MANAGED_ID.test(agent.agentId) ||
      (agent.sessionId !== null && (typeof agent.sessionId !== "string" || !agent.sessionId))
    ) {
      return [];
    }
    return [{
      agentId: agent.agentId,
      ...(typeof agent.sessionId === "string" ? { sessionId: agent.sessionId } : {}),
      ...(typeof agent.conversationId === "string" && MANAGED_ID.test(agent.conversationId)
        ? { conversationId: agent.conversationId } : {}),
      ...(typeof agent.updatedAt === "string" ? { updatedAt: agent.updatedAt } : {}),
      ...(typeof agent.model === "string" && agent.model ? { model: agent.model } : {})
    }];
  }).sort((left, right) => (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""));
}

/**
 * Each session entry's first question (performance P): the screen client keeps an unchanged entry as the same object
 * and replaces a changed one, so an entry's request texts are read once, and a changed entry is read again at once.
 */
const firstQuestions = new WeakMap<ScreenSession, string | undefined>();

function firstQuestionOf(session: ScreenSession): string | undefined {
  if (!firstQuestions.has(session)) firstQuestions.set(session, conversationQuestions(session.requests)[0]);
  return firstQuestions.get(session);
}

/**
 * Every Main session's summary for the Agent sidebar in one plugin call (`screen.py sessions`), each titled by the
 * person's first question as the chat's conversation list is. Undefined when the plugin predates the command.
 */
export async function sessionSummaries(client: ClientCore): Promise<readonly MainSessionSummary[] | undefined> {
  const listed = await client.screen.sessions();
  return listed?.filter(session => MANAGED_ID.test(session.agentId)).map(session => {
    const firstQuestion = firstQuestionOf(session);
    return {
      agentId: session.agentId, runCount: session.runCount, active: session.active, waiting: session.waiting,
      workingHelpers: session.workingHelpers,
      ...(session.model ? { model: session.model } : {}),
      ...(session.lastActivity ? { lastActivity: session.lastActivity } : {}),
      ...(firstQuestion ? { firstQuestion } : {})
    };
  });
}

/*
 * A question's checkpoint (Human 2026-12-08 interview answer 5): the plugin's `rewind.py checkpoint` previews or rewinds
 * the files and conversation of one question and every later one of its session, and `rewind.py undo` puts back what
 * one rewind changed. The snapshots live in the project's runtime storage; the user's Git repository is only read.
 */
export type RewindScope = "files" | "conversation" | "both";
export interface RewindFile { readonly path: string; readonly change?: string }
export interface RewindProblem { readonly code: string; readonly message: string }
export interface RewindFiles { readonly files: readonly RewindFile[]; readonly conflicts: readonly RewindFile[]; readonly limitation?: string; readonly error?: RewindProblem }
export interface RewindConversation { readonly undoneRuns: readonly string[]; readonly conversationId?: string; readonly error?: RewindProblem }
export interface CheckpointRewind {
  readonly applied: boolean;
  readonly rewindId?: string;
  readonly files?: RewindFiles;
  readonly conversation?: RewindConversation;
}
export interface RewindUndo {
  readonly applied: boolean;
  readonly files: { readonly files: readonly RewindFile[]; readonly conflicts: readonly RewindFile[] };
  readonly conversation: { readonly restorable: boolean; readonly reason?: string; readonly conversationId?: string; readonly restored?: boolean };
}

/** The plugin's error code and message; the code lets the chat explain it in the Human's language. */
export class RewindError extends Error {
  public constructor(public readonly code: string, message: string) { super(message); }
}

const rewindStrings = (value: unknown): readonly string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const fileList = (value: unknown): readonly RewindFile[] => Array.isArray(value)
  ? value.flatMap(item => { const record = readRecordOrUndefined(item);
    return typeof record?.path === "string" ? [{ path: record.path, ...(typeof record.change === "string" ? { change: record.change } : {}) }] : []; })
  : [];
const problem = (value: unknown): RewindProblem | undefined => {
  const record = readRecordOrUndefined(value);
  return record ? { code: typeof record.code === "string" ? record.code : "rewind_failed", message: typeof record.message === "string" ? record.message : "" } : undefined;
};

function rewoundFiles(value: unknown): RewindFiles | undefined {
  const record = readRecordOrUndefined(value);
  if (!record) return undefined;
  const error = problem(record.error);
  return { files: fileList(record.files), conflicts: fileList(record.conflicts), ...(typeof record.limitation === "string" ? { limitation: record.limitation } : {}),
    ...(error ? { error } : {}) };
}

function rewoundConversation(value: unknown): RewindConversation | undefined {
  const record = readRecordOrUndefined(value);
  if (!record) return undefined;
  const error = problem(record.error);
  return { undoneRuns: rewindStrings(record.undoneRuns).filter(id => MANAGED_ID.test(id)),
    ...(typeof record.conversationId === "string" && MANAGED_ID.test(record.conversationId) ? { conversationId: record.conversationId } : {}),
    ...(error ? { error } : {}) };
}

async function rewindScript(client: ClientCore, kind: string, argumentsList: readonly string[]): Promise<Record<string, unknown>> {
  const location = await client.location();
  const output = await client.scriptProcess("rewind.py", [argumentsList[0]!,
    "--project-root", client.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId, ...argumentsList.slice(1)]);
  let record: Record<string, unknown> | undefined;
  try { record = readRecordOrUndefined(JSON.parse(output.stdout)); } catch { record = undefined; }
  if (output.exitCode !== 0 || record?.kind !== kind) {
    const error = problem(record?.error);
    throw new RewindError(error?.code ?? "rewind_failed", error?.message || output.stderr.trim() || "Invalid rewind response");
  }
  return record;
}

/** Preview (apply false) or rewind one question's files, conversation or both. */
export async function rewindCheckpoint(client: ClientCore, agentId: string, runId: string, scope: RewindScope, apply: boolean): Promise<CheckpointRewind> {
  if (![agentId, runId].every(value => MANAGED_ID.test(value))) throw new RewindError("rewind_target_invalid", "Invalid rewind point");
  const record = await rewindScript(client, "rewind-checkpoint-result", ["checkpoint", "--agent", agentId, "--to-run", runId, "--scope", scope, ...(apply ? ["--apply"] : [])]);
  if (apply) { client.state.invalidateCapabilities(agentId); client.state.clearRunViews(); }
  const rewound = rewoundFiles(record.files), talk = rewoundConversation(record.conversation);
  return { applied: record.applied === true, ...(typeof record.rewindId === "string" && MANAGED_ID.test(record.rewindId) ? { rewindId: record.rewindId } : {}),
    ...(rewound ? { files: rewound } : {}), ...(talk ? { conversation: talk } : {}) };
}

/** Preview (apply false) or undo one recorded rewind. */
export async function undoRewind(client: ClientCore, agentId: string, rewindId: string, apply: boolean): Promise<RewindUndo> {
  if (![agentId, rewindId].every(value => MANAGED_ID.test(value))) throw new RewindError("rewind_target_invalid", "Invalid rewind");
  const record = await rewindScript(client, "rewind-undo-result", ["undo", "--agent", agentId, "--rewind-id", rewindId, ...(apply ? ["--apply"] : [])]);
  if (apply) { client.state.invalidateCapabilities(agentId); client.state.clearRunViews(); }
  const put = readRecordOrUndefined(record.files), talk = readRecordOrUndefined(record.conversation);
  return { applied: record.applied === true, files: { files: fileList(put?.files), conflicts: fileList(put?.conflicts) },
    conversation: { restorable: talk?.restorable === true, ...(typeof talk?.reason === "string" ? { reason: talk.reason } : {}),
      ...(typeof talk?.conversationId === "string" && MANAGED_ID.test(talk.conversationId) ? { conversationId: talk.conversationId } : {}),
      ...(talk?.restored === true ? { restored: true } : {}) } };
}
