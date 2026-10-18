(function () {
  "use strict";
  globalThis.AgentFactoryControlLogs = function ({ container, vscode, t, language, saved, persist }) {
    let runs = [], sequence = 0, catalogRequest = 0, pageRequest = 0, exportRequest = 0, visible = false, busy = false, initialized = false, next, catalogSignature;
    let query = { ...(saved || {}), offset: 0 }, signature = "";
    const node = (tag, text, className) => { const element = document.createElement(tag); if (text !== undefined) element.textContent = text; if (className) element.className = className; return element; };
    const toolbar = node("div", undefined, "logs-toolbar");
    // People look up one request; reading the records in depth is left to AI (copy or ask the conductor).
    const requestLabel = node("label", t("logs.request"));
    const requestInput = node("input"); requestInput.type = "search"; requestInput.dataset.logField = "request";
    requestInput.placeholder = t("logs.request.placeholder"); requestInput.spellcheck = false;
    requestLabel.append(requestInput); toolbar.append(requestLabel);
    const refresh = node("button", t("logs.refresh"), "maestro-button"); refresh.type = "button";
    const copy = node("button", t("logs.copy"), "maestro-button"); copy.type = "button";
    toolbar.append(refresh, copy);
    const status = node("p", "", "logs-status"); status.setAttribute("role", "status");
    const issues = node("details", undefined, "logs-issues");
    const list = node("div", undefined, "logs-list");
    const pager = node("div", undefined, "logs-pager");
    const previous = node("button", t("logs.previous"), "maestro-button"), more = node("button", t("logs.next"), "maestro-button");
    previous.type = more.type = "button"; pager.append(previous, more); previous.disabled = more.disabled = true;
    const scopeBar = node("div", undefined, "logs-selection-scope"), scopeText = node("span"), clearScope = node("button", t("logs.scope.clear"), "maestro-button");
    clearScope.type = "button"; clearScope.addEventListener("click", () => { query = { offset: 0 }; sync(); read(true); }); scopeBar.append(scopeText, clearScope);
    container.append(toolbar, scopeBar, status, issues, list, pager);
    function syncScope() {
      const labels = [];
      if (query.provider !== undefined) labels.push(({ codex: "OpenAI", claude: "Anthropic", antigravity: "Google" }[query.provider]) || query.provider || t("meter.unknown"));
      if (Array.isArray(query.providers)) labels.push(query.providers.map(provider => ({ codex: "OpenAI", claude: "Anthropic", antigravity: "Google" }[provider] || provider || t("meter.unknown"))).join(", "));
      if (query.model !== undefined) labels.push(query.model || t("meter.unknown"));
      if (query.runFrom || query.runTo) labels.push(t("logs.scope.period", query.runFrom?.slice(0, 16).replace("T", " ") || "…", query.runTo?.slice(0, 16).replace("T", " ") || "…"));
      scopeText.textContent = labels.join(" · "); scopeBar.hidden = !labels.length;
    }
    /** The field shows what is being read: the typed request, or the run or task another screen opened. */
    function sync() { requestInput.value = query.request || query.runId || query.taskId || ""; syncScope(); }
    function catalog() {
      catalogRequest = ++sequence;
      vscode.postMessage({ type: "logs.runs.request", requestId: catalogRequest });
    }
    function read(reset = false) {
      if (!visible) return;
      if (reset) { query.offset = 0; signature = ""; list.replaceChildren(); }
      busy = true; pageRequest = ++sequence;
      status.textContent = t("logs.loading");
      persist(query);
      vscode.postMessage({ type: "logs.read.request", requestId: pageRequest, query: { ...query } });
    }
    let debounce;
    requestInput.addEventListener("input", () => {
      const value = requestInput.value.trim();
      query = { ...(value ? { request: value } : {}), offset: 0 }; syncScope();
      clearTimeout(debounce); debounce = setTimeout(() => read(true), 300);
    });
    refresh.addEventListener("click", () => { catalog(); read(); });
    // AI readers get every matching record (not only this page) as one JSON object per line.
    copy.addEventListener("click", () => {
      exportRequest = ++sequence; status.textContent = t("logs.copying");
      vscode.postMessage({ type: "logs.read.request", requestId: exportRequest, query: { ...query, offset: 0, all: true } });
    });
    function exported(row) {
      let body = row.body;
      if (/\.jsonl?$/.test(row.source)) try { body = JSON.parse(row.body); } catch { /* keep original text */ }
      const entry = { at: row.at, timeKind: row.timeKind, agentId: row.agentId, runId: row.runId, role: row.role, workflowId: row.workflowId, taskId: row.taskId,
        kind: row.kind, event: row.event, severity: row.severity, summary: row.summary, durationMs: row.durationMs, tokens: row.tokens, raw: row.raw, source: row.source + ":" + row.line, body };
      return JSON.stringify(entry);
    }
    const duration = ms => !(ms > 0) ? "" : ms < 1000 ? Math.round(ms) + " ms" : ms < 60000 ? (ms / 1000).toFixed(1) + " s" : Math.floor(ms / 60000) + ":" + String(Math.round(ms % 60000 / 1000)).padStart(2, "0");
    const amount = value => typeof value === "number" ? value.toLocaleString(language) : "?";
    function usage(tokens) {
      if (!tokens) return "";
      return [tokens.input !== undefined || tokens.output !== undefined ? t("logs.tokens", amount(tokens.input), amount(tokens.output)) : "",
        tokens.context !== undefined && tokens.window !== undefined ? t("logs.context", amount(tokens.context), amount(tokens.window)) : ""].filter(Boolean).join(" · ");
    }
    previous.addEventListener("click", () => { query.offset = Math.max(0, (query.offset || 0) - 100); read(); });
    more.addEventListener("click", () => { if (next !== undefined) { query.offset = next; read(); } });
    const timer = setInterval(() => { if (visible && !document.hidden && !busy) { catalog(); read(); } }, 5000);
    window.addEventListener("pagehide", () => { clearInterval(timer); clearTimeout(debounce); });
    function showIssues(entries) {
      issues.replaceChildren(); issues.hidden = !entries.length;
      issues.append(node("summary", t("logs.sources", entries.length)));
      const items = node("ul");
      const unique = new Set();
      for (const entry of entries) {
        const text = [entry.agentId, entry.runId, entry.source, t("logs." + entry.status), entry.error].filter(Boolean).join(" · ");
        if (!unique.has(text)) items.append(node("li", text)); unique.add(text);
      }
      issues.append(items);
    }
    function receive(message) {
      if (message.type === "logs.page" && message.requestId === exportRequest) {
        exportRequest = 0;
        if (message.error) { status.textContent = t("logs.error") + " · " + message.error; return; }
        const rows = Array.isArray(message.rows) ? message.rows : [];
        if (rows.length) vscode.postMessage({ type: "message.copy", text: rows.map(exported).join("\n") + "\n" });
        status.textContent = rows.length ? t("logs.copied", rows.length) : t("logs.empty");
        return;
      }
      if (message.type === "logs.runs" && message.requestId === catalogRequest) {
        if (message.error) { status.textContent = t("logs.error") + " · " + message.error; return; }
        const changed = catalogSignature !== JSON.stringify(message.runs);
        catalogSignature = JSON.stringify(message.runs);
        runs = Array.isArray(message.runs) ? message.runs : [];
        if (!initialized) {
          initialized = true;
          // An empty request field shows every run's logs, newest runs first.
          sync(); read(true);
        } else if (changed) sync();
      }
      if (message.type !== "logs.page" || message.requestId !== pageRequest) return;
      busy = false;
      if (message.error) { status.textContent = t("logs.error") + " · " + message.error; issues.hidden = true; list.replaceChildren(); signature = ""; previous.disabled = more.disabled = true; return; }
      const rows = Array.isArray(message.rows) ? message.rows : [];
      status.textContent = !rows.length ? t("logs.empty") : message.total !== undefined ? t("logs.count", (query.offset || 0) + 1, (query.offset || 0) + rows.length, message.total)
        : t("logs.range", (query.offset || 0) + 1, (query.offset || 0) + rows.length);
      next = message.next; previous.disabled = !(query.offset > 0); more.disabled = next === undefined;
      showIssues(message.issues || []);
      const current = JSON.stringify(rows);
      if (current === signature) return;
      signature = current;
      const open = new Set([...list.querySelectorAll("details[open]")].map(item => item.dataset.logId));
      list.replaceChildren();
      let lastRun, previousAt;
      for (const row of rows) {
        const detail = node("details", undefined, "logs-row");
        // Each run starts a visible group so separate requests never read as one stream.
        if (row.agentId + "/" + row.runId !== lastRun) {
          // The run header carries the date and run identity once; every row below shows only the time.
          // The first step measures from the run's start (recorded in the catalogue) so it has a time too.
          lastRun = row.agentId + "/" + row.runId;
          const run = runs.find(item => item.agentId === row.agentId && item.runId === row.runId);
          previousAt = run?.at && Number.isFinite(Date.parse(run.at)) ? Date.parse(run.at) : undefined;
          const started = row.at && Number.isFinite(Date.parse(row.at)) ? new Date(row.at).toLocaleDateString(language) : "";
          list.append(node("div", [started, row.role ? t("ui.role." + row.role) : "", row.runId].filter(Boolean).join(" · "), "logs-run-head"));
        }
        detail.dataset.logId = row.id; detail.dataset.severity = row.severity; detail.open = open.has(row.id);
        detail.dataset.kind = row.kind || "record"; if (row.raw) detail.dataset.raw = "true";
        const summary = node("summary");
        const at = row.at && Number.isFinite(Date.parse(row.at)) ? new Date(row.at) : undefined;
        const label = at ? at.toLocaleTimeString(language) : t("logs.noTime");
        const time = node("time", label, "logs-time");
        if (at) { time.dateTime = row.at; time.title = at.toLocaleString(language) + (row.timeKind && row.timeKind !== "recorded" ? " · " + t("logs.time." + row.timeKind) : ""); }
        // The finished attempt is the run's result line, not a progress step.
        const kindKey = "logs.kind." + (row.event === "attempt.finished" ? "result" : row.kind || "record");
        summary.append(time, node("span", t(kindKey) === kindKey ? t("logs.kind.record") : t(kindKey), "logs-kind"));
        // One shape for every row: time · kind · role · what happened. Steps that carry content (request, tool, reasoning,
        // response, file, error) show that content; runtime milestones show their step name with any detail.
        summary.append(node("span", row.role ? t("ui.role." + row.role) : "", "logs-role"));
        const outcome = { completed: t("logs.outcome.completed"), failed: t("logs.outcome.failed"), cancelled: t("logs.outcome.cancelled") }[row.summary] || row.summary || "";
        const step = row.event === "attempt.finished" ? t("logs.finished", outcome) : row.kind === "usage" ? usage(row.tokens) || t("logs.kind.usage")
          : ["lifecycle", "result", "record"].includes(row.kind) && !/\.(md|json)$/.test(row.event) ? [row.event, row.summary].filter(Boolean).join(" · ") : row.summary || row.event;
        const text = node("span", step, "logs-summary"); text.title = [row.event, row.summary].filter(Boolean).join(" · ");
        summary.append(text);
        // Every row shows a time: the recorded duration, or else the time since the previous step of this run (dimmed).
        const atMs = row.at && Number.isFinite(Date.parse(row.at)) ? Date.parse(row.at) : undefined;
        const gap = row.durationMs > 0 ? undefined : atMs !== undefined && previousAt !== undefined ? Math.max(0, atMs - previousAt) : undefined;
        if (atMs !== undefined) previousAt = atMs;
        const elapsed = row.durationMs > 0 ? duration(row.durationMs) : gap !== undefined ? (gap < 1 ? "0 ms" : duration(gap)) : "";
        const took = node("span", elapsed, "logs-meta logs-duration");
        if (gap !== undefined) { took.classList.add("is-gap"); took.title = t("logs.gap"); }
        const amount = row.kind === "usage" ? "" : usage(row.tokens);
        summary.append(node("span", amount, "logs-meta"), took);
        if (!["INFO", "DEBUG"].includes(row.severity)) summary.append(node("span", row.severity, "logs-severity"));
        const identity = node("div", [row.agentId, row.runId, row.source + ":" + row.line, row.event, row.severity].join(" · "), "logs-identity");
        const body = recordBody(row.body); // Original stored text as text nodes only; never executable HTML.
        detail.append(summary, identity, body); list.append(detail);
      }
    }
    /** A JSON record reads as indented key/value lines with nested groups folded; other text stays as stored. */
    function recordBody(text) {
      let value;
      try { value = JSON.parse(text); } catch { value = undefined; }
      if (!value || typeof value !== "object") return node("pre", text);
      const root = node("pre", undefined, "logs-json");
      const scalar = item => item === null ? "null" : typeof item === "string" ? JSON.stringify(item) : String(item);
      const entries = item => Array.isArray(item) ? item.map((child, index) => [String(index), child]) : Object.entries(item);
      function append(parent, key, item, depth) {
        if (item && typeof item === "object") {
          const children = entries(item), brackets = Array.isArray(item) ? ["[", "]"] : ["{", "}"];
          const group = node("details", undefined, "logs-json-group");
          const preview = children.slice(0, 3).map(([name]) => name).join(", ") + (children.length > 3 ? ", …" : "");
          const summary = node("summary");
          summary.append(node("span", key, "logs-json-key"), node("span", ` ${brackets[0]} ${children.length ? preview : ""} ${brackets[1]}`, "logs-json-preview"));
          group.append(summary);
          for (const [name, child] of children) append(group, name, child, depth + 1);
          parent.append(group); return;
        }
        const line = node("div", undefined, "logs-json-line");
        line.append(node("span", key, "logs-json-key"), node("span", ": "), node("span", scalar(item), "logs-json-value"));
        parent.append(line);
      }
      for (const [name, child] of entries(value)) append(root, name, child, 0);
      return root;
    }
    function setVisible(value, selection) {
      visible = value;
      if (!value) return;
      if (selection) { query = { ...selection, offset: 0 }; initialized = true; sync(); read(true); }
      catalog();
      if (initialized && !selection) read();
    }
    sync();
    return { receive, setVisible };
  };
})();
