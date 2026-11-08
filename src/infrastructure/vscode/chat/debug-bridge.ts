/**
 * Development-host test bridge for a designated chat, by default the project's conductor chat "지휘자" (Human request
 * 2026-10-17, message 1e9561e3; that chat, formerly "디버그센터", has the conductor's fixed name since 2026-10-20). An agent drops a request file; the bridge makes that chat submit messages through its
 * own composer, exactly as typed, records every host↔webview message and the related diagnostics in a
 * per-request trace, and keeps a result file with each message's routing, runs and answer.
 * The extension creates it only in ExtensionMode.Development; installed releases never read requests.
 */
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DiagnosticEvent } from "../../../common/diagnostics";
import type { ClientMessage, HostMessage } from "../../../protocol/messages";
import { CONDUCTOR_CHAT_TITLE } from "../../../modules/chat/conductor-chat";

export const DEBUG_BRIDGE_DIRECTORY = "debug-bridge";
export const DEFAULT_DEBUG_CHAT = CONDUCTOR_CHAT_TITLE;
const REQUEST_ID = /^[A-Za-z0-9._-]{1,80}$/;
export interface DebugBridgeTiming {
  readonly pollMs: number;
  readonly heartbeatMs: number;
  /** The panel must stay idle this long before a send counts as settled, so a follow-up dispatch is not missed. */
  readonly settleMs: number;
  /** How often an otherwise idle send asks whether its delegated work has finished and been reported. */
  readonly delegationPollMs: number;
}
const DEFAULT_TIMING: DebugBridgeTiming = { pollMs: 400, heartbeatMs: 5_000, settleMs: 1_500, delegationPollMs: 2_000 };

export interface DebugChat {
  readonly panelId: string; readonly title: string; readonly agentId?: string; readonly open: boolean;
  /** Editor tabs showing this chat, live or restored; more than one is a defect the bridge reports. */
  readonly tabs?: number;
  /** Where those tabs are: editor group and whether each is the shown tab of its group. */
  readonly tabPlaces?: readonly string[];
}
export interface DebugActivity { readonly running: boolean; readonly queued: number; readonly pending: number; readonly agentId?: string }
/** Performer runs the chat's sessions dispatched, and whether any is still running or not yet reported back. */
export interface DebugDelegation {
  readonly pending: boolean;
  readonly runs: readonly { readonly agentId: string; readonly runId: string; readonly status: string; readonly sessionAgentId: string;
    readonly profile?: string; readonly provider?: string; readonly model?: string; readonly reasoningEffort?: string;
    readonly dispatchedAt?: string; readonly finishedAt?: string }[];
}
export interface DebugBridgeHost {
  chats(): Promise<readonly DebugChat[]>;
  /** Read-only observation needs the view; input additionally needs the initialized composer. */
  open(panelId: string, forInput?: boolean): Promise<boolean>;
  post(panelId: string, message: HostMessage): Promise<boolean>;
  /** Handles a message as if the chat webview had sent it. */
  deliver(panelId: string, message: unknown): Promise<void>;
  activity(panelId: string): DebugActivity | undefined;
  /** Delegated work dispatched since the given time (epoch ms). */
  delegation?(panelId: string, since: number): Promise<DebugDelegation | undefined>;
  /** One run's timestamped runtime trace lines and its provider event lines, in recorded order. */
  runRecords(panelId: string, agentId: string, runId: string): Promise<{ readonly trace: readonly string[]; readonly events: readonly string[] } | undefined>;
  /** Restarts the development host's extension host so it loads the latest build; the bridge restarts with it. */
  reload?(): Promise<void>;
  /** Closes the chat's editor tab as the Human would; a later open() reopens the same chat. */
  close?(panelId: string): Promise<boolean>;
  /** Clear only the development sandbox's UI records after its runtime Main sessions were deleted. */
  resetSandboxView?(authorizationReference: string): Promise<Record<string, unknown>>;
  /**
   * One control center screen of the chat's project, opened without taking focus if it was not open, as a target that
   * post() accepts and whose webview reports under the same ID; `close` closes it again when it was opened for this.
   */
  controlCenter?(panelId: string, view: string, interactive?: boolean): Promise<{ readonly id: string; readonly opened: boolean; close(): void } | undefined>;
  /** Marks providers as used up for the automatic provider switch (empty clears it); returns the marked providers. */
  simulateExhausted?(providers: readonly string[]): readonly string[];
}
/** The panel manager's view of the bridge: it reports traffic and webview replies, nothing else. */
export interface DebugTap {
  inbound(panelId: string | undefined, message: unknown): void;
  outbound(panelId: string | undefined, message: HostMessage): void;
  report(panelId: string, message: Extract<ClientMessage, { type: "debug.report" }>): void;
  /** A router/editor inference of this chat: input, every provider attempt and the outcome. */
  inference(panelId: string, record: Readonly<Record<string, unknown>>): void;
}

