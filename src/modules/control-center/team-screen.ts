/**
 * The work and dashboard screens' team reads on the host (refactoring unit 30 lane 5, moved from the control center
 * window): the roster and its live activity, team rooms, one worker's history, run results, the run logs and usage, the
 * tool catalog, supervision verdicts, the worker actions the Human confirms, and a helper's request and report for the
 * owner window's modal. Every record is the plugin's (`loop.py team-*`, `screen.py`, `tools.py`); the window hands this
 * part its team records, worker control and confirmation dialog (`TeamScreenPort`).
 */
import { localize } from "../../common/localization";
import { isAbsolute, normalize, sep } from "node:path";
import { diagnostics } from "../../common/diagnostics";
import type { DocsAuditRecord } from "../../common/types/docs-audit";
import type { ClientMessage, RequestView, TeamHistory, TeamMemberProfile, TeamRoomEntry, TeamRoomSummary, TeamRoster, TeamStatusRow, ToolCatalogEntry } from "../../protocol/messages";
import type { LogCatalog, LogPage, RunLogQuery } from "../../protocol/features/control-center";
import type { ArtifactCallArguments } from "../../protocol/features/artifacts";
import { readHelperReport, type HelperNumbers } from "../helpers";

// The window's log, as before the move.
const log = diagnostics("host.control");

/** The roster is re-read when the task records change, on a manual refresh, or after this long without one. */
const TEAM_ROSTER_MAX_AGE_MS = 30_000;

/** The plugin's team records (loop.py team-*), read-only. An installed plugin without them answers "unsupported". */
export interface TeamRecords {
  /** Scheduler message references resolved to the runtime's actual runs. */
  docsAudits?(root: string): Promise<readonly DocsAuditRecord[]>;
  /** The messages whose requests the plugin finds stalled (`conductor_queue.py requests`, K31). */
  requestStalls?(root: string): Promise<readonly string[]>;
  logRuns?(root: string, includeAnalysis?: boolean): Promise<LogCatalog>;
  runLogs?(root: string, query: RunLogQuery): Promise<LogPage>;
  roster(root: string): Promise<TeamRoster>;
  /** The plugin tools agents may call, for the settings home tool catalog. */
  toolCatalog?(root: string): Promise<readonly ToolCatalogEntry[]>;
  history(root: string, agentId: string): Promise<TeamHistory>;
  /** The exact run file path, or undefined when the run never wrote it. */
  runDocument(root: string, agentId: string, runId: string, document: "request" | "result" | "receipt"): Promise<string | undefined>;
  /** Every owner's helper numbers from the plugin's project snapshot (unit E7). */
  helperNumbers?(root: string, helpers: readonly string[]): Promise<HelperNumbers>;
  requestView?(root: string, agentId: string, runId: string): Promise<RequestView>;
  /** A run's full result text (empty when the run wrote none). */
  runResult?(root: string, agentId: string, runId: string): Promise<string>;
  /** A run's recorded state, read without changing it. */
  runStatus?(root: string, agentId: string, runId: string): Promise<string>;
  /** Actual execution metadata for a precise run; no session or current-settings fallback. */
  runExecution?(root: string, agentId: string, runId: string): Promise<{ readonly model?: string; readonly reasoningEffort?: string } | undefined>;
  /** A run's last recorded context usage, for the work tab's owner headers (read-only). */
  runContext?(root: string, agentId: string, runId: string): Promise<{ readonly usedTokens: number; readonly contextWindowTokens: number } | undefined>;
  /** The context a session's last compaction left, with when it was compacted (read-only). */
  compactedContext?(root: string, agentId: string): Promise<{ readonly usedTokens: number; readonly contextWindowTokens?: number; readonly compactedAt: string } | undefined>;
  /** Runs whose recorded request carries these message references, for one conductor and its sessions (read-only). */
  messageRuns?(root: string, conductorId: string, messageIds: readonly string[]): Promise<Readonly<Record<string, { readonly agentId: string; readonly runId: string }>>>;
  /** Engine report runs that continue these conductor runs, keyed by the delegating run ID (read-only). */
  reportRuns?(root: string, conductorId: string, parentRunIds: readonly string[]): Promise<Readonly<Record<string, { readonly agentId: string; readonly runId: string }>>>;
  /** The same roster with its running runs' state, phase and latest activity read again (cheap; every refresh). */
  live?(root: string, roster: TeamRoster): Promise<TeamRoster>;
  /** Team rooms with entries, and one room's members and entries (read-only). */
  rooms?(root: string): Promise<readonly TeamRoomSummary[]>;
  room?(root: string, room: string): Promise<{ readonly members: readonly string[]; readonly entries: readonly TeamRoomEntry[]; readonly profiles?: Readonly<Record<string, TeamMemberProfile>>; readonly unreadable?: number; readonly status?: readonly TeamStatusRow[] }>;
}

