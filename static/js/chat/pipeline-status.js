globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.pipelineStatus = function (host) {
  "use strict";
  const { state, t, formatElapsed } = host;
  const starts = new Map();
  const paintedMessages = new Set();
  let paintFrame;
  let timer, enabled = false;

  function routeKey(route) {
    return "router:" + route.producer + ":" + route.messageId;
  }

  function isRouting(route) {
    if (route.restored || state.pendingRequests?.some(item => item.id === route.messageId && item.rejected)) return false;
    if (route.status === "running") return true;
    // Assignment can precede provider acceptance. Keep its feedback until the user's bubble has painted.
    return ["completed", "skipped"].includes(route.status) && Boolean(route.agentId) && !paintedMessages.has(route.messageId)
      && (starts.has(routeKey(route)) || state.pendingRequests?.some(item => item.id === route.messageId)
        || state.timeline.some(item => item.type === "user" && item.id === route.messageId));
  }

  function timelineRendered() {
    if (paintFrame !== undefined || document.hidden || !Object.values(state.messageRoutes || {}).some(route =>
      !paintedMessages.has(route.messageId) && host.isUserMessageRendered(route.messageId))) return;
    // Two frames leave a paint between mounting the message and settling its distribution indicator.
    paintFrame = requestAnimationFrame(() => {
      const rendered = Object.values(state.messageRoutes || {}).filter(route => host.isUserMessageRendered(route.messageId));
      paintFrame = requestAnimationFrame(() => {
        paintFrame = undefined;
        if (document.hidden) return;
        for (const route of rendered) {
          if (host.isUserMessageRendered(route.messageId)) paintedMessages.add(route.messageId);
        }
        if (enabled) { renderPipelineStatus(true); host.renderStatusBar(); }
        timelineRendered();
      });
    });
  }

  function pipelineStatusLabel(itemId) {
    if (!enabled || !["status", "queue"].includes(itemId)) return undefined;
    if (itemId === "queue") {
      const count = (state.pendingRequests || []).filter(item => {
        const route = state.messageRoutes?.[item.id];
        return !item.rejected && !(route?.agentId && ["completed", "skipped"].includes(route.status));
      }).length;
      return t("ui.queue") + count;
    }
    if (!state.runtimeAvailable) return t("ui.offline");
    const active = [];
    if (Object.values(state.messageRoutes || {}).some(isRouting)) active.push(t("pipeline.router.running"));
    if (state.timeline.some(item => item.presentation?.editor?.status === "running")) active.push(t("pipeline.editor.running"));
    return active.join(" · ") || t("pipeline.idle");
  }

  function renderPipelineRole(id, role, activity) {
    const element = document.getElementById(id);
    element.hidden = !activity;
    element.classList.toggle("is-progressing", Boolean(activity));
    element.dataset.flow = activity ? role === "router" ? "dispatch" : "collect" : "settled";
    element.dataset.feedback = "";
    const key = activity?.key;
    if (key && !starts.has(key)) starts.set(key, Date.parse(activity.at) || Date.now());
    const label = element.querySelector(".run-status-label");
    const text = t("pipeline." + role + (activity ? ".running" : ".idle"));
    if (label.textContent !== text) label.textContent = text;
    if (label.title !== text) label.title = text;
    const elapsed = element.querySelector(".run-status-meta");
    elapsed.hidden = !activity;
    const clock = id === "agent-progress" ? document.getElementById("run-elapsed") : elapsed;
    clock.hidden = !activity;
    clock.textContent = activity ? formatElapsed(Math.max(0, Date.now() - starts.get(key))) : "";
  }

  function renderPipelineStatus(active) {
    enabled = active;
    document.body.classList.toggle("pipeline-screen", active);
    clearInterval(timer); timer = undefined;
    if (!active) {
      document.getElementById("output-progress").hidden = true;
      document.querySelector("#agent-progress .run-status-meta").hidden = false;
      return false;
    }
    const routes = Object.values(state.messageRoutes || {});
    for (const id of paintedMessages) if (!state.messageRoutes[id]) paintedMessages.delete(id);
    const outputs = state.timeline.filter(item => item.presentation).map(item => item.presentation);
    const routingRoutes = routes.filter(isRouting);
    for (const item of routingRoutes) {
      const key = routeKey(item);
      if (!starts.has(key)) starts.set(key, Date.parse(item.observedAt) || Date.now());
    }
    const route = routingRoutes[0];
    const output = outputs.find(item => item.editor?.status === "running");
    const routing = route && { key: routeKey(route), at: route.observedAt };
    const editing = output && { key: "editor:" + output.producer + ":" + output.id, at: output.editor.startedAt };
    renderPipelineRole("agent-progress", "router", routing);
    renderPipelineRole("output-progress", "editor", editing);
    const live = new Set([...routingRoutes.map(routeKey), editing?.key]);
    for (const key of starts.keys()) if (!live.has(key)) starts.delete(key);
    if ((routing || editing) && !document.hidden) timer = setInterval(() => renderPipelineStatus(enabled), 1000);
    return true;
  }
  document.addEventListener("visibilitychange", () => { if (enabled) renderPipelineStatus(true); });
  return { render: renderPipelineStatus, statusLabel: pipelineStatusLabel, timelineRendered };
};
