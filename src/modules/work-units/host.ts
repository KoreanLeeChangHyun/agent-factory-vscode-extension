/**
 * A chat's Work Units on the host (refactoring unit E10, the chat manager's "작업 격리·worktree" section): the unit
 * status the composer shows, creating and merging a unit, Work isolation, and the one-time default-branch notice. The
 * unit's branch name, merge targets and change summary and the default-branch evidence are the plugin's (`exec.py
 * worktree branch|merge-preview|repositories`, K32, K33). The chat manager hands this part its panels, runtime
 * connection, posts and the editor's dialogs and folders (`WorkUnitHostPort`).
 */
import { localize } from "../../common/localization";
import type { ConversationWorktree, ExecutionMode, WorktreeOptions, WorktreeRepository, WorkUnitBranchChoice, WorkUnitMergePreview } from "../../common/types/agent-runtime";
import { defaultBranchEvidence, workUnitContextText } from "./display";

/** The chat's requests this part answers (protocol ClientMessage members). */
export type WorkUnitRequest =
  | { readonly type: "worktree.repositories" }
  | { readonly type: "worktree.refresh" }
  | { readonly type: "worktree.create"; readonly repository: string; readonly name: string; readonly base: string }
  | { readonly type: "worktree.merge" }
  | { readonly type: "workIsolation.set"; readonly value: boolean; readonly agentId?: string };
const HANDLED: ReadonlySet<string> = new Set<WorkUnitRequest["type"]>(["worktree.repositories", "worktree.refresh", "worktree.create", "worktree.merge", "workIsolation.set"]);

/** What this part posts to a chat (protocol HostMessage members). */
export type WorkUnitHostMessage =
  | { readonly type: "worktree.repositories"; readonly repositories: readonly WorktreeRepository[] }
  | { readonly type: "worktree.updated"; readonly value?: ConversationWorktree; readonly supported?: boolean; readonly busy?: boolean }
  | { readonly type: "worktree.created"; readonly created: boolean; readonly error?: string }
  | { readonly type: "branch.updated"; readonly branch?: string }
  | { readonly type: "composer.prefill"; readonly text: string }
  | { readonly type: "workIsolation.updated"; readonly value: boolean; readonly agentId?: string }
  | { readonly type: "host.notice"; readonly level: "info" | "error"; readonly text: string };

/** The runtime commands Work Units use; an optional one missing means units are not supported. */
export interface WorkUnitClient {
  capabilities(agentId?: string): Promise<{ readonly submit: { readonly worktrees?: boolean } }>;
  worktree?(agentId: string, action: "status"): Promise<ConversationWorktree>;
  worktreeRepositories?(): Promise<readonly WorktreeRepository[]>;
  workUnitBranch?(repository: string, name: string): Promise<WorkUnitBranchChoice>;
  workUnitMergePreview?(agentId: string, target?: string): Promise<WorkUnitMergePreview>;
  history?(agentId: string, options: { limit: number }): Promise<{ readonly messages: readonly { readonly type: string; readonly phase?: string; readonly text: string }[] }>;
}

/** One chat as far as its Work Unit needs it (the chat manager's panel). */
export interface WorkUnitPanel {
  readonly disposed?: boolean;
  readonly state: { readonly panelId: string; readonly agentId?: string; readonly role?: string; readonly projectRoot?: string; readonly model?: string };
  worktree?: ConversationWorktree;
  initialPrompt?: string;
  executionMode?: ExecutionMode;
  sessionTransition?: Promise<void>;
  readonly pendingMessageIds?: { readonly size: number };
  readonly controller?: {
    readonly running: boolean;
    readonly queueLength: number;
    changeWorktree(action: "create" | "merge", options: WorktreeOptions): Promise<ConversationWorktree>;
  };
}

export type WorkUnitConnection = { readonly available: true; readonly client: WorkUnitClient } | { readonly available: false; readonly diagnostic: string };

