globalThis.AgentFactoryChat.maestro = function (host) {
  "use strict";
  // The view's shared state and functions; flow-view.js and workers-view.js add theirs (unit E8 split).
  const c = { host };
  c.selectedStatuses = selectedStatuses; c.changeView = changeView; c.visibilityButton = visibilityButton;
  c.requestTeamHistory = requestTeamHistory; c.saveWorkerOrder = saveWorkerOrder;
  c.clearReorderMarks = clearReorderMarks; c.returnToList = returnToList; c.selectWorker = selectWorker;
  c.select = select; c.stateLabel = stateLabel; c.verificationLabel = verificationLabel;
  c.integrationSummary = integrationSummary; c.resultSummary = resultSummary; c.roleBadge = roleBadge;
  c.stateBadge = stateBadge; c.timeLabel = timeLabel; c.disclosure = disclosure; c.field = field; c.block = block;
  c.openMessage = openMessage; c.runBlock = runBlock; c.render = render;
  const { state, t, vscode, persist } = host; c.state = state; c.t = t; c.vscode = vscode; c.persist = persist;
  const language = host.language || "en"; c.language = language;
  const app = globalThis.AgentFactoryChat;
  app.maestroFlowView(c);
  app.maestroWorkerView(c); c.app = app;
  const center = document.getElementById("maestro-center"); c.center = center;
  const workspace = document.getElementById("maestro-workspace");
  const splitter = document.getElementById("maestro-splitter");
  const list = document.getElementById("maestro-tasks"); c.list = list;
  const detail = document.getElementById("maestro-detail"); c.detail = detail;
  // The list is drawn only while it has a box: the control center keeps it hidden behind the work screen, where it was
  // rebuilt on every 5-second refresh (measured 2026-12-08: about 40 ms per refresh for 443 task cards). The detail
  // still follows every refresh. A list that skipped refreshes is drawn from the latest records when it is shown again.
  let listStale = false;
  const listShown = () => list.checkVisibility ? list.checkVisibility() : list.getClientRects().length > 0;
  if (typeof ResizeObserver === "function") new ResizeObserver(() => { if (listStale && listShown()) render(); }).observe(list);
  const scope = document.getElementById("maestro-scope");
  const statusOptions = document.getElementById("maestro-status-options");
  const statusSummary = document.getElementById("maestro-status-summary");
  const showHidden = document.getElementById("maestro-show-hidden");
  const search = document.getElementById("maestro-search");
  const workerView = document.getElementById("maestro-workers-view");
  const taskView = document.getElementById("maestro-tasks-view");
  const workerCount = document.getElementById("maestro-workers-count");
  const filterToggle = document.getElementById("maestro-filter-toggle");
  const filterPopover = document.getElementById("maestro-filter-popover");
  const filterCount = document.getElementById("maestro-filter-count");
  const scopeSwitch = document.getElementById("maestro-scope-switch");
  const scopeActive = document.getElementById("maestro-scope-active");
  const scopeAll = document.getElementById("maestro-scope-all");
  // Team history per worker (loop.py team-history): the latest request ID wins, so a slower, older reply is dropped.
  c.teamHistory = {}; let teamHistoryRequest = 0; let teamHistoryVersion = 0;
  function setFilterPopover(open, returnFocus = false) {
    filterPopover.hidden = !open;
    filterToggle.setAttribute("aria-expanded", String(open));
    if (open) positionFilterPopover();
    if (!open && returnFocus) filterToggle.focus();
  }
  filterToggle?.addEventListener("click", () => setFilterPopover(filterPopover.hidden));
  document.addEventListener("pointerdown", event => {
    if (!filterPopover.hidden && !event.composedPath().includes(filterToggle) && !event.composedPath().includes(filterPopover)) setFilterPopover(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !filterPopover.hidden) { event.preventDefault(); setFilterPopover(false, true); }
  });
  const filterStatusLabel = id => globalThis.AgentFactoryRunStatus.maestro.ownFilterLabel.includes(id) ? t("maestro.filterStatus." + id) : stateLabel(id);
  function selectedStatuses() {
    const value = state.centerFilter?.status;
    return (Array.isArray(value) ? value : value ? [value] : []).filter(id => statuses.includes(id));
  }
  function positionFilterPopover() {
    if (filterPopover.hidden) return;
    const anchor = filterToggle.getBoundingClientRect();
    const height = filterPopover.getBoundingClientRect().height;
    filterPopover.style.top = Math.max(8, Math.min(anchor.bottom + 6, window.innerHeight - height - 8)) + "px";
  }
  window.addEventListener("resize", positionFilterPopover);
  function updateFilterCount() {
    const selected = selectedStatuses();
    const count = [selected.length, scope.value, showHidden?.checked].filter(Boolean).length;
    filterCount.textContent = count ? String(count) : "";
    filterCount.hidden = count === 0;
    const summary = selected.length ? selected.map(filterStatusLabel).join(" · ") : t("maestro.all");
    if (statusSummary) statusSummary.textContent = summary;
    filterToggle.setAttribute("aria-label", t("maestro.filtersApplied", count) + " · " + t("maestro.status") + ": " + summary);
  }
  // Supervision report: verdicts of unfinished loops, read once per click (operation_records.py supervise --dry-run).
  document.getElementById("maestro-supervision")?.addEventListener("click", c.requestSupervision);
  const statuses = globalThis.AgentFactoryRunStatus.maestro.filters;
  const sections = ["attention", "active", "recent", "earlier"];
  const PROFILE_ROLES = { work: "expert", workLight: "worker", explore: "explorer", scribe: "scribe", designer: "designer" }; c.PROFILE_ROLES = PROFILE_ROLES;
  let observedAt, error, notice, loading = true;
  // Worker actions in flight per worker and type; their errors stay on that worker's detail.
  c.workerPending = {}; c.workerNotice = {}; let visibilityPending;
  c.dragWorker = undefined;
  // Order saves still waiting for the host; until they return, a periodic refresh keeps the order shown on screen.
  c.orderPending = 0; c.orderError = undefined;
  const workerOrder = () => Array.isArray(state.workerOrder) ? state.workerOrder : []; c.workerOrder = workerOrder;
  const reworkDrafts = {}; c.reworkDrafts = reworkDrafts;
  // Provider handoff: the open form per worker, its typed reason, and the detected models once read.
  const handoffOpen = {}, handoffDrafts = {}; c.handoffOpen = handoffOpen; c.handoffDrafts = handoffDrafts;
  c.handoffModels = undefined; c.handoffModelsError = undefined;
  // Supervision report: read on request only; it is not refreshed by the periodic task list.
  c.supervision = undefined;
  c.renderKey = undefined;
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }; c.node = node;
  const button = (text, action, className) => {
    const element = node("button", text, className);
    element.type = "button";
    element.addEventListener("click", action);
    return element;
  }; c.button = button;
  const icon = path => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
    const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
    shape.setAttribute("d", path);
    svg.append(shape);
    return svg;
  }; c.icon = icon;
  const absolute = value => {
    const time = Date.parse(value);
    return Number.isFinite(time) ? new Date(time).toLocaleString(language === "ko" ? "ko" : "en") : "";
  }; c.absolute = absolute;
  function request() {
    loading = true;
    vscode.postMessage({ type: "project.tasks.request" });
    c.renderKey = undefined; render();
  }
  function showNotice(text) {
    notice = typeof text === "string" ? text : "";
    c.renderKey = undefined; render();
  }
  document.getElementById("maestro-refresh").addEventListener("click", request);
  function changeView(view) {
    state.centerView = view;
    state.centerFilter = { ...state.centerFilter, status: [] };
    c.renderKey = undefined; render(); persist(false);
  }
  workerView?.addEventListener("click", () => changeView("workers"));
  taskView?.addEventListener("click", () => changeView("tasks"));
  for (const tab of [workerView, taskView]) tab?.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const next = tab === workerView ? taskView : workerView;
    next.click(); next.focus();
  });
  detail.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); returnToList(); }
  });
  // Arrow keys walk the visible rows like a list; Enter/Space keep the native button activation.
  list.addEventListener("keydown", event => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = [...list.querySelectorAll(".maestro-row:not(.maestro-worker-row), .maestro-worker-model, .maestro-worker-select, .maestro-history-button, .maestro-worker-hide, .maestro-session-open, .maestro-worker-work button, .maestro-card, .maestro-section-toggle")].filter(item => !item.disabled && !item.hidden && item.tabIndex >= 0);
    const index = items.indexOf(document.activeElement);
    if (index < 0) return;
    event.preventDefault();
    const target = event.key === "Home" ? items[0] : event.key === "End" ? items.at(-1)
      : items[Math.min(items.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)))];
    target?.focus();
  });
  for (const element of [scope, search].filter(Boolean)) element.addEventListener("input", function () {
    state.centerFilter = { ...state.centerFilter, scope: scope.value, search: search.value };
    updateFilterCount();
    c.renderKey = undefined;
    render();
    persist(false);
  });
  statusOptions?.addEventListener("change", event => {
    const input = event.target.closest("input[data-status]");
    if (!input) return;
    const id = input.dataset.status;
    const next = id ? selectedStatuses().filter(value => value !== id) : [];
    if (id && input.checked) next.push(id);
    state.centerFilter = { ...state.centerFilter, status: next };
    c.renderKey = undefined; render(); persist(false);
  });
  showHidden?.addEventListener("change", () => {
    state.centerFilter = { ...state.centerFilter, showHidden: showHidden.checked };
    c.renderKey = undefined; render(); persist(false);
  });
  function visibilityButton(agentId) {
    const hidden = (state.hiddenWorkers || []).includes(agentId);
    const label = t(hidden ? "maestro.showWorker" : "maestro.hideWorker") + " · " + agentId;
    const control = button("", () => { visibilityPending = agentId; vscode.postMessage({ type: "worker.visibility", agentId, hidden: !hidden }); }, "maestro-icon-button maestro-worker-hide");
    control.disabled = Boolean(visibilityPending);
    control.dataset.visibilityWorker = agentId;
    control.title = label; control.setAttribute("aria-label", label);
    control.append(icon(hidden ? "M1 8s2.5-4 7-4 7 4 7 4-2.5 4-7 4-7-4-7-4zM10 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0" : "M2 2l12 12M1 8s2-3 5-3.8M10 4.3C13 5 15 8 15 8s-2 3-5 3.8M6 11.7C3 11 1 8 1 8M6.6 6.6a2 2 0 0 0 2.8 2.8"));
    return control;
  }
  function workerVisibilityResult(message) {
    const target = visibilityPending; visibilityPending = undefined;
    if (Array.isArray(message.hiddenWorkers)) state.hiddenWorkers = message.hiddenWorkers;
    if (host.inline && target) c.workerNotice[target] = message.error || undefined;
    notice = message.error || undefined;
    c.renderKey = undefined; render(); persist(false);
    if (!message.error && !host.inline) filterToggle?.focus();
  }
  // An unchanged host read: only the observation time moves; rows, scroll, selection and focus stay as they are.
  function observed() { if (!error) observedAt = Date.now(); }
  function requestTeamHistory(agentId, basis) {
    const known = c.teamHistory[agentId];
    if (known && (known.pending || known.basis === basis)) return;
    const requestId = ++teamHistoryRequest;
    c.teamHistory = { ...c.teamHistory, [agentId]: { ...known, pending: true, requestId, basis } };
    vscode.postMessage({ type: "team.history.request", agentId, requestId });
  }
  function teamHistoryResult(message) {
    const history = message.history;
    const agentId = history?.agentId;
    const known = agentId && c.teamHistory[agentId];
    // A reply to a superseded request is stale: a newer one is on its way.
    if (!known || known.requestId !== message.requestId) return;
    c.teamHistory = { ...c.teamHistory, [agentId]: { ...known, pending: false, history } };
    teamHistoryVersion++;
    c.renderKey = undefined; render();
  }
  function setScope(value) {
    if (state.centerScope === value) return;
    state.centerScope = value; c.renderKey = undefined; render(); persist(false);
  }
  scopeActive?.addEventListener("click", () => setScope("active"));
  scopeAll?.addEventListener("click", () => setScope("all"));
  function receive(message) {
    if (Array.isArray(message.hiddenWorkers)) state.hiddenWorkers = message.hiddenWorkers;
    if (Array.isArray(message.workerOrder) && !c.orderPending) state.workerOrder = message.workerOrder;
    loading = false;
    error = message.error;
    observedAt = error ? observedAt : Date.now();
    c.renderKey = undefined;
    render();
  }
  // Reordering changes only the display order: selection, drafts and runs stay keyed by agent ID.
  function saveWorkerOrder(order, focusId) {
    state.workerOrder = order;
    c.orderError = undefined;
    c.orderPending += 1;
    vscode.postMessage({ type: "worker.order", order });
    persist(false);
    c.renderKey = undefined; render();
    if (focusId) list.querySelector("[data-reorder-worker=\"" + CSS.escape(focusId) + "\"]")?.focus();
  }
  function workerOrderResult(message) {
    c.orderPending = Math.max(0, c.orderPending - 1);
    // The last answer is what the host keeps; a failed save shows the kept order with its error.
    if (!c.orderPending && Array.isArray(message.order)) state.workerOrder = message.order;
    c.orderError = message.error ? t("maestro.orderFailed", message.error) : undefined;
    persist(false);
    c.renderKey = undefined; render();
  }
  function clearReorderMarks() {
    for (const target of list.querySelectorAll(".is-reorder-target, .is-drag-source")) {
      target.classList.remove("is-reorder-target", "is-drag-source");
      delete target.dataset.dropPosition;
    }
  }
  // Draggable boundary between list and detail. The chosen list width is kept in the saved UI state (centerListWidth) and
  // clamped whenever it is applied, so a smaller window or a stale value never leaves either pane unusable.
  // DETAIL_MIN matches the detail track's CSS minimum (minmax(340px, 1fr)), so the two never disagree.
  const LIST_MIN = 280, DETAIL_MIN = 340, SPLIT_STEP = 24, SPLITTER = 6;
  const listBounds = () => { const total = workspace.clientWidth - SPLITTER; return { min: LIST_MIN, max: Math.max(LIST_MIN, total - DETAIL_MIN), total }; };
  const clampList = width => { const { min, max } = listBounds(); return Math.round(Math.min(max, Math.max(min, width))); };
  function applyListWidth() {
    if (Number.isFinite(state.centerListWidth)) {
      const width = clampList(state.centerListWidth);
      workspace.style.setProperty("--maestro-list-width", width + "px");
      splitter.setAttribute("aria-valuenow", String(width));
    } else {
      // Default: the panes share the width (the list at least its minimum).
      workspace.style.removeProperty("--maestro-list-width");
      splitter.setAttribute("aria-valuenow", String(Math.round(list.getBoundingClientRect().width)));
    }
    const { min, max } = listBounds();
    splitter.setAttribute("aria-valuemin", String(min)); splitter.setAttribute("aria-valuemax", String(max));
  }
  function setListWidth(width, save) {
    state.centerListWidth = width === undefined ? undefined : clampList(width);
    applyListWidth();
    if (save) persist(false);
  }
  let splitDrag;
  splitter.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    splitDrag = { x: event.clientX, width: list.getBoundingClientRect().width };
    splitter.setPointerCapture(event.pointerId);
    splitter.classList.add("is-dragging"); workspace.classList.add("is-resizing");
    event.preventDefault();
  });
  splitter.addEventListener("pointermove", event => {
    if (splitDrag) setListWidth(splitDrag.width + (event.clientX - splitDrag.x) * (document.dir === "rtl" || getComputedStyle(workspace).direction === "rtl" ? -1 : 1), false);
  });
  const endSplitDrag = () => {
    if (!splitDrag) return;
    splitDrag = undefined; splitter.classList.remove("is-dragging"); workspace.classList.remove("is-resizing");
    persist(false);
  };
  splitter.addEventListener("pointerup", endSplitDrag);
  splitter.addEventListener("lostpointercapture", endSplitDrag);
  splitter.addEventListener("dblclick", () => setListWidth(undefined, true));
  splitter.addEventListener("keydown", event => {
    const rtl = getComputedStyle(workspace).direction === "rtl";
    const direction = { ArrowLeft: rtl ? 1 : -1, ArrowRight: rtl ? -1 : 1 }[event.key];
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (direction) setListWidth(list.getBoundingClientRect().width + direction * SPLIT_STEP * (event.shiftKey ? 4 : 1), true);
    else if (event.key === "Home") setListWidth(undefined, true);
    else if (event.key === "End") setListWidth(listBounds().max, true);
    else return;
    event.preventDefault();
  });
  // The worker list compacts by its own width (window or splitter): 480px or narrower.
  const COMPACT_LIST = 480;
  const markCompact = () => { const width = list.clientWidth; const compact = String(width <= COMPACT_LIST); if (list.dataset.compact !== compact) list.dataset.compact = compact; list.dataset.narrow = String(width <= 400); };
  if (typeof ResizeObserver === "function") new ResizeObserver(markCompact).observe(list);
  markCompact();
  // A window resize re-applies the saved width within the new bounds.
  window.addEventListener("resize", () => { if (workspace.dataset.layout === "split") applyListWidth(); });
  function returnToList() {
    if (host.inline) { host.onClose?.(); return; }
    state.centerDetailOpen = false;
    c.renderKey = undefined;
    render();
    persist(false);
    const selected = state.centerSelection;
    const worker = selected?.agentId && list.querySelector("[data-select-worker=\"" + CSS.escape(selected.agentId) + "\"]");
    const candidates = [...list.querySelectorAll("[data-center-task], [data-select-worker]")];
    const row = candidates.find(value => value.dataset.centerTask === selected?.workflowId + "/" + selected?.taskId
      && (!selected?.agentId || !value.dataset.centerAgent || value.dataset.centerAgent === selected.agentId));
    // The worker view returns to the worker even when the task is also listed under it.
    const target = state.centerView === "workers" ? worker || row : row || worker;
    (target || candidates[0] || search).focus();
  }
  function selectWorker(agentId, section) {
    if (host.inline) { host.onNavigate?.({ kind: "performer", id: JSON.stringify(["worker", agentId]), agentId, title: agentId }); return; }
    state.centerSelection = { agentId };
    state.centerDetailOpen = true;
    c.renderKey = undefined;
    render();
    detail.scrollTop = 0;
    const history = detail.querySelector(".maestro-worker-history-block");
    if (history) history.scrollTop = 0;
    if (section === "history" && history) history.focus({ preventScroll: true }); else detail.focus();
    persist(false);
  }
  function select(entry, task, agentId) {
    if (host.inline) { host.onNavigate?.({ kind: "task", id: JSON.stringify(["task", entry.id, task.id]), workflowId: entry.id, taskId: task.id, agentId, title: task.title }); return; }
    state.centerSelection = { workflowId: entry.id, taskId: task.id, ...(agentId ? { agentId } : {}) };
    state.centerDetailOpen = true;
    c.renderKey = undefined;
    render();
    detail.scrollTop = 0;
    detail.focus();
    persist(false);
  }
  function stateLabel(value) {
    if (!value) return t("maestro.unconfirmed");
    return [...statuses, "pending", "queued", "verifying"].includes(value) ? t("maestro.recordedState." + value) : value;
  }
  function verificationLabel(task) {
    return task.verificationDisposition === "not-requested" ? t("maestro.notRequested")
      : task.verificationDisposition === "human-skipped" ? t("maestro.humanSkipped") : stateLabel(task.verificationStatus);
  }
  function integrationSummary(task) {
    return task.integration?.length ? task.integration.map(value => [value.repository, value.phase || t("maestro.unconfirmed"), value.mergeCommit].filter(Boolean).join(" · ")).join("\n") : t("maestro.unconfirmed");
  }
  function resultSummary(run) {
    if (run?.result?.availability === "error") return t("maestro.resultError", run.result.error || t("maestro.unconfirmed"));
    if (run?.result?.availability === "recorded") return run.result.summary || t("maestro.resultEmpty");
    return t("maestro.unrecorded");
  }
  // Only the profile recorded on the run (or Main's accepted allocation) names the role; nothing is inferred from the model.
  function roleOf(run, task, agentId) {
    if (run?.role === "verification" || (!run && agentId && agentId === task.verificationAgentId && agentId !== task.workAgentId)) return "verifier";
    // A run's recorded profile wins; before its run exists, Main's accepted allocation names the assigned profile.
    const profile = run?.workProfile || (run?.role !== "verification" ? task.allocation?.profile?.id : undefined);
    return Object.hasOwn(PROFILE_ROLES, profile || "") ? PROFILE_ROLES[profile] : undefined;
  }
  function roleBadge(run, task, agentId) {
    const role = roleOf(run, task, agentId);
    const badge = node("span", t(role === "verifier" ? "ui.verification.role" : role ? "flow.role." + role : run ? "flow.role.unavailable" : "flow.role.unassigned"), "maestro-role");
    if (role) badge.dataset.agentRole = role;
    else badge.dataset.unrecorded = "true";
    return badge;
  }
  // The common status dot (unit E8): the label carries the meaning, the dot its tone, and a running one pulses.
  const STATE_TONES = { running: "active", waiting: "active", verifying: "attention", blocked: "attention", decision: "attention", completed: "success", failed: "error" };
  function stateBadge(value, label = stateLabel(value), title) {
    const badge = node("span", undefined, "maestro-state");
    badge.dataset.status = value;
    badge.append(globalThis.AgentFactoryComponents.statusDot({ tone: STATE_TONES[value] || "neutral", pulse: value === "running" }), node("span", label, "maestro-state-label"));
    if (title) badge.title = title;
    return badge;
  }
  const activityTime = run => run?.finishedAt || run?.updatedAt || run?.startedAt || run?.acceptedAt;
  const latestRun = runs => [...(runs || [])].sort((left, right) => String(activityTime(left) || "").localeCompare(String(activityTime(right) || ""))).at(-1); c.latestRun = latestRun;
  // A worker assignment as a row: its newest run, recorded state and activity time; from the assignment alone.
  const indexWorkers = app.maestroWorkerIndexer(value => {
    const run = latestRun(value.runs);
    return { ...value, run, status: app.maestroAssignment(value.task, run), at: activityTime(run) || value.entry.updatedAt };
  });
  // A running row shows how long its run has been executing; anything else shows when it last changed.
  function timeLabel(run, fallback) {
    const element = node("span", undefined, "maestro-time");
    const start = Date.parse(run?.startedAt);
    if (run?.status === "running" && Number.isFinite(start)) {
      element.dataset.durationStart = String(start);
    } else {
      const at = activityTime(run) || fallback;
      if (Date.parse(at)) element.dataset.timeAt = at;
    }
    updateTime(element);
    return element;
  }
  function updateTime(element) {
    if (element.dataset.durationStart) {
      const start = Number(element.dataset.durationStart);
      const seconds = Math.max(0, Date.now() - start) / 1000;
      element.textContent = seconds < 60 ? t("duration.seconds", Math.floor(seconds))
        : seconds < 3600 ? t("flow.duration.minutes", Math.floor(seconds / 60)) : t("flow.duration.hours", Math.round(seconds / 360) / 10);
      element.title = t("flow.duration.elapsed", Math.floor(seconds), absolute(new Date(start).toISOString()));
    } else if (element.dataset.timeAt) {
      element.textContent = app.maestroRelative(element.dataset.timeAt, Date.now(), language);
      element.title = absolute(element.dataset.timeAt);
    } else {
      element.textContent = "—";
      element.title = t("maestro.unrecorded");
    }
  }
  const clock = setInterval(() => {
    if (!document.hidden) for (const element of center.querySelectorAll(".maestro-time")) updateTime(element);
  }, 30_000);
  clock.unref?.();
  function disclosure(key, label, defaultOpen = true) {
    const section = node("details", undefined, "maestro-group");
    section.open = state.centerCollapsed?.[key] === undefined ? defaultOpen : !state.centerCollapsed[key];
    const summary = node("summary"); summary.dataset.centerGroup = key;
    summary.append(icon("M6 3l5 5-5 5"), node("span", label));
    section.append(summary);
    section.addEventListener("toggle", () => {
      if (!section.isConnected) return;
      const collapsed = !section.open;
      if (Boolean(state.centerCollapsed?.[key]) === collapsed) return;
      state.centerCollapsed = { ...state.centerCollapsed, [key]: collapsed }; persist(false);
    });
    return section;
  }
  function field(container, label, value, className) {
    const term = node("dt", label);
    const description = node("dd", value === undefined || value === null || value === "" ? t("maestro.unrecorded") : String(value), className);
    container.append(term, description);
    return description;
  }
  function block(title, ...children) {
    const section = node("section", undefined, "maestro-block");
    section.append(node("h3", title), ...children);
    detail.append(section);
    return section;
  }
  function openMessage(entry, task, target, run) {
    vscode.postMessage({ type: "project.task.open", workflowId: entry.id, taskId: task.id, target,
      ...(run ? { agentId: run.agentId, runId: run.runId } : {}) });
  }
  function runBlock(entry, task, run, workers, heading = !workers) {
    const section = node("section", undefined, "maestro-run");
    // A single run in the worker view is already described by the detail header.
    if (heading) {
      const row = node("div", undefined, "maestro-run-heading");
      row.append(roleBadge(run, task), node("span", run.model || t("flow.model.unavailable"), "maestro-model"), stateBadge(app.maestroActivity(run)), timeLabel(run));
      section.append(row);
    }
    if (!workers) section.append(node("p", run.agentId, "maestro-identity"));
    const result = node("p", resultSummary(run), "maestro-result");
    if (run.result?.availability === "error") result.dataset.error = "true";
    section.append(node("h4", t("maestro.result")), result);
    const actions = node("div", undefined, "maestro-actions");
    const original = button(t("maestro.resultOriginal"), () => openMessage(entry, task, "result", run), "maestro-button is-primary");
    original.disabled = run.result?.availability !== "recorded";
    actions.append(original, button(t("maestro.run"), () => openMessage(entry, task, "run", run), "maestro-button"));
    section.append(actions);
    const paths = run.receipt?.changedPaths;
    const artifacts = node("ul", undefined, "maestro-paths");
    if (Array.isArray(paths) && paths.length) for (const path of paths) artifacts.append(node("li", path));
    else artifacts.append(node("li", Array.isArray(paths) ? t("maestro.none") : t("maestro.unrecorded"), "is-empty"));
    section.append(node("h4", t("maestro.artifacts")), artifacts);
    if (run.role === "work") {
      section.append(node("h4", t("maestro.checks") + " · " + (run.receipt?.checksRun === true ? t("maestro.checksPerformed")
        : run.receipt?.checksRun === false ? t("maestro.checksNotRun") : t("maestro.unconfirmed"))),
      node("p", run.receipt?.checks || t("maestro.unrecorded"), "maestro-text"));
    } else {
      section.append(node("h4", t("maestro.recordedVerification")), node("p", run.verification
        ? t(run.verification.decision === "pass" ? "maestro.verificationPass" : "maestro.verificationFail") : t("maestro.unconfirmed"), "maestro-text"));
      if (run.verification) {
        section.append(node("h4", t("maestro.verifiedWork")), node("p", run.verification.verifiedWorkRunId, "maestro-identity"));
        for (const finding of run.verification.findings) {
          const item = node("div", undefined, "maestro-finding");
          item.append(node("h4", t("maestro.finding")), node("p", [finding.id, finding.path, finding.location].filter(Boolean).join(" · "), "maestro-identity"),
            node("p", finding.problem, "maestro-text"), node("p", finding.evidence, "maestro-text"), node("p", finding.correction, "maestro-text"));
          section.append(item);
        }
      }
    }
    // Exact identities, instants and accounting stay available without crowding the summary.
    const lines = [t("maestro.runIdentity") + ": " + run.agentId + "/" + run.runId];
    for (const key of ["acceptedAt", "startedAt", "finishedAt", "updatedAt", "attempt", "errorCode"]) lines.push(key + ": " + (run[key] ?? t("maestro.unrecorded")));
    lines.push("receipt: " + (run.receipt?.outcome ?? t("maestro.unconfirmed")));
    lines.push(t("maestro.accounting"));
    for (const key of ["inputTokens", "cachedInputTokens", "outputTokens", "reasoningOutputTokens"]) lines.push(key + ": " + (run.usage?.[key] ?? t("maestro.unrecorded")));
    for (const [label, record] of [["context", run.context], ["handoff", run.handoff]]) lines.push(label + ": " + (record ? JSON.stringify(record) : t("maestro.unrecorded")));
    for (const message of (state.timeline || []).filter(value => value.type === "user" && typeof run.parentRunId === "string" && value.submission?.runId === run.parentRunId)) lines.push("message: " + message.id + " · received: " + (message.submittedAt ?? t("maestro.unrecorded")) + " · accepted: " + (message.submission.acceptedAt ?? t("maestro.unrecorded")));
    const records = disclosure(JSON.stringify(["records", run.agentId, run.runId]), t("maestro.records"), false);
    records.append(node("pre", lines.join("\n")));
    section.append(records);
    return section;
  }
  function render() {
    // Keep the native drag source attached while a periodic host refresh arrives.
    if (c.dragWorker) return;
    const entries = state.projectTasks || [];
    const filter = state.centerFilter || {};
    const workers = state.centerView === "workers";
    const key = [entries, state.centerSelection, state.centerFilter, state.centerView, state.centerDetailOpen, state.workerOrder, c.orderError, loading, error, notice, observedAt, t("maestro.center"), state.team, state.centerScope, state.hiddenWorkers, teamHistoryVersion];
    const drawList = listShown();
    if (c.renderKey && key.every((value, i) => value === c.renderKey[i]) && !(listStale && drawList)) return;
    // Native <details> toggle events are queued; capture actual open state before a fast refresh replaces nodes.
    for (const group of detail.querySelectorAll(".maestro-group")) {
      const groupKey = group.querySelector(":scope > summary")?.dataset.centerGroup;
      if (groupKey) state.centerCollapsed = { ...state.centerCollapsed, [groupKey]: !group.open };
    }
    c.renderKey = key;
    const now = Date.now();
    const selected = state.centerSelection;
    const focused = document.activeElement;
    const focusTask = focused?.dataset?.centerTask, focusAgent = focused?.dataset?.centerAgent, focusGroup = focused?.dataset?.centerGroup;
    const sessionFocusInDetail = detail.contains(focused) && Boolean(focused?.dataset?.openSession);
    const detailFocus = detail.contains(focused) ? [...detail.querySelectorAll("button, summary")].indexOf(focused) : -1;
    // A field being written in the detail (rework, handoff reason) keeps its focus, caret and own scroll.
    const fieldFocus = detail.contains(focused) && focused.id && ["TEXTAREA", "INPUT", "SELECT"].includes(focused.tagName)
      ? { id: focused.id, start: focused.selectionStart, end: focused.selectionEnd, scroll: focused.scrollTop } : undefined;
    const detailScroll = detail.scrollTop, listScroll = list.scrollTop;
    const historyScroll = detail.querySelector(".maestro-worker-history-block")?.scrollTop || 0;
    const historyFocused = focused?.classList?.contains("maestro-worker-history-block");
    const mainIds = [...new Set(entries.map(entry => entry.mainAgentId).filter(Boolean))];
    function options(element, values, value) {
      if (!element) return;
      if (element.options.length !== values.length || values.some(([id, label], index) => element.options[index]?.value !== id || element.options[index]?.textContent !== label)) {
        element.replaceChildren(...values.map(([id, label]) => { const option = node("option", label); option.value = id; return option; }));
      }
      element.value = value || "";
    }
    workerView?.setAttribute("aria-selected", String(workers)); taskView?.setAttribute("aria-selected", String(state.centerView === "tasks"));
    workerView?.setAttribute("tabindex", workers ? "0" : "-1"); taskView?.setAttribute("tabindex", state.centerView === "tasks" ? "0" : "-1");
    list.setAttribute("aria-label", t(workers ? "maestro.workers" : "maestro.tasks"));
    list.classList.toggle("is-workers", workers);
    options(scope, [["", t("maestro.scope") + ": " + t("maestro.all")], ...mainIds.map(id => [id, id])], filter.scope);
    if (statusOptions && !statusOptions.children.length) {
      for (const id of ["", ...statuses]) {
        const label = node("label");
        const input = node("input"); input.type = "checkbox"; input.dataset.status = id;
        input.id = "maestro-status-" + (id || "all");
        label.append(input, node("span", id ? filterStatusLabel(id) : t("maestro.all"))); statusOptions.append(label);
      }
    }
    for (const input of statusOptions?.querySelectorAll("input") || []) input.checked = input.dataset.status ? selectedStatuses().includes(input.dataset.status) : !selectedStatuses().length;
    if (showHidden) showHidden.checked = Boolean(filter.showHidden);
    if (search.value !== (filter.search || "")) search.value = filter.search || "";
    const rows = entries.flatMap(entry => entry.tasks.map(task => {
      const latest = latestRun(task.runs);
      const owner = task.workAgentId || task.runs?.find(run => run.role === "work")?.agentId;
      return { entry, task, owner, status: app.maestroStatus(entry, task), run: latest, at: activityTime(latest) || entry.updatedAt };
    }));
    const needle = (filter.search || "").toLocaleLowerCase();
    const matches = value => (!filter.scope || value.entry.mainAgentId === filter.scope) && (!needle ||
      [value.task.title, value.task.id, value.entry.id, value.entry.title, value.agentId,
        ...(value.runs || value.task.runs || []).map(run => [run.agentId, run.runId, run.model, run.result?.summary].join(" "))]
        .join(" ").toLocaleLowerCase().includes(needle));
    const visible = rows.filter(value => matches(value)
      && (!selectedStatuses().length || selectedStatuses().includes(value.status)));
    updateFilterCount();
    positionFilterPopover();
    const { rows: workerRows, index: workerIndex } = indexWorkers(entries);
    // The plugin's team roster (when the runtime has it) adds what the task records cannot say: who is held by a decision
    // or a failed loop, queued work, and the model of runs outside tasks. Only recorded values are used.
    const roster = state.team?.status === "ok" ? new Map(state.team.workers.map(item => [item.agentId, item])) : undefined;
    const teamWorkers = workerIndex.map(worker => {
      const team = roster?.get(worker.agentId);
      if (!team) return worker;
      const held = team.availability === "waiting-human" ? "decision" : team.availability === "queued" && !worker.current.length ? "waiting" : undefined;
      return { ...worker, team, model: worker.model || team.latestRun?.model || team.model || team.lastModel || "", provider: worker.provider || team.provider || "",
        status: held && !["decision", "blocked"].includes(worker.status) ? held : worker.status };
    });
    // "Active" = something to watch or act on: open tasks, a decision, queued or uncertain records, or a failed loop.
    const isActive = worker => worker.current.length > 0 || ["running", "waiting", "blocked", "decision"].includes(worker.status)
      || (worker.team ? ["busy", "queued", "waiting-human", "uncertain"].includes(worker.team.availability) || worker.team.failed.length > 0 : worker.status === "failed");
    const listedWorkers = teamWorkers;
    const activeCount = listedWorkers.filter(isActive).length;
    // The first visit opens on active work when there is any; a chosen scope is kept. A search always looks at everyone.
    const scopeChoice = state.centerScope || (activeCount ? "active" : "all");
    const activeOnly = workers && scopeChoice === "active" && !needle;
    // A worker is listed once when any of its tasks matches.
    const visibleWorkers = teamWorkers.filter(worker => (!activeOnly || isActive(worker))
      && worker.rows.some(matches)
      && (!selectedStatuses().length || selectedStatuses().includes(worker.status))
      && (filter.showHidden || !(state.hiddenWorkers || []).includes(worker.agentId)));
    // Workers with team records but no task records (direct runs): listed under their own group, never dropped.
    const listedIds = new Set(teamWorkers.map(worker => worker.agentId));
    const teamOnly = workers && roster ? state.team.workers.filter(item => item.role !== "main" && !listedIds.has(item.agentId)
      && (!activeOnly || ["busy", "queued", "waiting-human", "uncertain"].includes(item.availability) || item.failed.length > 0)
      && (!needle || [item.agentId, item.model, item.lastModel, item.latestRun?.model].join(" ").toLocaleLowerCase().includes(needle))
      && (filter.showHidden || !(state.hiddenWorkers || []).includes(item.agentId))
      && (!selectedStatuses().length || selectedStatuses().includes(item.availability === "waiting-human" ? "decision" : app.maestroActivity(item.latestRun))) && !filter.scope) : [];
    if (scopeSwitch) {
      scopeSwitch.hidden = !workers;
      scopeActive.textContent = t("maestro.scopeActive", activeCount);
      scopeAll.textContent = t("maestro.scopeAll", listedWorkers.length + (roster ? state.team.workers.filter(item => item.role !== "main" && !listedIds.has(item.agentId)).length : 0));
      scopeActive.setAttribute("aria-pressed", String(scopeChoice === "active")); scopeAll.setAttribute("aria-pressed", String(scopeChoice !== "active"));
      scopeSwitch.dataset.searching = String(Boolean(needle));
      scopeSwitch.title = needle ? t("maestro.scopeSearchAll") : "";
    }
    const shown = workers ? visibleWorkers : visible;
    const total = workers ? listedWorkers.length : rows.length;
    if (workerCount) workerCount.textContent = workers ? String(total) : "";
    workerView?.setAttribute("aria-label", workers ? t("maestro.workers") + " " + total : t("maestro.workers"));
    const anchor = drawList ? c.listAnchor() : undefined;
    listStale = !drawList;
    if (drawList) {
      // Observations rebuild rows; preserve only the same recorded run's status pulse.
      const motion = new Map();
      for (const badge of list.querySelectorAll("[data-worker-motion-key]")) {
        const pulse = badge.getAnimations({ subtree: true }).find(animation => animation.animationName === "af-status-pulse");
        if (pulse && typeof pulse.currentTime === "number") motion.set(badge.dataset.workerMotionKey,
          { time: pulse.currentTime, at: document.timeline.currentTime, running: pulse.playState === "running" });
      }
      list.replaceChildren();
      if (notice) {
        const message = node("p", notice, "maestro-list-notice");
        message.setAttribute("role", "status");
        list.append(message);
      }
      if (error && entries.length) {
        const problem = node("p", t("maestro.error", error), "maestro-error maestro-list-notice");
        problem.setAttribute("role", "status");
        list.append(problem);
      }
      const filtered = Boolean(filter.search || selectedStatuses().length || filter.scope);
      const order = (left, right) => String(right.at || "").localeCompare(String(left.at || ""));
      const sectionOf = value => app.maestroSection(value.status, value.at, now);
      const rank = value => sections.indexOf(sectionOf(value));
      // Worker view: one list of workers, each with its assigned task and result. Work-area domains were removed
      // (Human decision 2026-11-05); status and time order the rows, and a saved order (moved by the Human) wins.
      if (workers && c.orderError) { const problem = node("p", c.orderError, "maestro-error maestro-drag-error maestro-order-error"); problem.setAttribute("role", "alert"); list.append(problem); }
      if (workers && shown.length) {
        list.append(c.workerListHeader());
        const members = shown.slice();
        // One row per worker: the worker first, then its latest task; running work leads, then the latest activity.
        // A saved order (moved by the Human) wins over that; workers it does not name yet keep the usual order and lead.
        const sorted = members.sort((left, right) => rank(left) - rank(right) || order(left, right));
        // Two workers with the same model and purpose in one group get a running number; each row still links by agent ID.
        // The number follows the usual order, so moving a row never renumbers the workers.
        const seen = new Map(), duplicate = new Map();
        for (const worker of sorted) {
          const key = JSON.stringify([c.workerName(worker), worker.primaryShort]);
          const count = sorted.filter(other => JSON.stringify([c.workerName(other), other.primaryShort]) === key).length;
          seen.set(key, (seen.get(key) || 0) + 1);
          duplicate.set(worker.agentId, count > 1 ? seen.get(key) : 0);
        }
        const arranged = app.maestroArrange(sorted, workerOrder());
        const place = { group: arranged.map(worker => worker.agentId), known: workerIndex.map(worker => worker.agentId) };
        for (const worker of arranged) list.append(c.workerRowFor({ ...worker, duplicate: duplicate.get(worker.agentId) }, selected, place));
      }
      // Workers known only from team records (runs outside any task): one collapsible group after the listed workers.
      if (teamOnly.length) {
        const key = JSON.stringify(["team-only"]);
        const open = Boolean(needle) || state.centerCollapsed?.[key] === false;
        if (!(workers && shown.length)) list.append(c.workerListHeader());
        list.append(c.groupHeader(key, t("maestro.teamOnly"), teamOnly.length, open, t("maestro.teamOnlyNote")));
        if (open) for (const item of teamOnly) list.append(c.teamOnlyRow(item));
      }
      // Task view: a kanban board with one column per recorded task state; assignees are card details.
      if (!workers && shown.length) {
        const board = node("div", undefined, "maestro-board");
        board.setAttribute("role", "group");
        board.setAttribute("aria-label", t("maestro.tasks"));
        for (const [columnId, members] of c.columns.map(([id, states]) => [id, shown.filter(value => states.includes(value.status)).sort(order)])) {
          if (columnId === "unknown" && !members.length) continue;
          const column = node("section", undefined, "maestro-column");
          column.dataset.column = columnId;
          const heading = node("h3", undefined, "maestro-column-title");
          heading.append(node("span", t("maestro.column." + columnId)), node("span", String(members.length), "maestro-count"));
          const cards = node("div", undefined, "maestro-cards");
          for (const value of members) cards.append(c.cardFor(value, selected));
          if (!members.length) cards.append(node("p", t("maestro.none"), "maestro-column-empty"));
          column.append(heading, cards);
          board.append(column);
        }
        list.append(board);
      }
      if (!shown.length && !teamOnly.length && (loading || error || activeOnly || !entries.length)) {
        const empty = node("div", undefined, "maestro-empty");
        empty.append(loading ? globalThis.AgentFactoryLoading.skeleton(t("maestro.loading"), 4) : node("p", error ? t("maestro.error", error) : activeOnly && entries.length ? t("maestro.scopeActiveEmpty") : t("maestro.noRecords")));
        if (!loading && activeOnly && entries.length) empty.append(button(t("maestro.scopeShowAll"), () => { setScope("all"); scopeAll?.focus(); }, "maestro-button"));
        if (!loading && entries.length && filtered) empty.append(button(t("maestro.clearFilters"), () => {
          state.centerFilter = {}; c.renderKey = undefined; render(); persist(false); search.focus();
        }, "maestro-button"));
        list.append(empty);
      }
      for (const badge of list.querySelectorAll("[data-worker-motion-key]")) {
        const saved = motion.get(badge.dataset.workerMotionKey);
        if (!saved) continue;
        const pulse = badge.getAnimations({ subtree: true }).find(animation => animation.animationName === "af-status-pulse");
        if (pulse) pulse.currentTime = saved.time + (saved.running ? document.timeline.currentTime - saved.at : 0);
      }
    }
    const chosen = selected?.workflowId ? rows.find(value => value.entry.id === selected.workflowId && value.task.id === selected?.taskId) : undefined;
    const chosenWorker = workers && selected?.agentId && !selected.workflowId ? teamWorkers.find(worker => worker.agentId === selected.agentId) : undefined;
    const chosenTeam = workers && selected?.agentId && !chosenWorker && !selected.workflowId ? roster?.get(selected.agentId) : undefined;
    const chosenSupervision = Boolean(selected?.supervision);
    // A task opened from the task view names no worker; the worker view shows its recorded Work agent.
    if (workers && chosen && !selected.agentId) {
      const agentId = chosen.task.workAgentId || chosen.task.runs?.[0]?.agentId || chosen.task.verificationAgentId;
      if (agentId) state.centerSelection = { ...selected, agentId };
    }
    const open = Boolean((chosen || chosenWorker || chosenTeam || chosenSupervision) && state.centerDetailOpen !== false);
    workspace.dataset.layout = open ? "split" : "list";
    detail.hidden = !open;
    splitter.hidden = !open;
    if (open) applyListWidth();
    delete detail.dataset.view;
    if (open && chosenSupervision) c.renderSupervision(rows);
    else if (open && chosenWorker) c.renderWorkerDetail(chosenWorker);
    else if (open && chosenTeam) {
      detail.replaceChildren(); detail.dataset.workerId = chosenTeam.agentId;
      delete detail.dataset.workflowId; delete detail.dataset.taskId;
      detail.dataset.view = "worker";
      const header = node("header", undefined, "maestro-detail-header");
      const close = button(t("maestro.returnList"), returnToList, "maestro-button");
      const title = node("div", undefined, "maestro-detail-title");
      title.append(node("h2", chosenTeam.latestRun?.model || chosenTeam.model || chosenTeam.agentId), close);
      const facts = node("dl", undefined, "maestro-facts maestro-worker-assignment");
      field(facts, t("maestro.assignedFor"), t("maestro.purposeUnset"));
      const empty = { entry: {}, task: {}, run: chosenTeam.latestRun };
      const worker = { agentId: chosenTeam.agentId, team: chosenTeam, rows: [], active: [], current: [], latest: empty };
      header.append(title, host.inline ? c.manageSection(worker, type => c.workerPending[chosenTeam.agentId + "/" + type]) : node("span"), facts);
      const history = c.workerHistorySection({ agentId: chosenTeam.agentId, team: chosenTeam, rows: [], active: [] });
      history.tabIndex = 0; history.setAttribute("aria-label", t("maestro.workerTasks"));
      if (chosenTeam.latestRun) history.append(c.teamDocuments(chosenTeam.agentId, chosenTeam.latestRun));
      detail.append(header, history);
    }
    else c.renderDetail(open ? chosen.entry : undefined, open ? chosen.task : undefined, workerRows);
    detail.scrollTop = detailScroll;
    const history = detail.querySelector(".maestro-worker-history-block");
    if (history) history.scrollTop = historyScroll;
    if (drawList) c.restoreListAnchor(anchor, listScroll);
    if (fieldFocus && detail.querySelector("#" + CSS.escape(fieldFocus.id))?.disabled === false) {
      const field = detail.querySelector("#" + CSS.escape(fieldFocus.id));
      field.focus({ preventScroll: true });
      if (typeof fieldFocus.start === "number") field.setSelectionRange(fieldFocus.start, fieldFocus.end);
      field.scrollTop = fieldFocus.scroll;
    }
    else if (historyFocused && history) history.focus({ preventScroll: true });
    else if (focused?.dataset?.selectWorker) list.querySelector("[data-select-worker=\"" + CSS.escape(focused.dataset.selectWorker) + "\"]")?.focus({ preventScroll: true });
    else if (focused?.dataset?.visibilityWorker) list.querySelector('[data-visibility-worker="' + CSS.escape(focused.dataset.visibilityWorker) + '"]')?.focus({ preventScroll: true });
    else if (sessionFocusInDetail) detail.querySelector('[data-open-session="' + CSS.escape(focused.dataset.openSession) + '"]')?.focus({ preventScroll: true });
    else if (focused?.dataset?.openSession) list.querySelector((focused.classList.contains("maestro-session-open") ? ".maestro-session-open" : ".maestro-worker-model") + '[data-open-session="' + CSS.escape(focused.dataset.openSession) + '"]')?.focus({ preventScroll: true });
    else if (focused?.dataset?.historyWorker) list.querySelector("[data-history-worker=\"" + CSS.escape(focused.dataset.historyWorker) + "\"]")?.focus({ preventScroll: true });
    else if (focusTask) [...list.querySelectorAll("[data-center-task]")].find(value => value.dataset.centerTask === focusTask && value.dataset.centerAgent === focusAgent)?.focus({ preventScroll: true });
    else if (focusGroup) [...center.querySelectorAll("[data-center-group]")].find(value => value.dataset.centerGroup === focusGroup)?.focus({ preventScroll: true });
    else if (detailFocus >= 0) [...detail.querySelectorAll("button, summary")][detailFocus]?.focus({ preventScroll: true });
    else if (focused === detail && open) detail.focus({ preventScroll: true });
  }
  function showControls(item) {
    state.centerFilter = {}; state.centerScope = "all"; state.centerDetailOpen = true;
    state.centerView = item.kind === "task" ? "tasks" : "workers";
    state.centerSelection = item.kind === "task" && item.workflowId && item.taskId ? { workflowId: item.workflowId, taskId: item.taskId, agentId: item.agentId }
        : ["performer", "verification"].includes(item.kind) && item.agentId ? { agentId: item.agentId } : undefined;
    c.renderKey = undefined; render();
  }
  return { render, receive, observed, showControls, teamHistoryResult, workerResult: c.workerResult, showNotice, supervisionResult: c.supervisionResult, handoffModelsResult: c.handoffModelsResult, workerOrderResult, workerVisibilityResult, requestView: c.requestView };
};
