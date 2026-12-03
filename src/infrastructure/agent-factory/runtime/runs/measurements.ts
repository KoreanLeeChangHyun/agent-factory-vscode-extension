import type { MeasurementAttempt, RunMeasurement, TokenCounters, TokenField } from "../../../../protocol/messages";
import { projectTaskRun } from "../../projects/project-tasks";

const fields: TokenField[] = ["inputTokens", "cachedInputTokens", "outputTokens", "reasoningOutputTokens"];
const record = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const count = (v: unknown): number | null => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
const text = (v: unknown): string | undefined => typeof v === "string" && v ? v : undefined;
function tokens(value: unknown): TokenCounters {
  const raw = record(value), result = Object.fromEntries(fields.map(key => [key, count(raw[key])])) as TokenCounters;
  for (const [subset, whole] of [["cachedInputTokens", "inputTokens"], ["reasoningOutputTokens", "outputTokens"]] as const) {
    if (result[subset] !== null && result[whole] !== null && result[subset]! > result[whole]!) result[subset] = null;
  }
  return result;
}
const sum = (values: (number | null)[]): number | null => {
  const known = values.filter((v): v is number => v !== null);
  if (!known.length) return null;
  const total = known.reduce((a, b) => a + b, 0);
  return Number.isSafeInteger(total) ? total : null;
};

/** A run total OR its attempts, never both. Partial reports stay visibly partial. */
export function runMeasurement(state: Record<string, unknown>, receipt?: Record<string, unknown>): RunMeasurement {
  const usage = record(state.usageAttempts), measurements = record(state.measurementAttempts);
  const ids = [...new Set([...Object.keys(usage), ...Object.keys(measurements)])].filter(id => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))).sort((a, b) => Number(a) - Number(b));
  const attempts: MeasurementAttempt[] = ids.map(id => {
    const measured = record(measurements[id]), prompt = record(measured.prompt);
    return { attempt: Number(id), tokens: tokens(usage[id]), model: text(measured.model), provider: text(measured.provider),
      promptVersion: text(prompt.version), metrics: {
        fixedUtf8Bytes: count(prompt.fixedUtf8Bytes), dynamicUtf8Bytes: count(prompt.dynamicUtf8Bytes),
        fixedCharacters: count(prompt.fixedCharacters), dynamicCharacters: count(prompt.dynamicCharacters),
        events: count(measured.events), eventUtf8Bytes: count(measured.eventUtf8Bytes),
        providerTurns: count(measured.providerTurns), toolCalls: count(measured.toolCalls),
        toolOutputUtf8Bytes: count(measured.toolOutputUtf8Bytes), toolOutputCharacters: count(measured.toolOutputCharacters), inferenceCalls: count(measured.inferenceCalls)
      } };
  });
  const expected = count(state.attempt), total = tokens(state.tokenUsage), partial = {} as Record<TokenField, boolean>;
  for (const key of fields) {
    if (total[key] !== null) { partial[key] = false; continue; }
    total[key] = sum(attempts.map(attempt => attempt.tokens[key]));
    partial[key] = total[key] === null || attempts.some(attempt => attempt.tokens[key] === null) || expected === null || expected !== attempts.length;
  }
  const metrics: Record<string, number | null> = {};
  for (const key of Object.keys(attempts[0]?.metrics || {})) {
    const values = attempts.map(attempt => attempt.metrics[key] ?? null);
    metrics[key] = expected === attempts.length && values.every(value => value !== null) ? sum(values) : null;
  }
  const models = [...new Set(attempts.map(attempt => attempt.model).filter(Boolean))];
  const projected = projectTaskRun(state, receipt);
  const hash = text(state.receiptRequestHash) || text(state.requestHash);
  return { provider: text(state.provider), model: models.length ? models.join(" / ") : text(record(state.executionOptions).model) || text(state.model),
    promptVersions: [...new Set(attempts.map(attempt => attempt.promptVersion).filter((v): v is string => !!v))].sort(),
    tokens: total, partial, attempts, metrics, retries: expected !== null && expected >= 1 ? expected - 1 : null,
    ...(hash && projected.receipt ? { checksRun: projected.receipt.checksRun } : {}),
    ...(projected.verification ? { verification: projected.verification.decision } : {}) };
}
