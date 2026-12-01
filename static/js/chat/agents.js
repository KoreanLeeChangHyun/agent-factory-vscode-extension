globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.agents = function (host) {
  "use strict";

  const {
    agentsMenu, state, renderStatusBar, vscode, agentsList, t
  } = host;

  let statusFilter = "all";
  const attention = agent => globalThis.AgentFactoryRunStatus.attention.includes(agent.status);
  const filters = document.createElement("div");
  filters.className = "chat-list-filters";
  filters.setAttribute("role", "group");
  const allButton = document.createElement("button"), attentionButton = document.createElement("button"), decisionButton = document.createElement("button"), failedButton = document.createElement("button");
  allButton.type = attentionButton.type = "button";
  allButton.className = attentionButton.className = "setting-button";
  allButton.addEventListener("click", () => { statusFilter = "all"; renderAgentsList(); });
  attentionButton.addEventListener("click", () => { statusFilter = "attention"; renderAgentsList(); });
  for (const [button, status] of [[decisionButton, "needs-human-decision"], [failedButton, "failed"]]) {
    button.type = "button"; button.className = "setting-button";
    button.addEventListener("click", () => { statusFilter = status; renderAgentsList(); });
  }
  filters.append(allButton, attentionButton, decisionButton, failedButton);
  agentsList.before(filters);

  function openAgentsMenu() {
    if (!agentsMenu.hidden) {
      closeAgentsMenu();
      return;
    }
    statusFilter = state.childAgents.some(agent => agent.status === "needs-human-decision") ? "needs-human-decision" : "all";
    state.agentsLoading = true;
    agentsMenu.hidden = false;
    renderAgentsList();
    renderStatusBar();
    vscode.postMessage({ type: "agents.request" });
    agentsMenu.querySelector("button:not(:disabled)")?.focus();
  }

  function closeAgentsMenu() {
    host.closeWorktreeMenu();
    agentsMenu.hidden = true;
    renderStatusBar();
  }

  function renderAgentsList() {
    filters.setAttribute("aria-label", t("ui.agents.filter"));
    allButton.textContent = t("ui.agents.all", state.childAgents.length);
    attentionButton.textContent = t("ui.agents.attention", state.childAgents.filter(attention).length);
    allButton.setAttribute("aria-pressed", String(statusFilter === "all"));
    attentionButton.setAttribute("aria-pressed", String(statusFilter === "attention"));
    decisionButton.textContent = t("ui.agents.decisions", state.childAgents.filter(agent => agent.status === "needs-human-decision").length);
    failedButton.textContent = t("ui.agents.failures", state.childAgents.filter(agent => agent.status === "failed").length);
    decisionButton.setAttribute("aria-pressed", String(statusFilter === "needs-human-decision"));
    failedButton.setAttribute("aria-pressed", String(statusFilter === "failed"));
    agentsList.replaceChildren();
    globalThis.AgentFactoryLoading.refreshing(agentsList, false);
    if (state.agentsLoading && state.childAgents.length === 0) {
      agentsList.append(globalThis.AgentFactoryLoading.skeleton(t("ui.loading.called.agents"), 2, "session-empty"));
      return;
    }
    if (state.childAgents.length === 0) {
      agentsList.append(emptyAgentItem(t("ui.no.work.or.verification.agents.have.been.called.yet")));
      return;
    }
    const visible = statusFilter === "all" ? state.childAgents : state.childAgents.filter(agent => statusFilter === "attention" ? attention(agent) : agent.status === statusFilter);
    if (!visible.length) agentsList.append(emptyAgentItem(t("ui.agents.no.attention")));
    for (const agent of visible) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "agent-item";
      item.setAttribute("role", "option");
      item.title = agent.agentId + t("ui.chat.with.session");
      const main = document.createElement("span");
      main.className = "agent-item-main";
      const role = document.createElement("span");
      role.className = "agent-role";
      role.textContent = agent.role === "work" ? t("ui.work") : t("ui.verification.role");
      const id = document.createElement("span");
      id.className = "agent-id";
      id.textContent = host.chatTaskFlow.childTaskName(agent);
      const status = document.createElement("span");
      status.className = "agent-status";
      status.textContent = childAgentStatusLabel(agent.status) + t("ui.click.to.chat");
      main.append(role, id);
      item.append(main, status);
      item.addEventListener("click", function () {
        closeAgentsMenu();
        vscode.postMessage({ type: "agent.open", agentId: agent.agentId });
      });
      agentsList.append(item);
    }
    // Marked after the rows are back, so measuring the scrolling box cannot reset the scroll.
    globalThis.AgentFactoryLoading.refreshing(agentsList, state.agentsLoading);
  }

  function emptyAgentItem(text) {
    const item = document.createElement("div");
    item.className = "session-empty";
    item.textContent = text;
    return item;
  }

  function isChildAgent(agent) {
    return agent && typeof agent.agentId === "string" &&
      ["work", "verification"].includes(agent.role) && typeof agent.status === "string";
  }

  function summarizeChildAgents(agents) {
    const activeStatuses = new Set(["accepted", "queued", "starting", "running", "verifying", "cancelling"]);
    return {
      activeUnits: agents.filter(function (agent) { return activeStatuses.has(agent.status); }).length,
      workActive: agents.filter(function (agent) { return agent.role === "work" && activeStatuses.has(agent.status); }).length,
      verificationActive: agents.filter(function (agent) { return agent.role === "verification" && activeStatuses.has(agent.status); }).length,
      totalCalled: agents.length
    };
  }

  function childAgentStatusLabel(status) {
    const labels = {
      accepted: t("ui.queued"),
      queued: t("ui.queued"),
      starting: t("ui.starting"),
      running: t("ui.running.73989d"),
      verifying: t("flow.status.verifying"),
      cancelling: t("ui.cancelling"),
      completed: t("ui.completed"),
      failed: t("ui.failed.09fef5"),
      cancelled: t("ui.cancelled"),
      "needs-human-decision": t("ui.user.decision.required"),
      unknown: t("ui.status.unknown")
    };
    return labels[status] || status;
  }

  return {
    childAgentStatusLabel, closeAgentsMenu, isChildAgent, summarizeChildAgents, renderAgentsList,
    openAgentsMenu
  };
};
