/** Control center (refactoring unit E10, protocol split): the control center tabs' messages and the records they show: settings home, documents tab, request cards, contracts and Archify previews. */
import { parseNotesMessage } from "./notes";
import type { ActivityDetails } from "./chat";
import { isRuntimeId } from "../../common/field-checks";
import type * as AgentRuntimeTypes from "../../common/types/agent-runtime";
import type * as DocsAuditTypes from "../../common/types/docs-audit";
import { parseDocsAuditSchedule } from "../../common/types/docs-audit";
import type { ExperienceAction } from "../../common/types/document-context";
import type * as DocumentContextTypes from "../../common/types/document-context";
import { parseExperienceInput } from "../../common/types/document-context";
import type * as GeneralSettingsTypes from "../../common/types/general-settings";
import { validGeneralSetting } from "../../common/types/general-settings";
import type { VariablesSection } from "./brokers";
import type { AccountUsage, ProviderAccountUsage } from "./composer-settings";
import type { ConductorOwnerMarks } from "./conductor";
import type * as NoteStoreTypes from "./notes";

export interface ContractEntry { id: string; version: string; title: string; href: string }

export interface ArchifyPreview {
  readonly title: string;
  readonly type: "architecture" | "sequence" | "erd";
  readonly svg: string;
  readonly styles: string;
  /** The pinned official interactive viewer, returned only when requested. */
  readonly html?: string;
}

// ---- Settings home (was protocol/control-home.ts) ----
/** One run of a current project session, read from runtime metadata only. */
export interface HomeRun {
  readonly agentId: string;
  readonly runId: string;
  readonly sessionId: string;
  readonly role: "main" | "work" | "verification";
  readonly status: string;
  readonly at: string;
  readonly latest: boolean;
  readonly active: boolean;
  readonly workflowId?: string;
  readonly taskId?: string;
}
export type ControlHomeMessage = { readonly type: "control.home.settings"; readonly section: "general" | "providers" };

export function parseControlHomeMessage(value: unknown): ControlHomeMessage | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (v.type === "control.home.settings" && (v.section === "general" || v.section === "providers")) return { type: v.type, section: v.section };
  return undefined;
}

// ---- Documents tab (was protocol/documents.ts) ----
/** The document viewer's records, shared by the host's document library and the control center's messages (unit E10). */
/** Where a document lives: the project checkout, the bound Agent Factory plugin, or an agent CLI's installed skills. */
export const DOCUMENT_SOURCES = ["project", "plugin", "codex", "claude", "antigravity", "agents"] as const;
export type DocumentSource = typeof DOCUMENT_SOURCES[number];
/** One Document package, standalone Markdown file, or artifact of any file type. */
export interface DocumentEntry {
  readonly source: DocumentSource;
  /** Path below the source root with "/" separators, e.g. "docs/skills/design-main-chat/SKILL.md". */
  readonly path: string;
  readonly title: string;
  readonly description?: string;
  /** The package's other Markdown files, relative to the source root. */
  readonly files: readonly string[];
  /** The latest modification time (epoch ms) of the entry's Markdown files. */
  readonly modified?: number;
  /** A record (a lesson or a history document): listed newest first with its date, outside the recent documents. */
  readonly record?: true;
}
/**
 * One root folder of the viewer. Global groups are one per skill source; project groups are the top-level folders of
 * docs/ (loose files under docs/ form the "docs" group).
 */
export interface DocumentGroup {
  readonly id: string;
  readonly scope: "global" | "project";
  readonly source: DocumentSource;
  /** The group's folder below its source root; the viewer shows entry paths as a folder tree under it. */
  readonly base: string;
  readonly entries: readonly DocumentEntry[];
}
export interface DocumentText {
  readonly source: DocumentSource;
  readonly path: string;
  readonly text: string;
  /** A package's metadata.yaml beside its SKILL.md, shown with the front matter as the document's metadata. */
  readonly metadata?: string;
  /** A linked image as a data URI; the text is then empty. */
  readonly image?: string;
}

// ---- Request cards (was protocol/request-tracking.ts) ----
/**
 * Request tracking messages shared by the chat and the conductor screen. They read, navigate and record the Human's
 * confirmation of a delivered result; none of them sends, starts, resumes, approves or cancels a run.
 */
export type RequestTrackingMessage =
  /** A chat asks for its tracked requests (on load and on a manual refresh). */
  | { readonly type: "requests.request" }
  /** The Human confirmed the delivered result of this request. */
  | { readonly type: "requests.acknowledge"; readonly chatId: string; readonly messageId: string }
  /** The target chat reports whether the original message could be shown. */
  | { readonly type: "requests.reveal.result"; readonly chatId: string; readonly messageId: string; readonly found: boolean }
  /** Show this request's original message (or its decision) in its chat. */
  | { readonly type: "requests.reveal"; readonly chatId: string; readonly messageId: string; readonly runIds: readonly string[]; readonly focus?: "decision";
      /** A helper the request's owner started: the chat unfolds that helper's line after showing the message. */
      readonly helper?: string };

const id = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 256 && !value.includes("\0");

