import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SemanticModelRole } from "../../common/types/agent-models";
import type { ExecutionOptions } from "../../common/types/agent-runtime";
import { streamBotTurn, type BotSession } from "./bot-stream";
import { inferChatSemanticsObserved, type InferenceAttempt } from "./chat-inference";

interface Slot {
  session: BotSession;
  signature?: string;
  compacting?: AbortController;
}
interface Pair {
  readonly slots: [Slot, Slot];
  active: number;
  tail: Promise<unknown>;
}

export interface SemanticSessionEvent {
  readonly role: SemanticModelRole;
  readonly slot: "A" | "B";
  readonly phase: "started" | "completed" | "compacting" | "compacted" | "failed" | "compaction-failed";
  readonly sessionId?: string;
  readonly error?: string;
}

/**
 * Two provider sessions per role, one processing requests at a time. Router and output queues are independent.
 * The settled slot compacts in the background; new requests immediately use its peer. Every role prompt contains
 * its complete authoritative input, so a peer never needs to wait for a checkpoint or read an executing session.
 * These tool-free provider identities are separate from the managed conductor/performer sessions.
 */
export class ChatSemanticSessions {
  private readonly pairs = new Map<SemanticModelRole, Pair>();
  private readonly jobs = new Set<Promise<unknown>>();
  private readonly controllers = new Set<AbortController>();
  private directory?: Promise<string>;
  private disposed = false;

  public constructor(
    private readonly observe: (event: SemanticSessionEvent) => void = () => {},
    private readonly infer = inferChatSemanticsObserved,
    private readonly stream = streamBotTurn
  ) {}

  public run(role: SemanticModelRole, prompt: string, schema: object, execution: ExecutionOptions, signal: AbortSignal,
    observeAttempt?: (attempt: InferenceAttempt) => void): Promise<unknown> {
    let pair = this.pairs.get(role);
    if (!pair) {
      pair = { slots: [{ session: {} }, { session: {} }], active: 0, tail: Promise.resolve() };
      this.pairs.set(role, pair);
    }
    const owner = pair;
    const job = owner.tail.then(async () => {
      if (this.disposed || signal.aborted) throw new Error("Semantic inference cancelled");
      // If both slots are compacting, retire only standby maintenance, never block or cancel an input request.
      if (owner.slots[owner.active]!.compacting) owner.active = 1 - owner.active;
      const slot = owner.slots[owner.active]!;
      if (slot.compacting) { slot.compacting.abort(); slot.compacting = undefined; slot.session = {}; }
      const signature = JSON.stringify([execution.model, execution.reasoningEffort, execution.fast]);
      if (slot.signature !== signature) { slot.session = {}; slot.signature = signature; }
      const native = slot.session;
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.addEventListener("abort", cancel, { once: true });
      this.controllers.add(controller);
      const event = (phase: SemanticSessionEvent["phase"], error?: unknown) => this.observe({ role,
        slot: owner.slots.indexOf(slot) === 0 ? "A" : "B", phase, sessionId: native.id,
        ...(error ? { error: error instanceof Error ? error.message : String(error) } : {}) });
      try {
        const directory = await (this.directory ??= mkdtemp(join(tmpdir(), "agent-factory-semantic-sessions-")));
        if (this.disposed || signal.aborted) throw new Error("Semantic inference cancelled");
        event("started");
        const value = await this.infer(prompt, schema, execution, controller.signal, observeAttempt, { session: native, directory });
        event("completed");
        // Reserve headroom for the next prompt and the provider's own compaction. This is a maintenance trigger,
        // never a limit on input size, history, execution time or result retention.
        if (native.id && native.context && native.context.usedTokens >= native.context.contextWindowTokens * .7) {
          owner.active = 1 - owner.active;
          const compact = new AbortController();
          slot.compacting = compact;
          this.controllers.add(compact);
          event("compacting");
          const provider = execution.model?.startsWith("claude-") ? "claude" : "codex";
          const maintenance = this.stream(provider, "/compact", {}, execution.model!, directory, compact.signal, () => {},
            { isolated: true, session: native, compact: true, reasoningEffort: execution.reasoningEffort, fast: execution.fast })
            .then(() => { if (!compact.signal.aborted) { native.context = undefined; event("compacted"); } }, error => {
              if (!compact.signal.aborted) { event("compaction-failed", error); if (slot.session === native) slot.session = {}; }
            }).finally(() => {
              if (slot.compacting === compact) slot.compacting = undefined;
              this.controllers.delete(compact);
            });
          this.track(maintenance);
        }
        return value;
      } catch (error) {
        event("failed", error);
        // A failed/aborted native turn is not safe to resume. Its immutable provider record remains intact.
        if (slot.session === native) slot.session = {};
        throw error;
      } finally {
        signal.removeEventListener("abort", cancel);
        this.controllers.delete(controller);
      }
    });
    owner.tail = job.catch(() => {});
    this.track(job);
    return job;
  }

  private track(job: Promise<unknown>): void {
    this.jobs.add(job);
    void job.then(() => this.jobs.delete(job), () => this.jobs.delete(job));
  }

  public dispose(): Promise<void> {
    this.disposed = true;
    for (const controller of this.controllers) controller.abort();
    // Directory cleanup follows process settlement, so it cannot race a provider's session persistence.
    return Promise.allSettled([...this.jobs]).then(async () => {
      if (this.directory) await rm(await this.directory, { recursive: true, force: true });
    }).catch(() => {});
  }
}
