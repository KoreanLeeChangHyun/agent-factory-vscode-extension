import type { ProjectTaskEntry } from "../../protocol/messages";
import { runStatus } from "../../common/run-status";
import { startFailed, type ConversationFlow, type FlowRoute, type SettledRun } from "./message-flow";

/**
 * Where one Human request stands. The host computes it once and posts the same records to the conductor screen and
 * to the chat, so both show one state. It is a read-only projection: it never starts, resumes or completes a run.
 *
 * - not-started: routed or approved, but no run carries it yet (or the runtime records none);
 * - interviewing / planning: sent as an interview or planning message (or the runtime run is planning) and nothing has
 *   been delegated yet. Neither is an approval to execute; both come before work starts and are listed first;
 * - running: the conductor run for it is executing;
 * - needs-human-decision: a run asks the Human; only the Human's answer continues it;
 * - waiting-internal: delegated work is running, or finished and waiting for the conductor's report;
 * - failed / cancelled: the request's latest run ended so, or it failed before any run took it;
 * - result-check: an answer or report was delivered; the Human checks that it was really done;
 * - completed: the Human confirmed the delivered result (an answer or a finished performer alone never completes it);
 * - unconfirmed: a cached observation without enough evidence to say more.
 */
export type RequestStage = "not-started" | "interviewing" | "planning" | "running" | "needs-human-decision" | "waiting-internal" | "failed" | "cancelled"
  | "result-check" | "completed" | "unconfirmed";
export type NextActor = "user" | "router" | "output" | "conductor" | "performer" | "none" | "unknown";
export type RequestReason = "routing" | "queued" | "no-run-recorded" | "routing-failed" | "start-failed" | "insufficient-evidence"
  | "answer-pending-start" | "correction-pending-start" | "conductor-running" | "decision" | "performer-decision"
  | "performer-running" | "performer-queued" | "awaiting-report" | "report-running" | "report-failed" | "run-failed"
  | "answer-delivered" | "result-reported" | "confirmed" | "cancelled" | "output-queued" | "output-processing"
  | "interview-preparing" | "interview-answer" | "planning-organizing" | "planning-input" | "planning-run";

export interface TrackedRun { readonly agentId: string; readonly runId: string; readonly status: string; readonly kind: "conductor" | "report" | "work" | "verification" }
export interface TrackedCorrection { readonly messageId: string; readonly text: string; readonly kind: "answer" | "continue"; readonly at?: string }
export interface TrackedRequest {
  /** The flow screen's request node identity: JSON ["message", chatId, messageId]. */
  readonly id: string;
  readonly chatId: string;
  readonly chatTitle: string;
  readonly messageId: string;
  readonly text: string;
  /** Explicit follow-ups delivered to this request, oldest first; the last one is the latest correction. */
  readonly corrections: readonly TrackedCorrection[];
  readonly agentId?: string;
  readonly runs: readonly TrackedRun[];
  readonly tasks: number;
  readonly stage: RequestStage;
  readonly next: NextActor;
  readonly reason: RequestReason;
  /** The failure text, the decision question or the routing error, as recorded. */
  readonly detail?: string;
  /** The run whose decision is open; the chat answers it. */
  readonly decision?: { readonly agentId: string; readonly runId: string };
  readonly updatedAt?: string;
  /** Active but without recorded progress for longer than the stall threshold. */
  readonly stalled: boolean;
  /** How the run link is known: observed by the chat, recovered from runtime message references, or not at all. */
  readonly evidence: "observed" | "recovered" | "none";
}

const REPORT_MARKER = "[Engine workflow result — not a new Human request]";
const TERMINAL = new Set(runStatus.requestClosed);
const ACTIVE_TASK = new Set(["running", "planning", "streaming", "cancelling", "cancel-requested", "awaiting-synthesis", "verifying"]);
const QUEUED_TASK = new Set(["waiting", "pending", "queued", "ready", "accepted", "dispatched", "held", "blocked", "delegated", "awaiting-workers", "queued-for-instance", "awaiting-answer"]);
const DECISION = new Set(["needs-human-decision", "awaiting-approval"]);
/** A routed message that has not started within this time, or active work without progress for this long, is stalled. */
export const NOT_STARTED_STALL_MS = 2 * 60_000;
export const ACTIVE_STALL_MS = 30 * 60_000;

