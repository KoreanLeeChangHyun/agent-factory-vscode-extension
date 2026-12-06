/**
 * Durable composer inputs that no run has confirmed yet (unit E11): received, being dispatched, failed before a run
 * took them, or withdrawn. A dispatch intent reaches storage before the runtime; a send a run accepted leaves the
 * outbox (the plugin's run and queue ledger records keep it). Entries an older host kept as accepted are dropped.
 */
import { randomUUID } from "node:crypto";
import type { ClientMessage, HostMessage } from "../../protocol/messages";
import type { ExecutionMode, ExecutionOptions } from "../../common/types/agent-runtime";
import type { ComposerRuntime, DispatchArguments, PreparedDispatch, QueueStorage } from "./ports";

export type ComposerRequest = Extract<ClientMessage, { type: "chat.send" }>;
type Started = Extract<HostMessage, { type: "chat.started" }>;
type Dispatch = {
  method: "submit" | "send";
  args: DispatchArguments;
  ids: string[];
  prepared?: PreparedDispatch;
};
/** Why the host gave up on a queued input. Only an explicit retry resends a classified failure. */
export interface OutboxFailure { readonly kind: "dispatch"; readonly message: string; readonly at: string }
export interface OutboxEntry {
  request: ComposerRequest;
  executionMode: ExecutionMode;
  executionModeExplicit: boolean;
  receivedAt: string;
  scope?: { agentId?: string; conversationId?: string };
  phase: "queued" | "dispatching" | "failed" | "removed";
  /** Set when the Human cleared a send whose acceptance could not be confirmed; its dispatch record is kept. */
  dismissedAt?: string;
  dispatch?: Dispatch;
  started?: Started;
  acceptedAgentId?: string;
  failure?: OutboxFailure;
}

/**
 * Failed without a recorded reason and without any dispatch attempt: an earlier host marked
 * recovered input as failed merely because it found no acceptance record. That input was never
 * sent, so recovery verifies acceptance again and returns a confirmed-unsent input to the queue.
 */
export function unclassifiedFailure(entry: OutboxEntry | undefined): entry is OutboxEntry {
  return entry?.phase === "failed" && !entry.failure && !entry.dispatch && !entry.started;
}

/** An entry an older host kept after a run accepted it. */
function confirmed(entry: OutboxEntry | undefined): boolean {
  return Boolean(entry?.started) || (entry?.phase as string | undefined) === "accepted";
}

export class ChatOutbox {
  private writing: Promise<void> = Promise.resolve();
  private readonly recovering = new Map<string, Promise<Started[]>>();
  constructor(private readonly storage: QueueStorage, private readonly key: string) {}

  entries(): Record<string, OutboxEntry> {
    const stored = this.storage.get<Record<string, OutboxEntry>>(this.key, {});
    return Object.fromEntries(Object.entries(stored).filter(([, entry]) => !confirmed(entry)));
  }
  get(id: string): OutboxEntry | undefined { return this.entries()[id]; }

  private update(change: (entries: Record<string, OutboxEntry>) => void): Promise<void> {
    const write = this.writing.then(async () => {
      const entries = structuredClone(this.entries());
      change(entries);
      await this.storage.update(this.key, entries);
    });
    this.writing = write.catch(() => undefined);
    return write;
  }

  async enqueue(request: ComposerRequest, executionMode: ExecutionMode, executionModeExplicit: boolean, scope?: OutboxEntry["scope"]): Promise<void> {
    await this.update(entries => {
      const existing = entries[request.id];
      if (existing && !["failed", "removed"].includes(existing.phase)) return;
      entries[request.id] = { request, executionMode, executionModeExplicit, scope: scope ?? existing?.scope, receivedAt: existing?.receivedAt ?? new Date().toISOString(), phase: "queued" };
    });
  }

  /** The chat's primary session started a new conversation by itself; its waiting inputs stay this chat's (Human 2026-11-15). */
  async rescope(from: string, to: string): Promise<void> {
    await this.update(entries => {
      for (const entry of Object.values(entries)) if (entry.scope?.conversationId === from) entry.scope = { ...entry.scope, conversationId: to };
    });
  }

  async fail(id: string, failure?: OutboxFailure): Promise<void> {
    await this.update(entries => {
      if (entries[id]?.phase === "queued") entries[id] = { ...entries[id]!, phase: "failed", ...(failure ? { failure } : {}) };
    });
  }
  async remove(id: string): Promise<void> {
    await this.update(entries => {
      if (entries[id] && ["queued", "failed"].includes(entries[id]!.phase)) entries[id]!.phase = "removed";
    });
  }
  /**
   * Close the record of a send whose acceptance cannot be confirmed. Nothing is resent or cancelled: an entry that
   * was already accepted stays accepted, and the dispatch identity is kept for later inspection.
   */
  async dismiss(id: string): Promise<boolean> {
    // An older host's record of an accepted send is not an unconfirmed one to close.
    if (confirmed(this.storage.get<Record<string, OutboxEntry>>(this.key, {})[id])) return false;
    let dismissed = false;
    await this.update(entries => {
      const entry = entries[id];
      if (!entry) { dismissed = true; return; }
      if (confirmed(entry)) return;
      entries[id] = { ...entry, phase: "removed", dismissedAt: new Date().toISOString() };
      dismissed = true;
    });
    return dismissed;
  }
  /** A run accepted the input: it leaves the outbox. */
  async started(event: Started): Promise<void> {
    await this.update(entries => { delete entries[event.id]; });
  }