type Action = "send" | "snapshot" | "clear" | "status" | "reload" | "capture" | "quota" | "close" | "reset-sandbox-view";
interface Request {
  readonly id: string; readonly action: Action; readonly chat: string; readonly messages: readonly string[]; readonly gapMs: number;
  /** capture: selectors clicked in the live chat before capturing, undone afterwards unless keep is set. */
  readonly clicks?: readonly string[]; readonly keep?: boolean;
  readonly controls?: Extract<HostMessage, { type: "debug.capture.request" }>["controls"];
  /** capture: a control center screen of the chat's project instead of the chat itself. */
  readonly view?: string;
  /** quota: providers to mark as used up for the automatic provider switch; empty clears the mark. */
  readonly exhausted?: readonly string[];
  /** send: false settles on the conductor's own answers without waiting for delegated work and its report. */
  readonly follow?: boolean;
  readonly authorizationReference?: string;
}
interface TrackedRun { agentId?: string; runId: string; status?: string; final?: boolean; answer?: string }
interface TrackedMessage {
  readonly index: number; readonly text: string; messageId?: string; inputError?: string;
  sentAt?: string; acceptedAt?: string; rejected?: { retryable: boolean; at: string };
  route?: Record<string, unknown>; outputId?: string; runs: TrackedRun[];
  /** The Editor's combined answer for this message's output, when its output groups several answers. */
  editor?: { status: string; text?: string };
  delivery?: "pending" | "ready";
}
interface Session {
  readonly request: Request; readonly trace: string; readonly started: number;
  chat?: DebugChat; status: "running" | "settled" | "decision" | "failed"; phase: string; error?: string;
  messages: TrackedMessage[]; decisionRunId?: string | null; snapshot?: unknown; idleSince?: number;
  /** Where ask() posts and whose reports it accepts, when not the chat itself (a control center screen). */
  target?: string;
  /** Answers the chat produced on its own during the test, such as a conductor's report of delegated work. */
  followUps: { outputId: string; runs: TrackedRun[]; editor?: { status: string; text?: string }; delivery?: "pending" | "ready" }[];
  /** Notices the chat showed during the test, such as an automatic provider switch. */
  notices: { level: string; text: string; at: string }[];
  delegation?: DebugDelegation; delegationCheckedAt?: number;
  settledAt?: string; finished: boolean; writes: Promise<void>;
  waiters: Map<string, (payload: Record<string, unknown>) => void>;
  /** The tracked message each pending debug.input submits; its ID is known as soon as the composer reports. */
  inputs: Map<string, TrackedMessage>;
  /** Host events that arrived before the composer reported their message ID; replayed once it does. */
  unmatched: HostMessage[];
  /** Last written value per repeating stream (same direction, type and identity), and how often it repeated since. */
  streams: Map<string, { value: string; type: string; direction: Direction; repeats: number; fromMs: number; toMs: number }>;
  stats: { lines: number; suppressed: number; runtime: number };
}
type Direction = "in" | "out" | "diag" | "bridge" | "infer" | "repeat";
/** Fields that change on every poll without changing what happened. */
const VOLATILE = new Set(["at", "observedAt", "durationMs", "heartbeatAt", "revision", "ms", "monotonicNs", "acceptedAt", "updatedAt"]);

export class DebugBridge implements DebugTap {
  private readonly sessions = new Map<string, Session>();
  private readonly taken = new Set<string>();
  private readonly timers: ReturnType<typeof setInterval>[] = [];
  private readonly fileWrites = new Map<string, Promise<void>>();
  private disposed = false;
  private scanning = false;

  private readonly timing: DebugBridgeTiming;

  /** `timing` exists for tests; the extension uses the defaults. */
  constructor(private readonly directory: string, private readonly host: DebugBridgeHost,
    private readonly now: () => Date = () => new Date(), timing: Partial<DebugBridgeTiming> = {}) {
    this.timing = { ...DEFAULT_TIMING, ...timing };
  }

  async start(): Promise<void> {
    for (const name of ["requests", "traces", "results"]) await mkdir(join(this.directory, name), { recursive: true, mode: 0o700 });
    await this.interruptOrphans();
    await this.heartbeat();
    this.timers.push(setInterval(() => { void this.scan(); }, this.timing.pollMs), setInterval(() => { void this.heartbeat(); }, this.timing.heartbeatMs));
    for (const timer of this.timers) timer.unref?.();
  }