/** Runtime run IDs start with their UTC creation time: run-20261019T135155339099Z-…. */
export function runStartedAt(runId: string): number | undefined {
  const match = /^run-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})\d*Z/.exec(runId);
  return match ? Date.UTC(+match[1]!, +match[2]! - 1, +match[3]!, +match[4]!, +match[5]!, +match[6]!, +match[7]!) : undefined;
}
const time = (value: string | undefined): number | undefined => {
  const parsed = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
};
const latest = (...values: (number | undefined)[]): number | undefined => {
  const known = values.filter((value): value is number => value !== undefined);
  return known.length ? Math.max(...known) : undefined;
};

/** The parent conductor run named by an engine report message, when its JSON index records it. */
function reportParent(text: string): { agentId?: string; runId: string } | undefined {
  if (!text.startsWith(REPORT_MARKER)) return undefined;
  const line = text.split("\n")[1];
  try {
    const value = JSON.parse(line ?? "") as Record<string, unknown>;
    return typeof value.parentRunId === "string" && value.parentRunId
      ? { runId: value.parentRunId, ...(typeof value.parentAgentId === "string" ? { agentId: value.parentAgentId } : {}) } : undefined;
  } catch { return undefined; }
}

interface ChatRun { readonly run: SettledRun; readonly restored: boolean; readonly observedAt?: string; readonly recovered: boolean;
  readonly delivery?: "pending" | "ready"; readonly editorStatus?: string }
interface TaskState { readonly status: string; readonly runs: readonly { readonly agentId: string; readonly runId: string; readonly role: string; readonly status: string; readonly at?: number }[]; readonly endedAt?: number; readonly updatedAt?: number }

function taskStates(entries: readonly ProjectTaskEntry[]): Map<string, TaskState[]> {
  // Keyed by the delegating conductor run: JSON [mainAgentId, parentRunId].
  const byParent = new Map<string, TaskState[]>();
  for (const entry of entries) {
    if (!entry.mainAgentId) continue;
    for (const task of entry.tasks ?? []) {
      const runs = (task.runs ?? []).map(run => {
        const at = latest(time(run.finishedAt), time(run.updatedAt), time(run.startedAt), time(run.acceptedAt));
        // A run ends at its recorded finish. Its updatedAt keeps moving afterwards: the worker's exit bookkeeping (pending
        // lessons, heartbeat) rewrites the run state after the engine has already started the report (observed 2026-11-15:
        // finished 09:11:17, report started 09:11:25, state rewritten 09:11:37, so the reported request stayed "보고 대기").
        return { agentId: run.agentId, runId: run.runId, role: run.role, status: run.status, parentRunId: run.parentRunId,
          at, endAt: time(run.finishedAt) ?? at };
      });
      // The task's current state governs earlier attempts; a closed workflow has no pending steps.
      // A loop at runtime-error has stopped: its task is not still queued for a performer.
      const status = TERMINAL.has(entry.status) ? entry.status : entry.status === "runtime-error" ? "failed"
        : task.verificationStatus === "running" ? "running" : task.workStatus ?? runs.at(-1)?.status ?? "unknown";
      const ended = runs.filter(run => TERMINAL.has(run.status)).map(run => run.endAt);
      // A stopped loop can stop while its run is still recorded as running: the stop itself is the end. Once every run has
      // ended, the runs date the end: a later recovery attempt only touches the loop (observed 2026-11-07: a conductor's heal
      // during its report turn moved the loop's updatedAt past the report start, leaving the request awaiting a report).
      const endedAt = !TERMINAL.has(status) ? undefined
        : entry.status === "runtime-error" && (!runs.length || runs.some(run => !TERMINAL.has(run.status))) ? latest(...ended, time(entry.updatedAt)) : latest(...ended);
      const state: TaskState = { status, runs, endedAt, updatedAt: latest(...runs.map(run => run.at), time(entry.updatedAt)) };
      for (const parent of new Set(runs.map(run => run.parentRunId).filter((id): id is string => Boolean(id)))) {
        const key = JSON.stringify([entry.mainAgentId, parent]);
        byParent.set(key, [...byParent.get(key) ?? [], state]);
      }
    }
  }
  return byParent;
}

