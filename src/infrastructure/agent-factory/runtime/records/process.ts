/** Bounded runtime process execution and exec.py argument construction. */
import type { ExecutionMode, ExecutionOptions } from "../../../../common/types/agent-runtime";
import { DELEGATED_MODEL_ROLES } from "../../../../common/types/agent-models";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { localize } from "../../../../common/localization";
import { runtimeEnvironment } from "../../providers/setup/process-environment";
import { spawn } from "node:child_process";

export function executionPolicyArguments(mode: ExecutionMode = "cli-default"): string[] {
  if (mode === "cli-default") return [];
  const humanApprovalPolicy = mode === "bypass" ? "bypass" : "required";
  if (mode === "bypass") mode = "danger-full-access";
  if (mode !== "workspace-write" && mode !== "danger-full-access") throw new Error(localize("ui.invalid.execution.permissions"));
  return ["--sandbox", mode, "--approval-policy", "never", "--human-approval-policy", humanApprovalPolicy];
}

export function executionArguments(execution: ExecutionOptions, roleModels = false): string[] {
  const arguments_: string[] = [];
  if (execution.documentContext) arguments_.push("--document-context-json", JSON.stringify(execution.documentContext));
  if (execution.intentAnswer) arguments_.push("--intent-answer", JSON.stringify(execution.intentAnswer));
  if (execution.taskMode) arguments_.push("--task-mode", execution.taskMode);
  if (execution.permissionMode) arguments_.push("--permission-mode", execution.permissionMode);
  if (execution.outputStyle) arguments_.push("--output-style", execution.outputStyle);
  if (execution.agentPermissions) arguments_.push("--agent-permissions", JSON.stringify(execution.agentPermissions));
  // The delegated roles' settings, with any registered candidates, are captured with the Main run so loop.py start can
  // apply the Human's choice and record Main's candidate selection (capability roleModelCandidates).
  const delegated = roleModels ? delegatedModelSettings(execution.agentModels) : undefined;
  if (delegated) arguments_.push("--agent-models", JSON.stringify(delegated));
  if (execution.workIsolation !== undefined) arguments_.push("--work-isolation", execution.workIsolation ? "on" : "off");
  if (execution.model) arguments_.push("--model", execution.model);
  if (execution.reasoningEffort) arguments_.push("--reasoning-effort", execution.reasoningEffort);
  if (execution.fast !== undefined) arguments_.push(execution.fast ? "--fast" : "--no-fast");
  if (execution.goalMode !== undefined) arguments_.push(execution.goalMode ? "--goal-mode" : "--no-goal-mode");
  if (execution.goalObjective) arguments_.push("--goal-objective", execution.goalObjective);
  if (execution.actor) arguments_.push("--actor", execution.actor);
  if (execution.verifiedWorkRunId) arguments_.push("--verified-work-run-id", execution.verifiedWorkRunId);
  return arguments_;
}

function delegatedModelSettings(models: ExecutionOptions["agentModels"]): Record<string, unknown> | undefined {
  if (!models) return undefined;
  const roles = Object.entries(models).filter(([role, setting]) => (DELEGATED_MODEL_ROLES as readonly string[]).includes(role) && setting);
  return roles.length ? Object.fromEntries(roles) : undefined;
}

/**
 * The home the runtime binds, normalized as its `home_path()` does: an empty
 * value selects the default and `~` expands. Links are not resolved because the
 * runtime rejects a link in any home component before reporting a location.
 */
export function expectedRuntimeHome(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const value = environment.AGENT_FACTORY_HOME || join(home, ".agent-factory");
  return resolve(value === "~" ? home : /^~[\\/]/.test(value) ? join(home, value.slice(2)) : value);
}

/** Reads a loop.py snapshot; a failed exit reports its structured error or stderr, never a JSON parse error. */
export interface ProcessOutput {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export function runBoundedProcess(
  executable: string,
  arguments_: readonly string[],
  timeoutMs: number,
  maxOutputBytes: number,
  environment: NodeJS.ProcessEnv = process.env
): Promise<ProcessOutput> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(executable, [...arguments_], { stdio: ["ignore", "pipe", "pipe"], env: runtimeEnvironment(environment) });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let outputBytes = 0;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const clearTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
    const finishWithError = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimer();
      child.kill("SIGKILL");
      reject(error);
    };
    const collect = (target: Buffer[], chunk: Buffer) => {
      outputBytes += chunk.length;
      if (outputBytes > maxOutputBytes) {
        finishWithError(new Error(localize("ui.agent.factory.runtime.output.exceeded.the.size.limit")));
        return;
      }
      target.push(chunk);
    };
    child.stdout.on("data", (chunk: Buffer) => collect(stdout, chunk));
    child.stderr.on("data", (chunk: Buffer) => collect(stderr, chunk));
    child.on("error", (error) => {
      const wrapped = new Error(localize("ui.unable.to.start.the.agent.factory.runtime.process.0", error.message)) as NodeJS.ErrnoException;
      wrapped.code = (error as NodeJS.ErrnoException).code;
      finishWithError(wrapped);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimer();
      resolvePromise({
        exitCode: code ?? 1,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8")
      });
    });
    if (timeoutMs > 0) timer = setTimeout(
      () => finishWithError(new Error(localize("ui.the.agent.factory.runtime.command.timed.out"))),
      timeoutMs
    );
  });
}