  /**
   * Sessions live in the extension host. A window reload or host restart during a test ends its session while the
   * chat's own work continues (observed 2026-10-18: W2 stayed "running" for good), so such a result is marked failed.
   */
  private async interruptOrphans(): Promise<void> {
    const directory = join(this.directory, "results");
    for (const name of (await readdir(directory).catch(() => [] as string[])).filter(item => item.endsWith(".json"))) {
      const path = join(directory, name);
      let result: Record<string, unknown>;
      try { result = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>; } catch { continue; }
      if (result.status !== "running" || result.pid === process.pid) continue;
      const at = this.now().toISOString();
      const error = `Interrupted: the extension host restarted while this test ran (pid ${typeof result.pid === "number" ? result.pid : "unknown"} → ${process.pid}). ` +
        "The chat's own work continues; check it with snapshot.";
      await this.writeJson(path, { ...result, status: "failed", phase: "failed", error, settledAt: at, updatedAt: at, interrupted: true }).catch(() => undefined);
      if (typeof result.trace === "string") {
        await appendFile(result.trace, JSON.stringify({ at, direction: "bridge", type: "interrupted", data: { error } }) + "\n").catch(() => undefined);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const timer of this.timers) clearInterval(timer);
  }

  /** Every diagnostics event; only those about an active session's chat, its sessions or messages are traced. */
  diagnostic(event: DiagnosticEvent): void {
    for (const session of this.active()) {
      const data = event.data ?? {};
      const agentId = typeof data.agentId === "string" ? data.agentId : undefined;
      const root = session.chat?.agentId ?? this.host.activity(session.chat?.panelId ?? "")?.agentId;
      const ids = new Set(session.messages.map(message => message.messageId).filter(Boolean));
      const messageIds = [data.messageId, ...(Array.isArray(data.messageIds) ? data.messageIds : [])];
      if (data.panelId === session.chat?.panelId || (root && agentId && (agentId === root || agentId.startsWith(`${root}-c`))) ||
          messageIds.some(id => typeof id === "string" && ids.has(id)) || event.level === "warn" || event.level === "error") {
        this.trace(session, "diag", event.event, event);
      }
    }
  }

  inbound(panelId: string | undefined, message: unknown): void {
    const type = message && typeof message === "object" && typeof (message as { type?: unknown }).type === "string" ? (message as { type: string }).type : "unknown";
    // A captured document is written to its own file, not repeated in the trace.
    const record = message as { kind?: unknown; payload?: { html?: unknown } } | undefined;
    const traced = type === "debug.report" && record?.kind === "capture" && typeof record.payload?.html === "string"
      ? { ...record, payload: { ...record.payload, html: `<${record.payload.html.length} characters>` } } : message;
    for (const session of this.active()) if (panelId && session.chat?.panelId === panelId) this.trace(session, "in", type, traced);
  }

  outbound(panelId: string | undefined, message: HostMessage): void {
    for (const session of this.active()) {
      if (!panelId || session.chat?.panelId !== panelId) continue;
      this.trace(session, "out", message.type, message);
      this.observe(session, message);
    }
  }

  report(panelId: string, message: Extract<ClientMessage, { type: "debug.report" }>): void {
    for (const session of this.sessions.values()) {
      const waiter = session.waiters.get(message.requestId);
      if (!waiter || (session.target ?? session.chat?.panelId) !== panelId) continue;
      session.waiters.delete(message.requestId);
      const input = session.inputs.get(message.requestId);
      session.inputs.delete(message.requestId);
      if (input && typeof message.payload.messageId === "string") {
        input.messageId = message.payload.messageId;
        for (const event of session.unmatched.splice(0)) this.observe(session, event);
      }
      waiter(message.payload);
    }
  }

  inference(panelId: string, record: Readonly<Record<string, unknown>>): void {
    for (const session of this.active()) if (session.chat?.panelId === panelId) this.trace(session, "infer", `${String(record.role)}.${String(record.phase)}`, record);
  }

  private active(): Session[] { return [...this.sessions.values()].filter(session => !session.finished); }

  private async heartbeat(): Promise<void> {
    if (this.disposed) return;
    const chats = await this.host.chats().catch(() => []);
    await this.writeJson(join(this.directory, "bridge.json"), { schemaVersion: 1, pid: process.pid, heartbeatAt: this.now().toISOString(),
      defaultChat: DEFAULT_DEBUG_CHAT, chats, active: this.active().map(session => session.request.id) }).catch(() => undefined);
  }

  private async scan(): Promise<void> {
    if (this.disposed || this.scanning) return;
    this.scanning = true;
    try {
      const names = (await readdir(join(this.directory, "requests")).catch(() => [] as string[])).filter(name => name.endsWith(".json")).sort();
      for (const name of names) {
        if (this.taken.has(name)) continue;
        this.taken.add(name);
        const path = join(this.directory, "requests", name);
        let request: Request;
        try { request = parseRequest(JSON.parse(await readFile(path, "utf8"))); }
        catch (error) {
          const id = name.replace(/\.json$/, "").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80) || "invalid";
          await this.writeJson(join(this.directory, "results", `${id}.json`), { schemaVersion: 1, id, status: "failed",
            error: `Invalid request: ${error instanceof Error ? error.message : String(error)}`, updatedAt: this.now().toISOString() });
          await rm(path, { force: true });
          continue;
        }
        // The request file is consumed once; its content lives on in the trace and the result.
        await rename(path, join(this.directory, "traces", `${request.id}.request.json`)).catch(() => rm(path, { force: true }));
        void this.run(request);
      }
    } finally { this.scanning = false; }
  }