export interface LedgerInput {
  readonly flows: readonly ConversationFlow[];
  readonly entries?: readonly ProjectTaskEntry[];
  readonly now?: number;
}

export function trackRequests(input: LedgerInput): TrackedRequest[] {
  const now = input.now ?? Date.now();
  const tasksByParent = taskStates(input.entries ?? []);
  const tracked: TrackedRequest[] = [];
  for (const chat of input.flows) {
    const routes = new Map<string, FlowRoute>(chat.routes.map(route => [route.messageId, route]));
    const runsByMessage = new Map<string, ChatRun[]>();
    const allRuns: ChatRun[] = [];
    for (const output of chat.outputs) for (const run of output.runs as readonly SettledRun[]) {
      const item = { run, restored: Boolean(output.restored), observedAt: output.observedAt, recovered: Boolean(run.recovered),
        delivery: output.delivery, editorStatus: output.editor?.status };
      allRuns.push(item);
      for (const messageId of run.messageIds ?? []) runsByMessage.set(messageId, [...runsByMessage.get(messageId) ?? [], item]);
    }
    // Messages in recorded order: routes first (they are recorded on send), then messages only a run names.
    const order = [...new Set([...chat.routes.map(route => route.messageId), ...allRuns.flatMap(item => item.run.messageIds ?? [])])];
    const ownerOfRun = new Map<string, string>();
    const requests = new Map<string, { messageId: string; corrections: TrackedCorrection[]; runs: ChatRun[]; reports: ChatRun[] }>();
    const reports: { text: string; runs: ChatRun[] }[] = [];
    for (const messageId of order) {
      const route = routes.get(messageId);
      const runs = runsByMessage.get(messageId) ?? [];
      const text = route?.request || runs[0]?.run.request || "";
      if (text.startsWith(REPORT_MARKER)) { reports.push({ text, runs }); continue; }
      const followed = route?.follows ? ownerOfRun.get(route.follows) : undefined;
      if (followed) {
        const request = requests.get(followed)!;
        request.corrections.push({ messageId, text, kind: route!.followKind ?? "continue", ...(route!.observedAt ? { at: route!.observedAt } : {}) });
        for (const item of runs) if (!request.runs.includes(item)) { request.runs.push(item); ownerOfRun.set(item.run.runId, followed); }
        continue;
      }
      // A run shared by several messages (a batch) belongs to the first message that carried it.
      const own = runs.filter(item => !ownerOfRun.has(item.run.runId) || ownerOfRun.get(item.run.runId) === messageId);
      requests.set(messageId, { messageId, corrections: [], runs: [...runs], reports: [] });
      for (const item of own) ownerOfRun.set(item.run.runId, messageId);
    }
    // An engine report carries no message reference, so a report restored from the conversation history has no
    // message ID. Its recorded text still names the delegating run; without it the request waits for a report forever.
    const reported = new Set(reports.flatMap(report => report.runs.map(item => item.run.runId)));
    for (const item of allRuns) {
      if (item.run.messageIds?.length || !item.run.request?.startsWith(REPORT_MARKER) || reported.has(item.run.runId)) continue;
      reported.add(item.run.runId);
      reports.push({ text: item.run.request, runs: [item] });
    }
    // An engine report continues the conductor run that delegated the reported work.
    let attached = true;
    while (attached && reports.length) {
      attached = false;
      for (const report of [...reports]) {
        const parent = reportParent(report.text);
        const owner = parent ? ownerOfRun.get(parent.runId) : undefined;
        if (!owner) continue;
        const request = requests.get(owner)!;
        for (const item of report.runs) { request.reports.push(item); ownerOfRun.set(item.run.runId, owner); }
        reports.splice(reports.indexOf(report), 1); attached = true;
      }
    }

    for (const request of requests.values()) {
      const route = routes.get(request.messageId);
      const conductorRuns = [...request.runs, ...request.reports].sort((a, b) => (runStartedAt(a.run.runId) ?? 0) - (runStartedAt(b.run.runId) ?? 0));
      const tasks = conductorRuns.flatMap(item => tasksByParent.get(JSON.stringify([item.run.agentId, item.run.runId])) ?? []);
      const runs: TrackedRun[] = [
        ...conductorRuns.map(item => ({ agentId: item.run.agentId, runId: item.run.runId, status: statusOf(item), kind: request.reports.includes(item) ? "report" as const : "conductor" as const })),
        ...tasks.flatMap(task => task.runs.map(run => ({ agentId: run.agentId, runId: run.runId, status: run.status, kind: run.role === "verification" ? "verification" as const : "work" as const })))
      ];
      const text = route?.request || request.runs[0]?.run.request || request.messageId;
      const lastCorrection = request.corrections.at(-1);
      const updated = latest(time(route?.observedAt), time(route?.checkedAt), ...request.corrections.map(item => time(item.at)),
        ...conductorRuns.map(item => latest(time(item.run.endedAt), runStartedAt(item.run.runId), item.run.final || item.restored ? undefined : time(item.observedAt))),
        ...tasks.map(task => task.updatedAt));
      const base = { id: JSON.stringify(["message", chat.chatId, request.messageId]), chatId: chat.chatId, chatTitle: chat.title,
        messageId: request.messageId, text, corrections: request.corrections, runs, tasks: tasks.length,
        agentId: conductorRuns.at(-1)?.run.agentId ?? route?.agentId,
        evidence: conductorRuns.some(item => !item.recovered) ? "observed" as const : conductorRuns.length ? "recovered" as const : "none" as const,
        ...(updated !== undefined ? { updatedAt: new Date(updated).toISOString() } : {}) };
      const acknowledged = Boolean(chat.acknowledged?.[request.messageId]);
      const state = preStart(stageOf(request, route, conductorRuns, tasks, acknowledged, lastCorrection), route,
        conductorRuns.at(-1) ? statusOf(conductorRuns.at(-1)!) : undefined, tasks.length, acknowledged);
      const threshold = state.stage === "not-started" ? NOT_STARTED_STALL_MS : ACTIVE_STALL_MS;
      const live = state.stage === "not-started" ? state.reason !== "no-run-recorded" : state.stage === "running" || state.stage === "waiting-internal";
      tracked.push({ ...base, ...state, stalled: live && updated !== undefined && now - updated > threshold });
    }
  }
  return tracked;
}

