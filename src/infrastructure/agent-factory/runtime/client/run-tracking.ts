/**
 * Following one run (moved from `agent-client.ts`, unit 30): its status and display updates from the screen snapshots,
 * its recorded settings and context usage, its result, and the runs older queues and engine reports are found by. Run
 * records come from the plugin (`screen.py runs` and `find-runs`, lane 2), never from the files.
 */
import { lstat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { localize } from "../../../../common/localization";
import { TASK_MODES, type AccountLimits, type TaskMode } from "../../../../common/types/agent-runtime";
import type { GeneratedImage } from "../../../../common/types/generated-image";
import type { ScreenEvent } from "../../../../common/types/screen-snapshot";
import { runStatus } from "../../../../common/run-status";
import { MANAGED_ID, readRecord, readRecordOrUndefined, readRunStatus, runDiagnostics } from "../records/records";
import type { ContextUsage, RunAcceptance, RunOutcome, RunResult, RunStatus, RunUpdate, RunUpdates } from "../records/types";
import { accountLimits, findSessionRollout, imageOf, readLatestTokenCount, readResetsAt, readTokenCount, readUsedPercent, screenEventUpdates, usageWindow } from "../runs/events";
import type { ClientCore } from "./client-core";

const CONTEXT_USAGE_REFRESH_INTERVAL_MS = 1_000;
/** Result paths of runs whose display was followed (a run's own result path never changes). */
const RESULT_PATHS = 256;

/** The run's own report of changed paths and checks; absent for runs recorded before the field existed. */
function runOutcome(value: unknown): RunOutcome | undefined {
  const outcome = readRecordOrUndefined(value);
  if (!outcome || !Array.isArray(outcome.changedPaths) || !["passed", "failed", "not-run"].includes(outcome.checks as string)) return undefined;
  return { changedPaths: outcome.changedPaths.filter((path): path is string => typeof path === "string" && path.length > 0), checks: outcome.checks as RunOutcome["checks"] };
}

/** A run's recorded fields as the plugin prints them; undefined when it has no readable state of the run. */
async function recordedRun(client: ClientCore, agentId: string, runId: string): Promise<Readonly<Record<string, unknown>> | undefined> {
  const projected = await client.runRecords.run(agentId, runId);
  return projected.found ? projected.run : undefined;
}

/** The run's state only when it names this agent and run. */
async function boundRun(client: ClientCore, agentId: string, runId: string): Promise<Readonly<Record<string, unknown>> | undefined> {
  const state = await recordedRun(client, agentId, runId);
  return state && state.agentId === agentId && state.runId === runId ? state : undefined;
}

/**
 * A run's status as the agent screen snapshot shows it (unit E3). A run the snapshot does not show (a finished run that
 * is no longer the latest, or no snapshot yet), or an active run whose snapshot is past its `freshUntil`, is read from
 * the plugin's run records (`RunRecords`: the same `state.json` fields `exec.py status` prints) while no change of the
 * agent waits to be published, so that answer is the run's current state; a terminal status there is the answer. Any
 * other status, a waiting change, and a run the records lack are asked to the plugin's `status` command, as before
 * (performance L, 2026-12-09: a refresh asked a run completed on 2026-10-20 every 5 s, one `exec.py status` each time).
 */
export async function readStatus(client: ClientCore, agentId: string, runId: string): Promise<RunStatus> {
  if (!MANAGED_ID.test(agentId) || !MANAGED_ID.test(runId)) throw new Error(localize("ui.invalid.agent.factory.managed.path"));
  const shown = await client.screen.run(agentId, runId);
  if (shown) {
    return { status: shown.status, ...(shown.judgement ? { ended: shown.judgement.active !== true } : {}), ...runDiagnostics(shown as unknown as Record<string, unknown>),
      ...(TASK_MODES.includes(shown.taskMode as TaskMode) ? { taskMode: shown.taskMode as TaskMode } : {}) };
  }
  if (await client.screen.agentRevision(agentId) !== undefined) {
    const recorded = await boundRun(client, agentId, runId).catch(() => undefined);
    if (typeof recorded?.status === "string" && runStatus.terminal.includes(recorded.status)) {
      return { status: recorded.status, ...runDiagnostics(recorded),
        ...(TASK_MODES.includes(recorded.taskMode as TaskMode) ? { taskMode: recorded.taskMode as TaskMode } : {}) };
    }
  }
  const document = await client.command(["status", "--project-root", client.projectRoot, "--agent", agentId, "--run-id", runId]);
  const run = readRecord(document.run, "status run");
  return { status: readRunStatus(document), ...runDiagnostics(run),
    ...(TASK_MODES.includes(run.taskMode as TaskMode) ? { taskMode: run.taskMode as TaskMode } : {}) };
}

/** Exact recorded execution options, including completed runs absent from the current session roster. */
export async function runExecution(client: ClientCore, agentId: string, runId: string): Promise<{ readonly model?: string; readonly reasoningEffort?: string }> {
  const projected = await client.runRecords.run(agentId, runId);
  // A run the plugin has no state of (deleted with its session) fails as `exec.py status` does for it.
  if (!projected.found) throw Object.assign(new Error("Run state not found"), { code: "file_not_found" });
  const state = projected.run;
  if (!state || state.agentId !== agentId || state.runId !== runId) throw new Error("Invalid execution metadata binding");
  const execution = readRecordOrUndefined(state.executionOptions);
  return {
    ...(typeof execution?.model === "string" && execution.model ? { model: execution.model } : {}),
    ...(typeof execution?.reasoningEffort === "string" && execution.reasoningEffort ? { reasoningEffort: execution.reasoningEffort } : {})
  };
}

/** A run's last recorded context usage. */
export async function runContext(client: ClientCore, agentId: string, runId: string): Promise<{ readonly usedTokens: number; readonly contextWindowTokens: number } | undefined> {
  const recorded = readRecordOrUndefined((await boundRun(client, agentId, runId))?.contextUsage);
  const usedTokens = readTokenCount(recorded?.usedTokens), contextWindowTokens = readTokenCount(recorded?.contextWindowTokens);
  return usedTokens !== undefined && contextWindowTokens !== undefined && contextWindowTokens > 0 ? { usedTokens, contextWindowTokens } : undefined;
}

/**
 * The runs the plugin finds by their requests in these Main sessions (`screen.py find-runs`), searched in the order of
 * the client's session list: message references of older queues, and engine reports of conductor runs.
 */
async function foundRuns(client: ClientCore, mainAgentId: string | undefined, args: readonly string[], kind: "messages" | "reports"): Promise<Record<string, RunAcceptance>> {
  const sessions = (await client.listSessions()).map(session => session.agentId)
    .filter(agentId => !mainAgentId || agentId === mainAgentId || agentId.startsWith(`${mainAgentId}-c`));
  if (!sessions.length) return {};
  const found = readRecordOrUndefined((await client.pluginCommand("screen.py", ["find-runs", ...sessions.flatMap(agentId => ["--agent", agentId]), ...args]))[kind]) ?? {};
  const runs: Record<string, RunAcceptance> = {};
  for (const [key, value] of Object.entries(found)) {
    const run = readRecordOrUndefined(value);
    if (typeof run?.agentId === "string" && typeof run.runId === "string" && MANAGED_ID.test(run.agentId) && MANAGED_ID.test(run.runId)) {
      runs[key] = { agentId: run.agentId, runId: run.runId };
    }
  }
  return runs;
}

/** Migration for queues saved by older Webviews, before durable dispatch keys existed; active runs included. */
export function messageAcceptances(client: ClientCore, ids: readonly string[], mainAgentId?: string): Promise<Record<string, RunAcceptance>> {
  if (!ids.length) return Promise.resolve({});
  return foundRuns(client, mainAgentId, ids.flatMap(id => ["--message", id]), "messages");
}

/**
 * The engine report runs that continue the given conductor runs, keyed by the delegating run ID. A report carries no
 * message reference; its request's first lines are the report marker and a JSON index naming the parent run.
 */
export function reportRuns(client: ClientCore, parentRunIds: readonly string[], mainAgentId: string): Promise<Record<string, RunAcceptance>> {
  if (!parentRunIds.length) return Promise.resolve({});
  return foundRuns(client, mainAgentId, parentRunIds.flatMap(id => ["--report-parent", id]), "reports");
}

/** The run's own result path, read once per run: commands that only read it are the run finishing its answer. */
export async function ownResultPath(client: ClientCore, agentId: string, runId: string): Promise<string> {
  const key = `${agentId}/${runId}`;
  const known = client.state.resultPaths.get(key);
  if (known !== undefined) return known;
  const path = (await client.runRecords.run(agentId, runId).catch(() => undefined))?.resultFile;
  const found = typeof path === "string" ? path : "";
  if (found) {
    client.state.resultPaths.set(key, found);
    while (client.state.resultPaths.size > RESULT_PATHS) client.state.resultPaths.delete(client.state.resultPaths.keys().next().value!);
  }
  return found;
}

/**
 * A run's display updates after `cursor` (the last event `seq` shown), from the run's `events` screen snapshot (unit
 * E3): the run worker appends its new events there as they arrive, so the live display opens no run file.
 */
export async function updates(client: ClientCore, agentId: string, runId: string, cursor: number): Promise<RunUpdates> {
  if (!MANAGED_ID.test(agentId) || !MANAGED_ID.test(runId) || !Number.isInteger(cursor) || cursor < 0) {
    throw new Error(localize("ui.invalid.agent.factory.progress.event.request"));
  }
  const page = await client.screen.events(agentId, runId, cursor);
  if (!page) return { cursor, updates: [] };
  const found: RunUpdate[] = [];
  const root = page.header.workingDirectory ?? client.projectRoot;
  const ownResult = page.events.length ? await ownResultPath(client, agentId, runId) : "";
  for (const event of page.events) found.push(...await screenEventUpdates(event, root, ownResult));
  const { usage, limits } = await readContextUsageUpdate(client, agentId, runId, page.events.some(event => event.type === "turn" && event.phase === "completed"));
  if (usage) found.push({ kind: "usage", ...usage });
  if (limits) found.push({ kind: "accountLimits", limits });
  return { cursor: page.seq, updates: found };
}

async function readContextUsageUpdate(client: ClientCore, agentId: string, runId: string, force: boolean): Promise<{ readonly usage?: ContextUsage; readonly limits?: AccountLimits }> {
  const snapshots = client.state.contextUsageSnapshots;
  const key = `${agentId}/${runId}`;
  const previous = snapshots.get(key);
  const checkedAt = client.now();
  if (!force && previous && checkedAt - previous.checkedAt < CONTEXT_USAGE_REFRESH_INTERVAL_MS) return {};

  let rolloutPath = previous?.rolloutPath;
  if (!rolloutPath && (force || checkedAt >= (previous?.nextLookupAt ?? 0))) {
    rolloutPath = await findCurrentRolloutPath(client, agentId, runId);
  }
  let signature: string | undefined;
  if (rolloutPath) {
    try {
      const info = await lstat(rolloutPath);
      signature = `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
    } catch { rolloutPath = undefined; }
  }
  let usage: ContextUsage | undefined;
  let limits: AccountLimits | undefined;
  if (rolloutPath && (force || signature !== previous?.signature)) {
    usage = await readLatestTokenCount(rolloutPath).catch(() => undefined);
    limits = usage && accountLimits("codex", usage);
  } else if (!rolloutPath) {
    // Claude runs have no Codex rollout; the runtime records their context usage in the run state.
    ({ usage, limits } = await readRecordedContextUsage(client, agentId, runId));
  }
  const limitsSignature = limits ? JSON.stringify(limits) : previous?.limitsSignature;
  if (limits && limitsSignature === previous?.limitsSignature) limits = undefined;
  const latestUsage = usage ?? previous?.usage;
  snapshots.set(key, {
    checkedAt,
    ...(limitsSignature ? { limitsSignature } : {}),
    nextLookupAt: rolloutPath ? 0 : (previous?.nextLookupAt && previous.nextLookupAt > checkedAt ? previous.nextLookupAt : checkedAt + 10_000),
    ...(signature ? { signature } : {}),
    ...(rolloutPath ? { rolloutPath } : {}),
    ...(latestUsage ? { usage: latestUsage } : {})
  });
  while (snapshots.size > 128) snapshots.delete(snapshots.keys().next().value!);
  if (!usage || (previous?.usage?.usedTokens === usage.usedTokens &&
      previous.usage.contextWindowTokens === usage.contextWindowTokens &&
      previous.usage.weeklyUsedPercent === usage.weeklyUsedPercent &&
      previous.usage.fiveHourUsedPercent === usage.fiveHourUsedPercent &&
      previous.usage.weeklyResetsAt === usage.weeklyResetsAt &&
      previous.usage.fiveHourResetsAt === usage.fiveHourResetsAt)) return { limits };
  return { usage, limits };
}

async function readRecordedContextUsage(client: ClientCore, agentId: string, runId: string): Promise<{ readonly usage?: ContextUsage; readonly limits?: AccountLimits }> {
  try {
    const state = await recordedRun(client, agentId, runId);
    const recorded = readRecordOrUndefined(state?.contextUsage);
    const usedTokens = readTokenCount(recorded?.usedTokens);
    const contextWindowTokens = readTokenCount(recorded?.contextWindowTokens);
    const windows = {
      ...usageWindow("weekly", readUsedPercent(recorded?.weeklyUsedPercent), readResetsAt(recorded?.weeklyResetsAt)),
      ...usageWindow("fiveHour", readUsedPercent(recorded?.fiveHourUsedPercent), readResetsAt(recorded?.fiveHourResetsAt))
    };
    // Limits are account-wide, so they are reported even before the run records context tokens.
    const limits = typeof state?.provider === "string" ? accountLimits(state.provider, windows) : undefined;
    if (usedTokens === undefined) return { limits };
    // A provider that reports no window (Antigravity, design-main-chat 28.2) still shows its size; 0 is "unknown".
    return { usage: { usedTokens, contextWindowTokens: contextWindowTokens ?? 0, ...windows }, limits };
  } catch {
    return {};
  }
}

async function findCurrentRolloutPath(client: ClientCore, agentId: string, runId: string): Promise<string | undefined> {
  try {
    const state = await recordedRun(client, agentId, runId);
    const sessionId = typeof state?.sessionId === "string" && MANAGED_ID.test(state.sessionId) ? state.sessionId : undefined;
    if (!sessionId) return undefined;
    return findSessionRollout(join(client.codexHome, "sessions"), sessionId);
  } catch {
    return undefined;
  }
}

export async function result(client: ClientCore, agentId: string, runId: string): Promise<RunResult> {
  const document = await client.command(["result", "--project-root", client.projectRoot, "--agent", agentId, "--run-id", runId]);
  const status = readRunStatus(document);
  const run = readRecord(document.run, "result run");
  const resultPath = typeof run.resultPath === "string" ? run.resultPath : undefined;
  let text = "";
  if (resultPath) {
    try {
      text = await readResultText(client, agentId, runId, resultPath);
    } catch (error) {
      if (status !== "cancelled" && status !== "failed") throw error;
    }
  }
  client.state.contextUsageSnapshots.delete(`${agentId}/${runId}`);
  let diagnostics = runDiagnostics(run);
  // The run's display events (its `events` snapshot, written on request for a run no screen followed).
  const shown = resultPath || (status === "failed" && diagnostics.error?.code === "codex_failed")
    ? (await client.screen.events(agentId, runId, 0, true).catch(() => undefined))?.events ?? [] : [];
  if (status === "failed" && diagnostics.error?.code === "codex_failed") {
    const message = failureMessage(shown);
    if (message) diagnostics = { ...diagnostics, error: { ...diagnostics.error, message } };
  }
  const images = resultPath ? generatedImagesOf(shown) : [];
  return {
    ...diagnostics,
    status,
    ...(status === "needs-human-decision" && (run.decisionKind === "approval" || run.decisionKind === "clarification") ? { decisionKind: run.decisionKind } : {}),
    ...(runOutcome(run.workOutcome) ? { outcome: runOutcome(run.workOutcome) } : {}),
    text,
    ...(images.length ? { images } : {})
  };
}

/**
 * The run's report as the plugin read it from the run's own folder (`screen.py runs --result`); the path the runtime
 * named must be that report (`readManagedResult`).
 */
async function readResultText(client: ClientCore, agentId: string, runId: string, resultPath: string): Promise<string> {
  const found = (await client.runRecords.documents({ runs: [[agentId, runId]], result: true })).runs[0]?.result;
  if (!found?.path || resolve(resultPath) !== found.path) throw new Error(localize("ui.the.agent.factory.runtime.returned.a.result.path.outside.the.expected.scope"));
  if (found.availability === "recorded" && typeof found.text === "string") return found.text;
  throw new Error(localize("ui.the.agent.factory.result.file.is.missing.or.exceeds.the.size.limit"));
}

/** Every generated image of a finished run's display events in first-seen order; one never completed has failed. */
function generatedImagesOf(events: readonly ScreenEvent[]): GeneratedImage[] {
  const images = new Map<string, GeneratedImage>();
  for (const event of events) {
    const image = event.type === "image" ? imageOf(event) : undefined;
    if (image && (image.phase !== "generating" || !images.has(image.id))) images.set(image.id, image);
  }
  return [...images.values()].map(image => image.phase === "generating" ? { ...image, phase: "failed" } : image);
}

/** The provider's last error of a failed run's last turn (a later turn start clears an earlier one). */
function failureMessage(events: readonly ScreenEvent[]): string | undefined {
  let message: string | undefined;
  for (const event of events) {
    if (event.type === "connected" || event.type === "turn") message = undefined;
    else if (event.type === "error" && typeof event.message === "string" && event.message.trim()) message = event.message.trim().slice(0, 4096);
  }
  return message;
}

/** The raw lines of one run's timestamped runtime trace and its provider event contents (development test bridge). */
export async function runRecordLines(client: ClientCore, agentId: string, runId: string): Promise<{ readonly trace: readonly string[]; readonly events: readonly string[] }> {
  if (!MANAGED_ID.test(agentId) || !MANAGED_ID.test(runId)) throw new Error("Invalid run identity");
  const read = async (document: "trace" | "events") => {
    try {
      const page = await client.command(["status", "--project-root", client.projectRoot, "--agent", agentId, "--run-id", runId,
        "--document", document, "--length", String(Number.MAX_SAFE_INTEGER)]);
      return typeof page.text === "string" ? page.text.split("\n").filter(line => line.trim()) : [];
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === "read_document_unavailable" || code === "file_not_found" || code === "run_not_found") return [];
      throw error;
    }
  };
  return { trace: await read("trace"), events: await read("events") };
}