export type WorkerAction = Extract<ClientMessage, { type: "worker.command" | "worker.stop" | "worker.handoff" }>;
/** Host operations behind the worker actions; each re-checks the exact project, worker, loop and run. */
export interface WorkerControl {
  command(root: string, action: Extract<WorkerAction, { type: "worker.command" }>): Promise<unknown>;
  /** Navigation only: reveal or open the performer's chat for viewing. */
  openChat?(root: string, agentId: string, runId: string): Promise<void>;
  stop(root: string, action: Extract<WorkerAction, { type: "worker.stop" }>): Promise<unknown>;
  handoff?(root: string, action: Extract<WorkerAction, { type: "worker.handoff" }>, reference: string): Promise<unknown>;
  /** Read-only supervision verdicts of the project's unfinished loops. */
  supervise?(root: string): Promise<unknown>;
  /** Detected models a handoff may target. */
  models?(root: string): Promise<readonly { readonly id: string; readonly provider: string }[]>;
  /** The project artifact list of the documents tab, and showing one artifact in its owner chat (design-main-chat 33.9). */
  artifacts?(root: string, op: "list" | "reveal", args: ArtifactCallArguments): Promise<Record<string, unknown> | undefined>;
}

/** The team requests this part answers. */
export type TeamScreenRequest = Extract<ClientMessage, { type: "logs.runs.request" | "logs.read.request" | "usage.request" | "tools.request" | "team.history.request"
  | "team.run.result" | "team.room.request" | "worker.command" | "worker.stop" | "worker.handoff" | "supervision.request" | "handoff.models.request" }>;
const REQUESTS: ReadonlySet<string> = new Set(["logs.runs.request", "logs.read.request", "usage.request", "tools.request", "team.history.request", "team.run.result",
  "team.room.request", "worker.command", "worker.stop", "worker.handoff", "supervision.request", "handoff.models.request"]);

/** One control-center screen as this part reads for and posts to it. */
export interface TeamScreen {
  readonly view: string;
  readonly closed: boolean;
  /** A manual refresh always answers, even when nothing changed. */
  forcePost?: boolean;
  team?: { readonly roster: TeamRoster; readonly readAt: number; readonly basis: string };
  /** The team room list last posted to this screen. */
  roomsPosted?: string;
  readonly panel: { readonly webview: { postMessage(message: unknown): PromiseLike<boolean> } };
}

export interface TeamScreenPort {
  team(): TeamRecords | undefined;
  workers(): WorkerControl | undefined;
  /** A modal warning with one accept button; true when the Human accepted. */
  confirm(prompt: string, accept: string): Promise<boolean>;
  /** A worker action ended: the project's performers screen reads again. */
  workerDone(root: string): Promise<void>;
  /** Session rooms named after their lead's chat (the flow records). */
  labelRooms(root: string, rooms: readonly TeamRoomSummary[]): readonly TeamRoomSummary[];
  notice(screen: TeamScreen, error: unknown): Promise<void>;
}

const errorMessage = (error: unknown) => error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string" ? (error as { message: string }).message : String(error);
/** A helper's run file name, from the document kind. */
const documentFile = (document: "request" | "result") => document + ".md";

export class TeamScreenHost {
  /** One worker action at a time per project and worker: repeated clicks never start a second stop, send or removal. */
  private readonly workerActions = new Set<string>();

  public constructor(private readonly port: TeamScreenPort) {}

  public handles(message: { readonly type: string }): message is TeamScreenRequest {
    return REQUESTS.has(message.type);
  }

  public handle(root: string, center: TeamScreen, message: TeamScreenRequest): Promise<void> {
    switch (message.type) {
      case "logs.runs.request": case "logs.read.request": case "usage.request": return this.logs(root, center, message);
      case "tools.request": return this.tools(root, center, message.requestId).catch(error => this.port.notice(center, error));
      case "team.history.request": return this.teamHistory(root, center, message.agentId, message.requestId);
      case "team.run.result": return this.runResult(root, center, message.agentId, message.runId);
      case "team.room.request": return this.teamRoom(root, center, message.room);
      case "supervision.request": return this.supervise(root, center);
      case "handoff.models.request": return this.handoffModels(root, center);
      default: return this.workerAction(root, center, message);
    }
  }

