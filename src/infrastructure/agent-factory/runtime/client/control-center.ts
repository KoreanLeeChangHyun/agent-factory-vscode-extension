import { localize } from "../../../../common/localization";
import type { WorkUnitBranchChoice, WorkUnitMergePreview } from "../../../../common/types/agent-runtime";
import type { DocsAuditAction, DocsAuditView } from "../../../../common/types/docs-audit";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The control center's plugin calls (refactoring unit E10): docs Git (`exec.py docs-git`, K27), the documents check
 * (`experience.py docs-audit*`, K26), record roots (`catalog_documents.py`, K28), request stalls (`conductor_queue.py
 * requests`, K31) and Work Unit names and merge previews (`exec.py worktree branch|merge-preview`, K32). Each reads the
 * plugin's JSON answer; none decides anything itself.
 */
// Kept local so this file stays outside the runtime client's recorded import cycle.
const readRecordOrUndefined = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
function readRecord(value: unknown, label: string): Record<string, unknown> {
  const found = readRecordOrUndefined(value);
  if (!found) throw new Error(`Invalid ${label} response`);
  return found;
}

export interface PluginRunner {
  readonly projectRoot: string;
  /** The plugin's scripts folder. */
  scripts(): string;
  /** `exec.py` with the given arguments, its JSON answer. */
  command(args: readonly string[]): Promise<Record<string, unknown>>;
  /** A plugin script with this project's runtime binding appended. */
  bound(script: string, args: readonly string[]): Promise<{ exitCode: number | null; stdout: string; stderr: string }>;
  /** A plugin script with only the given arguments. */
  unbound(script: string, args: readonly string[]): Promise<{ exitCode: number | null; stdout: string; stderr: string }>;
}

export interface DocsGitStatus {
  readonly repository: boolean;
  readonly docsRepository: boolean;
  readonly mode: "project" | "separate" | "local" | null;
  readonly suggestedMode: "project" | "separate" | "local";
  readonly managed: boolean;
  readonly trackedIgnored: readonly string[];
  /** In project mode, a rule outside Agent Factory's block that still ignores all of docs/. */
  readonly conflict: { readonly file: string; readonly line: number; readonly pattern: string; readonly removable: boolean } | null;
  /** `untrack` only: the docs/-relative files the plugin removed from the index (they stay on disk). */
  readonly untracked?: readonly string[];
}
/** `exec.py docs-git` actions (K27): the plugin runs `git init` and the index removal; the extension only asks. */
export type DocsGitAction = "status" | "apply" | "unignore" | "init" | "untrack";

export async function docsGit(plugin: PluginRunner, action: DocsGitAction, mode?: "project" | "separate" | "local"): Promise<DocsGitStatus> {
  if (action === "apply" && !mode) throw new Error("docs-git apply needs a mode");
  const value = await plugin.command(["docs-git", action, "--project-root", plugin.projectRoot, ...(mode ? ["--mode", mode] : [])]);
  const modes = ["project", "separate", "local"];
  if (value.kind !== "docs-git" || typeof value.repository !== "boolean" || !modes.includes(String(value.suggestedMode))
      || !(value.mode === null || modes.includes(String(value.mode))) || !Array.isArray(value.trackedIgnored)
      || !value.trackedIgnored.every(item => typeof item === "string")) throw new Error("Invalid docs Git status");
  const found = readRecordOrUndefined(value.conflict);
  const conflict = found && typeof found.file === "string" && typeof found.pattern === "string" && Number.isSafeInteger(found.line)
    ? { file: found.file, line: found.line as number, pattern: found.pattern, removable: found.removable === true } : null;
  return { repository: value.repository, docsRepository: value.docsRepository === true, mode: value.mode as DocsGitStatus["mode"],
    suggestedMode: value.suggestedMode as DocsGitStatus["suggestedMode"], managed: value.managed === true, trackedIgnored: value.trackedIgnored as string[], conflict,
    ...(Array.isArray(value.untracked) ? { untracked: value.untracked.filter((item): item is string => typeof item === "string") } : {}) };
}