type StageState = { stage: RequestStage; next: NextActor; reason: RequestReason; detail?: string; decision?: { agentId: string; runId: string } };

/**
 * Interview and planning are recorded on the message (its workflow selection) or by the runtime run status. Until work
 * is delegated the request is in that phase: the conductor is preparing or organizing, or the Human answers or adds.
 */
function preStart(state: StageState, route: FlowRoute | undefined, latestStatus: string | undefined, tasks: number, acknowledged: boolean): StageState {
  if (latestStatus === "planning") return { stage: "planning", next: "conductor", reason: "planning-run" };
  const mode = route?.businessMode;
  if ((mode !== "interview" && mode !== "planning") || tasks) return state;
  // The Human closed the interview or planning phase while it waited on them.
  if (acknowledged) return state.stage === "needs-human-decision" || state.stage === "result-check" ? { stage: "completed", next: "none", reason: "confirmed" } : state;
  const stage: RequestStage = mode === "interview" ? "interviewing" : "planning";
  if (state.stage === "running" || (state.stage === "not-started" && (state.reason === "answer-pending-start" || state.reason === "correction-pending-start"))) {
    return { stage, next: "conductor", reason: mode === "interview" ? "interview-preparing" : "planning-organizing" };
  }
  if (state.stage === "needs-human-decision" || state.stage === "result-check") {
    return { ...state, stage, next: "user", reason: mode === "interview" ? "interview-answer" : "planning-input" };
  }
  return state;
}

/** A restored observation that no runtime read settled says nothing about the present. */
function statusOf(item: ChatRun): string {
  if (item.run.final || item.run.settled) return item.run.status;
  return item.restored ? "unknown" : item.run.status;
}