export function parseRequestTrackingMessage(value: unknown): RequestTrackingMessage | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (v.type === "requests.request") return Object.keys(v).length === 1 ? { type: "requests.request" } : undefined;
  if (v.type === "requests.acknowledge") {
    return id(v.chatId) && id(v.messageId) && Object.keys(v).length === 3 ? { type: v.type, chatId: v.chatId, messageId: v.messageId } : undefined;
  }
  if (v.type === "requests.reveal.result") {
    return id(v.chatId) && id(v.messageId) && typeof v.found === "boolean" && Object.keys(v).length === 4
      ? { type: v.type, chatId: v.chatId, messageId: v.messageId, found: v.found } : undefined;
  }
  if (v.type === "requests.reveal") {
    if (!id(v.chatId) || !id(v.messageId) || !Array.isArray(v.runIds) || v.runIds.length > 50 || !v.runIds.every(id)) return undefined;
    if (v.focus !== undefined && v.focus !== "decision") return undefined;
    if (v.helper !== undefined && !id(v.helper)) return undefined;
    return { type: v.type, chatId: v.chatId, messageId: v.messageId, runIds: [...v.runIds as string[]], ...(v.focus ? { focus: v.focus } : {}),
      ...(v.helper ? { helper: v.helper as string } : {}) };
  }
  return undefined;
}

// The request cards' records (refactoring unit E10): the host's projection (modules/control-center/request-ledger.ts) fills them
// and the chat and the conductor screen show them. Whether a request stalled is the plugin's verdict (K31).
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
  /** The plugin found it stalled (`conductor_queue.py requests`, unit P10, K31): not started or without progress too long. */
  readonly stalled: boolean;
  /** How the run link is known: observed by the chat, recovered from runtime message references, or not at all. */
  readonly evidence: "observed" | "recovered" | "none";
}

export type TokenField = "inputTokens" | "cachedInputTokens" | "outputTokens" | "reasoningOutputTokens";

export type TokenCounters = Record<TokenField, number | null>;

export interface MeasurementAttempt {
  attempt: number; tokens: TokenCounters; model?: string; provider?: string; promptVersion?: string;
  metrics: Record<string, number | null>;
}

export interface RunMeasurement {
  provider?: string; model?: string; promptVersions: string[]; tokens: TokenCounters;
  partial: Record<TokenField, boolean>; attempts: MeasurementAttempt[]; retries: number | null;
  checksRun?: boolean; verification?: "pass" | "fail"; metrics: Record<string, number | null>;
}

export interface LogRun {
  measurement?: RunMeasurement;
  agentId: string; runId: string; role?: string; status?: string; title?: string;
  /** The helper's work profile (work, workLight, explore, scribe, designer) as its run state records it. */
  profile?: string;
  /** Source excerpts for the dashboard; complete documents remain available through exact run links. */
  summary?: string; issue?: string; resultAvailable?: boolean; finishedAt?: string;
  workflowId?: string; taskId?: string; parentAgentId?: string; parentRunId?: string; at?: string;
}

export interface LogIssue { agentId?: string; runId?: string; source: string; status: "missing" | "error" | "pending"; error?: string }

/** Step category shown to people and exported to AI readers; `raw` marks low-level records hidden by default. */
export type LogKind = "request" | "lifecycle" | "message" | "reasoning" | "tool" | "file" | "usage" | "result" | "error" | "record" | "wire";

export interface LogTokens { input?: number; output?: number; cached?: number; context?: number; window?: number }

export interface LogRow extends LogRun {
  id: string; source: string; line: number; at?: string; timeKind?: "recorded" | "file-modified" | "run-start"; event: string; severity: string; body: string;
  kind?: LogKind; summary?: string; durationMs?: number; tokens?: LogTokens; raw?: boolean;
}

export interface UsageResource { name: string; kind: "skill" | "document"; action: "read" | "invoke"; count: number }

export interface UsageRunAnalysis {
  agentId: string; runId: string; resources: UsageResource[]; resourceState: "observed" | "partial" | "missing";
  question?: { id: string; category: string }; questionState?: "observed" | "missing";
}

export interface LogCatalog { runs: LogRun[]; issues: LogIssue[]; analysis?: UsageRunAnalysis[] }

export interface LogPage { rows: LogRow[]; issues: LogIssue[]; /** Absent for the whole-project view, which reads newest runs only as far as the page needs. */ total?: number; next?: number }

export interface RunLogQuery {
  agentId?: string; runId?: string; workflowId?: string; taskId?: string;
  /** Dashboard scope: provider/model identity and an inclusive/exclusive run-start window. Empty identity means unrecorded. */
  provider?: string; providers?: readonly string[]; model?: string; runFrom?: string; runTo?: string;
  /** A chat message reference or a run ID: that request's run and every performer run it started. */
  request?: string;
  search?: string; event?: string; errorsOnly?: boolean; from?: string; to?: string; offset?: number;
  /** Include low-level records (wire messages, stream fragments, mirrored trace events, snapshots). */
  raw?: boolean;
  /** Return every matching row in one page, for export. */
  all?: boolean;
}

