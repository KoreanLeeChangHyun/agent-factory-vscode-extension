// An owner's helper that ran in its own Git worktree (design-main-chat 29.7, references/questions-todos-changes.md).
// With Work isolation on, the helper's changes wait in its worktree until the Human merges or discards them, as in the
// Codex app's worktrees and Cursor's worktree agents. Under the helper detail's changed files this shows the worktree's
// branch and state with Merge and Discard; a conflict lists its files and stops. Each changed file also gets the accept
// and revert of the run's change (runs/run-changes.js), the same as an answer's change line. Theme colours only, no fold.
globalThis.AgentFactoryHelperWorkspace = function (host) {
  "use strict";

  const { vscode, t } = host;
  const components = globalThis.AgentFactoryComponents;
  // The chat's one run-change store, made now so it hears every `changes.result`, also those before the answer line exists.
  const store = globalThis.AgentFactoryRunChanges?.({ vscode, t, scheduleRender: host.render });
  const changes = () => store;
  // "<workAgentId>/<loopId>" → the action sent and not answered yet; → the last answer of that loop.
  const pending = new Map(), outcomes = new Map();
  const REVIEWABLE = new Set(["pending", "conflict", "failed"]);

  globalThis.addEventListener?.("message", event => {
    const message = event.data;
    if (message?.type !== "helper.workspace.result" || typeof message.workAgentId !== "string" || typeof message.loopId !== "string") return;
    const key = message.workAgentId + "/" + message.loopId;
    pending.delete(key);
    outcomes.set(key, { action: message.action, status: message.status, message: typeof message.message === "string" ? message.message : "",
      files: Array.isArray(message.files) ? message.files.filter(file => typeof file === "string") : [] });
    host.render();
  });

  /** The loop's task worktree that waits for (or had) the Human's review; undefined for any other helper. */
  function workspace(flow) {
    const index = Number.isSafeInteger(flow?.workflow?.index) ? flow.workflow.index : 0;
    const taskId = flow?.workflow?.tasks?.[index]?.id;
    const value = taskId ? flow?.taskWorkspaces?.[taskId] : undefined;
    return value && typeof value.review?.status === "string" && Array.isArray(value.repositories) ? value : undefined;
  }

  /** What the detail's redraw compares: the worktree's review, the answers and the run's file decisions. */
  function signature(entry) {
    const flow = entry.flow, key = flow ? flow.workAgentId + "/" + flow.loopId : "";
    const current = entry.view?.details?.current;
    const value = workspace(flow);
    return JSON.stringify([value?.review ?? null, value?.repositories?.map(unit => [unit.phase, unit.branch]) ?? null,
      pending.get(key) ?? null, outcomes.get(key) ?? null,
      current?.agentId && current?.runId ? changes()?.key(current.agentId, current.runId) ?? "" : ""]);
  }

  /** The accept and revert controls of one changed file of the helper's run, when its checkpoint can be read. */
  function fileReview(current, path) {
    if (typeof current?.agentId !== "string" || typeof current?.runId !== "string") return [];
    const node = changes()?.fileReview(current.agentId, current.runId, path);
    return node ? [node] : [];
  }

  function stateText(value, outcome) {
    const status = value.review.status;
    if (status === "conflict") return t("helper.workspace.conflict");
    if (status === "failed") return t("helper.workspace.failed");
    if (["merged", "discarded", "empty"].includes(status)) return t("helper.workspace." + status);
    return outcome?.status === "failed" ? t("helper.workspace.failed") : t("helper.workspace.pending");
  }

  /** The worktree line, its Merge and Discard, and a conflict's files; appended under the detail's changed files. */
  function block(entry) {
    const flow = entry.flow, value = workspace(flow);
    if (!value) return undefined;
    const key = flow.workAgentId + "/" + flow.loopId, outcome = outcomes.get(key), waiting = pending.get(key);
    const section = document.createElement("div");
    section.className = "helper-workspace";
    section.dataset.status = value.review.status;
    const line = document.createElement("div");
    line.className = "helper-workspace-line";
    const unit = value.repositories[0] || {};
    const branch = document.createElement("span");
    branch.className = "helper-workspace-branch";
    branch.textContent = unit.branch + " → " + unit.targetBranch;
    branch.title = value.repositories.map(item => item.path + "\n" + item.branch + " → " + item.targetBranch + " (" + item.repositoryRoot + ")").join("\n");
    const status = document.createElement("span");
    status.className = "helper-workspace-status";
    status.textContent = waiting ? t("helper.workspace." + waiting + ".running") : stateText(value, outcome);
    line.append(document.createTextNode(t("helper.workspace.label")), " ", branch, " · ", status,
      components.helpTip(t("helper.workspace.tip"), { label: t("helper.workspace.tip.label") }));
    section.append(line);
    if (REVIEWABLE.has(value.review.status)) {
      const actions = document.createElement("div");
      actions.className = "helper-workspace-actions";
      for (const action of ["merge", "discard"]) {
        actions.append(components.button({ label: t("helper.workspace." + action), size: "small", variant: action === "merge" ? "primary" : undefined,
          disabled: Boolean(waiting), title: t("helper.workspace." + action + ".tip"), dataset: { action },
          onClick: () => {
            pending.set(key, action);
            host.render();
            vscode.postMessage({ type: "helper.workspace", workAgentId: flow.workAgentId, loopId: flow.loopId, action });
          } }));
      }
      section.append(actions);
    }
    const files = value.review.status === "conflict" ? value.review.conflictFiles || outcome?.files || [] : value.review.error?.files || [];
    if (files.length) {
      const list = document.createElement("ul");
      list.className = "helper-workspace-files";
      for (const file of files.slice(0, 50)) {
        const item = document.createElement("li");
        item.textContent = file;
        item.title = file;
        list.append(item);
      }
      section.append(list);
    }
    const reason = value.review.status === "failed" ? value.review.error?.message || outcome?.message : undefined;
    if (reason) {
      const words = document.createElement("div");
      words.className = "helper-workspace-reason";
      words.textContent = reason;
      words.title = reason;
      section.append(words);
    }
    return section;
  }

  return { block, fileReview, signature };
};
