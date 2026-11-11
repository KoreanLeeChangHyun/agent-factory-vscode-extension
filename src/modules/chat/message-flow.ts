import type { ChatOutput, MessageRoute, PresentedRun } from "./output-presenter";

/** UI observations only. Cached observations never resume or complete an execution. */
export interface ConversationFlow {
  readonly chatId: string;
  readonly title: string;
  /**
   * The chat's role, independent of a conductor choosing direct execution for one message. `performer` is a Work or
   * Verification agent's own chat: it is not a conductor session and never becomes a work-tree session row.
   */
  readonly sessionRole?: "conductor" | "soloist" | "performer";
  /** User annotations for each exact Main session; these never change an execution identity or state. */
  readonly sessionLabels?: Readonly<Record<string, string>>;
  /**
   * Fixed address numbers for each exact Main session (Human request 2026-11-08, message 1082973c): conductor sessions
   * A01, A02, … and soloist sessions S001, S002, …, so the Human can tell a session by its number. They are given in
   * first-seen order across the project and never reused; they never change an execution identity or state.
   */
  readonly sessionNumbers?: Readonly<Record<string, string>>;
  /**
   * Standing announcements the Human gave every owner session of this conductor chat (Human 2026-11-10, messages
   * 3900075d and 59bae57b). Each is the Human's own words, sent with every message to an owner until removed.
   */
  readonly notices?: readonly ChatNotice[];
  /**
   * Owner sessions the Human closed, with the close time (Human 2026-11-10, message 79079e3b): they receive no new
   * message and leave the tabs; their records stay and their numbers are never reused.
   */
  readonly closedSessions?: Readonly<Record<string, string>>;
  readonly routes: readonly FlowRoute[];
  readonly outputs: readonly FlowOutput[];
  /** Requests whose reported result the Human confirmed, by message ID: a UI record, never an execution state. */
  readonly acknowledged?: Readonly<Record<string, string>>;
  /** Explicitly removed unsent queries; stale chat observations must not restore them. */
  readonly dismissed?: Readonly<Record<string, true>>;
}

/** One standing announcement to a conductor chat's owners. */
export interface ChatNotice { readonly id: string; readonly text: string; readonly createdAt: string }
export const NOTICE_LIMIT = 20;
export const NOTICE_TEXT_LIMIT = 2_000;

/**
 * A route as this store keeps it. `runtimeCheck: "absent"` records that the runtime was read and holds no run for this
 * message; it is evidence that the message never started, not a reason to start it.
 */
export type FlowRoute = MessageRoute & { readonly restored?: boolean; readonly runtimeCheck?: "absent"; readonly checkedAt?: string };
/** An output with the host time it was recorded; restored outputs come from the saved snapshot. */
export type FlowOutput = ChatOutput & { readonly restored?: boolean; readonly observedAt?: string };

/**
 * A run's state read again from the runtime after no chat observes it; its answer text is not part of this read.
 * `recovered` marks a run found by its message reference in the runtime record, not observed by a chat;
 * `endedAt` is the host time this store first saw the run end.
 */
export type SettledRun = PresentedRun & { readonly settled?: true; readonly recovered?: true; readonly endedAt?: string };

/** Runtime states that end a run's own execution. A Human decision is an end state of the run, not a completion. */
const SETTLED_STATES = new Set(["completed", "needs-human-decision", "failed", "cancelled"]);
/** Settled observations come from the runtime record, not from the chat that started them. */
const SETTLED_PRODUCER = "runtime-status";
const RECOVERED_PRODUCER = "runtime-recovery";
const ended = (run: PresentedRun): boolean => run.final || SETTLED_STATES.has(run.status);
const runKey = (run: Pick<PresentedRun, "agentId" | "runId">): string => JSON.stringify([run.agentId, run.runId]);
type RunExecution = Pick<PresentedRun, "model" | "reasoningEffort">;
const fillExecution = (run: PresentedRun, metadata: RunExecution): PresentedRun => {
  const model = run.model || metadata.model;
  const reasoningEffort = run.reasoningEffort || (!run.model || !metadata.model || run.model === metadata.model ? metadata.reasoningEffort : undefined);
  return model === run.model && reasoningEffort === run.reasoningEffort ? run : { ...run, model, reasoningEffort };
};

/** Session number prefix and minimum digits by chat role. */
const SESSION_NUMBERS = { conductor: { prefix: "A", width: 2 }, soloist: { prefix: "S", width: 3 } } as const;

export class MessageFlowStore {
  private readonly chats = new Map<string, ConversationFlow>();
  private readonly highest = { A: 0, S: 0 };

