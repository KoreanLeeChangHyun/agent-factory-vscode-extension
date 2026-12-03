import type * as MessagesTypes from "../../../protocol/messages";
import { stripMarkdownLinks } from "../../../common/plain-text";
/**
 * Read-only projections for the task screens. The briefs themselves are the plugin's task list (`tasks` screen snapshot,
 * unit 30); the host keeps the report summary rules, a run's display fields and supervision verdicts.
 */
import { readRecordOrUndefined } from "../runtime/records/records";

/** Supervision verdicts for display: known fields only, never state paths. */
export function projectSupervision(value: Record<string, unknown>): Record<string, unknown> {
  const row = (item: unknown) => {
    const record = readRecordOrUndefined(item);
    if (!record) return [];
    const pick = Object.fromEntries(["loopId", "taskId", "title", "verdict", "state", "loopStatus", "phase", "decisionId", "nextAction", "trigger", "reportedAt"]
      .flatMap(key => typeof record[key] === "string" ? [[key, record[key]]] : []));
    const seconds = Object.fromEntries(["elapsedSeconds", "idleSeconds", "waitingSeconds"]
      .flatMap(key => typeof record[key] === "number" ? [[key, record[key]]] : []));
    return [{ ...pick, ...seconds, reasons: Array.isArray(record.reasons) ? record.reasons.filter(reason => typeof reason === "string") : [] }];
  };
  const list = (key: string) => Array.isArray(value[key]) ? (value[key] as unknown[]).flatMap(row) : [];
  return { observedAt: typeof value.observedAt === "string" ? value.observedAt : undefined,
    settings: readRecordOrUndefined(value.settings) ?? {}, verdicts: list("verdicts"), alerts: list("alerts"),
    errors: Array.isArray(value.errors) ? value.errors.flatMap(item => typeof readRecordOrUndefined(item)?.error === "string" ? [String(readRecordOrUndefined(item)!.error)] : []) : [] };
}

/**
 * The report's outcome in one short line, by rule only: sentences that state an output, a value, a count or a remaining
 * problem win over narration ("I ran the command"), boilerplate about lessons, audits and Verification is skipped, and long
 * inline code (a command) is dropped since the full report stays one click away. Words and numbers are only removed,
 * never added or rewritten. Undefined when no sentence states such an outcome; the caller then falls back.
 */