/** One task brief (short-term contract) of this project, read from its loop state in any conversation. */
export interface ProjectTaskEntry {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
  readonly mainAgentId?: string;
  /** The long-term contract this brief executes, when it was bound to one. */
  readonly contract?: { readonly id: string; readonly version?: number };
  readonly loopId?: string;
  readonly workAgentId?: string;
  readonly phase?: string;
  /** "human" when the Human sent this request from the control center; absent for Main dispatch. */
  readonly requestedBy?: "human";
  /** The loop's latest Work run: the only run a running-task addition may target. */
  readonly latestWorkRunId?: string;
  /** Provider handoffs recorded in this loop, oldest first; the earlier session stays read-only. */
  readonly handoffs?: readonly ProjectTaskHandoff[];
  readonly tasks: readonly ProjectTaskDetail[];
}

/** One recorded provider handoff (loop.py handoff); authorization details stay in the loop record. */
export interface ProjectTaskHandoff {
  readonly id: string;
  readonly taskId?: string;
  readonly fromAgentId: string;
  readonly toAgentId: string;
  readonly fromProvider?: string;
  readonly toProvider?: string;
  readonly fromModel?: string;
  readonly toModel?: string;
  readonly reason?: string;
  readonly actor?: string;
  readonly createdAt?: string;
  readonly toRunId?: string;
}

/** One command delivered (or waiting) for a worker, from the loop's managed records only. */
export interface ProjectTaskCommand {
  readonly kind: "request" | "addition" | "revision";
  readonly number?: number;
  readonly baseRevision?: number;
  readonly text: string;
  /** Known sender only: human (recorded actor or control center request) or main (Main's dispatch). */
  readonly sender?: "human" | "main" | "ai";
  readonly at?: string;
  /** queued: accepted, waiting for the next safe Work turn; delivered: sent with runId; undelivered: the task ended first. */
  readonly status: "queued" | "delivered" | "undelivered";
  readonly runId?: string;
}

export interface ProjectTaskDetail {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly completionCriteria?: string;
  readonly userRevisionCount?: number;
  readonly workStatus?: string;
  readonly workAgentId?: string;
  readonly verificationAgentId?: string;
  readonly integration?: readonly { readonly repository: string; readonly phase?: string; readonly mergeCommit?: string }[];
  readonly verificationDisposition?: "not-requested" | "human-skipped";
  readonly verificationStatus?: string;
  readonly allocation?: Readonly<Record<string, unknown>>;
  readonly runs?: readonly ProjectTaskRun[];
  readonly commands?: readonly ProjectTaskCommand[];
}

/** One task reference of the plugin's team roster (loop.py team-roster): what a worker holds now, waits for or failed. */
export interface TeamTaskRef { readonly workflowId?: string; readonly taskId?: string; readonly title?: string; readonly state?: string; readonly latestRunId?: string; readonly parentAgentId?: string }

/** Why a worker is held: a running/queued task, a decision it waits for, or a failed loop. Recorded fields only. */
export interface TeamHold { readonly kind: string; readonly source?: string; readonly runStatus?: string; readonly loopStatus?: string; readonly phase?: string; readonly position?: string; readonly workflowId?: string; readonly taskId?: string; readonly runId?: string }

/** One session-view activity entry without its output, diff or reasoning summary (those stay in the session). */
export type TeamActivity = {
  readonly category: "command" | "file" | "tool";
  readonly phase: "started" | "completed" | "failed";
  readonly text: string;
  readonly title?: string;
} & Omit<ActivityDetails, "summary" | "error">;

export interface TeamRunRef { readonly runId: string; readonly role?: string; readonly status?: string; readonly model?: string; readonly provider?: string; readonly trigger?: string;
  readonly reasoningEffort?: string;
  readonly requestRevision?: number; readonly userRevisionNumber?: number; readonly attempt?: number;
  readonly workflowId?: string; readonly taskId?: string; readonly startedAt?: string; readonly updatedAt?: string; readonly finishedAt?: string;
  /** Localizable phase from this exact running child run's recorded provider events. */
  readonly progressKey?: string;
  /** The latest timeline action of this exact running run, as the session view would show it; never inferred. */
  readonly liveActivity?: TeamActivity;
  /** present | missing | pending, as the plugin reports; never inferred. */
  readonly report?: string; readonly receipt?: string }

/** A compact projection of one team-roster worker; the model is the recorded one (absent means unknown). */
export interface TeamWorker {
  readonly agentId: string; readonly role?: string; readonly workProfile?: string; readonly provider?: string; readonly model?: string; readonly lastModel?: string;
  readonly availability: string;
  readonly current: readonly TeamTaskRef[]; readonly queued: readonly TeamTaskRef[]; readonly failed: readonly TeamTaskRef[];
  readonly holds: readonly TeamHold[]; readonly latestRun?: TeamRunRef; readonly taskCounts: Readonly<Record<string, number>>; readonly runCount: number;
}

/** The team roster as the Control Center consumes it, or why it is not available (an installed plugin without the command). */
export type TeamRoster =
  | { readonly status: "ok"; readonly workers: readonly TeamWorker[] }
  | { readonly status: "unsupported" }
  | { readonly status: "error"; readonly error: string };