export interface WorkUnitHostPort<P extends WorkUnitPanel> {
  panels(): Iterable<P>;
  connect(panel: P): Promise<WorkUnitConnection>;
  post(panel: P, message: WorkUnitHostMessage): Promise<unknown>;
  ensureController(panel: P): Promise<void>;
  /** A new Main chat of the same project for the unit, attached to the runtime; its controller is not started yet. */
  openUnitChat(from: P, title: string): Promise<P>;
  closeChat(panel: P): void;
  defaultExecutionMode(): ExecutionMode;
  /** The merge target the user picks among the plugin's targets (recorded one first); undefined when dismissed. */
  pickMergeTarget(targets: readonly string[], recorded: string | undefined): Promise<string | undefined>;
  /** The modal merge review; true when confirmed. */
  confirm(text: string, action: string): Promise<boolean>;
  /** Adds or removes a unit's checkout in the editor's folders; false when the editor refused. */
  addFolder(path: string, name: string): boolean;
  removeFolder(path: string): boolean;
  /** The editor's first folder, for a chat without a project. */
  workspaceRoot(): string | undefined;
  /** Whether the default-branch notice is on (the agentFactory setting workUnits.warnDefaultBranch). */
  warnDefaultBranch(): boolean;
  /** An informational notice; never awaited, it resolves only when dismissed. */
  inform(text: string): void;
  /** The editor's global memory (the notice's shown state) and the project's memory (Work isolation). */
  globalMemory(): Memory;
  projectMemory(): Memory | undefined;
  /** Hands the project's Work isolation to the plugin, which applies it to Main sends that captured none (K30). */
  pushExecution(projectRoot: string | undefined, execution: { readonly workIsolation: boolean; readonly sessionWorkIsolation: Readonly<Record<string, boolean>> }): void;
}

interface Memory {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

// Per project (workspaceState): the Human's Work isolation toggle, off by default.
const WORK_ISOLATION_KEY = "agentFactory.mainChat.workIsolation";
// A conductor chat's owner session keeps its own Work isolation value (Human 2026-11-12, proposal "전체 탭을 지휘자 기준으로").
const SESSION_WORK_ISOLATION_KEY = "agentFactory.mainChat.sessionWorkIsolation";

export class WorkUnitHost<P extends WorkUnitPanel> {
  private branchNoticeWrite: Promise<void> = Promise.resolve();

  public constructor(private readonly port: WorkUnitHostPort<P>) {}

  public handles(message: { readonly type: string }): message is WorkUnitRequest {
    return HANDLED.has(message.type);
  }

  public async handle(panel: P, message: WorkUnitRequest): Promise<void> {
    switch (message.type) {
      case "worktree.repositories": {
        const connection = await this.port.connect(panel);
        try {
          const repositories = connection.available ? await connection.client.worktreeRepositories?.() ?? [] : [];
          await this.port.post(panel, { type: "worktree.repositories", repositories });
        } catch (error) { await this.port.post(panel, { type: "host.notice", level: "error", text: String(error) }); }
        return;
      }
      case "worktree.refresh":
        await this.refresh(panel);
        return;
      case "worktree.create":
      case "worktree.merge": {
        if (panel.sessionTransition) return;
        const transition = this.change(panel, message.type === "worktree.create" ? "create" : "merge", message.type === "worktree.create" ? message : undefined);
        panel.sessionTransition = transition;
        try { await transition; }
        finally { if (panel.sessionTransition === transition) panel.sessionTransition = undefined; }
        return;
      }
      case "workIsolation.set":
        if (message.agentId) {
          await this.port.projectMemory()?.update(SESSION_WORK_ISOLATION_KEY, { ...this.sessionWorkIsolation(), [message.agentId]: message.value });
        } else await this.port.projectMemory()?.update(WORK_ISOLATION_KEY, message.value);
        // The plugin applies the project's Work isolation to Main sends that captured none (K30).
        this.port.pushExecution(panel.state.projectRoot, { workIsolation: this.workIsolation(), sessionWorkIsolation: this.sessionWorkIsolation() });
        for (const other of this.port.panels()) {
          if (other !== panel && !other.disposed) {
            await this.port.post(other, { type: "workIsolation.updated", value: message.value, ...(message.agentId ? { agentId: message.agentId } : {}) });
          }
        }
        return;
    }
  }