  private async run(request: Request): Promise<void> {
    const session: Session = { request, trace: join(this.directory, "traces", `${request.id}.jsonl`), started: Date.now(),
      status: "running", phase: "resolving chat", finished: false, writes: Promise.resolve(), waiters: new Map(), inputs: new Map(), unmatched: [],
      streams: new Map(), stats: { lines: 0, suppressed: 0, runtime: 0 }, followUps: [], notices: [],
      messages: request.messages.map((text, index) => ({ index, text, runs: [] })) };
    this.sessions.set(request.id, session);
    this.trace(session, "bridge", "request", request);
    try {
      const chats = await this.host.chats();
      if (request.action === "status") {
        await this.finish(session, "settled", { chats });
        return;
      }
      if (request.action === "quota") {
        if (!this.host.simulateExhausted) throw new Error("This host cannot simulate provider quota");
        await this.finish(session, "settled", { exhausted: this.host.simulateExhausted(request.exhausted ?? []) });
        return;
      }
      if (request.action === "reload") {
        // The result is written first: the restart ends this extension host, and with it this bridge.
        if (!this.host.reload) throw new Error("This host cannot restart its extension host");
        await this.finish(session, "settled", { reloadingPid: process.pid });
        await this.host.reload();
        return;
      }
      if (request.action === "reset-sandbox-view") {
        if (!this.host.resetSandboxView) throw new Error("This host cannot reset sandbox observations");
        await this.finish(session, "settled", await this.host.resetSandboxView(request.authorizationReference!));
        return;
      }
      const matches = chats.filter(chat => chat.panelId === request.chat || chat.title === request.chat);
      const chat = matches.find(candidate => candidate.open) ?? matches[0];
      if (!chat) throw new Error(`No chat titled or identified as ${JSON.stringify(request.chat)}. Chats: ${chats.map(item => item.title).join(", ")}`);
      session.chat = chat;
      if (request.action === "close") {
        // Closing must not open the chat first; the next action reopens it through the ordinary open path.
        session.phase = "closing chat";
        if (!this.host.close) throw new Error("This host cannot close a chat");
        await this.finish(session, "settled", { closed: await this.host.close(chat.panelId) });
        return;
      }
      // A control-center capture needs only the saved project binding. Reviving a chat first
      // can fail on an unrelated restored tab and also activates a conversation unnecessarily.
      if (!(request.action === "capture" && request.view)) {
        session.phase = "opening chat";
        await this.save(session);
        if (!await this.host.open(chat.panelId, request.action === "send")) throw new Error("The chat panel did not become ready");
        session.chat = { ...chat, agentId: this.host.activity(chat.panelId)?.agentId ?? chat.agentId, open: true };
      }
      if (request.action === "clear") {
        session.phase = "clearing conversation";
        await this.host.deliver(chat.panelId, { type: "conversation.clear" });
        await this.finish(session, "settled");
        return;
      }
      if (request.action === "snapshot") {
        session.snapshot = await this.ask(session, "snapshot");
        await this.finish(session, "settled");
        return;
      }
      if (request.action === "capture") {
        // The live document is written beside the trace; scripts/debug-chat.mjs renders it into a screenshot.
        session.phase = "capturing the screen";
        let payload: Record<string, unknown>;
        if (request.view) {
          const target = await this.host.controlCenter?.(chat.panelId, request.view, request.keep === true);
          if (!target) throw new Error(`No control center screen ${JSON.stringify(request.view)} is available for this chat's project`);
          session.target = target.id;
          this.trace(session, "bridge", "target", { id: target.id, opened: target.opened });
          try { payload = await this.ask(session, "capture"); } finally { if (target.opened && request.keep !== true) target.close(); }
        } else {
          payload = await this.ask(session, "capture");
        }
        if (typeof payload.html !== "string") throw new Error(typeof payload.error === "string" ? payload.error : "The screen returned no document");
        const html = join(this.directory, "traces", `${request.id}.capture.html`);
        await writeFile(html, payload.html, { mode: 0o600 });
        const { html: _html, ...meta } = payload;
        await this.finish(session, "settled", { capture: { ...meta, html } });
        return;
      }
      for (const message of session.messages) {
        if (message.index > 0 && request.gapMs > 0) await delay(request.gapMs);
        session.phase = `sending message ${message.index + 1}/${session.messages.length}`;
        const payload = await this.ask(session, "input", message.text, message);
        message.sentAt = this.now().toISOString();
        if (typeof payload.messageId !== "string") message.inputError = typeof payload.reason === "string" ? payload.reason : "The composer did not submit the message";
        await this.save(session);
      }
      session.phase = "waiting for answers";
      await this.save(session);
      while (!this.disposed && !session.finished) {
        await delay(this.timing.pollMs);
        const settled = this.settledState(session);
        if (!settled) { session.idleSince = undefined; continue; }
        if (settled === "settled" && await this.delegationPending(session)) {
          session.idleSince = undefined;
          if (session.phase !== "waiting for delegated work") { session.phase = "waiting for delegated work"; await this.save(session); }
          continue;
        }
        session.idleSince ??= Date.now();
        if (Date.now() - session.idleSince < this.timing.settleMs) continue;
        session.phase = "capturing the chat";
        session.snapshot = await this.ask(session, "snapshot");
        await this.finish(session, settled);
      }
    } catch (error) {
      session.error = error instanceof Error ? error.message : String(error);
      await this.finish(session, "failed");
    }
  }

