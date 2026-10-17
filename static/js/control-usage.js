(function (root) {
  "use strict";
  const fields = ["inputTokens", "cachedInputTokens", "outputTokens", "reasoningOutputTokens"];
  const valid = value => Number.isSafeInteger(value) && value >= 0;
  const unique = runs => [...new Map(runs.map(run => [run.agentId + "/" + run.runId, run])).values()];
  function summary(runs) {
    runs = unique(runs);
    const result = { runs: runs.length, completed: 0, failed: 0, cancelled: 0, checks: 0, checksKnown: 0, passed: 0, verificationKnown: 0, retries: 0, retriesKnown: 0, tokens: {} };
    for (const key of fields) result.tokens[key] = { value: null, observed: 0, complete: 0 };
    for (const run of runs) {
      const value = run.measurement || {};
      if (run.status === "completed") result.completed++;
      if (["failed", "runtime-error"].includes(run.status)) result.failed++;
      if (run.status === "cancelled") result.cancelled++;
      if (typeof value.checksRun === "boolean") { result.checksKnown++; if (value.checksRun) result.checks++; }
      if (["pass", "fail"].includes(value.verification)) { result.verificationKnown++; if (value.verification === "pass") result.passed++; }
      if (valid(value.retries)) { result.retriesKnown++; result.retries += value.retries; }
      for (const key of fields) {
        const metric = result.tokens[key], count = value.tokens?.[key];
        if (valid(count)) { metric.value = (metric.value || 0) + count; metric.observed++; if (value.partial?.[key] === false) metric.complete++; }
      }
    }
    return result;
  }
  root.AgentFactoryUsageSummary = summary;
  root.AgentFactoryControlUsage = function ({ container, vscode, t, language, saved, persist, openLogs }) {
    let runs = [], requestId = 0, pending = false, visible = false, signature;
    const filters = { group: "day", ...(saved || {}) }, controls = {};
    const node = (tag, text, cls) => { const element = document.createElement(tag); if (text !== undefined) element.textContent = text; if (cls) element.className = cls; return element; };
    const toolbar = node("div", undefined, "logs-toolbar");
    for (const [key, type] of [["group", "select"], ["role", "select"], ["model", "select"], ["from", "date"], ["to", "date"]]) {
      const label = node("label", t("meter." + key)), input = node(type === "select" ? "select" : "input");
      if (type !== "select") input.type = type;
      input.dataset.usageField = key; label.append(input); toolbar.append(label); controls[key] = input;
      input.addEventListener("change", () => { filters[key] = input.value; persist(filters); render(); });
    }
    function options(input, pairs, value) {
      input.replaceChildren();
      if (value && !pairs.some(([key]) => key === value)) pairs.push([value, value]);
      for (const [key, label] of pairs) { const option = node("option", label); option.value = key; input.append(option); }
      input.value = value || "";
    }
    options(controls.group, ["day", "task", "role", "model", "prompt"].map(key => [key, t("meter." + key)]), filters.group);
    for (const key of ["from", "to"]) controls[key].value = filters[key] || "";
    const refresh = node("button", t("logs.refresh"), "maestro-button"); refresh.type = "button"; toolbar.append(refresh);
    const liveLabel = node("label", t("logs.live")), live = node("input"); live.type = "checkbox"; live.checked = true; liveLabel.append(live); toolbar.append(liveLabel);
    const status = node("p", "", "logs-status"); status.setAttribute("role", "status");
    const note = node("p", t("meter.accounting"), "logs-status"), body = node("div", undefined, "usage-body"), issues = node("details", undefined, "logs-issues");
    container.append(toolbar, status, note, issues, body);
    const display = value => valid(value) ? value.toLocaleString(language) : t("meter.unknown");
    const day = run => run.at && Number.isFinite(Date.parse(run.at)) ? new Date(run.at).toISOString().slice(0, 10) : "";
    const role = run => run.role ? t("ui.role." + run.role) : t("meter.unknown");
    const task = run => run.workflowId && run.taskId ? run.workflowId + "/" + run.taskId : "";
    function token(value) {
      if (value.value === null) return t("meter.unknown");
      return display(value.value) + " · " + t("meter.coverage", value.complete, value.observed);
    }
    function table(headers, rows) {
      const wrapper = node("div", undefined, "usage-table-wrap"), table = node("table", undefined, "usage-table");
      wrapper.tabIndex = 0; wrapper.setAttribute("aria-label", t("meter.table"));
      const head = node("thead"), tr = node("tr"); for (const title of headers) { const th = node("th", title); th.scope = "col"; tr.append(th); } head.append(tr);
      const tbody = node("tbody"); for (const values of rows) { const row = node("tr"); for (const value of values) row.append(node("td", value)); tbody.append(row); }
      table.append(head, tbody); wrapper.append(table); return wrapper;
    }
    function render() {
      if (filters.from && filters.to && filters.from > filters.to) { body.replaceChildren(); status.textContent = t("logs.invalidTime"); return; }
      const selected = unique(runs).filter(run => (!filters.role || run.role === filters.role) && (!filters.model || run.measurement?.model === filters.model)
        && (!filters.from || day(run) && day(run) >= filters.from) && (!filters.to || day(run) && day(run) <= filters.to));
      const open = new Set([...body.querySelectorAll("details[open]")].map(detail => detail.dataset.run));
      body.replaceChildren(); status.textContent = t("meter.runs", selected.length, runs.length);
      if (!selected.length) { body.append(node("p", t("meter.empty"))); return; }
      const groups = new Map();
      for (const run of selected) {
        const key = filters.group === "day" ? day(run) : filters.group === "task" ? task(run) : filters.group === "role" ? role(run) : filters.group === "model" ? [run.measurement?.provider, run.measurement?.model].filter(Boolean).join(" / ") : run.measurement?.promptVersions?.join(" / ");
        const label = key || t("meter.unknown"); if (!groups.has(label)) groups.set(label, []); groups.get(label).push(run);
      }
      const row = (name, values) => { const value = summary(values); return [name, display(value.runs), ...fields.map(key => token(value.tokens[key])),
        display(value.completed), display(value.failed), display(value.cancelled), value.retriesKnown ? display(value.retries) + ` (${value.retriesKnown}/${value.runs})` : t("meter.unknown"),
        `${value.checks}/${value.checksKnown}`, `${value.passed}/${value.verificationKnown}`]; };
      body.append(table([t("meter." + filters.group), t("meter.runCount"), ...fields.map(key => t("meter." + key)), t("meter.completed"), t("meter.failed"), t("meter.cancelled"), t("meter.retries"), t("meter.checks"), t("meter.verification")],
        [row(t("meter.total"), selected), ...[...groups].sort(([a], [b]) => b.localeCompare(a)).map(([key, values]) => row(key, values))]));
      body.append(node("h3", t("meter.details")));
      for (const run of selected) {
        const measured = run.measurement || {}, detail = node("details", undefined, "logs-row"); detail.dataset.run = run.agentId + "/" + run.runId; detail.open = open.has(detail.dataset.run);
        detail.append(node("summary", [day(run), role(run), measured.model, run.title || run.runId, run.status ? t("maestro.recordedState." + run.status) : t("meter.unknown")].filter(Boolean).join(" · ")));
        detail.append(node("p", run.agentId + " · " + run.runId, "logs-identity"));
        const button = node("button", t("logs.open"), "maestro-button"); button.type = "button"; button.addEventListener("click", () => openLogs({ agentId: run.agentId, runId: run.runId })); detail.append(button);
        const attempts = measured.attempts || [];
        if (!attempts.length) detail.append(node("p", t("meter.legacy"), "logs-status"));
        for (const attempt of attempts) {
          detail.append(node("h4", t("meter.attempt", attempt.attempt)), node("p", [attempt.provider, attempt.model, attempt.promptVersion].filter(Boolean).join(" · "), "logs-identity"));
          detail.append(table([...fields.map(key => t("meter." + key)), ...["fixedUtf8Bytes", "dynamicUtf8Bytes", "providerTurns", "toolCalls", "toolOutputUtf8Bytes", "inferenceCalls"].map(key => t("meter." + key))],
            [[...fields.map(key => display(attempt.tokens[key])), ...["fixedUtf8Bytes", "dynamicUtf8Bytes", "providerTurns", "toolCalls", "toolOutputUtf8Bytes", "inferenceCalls"].map(key => display(attempt.metrics[key]))]]));
        }
        body.append(detail);
      }
    }
    function request() {
      if (!visible || pending) return;
      pending = true; status.textContent = t("meter.loading"); vscode.postMessage({ type: "usage.request", requestId: ++requestId });
    }
    refresh.addEventListener("click", request);
    const timer = setInterval(() => { if (!document.hidden && live.checked) request(); }, 5000);
    window.addEventListener("pagehide", () => clearInterval(timer));
    function receive(message) {
      if (message.type !== "usage.report" || message.requestId !== requestId) return;
      pending = false;
      if (message.error) { status.textContent = t("logs.error") + " · " + message.error; return; }
      const next = JSON.stringify(message.runs || []);
      runs = message.runs || [];
      if (signature !== next) {
        signature = next;
        options(controls.role, [["", t("logs.all")], ...[...new Set(runs.map(run => run.role).filter(Boolean))].map(key => [key, t("ui.role." + key)])], filters.role);
        options(controls.model, [["", t("logs.all")], ...[...new Set(runs.map(run => run.measurement?.model).filter(Boolean))].map(key => [key, key])], filters.model);
        render();
      } else status.textContent = t("meter.updated");
      issues.replaceChildren(); issues.hidden = !message.issues?.length;
      if (message.issues?.length) { issues.append(node("summary", t("logs.sources", message.issues.length))); for (const issue of message.issues) issues.append(node("p", [issue.agentId, issue.runId, issue.source, t("logs." + issue.status), issue.error].filter(Boolean).join(" · "))); }
    }
    return { receive, setVisible(value) { visible = value; if (value) request(); } };
  };
})(globalThis);