  private async logs(root: string, center: TeamScreen, message: Extract<ClientMessage, { type: "logs.runs.request" | "logs.read.request" | "usage.request" }>): Promise<void> {
    const type = message.type === "usage.request" ? "usage.report" : message.type === "logs.runs.request" ? "logs.runs" : "logs.page";
    const team = this.port.team();
    try {
      if (!team?.logRuns || !team.runLogs) throw new Error("Log reader unavailable");
      const result = message.type === "logs.read.request" ? await team.runLogs(root, message.query) : await team.logRuns(root, message.type === "usage.request" && message.analysis === true);
      if (!center.closed) await center.panel.webview.postMessage({ type, requestId: message.requestId, ...result });
    } catch (error) {
      if (!center.closed) await center.panel.webview.postMessage({ type, requestId: message.requestId, error: error instanceof Error ? error.message : String(error) });
    }
  }

  private async tools(root: string, center: TeamScreen, requestId: number): Promise<void> {
    const reply = await Promise.resolve().then(async () => {
      const team = this.port.team();
      if (!team?.toolCatalog) throw new Error(localize("tools.unavailable"));
      return { tools: await team.toolCatalog(root) };
    }).catch(error => ({ error: error instanceof Error ? error.message : String(error) }));
    if (!center.closed) await center.panel.webview.postMessage({ type: "tools.catalog", requestId, ...reply });
  }

  private async workerAction(root: string, center: TeamScreen, action: WorkerAction): Promise<void> {
    const key = root + "\0" + action.agentId;
    const reply = (fields: Record<string, unknown>) => center.closed ? undefined
      : Promise.resolve(center.panel.webview.postMessage({ type: "worker.result", action: action.type, agentId: action.agentId,
        ...(action.type === "worker.command" ? { commandId: action.commandId } : {}), ...fields })).catch(() => false);
    if (this.workerActions.has(key)) { await reply({ error: localize("maestro.workerBusy"), code: "worker_action_pending" }); return; }
    this.workerActions.add(key);
    try {
      const workers = this.port.workers();
      if (!workers) throw Object.assign(new Error("Worker control is unavailable in this runtime"), { code: "worker_control_unavailable" });
      // Stopping and handing off change real records, so the Human confirms the exact worker and task first.
      if (action.type !== "worker.command") {
        const prompt = action.type === "worker.stop" ? localize("maestro.confirmStop", action.agentId, action.taskId)
          : localize("maestro.confirmHandoff", action.agentId, action.loopId, action.toModel);
        const accept = localize(action.type === "worker.stop" ? "maestro.forceStop" : "maestro.providerSwitch");
        if (!await this.port.confirm(prompt, accept)) { await reply({ cancelled: true }); return; }
      }
      let result: unknown;
      if (action.type === "worker.command") result = await workers.command(root, action);
      else if (action.type === "worker.stop") result = await workers.stop(root, action);
      else {
        if (!workers.handoff) throw Object.assign(new Error("Provider handoff is unavailable in this runtime"), { code: "worker_control_unavailable" });
        // The Human's click in this tab is the authorization; the reference names the exact screen action.
        result = await workers.handoff(root, action, `control-center:${action.agentId}:${action.loopId}:handoff:${Date.now()}`);
      }
      await reply({ result });
    } catch (error) {
      const code = error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string" ? (error as { code: string }).code : "";
      await reply({ error: errorMessage(error), code });
    } finally {
      this.workerActions.delete(key);
      await this.port.workerDone(root);
    }
  }

  /** Supervision is read on request only; a failure returns to the tab as a display error. */
  private async supervise(root: string, center: TeamScreen): Promise<void> {
    let message: Record<string, unknown>;
    try {
      const workers = this.port.workers();
      if (!workers?.supervise) throw new Error("Supervision is unavailable in this runtime");
      message = { type: "supervision.report", report: await workers.supervise(root) };
    } catch (error) {
      message = { type: "supervision.report", error: errorMessage(error) };
    }
    if (!center.closed) await Promise.resolve(center.panel.webview.postMessage(message)).catch(() => false);
  }

  private async handoffModels(root: string, center: TeamScreen): Promise<void> {
    let message: Record<string, unknown>;
    try {
      const workers = this.port.workers();
      message = { type: "handoff.models", models: workers?.models ? await workers.models(root) : [] };
    } catch (error) { message = { type: "handoff.models", models: [], error: String(error) }; }
    if (!center.closed) await Promise.resolve(center.panel.webview.postMessage(message)).catch(() => false);
  }

