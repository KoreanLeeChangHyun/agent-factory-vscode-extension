import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import { defaultPythonCommand, runtimeEnvironment } from "../../agent-factory/providers/setup/process-environment";

/** The steps `release.py apply --json` reports as `stage` events, in order (K34: the JSON Lines are the contract). */
export const DEVELOPER_APPLY_STAGES = ["package", "plugin", "install"] as const;
export type DeveloperApplyStage = typeof DEVELOPER_APPLY_STAGES[number];
export interface DeveloperApplyResult { readonly error?: string }

const EXTENSION_PACKAGE = "agent-factory-main-chat";
const TIMEOUT_MS = 10 * 60_000;

/** The Agent Factory source workspace: its release tooling beside this extension's own source and the plugin source. */
export async function isDeveloperWorkspace(root: string): Promise<boolean> {
  try {
    const manifest = JSON.parse(await readFile(join(root, "extension", "package.json"), "utf8")) as { readonly name?: unknown };
    if (manifest.name !== EXTENSION_PACKAGE) return false;
    const files = [join(root, "release.py"), join(root, "plugin", "distribution", "port.py")];
    return (await Promise.all(files.map(path => stat(path).then(info => info.isFile(), () => false)))).every(Boolean);
  } catch {
    return false;
  }
}

let running: Promise<DeveloperApplyResult> | undefined;
export function developerApplyRunning(): boolean { return running !== undefined; }

/**
 * Applies the workspace's extension and plugin working trees to this VS Code server with `release.py apply --json`.
 * Its stdout carries only JSON Lines events: `stage` for each step and one final `result` with `ok` and `error`.
 * One run at a time for the whole extension host; a second request joins the run in progress.
 */
export function applyWorkingTrees(root: string, appRoot: string, onStage: (stage: DeveloperApplyStage) => void): Promise<DeveloperApplyResult> {
  running ??= new Promise<DeveloperApplyResult>(resolve => {
    const environment = runtimeEnvironment();
    // The server this window runs on; release.py otherwise searches for any installed CLI.
    const serverCli = join(appRoot, "bin", "code-server");
    if (!environment.AGENT_FACTORY_VSCODE_CLI && existsSync(serverCli)) environment.AGENT_FACTORY_VSCODE_CLI = serverCli;
    const child = spawn(defaultPythonCommand(), [join(root, "release.py"), "apply", "--json"], { cwd: root, env: environment, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let pending = "", errorTail = "", result: DeveloperApplyResult | undefined, settled = false;
    const finish = (value: DeveloperApplyResult) => { if (settled) return; settled = true; clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish({ error: "release.py apply timed out" }); }, TIMEOUT_MS);
    const event = (line: string) => {
      let value: Record<string, unknown>;
      try { value = JSON.parse(line) as Record<string, unknown>; } catch { return; }
      if (value?.kind !== "release-apply" || value.schemaVersion !== 1) return;
      if (value.event === "stage" && (DEVELOPER_APPLY_STAGES as readonly unknown[]).includes(value.stage)) onStage(value.stage as DeveloperApplyStage);
      else if (value.event === "result") result = value.ok === true ? {} : { error: String(value.error || "release.py apply failed").slice(-600) };
    };
    child.stdout.on("data", (chunk: Buffer) => {
      const lines = (pending + chunk.toString("utf8")).split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) event(line.trim());
    });
    // Step titles and tool output; only kept to explain a run that ended without its result line.
    child.stderr.on("data", (chunk: Buffer) => { errorTail = (errorTail + chunk.toString("utf8")).slice(-2_000); });
    child.on("error", error => finish({ error: error.message }));
    child.on("close", code => {
      if (pending.trim()) event(pending.trim());
      const lastLine = errorTail.split(/\r?\n/).map(line => line.trim()).filter(Boolean).at(-1);
      finish(result ?? (code === 0 ? {} : { error: (lastLine || `release.py apply exited with ${code}`).slice(-600) }));
    });
  }).finally(() => { running = undefined; });
  return running;
}