  public constructor(saved: readonly ConversationFlow[] = []) {
    for (const chat of saved) {
      if (!chat || typeof chat.chatId !== "string" || !Array.isArray(chat.routes) || !Array.isArray(chat.outputs)) continue;
      this.chats.set(chat.chatId, { ...chat, routes: chat.routes.map(route => ({ ...route, restored: true })),
        outputs: chat.outputs.map(output => ({ ...output, restored: true })) });
      for (const value of Object.values(chat.sessionNumbers ?? {})) {
        const match = /^([AS])(\d+)$/.exec(String(value)), prefix = match?.[1] as "A" | "S" | undefined;
        if (match && prefix) this.highest[prefix] = Math.max(this.highest[prefix], Number(match[2]));
      }
    }
    this.numberSessions([...this.chats.keys()]);
  }

  /** Give every conductor or soloist session of these chats its next number, earliest first; numbers are never reused. */
  private numberSessions(chatIds: readonly string[]): void {
    const pending: { chatId: string; agentId: string; at: number; order: number }[] = [];
    for (const chatId of chatIds) {
      const chat = this.chats.get(chatId);
      if (chat?.sessionRole !== "conductor" && chat?.sessionRole !== "soloist") continue;
      const seen = new Map<string, number>();
      const note = (agentId: string | undefined, at: string | undefined): void => {
        if (!agentId || chat.sessionNumbers?.[agentId]) return;
        const time = Date.parse(at ?? ""), value = Number.isFinite(time) ? time : Infinity;
        if (!seen.has(agentId) || value < seen.get(agentId)!) seen.set(agentId, value);
      };
      for (const route of chat.routes) note(route.agentId, route.observedAt);
      for (const output of chat.outputs) for (const run of output.runs) note(run.agentId, output.observedAt);
      for (const [agentId, at] of seen) pending.push({ chatId, agentId, at, order: pending.length });
    }
    pending.sort((a, b) => (a.at === b.at ? 0 : a.at < b.at ? -1 : 1) || a.order - b.order);
    for (const item of pending) {
      const chat = this.chats.get(item.chatId)!, format = SESSION_NUMBERS[chat.sessionRole as "conductor" | "soloist"];
      const value = format.prefix + String(++this.highest[format.prefix]).padStart(format.width, "0");
      this.chats.set(item.chatId, { ...chat, sessionNumbers: { ...chat.sessionNumbers, [item.agentId]: value } });
    }
  }

  public sessionNumber(chatId: string, agentId: string): string | undefined {
    const numbers = this.chats.get(chatId)?.sessionNumbers;
    return numbers && Object.hasOwn(numbers, agentId) && typeof numbers[agentId] === "string" ? numbers[agentId] : undefined;
  }

  public record(chatId: string, title: string, event: { route: MessageRoute } | { output: ChatOutput }): void {
    const old = this.chats.get(chatId) ?? { chatId, title, routes: [], outputs: [] };
    if ("route" in event) {
      const route = event.route;
      if (old.dismissed?.[route.messageId]) return;
      const previous = old.routes.find(item => item.messageId === route.messageId);
      if (previous?.producer === route.producer && previous.revision >= route.revision && !previous.restored) return;
      this.chats.set(chatId, { ...old, title, routes: previous
        ? old.routes.map(item => item.messageId === route.messageId ? route : item) : [...old.routes, route] });
    } else {
      const output = event.output;
      const previous = old.outputs.find(item => item.id === output.id);
      if (previous?.producer === output.producer && previous.revision >= output.revision && !previous.restored) return;
      const ids = new Set(output.runs.map(run => run.runId));
      const now = new Date().toISOString();
      const before = new Map(old.outputs.flatMap(item => item.runs as readonly SettledRun[]).map(run => [runKey(run), run]));
      // Keep the first time a run was seen ending; a later replay of the same end does not move it.
      const runs = output.runs.map(run => {
        const previousRun = before.get(runKey(run)), known = previousRun?.endedAt;
        const captured = previousRun ? fillExecution(run, previousRun) : run;
        return known || ended(run) ? { ...captured, endedAt: known ?? now } : captured;
      });
      this.chats.set(chatId, { ...old, title, outputs: [...old.outputs.filter(item => item.id !== output.id &&
        !item.runs.some(run => ids.has(run.runId))), { ...output, runs, observedAt: now }] });
    }
    this.numberSessions([chatId]);
  }

