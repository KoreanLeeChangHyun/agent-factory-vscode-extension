import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import * as vscode from "vscode";
import { localize } from "../../../common/localization";
import type { AgentRuntimeClient, DocsGitStatus } from "../../agent-factory/runtime/agent-client";

const run = promisify(execFile);
type Mode = DocsGitStatus["mode"] & string;

/** Asks once per project how its docs/ tree joins Git. Creating a repository, the mode and untracking are the user's choices. */
export class DocsGitOffer {
  private readonly asked = new Set<string>();
  public constructor(private readonly memento: vscode.Memento, private readonly log: (event: string, data: Record<string, unknown>) => void) {}

  public async check(projectRoot: string, client: AgentRuntimeClient): Promise<void> {
    const key = "agentFactory.docsGit.later." + projectRoot;
    if (this.asked.has(projectRoot) || !client.docsGit || this.memento.get(key)) return;
    this.asked.add(projectRoot);
    const status = await client.docsGit("status");
    if (status.mode) { await this.warnConflict(projectRoot, client, status); return; }
    const later = localize("docsGit.later");
    if (!status.repository) {
      const create = localize("docsGit.createRepository");
      const choice = await vscode.window.showInformationMessage(localize("docsGit.noRepository"), create, later);
      if (choice === later) { await this.memento.update(key, true); return; }
      if (choice !== create) return;
      await run("git", ["init"], { cwd: projectRoot });
      this.log("docsGit.repository.created", { projectRoot });
    }
    const labels: Record<Mode, string> = { project: localize("docsGit.mode.project"), separate: localize("docsGit.mode.separate"), local: localize("docsGit.mode.local") };
    const order = [status.suggestedMode, ...(["project", "separate", "local"] as Mode[]).filter(mode => mode !== status.suggestedMode)];
    const choice = await vscode.window.showInformationMessage(localize("docsGit.choose"), ...order.map(mode => labels[mode]), later);
    if (choice === later) { await this.memento.update(key, true); return; }
    const mode = order.find(item => labels[item] === choice);
    if (!mode) return;
    const applied = await client.docsGit("apply", mode);
    this.log("docsGit.applied", { projectRoot, mode, trackedIgnored: applied.trackedIgnored.length });
    await this.warnConflict(projectRoot, client, applied);
    if (!applied.trackedIgnored.length) return;
    const untrack = localize("docsGit.untrack");
    if (await vscode.window.showWarningMessage(localize("docsGit.trackedIgnored", applied.trackedIgnored.length), untrack, later) !== untrack) return;
    // Paths are relative to docs/; files stay on disk and only leave the index. Git refuses
    // --pathspec-from-file inside a subdirectory, so run from the repository's top level.
    const docs = join(projectRoot, "docs");
    const [top, prefix] = (await run("git", ["rev-parse", "--show-toplevel", "--show-prefix"], { cwd: docs })).stdout.split("\n");
    const child = execFile("git", ["rm", "--cached", "-q", "--pathspec-from-file=-"], { cwd: top });
    child.stdin?.end(applied.trackedIgnored.map(path => (prefix ?? "") + path).join("\n") + "\n");
    await new Promise<void>((resolve, reject) => child.on("exit", code => code === 0 ? resolve() : reject(new Error("git rm --cached failed: " + code))));
    this.log("docsGit.untracked", { projectRoot, count: applied.trackedIgnored.length });
  }

  /** "With the project" chosen, but another rule still ignores all of docs/: remove it, switch to local, or leave it. */
  private async warnConflict(projectRoot: string, client: AgentRuntimeClient, status: DocsGitStatus): Promise<void> {
    const found = status.conflict, key = "agentFactory.docsGit.conflictLater." + projectRoot;
    if (!found || !client.docsGit || this.memento.get(key)) return;
    const remove = localize("docsGit.conflict.remove"), local = localize("docsGit.conflict.local"), later = localize("docsGit.later");
    const text = localize(found.removable ? "docsGit.conflict" : "docsGit.conflict.external", found.file, found.line, found.pattern);
    const choice = await vscode.window.showWarningMessage(text, ...(found.removable ? [remove] : []), local, later);
    if (choice === later) await this.memento.update(key, true);
    else if (choice === remove) await client.docsGit("unignore");
    else if (choice === local) await client.docsGit("apply", "local");
    if (choice && choice !== later) this.log("docsGit.conflict.resolved", { projectRoot, choice: choice === remove ? "remove" : "local" });
  }
}
