import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import { defaultPythonCommand, runtimeEnvironment } from "../../agent-factory/providers/setup/process-environment";

/** The steps `release.py apply` announces, in order. */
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
 * Applies the workspace's extension and plugin working trees to this VS Code server with `release.py apply`.
 * One run at a time for the whole extension host; a second request joins the run in progress.
 */
export function applyWorkingTrees(root: string, appRoot: string, onStage: (stage: DeveloperApplyStage) => void): Promise<DeveloperApplyResult> {
  running ??= new Promise<DeveloperApplyResult>(resolve => {
    const environment = runtimeEnvironment();
    // The server this window runs on; release.py otherwise searches for any installed CLI.
    const serverCli = join(appRoot, "bin", "code-server");
    if (!environment.AGENT_FACTORY_VSCODE_CLI && existsSync(serverCli)) environment.AGENT_FACTORY_VSCODE_CLI = serverCli;
    const child = spawn(defaultPythonCommand(), [join(root, "release.py"), "apply"], { cwd: root, env: environment, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stages = 0, pending = "", lastLine = "", failure = "", settled = false;
    const finish = (result: DeveloperApplyResult) => { if (settled) return; settled = true; clearTimeout(timer); resolve(result); };
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish({ error: "release.py apply timed out" }); }, TIMEOUT_MS);
    const read = (chunk: Buffer) => {
      const lines = (pending + chunk.toString("utf8")).split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines.map(item => item.trim()).filter(Boolean)) {
        lastLine = line;
        if (line.startsWith("error:")) failure = line.slice(6).trim();
        if (!line.startsWith("== ")) continue;
        const stage = DEVELOPER_APPLY_STAGES[stages++];
        if (stage) onStage(stage);
      }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("error", error => finish({ error: error.message }));
    child.on("close", code => { read(Buffer.from("\n")); finish(code === 0 ? {} : { error: (failure || lastLine || `release.py apply exited with ${code}`).slice(-600) }); });
  }).finally(() => { running = undefined; });
  return running;
}