  /** A renamed chat shows its current name on its recorded requests too; nothing else changes. */
  public rename(chatId: string, title: string, sessionRole?: ConversationFlow["sessionRole"]): boolean {
    const chat = this.chats.get(chatId);
    if (!chat || chat.title === title && (sessionRole === undefined || chat.sessionRole === sessionRole)) return false;
    this.chats.set(chatId, { ...chat, title, ...(sessionRole ? { sessionRole } : {}) });
    this.numberSessions([chatId]);
    return true;
  }

  /**
   * The role the Human assigned to this exact session: the area of work it is responsible for (Human 2026-11-08,
   * proposal "지휘자 역할 부여"). It is stored as the session's label.
   */
  public sessionRole(chatId: string, agentId: string): string | undefined {
    const labels = this.chats.get(chatId)?.sessionLabels;
    return labels && Object.hasOwn(labels, agentId) && typeof labels[agentId] === "string" ? labels[agentId] : undefined;
  }

  /** The session's number, then its role: the name the router matches when the Human addresses a session. */
  public sessionLabel(chatId: string, agentId: string): string | undefined {
    return [this.sessionNumber(chatId, agentId), this.sessionRole(chatId, agentId)].filter(Boolean).join(" · ") || undefined;
  }

  /** Only an observed conductor of this chat can be annotated. An empty label removes the annotation. */
  public setSessionLabel(chatId: string, agentId: string, label: string): boolean {
    const chat = this.chats.get(chatId);
    if (!chat || chat.sessionRole === "soloist" || chat.sessionRole === "performer" || typeof label !== "string" || /[\r\n\0]/.test(label)
      || !chat.routes.some(route => route.agentId === agentId) && !chat.outputs.some(output => output.runs.some(run => run.agentId === agentId))) return false;
    const sessionLabels = { ...chat.sessionLabels };
    if (label.trim()) sessionLabels[agentId] = label.trim(); else delete sessionLabels[agentId];
    this.chats.set(chatId, { ...chat, sessionLabels });
    return true;
  }

  /** The conductor chat's standing announcements, oldest first. */
  public notices(chatId: string): readonly ChatNotice[] {
    const notices = this.chats.get(chatId)?.notices;
    return Array.isArray(notices) ? notices.filter(item => item && typeof item.id === "string" && typeof item.text === "string" && typeof item.createdAt === "string") : [];
  }

  /** Adds an announcement to an observed conductor chat; a soloist or performer chat has no owners to tell. */
  public addNotice(chatId: string, notice: ChatNotice): boolean {
    const chat = this.chats.get(chatId), text = notice.text.trim();
    if (!chat || chat.sessionRole === "soloist" || chat.sessionRole === "performer" || !text || text.length > NOTICE_TEXT_LIMIT
      || this.notices(chatId).length >= NOTICE_LIMIT || this.notices(chatId).some(item => item.id === notice.id)) return false;
    this.chats.set(chatId, { ...chat, notices: [...this.notices(chatId), { id: notice.id, text, createdAt: notice.createdAt }] });
    return true;
  }

  /** Removes one announcement; an unknown ID changes nothing. */
  public removeNotice(chatId: string, id: string): boolean {
    const chat = this.chats.get(chatId), notices = this.notices(chatId);
    if (!chat || !notices.some(item => item.id === id)) return false;
    this.chats.set(chatId, { ...chat, notices: notices.filter(item => item.id !== id) });
    return true;
  }

  public sessionClosed(chatId: string, agentId: string): boolean {
    const closed = this.chats.get(chatId)?.closedSessions;
    return Boolean(closed && Object.hasOwn(closed, agentId));
  }

  /**
   * Closes or reopens one numbered owner session of a conductor chat. The chat's primary session (its own conversation)
   * stays open: the chat answers through it when no other session can.
   */
  public setSessionClosed(chatId: string, agentId: string, closed: boolean, at = new Date().toISOString()): boolean {
    const chat = this.chats.get(chatId);
    if (!chat || chat.sessionRole !== "conductor" || !chat.sessionNumbers?.[agentId] || !/-c\d+$/.test(agentId)
      || this.sessionClosed(chatId, agentId) === closed) return false;
    const closedSessions = { ...chat.closedSessions };
    if (closed) closedSessions[agentId] = at; else delete closedSessions[agentId];
    this.chats.set(chatId, { ...chat, closedSessions });
    return true;
  }

  /** Runs still shown as unfinished: a closed chat no longer reports their end, so the host reads it again. */
  public unfinished(): readonly { readonly agentId: string; readonly runId: string }[] {
    const runs = new Map<string, { agentId: string; runId: string }>();
    for (const chat of this.chats.values()) for (const output of chat.outputs) for (const run of output.runs as readonly SettledRun[]) {
      if (!run.final && !run.settled && run.agentId && run.runId) runs.set(JSON.stringify([run.agentId, run.runId]), { agentId: run.agentId, runId: run.runId });
    }
    return [...runs.values()];
  }

