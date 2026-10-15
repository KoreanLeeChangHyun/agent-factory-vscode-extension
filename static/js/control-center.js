(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const saved = vscode.getState() || {};
  const state = { centerSelection: saved.centerSelection, centerFilter: saved.centerFilter, centerView: saved.centerViewVersion === 2 ? saved.centerView || "domains" : "domains", centerViewVersion: 2, centerCollapsed: saved.centerCollapsed || {}, centerDetailOpen: saved.centerDetailOpen !== false, centerListWidth: Number.isFinite(saved.centerListWidth) ? saved.centerListWidth : undefined, domainListWidth: Number.isFinite(saved.domainListWidth) ? saved.domainListWidth : undefined, centerScope: ["active", "all"].includes(saved.centerScope) ? saved.centerScope : undefined, centerCommandLog: Array.isArray(saved.centerCommandLog) ? saved.centerCommandLog : [], projectRoot: typeof saved.projectRoot === "string" ? saved.projectRoot : undefined, workerOrder: Array.isArray(saved.workerOrder) ? saved.workerOrder : undefined, domainOrder: Array.isArray(saved.domainOrder) ? saved.domainOrder : undefined, projectTasks: [], timeline: [] };
  const language = globalThis.AgentFactoryI18n.locale("auto", document.documentElement.dataset.hostLanguage);
  const t = (key, ...args) => globalThis.AgentFactoryI18n.format(key, language, ...args);
  const persist = () => vscode.setState({ centerViewVersion: 2, centerSelection: state.centerSelection, centerFilter: state.centerFilter, centerView: state.centerView, centerCollapsed: state.centerCollapsed, centerDetailOpen: state.centerDetailOpen, centerCommandLog: state.centerCommandLog, projectRoot: state.projectRoot, workerOrder: state.workerOrder, domainOrder: state.domainOrder, centerListWidth: state.centerListWidth, domainListWidth: state.domainListWidth, centerScope: state.centerScope });
  document.documentElement.lang = language;
  globalThis.AgentFactoryI18n.apply(document, language);
  const center = globalThis.AgentFactoryChat.maestro({ state, t, vscode, persist, language });
  // The conductor queue section reads the same projection rows and versions as the chats.
  const conductorQueue = globalThis.AgentFactoryChat.conductorQueue({ state: { timeline: [] }, t, vscode, renderAll() {}, persist() {},
    renderAssistant() {}, boardContainer: document.getElementById("conductor-queue-workers"), showWorkers: true });
  const rolePools = globalThis.AgentFactoryRolePools?.({ container: document.getElementById("role-pools"), vscode, language });
  const performers = globalThis.AgentFactoryPerformers?.({ container: document.getElementById("performers"), vscode, language });
  // Domains are the first view: one row per domain with its current performer, task, status and recent result.
  const domainTab = document.getElementById("domain-center-view"), domainSection = document.getElementById("domain-center"), domainTools = document.getElementById("domain-center-tools");
  const maestroParts = ["maestro-workspace", "maestro-scope-switch"].map(id => document.getElementById(id));
  const maestroTools = [".maestro-search", ".maestro-filter-menu", "#maestro-domain-add"].map(selector => document.querySelector(selector));
  function showView() {
    const domains = state.centerView === "domains";
    domainSection.hidden = !domains;
    if (domainTools) domainTools.hidden = !domains;
    domainTab.setAttribute("aria-selected", String(domains)); domainTab.tabIndex = domains ? 0 : -1;
    for (const part of maestroParts) if (part) part.style.display = domains ? "none" : "";
    for (const tool of maestroTools) if (tool) tool.style.display = domains ? "none" : "";
    const count = domainCenter?.count?.(); document.getElementById("domain-center-count").textContent = count ? String(count) : "";
  }
  const domainCenter = globalThis.AgentFactoryDomainCenter?.({ container: domainSection, toolbar: domainTools, vscode, language,
    listWidth: state.domainListWidth, saveListWidth(width) { state.domainListWidth = width; persist(); },
    openTask(selection) { state.centerSelection = selection; state.centerFilter = {}; state.centerView = "tasks"; state.centerDetailOpen = true; center.render(); showView(); persist(); } });
  domainTab.addEventListener("click", () => { state.centerView = "domains"; center.render(); showView(); persist(); });
  domainTab.addEventListener("keydown", event => { if (event.key === "ArrowRight") { event.preventDefault(); document.getElementById("maestro-workers-view").click(); document.getElementById("maestro-workers-view").focus(); } });
  for (const id of ["maestro-workers-view", "maestro-tasks-view"]) document.getElementById(id).addEventListener("click", showView);
  // The supervision report opens in the Workers detail pane, so it leaves the Domains view.
  document.getElementById("maestro-supervision").addEventListener("click", () => { if (state.centerView === "domains") { state.centerView = "workers"; center.render(); showView(); persist(); } }, true);
  document.getElementById("maestro-workers-view").addEventListener("keydown", event => { if (event.key === "ArrowLeft") { event.preventDefault(); event.stopImmediatePropagation(); domainTab.click(); domainTab.focus(); } }, true);
  window.addEventListener("message", ({ data: message }) => {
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
      state.centerSelection = { workflowId: message.workflowId, taskId: message.taskId };
      state.centerFilter = {};
      state.centerView = "tasks";
      state.centerDetailOpen = true;
      center.render(); showView(); persist();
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
    } else if (message.type === "host.notice") {
      center.showNotice(message.text);
    } else if (message.type === "conductor.state" || message.type === "conductor.snapshot" || message.type === "conductor.feed") {
      conductorQueue.receive(message);
    }
  });
  center.render();
  domainCenter?.render();
  showView();
  vscode.postMessage({ type: "client.ready" });
})();
