/* Readable conductor overview and source-bound request paths. */
globalThis.AgentFactoryConductorFlowGraph = function (host) {
  "use strict";
  const { t, vscode } = host;
  const root = document.createElement("section"); root.className = "conductor-flow";
  const toolbar = document.createElement("div"); toolbar.className = "flow-toolbar";
  const grouping = "conductor";
  let openFilter;
  // Compact filter buttons open the same multi-selection groups without adding header rows.
  function field(key, element, quiet = false) {
    const label = document.createElement("label"), text = document.createElement("span");
    text.className = "flow-field-label" + (quiet ? " flow-field-quiet" : ""); text.textContent = t(key);
    element.setAttribute("aria-label", t(key)); label.append(text, element); return label;
  }
  function filterButtons(key, choices, initial) {
    const field = document.createElement("div"); field.className = "flow-filter-field";
    field.dataset.flowFilterField = key.split(".").pop();
    const toggle = document.createElement("button"); toggle.type = "button"; toggle.className = "maestro-button maestro-filter-toggle flow-filter-toggle";
    toggle.dataset.flowFocus = key + ":toggle"; toggle.setAttribute("aria-haspopup", "dialog"); toggle.setAttribute("aria-expanded", "false");
    const summary = document.createElement("span"); summary.className = "flow-filter-summary";
    const arrow = document.createElement("span"); arrow.textContent = "▾"; arrow.setAttribute("aria-hidden", "true");
    toggle.append(summary, arrow);
    const menu = document.createElement("div"); menu.className = "af-menu flow-filter-popover"; menu.hidden = true;
    menu.id = "flow-filter-" + field.dataset.flowFilterField; menu.setAttribute("role", "dialog"); menu.setAttribute("aria-label", t(key));
    toggle.setAttribute("aria-controls", menu.id);
    const wrapper = document.createElement("div"); wrapper.className = "maestro-scope-switch flow-filter";
    wrapper.dataset.flowFilter = key; wrapper.setAttribute("role", "group"); wrapper.setAttribute("aria-label", t(key));
    let selected = [initial];
    const buttons = new Map();
    function setValues(values) {
      selected = choices.filter(value => (Array.isArray(values) ? values : [values]).includes(value));
      if (!selected.length || selected.includes("all")) selected = ["all"];
      for (const [value, button] of buttons) button.setAttribute("aria-pressed", String(selected.includes(value)));
      summary.textContent = selected.map(value => t(key + "." + value)).join(" · ");
      toggle.setAttribute("aria-label", t(key) + ": " + summary.textContent);
      toggle.title = toggle.getAttribute("aria-label");
    }
    for (const value of choices) {
      const button = document.createElement("button"); button.type = "button"; button.textContent = t(key + "." + value);
      button.dataset.value = value; button.dataset.flowFocus = key + ":" + value;
      wrapper.append(button); buttons.set(value, button);
      button.addEventListener("click", () => {
        setValues(value === "all" ? ["all"] : selected.includes(value) ? selected.filter(item => item !== value) : [...selected.filter(item => item !== "all"), value]);
        filterChanged();
      });
    }
    menu.append(wrapper); field.append(toggle, menu); toolbar.append(field); setValues([initial]);
    const control = {
      field, menu, toggle, get values() { return [...selected]; }, setValues,
      close(restoreFocus = false) {
        menu.hidden = true; toggle.setAttribute("aria-expanded", "false");
        if (openFilter === control) openFilter = undefined;
        if (restoreFocus) toggle.focus({ preventScroll: true });
      },
      position() {
        if (menu.hidden) return;
        const anchor = toggle.getBoundingClientRect(), box = menu.getBoundingClientRect();
        menu.style.left = Math.max(4, Math.min(anchor.left, window.innerWidth - box.width - 4)) + "px";
        menu.style.top = Math.max(4, Math.min(anchor.bottom + 4, window.innerHeight - box.height - 4)) + "px";
      },
      open(focus = false) {
        openFilter?.close(); openFilter = control; menu.hidden = false; toggle.setAttribute("aria-expanded", "true"); control.position();
        if (focus) buttons.get(selected[0]).focus({ preventScroll: true });
      }
    };
    toggle.addEventListener("click", () => menu.hidden ? control.open() : control.close());
    toggle.addEventListener("keydown", event => {
      if (event.key === "ArrowDown") { event.preventDefault(); control.open(true); }
    });
    return control;
  }
  const status = filterButtons("conductorFlow.filter.status", globalThis.AgentFactoryRunStatus.flow.filters, "all");
  const period = filterButtons("conductorFlow.filter.period", ["all", "today", "week", "custom"], "all");
  const questionLimit = document.createElement("input"); questionLimit.type = "number"; questionLimit.min = "1"; questionLimit.step = "1";
  let perSession = Number.isSafeInteger(host.perSession) && host.perSession > 0 ? host.perSession : 5;
  questionLimit.value = String(perSession); questionLimit.dataset.flowFocus = "session-question-limit";
  const limitField = field("conductorFlow.filter.perSession", questionLimit); limitField.className = "flow-question-limit";
  const sessionLimit = document.createElement("input"); sessionLimit.type = "number"; sessionLimit.min = "1"; sessionLimit.step = "1";
  let sessionCount = Number.isSafeInteger(host.sessionCount) && host.sessionCount > 0 ? host.sessionCount : 5;
  sessionLimit.value = String(sessionCount); sessionLimit.dataset.flowFocus = "owner-session-limit";
  const sessionField = field("conductorFlow.filter.sessionCount", sessionLimit); sessionField.className = "flow-question-limit";
  toolbar.append(limitField, sessionField);
  const dates = document.createElement("span"); dates.className = "flow-dates"; dates.hidden = true;
  const from = document.createElement("input"), to = document.createElement("input"); from.type = to.type = "date";
  dates.append(field("conductorFlow.filter.from", from), field("conductorFlow.filter.to", to)); period.menu.append(dates);
  document.addEventListener("pointerdown", event => {
    if (openFilter && !openFilter.field.contains(event.target)) openFilter.close();
  });
  document.addEventListener("focusin", event => {
    if (openFilter && !openFilter.field.contains(event.target)) openFilter.close();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && openFilter) { event.preventDefault(); event.stopPropagation(); openFilter.close(true); }
  });
  window.addEventListener("resize", () => openFilter?.position());
  const search = document.createElement("input"); search.type = "search"; search.dataset.flowFocus = "graph-search"; search.placeholder = t("conductorFlow.filter.search");
  const searchField = field("conductorFlow.filter.search", search, true); searchField.className = "flow-search maestro-search";
  const searchIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg"); searchIcon.setAttribute("viewBox", "0 0 16 16"); searchIcon.setAttribute("aria-hidden", "true");
  const searchPath = document.createElementNS("http://www.w3.org/2000/svg", "path"); searchPath.setAttribute("d", "M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM10.5 10.5L14 14");
  searchIcon.append(searchPath); searchField.prepend(searchIcon); toolbar.append(searchField);
  // The work tab keeps only the per-session query count (Human request 2026-11-08, message 065af401).
  if (host.openDetail) for (const element of [status.field, period.field, searchField]) element.remove();
  // The way back sits in its own bar above the diagram, so a narrow, scrolling toolbar can never hide it.
  const pathbar = document.createElement("div"); pathbar.className = "flow-pathbar"; pathbar.hidden = true;
  const back = button(t("conductorFlow.back"), () => {
    const origin = leavePath(); paint(); showDetail(); restoreOrigin(origin);
  });
  back.setAttribute("aria-label", t("conductorFlow.backLabel")); back.title = t("conductorFlow.backLabel");
  // A tracked request's path names who acts next and why, with the controls the chat's request list offers.
  const requestBar = document.createElement("div"); requestBar.className = "flow-request-bar"; requestBar.hidden = true;
  pathbar.append(back, requestBar);
  const observed = document.createElement("span"); observed.className = "flow-observed"; observed.setAttribute("role", "status");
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
  detail.append(detailHeader, detailBody, actions); stage.append(viewport, detail); root.append(toolbar, observed, pathbar, stage);
  let model = { nodes: [], edges: [] }, selected, detailOpen = false, request = "", sourceError = "";
  let graphWidth = 1, graphHeight = 1, overviewWidth = 0, origin;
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
  const displayStatus = globalThis.AgentFactoryConductorFlowStatus;
  const SYMBOLS = { running: "◌", completed: "✓", failed: "!", waiting: "◔", input: "?" };
  function stateOf(item) {
    // A helper run reads its state from the shared adapter (shared/components/state-mark.js runState, helper screens H1/H9), the same
    // reading the work tree and the chat's helper column show.
    if (item.runState) return { label: t(item.runState.labelKey), tone: item.runState.tone, kind: item.runState.kind, symbol: SYMBOLS[item.runState.tone] || "·" };
    const stage = item.tracked?.stage || item.recordedStatus || item.status;
    if (stage === "needs-human-decision" || item.tracked?.next === "user" && ["interviewing", "planning"].includes(stage)) {
      return { label: t("conductorFlow.phase.input"), tone: "input", symbol: "?" };
    }
    if (stage === "result-check") return { label: t("conductorFlow.phase.delivered"), tone: "completed", symbol: "✓" };
    if (stage === "not-started") return { label: t("conductorFlow.phase.queued"), tone: "waiting", symbol: "◔" };
    if (stage === "waiting-internal" && item.tracked?.next === "conductor") return { label: t("conductorFlow.phase.report"), tone: "waiting", symbol: "◔" };
    if (["waiting-internal", "waiting-worker"].includes(stage)) return { label: t("conductorFlow.phase.performers"), tone: "running", symbol: "◌" };
    const tone = displayStatus(item);
    return { label: t("conductorFlow.status." + tone), tone, symbol: SYMBOLS[tone] || "·" };
  }
  const statusText = item => stateOf(item).label;
  const symbolOf = item => stateOf(item).symbol;
  const sessionIdentity = item => item.kind === "conductor" ? item.agentId || item.identity : item.title || item.identity || item.id;
  const sessionTitle = item => item.kind === "domain" ? [sessionIdentity(item), t("work.domainCount", item.workCount || 0)].join(" · ") : [t("conductorFlow.conductorName"), sessionIdentity(item)].filter(Boolean).join(" · ");
  // Folded session headers, by header identity (display state only).
  const collapsed = new Set(Array.isArray(host.saved) ? host.saved.filter(id => typeof id === "string") : []);
  const expandedDomains = new Set();
  function foldControl(item, box) {
    const label = t(item.folded ? "conductorFlow.unfold" : "conductorFlow.fold", sessionTitle(item.session));
    const control = svgNode("g", { transform: `translate(${box.x} ${box.y})`, class: "flow-node flow-fold", role: "button", tabindex: 0,
      // Not a [data-node-id] card: card lookups, first-card focus and path navigation stay limited to the diagram's cards.
      "data-fold-id": item.target, "data-kind": item.kind, "data-folded": String(item.folded), "aria-expanded": String(!item.folded), "aria-label": label });
    control.append(svgNode("title", {}, label), svgNode("rect", { width: box.width, height: box.height, rx: 4 }),
      svgNode("text", { x: box.width / 2, y: box.height / 2 + 4, "text-anchor": "middle", class: "flow-fold-mark" }, item.folded ? "▸" : "▾"));
    const toggle = () => {
      if (item.folded) { collapsed.delete(item.target); expandedDomains.add(item.target); } else { collapsed.add(item.target); expandedDomains.delete(item.target); }
      host.persist?.([...collapsed]); paint();
    };
    control.addEventListener("click", toggle);
    control.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(); } });
    return control;
  }
  /** How a question was distributed, from recorded tasks and runs only; a missing record is said, never guessed. */
  function distribution(item) {
    const tasks = item.nodes.filter(node => node.kind === "task");
    if (tasks.length) {
      const performers = new Set(item.nodes.filter(node => ["performer", "verification"].includes(node.kind)).map(node => node.agentId || node.identity));
      return t("conductorFlow.distribution.delegated", tasks.length, performers.size);
    }
    if (!item.owners.length || item.owners.every(owner => owner.kind === "router")) return t("conductorFlow.distribution.unrouted");
    const root = item.root, status = root.tracked ? root.tracked.stage : root.status;
    if (!root.runId) return root.tracked?.reason === "no-run-recorded" ? t("conductorFlow.distribution.noRun")
      : ["unknown", "unconfirmed"].includes(status) ? t("conductorFlow.distribution.noEvidence") : t("conductorFlow.distribution.assigned");
    if (["unknown", "unconfirmed"].includes(status)) return t("conductorFlow.distribution.noEvidence");
    if (["running", "interviewing", "planning"].includes(status)) return t("conductorFlow.distribution.working");
    if (globalThis.AgentFactoryRunStatus.unsuccessful.includes(status)) return t("conductorFlow.distribution.none");
    return t("conductorFlow.distribution.direct");
  }
  const stageText = item => symbolOf(item) + " " + statusText(item) + (item.tracked?.stalled ? " · " + t("requests.stalled") : "");
  const oneLine = value => String(value || "").replace(/\s+/g, " ").trim();
  // Navigation and the Human's confirmation only: answering shows the question in the chat, where the Human writes the answer.
  function requestActions(tracked) {
    const controls = [];
    if (tracked.decision && ["needs-human-decision", "interviewing", "planning"].includes(tracked.stage) && tracked.next === "user") {
      const answer = button(t("requests.action.answer"), () => vscode.postMessage({ type: "requests.reveal", chatId: tracked.chatId, messageId: tracked.messageId,
        runIds: [tracked.decision.runId], focus: "decision" }));
      answer.classList.add("flow-primary"); controls.push(answer);
    }
    if (tracked.stage === "result-check" || (["interviewing", "planning"].includes(tracked.stage) && tracked.next === "user")) {
      const confirm = button(t(tracked.stage === "result-check" ? "requests.action.acknowledge" : "requests.action.close"), event => {
        event.currentTarget.disabled = true; vscode.postMessage({ type: "requests.acknowledge", chatId: tracked.chatId, messageId: tracked.messageId });
      });
      confirm.dataset.requestAction = "acknowledge"; controls.push(confirm);
    }
    controls.push(button(t("requests.action.chat"), () => vscode.postMessage({ type: "requests.reveal", chatId: tracked.chatId, messageId: tracked.messageId,
      runIds: tracked.runs.filter(run => ["conductor", "report"].includes(run.kind)).map(run => run.runId) })));
    return controls;
  }
  function paintRequests(flow) {
    const tracked = flow?.root.tracked;
    requestBar.hidden = !tracked;
    if (!tracked) { requestBar.replaceChildren(); return; }
    const focused = requestBar.contains(document.activeElement) ? document.activeElement.dataset.flowFocus : undefined;
    const info = document.createElement("span"); info.className = "flow-request-info";
    const state = document.createElement("span"); state.className = "flow-request-stage"; state.dataset.stage = displayStatus(flow.root); state.textContent = stageText(flow.root);
    // Who acts next and why, then the question or failure and the latest correction, like a chat request row.
    const parts = [t("requests.next." + tracked.next), t("requests.reason." + tracked.reason)];
    if (tracked.detail && globalThis.AgentFactoryRunStatus.flow.detailStages.includes(tracked.stage)) parts.push(oneLine(tracked.detail).slice(0, 240));
    const correction = tracked.corrections?.at(-1);
    if (correction) parts.push(t(correction.kind === "answer" ? "requests.answer" : "requests.correction", oneLine(correction.text)));
    info.append(state, " " + parts.join(" · ")); info.title = info.textContent;
    requestBar.replaceChildren(info, ...requestActions(tracked));
    if (focused) [...requestBar.querySelectorAll("[data-flow-focus]")].find(element => element.dataset.flowFocus === focused)?.focus({ preventScroll: true });
  }
  const kindText = item => t("conductorFlow.kind." + item.kind);
  const titleText = item => item.titleKey ? t(item.titleKey) : item.chatTitle && item.kind === "conductor" ? item.chatTitle : item.title;
  new ResizeObserver(() => { if (!request && overviewWidth !== viewport.clientWidth) paint(); }).observe(viewport);
  const measuring = document.createElement("canvas").getContext("2d");
  function measure(value, weight = "400") {
    measuring.font = weight + " 13px " + getComputedStyle(root).fontFamily; return measuring.measureText(value).width;
  }
  function lines(value, width, max = 2, weight = "400") {
    const context = measuring; context.font = weight + " 13px " + getComputedStyle(root).fontFamily;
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
  let visibleSessionIds, sessionLimitState, owners = [];
  let showHidden = false;
  // The work tab lists every query of each session, reviewed or not; only the count limits it.
  function filters() { return host.openDetail ? { perSession, sessionCount, showHidden, grouping } : { status: status.values, period: period.values, from: from.value, to: to.value, search: search.value, perSession, sessionCount, showHidden, grouping }; }
  // The list state a path was entered from: back restores it instead of resetting it.
  function snapshot(focusId) {
    return { focusId, scroll: { left: viewport.scrollLeft, top: viewport.scrollTop },
      filters: filters() };
  }
  function leavePath() {
    const saved = origin; origin = undefined;
    request = ""; selected = undefined; detailOpen = false;
    if (saved) {
      status.setValues(saved.filters.status); period.setValues(saved.filters.period);
      ({ from: from.value, to: to.value, search: search.value } = saved.filters);
      perSession = saved.filters.perSession; questionLimit.value = String(perSession);
      sessionCount = saved.filters.sessionCount; sessionLimit.value = String(sessionCount);
      dates.hidden = !period.values.includes("custom");
    }
    return saved;
  }
  function restoreOrigin(saved) {
    const cards = [...viewport.querySelectorAll("[data-node-id]")];
    viewport.scrollLeft = saved?.scroll.left ?? 0; viewport.scrollTop = saved?.scroll.top ?? 0;
    // A card that no longer matches falls back to the first card in view, then the first card, then the diagram itself.
    const box = viewport.getBoundingClientRect();
    const inView = cards.find(card => { const r = card.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; });
    (cards.find(card => card.dataset.nodeId === saved?.focusId) || inView || cards[0] || viewport).focus({ preventScroll: true });
  }
  function openPath(flow) {
    origin = snapshot(flow.root.id);
    request = flow.id; selected = undefined; detailOpen = false; paint(); showDetail(); viewport.scrollLeft = viewport.scrollTop = 0;
    viewport.querySelector("[data-node-id]")?.focus({ preventScroll: true });
  }
  const workList = host.openDetail && globalThis.AgentFactoryWorkList({ t, stateOf, vscode, openDetail: host.openDetail, teamRooms: host.teamRooms,
    isFolded(id, empty) { return collapsed.has(id) || grouping === "domain" && empty && !expandedDomains.has(id); },
    toggleGroup(id, folded) { if (folded) { collapsed.delete(id); expandedDomains.add(id); } else { collapsed.add(id); expandedDomains.delete(id); } host.persist?.([...collapsed]); paint(); }
  });
  // The work tab shows each conductor chat's owners' room; it repaints when a watched room changes.
  if (workList) host.teamRooms?.subscribe?.(() => paint());
  function paint() {
    if (workList) {
      overviewWidth = viewport.clientWidth;
      const view = globalThis.AgentFactoryConductorFlowView(model, filters());
      if (workList.element.parentElement !== viewport) viewport.replaceChildren(workList.element);
      workList.render(view, { grouping, perSession, sessionCount, visibleSessionIds, selected, owners, sessionLimit: sessionLimitState, modelAliases: model.modelAliases });
      observed.textContent = sourceError || (from.value && to.value && from.value > to.value ? t("conductorFlow.invalidPeriod") : "");
      return;
    }
    // Refreshing observations must not restart the same run's dot or row activity.
    const motion = new Map();
    for (const row of viewport.querySelectorAll("[data-motion-key]")) {
      motion.set(row.dataset.motionKey, new Map(row.getAnimations({ subtree: true }).map(animation =>
        [animation.animationName, { time: animation.currentTime, at: document.timeline.currentTime, running: animation.playState === "running" }])));
    }
    const scroll = { left: viewport.scrollLeft, top: viewport.scrollTop };
    const focused = viewport.querySelector("[data-node-id]:focus")?.dataset.nodeId, focusedFold = viewport.querySelector("[data-fold-id]:focus")?.dataset.foldId;
    overviewWidth = viewport.clientWidth;
    const view = globalThis.AgentFactoryConductorFlowView(model, filters());
    const flow = view.flows.find(item => item.id === request);
    // A path whose request vanished returns to the list the same way as the back button.
    if (request && !flow) { const vanished = leavePath(); queueMicrotask(() => { if (!request) restoreOrigin(vanished); }); }
    pathbar.hidden = !request; paintRequests(flow);
    const located = new Map(), displayed = [], overviewEdges = [], overviewRows = [];
    let overviewColumns;
    // The overview lists every request, so its cards are compact; path views keep roomy cards.
    const compact = !flow;
    // A request and its first performer share one line; additional performers follow beneath that request.
    // Narrow screens stack the two cells, preserving readable titles and complete, scrollable identities.
    const overviewWide = Math.max(320, viewport.clientWidth) >= 700;
    const width = 218, height = 76, rowGap = compact ? 2 : 24, margin = compact ? 8 : 24, gap = compact ? 40 : 72;
    const place = (item, x, y, nodeWidth = width, summary) => {
      const cardTall = compact ? 22 : height;
      displayed.push(item); located.set(item.id, { x, y, width: nodeWidth, height: cardTall, summary });
      return cardTall;
    };
    if (!flow) {
      // Keep recorded ownership and every execution attempt, without repeating the task title in another overview row.
      graphWidth = Math.max(320, viewport.clientWidth); let top = margin + (overviewWide ? 18 : 0);
      // Each session header has its own fold control at its left; folding hides only that session's question and task
      // rows. The choice is kept by session for data updates and filter changes; counts are computed regardless.
      const toggleWidth = 20, headerX = margin + toggleWidth + 4, questionX = headerX + 16;
      const available = graphWidth - questionX - margin;
      const performerWidth = Math.min(380, available * 0.47), requestWidth = available - performerWidth - 24;
      if (overviewWide) overviewColumns = { request: questionX + 10, performer: questionX + requestWidth + 34, state: graphWidth - margin - 10 };
      for (const group of view.groups.slice(0, sessionCount)) {
        const tasksOf = item => item.nodes.filter(node => node.kind === "task");
        const questions = group.flows.filter(item => item.root.kind === "request").length;
        const delegated = new Set(group.flows.flatMap(item => tasksOf(item).map(node => node.id))).size;
        const header = group.owner ? { ...group.owner, workCount: group.flows.length, sessionHeader: true, detail: t("conductorFlow.sessionCounts", questions, delegated) } : undefined;
        let row = top;
        const folded = header ? collapsed.has(header.id) || header.kind === "domain" && !group.flows.length && !expandedDomains.has(header.id) : false;
        if (header) {
          const headerHeight = place(header, headerX, top, graphWidth - headerX - margin);
          const toggle = { id: "fold:" + header.id, kind: "session-toggle", target: header.id, folded, session: header };
          displayed.push(toggle); located.set(toggle.id, { x: margin, y: top, width: toggleWidth, height: headerHeight });
          row += headerHeight + rowGap;
        }
        if (folded) { top = row + 4; continue; }
        // Limit only the overview, independently per session, after the other filters. Paths and recorded data stay complete.
        const recent = [...group.flows.filter(flow => flow.root.kind !== "domain").sort((a, b) => (b.updatedAt ?? -Infinity) - (a.updatedAt ?? -Infinity)).slice(0, perSession), ...group.flows.filter(flow => flow.root.kind === "domain")];
        // Keep the existing attention order among the selected recent requests.
        const first = status => ["not-started", "interviewing", "planning"].includes(status) ? 0 : status === "needs-human-decision" ? 1 : status === "failed" ? 2 : 3;
        for (const item of recent.sort((a, b) => first(a.root.status) - first(b.root.status))) {
          const tracked = item.root.tracked;
          // Full reasons stay in the tooltip and selected path; the overview names the request and the performer.
          const workers = item.nodes.filter(node => ["performer", "verification"].includes(node.kind)).sort((a, b) => (a.order ?? -1) - (b.order ?? -1));
          const taskCount = tasksOf(item).length, runCount = workers.length;
          const summary = { ...item.root, ...(item.root.relationship === "unconfirmed" ? { title: t("work.unlinked") } : {}), status: item.status, detail: (tracked
            ? [t("requests.next." + tracked.next), t("requests.reason." + tracked.reason), taskCount || runCount ? t("conductorFlow.pathCount", taskCount, runCount) : distribution(item)]
            : [distribution(item)]).join(" · ") };
          // A rare multi-owner request is drawn once under each recorded owner, with unique DOM identities.
          const origin = grouping === "domain" ? item.owners.map(owner => owner.agentId || owner.identity).filter(Boolean).join(", ") : "";
          const placed = { ...summary, ...(origin ? { origin, detail: [summary.detail, t("work.requestedBy", origin)].filter(Boolean).join(" · ") } : {}), id: item.root.id + (grouping === "domain" || item.owners.length > 1 ? "@" + (group.owner?.id || "") : ""), sourceId: item.root.id, hasPerformers: workers.length > 0,
            recordedStatus: item.root.status, titleWidth: overviewWide ? requestWidth : available,
            performerPlaceholder: overviewWide && !workers.length ? requestWidth + 34 : undefined };
          const paired = overviewWide && workers.length > 0;
          const firstRow = row;
          row += place(placed, questionX, row, paired ? requestWidth : available, item) + rowGap;
          if (header) overviewEdges.push({ from: header.id, to: placed.id });
          for (const [index, worker] of workers.entries()) {
            const link = { ...worker, id: "performer-link:" + placed.id + ":" + worker.id, sourceId: worker.id, performerLink: true, parentRequestId: item.root.id };
            const x = paired ? questionX + requestWidth + 24 : questionX + 16;
            const y = paired ? firstRow + index * (22 + rowGap) : row;
            const tall = place(link, x, y, graphWidth - x - margin);
            row = Math.max(row, y + tall + rowGap);
            overviewEdges.push({ from: placed.id, to: link.id, performer: true });
          }
          overviewRows.push({ x: questionX, y: firstRow, width: available, height: row - firstRow - rowGap });
        }
        top = row + 4;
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
    if (overviewColumns) {
      const columns = svgNode("g", { class: "flow-column-headings", "aria-hidden": "true" });
      for (const [column, key] of [["request", "conductorFlow.kind.request"], ["performer", "conductorFlow.kind.performer"], ["state", "conductorFlow.state"]]) {
        columns.append(svgNode("text", { x: overviewColumns[column], y: margin + 10, ...(column === "state" ? { "text-anchor": "end" } : {}) }, t(key)));
      }
      svg.append(columns);
    }
    for (const row of overviewRows) svg.append(svgNode("line", { x1: row.x, x2: row.x + row.width, y1: row.y + row.height + 1, y2: row.y + row.height + 1, class: "flow-row-divider" }));
    for (const edge of flow ? flow.edges : overviewEdges) {
      const from = located.get(edge.from), to = located.get(edge.to); if (!from || !to) continue;
      const backwards = from.x >= to.x;
      const x1 = backwards ? from.x : from.x + from.width, x2 = backwards ? to.x + to.width : to.x;
      const y1 = from.y + from.height / 2, y2 = to.y + to.height / 2, middle = (x1 + x2) / 2;
      let path = `M ${x1} ${y1} C ${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`, labelX = middle, labelY = (y1 + y2) / 2 - 7;
      if (!flow) {
        path = to.x < from.x + from.width ? `M ${from.x + 10} ${from.y + from.height} V ${y2} H ${to.x}`
          : `M ${x1} ${y1} H ${middle} V ${y2} H ${x2}`;
      } else if (edge.label === "result") {
        const lane = from.y + height + 16;
        path = `M ${x1} ${y1 + 24} H ${x1 - 18} V ${lane} H ${x2 + 24} V ${y2 + 24} H ${x2}`;
        labelX = x1 - 70; labelY = lane - 4;
      } else if (flow && to.x - from.x > width + gap) {
        // Bypass only this path's intermediate nodes, using a local top gutter.
        path = `M ${x1} ${y1} H ${x1 + 20} V 14 H ${x2 - 20} V ${y2} H ${x2}`; labelY = 11;
      }
      const group = svgNode("g", { class: "flow-edge" + (edge.label === "result" ? " flow-return" : "") + (edge.performer ? " flow-edge-performer" : ""), "data-status": edge.status || "", "data-edge-id": edge.id || "" });
      group.append(svgNode("path", { d: path, ...(flow || edge.performer ? { "marker-end": "url(#conductor-flow-arrow)" } : {}) }));
      if (flow) group.append(svgNode("text", { x: labelX, y: labelY, "text-anchor": "middle" }, t("conductorFlow.edge." + edge.label)));
      svg.append(group);
    }
    for (const item of displayed) {
      if (item.kind === "session-toggle") { svg.append(foldControl(item, located.get(item.id))); continue; }
      const { x, y, width: nodeWidth, height: nodeHeight, summary } = located.get(item.id);
      const id = item.sourceId || item.id;
      const isSelected = selected === id || Boolean(item.sourceId && selected === item.sourceId);
      const group = svgNode("g", { transform: `translate(${x} ${y})`, class: "flow-node" + (item.sessionHeader ? " flow-session-header" : "") + (isSelected ? " flow-node-selected" : ""),
        role: "button", tabindex: 0, "data-node-id": id, "data-kind": item.kind, "data-status": displayStatus(item), "data-flow-focus": "graph:" + id,
        "data-state-tone": stateOf(item).tone, ...(item.domainId ? { "data-domain-id": item.domainId } : {}),
        ...(item.performerLink ? { "data-performer-link": "true", "data-parent-request": item.parentRequestId } : {}),
        ...(item.hasPerformers ? { "data-has-performers": "true" } : {}),
        "aria-label": item.sessionHeader ? sessionTitle(item) : [kindText(item), titleText(item), ...(item.performerLink ? [item.agentId || item.identity, item.runId] : []), item.kind === "domain" ? "" : statusText(item), item.detail, item.activity].filter(Boolean).join(" · "), "aria-pressed": String(isSelected),
        "aria-controls": host.openDetail ? "work-detail" : summary ? viewport.id : detail.id, "aria-expanded": String(host.openDetail ? selected === id : !summary && selected === id && detailOpen) });
      group.append(svgNode("title", {}, item.sessionHeader ? sessionTitle(item) : [...new Set([titleText(item), item.identity, item.detail, item.activity].filter(Boolean))].join("\n")), svgNode("rect", { width: nodeWidth, height: nodeHeight, rx: 4 }));
      if (displayStatus(item) === "running" && !item.sessionHeader) {
        group.dataset.motionKey = JSON.stringify([id, item.agentId, item.runId, compact]);
        const layer = svgNode("foreignObject", { width: nodeWidth, height: nodeHeight, class: "flow-node-motion", "aria-hidden": "true" });
        const surface = document.createElement("div"); surface.className = "flow-row-motion";
        layer.append(surface); group.append(layer);
      }
      const stateText = stageText(item);
      const stateLabel = statusText(item) + (item.tracked?.stalled ? " · " + t("requests.stalled") : "");
      const running = displayStatus(item) === "running";
      const stateWidth = running ? 13 + measure(stateLabel, "600") : measure(stateText, "600");
      const activity = item.progressKey ? t(item.progressKey) : item.waitReason ? waitText(item.waitReason) : item.detail;
      const attention = item.attention && item.status !== "needs-human-decision" ? t("conductorFlow.attention") : "";
      const text = (value, x, y, className, anchor) => group.append(svgNode("text", { x, y, class: className, ...(anchor ? { "text-anchor": anchor } : {}) }, value));
      const state = (x, y) => {
        group.append(svgNode("rect", { x: x - 5, y: y - 12, width: stateWidth + 10, height: 18, rx: 9, class: "flow-state-badge", "aria-hidden": "true" }));
        if (running) group.append(svgNode("circle", { cx: x + 3.5, cy: y - 4, r: 3.5, class: "flow-node-state-dot", "aria-hidden": "true" }));
        text(running ? stateLabel : stateText, running ? x + 13 : x, y, "flow-node-state");
      };
      const trailing = (value, y, room) => { if (value && room > 30) text(lines(value, room * 13 / 11, 1)[0], nodeWidth - 10, y, "flow-node-activity", "end"); };
      if (item.performerLink) {
        const label = kindText(item), offset = 10 + measure(label, "600") + 10;
        text(label, 10, 15, "flow-node-title");
        const area = svgNode("foreignObject", { x: offset, y: 1, width: Math.max(1, nodeWidth - offset - stateWidth - 24), height: 20 });
        const identity = document.createElement("div"); identity.className = "flow-session-id";
        identity.textContent = item.agentId || item.identity; identity.title = [identity.textContent, item.runId].filter(Boolean).join(" · "); identity.tabIndex = 0;
        identity.addEventListener("click", event => { if (!host.openDetail || !window.getSelection()?.isCollapsed) event.stopPropagation(); });
        identity.addEventListener("keydown", event => { if (!host.openDetail) event.stopPropagation(); });
        area.append(identity); group.append(area);
        state(nodeWidth - stateWidth - 10, 15);
      } else if (item.sessionHeader) {
        group.append(svgNode("line", { x1: 2, x2: 2, y1: 4, y2: nodeHeight - 4, class: "flow-session-accent", "aria-hidden": "true" }));
        // Preserve the complete recorded ID; only its own area scrolls on narrow screens.
        const kindLabel = t(item.kind === "domain" ? "conductorFlow.kind.domain" : "conductorFlow.conductorName");
        text(kindLabel, 10, 15, "flow-node-title");
        const identity = sessionIdentity(item);
        if (identity) {
          const offset = 10 + measure(kindLabel, "600") + 12;
          const area = svgNode("foreignObject", { x: offset, y: 1, width: Math.max(1, nodeWidth - offset - 10), height: 20 });
          const value = document.createElement("div"); value.className = "flow-session-id"; value.textContent = item.kind === "domain" ? sessionTitle(item) : identity; value.title = value.textContent; value.tabIndex = 0;
          // Selecting or scrolling an ID must not open the header's detail panel.
          if (item.kind === "domain") {
            value.removeAttribute("tabindex");
            value.addEventListener("click", event => { if (!window.getSelection()?.isCollapsed) event.stopPropagation(); });
          } else {
            value.addEventListener("click", event => event.stopPropagation());
            value.addEventListener("keydown", event => event.stopPropagation());
          }
          area.append(value); group.append(area);
        }
      } else if (compact) {
        // One title and one state. A delegated request uses its linked performers' states instead of repeating them.
        // A decision or failed request still needs attention even when its performer has finished.
        const showState = item.kind !== "domain" && (!item.hasPerformers || item.tracked?.next === "user" || globalThis.AgentFactoryRunStatus.flow.stateShown.includes(item.status));
        const titleWidth = Math.min(item.titleWidth || nodeWidth, nodeWidth - (showState ? stateWidth + 12 : 0));
        const originWidth = item.origin ? Math.min(160, Math.max(0, titleWidth - 100) * .4) : 0;
        text(lines(titleText(item), Math.max(40, titleWidth - 20 - originWidth), 1, "600")[0], 10, 15, "flow-node-title");
        if (originWidth) text(lines(item.origin, originWidth, 1)[0], titleWidth - 10, 15, "flow-node-activity", "end");
        if (item.performerPlaceholder != null) text("—", item.performerPlaceholder, 15, "flow-performer-placeholder");
        if (showState) state(nodeWidth - stateWidth - 10, 15);
      } else {
        text(kindText(item), 12, 15, "flow-node-kind");
        if (attention) text(attention, nodeWidth - 12, 15, "flow-attention", "end");
        lines(titleText(item), nodeWidth - 24, 2, "600").forEach((line, index) => text(line, 12, 33 + index * 16, "flow-node-title"));
        state(12, 68);
        trailing(activity, 68, nodeWidth - 32 - stateWidth);
      }
      const choose = () => {
        if (host.openDetail) { selected = item.sourceId || id; paint(); host.openDetail(model.nodes.find(node => node.id === item.sourceId) || item); return; }
        if (summary) { openPath(summary); return; }
        if (selected === id && detailOpen) { closeDetail(); return; }
        selected = id; detailOpen = true; detailBody.scrollTop = 0; paint(); showDetail(); detail.focus({ preventScroll: true });
      };
      group.addEventListener("click", choose);
      group.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choose(); }
        else if (host.openDetail && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
          const cards = [...svg.querySelectorAll("[data-node-id]")], index = cards.indexOf(group);
          const next = event.key === "Home" ? 0 : event.key === "End" ? cards.length - 1 : Math.max(0, Math.min(cards.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
          event.preventDefault(); cards[next]?.focus({ preventScroll: true }); cards[next]?.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      });
      svg.append(group);
    }
    if (!displayed.length) svg.append(svgNode("text", { x: margin, y: margin + 18 }, t("conductorFlow.noMatches")));
    observed.textContent = sourceError || (from.value && to.value && from.value > to.value ? t("conductorFlow.invalidPeriod") : "");
    viewport.replaceChildren(svg); viewport.scrollLeft = scroll.left; viewport.scrollTop = scroll.top;
    for (const row of svg.querySelectorAll("[data-motion-key]")) {
      const previous = motion.get(row.dataset.motionKey);
      if (!previous) continue;
      for (const animation of row.getAnimations({ subtree: true })) {
        const saved = previous.get(animation.animationName);
        if (saved && typeof saved.time === "number") {
          animation.currentTime = saved.time + (saved.running ? document.timeline.currentTime - saved.at : 0);
        }
      }
    }
    if (focused) [...svg.querySelectorAll("[data-node-id]")].find(element => element.dataset.nodeId === focused)?.focus({ preventScroll: true });
    if (focusedFold) [...svg.querySelectorAll("[data-fold-id]")].find(element => element.dataset.foldId === focusedFold)?.focus({ preventScroll: true });
  }
  function waitText(reason) {
    const key = "conductorQueue.wait." + String(reason).split(":")[0], translated = t(key);
    return translated === key ? reason : translated;
  }
  function showDetail() {
    const item = model.nodes.find(item => item.id === selected);
    if (!item) detailOpen = false;
    if (detail.hidden !== !detailOpen) detail.hidden = !detailOpen;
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
    if (item.tracked) {
      // The request ledger shared with the chat: who acts next and why, the original text and its latest correction.
      field(t("conductorFlow.next"), t("requests.next." + item.tracked.next));
      field(t("conductorFlow.reason"), t("requests.reason." + item.tracked.reason) + (item.tracked.detail ? "\n" + item.tracked.detail : ""));
      field(t("conductorFlow.original"), item.tracked.text);
      field(t("conductorFlow.correction"), item.tracked.corrections.at(-1)?.text);
    }
    if (!["output", "task"].includes(item.kind)) field(t("conductorFlow.activity"), [...new Set([item.progressKey ? t(item.progressKey) : item.detail, item.activity].filter(Boolean))].join("\n"));
    field(t("conductorFlow.wait"), item.waitReason ? waitText(item.waitReason) : item.status === "waiting-worker" ? t("conductorFlow.status.waiting-worker") : "");
    field(t("conductorFlow.identity"), item.identity, true);
    if (item.agentId && item.agentId !== item.identity) field(t("messageFlow.agent"), item.agentId, true);
    field(t("messageFlow.run"), item.runId, true);
    if (item.updatedAt) {
      const time = new Date(typeof item.updatedAt === "number" ? item.updatedAt * 1000 : item.updatedAt);
      if (Number.isFinite(time.getTime())) field(t("conductorFlow.updated"), time.toLocaleString());
    }
    const links = [];
    if (item.tracked) links.push(...requestActions(item.tracked));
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
    dates.hidden = !period.values.includes("custom"); to.min = from.value; from.max = to.value;
    openFilter?.position();
    origin = undefined; request = ""; selected = undefined; detailOpen = false; paint(); showDetail(); viewport.scrollLeft = viewport.scrollTop = 0;
  }
  for (const element of [from, to]) element.addEventListener("change", filterChanged);
  search.addEventListener("input", filterChanged);
  questionLimit.addEventListener("input", () => {
    if (!questionLimit.validity.valid || !Number.isSafeInteger(questionLimit.valueAsNumber) || questionLimit.valueAsNumber < 1) return;
    perSession = questionLimit.valueAsNumber; host.persistPerSession?.(perSession); filterChanged();
  });
  sessionLimit.addEventListener("input", () => {
    if (!sessionLimit.validity.valid || !Number.isSafeInteger(sessionLimit.valueAsNumber) || sessionLimit.valueAsNumber < 1) return;
    sessionCount = sessionLimit.valueAsNumber; host.persistSessionCount?.(sessionCount); filterChanged();
  });
  sessionLimit.addEventListener("blur", () => { sessionLimit.value = String(sessionCount); });
  questionLimit.addEventListener("blur", () => { questionLimit.value = String(perSession); });
  return {
    setSessionDisplay(value) {
      if (!Number.isSafeInteger(value.count) || value.count < 1 || !Array.isArray(value.agentIds)) return;
      sessionCount = value.count; sessionLimit.value = String(sessionCount); visibleSessionIds = value.agentIds;
      // "+ 새 담당자" adds no owner once the plugin refuses another (`canAddOwner`, the project's owner limit; Human
      // 2026-11-14, message 32f4b0f5). The window shows the verdict; it does not count owners itself (unit E9).
      sessionLimitState = typeof value.canAdd === "boolean" ? { count: value.count, full: !value.canAdd } : undefined;
    },
    /** Each open conductor chat's primary session, called owners and reservations, for the owner window. */
    setOwners(value) { owners = Array.isArray(value) ? value : []; paint(); },
    setShowHidden(value) { showHidden = Boolean(value); paint(); },
    /** The filters; the control center shows them in its header tool area. */
    toolbar,
    restoreCollapsed(ids) {
      if (!Array.isArray(ids)) return;
      collapsed.clear();
      for (const id of ids) if (typeof id === "string") collapsed.add(id);
      paint();
    },
    select(selection) {
      const item = model.nodes.find(item => item.chatId === selection.chatId && (!selection.messageId || item.messageId === selection.messageId) && ["request", "report"].includes(item.kind));
      if (!item) return false;
      if (host.openDetail) { selected = item.id; paint(); host.openDetail(item); return true; }
      status.setValues(["all"]); period.setValues(["all"]); search.value = ""; dates.hidden = true;
      origin = { focusId: item.id, scroll: { left: 0, top: 0 }, filters: filters() };
      request = item.id; selected = item.id; detailOpen = true; paint(); showDetail();
      viewport.scrollLeft = viewport.scrollTop = 0; detail.focus({ preventScroll: true }); return true;
    },
    labelResult(message) { workList?.labelResult(message); },
    render(next, error) {
      model = next; sourceError = error || "";
      const hide = !model.nodes.length && !sourceError && !workList;
      if (root.hidden !== hide) root.hidden = hide;
      paint(); showDetail(); return root;
    }
  };
};