  /** Older snapshots did not retain execution options, including for already completed runs. */
  public missingExecution(): readonly { readonly agentId: string; readonly runId: string }[] {
    const runs = new Map<string, { agentId: string; runId: string }>();
    for (const chat of this.chats.values()) for (const output of chat.outputs) for (const run of output.runs) {
      if (run.agentId && run.runId && (!run.model || !run.reasoningEffort)) runs.set(runKey(run), { agentId: run.agentId, runId: run.runId });
    }
    return [...runs.values()];
  }

  /** Metadata changes no run status, output provenance, answer or observation revision. */
  public fillExecution(agentId: string, runId: string, metadata: RunExecution): boolean {
    let changed = false;
    for (const [chatId, chat] of this.chats) {
      let touched = false;
      const outputs = chat.outputs.map(output => {
        const runs = output.runs.map(run => {
          const filled = run.agentId === agentId && run.runId === runId ? fillExecution(run, metadata) : run;
          if (filled !== run) touched = changed = true;
          return filled;
        });
        return runs.some((run, index) => run !== output.runs[index]) ? { ...output, runs } : output;
      });
      if (touched) this.chats.set(chatId, { ...chat, outputs });
    }
    return changed;
  }

  /**
   * Record a run's recorded end state. Only an end state settles a run; a later chat observation of the same output,
   * which carries the answer text, still replaces this one. Returns whether any observation changed.
   */
  public settle(agentId: string, runId: string, status: string): boolean {
    if (!SETTLED_STATES.has(status)) return false;
    let changed = false;
    for (const [chatId, chat] of this.chats) {
      let touched = false;
      const outputs = chat.outputs.map(output => {
        if (!output.runs.some(run => run.agentId === agentId && run.runId === runId && !run.final && !(run as SettledRun).settled)) return output;
        touched = changed = true;
        const runs = output.runs.map(run => run.agentId === agentId && run.runId === runId && !run.final
          ? { ...run, status, settled: true as const, endedAt: (run as SettledRun).endedAt ?? new Date().toISOString() } : run);
        // A cached output becomes current once none of its runs depends on a lost observation.
        const current = runs.every(run => run.final || (run as SettledRun).settled);
        return { ...output, producer: SETTLED_PRODUCER, revision: output.revision + 1, runs, restored: output.restored && !current ? true : undefined };
      });
      if (touched) this.chats.set(chatId, { ...chat, outputs });
    }
    return changed;
  }

  /** Cached routed messages that no observed run carries and the runtime was not yet asked about. */
  public unlinked(): readonly { readonly chatId: string; readonly messageId: string; readonly agentId?: string }[] {
    const result: { chatId: string; messageId: string; agentId?: string }[] = [];
    for (const chat of this.chats.values()) {
      const carried = new Set(chat.outputs.flatMap(output => output.runs.flatMap(run => run.messageIds ?? [])));
      for (const route of chat.routes) {
        // An open chat still reports its own messages; only a cached message that no chat observes any more is asked about.
        if (carried.has(route.messageId) || route.runtimeCheck || !route.restored) continue;
        result.push({ chatId: chat.chatId, messageId: route.messageId, ...(route.agentId ? { agentId: route.agentId } : {}) });
      }
    }
    return result;
  }

  /**
   * Bind a message to the run the runtime records for it (its request carries the message reference). Only a missing
   * link is added; an observed run is never replaced. Returns whether anything changed.
   */
  public link(chatId: string, messageId: string, run: { readonly agentId: string; readonly runId: string; readonly status: string }): boolean {
    const chat = this.chats.get(chatId);
    if (!chat || chat.outputs.some(output => output.runs.some(item => item.runId === run.runId || (item.messageIds ?? []).includes(messageId)))) return false;
    const route = chat.routes.find(item => item.messageId === messageId);
    const now = new Date().toISOString();
    const settled = SETTLED_STATES.has(run.status);
    const recovered: SettledRun = { agentId: run.agentId, runId: run.runId, request: route?.request ?? "", messageIds: [messageId],
      status: run.status, text: "", final: false, conflicts: [], recovered: true, ...(settled ? { settled: true as const, endedAt: now } : {}) };
    this.chats.set(chatId, { ...chat, outputs: [...chat.outputs, { id: `output-${run.runId}`, producer: RECOVERED_PRODUCER, revision: 1,
      runs: [recovered], observedAt: now, ...(settled ? {} : { restored: true }) }] });
    return true;
  }

