// An answer's changed files from its run's checkpoints (design-main-chat 29.3, references/questions-todos-changes.md):
// each file with the lines the run added and removed, and a click opens VS Code's read-only diff of the run's before and
// after (`changes.open`). The host reads them once per run (`changes.request` → `changes.result`); a run without a
// checkpoint keeps its files listed, disabled, with the reason in a ? tip. One store serves the whole chat page.
// A shared component like todo-list.js: the answer line (timeline/entries.js) creates its store.
// The helper dock's detail (helpers/helper-workspace.js) shares the same store, so a decision redraws both places.
globalThis.AgentFactoryRunChanges = function (host) {
  "use strict";

  const shared = globalThis.AgentFactoryRunChanges.shared;
  if (shared) { shared.renderers.add(host.scheduleRender); return shared.api; }
  const { vscode, t } = host;
  const renderers = new Set([host.scheduleRender]);
  const scheduleRender = () => { for (const render of renderers) render(); };
  const components = globalThis.AgentFactoryComponents;
  // "<agentId>/<runId>" → undefined while asked, then { available, reason?, files }.
  const results = new Map();

  globalThis.addEventListener?.("message", event => {
    const message = event.data;
    if (message?.type !== "changes.result" || typeof message.agentId !== "string" || typeof message.runId !== "string") return;
    results.set(message.agentId + "/" + message.runId, {
      available: message.available === true, completed: message.completed === true, reason: typeof message.reason === "string" ? message.reason : undefined,
      code: ["missing", "native", "failed"].includes(message.code) ? message.code : undefined,
      files: Array.isArray(message.files) ? message.files.filter(file => file && typeof file.path === "string") : []
    });
    scheduleRender();
  });

  // "<agentId>/<runId>/<path>" of a decision sent and not answered yet; its buttons wait.
  const pending = new Set();
  globalThis.addEventListener?.("message", event => {
    const message = event.data;
    if (message?.type !== "changes.reviewed" || typeof message.agentId !== "string" || typeof message.runId !== "string") return;
    pending.delete(message.agentId + "/" + message.runId + "/" + message.path);
    scheduleRender();
  });

  /** The run's checkpoint reading, asked once; undefined until the host answers. */
  function result(agentId, runId) {
    if (!agentId || !runId) return undefined;
    const key = agentId + "/" + runId;
    if (!results.has(key)) {
      results.set(key, undefined);
      vscode.postMessage({ type: "changes.request", agentId, runId });
    }
    return results.get(key);
  }
  function key(agentId, runId) {
    const value = agentId && runId ? results.get(agentId + "/" + runId) : undefined;
    const prefix = agentId + "/" + runId + "/";
    return value ? JSON.stringify([value.available, value.completed, value.files.length, value.reason, value.files.map(file => file.review ?? null),
      [...pending].filter(item => item.startsWith(prefix))]) : "";
  }

  function lines(file) {
    const stats = document.createElement("span");
    stats.className = "answer-changes-file-stats";
    if (file.binary) { stats.textContent = t("changes.binary.short"); return stats; }
    if (!Number.isSafeInteger(file.additions)) return undefined;
    const added = document.createElement("span"), removed = document.createElement("span");
    added.className = "git-diff-count-addition";
    added.textContent = "+" + file.additions;
    removed.className = "git-diff-count-deletion";
    removed.textContent = "−" + file.deletions;
    stats.append(added, " ", removed);
    return stats;
  }

  /**
   * The file buttons of one answer's change line. `files` are the activity rows' files; the run's checkpoint adds the
   * files only a shell command changed and gives every file its lines. Returns the totals the line's head shows.
   */
  function renderFiles(line, files, agentId, runId, labels) {
    const reading = result(agentId, runId);
    const listed = listedFiles(reading, files);
    const names = labels(listed.map(file => file.path));
    const reason = unavailable(reading);
    for (const [index, file] of listed.entries()) {
      line.append(fileButton(file, names[index], !reading || Boolean(reason) || Boolean(file.unchanged), agentId, runId));
      if (reading?.available && !file.unchanged) line.append(reviewControls(file, reading, agentId, runId));
    }
    if (reason) line.append(components.helpTip(reason, { label: t("helpTip.label") }));
    return reading?.available ? totals(listed) : undefined;
  }
  /** The checkpoint's files, then the rows' files it does not show changed; the rows' files until it is read. */
  function listedFiles(reading, files) {
    if (!reading?.available) return files.map(file => ({ ...file }));
    const byPath = new Set(reading.files.map(file => file.path));
    return [...reading.files, ...files.filter(file => !byPath.has(file.path)).map(file => ({ ...file, unchanged: true }))];
  }
  function unavailable(reading) {
    if (!reading || reading.available) return undefined;
    if (reading.code) return t("changes.reason." + reading.code);
    return reading.reason || t("changes.unavailable");
  }
  function fileButton(file, label, disabled, agentId, runId) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "answer-changes-file";
    button.dataset.path = file.path;
    const name = document.createElement("span");
    name.className = "answer-changes-file-name";
    name.textContent = label;
    button.append(name);
    const stats = lines(file);
    if (stats) button.append(stats);
    button.disabled = disabled;
    button.title = file.path + (disabled ? "" : "\n" + t("changes.open.tip"));
    button.setAttribute("aria-label", t("changes.open.label", file.path));
    button.addEventListener("click", () => vscode.postMessage({ type: "changes.open", agentId, runId, path: file.path }));
    return button;
  }
  /**
   * Keep or take back this run's change to one file (design-main-chat 29.6): ✓ accepts, ↶ reverts only what the run
   * changed. A decided file shows the decision instead; the run's diff editor offers the same per hunk.
   */
  function reviewControls(file, reading, agentId, runId) {
    const node = document.createElement("span");
    node.className = "answer-changes-review";
    const decision = file.review?.decision;
    if (decision === "accepted" || decision === "reverted") {
      node.textContent = t("changes.review." + decision);
      node.dataset.decision = decision;
      node.title = t("changes.review.decided.tip");
      return node;
    }
    const key = agentId + "/" + runId + "/" + file.path, waiting = pending.has(key);
    const hunks = Object.keys(file.review?.hunks ?? {}).length;
    if (hunks) { node.dataset.hunks = String(hunks); node.title = t("changes.review.hunks.tip", hunks); }
    for (const [choice, mark] of [["accept", "✓"], ["revert", "↶"]]) {
      const label = t("changes.review." + choice + ".label", file.path);
      node.append(components.iconButton({ icon: mark, ariaLabel: label,
        disabled: waiting || !reading.completed, title: reading.completed ? label + "\n" + t("changes.review." + choice + ".tip") : t("changes.review.running.tip"),
        dataset: { decision: choice, path: file.path }, onClick: () => {
          pending.add(key);
          scheduleRender();
          vscode.postMessage({ type: "changes.review", agentId, runId, path: file.path, decision: choice });
        } }));
    }
    return node;
  }
  function totals(listed) {
    const measured = listed.filter(file => Number.isSafeInteger(file.additions));
    return { count: listed.filter(file => !file.unchanged).length, measured: measured.length > 0,
      additions: measured.reduce((sum, file) => sum + file.additions, 0), deletions: measured.reduce((sum, file) => sum + file.deletions, 0) };
  }

  /** The accept and revert controls of one file of a run, once its checkpoint was read and shows the file changed. */
  function fileReview(agentId, runId, path) {
    const reading = result(agentId, runId);
    const file = reading?.available ? reading.files.find(item => item.path === path) : undefined;
    return file ? reviewControls(file, reading, agentId, runId) : undefined;
  }

  const api = { renderFiles, key, result, fileReview };
  globalThis.AgentFactoryRunChanges.shared = { renderers, api };
  return api;
};
