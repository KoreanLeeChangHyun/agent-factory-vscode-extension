import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { streamBotTurn, type BotSession } from "./bot-stream";
import type { SemanticInference } from "../../modules/chat/semantic-dialogue";

/**
 * Answer text streams in sub-second deltas; this much silence after it started means the provider stream stalled.
 * It never bounds reasoning time before the answer.
 */
const ANSWER_STALL_MS = 30_000;
/** One fresh attempt after a stalled stream; a second stall is reported to the caller as stream_stalled. */
const STALL_ATTEMPTS = 2;

/** One provider attempt of a semantic inference, for the development test bridge's trace. */
export interface InferenceAttempt {
  readonly attempt: number; readonly outcome: "completed" | "stalled" | "failed"; readonly durationMs: number;
  readonly provider: string; readonly model: string; readonly response?: string; readonly error?: string;
}

/** The existing tool-free provider transport, separate from all managed execution sessions. No model fallback. */
export const inferChatSemantics: SemanticInference = (prompt, schema, execution, signal) => inferChatSemanticsObserved(prompt, schema, execution, signal);

/** The same inference, reporting every provider attempt with its raw response or error. */
export async function inferChatSemanticsObserved(prompt: string, schema: object, execution: Parameters<SemanticInference>[2], signal: AbortSignal,
  observe?: (attempt: InferenceAttempt) => void, retained?: { readonly session: BotSession; readonly directory: string }): Promise<unknown> {
  const model = execution.model;
  const provider = model?.startsWith("claude-") ? "claude" : /^(gpt-|codex-)/.test(model ?? "") ? "codex" : undefined;
  // Antigravity-only hosts have no semantic transport: callers fall back instead of failing the message.
  if (!model || !provider) throw Object.assign(new Error("Semantic routing/presentation requires a selected Codex or Claude model"), { code: "semantic_unavailable" });
  if (signal.aborted) throw new Error("Semantic inference cancelled");
  const directory = retained?.directory ?? await mkdtemp(join(tmpdir(), "agent-factory-chat-inference-"));
  try {
    for (let attempt = 1; ; attempt++) {
      const started = Date.now();
      try {
        const text = await streamBotTurn(provider, prompt, schema, model, directory, signal, () => {},
          { reasoningEffort: execution.reasoningEffort, fast: execution.fast, isolated: true, answerStallMs: ANSWER_STALL_MS, session: retained?.session });
        observe?.({ attempt, outcome: "completed", durationMs: Date.now() - started, provider, model, response: text });
        return JSON.parse(text);
      } catch (error) {
        const stalled = (error as { code?: unknown })?.code === "stream_stalled";
        observe?.({ attempt, outcome: stalled ? "stalled" : "failed", durationMs: Date.now() - started, provider, model,
          error: error instanceof Error ? error.message : String(error) });
        if (!stalled || attempt >= STALL_ATTEMPTS || signal.aborted) throw error;
        if (retained) { retained.session.id = undefined; retained.session.context = undefined; }
      }
    }
  } finally {
    if (!retained) await rm(directory, { recursive: true, force: true });
  }
};
