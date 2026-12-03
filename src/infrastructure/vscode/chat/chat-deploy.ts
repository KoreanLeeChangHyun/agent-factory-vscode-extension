/** Deploy domain of the main chat: manually dispatched GitHub workflows and their status. */
import type { ClientMessageOf, ManagedPanel, PostMessage } from "./panels/managed-panel";
import { DeployError, type DeployTarget, deployRunStatus, detectDeployTarget, dispatchDeploy, setupDeploySecret } from "../../github/deploy-workflows";
import { localize } from "../../../common/localization";
import * as vscode from "vscode";

/** GitHub deploy workflows of one chat's project: detection, token setup, dispatch and status polling. */
export class ChatDeploy {
  private readonly deployPollIntervalMs = 10_000;
  private readonly deployDetections = new Map<string, { readonly at: number; readonly result: Promise<DeployTarget> }>();

  public constructor(private readonly post: PostMessage) {}

  public async handleMessage(managed: ManagedPanel, message: ClientMessageOf<"deploy.detect" | "deploy.run" | "deploy.token">): Promise<void> {
    switch (message.type) {
      case "deploy.detect":
        await this.detectDeploy(managed, false);
        return;
      case "deploy.run":
        await this.runDeploy(managed, message.workflowId, message.inputs);
        return;
      case "deploy.token":
        await this.setupDeployToken(managed, message.secret);
        return;
    }
  }

  /** Finds manually dispatchable GitHub workflows for the chat's project; quiet detection only reports availability. */
  public async detectDeploy(managed: ManagedPanel, quiet: boolean): Promise<void> {
    const root = managed.worktree?.workingDirectory ?? managed.state?.projectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root || (managed.state.role ?? "main") !== "main") {
      if (!quiet) await this.post(managed.panel, { type: "deploy.targets", error: localize("deploy.no.project") });
      return;
    }
    const cached = this.deployDetections.get(root);
    const detection = cached && (quiet || Date.now() - cached.at < 5_000) && Date.now() - cached.at < 300_000
      ? cached : { at: Date.now(), result: detectDeployTarget(root) };
    this.deployDetections.set(root, detection);
    try {
      const target = await detection.result;
      if (managed.disposed) return;
      managed.deployTarget = { root, target };
      await this.post(managed.panel, { type: "deploy.targets", target });
    } catch (error) {
      this.deployDetections.delete(root);
      managed.deployTarget = undefined;
      if (managed.disposed) return;
      const text = error instanceof DeployError && error.code === "gh-missing" ? localize("deploy.gh.missing")
        : error instanceof DeployError && error.code === "not-github" ? localize("deploy.not.github")
          : localize("deploy.failed", error instanceof Error ? error.message : String(error));
      await this.post(managed.panel, { type: "deploy.targets", error: text });
    }
  }

  /** Stores the gh token as the workflow secret; without a gh sign-in, starts the browser sign-in in a terminal. */
  private async setupDeployToken(managed: ManagedPanel, secret: string): Promise<void> {
    const detected = managed.deployTarget;
    if (!detected) {
      await this.post(managed.panel, { type: "deploy.targets", error: localize("deploy.detect.first") });
      return;
    }
    try {
      await setupDeploySecret(detected.root, detected.target.repository, secret);
      await this.post(managed.panel, { type: "host.notice", level: "info", text: localize("deploy.token.saved", secret, detected.target.repository) });
      this.deployDetections.delete(detected.root);
      await this.detectDeploy(managed, false);
    } catch (error) {
      if (error instanceof DeployError && error.code === "auth-required") {
        const terminal = vscode.window.createTerminal({ name: "GitHub sign-in", cwd: detected.root });
        terminal.show();
        terminal.sendText("gh auth login --hostname github.com --web --git-protocol https --scopes repo,workflow");
        await this.post(managed.panel, { type: "host.notice", level: "info", text: localize("deploy.token.signin", secret) });
        return;
      }
      await this.post(managed.panel, { type: "deploy.targets", target: detected.target,
        error: localize("deploy.failed", error instanceof Error ? error.message : String(error)) });
    }
  }

  private async runDeploy(managed: ManagedPanel, workflowId: number, inputs: Readonly<Record<string, string | boolean>>): Promise<void> {
    const detected = managed.deployTarget;
    if (!detected || managed.deployPolling) {
      await this.post(managed.panel, { type: "deploy.status", error: localize(detected ? "deploy.busy" : "deploy.detect.first") });
      return;
    }
    let run;
    try {
      run = await dispatchDeploy(detected.root, detected.target, workflowId, inputs);
    } catch (error) {
      await this.post(managed.panel, { type: "deploy.status", error: localize("deploy.failed", error instanceof Error ? error.message : String(error)) });
      return;
    }
    const repository = detected.target.repository;
    managed.deployPolling = true;
    await this.post(managed.panel, { type: "deploy.status", run, repository });
    await this.post(managed.panel, { type: "host.notice", level: "info", text: localize("deploy.started", run.workflow, repository, run.url) });
    try {
      let failures = 0;
      while (!managed.disposed && run.status !== "completed") {
        await new Promise(resolve => setTimeout(resolve, this.deployPollIntervalMs));
        if (managed.disposed) return;
        try {
          const next = await deployRunStatus(detected.root, repository, run);
          failures = 0;
          if (next.status !== run.status || next.conclusion !== run.conclusion) await this.post(managed.panel, { type: "deploy.status", run: next, repository });
          run = next;
        } catch (error) {
          // Only the status view stops; the run continues on GitHub at its URL.
          if (!deployStatusRetryable(error, ++failures)) {
            await this.post(managed.panel, { type: "host.notice", level: "error",
              text: localize("deploy.status.unavailable", run.workflow, error instanceof Error ? error.message : String(error), run.url) });
            return;
          }
        }
      }
      if (!managed.disposed) {
        const success = run.conclusion === "success";
        await this.post(managed.panel, { type: "host.notice", level: success ? "info" : "error",
          text: localize(success ? "deploy.succeeded" : "deploy.finished", run.workflow, run.conclusion ?? run.status, run.url) });
      }
    } finally { managed.deployPolling = false; }
  }
}

/**
 * Whether a failed deploy status read is retried. A missing gh, a lost
 * sign-in, an unknown run or an unreadable response cannot recover by
 * repeating the same read. Any other failure is retried until it repeats on
 * consecutive polls: one success resets the count, so only a failure that
 * persists across the network blips the retry exists for ends polling.
 */
export function deployStatusRetryable(error: unknown, consecutiveFailures: number): boolean {
  if (error instanceof DeployError || error instanceof SyntaxError) return false;
  return consecutiveFailures < DEPLOY_STATUS_FAILURES;
}

const DEPLOY_STATUS_FAILURES = 3;