/** One conductor's team room (messages.py rooms): its lead agent ID, entry count and latest activity. */
export interface TeamRoomSummary {
  readonly room: string; readonly entries: number; readonly lastAt?: string;
  /** The newest entry's sender (agent id, or "human"/"runtime") and the start of its text. */
  readonly lastFrom?: string; readonly lastText?: string;
  /** The newest entry's form (a post, claim, change notice, release, conflict or signal). */
  readonly lastKind?: string;
  /** The lead's chat name in this window (its session label, else the chat title), when the host knows it. */
  readonly label?: string;
  /** project: the working conductors' room; session: a conductor and the performers it dispatched. */
  readonly kind?: "project" | "session";
}

/** Who a room participant is, for naming it in a conversation. */
export interface TeamMemberProfile { readonly role?: string; readonly workProfile?: string; readonly provider?: string; readonly model?: string }

/** A room entry: a post, a direct message kept in the room, or a project room form (claim, release, change notice or runtime conflict). */
export type TeamRoomEntryKind = "room-post" | "room-direct" | "claim" | "release" | "change" | "conflict";

export interface TeamRoomEntry {
  readonly id: string; readonly kind: TeamRoomEntryKind; readonly text: string; readonly createdAt?: string;
  readonly from: { readonly agentId?: string; readonly role?: string; readonly provider?: string; readonly actor?: string };
  readonly to?: string; readonly mentions?: readonly string[]; readonly replyTo?: string;
  readonly paths?: readonly string[]; readonly claimIds?: readonly string[]; readonly sessions?: readonly string[];
}

/** One working conductor on the project room's status board, read from the records. */
export interface TeamStatusRow {
  readonly conductor: string; readonly active: boolean;
  readonly lastActivity?: string; readonly performers: number; readonly working: readonly string[];
  readonly claims: readonly { readonly id: string; readonly paths: readonly string[]; readonly text: string; readonly createdAt?: string }[];
}

/** One worker's full history (loop.py team-history): every task and every run with its trigger and document state. */
export interface TeamHistoryTask { readonly workflowId?: string; readonly taskId?: string; readonly title?: string; readonly state?: string; readonly lastActivityAt?: string; readonly userRevisionCount?: number; readonly runs: readonly TeamRunRef[] }

/** Read-only baseline and separate delta forms for one exact recorded execution. */
export interface RequestView {
  readonly agentId: string; readonly runId: string; readonly workflowId?: string; readonly taskId?: string; readonly title: string;
  /** An exact recorded internal envelope, not a new user-authored work request. */
  readonly backgroundContinuation?: boolean;
  readonly fields: { readonly goal: string; readonly scope: string; readonly completion: string; readonly references: string; readonly other?: string };
  readonly changes: readonly {
    readonly text: string; readonly number?: number; readonly baseRevision?: number; readonly at?: string; readonly status?: string;
    readonly id?: string; readonly kind?: "revision" | "addition"; readonly runId?: string; readonly requestRevision?: number;
    readonly fields?: { readonly content: string; readonly reason: string; readonly impact: string; readonly completion: string };
  }[];
  readonly original: string; readonly metadata: string;
  /** A Main request as the Human wrote it: the original without recorded guidance; empty for a background report. */
  readonly humanText?: string;
}

export type TeamHistory =
  | { readonly status: "ok"; readonly agentId: string; readonly tasks: readonly TeamHistoryTask[] }
  | { readonly status: "unsupported"; readonly agentId: string }
  | { readonly status: "error"; readonly agentId: string; readonly error: string };

export interface ProjectTaskRun {
  readonly agentId: string;
  readonly runId: string;
  /** Recorded execution session, never inferred from the worker's current session. */
  readonly sessionId?: string;
  /** The instruction captured for this exact attempt, independent of later task revisions. */
  readonly instruction?: string;
  readonly humanRequest?: { readonly agentId: string; readonly runId: string; readonly text: string };
  readonly role: "work" | "verification";
  readonly status: string;
  readonly model?: string;
  readonly reasoningEffort?: string;
  /** Provider that executed the run (claude, codex, agy); identifies a run whose model is the provider default. */
  readonly provider?: string;
  readonly workProfile?: string;
  readonly parentRunId?: string;
  /** Delivered follow-up messages that requested this attempt, overriding the original parent query. */
  readonly sourceMessageIds?: readonly string[];
  readonly acceptedAt?: string;
  readonly startedAt?: string;
  readonly finishedAt?: string;
  readonly updatedAt?: string;
  readonly attempt?: number;
  readonly receipt?: { readonly outcome: string; readonly checksRun?: boolean; readonly checks?: string; readonly changedPaths?: readonly string[] };
  readonly verification?: {
    readonly decision: "pass" | "fail";
    readonly verifiedWorkRunId: string;
    readonly findings: readonly { readonly id: string; readonly path: string; readonly location: string; readonly problem: string; readonly evidence: string; readonly correction: string }[];
  };
  /** highlight: the report's stated outcome (value, count, remaining problem) picked by rule; absent when none is stated. */
  readonly result?: { readonly availability: "recorded" | "missing" | "error"; readonly summary?: string; readonly highlight?: string; readonly error?: string };
  /** Whether this run's request.md (the work request it received) exists; opened by its exact agent/run. */
  readonly request?: { readonly availability: "recorded" | "missing" };
  readonly usage?: Readonly<Record<string, number | null>>;
  readonly context?: Readonly<Record<string, string | number | boolean | null>>;
  readonly handoff?: { readonly slot?: string; readonly epoch?: number };
  readonly errorCode?: string;
}