  /**
   * Delegated work the conductor dispatched during this test that is still running or whose report has not been
   * delivered. Checked when the chat is otherwise idle, at most every `delegationPollMs`, and always when idling starts.
   */
  private async delegationPending(session: Session): Promise<boolean> {
    if (session.request.follow === false || !this.host.delegation || !session.chat) return false;
    if (session.idleSince === undefined || Date.now() - (session.delegationCheckedAt ?? 0) >= this.timing.delegationPollMs) {
      session.delegationCheckedAt = Date.now();
      const delegation = await this.host.delegation(session.chat.panelId, session.started).catch(() => undefined);
      if (JSON.stringify(delegation) !== JSON.stringify(session.delegation)) {
        session.delegation = delegation;
        this.trace(session, "bridge", "delegation", delegation);
        await this.save(session);
      }
    }
    return session.delegation?.pending === true;
  }

  /**
   * Every submitted message has a final answer or ended without a run, no Editor synthesis is still being written
   * for its output (observed 2026-10-18: the test settled before the combined answer arrived), and the chat is idle.
   */
  private settledState(session: Session): "settled" | "decision" | undefined {
    // Only a question from this test's own runs settles it: an earlier test's open question is replayed on reconnect
    // (observed 2026-11-07: provider-switch "settled" as a decision in 11 s on the previous test's question).
    const asking = [...session.messages, ...session.followUps].filter(item => item.runs.some(run => run.runId === session.decisionRunId));
    if (session.decisionRunId && asking.length) {
      // A source can ask a question before Output has delivered it. Observe the actual question delivery first.
      const pending = asking.some(item => item.delivery === "pending" || item.editor?.status === "pending");
      return pending ? undefined : "decision";
    }
    const activity = session.chat ? this.host.activity(session.chat.panelId) : undefined;
    if (!activity || activity.running || activity.queued || activity.pending) return undefined;
    for (const message of session.messages) {
      if (message.inputError || message.rejected) continue;
      if (!message.messageId || !message.acceptedAt || !message.runs.length) return undefined;
      if (message.runs.some(run => !run.final)) return undefined;
      if (message.editor?.status === "pending" || message.delivery === "pending") return undefined;
    }
    for (const followUp of session.followUps) {
      if (followUp.runs.some(run => !run.final) || followUp.editor?.status === "pending" || followUp.delivery === "pending") return undefined;
    }
    return "settled";
  }