  public workIsolation(): boolean {
    return this.port.projectMemory()?.get<boolean>(WORK_ISOLATION_KEY) === true;
  }

  /** Owner sessions with their own Work isolation value; a session without one uses the project's value. */
  public sessionWorkIsolation(): Readonly<Record<string, boolean>> {
    const stored = this.port.projectMemory()?.get<unknown>(SESSION_WORK_ISOLATION_KEY);
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
    return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
  }

  /** Reads the chat's unit status from the runtime and shows it. */
  public async refresh(panel: P): Promise<void> {
    try {
      const connection = await this.port.connect(panel);
      if (!connection.available || panel.disposed) return;
      const supported = (await connection.client.capabilities(panel.state.agentId)).submit.worktrees === true && (panel.state.role ?? "main") === "main";
      const agentId = panel.state.agentId;
      const value = supported && agentId && connection.client.worktree ? await connection.client.worktree(agentId, "status") : undefined;
      if (panel.disposed || panel.state.agentId !== agentId) return;
      panel.worktree = value;
      await this.port.post(panel, { type: "worktree.updated", value, supported });
      if (value) await this.port.post(panel, { type: "branch.updated", branch: value.branch ?? undefined });
    } catch (error) {
      await this.port.post(panel, { type: "host.notice", level: "error", text: localize("worktree.failed", error instanceof Error ? error.message : String(error)) });
    }
  }

  /** Shows the default-branch notice once per checkout until a push or merge happens there. */
  public async warnDirectBranch(panel: P): Promise<void> {
    const pending = this.branchNoticeWrite.then(() => this.updateDirectBranchNotice(panel));
    this.branchNoticeWrite = pending.catch(() => {});
    await pending;
  }

  private async updateDirectBranchNotice(panel: P): Promise<void> {
    if (!this.port.warnDefaultBranch()) return;
    // A conversation in its own Work Unit is not on the default branch; otherwise the plugin's evidence for its checkout.
    const root = panel.worktree?.worktree ? undefined : panel.worktree?.workingDirectory ?? panel.state?.projectRoot ?? this.port.workspaceRoot();
    if (!root) return;
    try {
      const connection = await this.port.connect(panel);
      const evidence = connection.available ? defaultBranchEvidence(await connection.client.worktreeRepositories?.() ?? [], root) : undefined;
      if (!evidence) return;
      const key = "agentFactory.workUnit.warning." + evidence.key;
      const previous = this.port.globalMemory().get<{ shown: boolean; operations: string[] }>(key);
      const completed = previous && evidence.operations.some(operation => !previous.operations.includes(operation));
      const shown = previous?.shown && !completed;
      if (evidence.onDefaultBranch && !shown) {
        await this.port.globalMemory().update(key, { shown: true, operations: evidence.operations });
        // This is an informational notice, not a submission approval. VS Code
        // resolves it on dismissal; holding the shared chain would stall all sends.
        this.port.inform(localize("unit.direct.notice", evidence.branch));
      } else await this.port.globalMemory().update(key, { shown: Boolean(shown), operations: evidence.operations });
    } catch { /* Without Git evidence, do not infer a completed push or merge. */ }
  }

