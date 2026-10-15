/** Validation of runtime JSON records: identifiers, acceptance, status and loop output. */
import type { PlanProgress, RunAcceptance, RunStatus } from "./runtime-types";
import type { ProcessOutput } from "./runtime-process";
import { localize } from "../../../common/localization";

export const MANAGED_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export const textOf = (value: unknown): string | undefined => typeof value === "string" && value ? value : undefined;

export function readRecordOrUndefined(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** A recorded step count, only when it is a consistent completed/total pair. */
export function parsePlanProgress(value: unknown): PlanProgress | undefined {
  const record = readRecordOrUndefined(value);
  const completed = record?.completed, total = record?.total;
  return Number.isInteger(completed) && Number.isInteger(total) && (total as number) > 0 && (total as number) <= 200 &&
    (completed as number) >= 0 && (completed as number) <= (total as number)
    ? { completed: completed as number, total: total as number } : undefined;
}

export function readLoopOutput(output: ProcessOutput, failure: string): Record<string, unknown> {
  let snapshot: Record<string, unknown> | undefined;
  try { snapshot = readRecordOrUndefined(JSON.parse(output.stdout)); }
  catch { snapshot = undefined; }
  if (output.exitCode !== 0 || !snapshot || snapshot.kind === "error") {
    const nested = readRecordOrUndefined(snapshot?.error);
    if (typeof nested?.message === "string" && nested.message) throw new Error(nested.message);
    const stderr = output.stderr.trim();
    throw new Error(`${failure}: ${stderr || (output.exitCode !== 0 ? `exit code ${output.exitCode}` : "Runtime returned an invalid response")}`);
  }
  return snapshot;
}

export function readAcceptance(document: Record<string, unknown>, expectedAgentId: string): RunAcceptance {
  if (
    document.kind !== "ack" ||
    document.status !== "accepted" ||
    document.agentId !== expectedAgentId ||
    !MANAGED_ID.test(expectedAgentId) ||
    typeof document.runId !== "string" ||
    !MANAGED_ID.test(document.runId)
  ) {
    throw new Error(localize("ui.the.agent.factory.runtime.did.not.return.a.valid.run.acceptance.response"));
  }
  return { agentId: document.agentId, runId: document.runId };
}

export function runDiagnostics(run: Record<string, unknown>): Pick<RunStatus, "error" | "goalError"> {
  const error = readRecordOrUndefined(run.error);
  return {
    ...(error && typeof error.message === "string" ? { error: { code: String(error.code ?? "runtime_error"), message: error.message } } : {}),
    ...(typeof run.goalError === "string" ? { goalError: run.goalError } : {})
  };
}

export function readRunStatus(document: Record<string, unknown>): string {
  const run = readRecord(document.run, "run status");
  if (typeof run.status !== "string") {
    throw new Error(localize("ui.invalid.agent.factory.runtime.execution.status"));
  }
  return run.status;
}

export function readRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(localize("ui.invalid.agent.factory.0.format", label));
  }
  return value as Record<string, unknown>;
}