export function resultHighlight(text: string): string | undefined {
  // The outcome is stated near the top: the first two prose paragraphs, each line its own sentence source.
  const paragraphs = text.split(/\r?\n\s*\r?\n/).map(block => block.split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !/^(#{1,6}\s|```|~~~|\||-{3,}$|>)/.test(line)).map(line => line.replace(/^(?:[-*+]|\d+[.)])\s+/, "")))
    .filter(lines => lines.length).slice(0, 2);
  const sentences = paragraphs.flat().flatMap(line => stripMarkdownLinks(line).split(/(?<=[.!?。])\s+/))
    .map(value => value.trim()).filter(value => value.length >= 6 && value.length <= 200).slice(0, 8);
  const boilerplate = /lesson|교훈|audit|감사|Verification|검증은 요청|Goal 사용량|tokens|변경 경로는 없|changedPaths|작업트리 변경은 보존|사용자님 결정은 없|run-local|occurrence/i;
  const outcome = /(출력|stdout|stderr|결과는|결과가|종료 코드|exit code|통과|실패|성공|오류|남은|미해결|미확인|확인하지 못|(?<!\d)\d+\s*(회|건|개|개의|%|초|분|행|명|줄|파일|tests?|passed|failed))/i;
  const scored = sentences.map((sentence, index) => {
    if (boilerplate.test(sentence)) return { sentence, index, score: -1 };
    const value = /`[^`]{1,24}`|\d/.test(sentence) ? 2 : 0;
    return { sentence, index, score: (outcome.test(sentence) ? 2 : 0) + value };
  }).filter(item => item.score >= 3);
  if (!scored.length) return undefined;
  const best = scored.sort((left, right) => right.score - left.score || left.index - right.index)[0]!.sentence;
  // Drop long inline code (commands) with the particle that tied it to the sentence; short code keeps its text.
  const line = best.replace(/`([^`]{25,})`\s*(?:의|를|을|로|으로|에서)?\s*/g, "").replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*|__/g, "").replace(/\(\s*\)/g, "").replace(/^(사용자님|Dear user)[,，]\s*/, "").replace(/\s+/g, " ").trim().replace(/^[:：·,，;\s]+/, "");
  return line.length >= 6 ? line : undefined;
}

/** A result's summary line: its first prose line (a heading such as "Summary" says little), else its first heading. */
export function resultSummaryLine(text: string): string | undefined {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const prose = lines.find(line => !/^(#{1,6}\s|```|~~~|\||-{3,}$|\*{3,}$|_{3,}$)/.test(line));
  const line = prose ?? lines[0]?.replace(/^#+\s*/, "");
  return line?.replace(/^(?:[-*+]|\d+[.)])\s+/, "").trim() || undefined;
}

export function projectTaskRun(run: Record<string, unknown>, receipt?: Record<string, unknown>, expectedWorkRunId?: string): MessagesTypes.ProjectTaskRun {
  const options = readRecordOrUndefined(run.executionOptions);
  const fields = Object.fromEntries(["parentRunId", "sessionId", "acceptedAt", "startedAt", "finishedAt", "updatedAt", "workProfile"].flatMap(key => typeof run[key] === "string" && run[key] ? [[key, run[key]]] : []));
  const binding = readRecordOrUndefined(run.taskBinding);
  const tokens = readRecordOrUndefined(run.tokenUsage);
  const usage = tokens && Object.fromEntries(["inputTokens", "cachedInputTokens", "outputTokens", "reasoningOutputTokens"].map(key => [key, typeof tokens[key] === "number" && Number.isSafeInteger(tokens[key]) && Number(tokens[key]) >= 0 ? tokens[key] : null]));
  const contextSource = readRecordOrUndefined(run.contextUsage);
  const context = contextSource && Object.fromEntries(["availability", "usedTokens", "contextWindowTokens", "usedPercent", "observedAt", "source", "estimated", "sessionId", "turnId"].flatMap(key => ["string", "number", "boolean"].includes(typeof contextSource[key]) || contextSource[key] === null ? [[key, contextSource[key]]] : []));
  const handoff = readRecordOrUndefined(run.handoffBinding);
  const error = readRecordOrUndefined(run.error);
  const checks = readRecordOrUndefined(receipt?.tests);
  const expectedHash = run.receiptRequestHash ?? run.requestHash;
  const boundReceipt = run.role === "work" && receipt?.runId === run.runId && receipt?.requestHash === expectedHash
    && ["completed", "implemented"].includes(String(receipt?.outcome));
  const verifiedWorkRunId = expectedWorkRunId ?? run.verifiedWorkRunId;
  const rawFindings = Array.isArray(receipt?.findings) ? receipt.findings : undefined;
  const findings = rawFindings?.flatMap(value => {
    const finding = readRecordOrUndefined(value);
    if (!finding || ["id", "path", "location", "problem", "evidence", "correction"].some(key => typeof finding[key] !== "string")
      || !finding.id || !finding.problem || !finding.evidence || !finding.correction) return [];
    return [{ id: String(finding.id), path: String(finding.path), location: String(finding.location),
      problem: String(finding.problem), evidence: String(finding.evidence), correction: String(finding.correction) }];
  });
  // Recorded Verification is distinct from Work own checks and must identify the exact inspected Work run.
  const boundVerification = run.role === "verification" && receipt?.schemaVersion === "0.1.0" && receipt?.kind === "verification-receipt"
    && receipt?.runId === run.runId && typeof expectedHash === "string" && expectedHash.length > 0 && receipt?.verifiedRequestHash === expectedHash
    && typeof verifiedWorkRunId === "string" && receipt?.verifiedWorkRunId === verifiedWorkRunId
    && (run.verifiedWorkRunId === undefined || run.verifiedWorkRunId === verifiedWorkRunId)
    && findings && findings.length === rawFindings?.length
    && (receipt?.decision === "pass" ? findings.length === 0 : receipt?.decision === "fail" && findings.length > 0);
  return { agentId: String(run.agentId), runId: String(run.runId), role: run.role === "verification" ? "verification" : "work", status: typeof run.status === "string" ? run.status : "unknown",
    ...fields, ...(typeof options?.model === "string" ? { model: options.model } : {}),
    ...(typeof options?.reasoningEffort === "string" ? { reasoningEffort: options.reasoningEffort } : {}),
    ...(typeof binding?.description === "string" ? { instruction: binding.description } : {}),
    // Without a recorded model the run used its provider's default; the provider still identifies it.
    ...(typeof run.provider === "string" && run.provider ? { provider: run.provider } : {}),
    ...(Number.isInteger(run.attempt) ? { attempt: Number(run.attempt) } : {}),
    ...(boundReceipt ? { receipt: { outcome: String(receipt?.outcome), ...(typeof checks?.run === "boolean" ? { checksRun: checks.run } : {}), ...(typeof checks?.reason === "string" ? { checks: checks.reason } : {}), ...(Array.isArray(receipt?.changedPaths) ? { changedPaths: receipt.changedPaths.filter((path): path is string => typeof path === "string") } : {}) } } : {}),
    ...(boundVerification ? { verification: { decision: receipt?.decision as "pass" | "fail", verifiedWorkRunId: String(verifiedWorkRunId), findings: findings! } } : {}),
    ...(usage ? { usage: usage as Record<string, number | null> } : {}),
    ...(context ? { context: context as Record<string, string | number | boolean | null> } : {}),
    ...(handoff ? { handoff: { ...(typeof handoff.slot === "string" ? { slot: handoff.slot } : {}), ...(Number.isInteger(handoff.epoch) ? { epoch: Number(handoff.epoch) } : {}) } } : {}),
    ...(typeof error?.code === "string" ? { errorCode: error.code } : {}) };
}
