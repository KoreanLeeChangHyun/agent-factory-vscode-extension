/**
 * How the chat's provider compacts a conversation and reports its context (design-main-chat 28.1, 28.6), read from the
 * plugin's `exec.py capabilities` `compact` and `context`. A part the provider cannot do carries the reason the chat
 * shows in its ? tooltip.
 */
export interface CompactionCapability {
  readonly supported: boolean;
  readonly mode?: "in-place" | "continue";
  readonly instructions: boolean;
  readonly instructionsReason?: string;
  readonly summary: boolean;
  readonly summaryReason?: string;
  readonly auto: boolean;
  readonly autoReason?: string;
  /** Whether the provider reports its context window. */
  readonly window: boolean;
  readonly windowReason?: string;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function reason(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 400) : undefined;
}

/** The capability, or undefined on an older runtime that reports only `compact.supported`. */
export function readCompactionCapability(compact: unknown, context: unknown): CompactionCapability | undefined {
  const value = record(compact), window = record(context);
  if (!value || typeof value.supported !== "boolean" || typeof value.instructions !== "boolean") return undefined;
  const optional = (key: string, text: unknown) => (reason(text) ? { [key]: reason(text) } : {});
  return {
    supported: value.supported,
    ...(value.mode === "in-place" || value.mode === "continue" ? { mode: value.mode } : {}),
    instructions: value.instructions === true, ...optional("instructionsReason", value.instructionsReason),
    summary: value.summary === true, ...optional("summaryReason", value.summaryReason),
    auto: value.auto === true, ...optional("autoReason", value.autoReason),
    window: window?.window !== false, ...optional("windowReason", window?.windowReason)
  };
}
