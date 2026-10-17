(function () {
  "use strict";
  globalThis.AgentFactoryControlLogs = function ({ container, vscode, t, language, saved, persist }) {
    let runs = [], sequence = 0, catalogRequest = 0, pageRequest = 0, visible = false, busy = false, initialized = false, next, catalogSignature;
    let query = { ...(saved || {}), offset: 0 }, signature = "";
    const node = (tag, text, className) => { const element = document.createElement(tag); if (text !== undefined) element.textContent = text; if (className) element.className = className; return element; };
    const toolbar = node("div", undefined, "logs-toolbar");
    const controls = {};
    function field(key, type) {
      const label = node("label", t("logs." + key));
      const input = node(type === "select" ? "select" : "input");
      if (type !== "select") input.type = type;
      input.dataset.logField = key; label.append(input); toolbar.append(label); controls[key] = input;
      return input;
    }
    field("agent", "select"); field("task", "select"); field("run", "select");
    field("search", "search"); field("event", "search"); field("from", "datetime-local"); field("to", "datetime-local");
    field("errorsOnly", "checkbox"); const live = field("live", "checkbox"); live.checked = true;
    const refresh = node("button", t("logs.refresh"), "maestro-button"); refresh.type = "button"; toolbar.append(refresh);
    const status = node("p", "", "logs-status"); status.setAttribute("role", "status");
    const issues = node("details", undefined, "logs-issues");
    const list = node("div", undefined, "logs-list");
    const pager = node("div", undefined, "logs-pager");
    const previous = node("button", t("logs.previous"), "maestro-button"), more = node("button", t("logs.next"), "maestro-button");
    previous.type = more.type = "button"; pager.append(previous, more); previous.disabled = more.disabled = true;
    container.append(toolbar, status, issues, list, pager);
    const selectionKey = run => run.agentId + "/" + run.runId;
    const taskKey = run => run.workflowId && run.taskId ? run.workflowId + "/" + run.taskId : "";
    function options(input, entries, selected) {
      input.replaceChildren();
      const all = node("option", t("logs.all")); all.value = ""; input.append(all);
      const values = new Map(entries);
      if (selected && !values.has(selected)) values.set(selected, selected);
      for (const [value, label] of values) { const option = node("option", label); option.value = value; input.append(option); }
      input.value = selected || "";
    }
    function sync() {
      options(controls.agent, runs.map(run => [run.agentId, run.agentId]), query.agentId);
      options(controls.task, runs.filter(run => taskKey(run)).map(run => [taskKey(run), (run.title || run.taskId) + " · " + run.workflowId]), query.taskId ? query.workflowId + "/" + query.taskId : "");
      const filtered = runs.filter(run => (!query.agentId || run.agentId === query.agentId) && (!query.taskId || taskKey(run) === query.workflowId + "/" + query.taskId));
      options(controls.run, filtered.map(run => [selectionKey(run), [run.at, run.role ? t("ui.role." + run.role) : "", run.runId].filter(Boolean).join(" · ")]), query.runId ? query.agentId + "/" + query.runId : "");
      for (const key of ["search", "event"]) controls[key].value = query[key] || "";
      controls.errorsOnly.checked = !!query.errorsOnly;
      for (const key of ["from", "to"]) {
        const date = query[key] ? new Date(query[key]) : undefined;
        controls[key].value = date && Number.isFinite(date.getTime()) ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
      }
    }
    function catalog() {
      catalogRequest = ++sequence;
      vscode.postMessage({ type: "logs.runs.request", requestId: catalogRequest });
    }
    function read(reset = false) {
      if (!visible) return;
      if (reset) { query.offset = 0; signature = ""; list.replaceChildren(); }
      if (query.from && query.to && Date.parse(query.from) > Date.parse(query.to)) { status.textContent = t("logs.invalidTime"); busy = false; ++sequence; pageRequest = sequence; return; }
      busy = true; pageRequest = ++sequence;
      status.textContent = t("logs.loading");
      persist(query);
      vscode.postMessage({ type: "logs.read.request", requestId: pageRequest, query: { ...query } });
    }
    for (const key of ["agent", "task", "run"]) controls[key].addEventListener("change", () => {
      const value = controls[key].value;
      if (key === "agent") { query.agentId = value || undefined; query.runId = undefined; }
      if (key === "task") { [query.workflowId, query.taskId] = value ? value.split("/") : []; query.runId = undefined; query.agentId = undefined; }
      if (key === "run") { if (value) [query.agentId, query.runId] = value.split("/"); else query.runId = undefined; }
      sync(); read(true);
    });
    let debounce;
    for (const key of ["search", "event", "from", "to", "errorsOnly"]) controls[key].addEventListener("input", () => {
      query[key] = key === "errorsOnly" ? controls[key].checked : key === "from" || key === "to" ? (controls[key].value ? new Date(controls[key].value).toISOString() : undefined) : controls[key].value || undefined;
      clearTimeout(debounce); debounce = setTimeout(() => read(true), 250);
    });
    refresh.addEventListener("click", () => { catalog(); read(); });
    previous.addEventListener("click", () => { query.offset = Math.max(0, (query.offset || 0) - 100); read(); });
    more.addEventListener("click", () => { if (next !== undefined) { query.offset = next; read(); } });
    const timer = setInterval(() => { if (visible && !document.hidden && live.checked && !busy) { catalog(); read(); } }, 5000);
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
        if (message.error) { status.textContent = t("logs.error") + " · " + message.error; return; }
        const changed = catalogSignature !== JSON.stringify(message.runs);
        catalogSignature = JSON.stringify(message.runs);
        runs = Array.isArray(message.runs) ? message.runs : [];
        if (!initialized) {
          initialized = true;
          if (!query.agentId && !query.workflowId && runs.length) { query.agentId = runs[0].agentId; query.runId = runs[0].runId; }
          sync(); read(true);
        } else if (changed) sync();
      }
      if (message.type !== "logs.page" || message.requestId !== pageRequest) return;
      busy = false;
      if (message.error) { status.textContent = t("logs.error") + " · " + message.error; issues.hidden = true; list.replaceChildren(); signature = ""; previous.disabled = more.disabled = true; return; }
      const rows = Array.isArray(message.rows) ? message.rows : [];
      status.textContent = message.total ? t("logs.count", (query.offset || 0) + 1, (query.offset || 0) + rows.length, message.total) : t("logs.empty");
      next = message.next; previous.disabled = !(query.offset > 0); more.disabled = next === undefined;
      showIssues(message.issues || []);
      const current = JSON.stringify(rows);
      if (current === signature) return;
      signature = current;
      const open = new Set([...list.querySelectorAll("details[open]")].map(item => item.dataset.logId));
      list.replaceChildren();
      for (const row of rows) {
        const detail = node("details", undefined, "logs-row"); detail.dataset.logId = row.id; detail.dataset.severity = row.severity; detail.open = open.has(row.id);
        const summary = node("summary");
        const date = row.at && Number.isFinite(Date.parse(row.at)) ? new Date(row.at).toLocaleString(language) + (row.timeKind && row.timeKind !== "recorded" ? " · " + t("logs.time." + row.timeKind) : "") : t("logs.noTime");
        summary.append(node("time", date), node("strong", row.event), node("span", row.severity));
        const identity = node("div", [row.agentId, row.runId, row.source + ":" + row.line].join(" · "), "logs-identity");
        const body = node("pre", row.body); // Original stored text; never executable HTML.
        detail.append(summary, identity, body); list.append(detail);
      }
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
