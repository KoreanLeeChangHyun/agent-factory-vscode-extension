import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { streamBotTurn } from "./bot-stream";
import type { SemanticInference } from "../../modules/chat/semantic-dialogue";

/**
 * Answer text streams in sub-second deltas; this much silence after it started means the provider stream stalled.
 * It never bounds reasoning time before the answer.
 */
const ANSWER_STALL_MS = 30_000;
/** One fresh attempt after a stalled stream; a second stall is reported to the caller as stream_stalled. */
const STALL_ATTEMPTS = 2;

/** The existing tool-free provider transport, separate from all managed execution sessions. No model fallback. */
export const inferChatSemantics: SemanticInference = async (prompt, schema, execution, signal) => {
  const model = execution.model;
  const provider = model?.startsWith("claude-") ? "claude" : /^(gpt-|codex-)/.test(model ?? "") ? "codex" : undefined;
  if (!model || !provider) throw new Error("Semantic routing/presentation requires a selected Codex or Claude model");
  if (signal.aborted) throw new Error("Semantic inference cancelled");
  const directory = await mkdtemp(join(tmpdir(), "agent-factory-chat-inference-"));
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        const text = await streamBotTurn(provider, prompt, schema, model, directory, signal, () => {},
          { reasoningEffort: execution.reasoningEffort, fast: execution.fast, isolated: true, answerStallMs: ANSWER_STALL_MS });
        return JSON.parse(text);
      } catch (error) {
        if ((error as { code?: unknown })?.code !== "stream_stalled" || attempt >= STALL_ATTEMPTS || signal.aborted) throw error;
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};
