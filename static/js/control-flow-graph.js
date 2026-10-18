/* Readable conductor overview and source-bound request paths. */
globalThis.AgentFactoryConductorFlowGraph = function (host) {
  "use strict";
  const { t, vscode } = host;
  const root = document.createElement("section"); root.className = "conductor-flow";
  const toolbar = document.createElement("div"); toolbar.className = "flow-toolbar";
  const option = (value, text) => { const element = document.createElement("option"); element.value = value; element.textContent = text; return element; };
  function field(key, element) {
    const label = document.createElement("label"); label.textContent = t(key); element.setAttribute("aria-label", t(key)); label.append(element); return label;
  }
  function select(key, values) {
    const element = document.createElement("select"); element.dataset.flowFocus = key;
    element.append(...values.map(value => option(value, t(key + "." + value)))); toolbar.append(field(key, element)); return element;
  }
  const status = select("conductorFlow.filter.status", ["active", "all", "running", "waiting", "needs-human-decision", "failed", "completed", "cancelled", "skipped", "unknown"]);
  const period = select("conductorFlow.filter.period", ["all", "today", "week", "custom"]);
  const dates = document.createElement("span"); dates.className = "flow-dates"; dates.hidden = true;
  const from = document.createElement("input"), to = document.createElement("input"); from.type = to.type = "date";
  dates.append(field("conductorFlow.filter.from", from), field("conductorFlow.filter.to", to)); toolbar.append(dates);
  const search = document.createElement("input"); search.type = "search"; search.dataset.flowFocus = "graph-search";
  const searchField = field("conductorFlow.filter.search", search); searchField.className = "flow-search"; toolbar.append(searchField);
  const navigation = document.createElement("div"); navigation.className = "flow-navigation";
  const back = button(t("conductorFlow.overview"), () => {
    request = ""; selected = undefined; detailOpen = false; scale = 1; paint(); showDetail();
    viewport.scrollLeft = overviewScroll.left; viewport.scrollTop = overviewScroll.top; back.hidden = true;
    viewport.querySelector("[data-node-id]")?.focus({ preventScroll: true });
  });
  const smaller = button("−", () => zoom(1 / 1.2)), reset = button(t("conductorFlow.fit"), () => { scale = 1; applyScale(); }), larger = button("+", () => zoom(1.2));
  smaller.setAttribute("aria-label", t("conductorFlow.zoomOut")); larger.setAttribute("aria-label", t("conductorFlow.zoomIn"));
  const observed = document.createElement("span"); observed.className = "flow-observed"; observed.setAttribute("role", "status");
  navigation.append(back, smaller, reset, larger, observed); toolbar.append(navigation); back.hidden = true;
  const viewport = document.createElement("div"); viewport.className = "flow-viewport"; viewport.tabIndex = 0; viewport.id = "conductor-flow-diagram";
  viewport.setAttribute("aria-label", t("conductorFlow.diagram"));
  const stage = document.createElement("div"); stage.className = "flow-stage";
  const detail = document.createElement("aside"); detail.className = "flow-node-detail"; detail.hidden = true;
  detail.id = "conductor-flow-detail"; detail.tabIndex = -1;
  detail.setAttribute("role", "dialog"); detail.setAttribute("aria-modal", "false"); detail.setAttribute("aria-labelledby", "conductor-flow-detail-title");
  const detailHeader = document.createElement("header"); detailHeader.className = "flow-detail-header";
  const detailHeading = document.createElement("h3"); detailHeading.id = "conductor-flow-detail-title";
  const close = button(t("ui.close"), closeDetail);
  detailHeader.append(detailHeading, close);
  const detailBody = document.createElement("div"); detailBody.className = "flow-detail-body";
  const actions = document.createElement("div"); actions.className = "flow-detail-actions";
  detail.append(detailHeader, detailBody, actions); stage.append(viewport, detail); root.append(toolbar, stage);
  let model = { nodes: [], edges: [] }, selected, detailOpen = false, request = "", sourceError = "";
  let scale = 1, graphWidth = 1, graphHeight = 1, overviewWidth = 0, overviewScroll = { left: 0, top: 0 };
  const ns = "http://www.w3.org/2000/svg";
  const svgNode = (tag, attributes = {}, text) => {
    const element = document.createElementNS(ns, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
    if (text != null) element.textContent = text;
    return element;
  };
  function button(text, action) {
    const element = document.createElement("button"); element.type = "button"; element.className = "maestro-button";
    element.textContent = text; element.dataset.flowFocus = "graph-action:" + text; element.addEventListener("click", action); return element;
  }
  const statusText = item => t("conductorFlow.status." + item.status);
  const kindText = item => t("conductorFlow.kind." + item.kind);
  const titleText = item => item.titleKey ? t(item.titleKey) : item.chatTitle && item.kind === "conductor" ? item.chatTitle : item.title;
  function zoom(factor) { scale = Math.max(1, Math.min(2.5, scale * factor)); applyScale(); }
  function applyScale() {
    const svg = viewport.querySelector("svg");
    svg?.setAttribute("width", String(graphWidth * scale)); svg?.setAttribute("height", String(graphHeight * scale));
    smaller.disabled = scale <= 1; larger.disabled = scale >= 2.5;
  }
  new ResizeObserver(() => { if (!request && overviewWidth !== viewport.clientWidth) paint(); else applyScale(); }).observe(viewport);
  function lines(value, width, max = 2, weight = "400") {
    const context = document.createElement("canvas").getContext("2d"); context.font = weight + " 13px " + getComputedStyle(root).fontFamily;
    const result = [""];
    for (const char of String(value || "").replace(/\s+/g, " ")) {
      if (context.measureText(result.at(-1) + char).width > width) {
        if (result.length === max) {
          while (context.measureText(result.at(-1) + "…").width > width) result[result.length - 1] = result.at(-1).slice(0, -1);
          result[result.length - 1] += "…"; break;
        }
        result.push("");
      }
      result[result.length - 1] += char;
    }
    return result;
  }
  function filters() { return { status: status.value, period: period.value, from: from.value, to: to.value, search: search.value }; }
  function openPath(flow) {
    overviewScroll = { left: viewport.scrollLeft, top: viewport.scrollTop };
    request = flow.id; selected = undefined; detailOpen = false; scale = 1; paint(); showDetail(); viewport.scrollLeft = viewport.scrollTop = 0;
    viewport.querySelector("[data-node-id]")?.focus({ preventScroll: true });
  }
  function paint() {
    const scroll = { left: viewport.scrollLeft, top: viewport.scrollTop };
    const focused = viewport.querySelector("[data-node-id]:focus")?.dataset.nodeId;
    overviewWidth = viewport.clientWidth;
    const view = globalThis.AgentFactoryConductorFlowView(model, filters());
    const flow = view.flows.find(item => item.id === request);
    if (request && !flow) { request = ""; selected = undefined; detailOpen = false; }
    back.hidden = !request;
    const located = new Map(), displayed = [], overviewEdges = [];
    const width = 218, height = 106, rowGap = 38, margin = 28, gap = 72;
    const place = (item, x, y, nodeWidth = width, summary) => {
      displayed.push(item); located.set(item.id, { x, y, width: nodeWidth, height, summary });
    };
    if (!flow) {
      graphWidth = Math.max(320, viewport.clientWidth); let top = margin;
      const wide = graphWidth >= 700, requestX = wide ? margin + width + gap : margin + 20;
      for (const group of view.groups) {
        if (group.owner) place({ ...group.owner, detail: t("conductorFlow.requestCount", group.flows.length) }, margin, top, wide ? width : graphWidth - margin * 2);
        let row = top + (wide && group.owner ? 0 : group.owner ? height + rowGap : 0);
        for (const item of group.flows) {
          const summary = { ...item.root, status: item.status, detail: t("conductorFlow.pathCount", item.nodes.filter(node => node.kind === "task").length,
            item.nodes.filter(node => ["performer", "verification"].includes(node.kind)).length) };
          // A rare multi-owner request is drawn once under each recorded owner, with unique DOM identities.
          const placed = { ...summary, id: item.root.id + (item.owners.length > 1 ? "@" + (group.owner?.id || "") : ""), sourceId: item.root.id };
          place(placed, requestX, row, graphWidth - requestX - margin, item);
          if (group.owner) overviewEdges.push({ from: group.owner.id, to: placed.id });
          row += height + rowGap;
        }
        top = Math.max(row, top + height + rowGap) + 24;
      }
      graphHeight = Math.max(160, top);
    } else {
      const ranks = [...new Set(flow.nodes.map(node => node.rank))].sort((a, b) => a - b);
      const x = rank => margin + ranks.indexOf(rank) * (width + gap);
      const tasks = flow.nodes.filter(node => node.kind === "task"), placedWorkers = new Set();
      let row = margin;
      for (const task of tasks) {
        place(task, x(task.rank), row);
        const workers = flow.edges.filter(edge => edge.from === task.id).map(edge => flow.nodes.find(node => node.id === edge.to))
          .filter(node => node && ["performer", "verification"].includes(node.kind));
        for (const [index, worker] of workers.entries()) { place(worker, x(worker.rank), row + index * (height + rowGap)); placedWorkers.add(worker.id); }
        row += Math.max(1, workers.length) * (height + rowGap);
      }
      for (const rank of ranks) {
        let next = [2, 3].includes(rank) ? row : margin;
        for (const item of flow.nodes.filter(node => node.rank === rank && node.kind !== "task" && !placedWorkers.has(node.id))) {
          place(item, x(rank), next); next += height + rowGap;
        }
      }
      graphWidth = ranks.length * (width + gap) - gap + margin * 2;
      graphHeight = Math.max(160, ...[...located.values()].map(item => item.y + height + margin));
    }
    const svg = svgNode("svg", { width: graphWidth, height: graphHeight, viewBox: "0 0 " + graphWidth + " " + graphHeight,
      role: "group", "aria-label": t("conductorFlow.diagram"), class: "flow-graph", "data-view": request ? "path" : "overview" });
    const marker = svgNode("marker", { id: "conductor-flow-arrow", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto-start-reverse" });
    marker.append(svgNode("path", { d: "M 0 0 L 10 5 L 0 10 z" }));
    const defs = svgNode("defs"); defs.append(marker); svg.append(defs);
    for (const edge of flow ? flow.edges : overviewEdges) {
      const from = located.get(edge.from), to = located.get(edge.to); if (!from || !to) continue;
      const backwards = from.x >= to.x;
      const x1 = backwards ? from.x : from.x + from.width, x2 = backwards ? to.x + to.width : to.x;
      const y1 = from.y + height / 2, y2 = to.y + height / 2, middle = (x1 + x2) / 2;
      let path = `M ${x1} ${y1} C ${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`, labelX = middle, labelY = (y1 + y2) / 2 - 7;
      if (!flow) {
        path = to.x < from.x + from.width ? `M ${from.x + 10} ${from.y + height} V ${y2} H ${to.x}`
          : `M ${x1} ${y1} H ${middle} V ${y2} H ${x2}`;
      } else if (edge.label === "result") {
        const lane = from.y + height + 16;
        path = `M ${x1} ${y1 + 24} H ${x1 - 18} V ${lane} H ${x2 + 24} V ${y2 + 24} H ${x2}`;
        labelX = x1 - 70; labelY = lane - 4;
      } else if (flow && to.x - from.x > width + gap) {
        // Bypass only this path's intermediate nodes, using a local top gutter.
        path = `M ${x1} ${y1} H ${x1 + 20} V 14 H ${x2 - 20} V ${y2} H ${x2}`; labelY = 11;
      }
      const group = svgNode("g", { class: "flow-edge" + (edge.label === "result" ? " flow-return" : ""), "data-status": edge.status || "", "data-edge-id": edge.id || "" });
      group.append(svgNode("path", { d: path, ...(flow ? { "marker-end": "url(#conductor-flow-arrow)" } : {}) }));
      if (flow) group.append(svgNode("text", { x: labelX, y: labelY, "text-anchor": "middle" }, t("conductorFlow.edge." + edge.label)));
      svg.append(group);
    }
    for (const item of displayed) {
      const { x, y, width: nodeWidth, summary } = located.get(item.id);
      const id = item.sourceId || item.id;
      const group = svgNode("g", { transform: `translate(${x} ${y})`, class: "flow-node" + (selected === id ? " flow-node-selected" : ""),
        role: "button", tabindex: 0, "data-node-id": id, "data-kind": item.kind, "data-status": item.status, "data-flow-focus": "graph:" + id,
        "aria-label": [kindText(item), titleText(item), statusText(item), item.detail].filter(Boolean).join(" · "), "aria-pressed": String(selected === id),
        "aria-controls": summary ? viewport.id : detail.id, "aria-expanded": String(!summary && selected === id && detailOpen) });
      group.append(svgNode("title", {}, [titleText(item), item.identity, item.detail].filter(Boolean).join("\n")), svgNode("rect", { width: nodeWidth, height, rx: 4 }));
      group.append(svgNode("text", { x: 12, y: 18, class: "flow-node-kind" }, kindText(item)));
      lines(titleText(item), nodeWidth - 24, 2, "600").forEach((line, index) => group.append(svgNode("text", { x: 12, y: 38 + index * 16, class: "flow-node-title" }, line)));
      const symbol = item.status === "running" ? "◌" : item.status === "completed" ? "✓" : item.status === "failed" ? "!" : item.status === "needs-human-decision" ? "?" : "·";
      group.append(svgNode("text", { x: 12, y: 77, class: "flow-node-state" }, symbol + " " + statusText(item)));
      if (item.attention && item.status !== "needs-human-decision") group.append(svgNode("text", { x: nodeWidth - 14, y: 18, "text-anchor": "end", class: "flow-attention" }, t("conductorFlow.attention")));
      const activity = item.progressKey ? t(item.progressKey) : item.waitReason ? waitText(item.waitReason) : item.detail;
      if (activity) group.append(svgNode("text", { x: 12, y: 96, class: "flow-node-activity" }, lines(activity, nodeWidth - 24, 1)[0]));
      const choose = () => {
        if (summary) { openPath(summary); return; }
        if (selected === id && detailOpen) { closeDetail(); return; }
        selected = id; detailOpen = true; detailBody.scrollTop = 0; paint(); showDetail(); detail.focus({ preventScroll: true });
      };
      group.addEventListener("click", choose);
      group.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choose(); } });
      svg.append(group);
    }
    if (!displayed.length) svg.append(svgNode("text", { x: margin, y: margin + 18 }, t("conductorFlow.noMatches")));
    observed.textContent = sourceError || (from.value && to.value && from.value > to.value ? t("conductorFlow.invalidPeriod") : "");
    viewport.replaceChildren(svg); applyScale(); viewport.scrollLeft = scroll.left; viewport.scrollTop = scroll.top;
    if (focused) [...svg.querySelectorAll("[data-node-id]")].find(element => element.dataset.nodeId === focused)?.focus({ preventScroll: true });
  }
  function waitText(reason) {
    const key = "conductorQueue.wait." + String(reason).split(":")[0], translated = t(key);
    return translated === key ? reason : translated;
  }
  function showDetail() {
    const item = model.nodes.find(item => item.id === selected);
    if (!item) detailOpen = false;
    detail.hidden = !detailOpen;
    if (!detailOpen) return;
    const scroll = detailBody.scrollTop;
    const focused = detail.contains(document.activeElement) ? document.activeElement.dataset.flowFocus : undefined;
    detailHeading.textContent = kindText(item) + " · " + t("conductorFlow.details");
    const title = document.createElement("p"); title.className = "flow-detail-title"; title.textContent = titleText(item);
    const list = document.createElement("dl");
    const field = (label, value, identity = false) => {
      if (value == null || value === "") return;
      const dt = document.createElement("dt"), dd = document.createElement("dd"); dt.textContent = label; dd.textContent = value;
      if (identity) dd.className = "flow-identity"; list.append(dt, dd);
    };
    field(t("conductorFlow.state"), statusText(item));
    if (!["output", "task"].includes(item.kind)) field(t("conductorFlow.activity"), item.progressKey ? t(item.progressKey) : item.detail);
    field(t("conductorFlow.wait"), item.waitReason ? waitText(item.waitReason) : item.status === "waiting-worker" ? t("conductorFlow.status.waiting-worker") : "");
    field(t("conductorFlow.identity"), item.identity, true);
    if (item.agentId && item.agentId !== item.identity) field(t("messageFlow.agent"), item.agentId, true);
    field(t("messageFlow.run"), item.runId, true);
    if (item.updatedAt) {
      const time = new Date(typeof item.updatedAt === "number" ? item.updatedAt * 1000 : item.updatedAt);
      if (Number.isFinite(time.getTime())) field(t("conductorFlow.updated"), time.toLocaleString());
    }
    const links = [];
    if (item.agentId && item.runId) {
      links.push(button(t("logs.tab"), () => vscode.postMessage({ type: "control.logs.open", agentId: item.agentId, runId: item.runId })));
      links.push(button(t("conductorFlow.openChat"), () => vscode.postMessage({ type: "worker.chat.open", agentId: item.agentId, runId: item.runId })));
    } else if (item.workflowId && item.taskId) {
      links.push(button(t("conductorFlow.openChat"), () => vscode.postMessage({ type: "project.task.open", workflowId: item.workflowId, taskId: item.taskId, target: "chat" })));
    }
    detailBody.replaceChildren(title, list); detailBody.scrollTop = scroll;
    actions.replaceChildren(...links); actions.hidden = !links.length;
    if (focused) [...detail.querySelectorAll("[data-flow-focus]")].find(element => element.dataset.flowFocus === focused)?.focus({ preventScroll: true });
  }
  function closeDetail() {
    if (!detailOpen) return;
    detailOpen = false; paint(); showDetail();
    const target = [...viewport.querySelectorAll("[data-node-id]")].find(element => element.dataset.nodeId === selected);
    (target || viewport).focus({ preventScroll: true });
  }
  root.addEventListener("keydown", event => {
    if (event.key === "Escape" && detailOpen && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); closeDetail(); }
  });
  function filterChanged() {
    dates.hidden = period.value !== "custom"; to.min = from.value; from.max = to.value;
    request = ""; selected = undefined; detailOpen = false; scale = 1; paint(); showDetail(); viewport.scrollLeft = viewport.scrollTop = 0;
  }
  for (const element of [status, period, from, to]) element.addEventListener("change", filterChanged);
  search.addEventListener("input", filterChanged);
  return {
    select(selection) {
      const item = model.nodes.find(item => item.chatId === selection.chatId && (!selection.messageId || item.messageId === selection.messageId) && ["request", "report"].includes(item.kind));
      if (!item) return false;
      status.value = "all"; period.value = "all"; search.value = ""; dates.hidden = true;
      overviewScroll = { left: 0, top: 0 };
      request = item.id; selected = item.id; detailOpen = true; scale = 1; paint(); showDetail();
      viewport.scrollLeft = viewport.scrollTop = 0; detail.focus({ preventScroll: true }); return true;
    },
    render(next, error) {
      model = next; sourceError = error || "";
      root.hidden = !model.nodes.length && !sourceError;
      paint(); showDetail(); return root;
    }
  };
};
