// An answer's changed files from its run's checkpoints (design-main-chat 29.3, references/questions-todos-changes.md):
// each file with the lines the run added and removed, and a click opens VS Code's read-only diff of the run's before and
// after (`changes.open`). The host reads them once per run (`changes.request` → `changes.result`); a run without a
// checkpoint keeps its files listed, disabled, with the reason in a ? tip. One store serves the whole chat page.
// A shared component like todo-list.js: the answer line (timeline/entries.js) creates its store.
globalThis.AgentFactoryRunChanges = function (host) {
  "use strict";

  const { vscode, t, scheduleRender } = host;
  const components = globalThis.AgentFactoryComponents;
  // "<agentId>/<runId>" → undefined while asked, then { available, reason?, files }.
  const results = new Map();

  globalThis.addEventListener?.("message", event => {
    const message = event.data;
    if (message?.type !== "changes.result" || typeof message.agentId !== "string" || typeof message.runId !== "string") return;
    results.set(message.agentId + "/" + message.runId, {
      available: message.available === true, reason: typeof message.reason === "string" ? message.reason : undefined,
      code: ["missing", "native", "failed"].includes(message.code) ? message.code : undefined,
      files: Array.isArray(message.files) ? message.files.filter(file => file && typeof file.path === "string") : []
    });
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
    return value ? JSON.stringify([value.available, value.files.length, value.reason]) : "";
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
  function totals(listed) {
    const measured = listed.filter(file => Number.isSafeInteger(file.additions));
    return { count: listed.filter(file => !file.unchanged).length, measured: measured.length > 0,
      additions: measured.reduce((sum, file) => sum + file.additions, 0), deletions: measured.reduce((sum, file) => sum + file.deletions, 0) };
  }

  return { renderFiles, key, result };
};
