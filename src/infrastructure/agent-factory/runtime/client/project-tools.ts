/**
 * Project-wide plugin tools the settings and control center screens call (moved from `agent-client.ts`, unit 30): the
 * experience store, document sync, the test environment, the runtime check and the read-only supervision verdicts.
 */
import { lstat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { localize } from "../../../../common/localization";
import { parseExperienceInput, type ExperienceAction, type ExperienceInput } from "../../../../common/types/document-context";
import { pluginRuntimeEnvironment } from "../../plugin/development-plugin";
import { projectSupervision } from "../../projects/project-tasks";
import { runBoundedProcess } from "../records/process";
import { readRecord, readRecordOrUndefined } from "../records/records";
import type { ClientCore } from "./client-core";

/** Project folder of each managed skill-sync host (plugin sync_documents.py HOST_DIRECTORIES). */
const SYNC_HOST_FOLDERS: Readonly<Record<string, string>> = { codex: ".codex", claude: ".claude", antigravity: ".agents" };
const TEST_COMMANDS = ["doctor", "setup", "catalog", "environments", "configure", "start", "status", "reset", "review", "finish", "check"];

async function regularScript(client: ClientCore, name: string): Promise<string> {
  const script = join(dirname(client.execPath), name);
  if (!await lstat(script).then(info => info.isFile() && !info.isSymbolicLink(), () => false)) throw new Error(localize("experience.unavailable"));
  return script;
}

export async function experience(client: ClientCore, action: ExperienceAction, input: ExperienceInput): Promise<Record<string, unknown>> {
  if (!["runs", "lessons", "read", "select", "sync-status"].includes(action) || !parseExperienceInput(action, input)) throw new Error("Invalid experience request");
  const location = await client.location();
  const script = await regularScript(client, "experience.py");
  const output = await runBoundedProcess(client.pythonCommand, [script, action, "--project-root", client.projectRoot,
    "--runtime-home", location.home, "--project-id", location.projectId, "--input-json", JSON.stringify(input)],
  0, Infinity, pluginRuntimeEnvironment(client.developmentRoot));
  const value = readRecord(JSON.parse(output.stdout || "{}"), "project experience");
  const failure = readRecordOrUndefined(value.error);
  if (output.exitCode !== 0 || failure) throw new Error(typeof failure?.message === "string" ? failure.message : output.stderr || "Experience request failed");
  if (value.kind !== "project-experience" || value.schemaVersion !== 1 || value.action !== action) throw new Error("Invalid experience response");
  return value;
}

/**
 * Applies the status plan to every managed host. `reconcile` backs up changed copies first and rebuilds them from
 * docs/skills; the result then reports the backed-up hosts and backup folders beside the new status.
 */
export async function syncDocuments(client: ClientCore, planId: string, options: { reconcile?: boolean } = {}): Promise<Record<string, unknown>> {
  if (!/^[a-f0-9]{64}$/.test(planId)) throw new Error("Invalid document sync plan");
  const reconcile = options.reconcile === true;
  // Re-read managed targets in this bound project; webview input supplies no paths or recovery flags.
  const current = await experience(client, "sync-status", {});
  const hosts = current.syncHosts;
  if (current.syncPlanId !== planId) throw new Error(localize("sync.stale"));
  if (!Array.isArray(hosts) || !hosts.length || !hosts.every(host => ["codex", "claude", "antigravity"].includes(String(host))) ||
      new Set(hosts).size !== hosts.length) throw new Error(localize("sync.noTargets"));
  const script = await regularScript(client, "sync_documents.py");
  const output = await runBoundedProcess(client.pythonCommand, [script, "--project-root", client.projectRoot,
    ...hosts.flatMap(host => ["--host", String(host)]), ...(reconcile ? ["--reconcile"] : []), "--expect-plan", planId],
  0, Infinity, pluginRuntimeEnvironment(client.developmentRoot));
  if (output.exitCode !== 0) {
    let message = output.stderr || output.stdout;
    try { const failure = JSON.parse(message); if (typeof failure.error === "string") message = failure.error; } catch { /* Preserve the process diagnostic. */ }
    throw new Error(message || localize("sync.failed"));
  }
  const status = await experience(client, "sync-status", {});
  if (!reconcile) return status;
  let changes: unknown = [];
  try { changes = readRecord(JSON.parse(output.stdout || "{}"), "document sync").changes; } catch { /* The new status still shows the result. */ }
  const backups = (Array.isArray(changes) ? changes : []).flatMap(change => {
    const item = readRecordOrUndefined(change);
    return item?.action === "backup" && typeof item.path === "string" ? [item.path] : [];
  });
  const reconciled = hosts.map(String).filter(host => backups.some(path => path.split(/[\\/]/)[0] === SYNC_HOST_FOLDERS[host]));
  return { ...status, reconciled: { hosts: reconciled, backups } };
}

export async function testing(client: ClientCore, command: string, options: { profile?: string; session?: string; input?: Record<string, unknown> } = {}): Promise<Record<string, unknown>> {
  if (!TEST_COMMANDS.includes(command)) throw new Error("Unsupported test settings command");
  const location = await client.location();
  const args = [join(dirname(client.execPath), "testing.py"), command,
    ...(command === "catalog" ? [] : ["--project-root", client.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId]),
    ...(options.profile ? ["--profile", options.profile] : []), ...(options.session ? ["--session", options.session] : []),
    ...(options.input ? ["--input-json", JSON.stringify(options.input)] : [])];
  const output = await runBoundedProcess(client.pythonCommand, args, command === "setup" ? 1_800_000 : 180_000,
    8 * 1024 * 1024, pluginRuntimeEnvironment(client.developmentRoot));
  const value = readRecord(JSON.parse(output.stdout || "{}"), "test environment");
  const failure = readRecordOrUndefined(value.error);
  // A failed environment is still an owned session with evidence and a finish
  // action. Keep its ID and cause available to the settings screen.
  if (!failure && typeof value.session === "string" && ["failed", "interrupted"].includes(String(value.executionStatus))) return value;
  if (failure || ![0, 2].includes(output.exitCode)) throw new Error(typeof failure?.message === "string" ? failure.message : output.stderr.trim() || `Test command exited ${output.exitCode}`);
  return value;
}

export async function diagnose(client: ClientCore): Promise<{ readonly available: true } | { readonly available: false; readonly diagnostic: string }> {
  try {
    const output = await client.runRuntimeProcess(["--help"], 5_000, 64 * 1024);
    if (output.exitCode === 0) {
      await client.location();
      return { available: true };
    }
    return { available: false, diagnostic: output.stderr.trim() || localize("ui.unable.to.run.agent.factory.exec.py") };
  } catch (error) {
    return { available: false, diagnostic: error instanceof Error ? error.message : String(error) };
  }
}

/** Read-only supervision verdicts of every unfinished loop; --dry-run appends no report. */
export async function superviseProject(client: ClientCore): Promise<Record<string, unknown>> {
  const location = await client.location();
  const output = await client.scriptProcess("operation_records.py", ["supervise",
    "--project-root", client.projectRoot, "--runtime-home", location.home, "--project-id", location.projectId, "--dry-run"]);
  let value: Record<string, unknown> | undefined;
  try { value = readRecordOrUndefined(JSON.parse(output.stdout)); } catch { value = undefined; }
  const failure = readRecordOrUndefined(value?.error);
  if (output.exitCode !== 0 || !value || value.kind !== "supervision") {
    throw Object.assign(new Error(typeof failure?.message === "string" ? failure.message : output.stderr.trim() || `exit code ${output.exitCode}`),
      { code: typeof failure?.code === "string" ? failure.code : "supervision_failed" });
  }
  return projectSupervision(value);
}