  private observe(session: Session, message: HostMessage): void {
    const byId = (id: unknown) => {
      const found = session.messages.find(item => item.messageId !== undefined && item.messageId === id);
      if (!found && session.inputs.size && !session.unmatched.includes(message)) session.unmatched.push(message);
      return found;
    };
    const run = (item: TrackedMessage, runId: string) => {
      let value = item.runs.find(candidate => candidate.runId === runId);
      if (!value) { value = { runId }; item.runs.push(value); }
      return value;
    };
    switch (message.type) {
      case "chat.started": {
        const item = byId(message.id);
        if (!item) break;
        item.acceptedAt ??= this.now().toISOString();
        if (message.submission?.runId) run(item, message.submission.runId);
        break;
      }
      case "chat.rejected": {
        const item = byId(message.id);
        if (item) item.rejected = { retryable: message.retryable === true, at: this.now().toISOString() };
        break;
      }
      case "chat.route": {
        const item = byId(message.route.messageId);
        if (item) item.route = { ...message.route };
        break;
      }
      case "chat.output": {
        let matched = false;
        for (const source of message.output.runs) {
          for (const id of source.messageIds) {
            const item = byId(id);
            if (!item) continue;
            matched = true;
            item.outputId = message.output.id;
            item.delivery = message.output.delivery;
            Object.assign(run(item, source.runId), { agentId: source.agentId, status: source.status, final: source.final,
              ...(source.final ? { answer: source.text } : {}) });
            const synthesis = message.output.synthesis;
            item.editor = synthesis ? { status: synthesis.status, ...(synthesis.text ? { text: synthesis.text } : {}) } : undefined;
          }
        }
        // An output for none of the test's messages is the chat answering on its own, such as a delegation report.
        // Only outputs first seen while still running count: a refresh re-posts finished history outputs.
        // Another test's messages on the same chat are that test's answers.
        const otherTest = message.output.runs.some(source => source.messageIds.some(id => [...this.sessions.values()].some(other => other !== session &&
          other.messages.some(item => item.messageId === id))));
        // A report goes to the session that dispatched the work, so only this test's sessions' outputs are its follow-ups
        // (observed 2026-10-18: a question asked during W3 listed W3's reports as its own).
        const lanes = new Set(session.messages.flatMap(item => [item.route?.agentId, ...item.runs.map(value => value.agentId)]).filter(Boolean));
        const ownLane = message.output.runs.some(source => lanes.has(source.agentId));
        if (!matched && !otherTest && ownLane && session.messages.every(item => item.messageId || item.inputError)) {
          let followUp = session.followUps.find(item => item.outputId === message.output.id);
          if (!followUp && message.output.runs.some(source => !source.final)) session.followUps.push(followUp = { outputId: message.output.id, runs: [] });
          if (followUp) {
            followUp.delivery = message.output.delivery;
            for (const source of message.output.runs) {
              let value = followUp.runs.find(candidate => candidate.runId === source.runId);
              if (!value) followUp.runs.push(value = { runId: source.runId });
              Object.assign(value, { agentId: source.agentId, status: source.status, final: source.final, ...(source.final ? { answer: source.text } : {}) });
            }
            const synthesis = message.output.synthesis;
            followUp.editor = synthesis ? { status: synthesis.status, ...(synthesis.text ? { text: synthesis.text } : {}) } : undefined;
          }
        }
        break;
      }
      case "chat.assistant": {
        // Sessions without the common presenter still answer with plain assistant text.
        if (!message.runId || message.phase === "commentary") break;
        for (const item of session.messages) {
          const value = item.runs.find(candidate => candidate.runId === message.runId);
          if (value) Object.assign(value, { final: true, status: value.status ?? "completed", answer: message.text });
        }
        break;
      }
      case "decision.pending":
        session.decisionRunId = message.runId;
        break;
      case "host.notice":
        session.notices.push({ level: message.level, text: message.text, at: this.now().toISOString() });
        break;
      default:
        return;
    }
    void this.save(session);
  }

  /** Asks the chat webview to act and waits for its debug.report; the webview answers each request once. */
  private async ask(session: Session, kind: "input" | "snapshot" | "capture", text?: string, input?: TrackedMessage): Promise<Record<string, unknown>> {
    const requestId = `${session.request.id}#${kind}#${input?.index ?? kind}#${Date.now()}`;
    const reply = new Promise<Record<string, unknown>>(resolve => session.waiters.set(requestId, resolve));
    if (input) session.inputs.set(requestId, input);
    const posted = await this.host.post(session.target ?? session.chat!.panelId, kind === "input" ? { type: "debug.input", requestId, text: text ?? "" }
      : kind === "capture" ? { type: "debug.capture.request", requestId, clicks: session.request.clicks ?? [], controls: session.request.controls, restore: session.request.keep !== true }
        : { type: "debug.snapshot.request", requestId });
    if (!posted) { session.waiters.delete(requestId); session.inputs.delete(requestId); throw new Error("The chat panel is no longer open"); }
    return reply;
  }

  private async finish(session: Session, status: Session["status"], extra: Record<string, unknown> = {}): Promise<void> {
    // One tab per chat (Human report 2026-10-18): a test that leaves the chat in two tabs fails, whatever it answered.
    // A reload is reported before the restart, so its tabs are checked by the next request instead.
    if (status !== "failed" && session.request.action !== "reload") {
      const duplicated = (await this.host.chats().catch(() => [])).filter(chat => (chat.tabs ?? 0) > 1 &&
        (!session.chat || chat.panelId === session.chat.panelId));
      if (duplicated.length) {
        status = "failed";
        session.error = `Duplicate tabs: ${duplicated.map(chat => `${chat.tabs} tabs show "${chat.title}"${chat.tabPlaces?.length ? ` (${chat.tabPlaces.join(", ")})` : ""}`).join(", ")}`;
      }
    }
    session.status = status;
    session.phase = status;
    session.settledAt = this.now().toISOString();
    this.trace(session, "bridge", "finished", { status, error: session.error });
    for (const stream of session.streams.values()) this.flushRepeats(session, stream);
    session.finished = true;
    await session.writes;
    await this.writeTimeline(session).catch(error => { session.error ??= `Timeline: ${error instanceof Error ? error.message : String(error)}`; });
    await this.save(session, extra);
    await session.writes;
  }

