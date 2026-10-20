import type { ChatOutput, MessageRoute, PresentedRun } from "./output-presenter";

/** UI observations only. Cached observations never resume or complete an execution. */
export interface ConversationFlow {
  readonly chatId: string;
  readonly title: string;
  readonly routes: readonly FlowRoute[];
  readonly outputs: readonly FlowOutput[];
  /** Requests whose reported result the Human confirmed, by message ID: a UI record, never an execution state. */
  readonly acknowledged?: Readonly<Record<string, string>>;
}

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

export class MessageFlowStore {
  private readonly chats = new Map<string, ConversationFlow>();

  public constructor(saved: readonly ConversationFlow[] = []) {
    for (const chat of saved) {
      if (!chat || typeof chat.chatId !== "string" || !Array.isArray(chat.routes) || !Array.isArray(chat.outputs)) continue;
      this.chats.set(chat.chatId, { ...chat, routes: chat.routes.map(route => ({ ...route, restored: true })),
        outputs: chat.outputs.map(output => ({ ...output, restored: true })) });
    }
  }

  public record(chatId: string, title: string, event: { route: MessageRoute } | { output: ChatOutput }): void {
    const old = this.chats.get(chatId) ?? { chatId, title, routes: [], outputs: [] };
    if ("route" in event) {
      const route = event.route;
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
      const before = new Map(old.outputs.flatMap(item => item.runs as readonly SettledRun[]).map(run => [run.runId, run]));
      // Keep the first time a run was seen ending; a later replay of the same end does not move it.
      const runs = output.runs.map(run => {
        const known = before.get(run.runId)?.endedAt;
        return known || ended(run) ? { ...run, endedAt: known ?? now } : run;
      });
      this.chats.set(chatId, { ...old, title, outputs: [...old.outputs.filter(item => item.id !== output.id &&
        !item.runs.some(run => ids.has(run.runId))), { ...output, runs, observedAt: now }] });
    }
  }

  /** A renamed chat shows its current name on its recorded requests too; nothing else changes. */
  public rename(chatId: string, title: string): boolean {
    const chat = this.chats.get(chatId);
    if (!chat || chat.title === title) return false;
    this.chats.set(chatId, { ...chat, title });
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

  /** The runtime holds no run for this message (checked at `checkedAt`). */
  public markAbsent(chatId: string, messageId: string): boolean {
    const chat = this.chats.get(chatId);
    const route = chat?.routes.find(item => item.messageId === messageId);
    if (!chat || !route || route.runtimeCheck) return false;
    const checkedAt = new Date().toISOString();
    this.chats.set(chatId, { ...chat, routes: chat.routes.map(item => item === route ? { ...item, runtimeCheck: "absent" as const, checkedAt } : item) });
    return true;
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