export type ToolRole = "main" | "work" | "explore" | "verification";

export type ToolEffect = "read" | "records" | "project";

/** One entry of the plugin's tool catalog as the tools screen shows it. */
export interface ToolCatalogEntry {
  readonly name: string;
  readonly script: string;
  readonly command?: string;
  readonly description: string;
  readonly roles: readonly ToolRole[];
  readonly effect: ToolEffect;
  readonly arguments: readonly { readonly name: string; readonly kind: string; readonly required: boolean; readonly description?: string }[];
}

/** The provider, model and time window a logs or usage request narrows to; undefined when a field is malformed. */
export function logUsageScope(raw: Record<string, unknown>): Pick<RunLogQuery, "provider" | "providers" | "model" | "runFrom" | "runTo"> | undefined {
  const result: Pick<RunLogQuery, "provider" | "providers" | "model" | "runFrom" | "runTo"> = {};
  if (raw.providers !== undefined) {
    if (raw.provider !== undefined || !Array.isArray(raw.providers) || raw.providers.some(value => typeof value !== "string" || value.length > 4096 || value.includes("\0"))) return undefined;
    result.providers = [...new Set(raw.providers as string[])];
  }
  for (const key of ["provider", "model", "runFrom", "runTo"] as const) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== "string" || raw[key].length > 4096 || raw[key].includes("\0")) return undefined;
    if ((key === "runFrom" || key === "runTo") && !Number.isFinite(Date.parse(raw[key]))) return undefined;
    result[key] = raw[key];
  }
  if (result.runFrom && result.runTo && Date.parse(result.runFrom) >= Date.parse(result.runTo)) return undefined;
  return result;
}

/** The control-center messages the webview sends; one part of `ClientMessage` (protocol/messages.ts). */
export type ControlCenterClientMessage =
  | { readonly type: "control.logs.open"; readonly agentId?: string; readonly runId?: string; readonly workflowId?: string; readonly taskId?: string;
      readonly provider?: string; readonly providers?: readonly string[]; readonly model?: string; readonly runFrom?: string; readonly runTo?: string }
  /** `secrets` opens the separate Variables window, not a control-center screen; `section` picks its tab. */
  | { readonly type: "control.view.open"; readonly view: "home" | "performers" | "dashboard" | "flow" | "logs" | "docs" | "notes" | "connections" | "secrets"; readonly section?: VariablesSection }
  | { readonly type: "control.tabs.order"; readonly order: readonly string[] }
  /** Project-scoped conductor session folding; display data only. */
  | { readonly type: "control.flow.sessionLimit"; readonly count: number }
  | { readonly type: "control.flow.collapsed"; readonly ids: readonly string[] }
  | { readonly type: "experience.request"; readonly requestId: number; readonly action: DocumentContextTypes.ExperienceAction | "use"; readonly input: DocumentContextTypes.ExperienceInput }
  /** `reconcile` backs up changed host copies, then rebuilds every managed host from docs/skills under the same plan. */
  | { readonly type: "docs.sync.request"; readonly requestId: number; readonly planId: string; readonly reconcile?: true }
  | { readonly type: "docs.tree.state"; readonly expanded: readonly string[]; readonly collapsed: readonly string[]; readonly scope: "global" | "project" }
  | { readonly type: "docs.list.request"; readonly requestId: number; readonly language?: "ko" | "en" }
  | { readonly type: "tools.request"; readonly requestId: number }
  | { readonly type: "docs.read.request" | "docs.diagram.request"; readonly requestId: number; readonly language?: "ko" | "en"; readonly source: DocumentSource; readonly path: string }
  | { readonly type: "docs.open"; readonly source: DocumentSource; readonly path: string }
  | { readonly type: "usage.account.request"; readonly requestId: number; readonly force?: boolean }
  | { readonly type: "logs.runs.request"; readonly requestId: number }
  | { readonly type: "logs.read.request"; readonly requestId: number; readonly query: RunLogQuery }
  | { readonly type: "control.center.open"; readonly workflowId?: string; readonly taskId?: string; readonly view?: "notes" | "flow"; readonly messageId?: string; readonly draft?: NoteStoreTypes.NoteDraft }
  /** Read-only supervision verdicts of unfinished loops (operation_records.py supervise --dry-run). */
  | { readonly type: "supervision.request" }
  /** One worker's team history; requestId lets the view drop a reply that arrives after a newer request. */
  | { readonly type: "team.history.request"; readonly agentId: string; readonly requestId: number }
  /** Open one exact run's request, result or receipt from the team history. */
  | { readonly type: "team.run.open"; readonly agentId: string; readonly runId: string; readonly document: "request" | "result" | "receipt"; readonly raw?: true }
  /** The full result text of one run, read for display (answered with the same type, `text` or `error`). */
  | { readonly type: "team.run.result"; readonly agentId: string; readonly runId: string }
  /** One team room's entries, read for display (answered with `team.room.result`). */
  | { readonly type: "team.room.request"; readonly room: string }
  /** Detected models a provider handoff may target. */
  | { readonly type: "handoff.models.request" }
  | { readonly type: "worktree.create"; readonly repository: string; readonly name: string; readonly base: string }
  | { readonly type: "worktree.merge" | "worktree.refresh" | "worktree.repositories" }
  /** Without agentId the project's value; with it, that owner session's own value in a conductor chat (Human 2026-11-12). */
  | { readonly type: "workIsolation.set"; readonly value: boolean; readonly agentId?: string }
  | { readonly type: "general.set"; readonly key: keyof GeneralSettingsTypes.GeneralSettings; readonly value: GeneralSettingsTypes.GeneralSettings[keyof GeneralSettingsTypes.GeneralSettings] }
  | ({ readonly type: "docsAudit.set" } & DocsAuditTypes.DocsAuditSchedule)
  | { readonly type: "docsAudit.started"; readonly messageId?: string };

