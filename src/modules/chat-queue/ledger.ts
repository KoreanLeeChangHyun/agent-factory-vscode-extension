/**
 * The plugin's queue ledger as this extension reads and writes it (refactoring unit E11; plugin unit P10,
 * `runtime/conductor/queue/sends.py`, `scripts/conductor_queue.py`). The ledger owns the waiting inputs of each agent:
 * which inputs leave together (`take`), when they are held (a running run, a dispatch on its way, a Goal control, an
 * open decision), whether one may still be withdrawn, and which batch failed to start. The host only delivers: it
 * records an input, takes the batch the ledger gives and sends it with the batch's dispatch identity.
 */
import type { AttachmentReference } from "../../common/types/attachment";
import type { ExecutionOptions } from "../../common/types/agent-runtime";

/** Why the ledger holds an agent's waiting inputs now (P10 `HOLDS`). */
export type LedgerHold = "run_active" | "dispatch_pending" | "goal_control_pending" | "decision_pending" | "retry_wait";

/** One input as the ledger keeps it. */
export interface LedgerItem {
  readonly id: string;
  readonly agentId: string;
  readonly messageId?: string | null;
  readonly text: string;
  readonly attachments: readonly AttachmentReference[];
  readonly execution: ExecutionOptions;
  readonly status: "queued" | "dispatching" | "started" | "failed" | "withdrawn";
  readonly dispatchId?: string | null;
  readonly runId?: string | null;
  readonly revision: number;
  readonly error?: { readonly code: string; readonly message?: string };
}

/** What `take` gave: one batch under one dispatch identity, nothing (empty or held), or a batch offered again. */
export interface LedgerBatch {
  readonly dispatchId?: string | null;
  readonly hold?: LedgerHold | null;
  readonly items: readonly LedgerItem[];
  readonly recovered?: boolean;
  /** With `retry_wait`: when (epoch seconds) the ledger offers the batch whose send failed again. */
  readonly retryAt?: number;
}

/** An input this host records in the ledger. */
export interface LedgerInput {
  readonly dispatchId: string;
  readonly messageId?: string;
  readonly text: string;
  readonly attachments: readonly AttachmentReference[];
  readonly execution: ExecutionOptions;
}

/** A refusal of the ledger, by its code (`queue_item_dispatching`, `queue_item_started`, `queue_item_withdrawn`, …). */
export class LedgerRefusal extends Error {
  public constructor(public readonly code: string, message: string) { super(message); }
}

export interface QueueLedger {
  enqueue(agentId: string, input: LedgerInput): Promise<LedgerItem>;
  take(agentId: string, answer?: boolean): Promise<LedgerBatch>;
  /**
   * Records the inputs not recorded yet and takes the batch in one plugin process (`enqueue-take`, unit 30 plugin part,
   * switched to in unit E7). A refused input ends the call with its refusal; the inputs before it stay recorded.
   */
  enqueueTake?(agentId: string, inputs: readonly LedgerInput[], answer?: boolean): Promise<LedgerBatch>;
  /** Withdraws a waiting (or dismisses a failed) input; a refusal names why it can no longer be withdrawn. */
  withdraw(agentId: string, itemId: string): Promise<LedgerItem>;
  /** Puts a waiting input ahead of the agent's other waiting inputs (the Human's "send now"); a refusal names why not. */
  promote?(agentId: string, itemId: string): Promise<LedgerItem>;
  /** A batch was refused before `exec.py send` could record it (the plugin records refusals of `send` itself). */
  startFailed(agentId: string, dispatchId: string, code: string, message: string): Promise<void>;
}

/** Runs `conductor_queue.py` with the project binding and returns its process result. */
export type LedgerCommand = (args: readonly string[]) => Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }>;

const DISPATCH_TOKEN = /[^A-Za-z0-9._-]/g;

/** The ledger identity of one composer input: stable per message, so a resend after a reload is recorded once. */
export function inputDispatchId(messageId: string | undefined, fallback: string): string {
  return `dispatch-input-${(messageId ?? fallback).replace(DISPATCH_TOKEN, "_").slice(0, 96)}`;
}

/** The plugin ledger over its CLI. */
export function pluginLedger(command: LedgerCommand): QueueLedger {
  const call = async (args: readonly string[]): Promise<Record<string, unknown>> => {
    const { exitCode, stdout, stderr } = await command(args);
    let document: Record<string, unknown> | undefined;
    try { document = JSON.parse(stdout.trim()) as Record<string, unknown>; } catch { document = undefined; }
    // A refusal is an error document; an input's own `error` is the start failure the ledger recorded for it.
    const error = document?.kind === "error" ? document.error as { code?: unknown; message?: unknown } | undefined : undefined;
    if (error) throw new LedgerRefusal(String(error.code ?? "queue_error"), String(error.message ?? error.code ?? "queue ledger refused"));
    if (exitCode !== 0 || !document) throw new Error(`conductor_queue.py ${args[0]} failed: ${(stderr || stdout).trim().slice(0, 400)}`);
    return document;
  };
  return {
    enqueue: async (agentId, input) => await call(["enqueue", "--agent", agentId, "--input-json", JSON.stringify(input)]) as unknown as LedgerItem,
    take: async (agentId, answer = false) => await call(["take", "--agent", agentId, ...(answer ? ["--answer"] : [])]) as unknown as LedgerBatch,
    enqueueTake: async (agentId, inputs, answer = false) => await call(["enqueue-take", "--agent", agentId,
      ...inputs.flatMap(input => ["--input-json", JSON.stringify(input)]), ...(answer ? ["--answer"] : [])]) as unknown as LedgerBatch,
    withdraw: async (agentId, itemId) => await call(["withdraw", "--agent", agentId, "--item-id", itemId]) as unknown as LedgerItem,
    promote: async (agentId, itemId) => await call(["promote", "--agent", agentId, "--item-id", itemId]) as unknown as LedgerItem,
    startFailed: async (agentId, dispatchId, code, message) => {
      await call(["start-failed", "--agent", agentId, "--dispatch-id", dispatchId, "--code", code, "--message", message.slice(0, 2000)]);
    }
  };
}
