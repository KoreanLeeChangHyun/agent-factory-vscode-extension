(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const saved = vscode.getState() || {};
  const state = { centerSelection: saved.centerSelection, centerFilter: saved.centerFilter, centerView: "domains", centerViewVersion: 3, centerCollapsed: saved.centerCollapsed || {}, centerDetailOpen: saved.centerDetailOpen !== false, centerListWidth: Number.isFinite(saved.centerListWidth) ? saved.centerListWidth : undefined, domainDetailWidth: Number.isFinite(saved.domainDetailWidth) ? saved.domainDetailWidth : undefined, centerScope: ["active", "all"].includes(saved.centerScope) ? saved.centerScope : undefined, centerCommandLog: Array.isArray(saved.centerCommandLog) ? saved.centerCommandLog : [], projectRoot: typeof saved.projectRoot === "string" ? saved.projectRoot : undefined, workerOrder: Array.isArray(saved.workerOrder) ? saved.workerOrder : undefined, domainOrder: Array.isArray(saved.domainOrder) ? saved.domainOrder : undefined, projectTasks: [], timeline: [] };
  const language = globalThis.AgentFactoryI18n.locale("auto", document.documentElement.dataset.hostLanguage);
  const t = (key, ...args) => globalThis.AgentFactoryI18n.format(key, language, ...args);
  let notes;
  let notesVisible = saved.notesVisible === true;
  let flowsVisible = saved.flowsVisible === true;
  let auxiliary = false, logsVisible = saved.logsVisible === true;
  let usageVisible = saved.usageVisible === true, usageFilters = saved.usageFilters;
  if (usageVisible) logsVisible = false;
  if (flowsVisible) { logsVisible = false; usageVisible = false; }
  let logQuery = saved.logQuery;
  const persist = () => { if (auxiliary && state.centerDetailOpen === false) returnToDomains(); vscode.setState({ flowsVisible, usageVisible, usageFilters, notesVisible, notesScope: notes?.selectedNotesScope ?? saved.notesScope, noteDraft: notes ? ((notes.noteDirty || notes.noteSending) ? notes.noteDraft : null) : saved.noteDraft, logsVisible, logQuery, centerViewVersion: 3, centerSelection: state.centerSelection, centerFilter: state.centerFilter, centerView: state.centerView, centerCollapsed: state.centerCollapsed, centerDetailOpen: state.centerDetailOpen, centerCommandLog: state.centerCommandLog, projectRoot: state.projectRoot, workerOrder: state.workerOrder, domainOrder: state.domainOrder, centerListWidth: state.centerListWidth, domainDetailWidth: state.domainDetailWidth, centerScope: state.centerScope }); };
  document.documentElement.lang = language;
  globalThis.AgentFactoryI18n.apply(document, language);
  notes = globalThis.AgentFactoryChat.notes({ saved, persist, vscode, t });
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
  back.textContent = language.startsWith("ko") ? "도메인으로 돌아가기" : "Back to domains";
  const logTab = document.getElementById("control-logs-view"), logSection = document.getElementById("control-logs");
  const logs = globalThis.AgentFactoryControlLogs({ container: logSection, vscode, t, language, saved: logQuery,
    persist(query) { logQuery = query; persist(); } });
  const usageTab = document.getElementById("control-usage-view"), usageSection = document.getElementById("control-usage");
  const usage = globalThis.AgentFactoryControlUsage({ container: usageSection, vscode, t, language, saved: usageFilters,
    persist(filters) { usageFilters = filters; persist(); }, openLogs: showLogs });
  usageTab.addEventListener("click", () => {
    flowsVisible = false;
    hideNotes();
    usageVisible = true; logsVisible = false; auxiliary = false; logs.setVisible(false);
    showView(); usage.setVisible(true); persist();
  });
  function showLogs(selection) {
    flowsVisible = false;
    hideNotes();
    usageVisible = false; usage.setVisible(false);
    logsVisible = true; auxiliary = false; showView(); logs.setVisible(true, selection); persist();
  }
  logTab.addEventListener("click", () => showLogs());
  const flowTab = document.getElementById("control-flow-view"), flowSection = document.getElementById("control-flow");
  function showFlows() {
    hideNotes(); usageVisible = false; usage.setVisible(false); logsVisible = false; logs.setVisible(false);
    auxiliary = false; flowsVisible = true; showView(); persist();
  }
  const flows = globalThis.AgentFactoryControlFlow({ container: flowSection, vscode, t, show: showFlows });
  flowTab.addEventListener("click", showFlows);
  function showView() {
    flowSection.hidden = !flowsVisible;
    flowTab.setAttribute("aria-current", flowsVisible ? "page" : "false");
    flows.setVisible(flowsVisible);
    notes.notesPanel.hidden = !notesVisible;
    notesButton.setAttribute("aria-expanded", String(notesVisible));
    usageSection.hidden = !usageVisible;
    usageTab.setAttribute("aria-current", usageVisible ? "page" : "false");
    domainSection.hidden = auxiliary || logsVisible || usageVisible || flowsVisible;
    logSection.hidden = !logsVisible;
    back.hidden = !auxiliary;
    domainTab.setAttribute("aria-current", logsVisible || usageVisible || flowsVisible ? "false" : "page");
    logTab.setAttribute("aria-current", logsVisible ? "page" : "false");
    workspace.style.display = auxiliary && !logsVisible && !usageVisible && !flowsVisible ? "grid" : "none";
    workspace.dataset.domainDetail = String(auxiliary);
    for (const selector of ["#maestro-scope-switch", ".maestro-header > .maestro-search", ".maestro-filter-menu", "#maestro-domain-add"]) {
      const node = document.querySelector(selector); if (node) node.style.display = "none";
    }
    const count = domainCenter?.count?.(); document.getElementById("domain-center-count").textContent = count ? String(count) : "";
  }
  function returnToDomains() {
    flowsVisible = false;
    hideNotes();
    usageVisible = false; usage.setVisible(false);
    logsVisible = false; logs.setVisible(false);
    auxiliary = false; state.centerView = "domains"; showView();
    domainCenter?.restoreFocus();
    persist();
  }
  function openDetails(view, selection) {
    flowsVisible = false;
    hideNotes();
    usageVisible = false; usage.setVisible(false);
    logsVisible = false; logs.setVisible(false);
    auxiliary = true; state.centerView = view; state.centerSelection = selection; state.centerFilter = {};
    state.centerDetailOpen = true; center.render(); showView(); persist();
    document.getElementById("maestro-detail").focus();
  }
  const domainCenter = globalThis.AgentFactoryDomainCenter?.({ container: domainSection, vscode, language,
    detailWidth: state.domainDetailWidth, saveDetailWidth(width) { state.domainDetailWidth = width; persist(); },
    openTask(selection) { openDetails("tasks", selection); }, openWorker(agentId) { openDetails("workers", { agentId }); } });
  domainTab.addEventListener("click", returnToDomains);
  back.addEventListener("click", returnToDomains);
  window.addEventListener("message", ({ data: message }) => {
    if (flows.receive(message)) return;
    if (message.type === "control.notes.open") { showNotes(message.draft, message.chatTitle); return; }
    if (message.type === "notes.list.result" || message.type === "notes.save.result" || message.type === "notes.insert.result") { notes.receiveNotes(message); return; }
    usage.receive(message);
    logs.receive(message);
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
      // VS Code returns this saved state to the host when it restores the tab after reload or restart.
      if (typeof message.projectRoot === "string" && message.projectRoot !== state.projectRoot) { state.projectRoot = message.projectRoot; persist(); }
    } else if (message.type === "control.center.selection") {
      returnToDomains();
      domainCenter?.selectTask(message.workflowId, message.taskId);
    } else if (message.type === "request.view") {
      center.requestView(message.view);
    } else if (message.type === "worker.result") {
      center.workerResult(message);
    } else if (message.type === "supervision.report") {
      center.supervisionResult(message);
    } else if (message.type === "handoff.models") {
      center.handoffModelsResult(message);
    } else if (message.type === "worker.visibility.result") {
      center.workerVisibilityResult(message);
    } else if (message.type === "worker.order.result") {
      center.workerOrderResult(message);
    } else if (message.type === "domain.order.result") {
      center.domainOrderResult(message);
    } else if (message.type === "domain.result") {
      center.domainResult(message);
      domainCenter?.domainResult(message);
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
  if (usageVisible) usage.setVisible(true);
  if (notesVisible) notes.setNotesOpen(true);
  vscode.postMessage({ type: "client.ready" });
})();