/** The control-center messages the host sends; one part of `HostMessage` (protocol/messages.ts). */
export type ControlCenterHostMessage =
  | { readonly type: "control.docs.open"; readonly source: DocumentSource; readonly path: string }
  | { readonly type: "control.notes.select"; readonly scope: NoteStoreTypes.NoteScope; readonly id: string }
  | { readonly type: "usage.account.report"; readonly requestId: number; readonly accounts: readonly ProviderAccountUsage[]; readonly refreshing?: boolean }
  | { readonly type: "control.logs.selection"; readonly selection: RunLogQuery }
  | { readonly type: "tools.catalog"; readonly requestId: number; readonly tools?: readonly ToolCatalogEntry[]; readonly error?: string }
  | { readonly type: "docs.list"; readonly requestId: number; readonly groups?: readonly DocumentGroup[]; readonly error?: string }
  | { readonly type: "docs.read"; readonly requestId: number; readonly source: DocumentSource; readonly path: string; readonly text?: string; readonly metadata?: string; readonly image?: string; readonly revision?: string; readonly evidenceError?: string; readonly error?: string }
  | { readonly type: "docs.diagram"; readonly requestId: number; readonly source: DocumentSource; readonly path: string; readonly diagram?: ArchifyPreview; readonly error?: string }
  /** A watched Document folder changed; the viewer reloads its list and open document. */
  | { readonly type: "docs.changed" }
  | { readonly type: "docs.sync.result"; readonly requestId: number; readonly data?: Record<string, unknown>; readonly error?: string }
  | { readonly type: "logs.runs"; readonly requestId: number; readonly runs?: readonly LogRun[]; readonly issues?: readonly LogIssue[]; readonly error?: string }
  | { readonly type: "logs.page"; readonly requestId: number; readonly rows?: readonly LogRow[]; readonly issues?: readonly LogIssue[]; readonly total?: number; readonly next?: number; readonly error?: string }
  | { readonly type: "experience.result"; readonly requestId: number; readonly action: DocumentContextTypes.ExperienceAction | "use"; readonly data?: Record<string, unknown>; readonly error?: string }
  | { readonly type: "usage.accounts"; readonly accounts: Readonly<Record<string, AccountUsage>> }
  | { readonly type: "team.rooms"; readonly rooms: readonly TeamRoomSummary[]; readonly error?: string }
  | { readonly type: "team.room.result"; readonly room: string; readonly members?: readonly string[]; readonly entries?: readonly TeamRoomEntry[]; readonly profiles?: Readonly<Record<string, TeamMemberProfile>>; readonly unreadable?: number; readonly status?: readonly TeamStatusRow[]; readonly error?: string }
  /** Sent only to the settings home of the Agent Factory source workspace; its developer tab stays hidden otherwise. */
  | { readonly type: "developer.tools"; readonly running: boolean }
  | { readonly type: "developer.apply.progress"; readonly stage: "package" | "plugin" | "install" }
  | { readonly type: "developer.apply.result"; readonly error?: string }
  | { readonly type: "worktree.created"; readonly error?: string; readonly created?: boolean }
  | { readonly type: "worktree.repositories"; readonly repositories: readonly AgentRuntimeTypes.WorktreeRepository[] }
  | { readonly type: "worktree.updated"; readonly value?: AgentRuntimeTypes.ConversationWorktree; readonly busy?: boolean; readonly supported?: boolean }
  | { readonly type: "control.notes.open"; readonly draft?: NoteStoreTypes.NoteDraft; readonly chatTitle?: string }
  | { readonly type: "workIsolation.updated"; readonly value: boolean; readonly agentId?: string }
  | { readonly type: "general.updated"; readonly settings: GeneralSettingsTypes.GeneralSettings; readonly error?: string }
  | ({ readonly type: "docsAudit.updated" } & DocsAuditTypes.DocsAuditSchedule)
  | { readonly type: "docsAudit.due"; readonly requests?: Readonly<Record<string, string>> /* the plugin's text by language, K26 */ }
  /** Each open conductor chat's primary session, the owners another owner called and the owners' reservations, for the owner window. */
  | { readonly type: "control.flow.owners"; readonly chats: readonly ConductorOwnerMarks[] }
  | { readonly type: "control.flow.selection"; readonly chatId: string; readonly messageId?: string };