  /**
   * Add an engine report run the runtime records for a conductor run, when no chat observed it. A report has no message
   * reference; its request keeps the report marker and the parent run so the request ledger attaches it.
   */
  public linkReport(chatId: string, run: { readonly agentId: string; readonly runId: string; readonly status: string },
    parent: { readonly agentId: string; readonly runId: string }): boolean {
    const chat = this.chats.get(chatId);
    if (!chat) return false;
    const request = `[Engine workflow result — not a new Human request]\n${JSON.stringify({ parentAgentId: parent.agentId, parentRunId: parent.runId })}`;
    const same = (item: PresentedRun) => item.agentId === run.agentId && item.runId === run.runId;
    if (chat.outputs.some(output => output.runs.some(same))) {
      // A report restored from the conversation history keeps only its displayed text; the runtime record names the
      // run it continues, so give it the report index the request ledger reads.
      const unbound = (item: PresentedRun) => same(item) && !item.messageIds?.length && !item.request?.startsWith("[Engine workflow result — not a new Human request]");
      if (!chat.outputs.some(output => output.runs.some(unbound))) return false;
      this.chats.set(chatId, { ...chat, outputs: chat.outputs.map(output => output.runs.some(unbound)
        ? { ...output, revision: output.revision + 1, runs: output.runs.map(item => unbound(item) ? { ...item, request } : item) } : output) });
      return true;
    }
    const now = new Date().toISOString();
    const settled = SETTLED_STATES.has(run.status);
    const recovered: SettledRun = { agentId: run.agentId, runId: run.runId, request, messageIds: [],
      status: run.status, text: "", final: false, conflicts: [], recovered: true, ...(settled ? { settled: true as const, endedAt: now } : {}) };
    this.chats.set(chatId, { ...chat, outputs: [...chat.outputs, { id: `output-${run.runId}`, producer: RECOVERED_PRODUCER, revision: 1,
      runs: [recovered], observedAt: now, ...(settled ? {} : { restored: true }) }] });
    return true;
  }

  /** The runtime holds no run for this message (checked at `checkedAt`). */
  public markAbsent(chatId: string, messageId: string): boolean {
    const chat = this.chats.get(chatId);
    const route = chat?.routes.find(item => item.messageId === messageId);
    if (!chat || !route || route.runtimeCheck) return false;
    const checkedAt = new Date().toISOString();
    this.chats.set(chatId, { ...chat, routes: chat.routes.map(item => item === route ? { ...item, runtimeCheck: "absent" as const, checkedAt } : item) });
    return true;
  }

  /** Only a terminal, unassigned query with no execution can be removed from this UI history. */
  public pending(chatId: string, messageId: string): FlowRoute | undefined {
    const chat = this.chats.get(chatId);
    if (!chat || chat.dismissed?.[messageId] || chat.outputs.some(output => output.runs.some(run => (run.messageIds ?? []).includes(messageId)))) return undefined;
    return chat.routes.find(route => route.messageId === messageId && !route.agentId && ["failed", "cancelled"].includes(route.status));
  }

  public dismissPending(chatId: string, messageId: string): boolean {
    if (!this.pending(chatId, messageId)) return false;
    const chat = this.chats.get(chatId)!;
    this.chats.set(chatId, { ...chat, routes: chat.routes.filter(route => route.messageId !== messageId),
      dismissed: { ...chat.dismissed, [messageId]: true } });
    return true;
  }

  /** A failed UI persistence write leaves the removal available for another explicit attempt. */
  public restorePending(chatId: string, route: FlowRoute, index: number): void {
    const chat = this.chats.get(chatId);
    if (!chat?.dismissed?.[route.messageId]) return;
    const dismissed = { ...chat.dismissed }, routes = [...chat.routes];
    delete dismissed[route.messageId];
    routes.splice(Math.min(index, routes.length), 0, route);
    this.chats.set(chatId, { ...chat, routes, dismissed });
  }

  /** The Human confirmed this request's reported result. Idempotent; it changes no execution state. */
  public acknowledge(chatId: string, messageId: string): boolean {
    const chat = this.chats.get(chatId);
    if (!chat || chat.acknowledged?.[messageId]) return false;
    if (!chat.routes.some(route => route.messageId === messageId) && !chat.outputs.some(output => output.runs.some(run => (run.messageIds ?? []).includes(messageId)))) return false;
    this.chats.set(chatId, { ...chat, acknowledged: { ...chat.acknowledged, [messageId]: new Date().toISOString() } });
    return true;
  }

  public snapshot(): readonly ConversationFlow[] { return [...this.chats.values()]; }
}
