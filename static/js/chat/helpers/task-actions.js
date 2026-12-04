globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// A task's actions: stop while it runs and delete its stored history after it ended (split from task-flow.js at unit 30);
// the helper column's detail shows them. The task-flow card passes its flow rules and lets it drop its cache.
globalThis.AgentFactoryChat.taskActions = function (host) {
  "use strict";

  const {
    state, t, vscode, persist, validTaskFlowId, liveTaskStatus, workflowEnded, replaceTaskFlowBlocks, forgetFlows
  } = host;

  const taskStopsPending = new Set();
  const taskStopErrors = new Map();
  const taskDeletesPending = new Set();

  function createTaskDismiss(flow, stages) {
    const work = stages.find(task => task.sessionRole !== "verification") || stages[0];
    return createDismissButton(work.title, { workflowId: flow.id, taskId: work.taskId || work.id });
  }
  // Physical deletion is acknowledged by the Host; keep the row on any failure.
  function createDismissButton(title, target) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "task-flow-dismiss";
    button.title = t("flow.delete.detail");
    button.setAttribute("aria-label", title + " · " + t("flow.dismiss"));
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v4M9 7v4");
    icon.append(path);
    button.append(icon);
    const key = (target.mainAgentId || state.agentId) + "/" + target.workflowId + "/" + target.taskId;
    button.disabled = taskDeletesPending.has(key) || !validTaskFlowId(target.mainAgentId || state.agentId) || !validTaskFlowId(target.workflowId) || !validTaskFlowId(target.taskId);
    button.addEventListener("click", event => {
      event.preventDefault(); event.stopPropagation();
      if (button.disabled || taskDeletesPending.has(key)) return;
      taskDeletesPending.add(key);
      button.disabled = true;
      vscode.postMessage({ type: "task.delete", ...target });
    });
    return button;
  }
  function finishTaskDelete(message) {
    taskDeletesPending.delete(message.mainAgentId + "/" + message.workflowId + "/" + message.taskId);
    if (!message.error) {
      const belongs = !message.mainAgentId || message.mainAgentId === state.agentId;
      const prune = flow => {
        if (flow.id !== message.workflowId) return [flow];
        const tasks = flow.tasks.filter(task => (task.taskId || task.id) !== message.taskId);
        return tasks.length ? [{ ...flow, tasks }] : [];
      };
      if (belongs) {
        state.taskFlows = (state.taskFlows || []).flatMap(prune);
        state.workflows = (state.workflows || []).flatMap(snapshot => {
          if (snapshot.workflow?.id !== message.workflowId) return [snapshot];
          const tasks = snapshot.workflow.tasks.filter(task => task.id !== message.taskId);
          return tasks.length ? [{ ...snapshot, workflow: { ...snapshot.workflow, tasks } }] : [];
        });
        state.childAgents = state.childAgents.filter(agent => agent.taskBinding?.workflowId !== message.workflowId || agent.taskBinding?.taskId !== message.taskId);
        // Only the structured task card is changed; Main prose is preserved.
        state.timeline = (state.timeline || []).map(entry => {
          if (typeof entry.text !== "string") return entry;
          const text = replaceTaskFlowBlocks(entry.text, (block, json) => {
            try {
              const flow = JSON.parse(json);
              if (flow.id !== message.workflowId || !Array.isArray(flow.tasks)) return block;
              const remaining = prune(flow)[0];
              return remaining ? "```task-flow\n" + JSON.stringify(remaining) + "\n```\n" : "";
            } catch { return block; }
          });
          return text === entry.text ? entry : { ...entry, text };
        });
      }
      state.projectTasks = (state.projectTasks || []).flatMap(entry => {
        if (entry.id !== message.workflowId || entry.mainAgentId !== message.mainAgentId) return [entry];
        const tasks = entry.tasks.filter(task => task.id !== message.taskId);
        return tasks.length ? [{ ...entry, tasks }] : [];
      });
      persist();
    }
    forgetFlows();
  }
  function taskStopKey(flow, task) { return flow.id + "/" + (task.taskId || task.id); }
  // The stage a stop targets: Verification once Work completed, otherwise Work.
  function taskStopTarget(flow, stages) {
    const work = stages.find(task => task.sessionRole !== "verification") || stages[0];
    const selected = liveTaskStatus(work) === "completed" ? stages.find(task => task.sessionRole === "verification") || work : work;
    const agentId = selected.sessionAgentId || selected.agentId;
    const runId = selected.sessionRunId || selected.runId;
    const agent = state.childAgents.find(agent => agent.agentId === agentId && agent.runId === runId);
    return { work, selected, agentId, runId, agent, key: taskStopKey(flow, work) };
  }
  // A task is active until it ends: queued or running stages, a pending Loop stop, or an unanswered stop request.
  function taskStopActive(flow, stages) {
    const { selected, agent, key } = taskStopTarget(flow, stages);
    if (workflowEnded(flow)) return Boolean(flow.stopPending) || taskStopsPending.has(key) ||
      ["accepted", "queued", "starting", "running", "cancelling"].includes(agent?.status);
    return Boolean(flow.stopPending) || taskStopsPending.has(key) || agent?.status === "cancelling" ||
      ["pending", "running", "verifying", "blocked"].includes(liveTaskStatus(selected));
  }
  // One action slot per task: stop while active, delete its stored history after it ended.
  // `rowStages` is the row's own stage; `stages` is its whole logical task.
  function appendTaskAction(container, flow, stages, live, rowStages = stages) {
    if (!live || state.role !== "main") return;
    const controls = document.createElement("span");
    controls.className = "task-flow-stop-controls";
    if (taskStopActive(flow, rowStages)) controls.append(createTaskStop(flow, rowStages));
    else if (!taskStopActive(flow, stages) && (rowStages === stages || !stages.some(stage => taskStopActive(flow, [stage])))) {
      controls.append(createTaskDismiss(flow, stages));
    }
    if (controls.childElementCount) container.append(controls);
    // A stop failure gets its own full-width line below the row, never the narrow action slot.
    const key = taskStopTarget(flow, rowStages).key;
    if (taskStopErrors.has(key)) {
      const error = document.createElement("span");
      error.className = "task-flow-stop-error";
      error.setAttribute("role", "alert"); error.textContent = taskStopErrors.get(key);
      container.append(error);
    }
  }
  function createTaskStop(flow, stages) {
    const { work, agentId, runId, agent, key } = taskStopTarget(flow, stages);
    const taskId = work.taskId || work.id;
    const logical = new Set(flow.tasks.map(task => task.taskId || task.id));
    const unsupported = flow.engine ? (flow.originalTaskCount || logical.size) !== 1 : !agent || !["accepted", "queued", "starting", "running", "cancelling"].includes(agent.status);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "task-flow-stop task-flow-icon-button";
    const stopLabel = t(taskStopsPending.has(key) || agent?.status === "cancelling" ? "flow.stop.pending" : "flow.stop");
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    const square = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    for (const [name, value] of [["x", "4.5"], ["y", "4.5"], ["width", "7"], ["height", "7"], ["rx", "1"]]) square.setAttribute(name, value);
    icon.append(square);
    button.append(icon);
    button.dataset.label = stopLabel;
    button.disabled = unsupported || taskStopsPending.has(key) || agent?.status === "cancelling";
    button.title = unsupported ? t(flow.engine ? "flow.stop.multi.unsupported" : "flow.stop.unbound") : work.title + " · " + stopLabel;
    button.setAttribute("aria-label", work.title + " · " + stopLabel);
    button.addEventListener("click", event => {
      event.preventDefault(); event.stopPropagation();
      if (button.disabled || taskStopsPending.has(key)) return;
      taskStopsPending.add(key); taskStopErrors.delete(key);
      button.disabled = true; button.dataset.label = t("flow.stop.pending"); button.setAttribute("aria-label", work.title + " · " + button.dataset.label);
      vscode.postMessage({ type: "task.stop", workflowId: flow.id, taskId,
        ...(flow.engine ? { workAgentId: flow.workAgentId, loopId: flow.loopId } : { agentId, runId }) });
    });
    return button;
  }
  function finishTaskStop(message) {
    const key = message.workflowId + "/" + message.taskId;
    taskStopsPending.delete(key);
    if (message.error) taskStopErrors.set(key, message.error);
    else taskStopErrors.delete(key);
  }

  return { appendTaskAction, finishTaskDelete, finishTaskStop };
};