  /**
   * The live trace merged with each tracked run's runtime trace in time order. The runtime's trace.jsonl carries the
   * timestamps; its provider.event entries correspond one to one, in order, to events.jsonl, which carries the contents
   * (commands, tool calls, reasoning, deltas). A mismatch keeps both sides unpaired rather than guessing.
   */
  private async writeTimeline(session: Session): Promise<void> {
    const rows: { at: number; order: number; line: string }[] = [];
    let order = 0;
    const live = (await readFile(session.trace, "utf8").catch(() => "")).split("\n").filter(Boolean);
    for (const line of live) {
      const at = Date.parse((JSON.parse(line) as { at?: string }).at ?? "");
      rows.push({ at: Number.isFinite(at) ? at : 0, order: order++, line });
    }
    const runs = new Map<string, { agentId: string; runId: string }>();
    for (const message of [...session.messages, ...session.followUps]) for (const run of message.runs) if (run.agentId) runs.set(`${run.agentId}/${run.runId}`, { agentId: run.agentId, runId: run.runId });
    for (const run of session.delegation?.runs ?? []) runs.set(`${run.agentId}/${run.runId}`, { agentId: run.agentId, runId: run.runId });
    for (const { agentId, runId } of runs.values()) {
      const records = session.chat ? await this.host.runRecords(session.chat.panelId, agentId, runId).catch(() => undefined) : undefined;
      if (!records) continue;
      const events = records.events.map(line => { try { return JSON.parse(line) as Record<string, unknown>; } catch { return { unparsed: line }; } });
      let next = 0;
      for (const line of records.trace) {
        let value: Record<string, unknown>;
        try { value = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
        const data = (value.data ?? {}) as Record<string, unknown>;
        let content: unknown;
        if (value.event === "provider.event" && next < events.length && events[next]!.type === data.eventType) content = events[next++];
        const at = Date.parse(String(value.observedAt ?? ""));
        rows.push({ at: Number.isFinite(at) ? at : 0, order: order++, line: JSON.stringify({ at: value.observedAt, ms: Number.isFinite(at) ? at - session.started : undefined,
          direction: "runtime", type: value.event, agentId, runId, data, ...(content !== undefined ? { content } : {}) }) });
        session.stats.runtime++;
      }
      for (const content of events.slice(next)) {
        rows.push({ at: Number.MAX_SAFE_INTEGER, order: order++, line: JSON.stringify({ direction: "runtime", type: "event.unpaired", agentId, runId, content }) });
        session.stats.runtime++;
      }
    }
    rows.sort((left, right) => left.at - right.at || left.order - right.order);
    const path = session.trace.replace(/\.jsonl$/, ".timeline.jsonl");
    await writeFile(path, rows.map(row => row.line).join("\n") + (rows.length ? "\n" : ""), { mode: 0o600 });
  }

  private save(session: Session, extra: Record<string, unknown> = {}): Promise<void> {
    const activity = session.chat ? this.host.activity(session.chat.panelId) : undefined;
    return this.writeJson(join(this.directory, "results", `${session.request.id}.json`), {
      schemaVersion: 1, id: session.request.id, action: session.request.action, status: session.status, phase: session.phase, pid: process.pid,
      chat: session.chat ? { ...session.chat, agentId: activity?.agentId ?? session.chat.agentId } : undefined,
      startedAt: new Date(session.started).toISOString(), updatedAt: this.now().toISOString(), settledAt: session.settledAt,
      error: session.error, activity, decisionRunId: session.decisionRunId ?? undefined,
      messages: session.messages, ...(session.followUps.length ? { followUps: session.followUps } : {}),
      ...(session.notices.length ? { notices: session.notices } : {}),
      ...(session.delegation ? { delegation: session.delegation } : {}), snapshot: session.snapshot, trace: session.trace,
      ...(session.finished ? { timeline: session.trace.replace(/\.jsonl$/, ".timeline.jsonl") } : {}), traceStats: session.stats, ...extra
    }).catch(() => undefined);
  }

  private trace(session: Session, direction: Direction, type: string, data: unknown): void {
    const ms = Date.now() - session.started;
    // Polling and refresh streams repeat the same state; only a change is written, repeats are counted.
    if (direction === "out" || direction === "diag") {
      const key = streamKey(direction, type, data);
      const value = JSON.stringify(stable(data));
      const stream = session.streams.get(key);
      if (stream && stream.value === value) {
        stream.repeats++; stream.toMs = ms; session.stats.suppressed++;
        return;
      }
      if (stream) this.flushRepeats(session, stream);
      session.streams.set(key, { value, type, direction, repeats: 0, fromMs: ms, toMs: ms });
    }
    this.write(session, { at: this.now().toISOString(), ms, direction, type, data });
  }

  private flushRepeats(session: Session, stream: { type: string; direction: Direction; repeats: number; fromMs: number; toMs: number }): void {
    if (!stream.repeats) return;
    this.write(session, { at: this.now().toISOString(), ms: stream.toMs, direction: "repeat", type: stream.type,
      data: { of: stream.direction, unchangedRepeats: stream.repeats, fromMs: stream.fromMs, toMs: stream.toMs } });
    stream.repeats = 0;
  }

  private write(session: Session, entry: Record<string, unknown>): void {
    const line = JSON.stringify(entry) + "\n";
    session.stats.lines++;
    session.writes = session.writes.then(() => appendFile(session.trace, line, { mode: 0o600 })).catch(() => undefined);
  }

  /**
   * Writes of one file run in call order, each through its own temporary file, so a reader never sees
   * two overlapping writes mixed together or an older state replacing a newer one.
   */
  private writeJson(path: string, value: unknown): Promise<void> {
    const text = JSON.stringify(value, null, 1) + "\n";
    const write = (this.fileWrites.get(path) ?? Promise.resolve()).then(async () => {
      const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, text, { mode: 0o600 });
        await rename(temporary, path);
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => undefined);
        throw error;
      }
    });
    const settled = write.catch(() => undefined);
    this.fileWrites.set(path, settled);
    void settled.then(() => { if (this.fileWrites.get(path) === settled) this.fileWrites.delete(path); });
    return write;
  }
}

