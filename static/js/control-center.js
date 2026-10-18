(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const saved = vscode.getState() || {};
  const state = { centerSelection: saved.centerSelection, centerFilter: saved.centerFilter, centerView: "domains", centerViewVersion: 3, centerCollapsed: saved.centerCollapsed || {}, centerDetailOpen: saved.centerDetailOpen !== false, centerListWidth: Number.isFinite(saved.centerListWidth) ? saved.centerListWidth : undefined, domainDetailWidth: Number.isFinite(saved.domainDetailWidth) ? saved.domainDetailWidth : undefined, centerScope: ["active", "all"].includes(saved.centerScope) ? saved.centerScope : undefined, centerCommandLog: Array.isArray(saved.centerCommandLog) ? saved.centerCommandLog : [], projectRoot: typeof saved.projectRoot === "string" ? saved.projectRoot : undefined, workerOrder: Array.isArray(saved.workerOrder) ? saved.workerOrder : undefined, domainOrder: Array.isArray(saved.domainOrder) ? saved.domainOrder : undefined, projectTasks: [], timeline: [] };
  const language = globalThis.AgentFactoryI18n.locale("auto", document.documentElement.dataset.hostLanguage);
  const t = (key, ...args) => globalThis.AgentFactoryI18n.format(key, language, ...args);
  let notes;
  let notesVisible = saved.notesVisible === true;
  // Each editor tab shows one screen. Tabs saved before separate editors keep the section they showed.
  const VIEWS = ["performers", "dashboard", "flow", "logs", "docs"];
  let controlView = saved.controlView === "usage" ? "dashboard" : VIEWS.includes(saved.controlView) ? saved.controlView
    : saved.flowsVisible === true ? "flow" : saved.usageVisible === true ? "dashboard" : saved.logsVisible === true ? "logs" : "performers";
  let flowsVisible = controlView === "flow", logsVisible = controlView === "logs", dashboardVisible = controlView === "dashboard", docsVisible = controlView === "docs";
  let docsState = saved.docs, dashboardState = saved.dashboard;
  let auxiliary = false;
  let logQuery = saved.logQuery;
  let tabOrder = Array.isArray(saved.tabOrder) ? saved.tabOrder : [];
  const persist = () => { if (auxiliary && state.centerDetailOpen === false) returnToDomains(); vscode.setState({ controlView, tabOrder, dashboard: dashboardState, notesVisible, notesScope: notes?.selectedNotesScope ?? saved.notesScope, notesExplorerHidden: notes?.explorerHidden ?? saved.notesExplorerHidden, notesExplorerWidth: notes?.explorerWidth ?? saved.notesExplorerWidth, noteDraft: notes ? ((notes.noteDirty || notes.noteSending) ? notes.noteDraft : null) : saved.noteDraft, logsVisible, logQuery, docs: docsState, centerViewVersion: 3, centerSelection: state.centerSelection, centerFilter: state.centerFilter, centerView: state.centerView, centerCollapsed: state.centerCollapsed, centerDetailOpen: state.centerDetailOpen, centerCommandLog: state.centerCommandLog, projectRoot: state.projectRoot, workerOrder: state.workerOrder, domainOrder: state.domainOrder, centerListWidth: state.centerListWidth, domainDetailWidth: state.domainDetailWidth, centerScope: state.centerScope }); };
  document.documentElement.lang = language;
  globalThis.AgentFactoryI18n.apply(document, language);
  notes = globalThis.AgentFactoryChat.notes({ saved, persist, vscode, t });
  const _hostDialog = globalThis.AgentFactoryChat.hostDialog({ vscode });
  const notesButton = document.getElementById("control-notes-view");
  let notesReturnFocus;
  function hideNotes() {
    if (notesVisible) notes.setNotesOpen(false);
    notesVisible = false;
    notesButton.setAttribute("aria-expanded", "false");
  }
  function closeNotes() {
    hideNotes();
    const target = notesReturnFocus?.isConnected && notesReturnFocus.getClientRects().length ? notesReturnFocus : notesButton;
    target.focus({ preventScroll: true });
    persist();
  }
  function showNotes(draft, chatTitle) {
    const alreadyVisible = notesVisible;
    if (!alreadyVisible) notesReturnFocus = document.activeElement === document.body ? notesButton : document.activeElement;
    const accepted = draft ? notes.acceptDraft(draft) : false;
    notesVisible = true;
    showView();
    if (!alreadyVisible || accepted) notes.setNotesOpen(true);
    if ((!alreadyVisible || accepted) && !notes.notesPanel.contains(document.activeElement)) {
      document.getElementById(notes.noteDraft ? "notes-body" : "notes-search").focus();
    }
    if (draft && accepted) vscode.postMessage({ type: "notes.draft.accepted", id: draft.id, scope: draft.scope });
    else if (draft) document.getElementById("notes-status").textContent = t("notes.draft.busy");
    if (chatTitle) document.getElementById("notes-insert").title = t("notes.insert.into", chatTitle);
    persist();
  }
  notesButton.addEventListener("click", () => notesVisible ? closeNotes() : showNotes());
  document.getElementById("notes-close").addEventListener("click", closeNotes);
  notes.notesPanel.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented) {
      event.preventDefault(); event.stopPropagation(); closeNotes();
    }
  });
  document.getElementById("maestro-refresh").addEventListener("click", event => {
    if (notesVisible) { event.stopImmediatePropagation(); notes.setNotesOpen(true); }
  }, true);
  const center = globalThis.AgentFactoryChat.maestro({ state, t, vscode, persist, language });
  // The conductor queue section reads the same projection rows and versions as the chats.
  const conductorQueue = globalThis.AgentFactoryChat.conductorQueue({ state: { timeline: [] }, t, vscode, renderAll() {}, persist() {},
    renderAssistant() {}, boardContainer: document.getElementById("conductor-queue-workers"), showWorkers: true });
  const rolePools = globalThis.AgentFactoryRolePools?.({ container: document.getElementById("role-pools"), vscode, language });
  const performers = globalThis.AgentFactoryPerformers?.({ container: document.getElementById("performers"), vscode, language });
  // A single domain entry point; existing task/performer controls open as contextual details.
  const domainTab = document.getElementById("domain-center-view"), domainSection = document.getElementById("domain-center");
  const back = document.getElementById("domain-center-back"), workspace = document.getElementById("maestro-workspace");
  back.textContent = language.startsWith("ko") ? "수행자로 돌아가기" : "Back to performers";
  const logTab = document.getElementById("control-logs-view"), logSection = document.getElementById("control-logs");
  const logs = globalThis.AgentFactoryControlLogs({ container: logSection, vscode, t, language, saved: logQuery,
    persist(query) { logQuery = query; persist(); } });
  const dashboardTab = document.getElementById("control-dashboard-view"), dashboardSection = document.getElementById("control-dashboard");
  const dashboard = globalThis.AgentFactoryControlDashboard({ container: dashboardSection, vscode, t, language, saved: dashboardState,
    persist(value) { dashboardState = value; persist(); }, openLogs: showLogs });
  const docsTab = document.getElementById("control-docs-view"), docsSection = document.getElementById("control-docs");
  const docs = globalThis.AgentFactoryControlDocs({ container: docsSection, vscode, t, language, saved: docsState,
    persist(value) { docsState = value; persist(); } });
  // Each tab's filters and actions sit in the header's left tool area; the tabs stay on the right.
  const tools = document.getElementById("control-tools"), domainTools = document.getElementById("domain-tools");
  const refreshButton = document.getElementById("maestro-refresh");
  const logTools = logSection.querySelector(".logs-toolbar"), docsTools = docsSection.querySelector(".logs-toolbar");
  const dashboardTools = dashboardSection.querySelector(".logs-toolbar");
  for (const toolbar of [logTools, docsTools, dashboardTools]) if (toolbar) { toolbar.classList.add("control-tab-tools"); tools.insertBefore(toolbar, refreshButton); }
  const tabs = { performers: domainTab, dashboard: dashboardTab, logs: logTab, docs: docsTab };
  /** A tab button reveals that screen's own editor; the current screen's button returns to its main list. */
  function selectView(view) {
    if (view !== controlView) { vscode.postMessage({ type: "control.view.open", view }); return; }
    if (view === "performers") returnToDomains();
    if (view === "dashboard") showDashboard();
  }
  function applyView(view) {
    if (!VIEWS.includes(view) || view === controlView) return;
    hideNotes();
    controlView = view; flowsVisible = view === "flow"; logsVisible = view === "logs"; dashboardVisible = view === "dashboard"; docsVisible = view === "docs"; auxiliary = false;
    logs.setVisible(logsVisible); dashboard.setVisible(dashboardVisible); showView(); docs.setVisible(docsVisible); persist();
  }
  dashboardTab.addEventListener("click", () => selectView("dashboard"));
  function showDashboard() {
    hideNotes(); showView(); persist();
    dashboardSection.querySelector("[data-dashboard-field]")?.focus();
  }
  docsTab.addEventListener("click", () => selectView("docs"));
  /** Log navigation from another screen opens the logs editor with that selection. */
  function showLogs(selection) {
    if (controlView !== "logs") {
      const id = key => typeof selection?.[key] === "string" && selection[key] ? selection[key] : undefined;
      vscode.postMessage({ type: "control.logs.open", agentId: id("agentId"), runId: id("runId"), workflowId: id("workflowId"), taskId: id("taskId"), provider: selection?.provider, providers: selection?.providers, model: selection?.model, runFrom: selection?.runFrom, runTo: selection?.runTo });
      return;
    }
    hideNotes(); auxiliary = false; showView(); logs.setVisible(true, selection); persist();
  }
  logTab.addEventListener("click", () => selectView("logs"));
  const flowTab = document.getElementById("control-flow-view"), flowSection = document.getElementById("control-flow");
  tabs.flow = flowTab;
  const tabStrip = domainTab.parentElement;
  const orderedTabs = new Map([["performers", domainTab], ["dashboard", dashboardTab], ["flow", flowTab], ["logs", logTab], ["docs", docsTab], ["notes", notesButton]]);
  let draggedTab, dropBefore, pendingTabOrder, scrollFrame, dragX;
  let suppressTabClick = false;
  function applyTabOrder(order) {
    if (!Array.isArray(order)) return;
    if (draggedTab) { pendingTabOrder = order; return; }
    tabOrder = [...new Set([...order.filter(id => orderedTabs.has(id)), ...orderedTabs.keys()])];
    const focused = document.activeElement;
    for (const id of tabOrder) tabStrip.append(orderedTabs.get(id));
    if (tabStrip.contains(focused)) focused.focus({ preventScroll: true });
  }
  function clearTabDrop() {
    cancelAnimationFrame(scrollFrame); scrollFrame = undefined;
    for (const tab of orderedTabs.values()) delete tab.dataset.tabDrop;
    dropBefore = undefined;
  }
  function finishTabDrag() {
    clearTabDrop();
    draggedTab?.classList.remove("control-tab-dragging"); draggedTab = undefined;
    if (pendingTabOrder) { const order = pendingTabOrder; pendingTabOrder = undefined; applyTabOrder(order); persist(); }
  }
  function markTabDrop() {
    for (const tab of orderedTabs.values()) delete tab.dataset.tabDrop;
    const targets = [...tabStrip.children].filter(tab => tab !== draggedTab);
    dropBefore = targets.find(tab => { const rect = tab.getBoundingClientRect(); return dragX < rect.left + rect.width / 2; }) || null;
    const target = dropBefore || targets.at(-1);
    if (target) target.dataset.tabDrop = dropBefore ? "before" : "after";
  }
  function scrollTabDrag() {
    scrollFrame = undefined;
    if (!draggedTab) return;
    const rect = tabStrip.getBoundingClientRect();
    if (dragX < rect.left + 24) tabStrip.scrollLeft -= 5;
    else if (dragX > rect.right - 24) tabStrip.scrollLeft += 5;
    markTabDrop();
    scrollFrame = requestAnimationFrame(scrollTabDrag);
  }
  function saveTabOrder() {
    const order = [...tabStrip.children].map(tab => tab.dataset.controlTab);
    if (order.every((id, index) => id === tabOrder[index])) return;
    tabOrder = order; persist();
    vscode.postMessage({ type: "control.tabs.order", order });
  }
  for (const [id, tab] of orderedTabs) {
    tab.dataset.controlTab = id;
    tab.draggable = true;
    tab.addEventListener("dragstart", event => {
      if (!event.dataTransfer) { event.preventDefault(); return; }
      draggedTab = tab; suppressTabClick = true;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-agent-factory-control-tab", id);
      tab.classList.add("control-tab-dragging");
      event.stopPropagation();
    });
    // DOM order also determines focus order; Alt+arrow provides the same move without a mouse.
    tab.addEventListener("keydown", event => {
      if (!event.altKey || event.ctrlKey || event.metaKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      const neighbor = event.key === "ArrowLeft" ? tab.previousElementSibling : tab.nextElementSibling;
      if (!neighbor) return;
      tabStrip.insertBefore(tab, event.key === "ArrowLeft" ? neighbor : neighbor.nextElementSibling);
      tab.focus({ preventScroll: true }); tab.scrollIntoView({ block: "nearest", inline: "nearest" }); saveTabOrder();
    });
  }
  applyTabOrder(tabOrder);
  tabStrip.addEventListener("pointerdown", () => { suppressTabClick = false; }, true);
  tabStrip.addEventListener("keydown", () => { suppressTabClick = false; }, true);
  tabStrip.addEventListener("click", event => {
    if (suppressTabClick) { event.preventDefault(); event.stopImmediatePropagation(); suppressTabClick = false; }
  }, true);
  tabStrip.addEventListener("dragover", event => {
    if (!draggedTab) return;
    event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = "move";
    dragX = event.clientX; markTabDrop();
    if (!scrollFrame) scrollFrame = requestAnimationFrame(scrollTabDrag);
  });
  tabStrip.addEventListener("dragleave", event => {
    if (!tabStrip.contains(event.relatedTarget)) clearTabDrop();
  });
  tabStrip.addEventListener("drop", event => {
    if (!draggedTab || dropBefore === undefined) return;
    event.preventDefault(); event.stopPropagation();
    const source = draggedTab, before = dropBefore;
    finishTabDrag(); tabStrip.insertBefore(source, before); saveTabOrder();
  });
  tabStrip.addEventListener("dragend", finishTabDrag);
  window.addEventListener("blur", finishTabDrag);
  function showFlows() { if (controlView === "flow") { hideNotes(); showView(); persist(); } }
  const flows = globalThis.AgentFactoryControlFlow({ container: flowSection, vscode, t, show: showFlows });
  flowTab.addEventListener("click", () => selectView("flow"));
  function showView() {
    document.body.dataset.controlView = controlView;
    flowSection.hidden = !flowsVisible;
    flows.setVisible(flowsVisible);
    notes.notesPanel.hidden = !notesVisible;
    notesButton.setAttribute("aria-expanded", String(notesVisible));
    dashboardSection.hidden = !dashboardVisible;
    domainSection.hidden = auxiliary || controlView !== "performers";
    logSection.hidden = !logsVisible;
    docsSection.hidden = !docsVisible;
    back.hidden = !auxiliary;
    for (const [view, tab] of Object.entries(tabs)) tab.setAttribute("aria-current", view === controlView ? "page" : "false");
    workspace.style.display = auxiliary && controlView === "performers" ? "grid" : "none";
    workspace.dataset.domainDetail = String(auxiliary);
    domainTools.hidden = auxiliary || controlView !== "performers";
    if (logTools) logTools.hidden = !logsVisible;
    if (dashboardTools) dashboardTools.hidden = !dashboardVisible;
    if (docsTools) docsTools.hidden = !docsVisible;
    refreshButton.hidden = logsVisible || dashboardVisible || docsVisible;
    for (const selector of ["#maestro-scope-switch", ".maestro-header > .maestro-search", ".maestro-filter-menu", "#maestro-domain-add"]) {
      const node = document.querySelector(selector); if (node) node.style.display = "none";
    }
  }
  function returnToDomains() {
    if (controlView !== "performers") return;
    hideNotes();
    auxiliary = false; state.centerView = "domains"; showView();
    domainCenter?.restoreFocus();
    persist();
  }
  function openDetails(view, selection) {
    if (controlView !== "performers") return;
    hideNotes();
    auxiliary = true; state.centerView = view; state.centerSelection = selection; state.centerFilter = {};
    state.centerDetailOpen = true; center.render(); showView(); persist();
    document.getElementById("maestro-detail").focus();
  }
  const domainCenter = globalThis.AgentFactoryDomainCenter?.({ container: domainSection, vscode, language,
    detailWidth: state.domainDetailWidth, saveDetailWidth(width) { state.domainDetailWidth = width; persist(); },
    hiddenToggle: document.getElementById("domain-hidden"),
    openWorker(agentId) { openDetails("workers", { agentId }); } });
  domainTab.addEventListener("click", () => selectView("performers"));
  const domainSearch = document.getElementById("domain-search"), domainStatus = document.getElementById("domain-status");
  // Each status toggles independently; an empty selection means all statuses.
  const domainStatuses = new Set();
  const applyDomainFilter = () => domainCenter?.setFilter?.({ query: domainSearch.value, statuses: [...domainStatuses] });
  domainSearch.addEventListener("input", applyDomainFilter);
  domainStatus.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-status]"); if (!button) return;
    const status = button.dataset.status;
    if (status === "all") domainStatuses.clear();
    else if (domainStatuses.has(status)) domainStatuses.delete(status);
    else domainStatuses.add(status);
    for (const option of domainStatus.querySelectorAll("button[data-status]")) {
      option.setAttribute("aria-pressed", String(option.dataset.status === "all" ? domainStatuses.size === 0 : domainStatuses.has(option.dataset.status)));
    }
    applyDomainFilter();
  });
  back.addEventListener("click", returnToDomains);
  window.addEventListener("message", ({ data: message }) => {
    if (message?.type === "debug.capture.request") {
      // Development test bridge: this screen as rendered, re-rendered outside VS Code into a screenshot.
      void globalThis.AgentFactoryDebugCapture(message, document.title).then(payload => vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "capture", payload }),
        error => vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "capture", payload: { error: String(error) } }));
      return;
    }
    if (flows.receive(message)) return;
    if (message.type === "control.tabs.order.result") {
      applyTabOrder(message.order); persist();
      if (message.error) center.showNotice(message.error);
      return;
    }
    if (message.type === "control.notes.open") { showNotes(message.draft, message.chatTitle); return; }
    if (message.type === "notes.list.result" || message.type === "notes.save.result" || message.type === "notes.insert.result" || message.type === "notes.attachment.result") { notes.receiveNotes(message); return; }
    dashboard.receive(message);
    logs.receive(message);
    if (message.type === "docs.list" || message.type === "docs.read" || message.type === "docs.diagram" || message.type === "docs.changed") { docs.receive(message); return; }
    if (message.type === "control.logs.selection") { showLogs(message.selection); return; }
    rolePools?.receive(message);
    performers?.receive(message);
    if (message.type === "project.tasks") {
      if (!message.error) {
        state.projectTasks = Array.isArray(message.entries) ? message.entries : [];
        // The editable domain list arrives with the tasks; a failed domain read keeps the last list and is reported.
        if (message.domains && typeof message.domains === "object") state.projectDomains = message.domains;
        else if (!message.domainsError) state.projectDomains = undefined;
        state.domainsError = message.domainsError;
        // Team records (loop.py team-roster) when the runtime has them; an older runtime says "unsupported".
        state.team = message.team && typeof message.team === "object" ? message.team : undefined;
      }
      center.receive(message);
      domainCenter?.receive(message);
      showView();
    } else if (message.type === "project.tasks.unchanged") {
      center.observed();
    } else if (message.type === "team.history") {
      center.teamHistoryResult(message);
    } else if (message.type === "control.center.project") {
      applyTabOrder(message.tabOrder);
      // VS Code returns this saved state to the host when it restores the tab after reload or restart.
      if (typeof message.projectRoot === "string" && message.projectRoot !== state.projectRoot) { state.projectRoot = message.projectRoot; persist(); }
      applyView(message.view);
    } else if (message.type === "control.center.selection") {
      returnToDomains();
      domainCenter?.selectTask(message.workflowId, message.taskId);
    } else if (message.type === "request.view") {
      center.requestView(message.view);
    } else if (message.type === "worker.result") {
      center.workerResult(message);
      domainCenter?.workerResult(message);
    } else if (message.type === "supervision.report") {
      center.supervisionResult(message);
    } else if (message.type === "team.run.result") {
      domainCenter?.runResult(message);
    } else if (message.type === "handoff.models") {
      center.handoffModelsResult(message);
      domainCenter?.handoffModels(message);
    } else if (message.type === "worker.visibility.result") {
      center.workerVisibilityResult(message);
      domainCenter?.workerVisibilityResult(message);
    } else if (message.type === "worker.order.result") {
      center.workerOrderResult(message);
    } else if (message.type === "domain.order.result") {
      center.domainOrderResult(message);
    } else if (message.type === "domain.result") {
      center.domainResult(message);
    } else if (message.type === "host.notice") {
      center.showNotice(message.text);
    } else if (message.type === "conductor.state" || message.type === "conductor.snapshot" || message.type === "conductor.feed") {
      conductorQueue.receive(message);
    }
  });
  center.render();
  domainCenter?.render();
  showView();
  if (logsVisible) logs.setVisible(true);
  if (docsVisible) docs.setVisible(true);
  if (dashboardVisible) dashboard.setVisible(true);
  if (notesVisible) notes.setNotesOpen(true);
  vscode.postMessage({ type: "client.ready" });
})();