function stageOf(request: { corrections: TrackedCorrection[]; reports: ChatRun[] }, route: FlowRoute | undefined, conductorRuns: readonly ChatRun[],
  tasks: readonly TaskState[], acknowledged: boolean, lastCorrection: TrackedCorrection | undefined)
  : { stage: RequestStage; next: NextActor; reason: RequestReason; detail?: string; decision?: { agentId: string; runId: string } } {
  const latestRun = conductorRuns.at(-1);
  if (!latestRun) {
    if (route?.status === "failed") return { stage: "failed", next: "user", reason: "routing-failed", ...(route.explanation ? { detail: route.explanation } : {}) };
    if (route?.status === "cancelled") return { stage: "cancelled", next: "none", reason: "cancelled" };
    // The chosen session never took it: it failed there and waits nowhere until the Human sends it again.
    const failure = startFailed(route) ? route!.startFailure!.message || route!.sessionError : undefined;
    if (startFailed(route)) return { stage: "failed", next: "user", reason: "start-failed", ...(failure ? { detail: failure } : {}) };
    // The runtime was read and holds no run: this message never started and nothing will start it by itself.
    if (route?.runtimeCheck === "absent") return { stage: "not-started", next: "user", reason: "no-run-recorded" };
    if (route?.restored) return { stage: "unconfirmed", next: "unknown", reason: "insufficient-evidence" };
    const routing = route?.status === "waiting" || route?.status === "running";
    return { stage: "not-started", next: routing ? "router" : "conductor", reason: routing ? "routing" : "queued" };
  }
  // A correction or decision answer sent after the latest run started is not running yet.
  const correctionAt = time(lastCorrection?.at);
  const latestStart = runStartedAt(latestRun.run.runId);
  if (lastCorrection && correctionAt !== undefined && latestStart !== undefined && correctionAt > latestStart && TERMINAL.has(statusOf(latestRun))) {
    return { stage: "not-started", next: "conductor", reason: lastCorrection.kind === "answer" ? "answer-pending-start" : "correction-pending-start" };
  }
  const status = statusOf(latestRun);
  if (latestRun.run.final && latestRun.delivery === "pending") return { stage: "waiting-internal", next: "output",
    reason: latestRun.editorStatus === "running" && !latestRun.restored ? "output-processing" : "output-queued" };
  // The engine's report run continues this request after its delegated work ended.
  const isReport = request.reports.includes(latestRun);
  if (DECISION.has(status)) return { stage: "needs-human-decision", next: "user", reason: "decision",
    ...(latestRun.run.text ? { detail: latestRun.run.text } : {}), decision: { agentId: latestRun.run.agentId, runId: latestRun.run.runId } };
  const decisionTask = tasks.find(task => DECISION.has(task.status));
  if (decisionTask) {
    const run = decisionTask.runs.at(-1);
    return { stage: "needs-human-decision", next: "user", reason: "performer-decision", ...(run ? { decision: { agentId: run.agentId, runId: run.runId } } : {}) };
  }
  if (status === "unknown") return { stage: "unconfirmed", next: "unknown", reason: "insufficient-evidence" };
  if (!TERMINAL.has(status)) return { stage: "running", next: "conductor", reason: isReport ? "report-running" : "conductor-running" };
  if (status === "failed") return { stage: "failed", next: "user", reason: isReport ? "report-failed" : "run-failed", ...(latestRun.run.text ? { detail: latestRun.run.text } : {}) };
  if (status === "cancelled" || status === "skipped") return { stage: "cancelled", next: "none", reason: "cancelled" };
  // The latest conductor run completed. Delegated work still running or queued keeps the request waiting internally.
  if (tasks.some(task => ACTIVE_TASK.has(task.status))) return { stage: "waiting-internal", next: "performer", reason: "performer-running" };
  if (tasks.some(task => QUEUED_TASK.has(task.status) || !TERMINAL.has(task.status))) return { stage: "waiting-internal", next: "performer", reason: "performer-queued" };
  // Every task ended after the latest conductor run started: the conductor has not reported them yet.
  const tasksEnded = latest(...tasks.map(task => task.endedAt));
  if (tasks.length && tasksEnded !== undefined && latestStart !== undefined && tasksEnded > latestStart) {
    return { stage: "waiting-internal", next: "conductor", reason: "awaiting-report" };
  }
  if (acknowledged) return { stage: "completed", next: "none", reason: "confirmed" };
  return { stage: "result-check", next: "user", reason: tasks.length ? "result-reported" : "answer-delivered" };
}