export function parseRequest(value: unknown): Request {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("request must be a JSON object");
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== 1) throw new Error("schemaVersion must be 1");
  if (typeof record.id !== "string" || !REQUEST_ID.test(record.id)) throw new Error("id must match [A-Za-z0-9._-]{1,80}");
  if (!["send", "snapshot", "clear", "status", "reload", "capture", "quota", "close", "reset-sandbox-view"].includes(String(record.action))) throw new Error("Unknown debug action");
  if (record.action === "reset-sandbox-view" && (typeof record.authorizationReference !== "string" || !record.authorizationReference.trim())) throw new Error("Sandbox reset needs an explicit authorization reference");
  const chat = record.chat === undefined ? DEFAULT_DEBUG_CHAT : record.chat;
  if (typeof chat !== "string" || !chat.trim()) throw new Error("chat must be a chat title or panel ID");
  const messages = record.messages ?? [];
  if (!Array.isArray(messages) || !messages.every(item => typeof item === "string" && item.trim())) throw new Error("messages must be non-empty strings");
  if (record.action === "send" && !messages.length) throw new Error("send needs at least one message");
  const gapMs = record.gapMs ?? 300;
  if (typeof gapMs !== "number" || !Number.isFinite(gapMs) || gapMs < 0) throw new Error("gapMs must be a non-negative number");
  const clicks = record.clicks ?? [];
  if (!Array.isArray(clicks) || clicks.length > 10 || !clicks.every(item => typeof item === "string" && item.trim() && item.length <= 200)) throw new Error("clicks must be up to 10 CSS selectors");
  const controls = record.controls ?? [];
  if (!Array.isArray(controls) || !controls.every(item => item && typeof item === "object" &&
      ["fill", "select"].includes(item.kind) && typeof item.selector === "string" && item.selector.trim() && typeof item.value === "string" &&
      Object.keys(item).every(key => ["kind", "selector", "value"].includes(key)))) throw new Error("controls must be fill/select values and CSS selectors");
  if (controls.length && (record.action !== "capture" || record.keep !== true)) throw new Error("Form controls require capture --keep");
  if (record.keep !== undefined && typeof record.keep !== "boolean") throw new Error("keep must be a boolean");
  if (record.follow !== undefined && typeof record.follow !== "boolean") throw new Error("follow must be a boolean");
  if (record.view !== undefined && (typeof record.view !== "string" || !/^[a-z]{1,20}$/.test(record.view))) throw new Error("view must be a control center screen name");
  const exhausted = record.exhausted ?? [];
  if (!Array.isArray(exhausted) || !exhausted.every(item => item === "codex" || item === "claude" || item === "antigravity")) throw new Error("exhausted must list codex, claude or antigravity");
  return { id: record.id, action: record.action as Action, chat: chat.trim(), messages: messages as string[], gapMs,
    ...(record.action === "reset-sandbox-view" ? { authorizationReference: record.authorizationReference as string } : {}),
    ...(clicks.length ? { clicks: clicks as string[] } : {}), ...(record.keep === true ? { keep: true } : {}),
    ...(controls.length ? { controls: controls as Request["controls"] } : {}),
    ...(record.follow === false ? { follow: false } : {}), ...(typeof record.view === "string" ? { view: record.view } : {}),
    ...(record.action === "quota" ? { exhausted: exhausted as string[] } : {}) };
}

/** One stream per direction, type and identity, so states of different runs or commands never collapse together. */
function streamKey(direction: string, type: string, data: unknown): string {
  const record = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const inner = (record.data && typeof record.data === "object" ? record.data : record) as Record<string, unknown>;
  return [direction, type, record.scope, inner.command, inner.panelId, inner.agentId, inner.runId, inner.messageId, inner.id].map(value => typeof value === "string" ? value : "").join("|");
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([key]) => !VOLATILE.has(key)).map(([key, item]) => [key, stable(item)]));
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => { const timer = setTimeout(resolve, ms); timer.unref?.(); });
}