  /**
   * The roster is read with the task records it explains; between record changes it is re-read at most every 30 seconds.
   * What its running runs are doing now is read again on every refresh, so a row follows its worker's latest activity.
   */
  public async readTeam(root: string, center: TeamScreen, basis: string): Promise<TeamRoster | undefined> {
    const team = this.port.team();
    if (!team) return undefined;
    const known = center.team;
    if (known && !center.forcePost && known.basis === basis && Date.now() - known.readAt < TEAM_ROSTER_MAX_AGE_MS) {
      if (!team.live) return known.roster;
      const roster = await team.live(root, known.roster).catch((error: unknown): TeamRoster => center.view === "flow" ? { status: "error", error: String(error) } : known.roster);
      center.team = { ...known, roster };
      return roster;
    }
    // An unsupported runtime stays unsupported until a manual refresh or a record change asks again.
    const roster = await team.roster(root).catch((error: unknown): TeamRoster => ({ status: "error", error: String(error) }));
    center.team = { roster, readAt: Date.now(), basis };
    return roster;
  }

  /** One worker's history; the request ID returns with it so the view can drop a reply that a newer request superseded. */
  private async teamHistory(root: string, center: TeamScreen, agentId: string, requestId: number): Promise<void> {
    const team = this.port.team();
    const history: TeamHistory = team ? await team.history(root, agentId).catch((error: unknown): TeamHistory => ({ status: "error", agentId, error: String(error) }))
      : { status: "unsupported", agentId };
    if (!center.closed) await Promise.resolve(center.panel.webview.postMessage({ type: "team.history", requestId, history })).catch(() => false);
  }

  private async teamRoom(root: string, center: TeamScreen, room: string): Promise<void> {
    const team = this.port.team();
    const reply = team?.room ? await team.room(root, room).then(value => ({ ...value }), (error: unknown) => ({ error: String(error) }))
      : { error: "Team room reader unavailable" };
    if (!center.closed) await Promise.resolve(center.panel.webview.postMessage({ type: "team.room.result", room, ...reply })).catch(() => false);
  }

  /** Room counts ride with each work-list refresh; an unchanged list is not posted again. */
  public async publishRooms(root: string, center: TeamScreen): Promise<void> {
    const team = this.port.team();
    if (!team?.rooms || center.view !== "flow" || center.closed) return;
    const reply = await team.rooms(root).then(rooms => ({ rooms: this.port.labelRooms(root, rooms) }), (error: unknown) => ({ rooms: [], error: String(error) }));
    const serialized = JSON.stringify(reply);
    if (center.closed || (serialized === center.roomsPosted && !center.forcePost)) return;
    if (await Promise.resolve(center.panel.webview.postMessage({ type: "team.rooms", ...reply })).catch(() => false)) center.roomsPosted = serialized;
  }

  private async runResult(root: string, center: TeamScreen, agentId: string, runId: string): Promise<void> {
    const team = this.port.team();
    const reply = team?.runResult ? await team.runResult(root, agentId, runId).then(text => ({ text }), (error: unknown) => ({ error: String(error), errorCode: error && typeof error === "object" && "code" in error ? String(error.code) : undefined }))
      : { error: "Result reader unavailable" };
    if (!center.closed) await Promise.resolve(center.panel.webview.postMessage({ type: "team.run.result", agentId, runId, ...reply })).catch(() => false);
  }

  /**
   * A helper's own run file in the runtime store (Human 2026-11-16, message 83787851): the webview sends only the helper and
   * run IDs, and only that run's request document (the brief the helper received) or result document (its report) is
   * read. A path the store resolves anywhere else is refused. Undefined when the run has no such file.
   */
  private async helperDocumentPath(root: string, agentId: string, runId: string, document: "request" | "result"): Promise<string | undefined> {
    const file = documentFile(document), expected = [sep, agentId, sep, "runs", sep, runId, sep, file].join("");
    const team = this.port.team();
    const path = team ? await team.runDocument(root, agentId, runId, document) : undefined;
    if (path === undefined) return undefined;
    if (!isAbsolute(path) || normalize(path) !== path || !path.endsWith(expected)) {
      log.warn("helper.document.refused", { agentId, runId, document, path });
      throw new Error(localize("work.helperDocument.missing", agentId, file, runId));
    }
    return path;
  }

  /** A helper's request and report for the owner window's modal (unit E7, modules/helpers `readHelperReport`). */
  public async helperReport(root: string, center: TeamScreen, agentId: string, runId: string): Promise<void> {
    const fields = await readHelperReport(agentId, runId, document => this.helperDocumentPath(root, agentId, runId, document),
      () => localize("work.helperDocument.missing", agentId, documentFile("request"), runId));
    if (!center.closed) await Promise.resolve(center.panel.webview.postMessage({ type: "work.helper.report.result", agentId, runId, ...fields })).catch(() => false);
  }
}
