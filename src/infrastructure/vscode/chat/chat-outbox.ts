/** Durable composer inputs. A dispatch intent must reach storage before the runtime. */
import { randomUUID } from "node:crypto";
import type { Memento } from "vscode";
import type { ClientMessage, HostMessage } from "../../../protocol/messages";
import type { ExecutionMode, ExecutionOptions } from "../../../common/types/agent-runtime";
import type { AgentRuntimeClient, PreparedComposerDispatch } from "../../agent-factory/runtime/agent-client";

export type ComposerRequest = Extract<ClientMessage, { type: "chat.send" }>;
type Started = Extract<HostMessage, { type: "chat.started" }>;
type Dispatch = {
  method: "submit" | "send";
  args: Parameters<AgentRuntimeClient["send"]>;
  ids: string[];
  prepared?: PreparedComposerDispatch;
};
/** Why the host gave up on a queued input. Only an explicit retry resends a classified failure. */
export interface OutboxFailure { readonly kind: "dispatch"; readonly message: string; readonly at: string }
export interface OutboxEntry {
  request: ComposerRequest;
  executionMode: ExecutionMode;
  executionModeExplicit: boolean;
  receivedAt: string;
  scope?: { agentId?: string; conversationId?: string };
  phase: "queued" | "dispatching" | "accepted" | "failed" | "removed";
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

export class ChatOutbox {
  private writing: Promise<void> = Promise.resolve();
  private readonly recovering = new Map<string, Promise<Started | undefined>>();
  constructor(private readonly storage: Memento, private readonly key: string) {}

  entries(): Record<string, OutboxEntry> { return this.storage.get(this.key, {}); }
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
    let dismissed = false;
    await this.update(entries => {
      const entry = entries[id];
      if (!entry) { dismissed = true; return; }
      if (entry.started || entry.phase === "accepted") return;
      entries[id] = { ...entry, phase: "removed", dismissedAt: new Date().toISOString() };
      dismissed = true;
    });
    return dismissed;
  }
  async started(event: Started, acceptedAgentId?: string): Promise<void> {
    await this.update(entries => {
      if (entries[event.id]) entries[event.id] = { ...entries[event.id]!, phase: "accepted", started: event, dispatch: undefined,
        acceptedAgentId: acceptedAgentId ?? entries[event.id]!.acceptedAgentId };
    });
  }

  private async accept(dispatch: Dispatch, runId: string, guidance?: string): Promise<void> {
    await this.update(entries => {
      for (const id of dispatch.ids) {
        const entry = entries[id];
        if (!entry) continue;
        const request = entry.request;
        entry.phase = "accepted";
        entry.acceptedAgentId = dispatch.args[0];
        entry.dispatch = undefined;
        entry.started = { type: "chat.started", id, text: request.text, attachments: request.attachments,
          submission: { taskMode: request.execution.taskMode ?? "direct", businessMode: request.execution.businessMode ?? "normal",
            goal: request.execution.goal, runId, acceptedAt: new Date().toISOString(), ...(guidance ? { guidance } : {}) } };
      }
    });
  }

  /** Preserve real runtime methods' receiver; intercept only composer dispatches. */
  wrap(runtime: AgentRuntimeClient): AgentRuntimeClient {
    return new Proxy(runtime, { get: (target, property) => {
      if (property === "submit" || property === "send") return async (...args: Parameters<AgentRuntimeClient["send"]>) => {
        const execution = args[2];
        const ids = (execution.composerMessageIds ?? (execution.messageId ? [execution.messageId] : []))
          .filter(id => this.get(id));
        if (!ids.length) return target[property](...args);
        const prior = this.get(ids[0]!)!;
        if (prior.phase === "removed") throw new Error("Composer request was withdrawn");
        if (prior.started?.submission?.runId && prior.acceptedAgentId) return { agentId: prior.acceptedAgentId, runId: prior.started.submission.runId };
        // submit may explicitly reject agent_exists; the controller then sends to that same
        // session. Keep the durable identity across this fallback, including its new method.
        const options: ExecutionOptions = { ...execution, composerDispatchId: prior.dispatch?.args[2].composerDispatchId ?? `dispatch-${randomUUID()}` };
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
  recover(id: string, runtime: AgentRuntimeClient, retry = false): Promise<Started | undefined> {
    const entry = this.get(id);
    if (entry?.started) return Promise.resolve(entry.started);
    const dispatch = entry?.dispatch;
    if (!dispatch) return Promise.resolve(undefined);
    const key = dispatch.args[2].composerDispatchId!;
    const prior = this.recovering.get(key);
    if (prior) return prior.then(() => this.get(id)?.started);
    const operation = (async () => {
      if (!runtime.dispatchAcceptance) throw new Error("Runtime cannot reconcile dispatch identities");
      let accepted = await runtime.dispatchAcceptance(dispatch.args[0], key);
      if (!accepted && retry) {
        if (dispatch.prepared) {
          if (!runtime.dispatchPreparedComposer) throw new Error("Runtime cannot replay prepared composer requests");
          accepted = await runtime.dispatchPreparedComposer(dispatch.prepared);
        } else accepted = await runtime[dispatch.method](...dispatch.args);
      }
      if (accepted) await this.accept(dispatch, accepted.runId, accepted.preparationGuidance);
      return this.get(id)?.started;
    })();
    this.recovering.set(key, operation);
    void operation.finally(() => this.recovering.delete(key)).catch(() => undefined);
    return operation;
  }
}