export async function docsAudit(plugin: PluginRunner, action: DocsAuditAction, payload: Record<string, unknown>): Promise<DocsAuditView> {
  const output = await plugin.bound("experience.py", [action, "--input-json", JSON.stringify(payload)]);
  const value = readRecord(JSON.parse(output.stdout || "{}"), "documents check");
  const failure = readRecordOrUndefined(value.error);
  if (output.exitCode !== 0 || failure) throw new Error(typeof failure?.message === "string" ? failure.message : output.stderr || "Documents check request failed");
  if (value.kind !== "project-experience" || value.action !== action || !Array.isArray(value.records) || typeof value.due !== "boolean"
      || !readRecordOrUndefined(value.schedule)) throw new Error("Invalid documents check response");
  return value as unknown as DocsAuditView;
}

/** The plugin's record roots, read once per plugin scripts folder. */
const RECORD_ROOTS = new Map<string, Promise<readonly string[]>>();

/** The roots are the plugin's constant, so a catalog of an empty documents root lists them at once. */
export function recordRoots(plugin: PluginRunner): Promise<readonly string[]> {
  const key = plugin.scripts();
  let pending = RECORD_ROOTS.get(key);
  if (!pending) {
    pending = (async () => {
      const empty = await mkdtemp(join(tmpdir(), "af-record-roots-"));
      try {
        const output = await plugin.unbound("catalog_documents.py", ["--project-root", plugin.projectRoot, "--documents-root", empty]);
        const roots = readRecord(JSON.parse(output.stdout || "{}"), "document catalog").recordRoots;
        if (output.exitCode !== 0 || !Array.isArray(roots)) throw new Error(output.stderr || "The document catalog has no record roots");
        return roots.filter((root): root is string => typeof root === "string");
      } finally { await rm(empty, { recursive: true, force: true }); }
    })();
    pending.catch(() => RECORD_ROOTS.delete(key));
    RECORD_ROOTS.set(key, pending);
  }
  return pending;
}

export async function requestStalls(plugin: PluginRunner): Promise<readonly string[]> {
  const output = await plugin.bound("conductor_queue.py", ["requests"]);
  const value = readRecord(JSON.parse(output.stdout || "{}"), "queue requests");
  if (output.exitCode !== 0 || value.kind !== "queue-requests" || !Array.isArray(value.requests)) throw new Error(output.stderr.trim() || "Invalid queue requests response");
  return value.requests.flatMap(item => {
    const request = readRecordOrUndefined(item);
    return request?.stalled === true && typeof request.messageId === "string" ? [request.messageId] : [];
  });
}

export async function workUnitBranch(plugin: PluginRunner, repository: string, name: string): Promise<WorkUnitBranchChoice> {
  const value = await plugin.command(["worktree", "--project-root", plugin.projectRoot, "--agent", "main-discovery", "branch", "--repository", repository, "--name", name]);
  if (value.kind !== "work-unit-branch" || typeof value.branch !== "string" || typeof value.valid !== "boolean") throw new Error(localize("worktree.invalid"));
  const error = readRecordOrUndefined(value.error);
  return { branch: value.branch, valid: value.valid, ...(typeof error?.code === "string" ? { error: { code: error.code, message: String(error.message ?? "") } } : {}) };
}

export async function workUnitMergePreview(plugin: PluginRunner, agentId: string, target?: string): Promise<WorkUnitMergePreview> {
  const value = await plugin.command(["worktree", "--project-root", plugin.projectRoot, "--agent", agentId, "merge-preview", ...(target ? ["--target", target] : [])]);
  if (value.kind !== "work-unit-merge-preview" || typeof value.branch !== "string" || typeof value.target !== "string" || !Array.isArray(value.targets)
      || typeof value.diffStat !== "string") throw new Error(localize("worktree.invalid"));
  return { branch: value.branch, target: value.target, recordedTarget: String(value.recordedTarget ?? value.target),
    targets: value.targets.filter((item): item is string => typeof item === "string"), diffStat: value.diffStat, empty: value.empty === true };
}
