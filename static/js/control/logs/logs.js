(function () {
  "use strict";
  globalThis.AgentFactoryControlLogs = function ({ container, vscode, t, language, saved, persist }) {
    let runs = [], sequence = 0, catalogRequest = 0, pageRequest = 0, visible = false, busy = false, shown = false, next, catalogSignature, catalogPending = false, lastRows = [];
    // Runs a page showed that the catalogue did not know yet; each is looked up once (helper screens L19).
    const unknownRuns = new Set();
    let query = { ...(saved || {}), offset: 0 }, signature = "";
    const node = (tag, text, className) => { const element = document.createElement(tag); if (text !== undefined) element.textContent = text; if (className) element.className = className; return element; };
    const toolbar = node("div", undefined, "logs-toolbar");
    // People look up one request; reading the records in depth is left to the conductor.
    const requestLabel = node("label", t("logs.request"));
    const requestInput = node("input"); requestInput.type = "search"; requestInput.dataset.logField = "request";
    requestInput.placeholder = t("logs.request.placeholder"); requestInput.title = t("logs.request.hint"); requestInput.spellcheck = false;
    requestLabel.append(requestInput); toolbar.append(requestLabel);
    const refresh = node("button", undefined, "maestro-icon-button"); refresh.type = "button";
    refresh.setAttribute("aria-label", t("logs.refresh")); refresh.title = t("logs.refresh");
    const refreshIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg"); refreshIcon.setAttribute("viewBox", "0 0 16 16"); refreshIcon.setAttribute("aria-hidden", "true"); refreshIcon.setAttribute("focusable", "false");
    const refreshPath = document.createElementNS("http://www.w3.org/2000/svg", "path"); refreshPath.setAttribute("d", "M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3");
    refreshIcon.append(refreshPath); refresh.append(refreshIcon); toolbar.append(refresh);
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
    // The catalogue (every run's start, role and profile) is read once per screen and again only when a page shows a run
    // it does not know or 사용자님 refreshes: each read takes the plugin about a second (helper screens L19).
    function catalog(force = false) {
      if (catalogPending && !force) return;
      catalogPending = true; catalogRequest = ++sequence;
      vscode.postMessage({ type: "logs.runs.request", requestId: catalogRequest });
    }
    function read(reset = false) {
      if (!visible) return;
      if (reset) { query.offset = 0; signature = ""; list.replaceChildren(); }
      busy = true; pageRequest = ++sequence;
      persist(query);
      vscode.postMessage({ type: "logs.read.request", requestId: pageRequest, query: { ...query } });
    }
    let debounce;
    requestInput.addEventListener("input", () => {
      const value = requestInput.value.trim();
      query = { ...(value ? { request: value } : {}), offset: 0 }; syncScope();
      clearTimeout(debounce); debounce = setTimeout(() => read(true), 300);
    });
    refresh.addEventListener("click", () => { catalog(true); read(); });
    const duration = ms => !(ms > 0) ? "" : ms < 1000 ? Math.round(ms) + " ms" : ms < 60000 ? (ms / 1000).toFixed(1) + " s" : Math.floor(ms / 60000) + ":" + String(Math.round(ms % 60000 / 1000)).padStart(2, "0");
    const amount = value => typeof value === "number" ? value.toLocaleString(language) : "?";
    // A helper's run reads as its profile ("보조자 · 탐색"), not the shared work role ("보조자 · 개발") (helper screens L6).
    function roleLabel(row) {
      if (!row.role) return "";
      const profile = row.role === "work" && row.profile ? "ui.role." + row.profile : undefined;
      return profile && t(profile) !== profile ? t(profile) : t("ui.role." + row.role);
    }
    function usage(tokens) {
      if (!tokens) return "";
      return [tokens.input !== undefined || tokens.output !== undefined ? t("logs.tokens", amount(tokens.input), amount(tokens.output)) : "",
        tokens.context !== undefined && tokens.window !== undefined ? t("logs.context", amount(tokens.context), amount(tokens.window)) : ""].filter(Boolean).join(" · ");
    }
    previous.addEventListener("click", () => { query.offset = Math.max(0, (query.offset || 0) - 100); read(); });
    more.addEventListener("click", () => { if (next !== undefined) { query.offset = next; read(); } });
    // The poll follows the page only; the catalogue changes when a new run appears, which the page itself shows.
    const timer = setInterval(() => { if (visible && !document.hidden && !busy) read(); }, 5000);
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
      if (message.type === "logs.runs" && message.requestId === catalogRequest) {
        catalogPending = false;
        if (message.error) { status.textContent = t("logs.error") + " · " + message.error; return; }
        const changed = catalogSignature !== JSON.stringify(message.runs);
        catalogSignature = JSON.stringify(message.runs);
        runs = Array.isArray(message.runs) ? message.runs : [];
        // The page read did not wait for the catalogue; its rows learn their run's start (the first step's time) now.
        if (changed && lastRows.length) { signature = ""; render(lastRows); }
        return;
      }
      if (message.type !== "logs.page" || message.requestId !== pageRequest) return;
      busy = false;
      globalThis.AgentFactoryLoading.unmark(status);
      if (message.error) { status.textContent = t("logs.error") + " · " + message.error; issues.hidden = true; list.replaceChildren(); signature = ""; previous.disabled = more.disabled = true; return; }
      const rows = Array.isArray(message.rows) ? message.rows : [];
      const unknown = rows.map(row => row.agentId + "/" + row.runId).filter(key => !unknownRuns.has(key) && !runs.some(run => run.agentId + "/" + run.runId === key));
      if (catalogSignature !== undefined && unknown.length) { unknown.forEach(key => unknownRuns.add(key)); catalog(); }
      const missingRun = !rows.length && query.agentId && query.runId && message.issues?.some(issue => issue.agentId === query.agentId && issue.runId === query.runId && issue.status === "missing");
      status.textContent = !rows.length ? t(missingRun ? "work.missingLogs" : "logs.empty") : message.total !== undefined ? t("logs.count", (query.offset || 0) + 1, (query.offset || 0) + rows.length, message.total)
        : t("logs.range", (query.offset || 0) + 1, (query.offset || 0) + rows.length);
      next = message.next; previous.disabled = !(query.offset > 0); more.disabled = next === undefined;
      showIssues(message.issues || []);
      render(rows);
    }
    /** One step per row, grouped under a header per run. Drawn again only when the rows or the catalogue changed. */
    function render(rows) {
      lastRows = rows;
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
          list.append(node("div", [started, roleLabel(row), row.runId].filter(Boolean).join(" · "), "logs-run-head"));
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
        const role = node("span", roleLabel(row), "logs-role"); role.title = role.textContent;
        summary.append(role);
        const outcome = { completed: t("logs.outcome.completed"), failed: t("logs.outcome.failed"), cancelled: t("logs.outcome.cancelled") }[row.summary] || row.summary || "";
        const step = row.event === "attempt.finished" ? t("logs.finished", outcome) : row.kind === "usage" ? usage(row.tokens) || t("logs.kind.usage")
          : ["lifecycle", "result", "record"].includes(row.kind) && !/\.(md|json)$/.test(row.event) ? [row.event, row.summary].filter(Boolean).join(" · ") : row.summary || row.event;
        const text = node("span", step, "logs-summary"); text.title = [row.event, row.summary].filter(Boolean).join(" · ");
        summary.append(text);
        // Every row shows a time: the recorded duration, or else the time since the previous step of this run (dimmed).
        const atMs = row.at && Number.isFinite(Date.parse(row.at)) ? Date.parse(row.at) : undefined;
        const gap = row.durationMs > 0 ? undefined : atMs !== undefined && previousAt !== undefined ? Math.max(0, atMs - previousAt) : undefined;
        if (atMs !== undefined) previousAt = atMs;
        // A step recorded with the step before it (the request at the run's start) has no time of its own to show (L18).
        const elapsed = row.durationMs > 0 ? duration(row.durationMs) : gap >= 1 ? duration(gap) : "";
        const took = node("span", elapsed, "logs-meta logs-duration");
        if (elapsed && gap !== undefined) { took.classList.add("is-gap"); took.title = t("logs.gap"); }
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
      // The page is read at once, beside the catalogue; an empty request field shows every run's logs, newest first.
      if (selection) { query = { ...selection, offset: 0 }; sync(); read(true); }
      else if (!shown) { sync(); read(true); }
      else read();
      shown = true;
      if (catalogSignature === undefined) catalog();
    }
    sync();
    // Inside the dashboard the dashboard's refresh button reads the logs again, so this reader's own button is hidden.
    return { receive, setVisible, refresh() { if (visible) { catalog(true); read(); } }, refreshButton: refresh };
  };
})();