/** Validates one control-center message (`parseClientMessage` has already checked its type name). */
export function parseControlCenterMessage(value: Record<string, unknown>): ControlCenterClientMessage | undefined {
  switch (value.type) {
  case "worktree.create":
    if (![value.repository, value.name, value.base].every(v => typeof v === "string")) return undefined;
    if (![value.repository, value.name, value.base].every(v => (v as string).trim())) return undefined;
    return { type: value.type, repository: value.repository as string, name: value.name as string, base: value.base as string };
  case "workIsolation.set":
    if (typeof value.value !== "boolean" || (value.agentId !== undefined && !isRuntimeId(value.agentId))) return undefined;
    return { type: "workIsolation.set", value: value.value, ...(value.agentId !== undefined ? { agentId: value.agentId } : {}) };
  case "general.set":
    return validGeneralSetting(value.key, value.value) ? { type: "general.set", key: value.key, value: value.value as GeneralSettingsTypes.GeneralSettings[keyof GeneralSettingsTypes.GeneralSettings] } : undefined;
  case "docsAudit.set": {
    const schedule = parseDocsAuditSchedule(value);
    return schedule ? { type: "docsAudit.set", ...schedule } : undefined;
  }
  case "docsAudit.started":
    if (value.messageId !== undefined && (typeof value.messageId !== "string" || !value.messageId || value.messageId.length > 256)) return undefined;
    return { type: "docsAudit.started", ...(typeof value.messageId === "string" ? { messageId: value.messageId } : {}) };
  case "control.view.open": {
    if (!["home", "performers", "dashboard", "flow", "logs", "docs", "notes", "connections", "secrets"].includes(value.view as string)) return undefined;
    const view = value.view as "home" | "performers" | "dashboard" | "flow" | "logs" | "docs" | "notes" | "connections" | "secrets";
    // Only the Variables window (view "secrets") has tabs to choose; without one it opens the tab last viewed.
    if (value.section === undefined) return { type: value.type, view };
    return view === "secrets" && (value.section === "shortcuts" || value.section === "secrets") ? { type: value.type, view, section: value.section } : undefined;
  }
  case "control.flow.sessionLimit":
    return Number.isSafeInteger(value.count) && Number(value.count) > 0 ? { type: value.type, count: value.count as number } : undefined;
  case "control.flow.collapsed":
    return Array.isArray(value.ids) && value.ids.every(id => typeof id === "string" && id.length > 0 && id.length <= 4096 && !id.includes("\0")) && new Set(value.ids).size === value.ids.length
      ? { type: value.type, ids: [...value.ids] } : undefined;
  case "docs.sync.request":
    return Object.keys(value).every(key => ["type", "requestId", "planId", "reconcile"].includes(key)) &&
      Number.isSafeInteger(value.requestId) && Number(value.requestId) >= 0 &&
      typeof value.planId === "string" && /^[a-f0-9]{64}$/.test(value.planId) &&
      (value.reconcile === undefined || value.reconcile === true)
      ? { type: value.type, requestId: value.requestId as number, planId: value.planId, ...(value.reconcile ? { reconcile: true as const } : {}) } : undefined;
  case "experience.request": {
    if (!Number.isSafeInteger(value.requestId) || Number(value.requestId) < 0 ||
        !["runs", "lessons", "read", "select", "use", "sync-status"].includes(String(value.action))) return undefined;
    const action = value.action as ExperienceAction | "use";
    const input = parseExperienceInput(action, value.input);
    return input ? { type: "experience.request", requestId: value.requestId as number, action, input } : undefined;
  }
  case "docs.tree.state": {
    const keys = (items: unknown): items is string[] => Array.isArray(items) && items.every(id => typeof id === "string" && id.length > 0 && id.length <= 4096 && !id.includes("\0")) && new Set(items).size === items.length;
    return keys(value.expanded) && keys(value.collapsed) && !value.expanded.some(id => (value.collapsed as string[]).includes(id)) && (value.scope === "global" || value.scope === "project")
      ? { type: value.type, expanded: [...value.expanded], collapsed: [...value.collapsed], scope: value.scope } : undefined;
  }
  case "control.tabs.order": {
    const ids = ["performers", "dashboard", "flow", "logs", "docs", "notes"];
    return Array.isArray(value.order) && value.order.length === ids.length && new Set(value.order).size === ids.length && value.order.every(id => ids.includes(id))
      ? { type: value.type, order: [...value.order] } : undefined;
  }
  case "control.logs.open": {
    const ids: { agentId?: string; runId?: string; workflowId?: string; taskId?: string } = {};
    for (const key of ["agentId", "runId", "workflowId", "taskId"] as const) {
      if (value[key] !== undefined) { if (!isRuntimeId(value[key])) return undefined; ids[key] = value[key] as string; }
    }
    if (ids.runId && !ids.agentId || ids.taskId && !ids.workflowId) return undefined;
    const scope = logUsageScope(value);
    return scope ? { type: value.type, ...ids, ...scope } : undefined;
  }
  case "usage.account.request":
    if (!Number.isSafeInteger(value.requestId) || Number(value.requestId) < 0 || (value.force !== undefined && typeof value.force !== "boolean")) return undefined;
    return { type: value.type, requestId: Number(value.requestId), ...(value.force === true ? { force: true } : {}) };
  case "tools.request":
    return Number.isSafeInteger(value.requestId) && Number(value.requestId) >= 0 ? { type: value.type, requestId: Number(value.requestId) } : undefined;
  case "docs.list.request":
    if (!Number.isSafeInteger(value.requestId) || Number(value.requestId) < 0 || (value.language !== undefined && value.language !== "ko" && value.language !== "en")) return undefined;
    return { type: value.type, requestId: Number(value.requestId), ...(value.language ? { language: value.language } : {}) };
  case "logs.runs.request":
    if (!Number.isSafeInteger(value.requestId) || Number(value.requestId) < 0) return undefined;
    return { type: value.type, requestId: Number(value.requestId) };
  case "logs.read.request": {
    if (!Number.isSafeInteger(value.requestId) || Number(value.requestId) < 0 || !value.query || typeof value.query !== "object" || Array.isArray(value.query)) return undefined;
    const raw = value.query as Record<string, unknown>;
    const query: RunLogQuery = {};
    const scope = logUsageScope(raw);
    if (!scope) return undefined;
    Object.assign(query, scope);
    for (const key of ["agentId", "runId", "workflowId", "taskId", "request"] as const) {
      if (raw[key] !== undefined) { if (!isRuntimeId(raw[key])) return undefined; query[key] = raw[key] as string; }
    }
    if (query.runId && !query.agentId || query.taskId && !query.workflowId) return undefined;
    for (const key of ["search", "event", "from", "to"] as const) {
      if (raw[key] !== undefined) {
        if (typeof raw[key] !== "string" || raw[key].length > 4096) return undefined;
        if ((key === "from" || key === "to") && !Number.isFinite(Date.parse(raw[key]))) return undefined;
        query[key] = raw[key];
      }
    }
    if (query.from && query.to && Date.parse(query.from) > Date.parse(query.to)) return undefined;
    for (const key of ["errorsOnly", "raw", "all"] as const) {
      if (raw[key] !== undefined) { if (typeof raw[key] !== "boolean") return undefined; query[key] = raw[key]; }
    }
    if (raw.offset !== undefined) { if (!Number.isSafeInteger(raw.offset) || Number(raw.offset) < 0) return undefined; query.offset = Number(raw.offset); }
    return { type: value.type, requestId: Number(value.requestId), query };
  }
  case "control.center.open":
    if (value.view === "flow") {
      if (value.workflowId !== undefined || value.taskId !== undefined || value.draft !== undefined) return undefined;
      if (value.messageId !== undefined && (typeof value.messageId !== "string" || !value.messageId.trim() || value.messageId.length > 256)) return undefined;
      return { type: value.type, view: "flow", ...(value.messageId === undefined ? {} : { messageId: value.messageId as string }) };
    }
    if (value.view === "notes") {
      if (value.workflowId !== undefined || value.taskId !== undefined) return undefined;
      if (value.draft === undefined) return { type: value.type, view: "notes" };
      const draft = value.draft as Record<string, unknown> | null;
      const parsed = draft && parseNotesMessage({ type: "notes.save", scope: draft.scope, note: draft });
      return parsed?.type === "notes.save" ? { type: value.type, view: "notes", draft: { ...parsed.note, scope: parsed.scope } } : undefined;
    }
    if (value.view !== undefined || value.draft !== undefined) return undefined;
    if (value.workflowId === undefined && value.taskId === undefined) return { type: value.type };
    if (typeof value.workflowId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.workflowId)
        || typeof value.taskId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.taskId)) return undefined;
    return { type: value.type, workflowId: value.workflowId, taskId: value.taskId };
  case "supervision.request":
  case "handoff.models.request":
    return { type: value.type };
  case "team.history.request":
    if (!isRuntimeId(value.agentId) || !Number.isSafeInteger(value.requestId) || Number(value.requestId) < 0) return undefined;
    return { type: value.type, agentId: value.agentId, requestId: Number(value.requestId) };
  case "team.run.open":
    if (!isRuntimeId(value.agentId) || !isRuntimeId(value.runId) || !["request", "result", "receipt"].includes(String(value.document))) return undefined;
    if (value.raw !== undefined && value.raw !== true) return undefined;
    return { type: value.type, agentId: value.agentId, runId: value.runId, document: value.document as "request" | "result" | "receipt", ...(value.raw ? { raw: true as const } : {}) };
  case "team.run.result":
    return isRuntimeId(value.agentId) && isRuntimeId(value.runId) ? { type: value.type, agentId: value.agentId, runId: value.runId } : undefined;
  case "team.room.request":
    return isRuntimeId(value.room) ? { type: value.type, room: value.room } : undefined;
  }
  return undefined;
}