  /** A run accepted the dispatch: its inputs leave the outbox; the acceptance is returned for the view. */
  private async accept(dispatch: Dispatch, runId: string, guidance?: string): Promise<Started[]> {
    const accepted: Started[] = [];
    await this.update(entries => {
      for (const id of dispatch.ids) {
        const request = entries[id]?.request;
        if (!request) continue;
        accepted.push({ type: "chat.started", id, text: request.text, attachments: request.attachments,
          submission: { taskMode: request.execution.taskMode ?? "direct", businessMode: request.execution.businessMode ?? "normal",
            goal: request.execution.goal, runId, acceptedAt: new Date().toISOString(), ...(guidance ? { guidance } : {}) } });
        delete entries[id];
      }
    });
    return accepted;
  }

  /** Preserve real runtime methods' receiver; intercept only composer dispatches. */
  wrap<TRuntime extends ComposerRuntime>(runtime: TRuntime): TRuntime {
    return new Proxy(runtime, { get: (target, property) => {
      if (property === "submit" || property === "send") return async (...args: DispatchArguments) => {
        const execution = args[2];
        const ids = (execution.composerMessageIds ?? (execution.messageId ? [execution.messageId] : []))
          .filter(id => this.get(id));
        if (!ids.length) return target[property](...args);
        const prior = this.get(ids[0]!)!;
        if (prior.phase === "removed") throw new Error("Composer request was withdrawn");
        // submit may explicitly reject agent_exists; the controller then sends to that same
        // session. Keep the durable identity across this fallback, including its new method.
        // A queue ledger batch arrives with its own identity (`dispatch-queue-…`); the run must carry it, or the ledger
        // never sees the batch taken and offers it again (observed 2026-12-05: every Human message ran twice).
        const options: ExecutionOptions = { ...execution, composerDispatchId: execution.composerDispatchId ?? prior.dispatch?.args[2].composerDispatchId ?? `dispatch-${randomUUID()}` };
        const dispatch: Dispatch = { method: property, args: [args[0], args[1], options, args[3]], ids };
        if (target.prepareComposerDispatch && target.dispatchPreparedComposer) {
          dispatch.prepared = await target.prepareComposerDispatch(property, ...dispatch.args);
        }
        await this.update(entries => {
          for (const id of ids) {
            const current = entries[id];
            if (!current || current.phase === "removed") throw new Error("Composer request was withdrawn");
            if (current.phase !== "queued" && current.dispatch?.args[2].composerDispatchId !== options.composerDispatchId) {
              throw new Error("Composer request already has a dispatch owner");
            }
          }
          for (const id of ids) entries[id] = { ...entries[id]!, phase: "dispatching", dispatch };
        });
        const accepted = dispatch.prepared ? await target.dispatchPreparedComposer!(dispatch.prepared) : await target[property](...dispatch.args);
        await this.accept(dispatch, accepted.runId, accepted.preparationGuidance);
        return accepted;
      };
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    } });
  }

  /** Query first. An explicit retry reuses the exact target and dispatch identity. */
  recover(id: string, runtime: ComposerRuntime, retry = false): Promise<Started | undefined> {
    const dispatch = this.get(id)?.dispatch;
    if (!dispatch) return Promise.resolve(undefined);
    const key = dispatch.args[2].composerDispatchId!;
    const prior = this.recovering.get(key);
    if (prior) return prior.then(accepted => accepted.find(event => event.id === id));
    const operation = (async () => {
      if (!runtime.dispatchAcceptance) throw new Error("Runtime cannot reconcile dispatch identities");
      let accepted = await runtime.dispatchAcceptance(dispatch.args[0], key);
      if (!accepted && retry) {
        if (dispatch.prepared) {
          if (!runtime.dispatchPreparedComposer) throw new Error("Runtime cannot replay prepared composer requests");
          accepted = await runtime.dispatchPreparedComposer(dispatch.prepared);
        } else accepted = await runtime[dispatch.method](...dispatch.args);
      }
      return accepted ? await this.accept(dispatch, accepted.runId, accepted.preparationGuidance) : [];
    })();
    this.recovering.set(key, operation);
    void operation.finally(() => this.recovering.delete(key)).catch(() => undefined);
    return operation.then(accepted => accepted.find(event => event.id === id));
  }
}
