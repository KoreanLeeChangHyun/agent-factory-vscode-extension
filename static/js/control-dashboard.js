(function (root) {
  "use strict";
  const data = root.AgentFactoryUsageData;
  root.AgentFactoryControlDashboard = function ({ container, vscode, t, language, saved, persist, openLogs }) {
    let runs = [], visible = false, pending = false, requestId = 0, signature, renderedClock, manualRefresh = false;
    let requestTimer, accountRequestTimer, requestExpired = false, accountRequestExpired = false;
    let accounts = [], accountPending = false, accountRequestId = 0, accountsReceived = false;
    const filters = { period: "month", provider: "", model: "", unit: "day", metric: "inputTokens", accountPeriod: "month", accountProvider: "", accountDisplay: "used", ...(saved || {}) };
    if (!["", "codex", "claude", "antigravity"].includes(filters.accountProvider)) filters.accountProvider = "";
    const knownProviders = ["codex", "claude", "antigravity"];
    filters.providers = Array.isArray(filters.providers) ? [...new Set(filters.providers.filter(value => typeof value === "string" && value).map(value => value === data.UNKNOWN ? value : data.providerKey(value)))] : filters.provider ? [data.providerKey(filters.provider)] : null;
    filters.accountProviders = Array.isArray(filters.accountProviders) ? [...new Set(filters.accountProviders.filter(value => knownProviders.includes(value)))] : filters.accountProvider ? [filters.accountProvider] : null;
    delete filters.provider; delete filters.accountProvider;
    if (!["week", "month", "all"].includes(filters.accountPeriod)) filters.accountPeriod = "month";
    if (!["used", "remaining"].includes(filters.accountDisplay)) filters.accountDisplay = "used";
    if (!["today", "week", "month", "all", "custom"].includes(filters.period)) filters.period = "month";
    if (!["hour", "day", "month"].includes(filters.unit)) filters.unit = "day";
    if (!["inputTokens", "outputTokens", "cachedInputTokens"].includes(filters.metric)) filters.metric = "inputTokens";
    const node = (tag, text, cls) => { const element = document.createElement(tag); if (text !== undefined) element.textContent = text; if (cls) element.className = cls; return element; };
    const svgNode = (tag, attributes, text) => { const element = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value)); if (text !== undefined) element.textContent = text; return element; };
    const number = value => value.toLocaleString(language);
    const amount = value => value === null ? t("meter.unknown") : number(value);
    const providerName = value => ({ codex: "OpenAI", openai: "OpenAI", claude: "Anthropic", anthropic: "Anthropic", antigravity: "Google", gemini: "Google", google: "Google" }[value] || value || t("meter.unknown"));
    const tokenProviderName = value => ({ codex: "Codex", claude: "Claude", antigravity: "Antigravity" }[data.providerKey(value)] || providerName(value));
    function tokenLegend(values) {
      const legend = node("div", undefined, "dashboard-token-legend");
      for (const value of values) {
        const entry = node("span", undefined, "dashboard-token-provider"); entry.dataset.tokenProvider = data.providerKey(value.provider);
        const dot = node("span", undefined, "dashboard-provider-dot"); dot.setAttribute("aria-hidden", "true");
        entry.append(dot, node("span", tokenProviderName(value.provider) + " · " + amount(value.tokens) + (value.partial ? " · " + t("dashboard.partialUsage") : "")));
        legend.append(entry);
      }
      return legend;
    }
    function providerButtons(group, key, choices, change, section) {
      const focused = group.contains(document.activeElement) ? document.activeElement.dataset.providerChoice : undefined;
      group.replaceChildren(); group.className = "maestro-scope-switch dashboard-provider-switch";
      group.setAttribute("role", "group"); group.setAttribute("aria-label", t("dashboard.filter.provider"));
      group.dataset.providerFilter = section;
      const selected = filters[key] === null ? choices : filters[key], all = choices.every(value => selected.includes(value));
      for (const value of ["", ...choices]) {
        const button = node("button"); button.type = "button"; button.dataset.providerChoice = value;
        if (section === "account") button.dataset.accountFocus = "provider/" + value;
        else button.dataset.dashboardFocus = "provider/" + value;
        button.setAttribute("aria-pressed", String(value ? selected.includes(value) : all));
        if (value) {
          button.dataset.tokenProvider = data.providerKey(value === data.UNKNOWN ? "" : value);
          const dot = node("span", undefined, "dashboard-provider-dot"); dot.setAttribute("aria-hidden", "true"); button.append(dot);
        }
        button.append(document.createTextNode(value ? tokenProviderName(value === data.UNKNOWN ? "" : value) : t("dashboard.allProviders")));
        button.addEventListener("click", () => {
          const next = value ? selected.includes(value) ? selected.filter(item => item !== value) : [...selected, value] : all ? [] : choices;
          filters[key] = choices.every(item => next.includes(item)) ? null : next;
          change();
        });
        group.append(button);
      }
      if (focused !== undefined) [...group.children].find(button => button.dataset.providerChoice === focused)?.focus({ preventScroll: true });
    }
    const save = () => persist({ ...filters });
    const toolbar = node("div", undefined, "logs-toolbar dashboard-toolbar"), refresh = node("button", undefined, "maestro-icon-button dashboard-refresh");
    const refreshIcon = svgNode("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false" });
    refreshIcon.append(svgNode("path", { d: "M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3" })); refresh.append(refreshIcon);
    refresh.setAttribute("aria-label", t("maestro.refresh")); refresh.title = t("maestro.refresh");
    refresh.type = "button"; refresh.setAttribute("aria-busy", "false");
    refresh.addEventListener("click", () => { if (manualRefresh) return; manualRefresh = true; request(true); requestAccounts(true); updateRefresh(); }); toolbar.append(refresh);
    const display = node("div", undefined, "maestro-scope-switch dashboard-quota-switch");
    display.setAttribute("role", "group"); display.setAttribute("aria-label", t("dashboard.quota.display"));
    for (const mode of ["used", "remaining"]) {
      const button = node("button", t("dashboard.quota." + mode)); button.type = "button";
      button.dataset.accountDisplay = mode; button.setAttribute("aria-pressed", String(filters.accountDisplay === mode));
      button.addEventListener("click", () => {
        if (filters.accountDisplay === mode) return;
        filters.accountDisplay = mode;
        for (const option of display.children) option.setAttribute("aria-pressed", String(option === button));
        save(); renderAccounts();
      });
      display.append(button);
    }
    toolbar.append(display);
    function updateRefresh() {
      const busy = manualRefresh && (pending || accountPending);
      if (!busy) manualRefresh = false;
      refresh.disabled = busy; refresh.setAttribute("aria-busy", String(busy));
      refresh.setAttribute("aria-label", t(busy ? "dashboard.refreshing" : "maestro.refresh"));
    }
    const form = node("div", undefined, "dashboard-filters"), controls = {};
    for (const key of ["period", "from", "to", "provider", "model", "unit"]) {
      if (key === "provider") {
        const field = node("div", undefined, "dashboard-provider-field"), group = node("div");
        field.append(node("span", t("dashboard.filter.provider")), group); form.append(field); controls.provider = group; continue;
      }
      const label = node("label", t("dashboard.filter." + key)), input = node(["from", "to"].includes(key) ? "input" : "select");
      if (input.tagName === "INPUT") { input.type = "date"; input.value = filters[key] || ""; }
      input.dataset.dashboardField = key; input.dataset.dashboardFocus = key; controls[key] = input; label.append(input); form.append(label);
      input.addEventListener("change", () => {
        filters[key] = input.value;
        if (key === "period" && input.value === "custom") {
          const today = new Date().toISOString().slice(0, 10);
          filters.from ||= today; filters.to ||= today; controls.from.value = filters.from; controls.to.value = filters.to;
        }
        showDates(); save(); render();
      });
    }
    function options(input, values, selected) {
      input.replaceChildren();
      for (const [value, text] of values) { const option = node("option", text); option.value = value; input.append(option); }
      if (selected && !values.some(([value]) => value === selected)) { const option = node("option", selected === data.UNKNOWN ? t("meter.unknown") : selected); option.value = selected; input.append(option); }
      input.value = selected || "";
    }
    options(controls.period, ["today", "week", "month", "all", "custom"].map(key => [key, t("dashboard." + key)]), filters.period);
    options(controls.unit, ["hour", "day", "month"].map(key => [key, t("dashboard.unit." + key)]), filters.unit);
    function populate() {
      const providers = [...new Set([...knownProviders, ...runs.map(run => run.measurement?.provider ? data.providerKey(run.measurement.provider) : data.UNKNOWN), ...(filters.providers || [])])];
      providerButtons(controls.provider, "providers", providers, () => { filters.model = ""; populate(); save(); render(); }, "project");
      const source = data.select(runs, { period: "all", providers: filters.providers }).runs;
      const models = [...new Set(source.map(run => run.measurement?.model || data.UNKNOWN))].sort();
      options(controls.model, [["", t("dashboard.allModels")], ...models.map(key => [key, key === data.UNKNOWN ? t("meter.unknown") : key])], filters.model);
    }
    function showDates() { form.dataset.custom = String(filters.period === "custom"); for (const key of ["from", "to"]) controls[key].parentElement.hidden = filters.period !== "custom"; }
    populate(); showDates();
    const status = node("p", "", "logs-status dashboard-status"); status.setAttribute("role", "status"); status.hidden = true;
    const accountSection = node("section", undefined, "dashboard-accounts"); accountSection.setAttribute("aria-label", t("dashboard.accounts"));
    const projectHeader = node("header", undefined, "dashboard-project-header"); projectHeader.append(node("h2", t("dashboard.projectUsage"), "dashboard-project-title"), form);
    const body = node("div", undefined, "dashboard-body"); container.append(toolbar, accountSection, projectHeader, status, body);
    const timestamp = value => value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toLocaleString(language, { timeZone: "UTC" }) + " UTC" : t("meter.unknown");
    const relativeTime = new Intl.RelativeTimeFormat(language, { numeric: "always", style: "short" });
    function resetTime(at) {
      const remaining = at - Date.now();
      if (remaining <= 0) return t("dashboard.resetPassed");
      const [unit, size] = remaining < 3600000 ? ["minute", 60000] : remaining < 86400000 ? ["hour", 3600000] : ["day", 86400000];
      return relativeTime.format(Math.max(1, Math.round(remaining / size)), unit);
    }
    function quotaGroups(account) {
      const groups = [];
      for (const window of account.windows) {
        const period = window.durationMinutes === 300 ? "fiveHour" : window.durationMinutes === 10080 ? "week" : "other";
        const family = account.provider === "codex" ? window.id.replace(/\/\d+$/, "")
          : account.provider === "claude" ? window.id.replace(/^(five_hour|seven_day)(?=_|$)/, "claude")
          : account.provider === "antigravity" ? window.id.replace(/-(weekly|5h)$/, "") : window.id;
        let group = period !== "other" && groups.find(group => group.id === family && !group[period] && !group.other);
        if (!group) { group = { id: family, label: window.label }; groups.push(group); }
        group[period] = window;
      }
      return groups;
    }
    function missingQuota(account, group, period) {
      // The user's weekly-only profiles; other missing windows do not establish unlimited usage.
      const weeklyOnly = account.provider === "codex" && account.plan === "pro" && group.id === "codex"
        || account.provider === "antigravity" && group.id === "gemini-argon-wtu";
      return period === "fiveHour" && group.week && weeklyOnly ? "unlimited" : "unknown";
    }
    function quotaCell(window, period, provider, label, missing = "unknown") {
      const cell = node("td", undefined, "dashboard-quota"), line = node("div", undefined, "dashboard-quota-line"); cell.dataset.accountPeriod = period; cell.append(line);
      const duration = period === "other" ? window.durationMinutes ? t("dashboard.quota.minutes", number(window.durationMinutes)) : window.id : t("dashboard.quota." + period + "Limit");
      line.append(node("span", period === "other" ? duration : t("dashboard.quota." + period), period === "other" ? "dashboard-quota-label" : "dashboard-mobile-label dashboard-quota-label"));
      if (!window) { cell.dataset.quotaState = missing; line.append(node("span", t("dashboard.quota." + missing), "dashboard-quota-missing")); return cell; }
      cell.dataset.accountWindow = window.id;
      cell.dataset.quotaLevel = window.usedPercent >= 80 ? "critical" : window.usedPercent >= 50 ? "warning" : "healthy";
      const percent = filters.accountDisplay === "remaining" ? 100 - window.usedPercent : window.usedPercent;
      const progress = node("progress"); progress.max = 100; progress.value = percent;
      progress.setAttribute("aria-label", provider + " · " + label + " · " + duration + " · " + t("dashboard." + filters.accountDisplay));
      line.append(node("span", number(percent) + "%", "dashboard-quota-value"), progress);
      const at = window.resetsAt * 1000;
      if (at > 0 && Number.isFinite(new Date(at).getTime())) {
        const exact = node("time", timestamp(at), "dashboard-reset-exact"), reset = node("button", resetTime(at), "dashboard-quota-reset");
        exact.id = "dashboard-reset-" + encodeURIComponent(provider + "/" + window.id); exact.dateTime = new Date(at).toISOString(); exact.hidden = true;
        reset.type = "button"; reset.title = t("dashboard.resets") + " · " + timestamp(at); reset.dataset.accountFocus = "reset/" + provider + "/" + window.id;
        reset.setAttribute("aria-label", reset.textContent + " · " + reset.title); reset.setAttribute("aria-controls", exact.id); reset.setAttribute("aria-expanded", "false");
        const expand = value => { exact.hidden = !value; reset.setAttribute("aria-expanded", String(value)); };
        reset.addEventListener("click", () => expand(exact.hidden));
        reset.addEventListener("keydown", event => { if (event.key === "Escape" && !exact.hidden) { expand(false); event.preventDefault(); event.stopPropagation(); } });
        line.append(reset); cell.append(exact);
      } else line.append(node("span", t("meter.unknown"), "dashboard-quota-reset"));
      return cell;
    }
    function renderAccounts() {
      const focus = document.activeElement?.dataset.accountFocus;
      const expanded = new Set([...accountSection.querySelectorAll("button[data-account-focus][aria-expanded='true']")].map(element => element.dataset.accountFocus));
      const accountLabel = t(filters.accountDisplay === "remaining" ? "dashboard.accountsRemaining" : "dashboard.accounts");
      accountSection.setAttribute("aria-label", accountLabel);
      const heading = node("header", undefined, "dashboard-section-header dashboard-account-header"), meta = node("p", t("dashboard.accountScopeCompact"), "dashboard-data-note");
      heading.append(node("h2", accountLabel), meta); accountSection.replaceChildren(heading);
      if (!accountsReceived) return;
      const utcTime = at => new Date(at).toLocaleTimeString(language, { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) + " UTC";
      const checked = accounts.map(account => Date.parse(account.checkedAt)).filter(Number.isFinite);
      if (checked.length) {
        const at = Math.max(...checked), time = node("time", t("dashboard.checked", utcTime(at)));
        time.dateTime = new Date(at).toISOString(); time.title = t("dashboard.checked", timestamp(at)); time.setAttribute("aria-label", time.title); meta.append(document.createTextNode(" · "), time);
      }
      const wrapper = node("div", undefined, "dashboard-table-wrap"); wrapper.tabIndex = 0; wrapper.setAttribute("aria-label", accountLabel);
      const table = node("table", undefined, "dashboard-table dashboard-account-table"), head = node("thead"), titles = node("tr"), rows = node("tbody");
      for (const key of ["dashboard.accountGroup", "dashboard.quota.fiveHourLimit", "dashboard.quota.weekLimit"]) { const th = node("th", t(key)); th.scope = "col"; titles.append(th); }
      head.append(titles);
      for (const account of accounts) {
        const provider = providerName(account.provider) + (account.plan ? " · " + account.plan : "");
        // A failed latest read of the same account keeps its last successful windows, marked with that read's time.
        const stale = account.status !== "ok" && account.windows.length > 0, succeeded = Date.parse(account.succeededAt);
        for (const [index, group] of (account.windows.length ? quotaGroups(account) : [null]).entries()) {
          const row = node("tr"); row.dataset.accountProvider = account.provider;
          const identity = node("td", undefined, "dashboard-account-identity"); identity.append(node("span", provider)); identity.title = t("dashboard.checked", timestamp(account.checkedAt)); row.append(identity);
          if (stale) {
            row.dataset.accountState = "stale";
            identity.title = t("dashboard.account.stale") + " · " + t("dashboard.account.issue." + (account.issue || "fetch-failed")) + "\n" + identity.title
              + (Number.isFinite(succeeded) ? "\n" + t("dashboard.account.lastSuccess", timestamp(succeeded)) : "");
          }
          if (!group) { const cell = node("td", t("dashboard.account.issue." + (account.issue || "no-data"))); cell.colSpan = 2; cell.className = "dashboard-account-issue"; row.append(cell); }
          else {
            row.dataset.accountGroup = group.id;
            identity.append(node("span", " / " + group.label, "dashboard-account-group"));
            if (group.other) { const cell = quotaCell(group.other, "other", provider, group.label); cell.colSpan = 2; row.append(cell); }
            else row.append(quotaCell(group.fiveHour, "fiveHour", provider, group.label, missingQuota(account, group, "fiveHour")), quotaCell(group.week, "week", provider, group.label, missingQuota(account, group, "week")));
          }
          if (stale && index === 0) {
            const note = node("span", undefined, "dashboard-account-stale"), time = node("time", Number.isFinite(succeeded) ? t("dashboard.account.lastSuccess", utcTime(succeeded)) : t("dashboard.account.lastSuccessUnknown"));
            if (Number.isFinite(succeeded)) time.dateTime = new Date(succeeded).toISOString();
            note.append(node("span", t("dashboard.account.stale")), document.createTextNode(" · "), time); identity.append(note);
          }
          rows.append(row);
        }
      }
      table.append(head, rows); wrapper.append(table); accountSection.append(wrapper);
      renderAccountHistory();
      for (const button of accountSection.querySelectorAll("button[data-account-focus]")) if (expanded.has(button.dataset.accountFocus)) button.click();
      if (focus) [...accountSection.querySelectorAll("[data-account-focus]")].find(element => element.dataset.accountFocus === focus)?.focus({ preventScroll: true });
    }
    function renderAccountHistory() {
      const section = node("section", undefined, "dashboard-account-history"), heading = node("header", undefined, "dashboard-section-header");
      heading.append(node("h3", t("dashboard.accountTrend")));
      const providerLabel = node("div", undefined, "dashboard-provider-field"), provider = node("div");
      providerLabel.append(node("span", t("dashboard.filter.provider")), provider);
      providerButtons(provider, "accountProviders", knownProviders, () => { save(); renderAccounts(); }, "account");
      heading.append(providerLabel);
      const label = node("label", t("dashboard.filter.period")), period = node("select"); period.dataset.accountFocus = "period"; period.dataset.accountPeriod = "true";
      options(period, ["week", "month", "all"].map(key => [key, t("dashboard." + key)]), filters.accountPeriod);
      period.addEventListener("change", () => { filters.accountPeriod = period.value; save(); renderAccounts(); }); label.append(period); heading.append(label); section.append(heading);
      const history = data.accountHistory(accounts, filters), points = history.points;
      heading.insertBefore(node("p", t("dashboard.accountTokens", amount(history.total)), "dashboard-account-total"), providerLabel);
      section.append(tokenLegend(history.providers));
      if (points.some(point => point.tokens !== null)) {
        const width = Math.max(280, accountSection.clientWidth || 960), left = 66, plot = width - 78, height = 36, top = 8;
        const peak = points.reduce((max, item) => Math.max(max, item.tokens ?? 0), 1), from = points[0].at, span = Math.max(86400000, points.at(-1).at - from + 86400000), step = plot * 86400000 / span;
        const svg = svgNode("svg", { viewBox: "0 0 " + width + " 72", role: "img", "aria-label": t("dashboard.accountTrend"), class: "dashboard-plot" });
        for (let index = 0; index <= 2; index++) {
          const y = top + height * (1 - index / 2); svg.append(svgNode("line", { x1: left, x2: left + plot, y1: y, y2: y, class: "dashboard-grid-line" }));
          svg.append(svgNode("text", { x: left - 10, y: y + 4, "text-anchor": "end", class: "dashboard-axis-label" }, (peak * index / 2).toLocaleString(language, { notation: "compact", maximumFractionDigits: 1 })));
        }
        for (const point of points) {
          if (point.tokens === null) continue;
          let cumulative = 0;
          for (const value of point.values) {
            cumulative += value.tokens;
            const rect = svgNode("rect", { x: left + (point.at - from) / span * plot + step * .18, y: top + height * (1 - cumulative / peak), width: Math.max(.1, Math.min(40, step * .64)), height: height * value.tokens / peak, class: "dashboard-bar", "data-token-provider": data.providerKey(value.provider) });
            rect.append(svgNode("title", {}, new Date(point.at).toISOString().slice(0, 10) + " UTC · " + tokenProviderName(value.provider) + " · " + number(value.tokens))); svg.append(rect);
          }
        }
        for (const [at, x, anchor] of [[points[0].at, left, "start"], [points.at(-1).at, left + plot, "end"]]) svg.append(svgNode("text", { x, y: 64, "text-anchor": anchor, class: "dashboard-axis-label" }, new Date(at).toISOString().slice(0, 10)));
        section.append(svg);
      } else section.append(node("p", t("dashboard.emptyUsage"), "dashboard-data-note"));
      const scope = history.providers.map(value => tokenProviderName(value.provider) + ": " + t(value.scope === "local" ? "dashboard.localHistory" : "dashboard.providerHistory")).join(" · ");
      section.append(node("p", "UTC" + (scope ? " · " + scope : ""), "dashboard-data-note dashboard-history-scope"));
      if (history.providers.some(value => value.partial || value.issue || value.tokens === null) || points.some(point => point.tokens === null)) section.append(node("p", t("dashboard.historyPartial"), "dashboard-data-note dashboard-history-partial"));
      accountSection.append(section);
    }
    function requestAccounts(force = false) {
      if (!visible || accountPending || (accountRequestExpired && !force)) return;
      accountRequestExpired = false;
      accountPending = true; vscode.postMessage({ type: "usage.account.request", requestId: ++accountRequestId, force: force === true });
      clearTimeout(accountRequestTimer);
      // Expiry releases the refresh control without cancelling the read. Automatic
      // polls keep its identity so slow replies can still complete. Manual refresh can supersede it.
      accountRequestTimer = setTimeout(() => { accountPending = false; accountRequestExpired = true; updateRefresh(); status.hidden = false; status.textContent = t("dashboard.response.unconfirmed"); }, 30000);
      if (!accountsReceived) renderAccounts();
    }
    function scope(range, group) {
      const result = {};
      if (group) { result.provider = group.provider; result.model = group.model; }
      else {
        if (filters.providers !== null) {
          const providers = [...new Set(data.select(runs, { period: "all", providers: filters.providers }).runs.map(run => run.measurement?.provider || ""))];
          if (providers.length === 1) result.provider = providers[0]; else result.providers = providers;
        }
        if (filters.model) result.model = filters.model === data.UNKNOWN ? "" : filters.model;
      }
      if (range?.from !== undefined) result.runFrom = new Date(range.from).toISOString();
      if (range?.to !== undefined) result.runTo = new Date(range.to).toISOString();
      return result;
    }
    function metricText(metric, total) {
      return amount(metric.value) + (metric.value !== null && metric.complete < total ? " · " + t("dashboard.partialUsage") : "");
    }
    function comparison(current, previous, total, previousTotal) {
      if (current.value === null || previous.value === null || current.complete !== total || previous.complete !== previousTotal || !previousTotal) return "";
      if (!previous.value) return current.value ? t("dashboard.previousZero") : t("dashboard.unchanged");
      const delta = (current.value - previous.value) / previous.value * 100;
      return (delta > 0 ? "+" : "") + delta.toLocaleString(language, { maximumFractionDigits: 1 }) + "% · " + t("dashboard.previousPeriod");
    }
    function render() {
      const focus = document.activeElement?.dataset.dashboardFocus, now = Date.now(), selected = data.select(runs, filters, now);
      body.replaceChildren(); renderedClock = Math.floor(now / (filters.unit === "hour" ? 3600000 : 86400000));
      if (selected.bounds.invalid) { body.append(node("p", t("logs.invalidTime"), "dashboard-empty")); return; }
      const totals = data.summary(selected.runs), previous = data.summary(selected.previous);
      const stats = node("div", undefined, "dashboard-stats");
      if (filters.providers?.length === 1) stats.dataset.tokenProvider = data.providerKey(filters.providers[0]);
      for (const key of ["inputTokens", "outputTokens", "cachedInputTokens"]) {
        const card = node("section", undefined, "dashboard-stat"), notes = node("div", undefined, "dashboard-stat-notes"); card.dataset.metric = key; card.setAttribute("aria-label", t("dashboard." + key));
        card.append(node("h2", t("dashboard." + key)), node("strong", amount(totals.tokens[key].value), "dashboard-stat-value"));
        if (key === "cachedInputTokens") notes.append(node("small", t("dashboard.cacheSubset"), "dashboard-data-note"));
        const metric = totals.tokens[key];
        if (metric.value !== null && metric.complete < totals.runs) notes.append(node("small", t("dashboard.coverage", metric.complete, totals.runs), "dashboard-partial"));
        const change = comparison(metric, previous.tokens[key], totals.runs, previous.runs);
        if (change) notes.append(node("small", change, "dashboard-comparison"));
        if (notes.childNodes.length) card.append(notes);
        stats.append(card);
      }
      body.append(stats);
      const chart = node("section", undefined, "dashboard-chart"); chart.setAttribute("aria-label", t("dashboard.trend"));
      const heading = node("header", undefined, "dashboard-section-header"); heading.append(node("h2", t("dashboard.trend")), node("p", t("dashboard.recordCount", number(selected.runs.length)), "dashboard-record-count"));
      const metricLabel = node("label", t("dashboard.chartMetric")), metric = node("select"); metric.dataset.dashboardField = "metric"; metric.dataset.dashboardFocus = "metric";
      options(metric, ["inputTokens", "outputTokens", "cachedInputTokens"].map(key => [key, t("dashboard." + key)]), filters.metric);
      metric.addEventListener("change", () => { filters.metric = metric.value; save(); render(); }); metricLabel.append(metric); heading.append(metricLabel); chart.append(heading); body.append(chart);
      heading.insertBefore(tokenLegend(data.providerGroups(selected.runs).map(group => ({ provider: group.provider, tokens: group.summary.tokens[filters.metric].value }))), metricLabel);
      const buckets = data.series(selected.runs, filters.unit, selected.bounds);
      if (!buckets.length) chart.append(node("p", t(selected.runs.length ? "dashboard.noDatedRecords" : "dashboard.emptyUsage"), "dashboard-empty"));
      else if (buckets.every(bucket => bucket.summary.tokens[filters.metric].value === null)) chart.append(node("p", t("dashboard.noMeasuredTokens"), "dashboard-empty"));
      else drawChart(chart, buckets);
      const undated = selected.runs.filter(run => data.time(run) === null).length;
      if (undated) {
        const note = chart.querySelector(".dashboard-chart-note");
        if (note) note.append(document.createTextNode(" · " + t("dashboard.undated", number(undated))));
        else chart.append(node("p", t("dashboard.undated", number(undated)), "dashboard-data-note"));
      }
      if (selected.runs.length) drawTable(selected.runs, selected.bounds);
      if (focus) [...body.querySelectorAll("[data-dashboard-focus]")].find(element => element.dataset.dashboardFocus === focus)?.focus({ preventScroll: true });
    }
    function drawChart(container, buckets) {
      const viewport = Math.max(280, container.clientWidth || 960);
      const chart = svgNode("svg", { viewBox: "0 0 " + viewport + " 104", role: "group", "aria-label": t("dashboard.chartLabel", t("dashboard." + filters.metric)), class: "dashboard-plot" });
      const defs = svgNode("defs", {}), pattern = svgNode("pattern", { id: "dashboard-partial-pattern", width: 6, height: 6, patternUnits: "userSpaceOnUse" });
      pattern.append(svgNode("path", { d: "M-1 1L1 -1M0 6L6 0M5 7L7 5", class: "dashboard-pattern" })); defs.append(pattern); chart.append(defs);
      const values = buckets.map(bucket => bucket.summary.tokens[filters.metric].value);
      const peak = values.reduce((value, next) => Math.max(value, next ?? 0), 0), targetStep = Math.max(1, peak / 4);
      const magnitude = 10 ** Math.floor(Math.log10(targetStep)), tickStep = [1, 2, 2.5, 5, 10].find(value => value * magnitude >= targetStep) * magnitude;
      const max = tickStep * 4, left = 66, width = viewport - 78, top = 10, height = 56;
      for (let index = 0; index <= 4; index++) {
        const y = top + height - height * index / 4;
        chart.append(svgNode("line", { x1: left, y1: y, x2: left + width, y2: y, class: "dashboard-grid-line" }));
        chart.append(svgNode("text", { x: left - 10, y: y + 4, "text-anchor": "end", class: "dashboard-axis-label" }, (max * index / 4).toLocaleString(language, { notation: "compact", maximumFractionDigits: 1 })));
      }
      const step = width / buckets.length, tickEvery = Math.max(1, Math.ceil(buckets.length / Math.max(2, Math.floor(width / (filters.unit === "hour" ? 100 : 72)))));
      buckets.forEach((bucket, index) => {
        const metric = bucket.summary.tokens[filters.metric], value = metric.value, x = left + step * index;
        const barWidth = Math.max(0.1, Math.min(step * 0.64, 40)), barX = x + (step - barWidth) / 2;
        const label = new Date(bucket.at).toISOString().slice(0, filters.unit === "month" ? 7 : filters.unit === "hour" ? 13 : 10).replace("T", " ");
        const group = svgNode("g", { "data-bucket": String(bucket.at), class: "dashboard-chart-bucket" });
        const description = label + " UTC · " + t("dashboard." + filters.metric) + ": " + metricText(metric, bucket.runs.length);
        group.append(svgNode("title", {}, description));
        if (bucket.runs.length) {
          group.setAttribute("role", "button"); group.setAttribute("tabindex", "0"); group.setAttribute("aria-label", description + " · " + t("logs.tab"));
          group.dataset.dashboardFocus = "bucket/" + bucket.at;
          const open = () => openLogs(scope(bucket));
          group.addEventListener("click", open); group.addEventListener("keydown", event => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); open(); } });
        }
        group.append(svgNode("rect", { x, y: top, width: Math.max(step, 0.1), height: height + 4, class: "dashboard-chart-hit" }));
        if (value !== null) {
          const barHeight = value / max * height;
          let cumulative = 0;
          for (const provider of data.providerGroups(bucket.runs)) {
            const tokens = provider.summary.tokens[filters.metric].value;
            if (tokens === null) continue;
            cumulative += tokens;
            const rect = svgNode("rect", { x: barX, y: top + height - cumulative / max * height, width: barWidth, height: tokens / max * height, class: "dashboard-bar", "data-token-provider": data.providerKey(provider.provider) });
            rect.append(svgNode("title", {}, tokenProviderName(provider.provider) + " · " + t("dashboard." + filters.metric) + ": " + number(tokens))); group.append(rect);
          }
          if (metric.complete < bucket.runs.length) group.append(svgNode("rect", { x: barX, y: top + height - Math.max(barHeight, 1), width: barWidth, height: Math.max(barHeight, 1), fill: "url(#dashboard-partial-pattern)" }));
        } else if (bucket.runs.length) group.append(svgNode("text", { x: x + step / 2, y: top + height - 5, "text-anchor": "middle", class: "dashboard-axis-label" }, "?"));
        chart.append(group);
        if (index % tickEvery === 0) {
          const text = filters.unit === "hour" ? label.slice(5) + ":00" : filters.unit === "month" ? label : label.slice(5);
          chart.append(svgNode("text", { x: Math.min(x + step / 2, left + width - 30), y: 92, "text-anchor": "middle", class: "dashboard-axis-label" }, text));
        }
      });
      const notes = [t("dashboard.utc")];
      if (buckets.some(bucket => bucket.summary.tokens[filters.metric].value !== null && bucket.summary.tokens[filters.metric].complete < bucket.runs.length)) notes.push(t("dashboard.partialBars"));
      container.append(chart, node("p", notes.join(" · "), "dashboard-data-note dashboard-chart-note"));
    }
    function drawTable(runs, range) {
      const section = node("section", undefined, "dashboard-breakdown"); section.setAttribute("aria-label", t("dashboard.breakdown")); section.append(node("h2", t("dashboard.breakdown")));
      const wrapper = node("div", undefined, "dashboard-table-wrap"); wrapper.tabIndex = 0; wrapper.setAttribute("aria-label", t("dashboard.tableLabel"));
      const table = node("table", undefined, "dashboard-table"), head = node("thead"), titles = node("tr");
      for (const key of ["dashboard.filter.provider", "dashboard.filter.model", "dashboard.inputTokens", "dashboard.outputTokens", "dashboard.cachedInputTokens", "dashboard.records"]) { const th = node("th", t(key)); th.scope = "col"; titles.append(th); }
      head.append(titles); const rows = node("tbody");
      for (const group of data.groups(runs)) {
        const row = node("tr"); row.dataset.provider = group.provider; row.dataset.model = group.model;
        row.dataset.tokenProvider = data.providerKey(group.provider);
        const model = node("td"), button = node("button", group.model || t("meter.unknown"), "dashboard-model-link"); button.type = "button";
        button.dataset.dashboardFocus = "group/" + JSON.stringify([group.provider, group.model]);
        button.setAttribute("aria-label", providerName(group.provider) + " · " + (group.model || t("meter.unknown")) + " · " + t("logs.tab"));
        button.addEventListener("click", () => openLogs(scope(range, group))); model.append(button);
        row.append(node("td", providerName(group.provider)), model);
        for (const key of ["inputTokens", "outputTokens", "cachedInputTokens"]) row.append(node("td", metricText(group.summary.tokens[key], group.summary.runs)));
        row.append(node("td", number(group.summary.runs))); rows.append(row);
      }
      table.append(head, rows); wrapper.append(table); section.append(wrapper); body.append(section);
    }
    function request(force = false) {
      if (!visible || pending || (requestExpired && !force)) return;
      requestExpired = false;
      pending = true;
      vscode.postMessage({ type: "usage.request", requestId: ++requestId });
      clearTimeout(requestTimer);
      requestTimer = setTimeout(() => { pending = false; requestExpired = true; updateRefresh(); status.hidden = false; status.textContent = t("dashboard.response.unconfirmed"); }, 30000);
    }
    let resizeFrame;
    window.addEventListener("resize", () => {
      cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(() => { if (visible) { if (signature !== undefined) render(); renderAccounts(); } });
    });
    const timer = setInterval(() => { if (visible && !document.hidden) request(); }, 5000);
    const accountTimer = setInterval(() => { if (visible && !document.hidden) requestAccounts(); }, 60000);
    window.addEventListener("pagehide", () => { clearInterval(timer); clearInterval(accountTimer); clearTimeout(requestTimer); clearTimeout(accountRequestTimer); cancelAnimationFrame(resizeFrame); });
    return {
      setVisible(value) { visible = value; if (value) { request(); requestAccounts(); requestAnimationFrame(() => { if (visible) { if (signature !== undefined) render(); renderAccounts(); } }); } },
      receive(message) {
        if (message.type === "usage.account.report") {
          if (message.requestId !== accountRequestId) return;
          clearTimeout(accountRequestTimer); accountRequestExpired = false; accountPending = false; accountsReceived = true; accounts = message.accounts || []; updateRefresh(); renderAccounts(); return;
        }
        if (message.type !== "usage.report" || message.requestId !== requestId) return;
        clearTimeout(requestTimer); requestExpired = false; pending = false; updateRefresh();
        if (message.error) { status.hidden = false; status.textContent = t("logs.error") + " · " + message.error; return; }
        const next = data.unique(message.runs || []), nextSignature = JSON.stringify(next.map(run => [run.agentId, run.runId, run.at, run.measurement?.provider, run.measurement?.model, run.measurement?.tokens, run.measurement?.partial]));
        runs = next;
        if (signature !== nextSignature) { signature = nextSignature; populate(); render(); }
        else if (renderedClock !== Math.floor(Date.now() / (filters.unit === "hour" ? 3600000 : 86400000))) render();
        status.hidden = !message.issues?.length;
        status.textContent = message.issues?.length ? t("dashboard.partialSources", message.issues.length) : "";
      }
    };
  };
})(globalThis);