  private async change(panel: P, action: "create" | "merge", draft?: { repository: string; name: string; base: string }): Promise<void> {
    let target = panel;
    try {
      if ((panel.state.role ?? "main") !== "main" || panel.pendingMessageIds?.size || panel.controller?.running || panel.controller?.queueLength) throw new Error(localize("worktree.busy"));
      const connection = await this.port.connect(panel);
      if (!connection.available) throw new Error(connection.diagnostic);
      const repositories = await connection.client.worktreeRepositories?.();
      if (!repositories) throw new Error(localize("worktree.unsupported"));
      await this.port.post(panel, { type: "worktree.updated", value: panel.worktree, busy: true });
      let options: WorktreeOptions;
      if (action === "create") {
        const repo = repositories.find(r => r.path === draft?.repository);
        if (!repo || !draft) throw new Error(localize("unit.pick.repository"));
        const name = draft.name.trim();
        if (!name) throw new Error(localize("unit.name.required"));
        if (!repo.branches.includes(draft.base)) throw new Error(localize("unit.base"));
        // The branch name and its check are the plugin's (`exec.py worktree branch`, K32).
        const choice = await connection.client.workUnitBranch?.(repo.path, name);
        if (!choice) throw new Error(localize("worktree.unsupported"));
        if (!choice.valid) throw new Error(localize(choice.error?.code === "work_unit_branch_exists" ? "unit.branch.exists" : "unit.branch.invalid"));
        const branch = choice.branch;
        let summary = "";
        if (panel.state.agentId && connection.client.history) {
          const history = await connection.client.history(panel.state.agentId, { limit: 50 });
          summary = history.messages.filter(m => m.type === "user" || m.phase === "final").slice(-8)
            .map(m => {
              const text = workUnitContextText(m.text);
              return text ? `${localize(m.type === "user" ? "unit.summary.request" : "unit.summary.result")}: ${text}` : "";
            }).filter(Boolean).join("\n\n");
        }
        target = await this.port.openUnitChat(panel, name.trim());
        target.initialPrompt = summary;
        target.executionMode = panel.executionMode ?? this.port.defaultExecutionMode();
        await this.port.ensureController(target);
        options = { repository: repo.path, name: name.trim(), branch, base: draft.base, changes: "keep" };
      } else {
        await this.port.ensureController(panel);
        const tree = panel.worktree?.worktree;
        if (!tree || !panel.state.agentId) throw new Error(localize("unit.merge.missing"));
        // The targets (recorded target first) and the change summary are the plugin's (`exec.py worktree merge-preview`, K32).
        const preview = await connection.client.workUnitMergePreview?.(panel.state.agentId);
        if (!preview) throw new Error(localize("worktree.unsupported"));
        const label = await this.port.pickMergeTarget(preview.targets, preview.recordedTarget);
        if (!label) return;
        const chosen = label === preview.target ? preview : await connection.client.workUnitMergePreview!(panel.state.agentId, label);
        const confirmed = await this.port.confirm(localize("unit.merge.review", chosen.branch, chosen.target, chosen.diffStat || localize("unit.merge.empty")), localize("unit.merge.confirm"));
        if (!confirmed) return;
        options = { target: label };
      }
      if (!target.controller) throw new Error(localize("worktree.unsupported"));
      target.worktree = await target.controller.changeWorktree(action, { ...options,
        executionMode: target.executionMode ?? this.port.defaultExecutionMode(), ...(target.state.model ? { model: target.state.model } : {}) });
      const tree = target.worktree.worktree;
      if (action === "create" && tree) {
        if (!this.port.addFolder(tree.path, tree.name ?? tree.branch)) throw new Error(localize("unit.explorer.add.failed"));
        if (target.initialPrompt) { await this.port.post(target, { type: "composer.prefill", text: target.initialPrompt }); target.initialPrompt = undefined; }
      } else if (tree?.cleaned) {
        if (!this.port.removeFolder(tree.path)) throw new Error(localize("unit.explorer.remove.failed"));
      }
      if (action === "create") await this.port.post(panel, { type: "worktree.created", created: true });
      await this.port.post(target, { type: "host.notice", level: "info", text: localize(action === "create" ? "worktree.created.notice" : "worktree.merged.notice") });
    } catch (error) {
      if (action === "create") {
        await this.port.post(panel, { type: "worktree.created", created: Boolean(target !== panel && target.worktree?.worktree), error: error instanceof Error ? error.message : String(error) });
        if (target !== panel && !target.worktree?.worktree) this.port.closeChat(target);
      } else await this.port.post(target, { type: "host.notice", level: "error", text: localize("worktree.failed", error instanceof Error ? error.message : String(error)) });
    } finally {
      await this.refresh(target);
      await this.port.post(panel, { type: "worktree.updated", value: panel.worktree, busy: false });
    }
  }
}
