(function (root) {
  "use strict";
  const data = root.AgentFactoryUsageData;
  root.AgentFactoryControlDashboard = function ({ container, vscode, t, language, saved, persist, openLogs, onTab, refreshLogs }) {
    let runs = [], visible = false, pending = false, requestId = 0, signature, renderedClock, manualRefresh = false;
    let requestTimer, accountRequestTimer, requestExpired = false, accountRequestExpired = false, usageError = false;
    let accounts = [], accountPending = false, accountRequestId = 0, accountsReceived = false, accountSnapshot = false;
    let activeTab = "overview", tokenScope = "project", analysis, analysisAt, analysisError = false, needsAnalysis = false, requestedAnalysis = false;
    const analysisSelection = { resources: null, questions: null }, expandedRankings = new Set();
    const filters = { period: "month", provider: "", model: "", unit: "day", metric: "inputTokens", accountPeriod: "month", accountProvider: "", accountDisplay: "remaining", projectExpanded: true, ...(saved || {}) };
    if (!["", "codex", "claude", "antigravity"].includes(filters.accountProvider)) filters.accountProvider = "";
    const knownProviders = ["codex", "claude", "antigravity"];
    filters.providers = Array.isArray(filters.providers) ? [...new Set(filters.providers.filter(value => typeof value === "string" && value).map(value => value === data.UNKNOWN ? value : data.providerKey(value)))] : filters.provider ? [data.providerKey(filters.provider)] : null;
    filters.accountProviders = Array.isArray(filters.accountProviders) ? [...new Set(filters.accountProviders.filter(value => knownProviders.includes(value)))] : filters.accountProvider ? [filters.accountProvider] : null;
    delete filters.provider; delete filters.accountProvider;
    if (!["week", "month", "all"].includes(filters.accountPeriod)) filters.accountPeriod = "month";
    if (!["used", "remaining"].includes(filters.accountDisplay)) filters.accountDisplay = "remaining";
    if (!["today", "week", "month", "all", "custom"].includes(filters.period)) filters.period = "month";
    if (!["hour", "day", "month"].includes(filters.unit)) filters.unit = "day";
    if (!["inputTokens", "outputTokens", "cachedInputTokens"].includes(filters.metric)) filters.metric = "inputTokens";
    const node = (tag, text, cls) => { const element = document.createElement(tag); if (text !== undefined) element.textContent = text; if (cls) element.className = cls; return element; };
    // A ? tip beside a heading or value holds how a figure is counted (docs/skills/rule-ui-design §3).
    const helpTip = text => globalThis.AgentFactoryComponents.helpTip(text, { label: t("helpTip.label") });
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
        entry.title = entry.textContent;
        legend.append(entry);
      }
      return legend;
    }
    function providerButtons(group, key, choices, change, section) {
      const focused = group.contains(document.activeElement) ? document.activeElement.dataset.providerChoice : undefined;
      group.replaceChildren(); group.className = "board-scope-switch dashboard-provider-switch";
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
    const toolbar = node("div", undefined, "logs-toolbar dashboard-toolbar"), refresh = node("button", undefined, "board-icon-button dashboard-refresh");
    const refreshIcon = svgNode("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false" });
    refreshIcon.append(svgNode("path", { d: "M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3" })); refresh.append(refreshIcon);
    refresh.setAttribute("aria-label", t("helperBoard.refresh")); refresh.title = t("helperBoard.refresh");
    refresh.type = "button"; refresh.setAttribute("aria-busy", "false");
    refresh.addEventListener("click", () => { if (activeTab === "logs") { refreshLogs?.(); return; } if (manualRefresh) return; manualRefresh = true; request(true, ["resources", "questions"].includes(activeTab)); requestAccounts(true); updateRefresh(); });
    const tabs = node("div", undefined, "dashboard-tabs"); tabs.setAttribute("role", "tablist"); tabs.setAttribute("aria-label", t("dashboard.tab"));
    const panels = {}, tabButtons = {};
    // The run logs are the last tab; their reader (control/logs/logs.js) fills the panel and polls only while it shows.
    for (const key of ["overview", "tokens", "resources", "questions", "logs"]) {
      const button = node("button", t("dashboard.page." + key)); button.type = "button"; button.id = "dashboard-tab-" + key; button.dataset.dashboardTab = key;
      button.setAttribute("role", "tab"); button.setAttribute("aria-controls", "dashboard-panel-" + key);
      button.addEventListener("click", () => selectTab(key));
      button.addEventListener("keydown", event => {
        const keys = Object.keys(tabButtons), index = keys.indexOf(key);
        const target = event.key === "ArrowRight" ? keys[(index + 1) % keys.length] : event.key === "ArrowLeft" ? keys[(index + keys.length - 1) % keys.length] : event.key === "Home" ? keys[0] : event.key === "End" ? keys.at(-1) : undefined;
        if (target) { event.preventDefault(); selectTab(target); tabButtons[target].focus(); }
      });
      tabs.append(button); tabButtons[key] = button;
      const panel = node("section", undefined, "dashboard-panel"); panel.id = "dashboard-panel-" + key; panel.setAttribute("role", "tabpanel"); panel.setAttribute("aria-labelledby", button.id);
      panels[key] = panel;
    }
    toolbar.append(tabs, refresh);
    const display = node("div", undefined, "board-scope-switch dashboard-quota-switch");
    display.setAttribute("role", "group"); display.setAttribute("aria-label", t("dashboard.quota.display"));
    for (const mode of ["used", "remaining"]) {
      const button = node("button", t("dashboard.quota." + mode)); button.type = "button";
      button.dataset.accountDisplay = mode; button.setAttribute("aria-pressed", String(filters.accountDisplay === mode));
      button.dataset.accountFocus = "display/" + mode;
      button.addEventListener("click", () => {
        if (filters.accountDisplay === mode) return;
        filters.accountDisplay = mode;
        for (const option of display.children) option.setAttribute("aria-pressed", String(option === button));
        save(); renderAccounts();
      });
      display.append(button);
    }
    function updateRefresh() {
      const busy = manualRefresh && (pending || accountPending);
      if (!busy) manualRefresh = false;
      refresh.disabled = busy; refresh.setAttribute("aria-busy", String(busy));
      refresh.setAttribute("aria-label", t(busy ? "dashboard.refreshing" : "helperBoard.refresh"));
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
    const status = node("p", "", "logs-status dashboard-status dashboard-notice"); status.setAttribute("role", "status"); status.hidden = true;
    function updateStatus(text) { status.textContent = status.title = text; status.hidden = !text; }
    const accountSection = node("section", undefined, "dashboard-accounts"); accountSection.setAttribute("aria-label", t("dashboard.accounts"));
    const project = node("section", undefined, "dashboard-project");
    const projectTitle = node("h2", undefined, "dashboard-project-title"), projectToggle = node("button", undefined, "dashboard-project-toggle");
    projectToggle.type = "button";
    const chevron = svgNode("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false" });
    chevron.append(svgNode("path", { d: "m6 4 4 4-4 4" })); projectToggle.append(chevron, document.createTextNode(t("dashboard.projectUsage")));
    projectTitle.append(projectToggle);
    const projectHeader = node("header", undefined, "dashboard-project-header"); projectHeader.append(projectTitle, form);
    const body = node("div", undefined, "dashboard-body"); project.append(projectHeader, body);
    body.id = "dashboard-project-body"; form.id = "dashboard-project-filters";
    projectToggle.setAttribute("aria-controls", body.id + " " + form.id);
    function expandProject(expanded) {
      filters.projectExpanded = expanded; body.hidden = form.hidden = !expanded;
      projectToggle.setAttribute("aria-expanded", String(expanded));
    }
    expandProject(filters.projectExpanded !== false);
    const todaySummary = node("section", undefined, "dashboard-today");
    const historyPanel = node("section", undefined, "dashboard-provider-history"), scopeSwitch = node("div", undefined, "board-scope-switch dashboard-token-scope");
    scopeSwitch.setAttribute("role", "group"); scopeSwitch.setAttribute("aria-label", t("dashboard.tokenScope"));
    for (const key of ["project", "providers"]) {
      const button = node("button", t("dashboard.scope." + key)); button.type = "button"; button.dataset.tokenScope = key;
      button.addEventListener("click", () => { tokenScope = key; selectTab("tokens"); }); scopeSwitch.append(button);
    }
    panels.overview.append(accountSection, todaySummary);
    panels.tokens.append(scopeSwitch, project, historyPanel);
    const resourceHeader = node("header", undefined, "dashboard-analysis-header"), questionHeader = node("header", undefined, "dashboard-analysis-header");
    const resourceBody = node("div", undefined, "dashboard-analysis-body"), questionBody = node("div", undefined, "dashboard-analysis-body");
    panels.resources.append(resourceHeader, resourceBody); panels.questions.append(questionHeader, questionBody);
    const content = node("div", undefined, "dashboard-content"); content.append(status, ...Object.values(panels));
    container.append(toolbar, content);
    projectToggle.addEventListener("click", () => { expandProject(!filters.projectExpanded); save(); });
    function selectTab(key) {
      // Usage polling pauses on the logs tab; leaving it reads the current usage at once.
      const fromLogs = activeTab === "logs" && key !== "logs";
      activeTab = key;
      for (const [name, panel] of Object.entries(panels)) {
        panel.hidden = name !== key; tabButtons[name].setAttribute("aria-selected", String(name === key)); tabButtons[name].tabIndex = name === key ? 0 : -1;
      }
      project.hidden = tokenScope !== "project"; historyPanel.hidden = tokenScope !== "providers";
      for (const button of scopeSwitch.children) button.setAttribute("aria-pressed", String(button.dataset.tokenScope === tokenScope));
      (key === "resources" ? resourceHeader : key === "questions" ? questionHeader : projectHeader).append(form);
      form.hidden = key === "overview" || key === "logs" || key === "tokens" && (tokenScope !== "project" || filters.projectExpanded === false);
      controls.unit.parentElement.hidden = key !== "tokens";
      if (["resources", "questions"].includes(key) && !analysis) request(false, true);
      else if (fromLogs) request();
      render(); renderAccounts();
      content.scrollTop = 0;
      onTab?.(key);
    }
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
      const heading = node("header", undefined, "dashboard-section-header dashboard-account-header"), meta = node("p", undefined, "dashboard-data-note dashboard-account-meta");
      let contextKey = "dashboard.accountScopeCompact";
      if (accountsReceived && accountSnapshot) contextKey = accountPending ? "dashboard.account.snapshotRefreshing" : "dashboard.account.snapshotDelayed";
      else if (accountsReceived && accountRequestExpired) contextKey = "dashboard.response.unconfirmed";
      const context = node("span", t(contextKey), "dashboard-account-context");
      if (contextKey !== "dashboard.accountScopeCompact") { context.classList.add("dashboard-account-refresh"); context.setAttribute("role", "status"); }
      context.title = context.textContent; meta.append(context);
      heading.append(node("h2", accountLabel), meta, display); accountSection.replaceChildren(heading);
      if (!accountsReceived) {
        const notice = node("p", t(accountRequestExpired ? "dashboard.response.unconfirmed" : "dashboard.loading"), "dashboard-data-note dashboard-notice"); notice.title = notice.textContent; accountSection.append(notice);
        renderAccountHistory();
        if (focus) [...accountSection.querySelectorAll("[data-account-focus]")].find(element => element.dataset.accountFocus === focus)?.focus({ preventScroll: true });
        return;
      }
      const utcTime = at => (new Date(at).toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10) ? "" : new Date(at).toISOString().slice(0, 10) + " ")
        + new Date(at).toLocaleTimeString(language, { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) + " UTC";
      const checked = accounts.map(account => Date.parse(account.checkedAt)).filter(Number.isFinite);
      if (checked.length) {
        const at = Math.max(...checked), time = node("time", t("dashboard.checked", utcTime(at)));
        time.dateTime = new Date(at).toISOString(); time.title = t("dashboard.checked", timestamp(at)); time.setAttribute("aria-label", time.title); meta.append(document.createTextNode(" · "), time);
      }
      const wrapper = node("div", undefined, "dashboard-table-wrap"); wrapper.tabIndex = 0; wrapper.setAttribute("aria-label", accountLabel);
      const table = node("table", undefined, "dashboard-table dashboard-account-table"), head = node("thead"), titles = node("tr"), rows = node("tbody");
      for (const key of ["dashboard.accountGroup", "dashboard.quota.fiveHourLimit", "dashboard.quota.weekLimit"]) { const th = node("th", t(key)); th.scope = "col"; titles.append(th); }
      head.append(titles);
      const shownAccounts = accountSnapshot ? knownProviders.map(provider => accounts.find(account => account.provider === provider) || { provider, windows: [], checkedAt: "" }) : accounts;
      for (const account of shownAccounts) {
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
          if (!group) { const cell = node("td", t(accountSnapshot && !account.checkedAt ? "dashboard.loading" : "dashboard.account.issue." + (account.issue || "no-data"))); cell.colSpan = 2; cell.className = "dashboard-account-issue"; row.append(cell); }
          else {
            row.dataset.accountGroup = group.id;
            identity.append(node("span", " / " + group.label, "dashboard-account-group"));
            if (group.other) { const cell = quotaCell(group.other, "other", provider, group.label); cell.colSpan = 2; row.append(cell); }
            else row.append(quotaCell(group.fiveHour, "fiveHour", provider, group.label, missingQuota(account, group, "fiveHour")), quotaCell(group.week, "week", provider, group.label, missingQuota(account, group, "week")));
          }
          if (index === 0) {
            const note = node("span", undefined, "dashboard-account-stale"), time = node("time", Number.isFinite(succeeded) ? t("dashboard.account.lastSuccess", utcTime(succeeded)) : t("dashboard.account.lastSuccessUnknown"));
            note.hidden = !stale; note.title = identity.title;
            if (Number.isFinite(succeeded)) time.dateTime = new Date(succeeded).toISOString();
            note.append(node("span", t("dashboard.account.stale")), document.createTextNode(" · "), time); identity.append(note);
          }
          rows.append(row);
        }
      }
      table.append(head, rows); wrapper.append(table); accountSection.append(wrapper);
      renderAccountHistory();
      for (const button of accountSection.querySelectorAll("button[data-account-focus]")) if (expanded.has(button.dataset.accountFocus)) button.click();
      if (focus) [...accountSection.querySelectorAll("[data-account-focus]"), ...historyPanel.querySelectorAll("[data-account-focus]")].find(element => element.dataset.accountFocus === focus)?.focus({ preventScroll: true });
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
      const history = data.accountHistory(accountsReceived ? accounts : knownProviders.map(provider => ({ provider })), filters), points = history.points;
      heading.insertBefore(node("p", t("dashboard.accountTokens", amount(history.total)), "dashboard-account-total"), providerLabel);
      section.append(tokenLegend(history.providers));
      const plotFrame = node("div", undefined, "dashboard-plot-frame dashboard-provider-plot"); section.append(plotFrame);
      if (points.some(point => point.tokens !== null)) {
        const width = Math.max(280, historyPanel.clientWidth || 960), left = 66, plot = width - 78, height = 72, top = 8;
        const peak = points.reduce((max, item) => Math.max(max, item.tokens ?? 0), 1), from = points[0].at, span = Math.max(86400000, points.at(-1).at - from + 86400000), step = plot * 86400000 / span;
        const svg = svgNode("svg", { viewBox: "0 0 " + width + " 108", role: "img", "aria-label": t("dashboard.accountTrend"), class: "dashboard-plot" });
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
        for (const [at, x, anchor] of [[points[0].at, left, "start"], [points.at(-1).at, left + plot, "end"]]) svg.append(svgNode("text", { x, y: 100, "text-anchor": anchor, class: "dashboard-axis-label" }, new Date(at).toISOString().slice(0, 10)));
        plotFrame.append(svg);
      } else plotFrame.append(node("p", t(!accountsReceived || accountSnapshot && accountPending ? "dashboard.loading" : "dashboard.emptyUsage"), "dashboard-data-note"));
      const scope = history.providers.map(value => tokenProviderName(value.provider) + ": " + t(value.scope === "local" ? "dashboard.localHistory" : "dashboard.providerHistory")).join(" · ");
      const scopeNote = node("p", "UTC" + (scope ? " · " + scope : ""), "dashboard-data-note dashboard-history-scope dashboard-notice"); scopeNote.title = scopeNote.textContent; section.append(scopeNote);
      const historyNote = node("p", t("dashboard.historyPartial"), "dashboard-data-note dashboard-history-partial dashboard-notice");
      historyNote.hidden = !history.providers.some(value => value.partial || value.issue || value.tokens === null) && !points.some(point => point.tokens === null); historyNote.title = historyNote.textContent; section.append(historyNote);
      historyPanel.replaceChildren(section);
    }
    function requestAccounts(force = false) {
      if (!visible || accountPending || (accountRequestExpired && !force)) return;
      accountRequestExpired = false;
      accountPending = true; vscode.postMessage({ type: "usage.account.request", requestId: ++accountRequestId, force: force === true });
      clearTimeout(accountRequestTimer);
      // Expiry releases the refresh control without cancelling the read. Automatic
      // polls keep its identity so slow replies can still complete. Manual refresh can supersede it.
      accountRequestTimer = setTimeout(() => { accountPending = false; accountRequestExpired = true; updateRefresh(); renderAccounts(); }, 30000);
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
      const now = Date.now();
      renderedClock = Math.floor(now / (filters.unit === "hour" ? 3600000 : 86400000));
      // selectTab renders from the latest report when a different panel becomes visible.
      if (activeTab === "overview") { renderToday(); return; }
      if (activeTab === "logs" || (activeTab === "tokens" && tokenScope !== "project")) return;
      const focus = document.activeElement?.dataset.dashboardFocus, selected = data.select(runs, filters, now);
      if (activeTab !== "tokens") {
        renderAnalysis(selected);
        if (focus?.startsWith("analysis/")) [...panels[activeTab].querySelectorAll("[data-dashboard-focus]")].find(element => element.dataset.dashboardFocus === focus)?.focus({ preventScroll: true });
        return;
      }
      renderProjectTokens(selected, focus);
    }
    function renderProjectTokens(selected, focus) {
      body.replaceChildren();
      if (selected.bounds.invalid) { body.append(node("p", t("logs.invalidTime"), "dashboard-empty")); return; }
      const totals = data.summary(selected.runs), previous = data.summary(selected.previous);
      const stats = node("div", undefined, "dashboard-stats");
      if (filters.providers?.length === 1) stats.dataset.tokenProvider = data.providerKey(filters.providers[0]);
      for (const key of ["inputTokens", "outputTokens", "cachedInputTokens"]) {
        const card = node("section", undefined, "dashboard-stat"), notes = node("div", undefined, "dashboard-stat-notes"); card.dataset.metric = key; card.setAttribute("aria-label", t("dashboard." + key));
        const heading = node("h2", t("dashboard." + key));
        // What a metric counts is a ? tip beside its name (Human 2026-12-03, message d9579d68), not a caption under it.
        if (key === "cachedInputTokens") heading.append(helpTip(t("dashboard.cacheSubset")));
        card.append(heading, node("strong", amount(totals.tokens[key].value), "dashboard-stat-value"));
        const metric = totals.tokens[key];
        if (metric.value !== null && metric.complete < totals.runs) notes.append(node("small", t("dashboard.coverage", metric.complete, totals.runs), "dashboard-partial"));
        const change = comparison(metric, previous.tokens[key], totals.runs, previous.runs);
        if (change) notes.append(node("small", change, "dashboard-comparison"));
        notes.title = [...notes.children].map(note => note.textContent).join(" · "); card.append(notes);
        stats.append(card);
      }
      body.append(stats);
      drawComposition(selected.runs);
      const chart = node("section", undefined, "dashboard-chart"); chart.setAttribute("aria-label", t("dashboard.trend"));
      const heading = node("header", undefined, "dashboard-section-header"); heading.append(node("h2", t("dashboard.trend")), node("p", t("dashboard.recordCount", number(selected.runs.length)), "dashboard-record-count"));
      const metricLabel = node("label", t("dashboard.chartMetric")), metric = node("select"); metric.dataset.dashboardField = "metric"; metric.dataset.dashboardFocus = "metric";
      options(metric, ["inputTokens", "outputTokens", "cachedInputTokens"].map(key => [key, t("dashboard." + key)]), filters.metric);
      metric.addEventListener("change", () => { filters.metric = metric.value; save(); render(); }); metricLabel.append(metric); heading.append(metricLabel); chart.append(heading); body.append(chart);
      heading.insertBefore(tokenLegend(data.providerGroups(selected.runs).map(group => ({ provider: group.provider, tokens: group.summary.tokens[filters.metric].value }))), metricLabel);
      const buckets = data.compactSeries(selected.runs, filters.unit, selected.bounds);
      const plotFrame = node("div", undefined, "dashboard-plot-frame dashboard-project-plot"); chart.append(plotFrame);
      if (!buckets.length || buckets.every(bucket => bucket.summary.tokens[filters.metric].value === null)) {
        plotFrame.append(node("p", t(!buckets.length ? selected.runs.length ? "dashboard.noDatedRecords" : "dashboard.emptyUsage" : "dashboard.noMeasuredTokens"), "dashboard-data-note"));
        chart.append(node("p", t("dashboard.utc"), "dashboard-data-note dashboard-chart-note dashboard-notice"));
      } else drawChart(chart, buckets, plotFrame);
      const undated = selected.runs.filter(run => data.time(run) === null).length;
      if (undated) {
        const note = chart.querySelector(".dashboard-chart-note");
        if (note) { note.append(document.createTextNode(" · " + t("dashboard.undated", number(undated)))); note.title = note.textContent; }
        else chart.append(node("p", t("dashboard.undated", number(undated)), "dashboard-data-note"));
      }
      if (selected.runs.length) drawTable(selected.runs, selected.bounds);
      if (focus) [...body.querySelectorAll("[data-dashboard-focus]")].find(element => element.dataset.dashboardFocus === focus)?.focus({ preventScroll: true });
    }
    function drawChart(container, buckets, plotFrame) {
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
      // Buckets are compact: a run of empty units is one gap entry spanning its slots on the full time axis.
      const slots = buckets.at(-1).index + buckets.at(-1).slots, step = width / slots, tickEvery = Math.max(1, Math.ceil(slots / Math.max(2, Math.floor(width / (filters.unit === "hour" ? 100 : 72)))));
      const bucketLabel = at => new Date(at).toISOString().slice(0, filters.unit === "month" ? 7 : filters.unit === "hour" ? 13 : 10).replace("T", " ");
      for (const bucket of buckets) {
        const metric = bucket.summary.tokens[filters.metric], value = metric.value, x = left + step * bucket.index;
        if (bucket.gap) {
          // One element per empty period; its tooltip names the whole period and that it has no records.
          const period = bucket.slots > 1 ? bucketLabel(bucket.at) + " – " + bucketLabel(bucket.lastAt) : bucketLabel(bucket.at);
          const group = svgNode("g", { "data-bucket-gap": String(bucket.at), "data-bucket-slots": String(bucket.slots), class: "dashboard-chart-bucket dashboard-chart-gap" });
          group.append(svgNode("title", {}, period + " UTC · " + t("dashboard.recordCount", number(0))), svgNode("rect", { x, y: top, width: Math.max(step * bucket.slots, 0.1), height: height + 4, class: "dashboard-chart-hit" }));
          chart.append(group);
          continue;
        }
        const barWidth = Math.max(0.1, Math.min(step * 0.64, 40)), barX = x + (step - barWidth) / 2;
        const label = bucketLabel(bucket.at);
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
      }
      // Ticks follow the time axis, not the entries, so gaps keep the same tick spacing and labels.
      for (let index = 0; index < slots; index += tickEvery) {
        const label = bucketLabel(data.advance(buckets[0].at, filters.unit, index)), x = left + step * index;
        const text = filters.unit === "hour" ? label.slice(5) + ":00" : filters.unit === "month" ? label : label.slice(5);
        chart.append(svgNode("text", { x: Math.min(x + step / 2, left + width - 30), y: 92, "text-anchor": "middle", class: "dashboard-axis-label" }, text));
      }
      if (buckets.some(bucket => bucket.summary.tokens[filters.metric].value !== null && bucket.summary.tokens[filters.metric].complete < bucket.runs.length)) container.querySelector(".dashboard-section-header h2")?.append(helpTip(t("dashboard.partialBars")));
      plotFrame.append(chart);
      const note = node("p", t("dashboard.utc"), "dashboard-data-note dashboard-chart-note dashboard-notice"); note.title = note.textContent; container.append(note);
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
    function renderToday() {
      const today = data.select(runs, { period: "today" }).runs, totals = data.summary(today);
      todaySummary.replaceChildren(node("h2", t("dashboard.todayProject")));
      if (signature === undefined) { const notice = node("p", t(requestExpired || usageError ? "dashboard.dataUnavailable" : "dashboard.loading"), "dashboard-data-note dashboard-notice"); notice.title = notice.textContent; todaySummary.append(notice); return; }
      if (!today.length) { todaySummary.append(node("p", t("dashboard.emptyToday"), "dashboard-data-note")); return; }
      const values = node("dl", undefined, "dashboard-today-metrics");
      for (const [key, value] of [["inputTokens", totals.tokens.inputTokens.value], ["outputTokens", totals.tokens.outputTokens.value], ["records", totals.runs]]) {
        const entry = node("div"); entry.dataset.summaryMetric = key; entry.append(node("dt", t("dashboard." + key)), node("dd", amount(value))); values.append(entry);
      }
      todaySummary.append(values);
      const note = node("p", t("dashboard.partialUsage"), "dashboard-data-note dashboard-notice"); note.hidden = totals.tokens.inputTokens.complete === totals.runs && totals.tokens.outputTokens.complete === totals.runs; todaySummary.append(note);
      const link = node("button", t("dashboard.details"), "dashboard-model-link"); link.type = "button"; link.addEventListener("click", () => selectTab("tokens")); todaySummary.append(link);
    }
    function drawComposition(selected) {
      const value = data.composition(selected), section = node("section", undefined, "dashboard-composition");
      const heading = node("h2", t("dashboard.composition")); section.append(heading);
      if (value.total) heading.append(helpTip(t("dashboard.compositionMethod")));
      const note = node("p", t(value.total ? "dashboard.compositionBase" : "dashboard.noComposition", number(value.total || 0), number(value.measured), number(selected.length)), "dashboard-data-note dashboard-notice"); note.title = note.textContent; section.append(note);
      const list = node("div", undefined, "dashboard-ratio-list");
      for (const [key, count] of Object.entries(value.parts)) {
        const row = node("div", undefined, "dashboard-ratio-row"), percent = value.total ? count / value.total * 100 : 0;
        row.dataset.composition = key;
        const progress = node("progress"); progress.max = 100; progress.value = percent; progress.setAttribute("aria-label", t("dashboard.composition." + key));
        if (!value.total) { progress.style.visibility = "hidden"; progress.setAttribute("aria-hidden", "true"); }
        row.append(node("span", t("dashboard.composition." + key)), progress, node("span", value.total ? percent.toLocaleString(language, { maximumFractionDigits: 1 }) + "%" : "—"));
        row.title = number(count); list.append(row);
      }
      section.append(list); body.append(section);
    }
    function runLinks(parent, references) {
      const list = node("ul", undefined, "dashboard-analysis-runs");
      for (const run of references) {
        const item = node("li"), link = node("button", run.title || run.runId, "dashboard-model-link"); link.type = "button";
        link.dataset.dashboardFocus = "analysis/run/" + run.agentId + "/" + run.runId;
        link.addEventListener("click", () => openLogs({ agentId: run.agentId, runId: run.runId }));
        item.append(link); if (run.at) item.append(node("small", timestamp(run.at), "dashboard-data-note")); list.append(item);
      }
      parent.append(list);
    }
    const percentage = value => value.toLocaleString(language, { maximumFractionDigits: 1 }) + "%";
    function analysisMetrics(target, entries) {
      const metrics = node("dl", undefined, "dashboard-today-metrics dashboard-analysis-metrics");
      for (const [key, label, value, note] of entries) {
        const item = node("div"); item.dataset.analysisMetric = key;
        item.append(node("dt", label), node("dd", value));
        if (note) item.append(node("small", note, "dashboard-data-note")); metrics.append(item);
      }
      target.append(metrics);
    }
    function analysisBar(parent, key, label, count, total, activate, previous) {
      const button = node("button", undefined, "dashboard-analysis-bar"); button.type = "button";
      button.dataset.analysisGroup = key; button.dataset.dashboardFocus = "analysis/" + key;
      const line = node("span", undefined, "dashboard-ranking-label");
      line.append(node("span", label, "dashboard-ranking-name"), node("span", t("dashboard.analysisCount", number(count)) + " · " + percentage(total ? count / total * 100 : 0), "dashboard-ranking-value"));
      const track = node("span", undefined, "dashboard-ranking-track"); track.setAttribute("aria-hidden", "true");
      const bar = node("span", undefined, "dashboard-ranking-fill"); bar.style.width = (total ? count / total * 100 : 0) + "%"; track.append(bar);
      button.append(line, track);
      if (previous) {
        const old = node("span", undefined, "dashboard-ranking-previous"); old.style.width = previous.percent + "%"; track.append(old);
        const change = (total ? count / total * 100 : 0) - previous.percent;
        button.append(node("span", t("dashboard.analysisCompare", number(previous.count), percentage(previous.percent), (change > 0 ? "+" : "") + change.toLocaleString(language, { maximumFractionDigits: 1 })), "dashboard-ranking-comparison"));
      }
      button.addEventListener("click", activate); parent.append(button); return button;
    }
    function resourceTrend(target, selected, current, register) {
      const dated = selected.runs.map(data.time).filter(value => value !== null);
      if (!dated.length) return;
      const from = selected.bounds.from ?? dated.reduce((a, b) => Math.min(a, b), Infinity), to = selected.bounds.to ?? dated.reduce((a, b) => Math.max(a, b), -Infinity) + 1;
      const unit = to - from > 60 * 86400000 ? "month" : to - from <= 86400000 ? "hour" : "day";
      const key = run => run.agentId + "/" + run.runId;
      const complete = new Set(analysis.filter(value => value.resourceState === "observed").map(key));
      const ids = kind => new Set(current.resources.filter(group => group.kind === kind).flatMap(group => group.runs.map(key)));
      const skills = ids("skill"), documents = ids("document");
      const buckets = data.series(selected.runs, unit, selected.bounds).map(bucket => ({ ...bucket,
        skill: bucket.runs.filter(run => skills.has(key(run))), document: bucket.runs.filter(run => documents.has(key(run))),
        known: bucket.runs.filter(run => complete.has(key(run))).length }));
      const section = node("section", undefined, "dashboard-analysis-trend");
      const header = node("header", undefined, "dashboard-section-header"); header.append(node("h2", t("dashboard.resourceTrend"))); header.firstChild.append(helpTip(t("dashboard.resourceTrendNote")));
      const legend = node("div", undefined, "dashboard-analysis-legend");
      for (const kind of ["skill", "document"]) { const label = node("span", t("dashboard.resource." + kind)); label.dataset.series = kind; legend.append(label); }
      header.append(legend); section.append(header);
      const width = Math.max(280, target.clientWidth || 700), left = 32, top = 12, height = 96, plot = width - left - 12, step = plot / buckets.length;
      const peak = buckets.reduce((max, bucket) => Math.max(max, bucket.skill.length, bucket.document.length), 1);
      const chart = svgNode("svg", { viewBox: `0 0 ${width} 140`, role: "group", "aria-label": t("dashboard.resourceTrend"), class: "dashboard-plot dashboard-activity-plot" });
      for (const value of [...new Set([0, Math.ceil(peak / 2), peak])]) {
        const y = top + height * (1 - value / peak);
        chart.append(svgNode("line", { x1: left, x2: width - 12, y1: y, y2: y, class: "dashboard-grid-line" }), svgNode("text", { x: left - 8, y: y + 4, "text-anchor": "end", class: "dashboard-axis-label" }, number(value)));
      }
      const stride = Math.max(1, Math.ceil(buckets.length / Math.max(2, Math.floor(plot / 80))));
      buckets.forEach((bucket, index) => {
        const x = left + index * step, partial = bucket.known < bucket.runs.length;
        const date = new Date(bucket.at).toISOString(), label = unit === "hour" ? date.slice(11, 16) : unit === "month" ? date.slice(0, 7) : date.slice(5, 10);
        const description = t("dashboard.resourceTrendPoint", date.slice(0, unit === "hour" ? 16 : 10), number(bucket.skill.length), number(bucket.document.length)) + (partial ? " · " + t("dashboard.analysisPartial") : "");
        const group = svgNode("g", { class: "dashboard-chart-bucket", "data-activity-bucket": bucket.at });
        group.append(svgNode("title", {}, description));
        for (const [offset, kind] of ["skill", "document"].entries()) {
          const count = bucket[kind].length;
          if (count) group.append(svgNode("rect", { x: x + step * (.14 + offset * .37), y: top + height * (1 - count / peak), width: Math.max(.2, Math.min(24, step * .28)), height: height * count / peak, class: "dashboard-activity-bar", "data-series": kind }));
        }
        if (partial) group.append(svgNode("text", { x: x + step / 2, y: top + height - 4, "text-anchor": "middle", class: "dashboard-axis-label" }, "?"));
        group.append(svgNode("rect", { x, y: top, width: Math.max(.2, step), height, class: "dashboard-chart-hit" }));
        const references = bucket.runs.filter(run => skills.has(key(run)) || documents.has(key(run)));
        if (references.length) {
          group.setAttribute("role", "button"); group.setAttribute("tabindex", "0"); group.setAttribute("aria-label", description);
          group.dataset.dashboardFocus = "analysis/period/" + bucket.at;
          const activate = register("period/" + bucket.at, date.slice(0, unit === "hour" ? 16 : 10) + " UTC", description, references, group);
          group.addEventListener("click", activate); group.addEventListener("keydown", event => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); activate(); } });
        } else group.setAttribute("aria-label", description);
        chart.append(group);
        if (index % stride === 0) chart.append(svgNode("text", { x: x + step / 2, y: 132, "text-anchor": "middle", class: "dashboard-axis-label" }, label));
      });
      section.append(chart, node("p", "UTC · " + t("dashboard.unit." + unit), "dashboard-data-note")); target.append(section);
    }
    function renderAnalysis(selected) {
      if (!["resources", "questions"].includes(activeTab)) return;
      const tab = activeTab, target = tab === "resources" ? resourceBody : questionBody;
      target.replaceChildren();
      if (selected.bounds.invalid) { target.append(node("p", t("logs.invalidTime"), "dashboard-empty")); return; }
      if (!analysis) { target.append(node("p", t(analysisError ? "dashboard.analysisUnavailable" : "dashboard.analysisLoading"), "dashboard-empty")); return; }
      // Each tab aggregates only what it shows: references for resources, and for questions
      // both windows from one first-message attribution.
      const comparison = tab === "questions" ? data.questionComparison(selected.runs, selected.previous, analysis, runs) : null;
      const current = comparison ? comparison.current : data.resourceActivity(selected.runs, analysis), choices = new Map();
      const detail = node("section", undefined, "dashboard-analysis-detail"); detail.id = "dashboard-" + tab + "-detail"; detail.hidden = true;
      const showDetail = (key, focus = true) => {
        const choice = choices.get(key); analysisSelection[tab] = choice ? key : null;
        for (const [id, value] of choices) value.button?.setAttribute("aria-expanded", String(id === key));
        detail.replaceChildren(); detail.hidden = !choice;
        if (!choice) return;
        const header = node("header", undefined, "dashboard-section-header"), title = node("h3", t("dashboard.analysisDetails"));
        title.id = detail.id + "-title"; title.tabIndex = -1; detail.setAttribute("aria-labelledby", title.id);
        title.dataset.dashboardFocus = "analysis/detail";
        const close = node("button", t("dashboard.analysisClose"), "dashboard-model-link"); close.type = "button";
        close.dataset.dashboardFocus = "analysis/close";
        close.addEventListener("click", () => { showDetail(null, false); choice.button?.focus({ preventScroll: true }); }); header.append(title, close);
        detail.append(header, node("code", choice.title, "dashboard-analysis-source"), node("p", choice.description, "dashboard-data-note"));
        runLinks(detail, choice.references);
        if (choice.previous?.length) { detail.append(node("h3", t("dashboard.previousPeriod"))); runLinks(detail, choice.previous); }
        if (focus) { detail.scrollIntoView({ block: "nearest" }); title.focus({ preventScroll: true }); }
      };
      const register = (key, title, description, references, button, previous) => {
        choices.set(key, { title, description, references, button, previous });
        if (button) { button.setAttribute("aria-controls", detail.id); button.setAttribute("aria-expanded", "false"); }
        return () => showDetail(key);
      };
      if (tab === "resources") {
        const tracked = current.trackedRuns.length, count = kind => current.resources.filter(value => value.kind === kind).length;
        analysisMetrics(target, [
          ["skills", t("dashboard.referencedSkills"), tracked ? number(count("skill")) : "—"],
          ["documents", t("dashboard.referencedDocuments"), tracked ? number(count("document")) : "—"],
          ["reach", t("dashboard.referenceShare"), tracked ? percentage(current.referenced.length / tracked * 100) : "—", t("dashboard.referenceBase", number(current.referenced.length), number(tracked))]
        ]);
        const coverage = node("p", t("dashboard.resourceCoverage", number(tracked), number(selected.runs.length)) + (current.partial ? " · " + t("dashboard.partialActivities", number(current.partial)) : ""), "dashboard-data-note");
        // How skills and documents are counted is a ? tip on the coverage line (Human 2026-12-03, message d9579d68).
        coverage.append(" ", helpTip(t("dashboard.resourceMethod")));
        target.append(coverage);
        const rankings = node("div", undefined, "dashboard-analysis-rankings");
        for (const kind of ["skill", "document"]) {
          const section = node("section", undefined, "dashboard-resource-section"); section.dataset.resourceKind = kind;
          section.append(node("h2", t("dashboard.resource." + kind) + " · " + t("dashboard.referenceRanking")));
          const values = current.resources.filter(group => group.kind === kind), list = node("div", undefined, "dashboard-ranking");
          const names = new Map();
          for (const group of values) { const basename = group.name.split(/[\\/]/).at(-1); names.set(basename, (names.get(basename) || 0) + 1); }
          if (!values.length) section.append(node("p", t("dashboard.noResourceObservations"), "dashboard-data-note"));
          const renderRows = () => {
            list.replaceChildren();
            for (const group of expandedRankings.has(kind) ? values : values.slice(0, 5)) {
              const parts = group.name.split(/[\\/]/), basename = parts.at(-1);
              const duplicate = names.get(basename) > 1;
              const label = duplicate ? parts.slice(-2).join("/") : basename;
              const button = analysisBar(list, group.key, label, group.runs.length, tracked, () => showDetail(group.key));
              register(group.key, group.name, t("dashboard.resourceCounts", number(group.runs.length), number(group.read)) + (group.invoke ? " · " + t("dashboard.invocations", number(group.invoke)) : ""), group.runs, button);
              button.setAttribute("aria-expanded", String(analysisSelection[tab] === group.key));
            }
          };
          renderRows(); section.append(list);
          if (values.length > 5) {
            const more = node("button", "", "dashboard-model-link dashboard-ranking-more"); more.type = "button";
            more.dataset.dashboardFocus = "analysis/more/" + kind;
            const update = () => { more.textContent = t(expandedRankings.has(kind) ? "dashboard.rankingTop" : "dashboard.rankingAll", number(values.length)); more.setAttribute("aria-expanded", String(expandedRankings.has(kind))); };
            more.addEventListener("click", () => { if (expandedRankings.has(kind)) expandedRankings.delete(kind); else expandedRankings.add(kind); renderRows(); update(); }); update(); section.append(more);
          }
          rankings.append(section);
        }
        target.append(rankings); resourceTrend(target, selected, current, register);
      } else {
        const previous = comparison.previous, comparable = selected.bounds.previousFrom !== undefined && previous.questionCount > 0;
        const largest = current.questions[0], unclassified = current.questions.find(group => group.key === "unclassified")?.runs.length || 0;
        analysisMetrics(target, [
          ["questions", t("dashboard.questionTotal"), number(current.questionCount), comparable ? t("dashboard.previousQuestions", number(previous.questionCount)) : ""],
          ["leading", t("dashboard.questionLeading"), largest ? t("dashboard.question." + largest.key) : "—", largest ? percentage(largest.runs.length / current.questionCount * 100) : ""],
          ["unclassified", t("dashboard.question.unclassified"), number(unclassified), current.questionCount ? percentage(unclassified / current.questionCount * 100) : ""]
        ]);
        const section = node("section", undefined, "dashboard-question-distribution");
        section.append(node("h2", t("dashboard.questionDistribution")));
        const period = (from, to) => new Date(from).toISOString().slice(0, 10) + " – " + new Date(to - 1).toISOString().slice(0, 10);
        if (selected.bounds.previousFrom !== undefined) section.append(node("p", t("dashboard.analysisPeriods", period(selected.bounds.from, selected.bounds.to), period(selected.bounds.previousFrom, selected.bounds.previousTo)), "dashboard-data-note"));
        if (!comparable) section.append(node("p", t(selected.bounds.previousFrom === undefined ? "dashboard.noComparisonPeriod" : "dashboard.noPreviousQuestions"), "dashboard-data-note"));
        if (!current.questionCount) section.append(node("p", t("dashboard.noQuestions"), "dashboard-empty"));
        else {
          const old = new Map(previous.questions.map(group => [group.key, group]));
          const groups = [...current.questions, ...previous.questions.filter(group => !current.questions.some(value => value.key === group.key)).map(group => ({ key: group.key, runs: [] }))];
          for (const group of groups) {
            const label = t("dashboard.question." + group.key), prior = old.get(group.key)?.runs || [];
            const button = analysisBar(section, group.key, label, group.runs.length, current.questionCount, () => showDetail(group.key), comparable ? { count: prior.length, percent: prior.length / previous.questionCount * 100 } : null);
            register(group.key, label, t("dashboard.analysisCount", number(group.runs.length)), group.runs, button, comparable ? prior : []);
          }
        }
        section.firstChild.append(helpTip(t("dashboard.questionMethod")));
        target.append(section, node("p", t("dashboard.questionMessages", number(current.questionCount)), "dashboard-data-note"));
        target.append(node("p", t("dashboard.questionCoverage", number(current.questionObserved), number(current.eligible)) + (comparable ? " · " + t("dashboard.previousCoverage", number(previous.questionObserved), number(previous.eligible)) : ""), "dashboard-data-note"));
      }
      const checked = node("p", (analysisError ? t("dashboard.analysisRefreshFailed") + " · " : "") + t("dashboard.checked", timestamp(analysisAt)), "dashboard-data-note dashboard-analysis-checked dashboard-notice"); checked.title = checked.textContent; target.append(detail, checked);
      showDetail(analysisSelection[tab], false);
    }
    function request(force = false, includeAnalysis = false) {
      needsAnalysis ||= includeAnalysis;
      if (!visible || pending || (requestExpired && !force)) return;
      requestExpired = false;
      pending = true;
      requestedAnalysis = needsAnalysis; needsAnalysis = false;
      vscode.postMessage({ type: "usage.request", requestId: ++requestId, ...(requestedAnalysis ? { analysis: true } : {}) });
      clearTimeout(requestTimer);
      requestTimer = setTimeout(() => { pending = false; requestExpired = true; if (requestedAnalysis) analysisError = true; updateRefresh(); render(); updateStatus(t("dashboard.response.unconfirmed")); }, 30000);
    }
    let resizeFrame;
    window.addEventListener("resize", () => {
      cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(() => { if (visible) { if (signature !== undefined) render(); renderAccounts(); } });
    });
    const timer = setInterval(() => { if (visible && !document.hidden && activeTab !== "logs") request(); }, 5000);
    const accountTimer = setInterval(() => { if (visible && !document.hidden && activeTab !== "logs") requestAccounts(); }, 60000);
    window.addEventListener("pagehide", () => { clearInterval(timer); clearInterval(accountTimer); clearTimeout(requestTimer); clearTimeout(accountRequestTimer); cancelAnimationFrame(resizeFrame); });
    selectTab("overview");
    return {
      logsPanel: panels.logs,
      get tab() { return activeTab; },
      selectTab(key) { if (panels[key] && key !== activeTab) selectTab(key); },
      setVisible(value) { visible = value; if (value) { request(); requestAccounts(); requestAnimationFrame(() => { if (visible) { if (signature !== undefined) render(); renderAccounts(); } }); } },
      receive(message) {
        if (message.type === "usage.account.report") {
          if (message.requestId !== accountRequestId) return;
          if (message.refreshing === true) {
            accountSnapshot = true; accounts = message.accounts || []; accountsReceived = accounts.length > 0; renderAccounts(); return;
          }
          accountSnapshot = false;
          clearTimeout(accountRequestTimer); accountRequestExpired = false; accountPending = false; accountsReceived = true; accounts = message.accounts || []; updateRefresh(); renderAccounts(); return;
        }
        if (message.type !== "usage.report" || message.requestId !== requestId) return;
        clearTimeout(requestTimer); requestExpired = false; pending = false; updateRefresh();
        if (message.error) { usageError = true; if (requestedAnalysis) analysisError = true; render(); updateStatus(t("logs.error") + " · " + message.error); return; }
        usageError = false;
        const receivedAnalysis = Array.isArray(message.analysis);
        if (receivedAnalysis) { analysis = message.analysis; analysisAt = Date.now(); analysisError = false; }
        else if (requestedAnalysis) analysisError = true;
        const next = data.unique(message.runs || []), nextSignature = JSON.stringify(next.map(run => [run.agentId, run.runId, run.at, run.measurement?.provider, run.measurement?.model, run.measurement?.tokens, run.measurement?.partial]));
        runs = next;
        if (signature !== nextSignature) { signature = nextSignature; populate(); render(); }
        else if (receivedAnalysis || requestedAnalysis || renderedClock !== Math.floor(Date.now() / (filters.unit === "hour" ? 3600000 : 86400000))) render();
        updateStatus(message.issues?.length ? t("dashboard.partialSources", message.issues.length) : "");
        if (needsAnalysis) request();
      }
    };
  };
})(globalThis);
