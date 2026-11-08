/* Conductor → query tree with exact performer conversations and run documents. */
globalThis.AgentFactoryWorkList = function (host) {
  "use strict";
  const { t, stateOf, openDetail, toggleGroup, isFolded, requestActions, vscode, teamRooms } = host;
  const node = (tag, text, className) => { const el = document.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; };
  const root = node("div", "", "flow-graph work-list work-tree"); root.dataset.view = "overview"; root.setAttribute("role", "tree"); root.setAttribute("aria-label", t("work.sessionTree"));
  const slot = node("div", "", "work-inline-slot"); slot.hidden = true; slot.setAttribute("role", "presentation"); root.append(slot);
  const empty = node("p", t("work.noAttention"), "work-tree-empty"); empty.setAttribute("role", "status"); root.append(empty);
  const rows = new Map(), expandedHistory = new Set(), expandedDetails = new Set();
  const button = (label, action, className = "work-row-action") => { const el = node("button", label, className); el.type = "button"; el.addEventListener("click", action); return el; };
  function foldButton(folded, toggle, name) {
    const fold = button("", toggle, "work-fold");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS(svg.namespaceURI, "path");
    svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
    path.setAttribute("d", folded ? "M6 3l5 5-5 5" : "M3 6l5 5 5-5"); path.setAttribute("fill", "none"); path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "1.5"); svg.append(path); fold.append(svg);
    fold.dataset.folded = String(folded); fold.setAttribute("aria-expanded", String(!folded));
    fold.setAttribute("aria-label", t(folded ? "conductorFlow.unfold" : "conductorFlow.fold", name)); return fold;
  }
  const stateMark = (state, text) => {
    const mark = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS(mark.namespaceURI, "path");
    mark.setAttribute("class", "work-state-symbol work-state-svg"); mark.setAttribute("viewBox", "0 0 16 16"); mark.setAttribute("aria-hidden", "true"); mark.setAttribute("focusable", "false");
    const shapes = { completed: "M3 8l3 3 7-7", failed: "M8 3v6m0 2v2", input: "M5 5a3 3 0 116 0c0 2-3 2-3 4m0 2v1", running: "M8 2a6 6 0 11-6 6", waiting: "M8 2a6 6 0 110 12A6 6 0 018 2m0 3v3h3", cancelled: "M4 4l8 8m0-8l-8 8", unknown: "M4 8h8" };
    path.setAttribute("d", shapes[state.tone] || shapes.unknown); path.setAttribute("fill", "none"); path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "1.5"); mark.append(path);
    return text ? [mark, " " + text] : [mark];
  };
  // Rows animate only on real events: first appearance (staggered) and a recorded state change.
  const settle = event => { const el = event.currentTarget; if (event.target !== el) return;
    if (event.animationName === "work-row-enter") { delete el.dataset.enter; el.style.removeProperty("--work-enter-index"); }
    if (event.animationName === "work-row-changed") delete el.dataset.changed; };
  const enter = (el, index) => { el.dataset.enter = ""; el.style.setProperty("--work-enter-index", String(Math.min(index, 10))); el.addEventListener("animationend", settle); };
  const changed = (el, label) => {
    if (el._stateLabel && el._stateLabel !== label) { delete el.dataset.enter; delete el.dataset.changed; void el.offsetWidth; el.dataset.changed = ""; }
    el._stateLabel = label;
  };
  const pending = node("section", "", "work-pending"); pending.hidden = true; pending.setAttribute("aria-label", t("work.pending.title"));
  const pendingHeader = node("header", "", "work-pending-header"), pendingCount = node("span", "", "work-query-count");
  const pendingField = node("label", "", "work-pending-limit"), pendingInput = node("input");
  pendingInput.type = "number"; pendingInput.min = "1"; pendingInput.step = "1"; pendingInput.setAttribute("aria-label", t("work.pending.limitLabel"));
  let pendingLimit = Number.isSafeInteger(host.pendingLimit) && host.pendingLimit > 0 ? host.pendingLimit : 5;
  pendingInput.value = String(pendingLimit); pendingField.append(node("span", t("work.pending.limit")), pendingInput);
  const pendingList = node("div", "", "work-pending-list"); pendingList.id = "work-pending-queries"; pendingList.setAttribute("role", "list");
  const pendingRows = new Map(); let pendingItems = [], allPending = false;
  const pendingActions = new Map(), pendingErrors = new Map();
  const pendingMore = button(t("work.pending.all"), () => { allPending = !allPending; renderPending(true); });
  pendingMore.setAttribute("aria-controls", pendingList.id);
  pendingHeader.append(node("h3", t("work.pending.title")), pendingCount, pendingField, pendingMore); pending.append(pendingHeader, pendingList);
  const footer = node("div", "", "status-footer work-status-footer"), statusBar = node("div", "", "status-bar");
  statusBar.setAttribute("role", "status"); statusBar.setAttribute("aria-label", t("maestro.status"));
  const pendingStatus = node("span"), statusItem = node("span", "", "status-item");
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  icon.classList.add("status-icon"); icon.setAttribute("viewBox", "0 0 16 16"); icon.setAttribute("aria-hidden", "true"); icon.setAttribute("focusable", "false");
  path.setAttribute("d", "M3 4.5h10M3 8h10M3 11.5h6"); icon.append(path);
  statusItem.append(icon, pendingStatus); statusBar.append(statusItem); footer.append(statusBar);
  pendingInput.addEventListener("input", () => {
    if (!pendingInput.validity.valid || !Number.isSafeInteger(pendingInput.valueAsNumber) || pendingInput.valueAsNumber < 1) return;
    pendingLimit = pendingInput.valueAsNumber; allPending = false; host.persistPendingLimit?.(pendingLimit); renderPending(true);
  });
  pendingInput.addEventListener("blur", () => { pendingInput.value = String(pendingLimit); });
  function conductorName(item) {
    const identity = item.sessionId || item.identity || item.agentId || item.id;
    const savedName = item.displayName || item.chatTitle || item.title;
    const defaultName = !savedName || ["Main Agent", "Conductor", "지휘자", identity, item.agentId].includes(savedName);
    return defaultName ? t("conductorFlow.conductorName") : savedName;
  }
  function modelDetails(item) {
    const effort = item.reasoningEffort;
    const reasoning = ["none", "low", "medium", "high", "xhigh"].includes(effort) ? t("ui." + effort) : effort;
    return t("work.model.details", item.model || t("work.model.unknown"), reasoning || t("work.model.unknown"));
  }
  function modelLabel(item, recent = false) {
    const value = item.model ? item.modelLabel || item.model : "-";
    const label = node("span", recent ? t("work.model.latest", value) : value, "work-run-model");
    label.title = modelDetails(item);
    const provider = item.provider || (/^claude-/.test(item.model) ? "claude" : /^(gpt-|codex-)/.test(item.model) ? "codex" : /^gemini-/.test(item.model) ? "antigravity" : "");
    if (item.model && provider) label.dataset.provider = provider === "agy" ? "antigravity" : provider;
    if (!item.model) label.dataset.unrecorded = "true";
    return label;
  }
  const performerRoles = { work: "expert", workLight: "worker", explore: "explorer", scribe: "scribe", designer: "designer", verification: "verifier" };
  const performerProfile = worker => worker.kind === "verification" ? "verification" : worker.workProfile;
  function performerName(worker) {
    const profile = performerProfile(worker);
    return Object.hasOwn(performerRoles, profile) ? t("ui.role." + profile) : t("conductorFlow.kind.performer");
  }
  function performerLabel(link, item) {
    link.classList.add("work-performer-link");
    const role = node("span", item.label, "work-performer-name maestro-role"), profile = performerProfile(item.worker);
    if (Object.hasOwn(performerRoles, profile)) role.dataset.agentRole = performerRoles[profile];
    const separator = node("span", "·", "work-performer-separator"); separator.setAttribute("aria-hidden", "true");
    link.replaceChildren(role, separator, modelLabel(item.worker));
  }
  let latestRender, focusedKey, openMenu;
  const closeMenu = () => { if (openMenu) { delete openMenu.dataset.open; openMenu._trigger.setAttribute("aria-expanded", "false"); openMenu = undefined; } };
  document.addEventListener("pointerdown", event => { if (openMenu && !openMenu.contains(event.target)) closeMenu(); });
  document.addEventListener("keydown", event => { if (event.key === "Escape" && openMenu) { const trigger = openMenu._trigger; closeMenu(); trigger.focus(); event.preventDefault(); } });
  window.addEventListener("resize", closeMenu);
  const reveal = item => {
    if (item.chatId && item.messageId) vscode.postMessage({ type: "requests.reveal", chatId: item.chatId, messageId: item.messageId,
      runIds: item.tracked?.runs?.filter(run => ["conductor", "report"].includes(run.kind)).map(run => run.runId) || (item.runId ? [item.runId] : []) });
    else openDetail(item, "conversation");
  };
  const repaint = () => render(latestRender.view, latestRender.options);
  teamRooms?.subscribe(() => { if (latestRender) repaint(); });
  const labelEdits = new Map();
  const labelKey = item => JSON.stringify([item.chatId, item.agentId]);
  // A conductor session's label is a name the Human gives it in this window; routing matches it by name.
  // Work-area domains, which labels became on 2026-10-28, were removed (Human decision 2026-11-05).
  function editLabel(item) {
    const key = labelKey(item), existing = labelEdits.get(key);
    if (existing) { existing.input.focus(); return; }
    const element = node("div", "", "work-label-editor"), input = node("input"), error = node("p", "", "work-label-error");
    element.addEventListener("click", event => event.stopPropagation());
    input.type = "text"; input.maxLength = 80; input.value = item.sessionLabel || "";
    input.setAttribute("aria-label", t("work.sessionLabel.input", conductorName(item)));
    error.setAttribute("role", "alert");
    const edit = { element, input, error, saving: false };
    const close = () => {
      labelEdits.delete(key); repaint();
      [...rows.values()].find(row => labelKey(row._item) === key)?.querySelector(".work-session-label")?.focus();
    };
    const save = () => {
      if (edit.saving) return;
      edit.saving = true; error.textContent = "";
      for (const control of element.querySelectorAll("input, button")) control.disabled = true;
      element.setAttribute("aria-busy", "true");
      // An empty name clears the label.
      vscode.postMessage({ type: "work.session.label", chatId: item.chatId, agentId: item.agentId, label: input.value.trim() });
    };
    input.addEventListener("keydown", event => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); save(); }
      if (event.key === "Escape" && !edit.saving) { event.preventDefault(); event.stopPropagation(); close(); }
    });
    element.append(input, button(t("work.sessionLabel.save"), save), button(t("ui.cancel"), close));
    element.append(error); labelEdits.set(key, edit); repaint(); input.focus();
  }
  function popup(trigger, actions, className = "work-cell-menu") {
    const menu = node("div", "", className); menu._trigger = trigger;
    trigger.setAttribute("aria-expanded", "false"); menu.append(trigger, actions);
    trigger.addEventListener("click", () => {
      if (openMenu === menu) { closeMenu(); return; }
      closeMenu(); openMenu = menu; menu.dataset.open = "true"; trigger.setAttribute("aria-expanded", "true");
      const anchor = trigger.getBoundingClientRect(); actions.style.left = "0px"; actions.style.top = "0px";
      const box = actions.getBoundingClientRect();
      actions.style.left = Math.max(4, Math.min(anchor.right - box.width, innerWidth - box.width - 4)) + "px";
      actions.style.top = Math.max(4, Math.min(anchor.bottom + 2, innerHeight - box.height - 4)) + "px";
    });
    actions.addEventListener("click", () => closeMenu());
    return menu;
  }
  function renderPending(toLatest = false) {
    const focused = document.activeElement, focusRow = focused?.closest(".work-pending-row");
    const focusStatus = focusRow && focused === focusRow._status, focusAction = focused?.dataset.pendingAction;
    const followLatest = toLatest || pending.hidden || pendingList.scrollHeight - pendingList.scrollTop - pendingList.clientHeight < 2;
    pending.hidden = pendingItems.length === 0;
    const statusText = t("work.pending.title") + " " + pendingItems.length;
    if (pendingStatus.textContent !== statusText) pendingStatus.textContent = statusText;
    if (pendingItems.length <= pendingLimit) allPending = false;
    const displayed = allPending ? pendingItems : pendingItems.slice(-pendingLimit);
    pending.style.setProperty("--work-pending-limit", Math.min(pendingLimit, pendingItems.length));
    pendingCount.textContent = t("work.pending.count", displayed.length, pendingItems.length);
    pendingMore.hidden = pendingItems.length <= pendingLimit; pendingMore.textContent = t(allPending ? "work.pending.recent" : "work.pending.all");
    pendingMore.setAttribute("aria-expanded", String(allPending));
    const used = new Set(), ordered = []; let entering = 0;
    for (const item of displayed) {
      used.add(item.id);
      let row = pendingRows.get(item.id);
      if (!row) { row = node("div", "", "flow-node work-pending-row"); row.setAttribute("role", "listitem"); row.dataset.nodeId = item.id; pendingRows.set(item.id, row); enter(row, entering++); }
      ordered.push(row);
      const busy = pendingActions.get(item.id);
      const error = !busy && (pendingErrors.get(item.id) || (item.routing?.status === "failed" && item.routing.explanation));
      const signature = JSON.stringify([item, busy, error]);
      if (row._signature === signature) continue;
      if (openMenu && row.contains(openMenu)) closeMenu();
      row._signature = signature;
      row.toggleAttribute("data-error", Boolean(error));
      const routingStatus = item.assignmentKey.slice("work.routing.".length), state = stateOf({ status: routingStatus });
      row.dataset.stateTone = state.tone; row.dataset.status = routingStatus; changed(row, t(item.assignmentKey));
      const status = button("", () => {}, "work-state work-pending-state"); status.append(...stateMark(state, t(item.assignmentKey)));
      status.title = t(item.assignmentKey); status.setAttribute("aria-label", t(item.assignmentKey) + " · " + item.title);
      const actions = node("div", "", "work-session-actions");
      if (item.tracked) actions.append(...requestActions(item.tracked));
      actions.append(button(t("work.conversation"), () => reveal(item)));
      row._query = button(item.title, () => reveal(item), "work-query-title"); row._query.title = item.title;
      row._status = status; row.replaceChildren(popup(status, actions), row._query);
      if (["failed", "cancelled"].includes(routingStatus) && item.chatId && item.messageId) {
        const controls = node("div", "", "work-pending-actions");
        for (const action of ["retry", "remove"]) {
          const control = button(t("work.pending." + action), () => {
            if (pendingActions.has(item.id)) return;
            pendingErrors.delete(item.id);
            pendingActions.set(item.id, action); renderPending();
            vscode.postMessage({ type: "work.pending.action", chatId: item.chatId, messageId: item.messageId, action });
          });
          control.dataset.pendingAction = action; control.disabled = Boolean(busy);
          control.setAttribute("aria-label", t("work.pending." + action) + " · " + item.title);
          controls.append(control);
        }
        controls.setAttribute("aria-busy", String(Boolean(busy))); row.append(controls);
      }
      if (error) {
        const notice = node("p", error, "work-pending-error");
        notice.id = "work-pending-error-" + encodeURIComponent(item.id); notice.setAttribute("role", "alert");
        row.append(notice);
        for (const control of row.querySelectorAll("[data-pending-action]")) control.setAttribute("aria-describedby", notice.id);
      }
    }
    for (const [id, row] of pendingRows) if (!used.has(id)) {
      if (openMenu && row.contains(openMenu)) closeMenu();
      row.remove(); pendingRows.delete(id);
    }
    let following = null;
    for (const row of ordered.reverse()) { if (row.parentElement !== pendingList || row.nextSibling !== following) pendingList.insertBefore(row, following); following = row; }
    if (focusRow && document.activeElement !== focused) {
      const replacement = pendingRows.get(focusRow.dataset.nodeId);
      const actionTarget = focusAction && replacement?.querySelector('[data-pending-action="' + focusAction + '"]:not(:disabled)');
      const target = replacement ? (actionTarget || (focusStatus ? replacement._status : replacement._query))
        : [...rows.values()].find(row => row.dataset.nodeId === focusRow.dataset.nodeId) || (pending.hidden ? root : pendingInput);
      target.focus({ preventScroll: true });
    } else if (pending.hidden && pending.contains(focused)) (root.querySelector('[tabindex="0"]') || root).focus({ preventScroll: true });
    else if (pendingMore.hidden && focused === pendingMore) pendingInput.focus({ preventScroll: true });
    if (followLatest && !pending.hidden) requestAnimationFrame(() => { pendingList.scrollTop = pendingList.scrollHeight; });
  }
  function choices(cell, label, items) {
    if (!items.length) { const empty = node("span", "-", "work-cell-empty"); empty.title = t("work.noneRecorded"); cell.append(empty); return; }
    const make = item => { const link = button(item.label, item.action || (() => {}), "work-row-action work-cell-link"); link.title = item.title || item.label; link.disabled = !item.action;
      if (item.worker) { performerLabel(link, item); link.title += "\n" + modelDetails(item.worker); link.setAttribute("aria-label", link.title);
        link.dataset.performerLink = "true"; link.dataset.agentId = item.worker.agentId; link.dataset.runId = item.worker.runId; } return link; };
    if (items.length === 1) { const link = make(items[0]); if (label) link.textContent = label; cell.append(link); return; }
    const actions = node("div", "", "work-session-actions"); actions.append(...items.map(make));
    const toggle = button((label || items[0].label) + " +" + (items.length - 1), () => {}, "work-row-action work-cell-link");
    if (items[0].worker) { performerLabel(toggle, items[0]); toggle.append(node("span", "+" + (items.length - 1), "work-performer-count")); }
    toggle.title = items.map(item => (item.title || item.label) + (item.worker ? "\n" + modelDetails(item.worker) : "")).join("\n");
    toggle.setAttribute("aria-label", toggle.title); cell.append(popup(toggle, actions));
  }
  const attemptsOf = globalThis.AgentFactoryWorkAttempts;
  const hasReport = run => Boolean(run.resultRecorded || run.resultText);
  function queryHead(head, item, actions, { children, folded, toggle }) {
    head.replaceChildren(); head.classList.add("work-fields-head", "work-query-head");
    const state = stateOf(item), status = node("div", "", "work-query-status");
    const icon = node("span", "", "work-state work-query-icon"); icon.append(...stateMark(state)); icon.title = state.label;
    icon.setAttribute("role", "img"); icon.setAttribute("aria-label", state.label);
    const workers = item.workers || [];
    status.append(children ? foldButton(folded, toggle, item.title) : node("span", "", "work-fold-space"));
    const confirm = actions.querySelector('[data-request-action="acknowledge"]');
    if (confirm) {
      confirm.className = "work-query-review"; confirm.title = t("requests.action.acknowledge"); confirm.setAttribute("aria-label", confirm.title);
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS(svg.namespaceURI, "path");
      svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
      path.setAttribute("d", "M13 8v5H3V3h7M6 7l2 2 6-6"); path.setAttribute("fill", "none"); path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "1.5"); svg.append(path); confirm.replaceChildren(svg);
    }
    status.append(confirm || node("span", "", "work-review-space"), icon);
    const title = button(item.title, () => reveal(item), "work-query-title"); title.title = item.title + "\n" + modelDetails(item);
    const date = new Date(item.queryAt || ""), knownDate = Number.isFinite(date.getTime());
    if (knownDate) title.title += "\n" + date.toLocaleString();
    title.setAttribute("aria-label", title.title);
    const text = node("div", "", "work-query-text"), meta = node("span", state.label, "work-query-meta");
    meta.title = [state.label, item.activity || item.detail, knownDate ? date.toLocaleString() : ""].filter(Boolean).join("\n");
    if (knownDate) meta.append(" · " + date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }));
    text.append(title, meta);
    const performers = node("div", "", "work-query-performers"), requests = node("div", "", "work-query-doc"), reports = node("div", "", "work-query-doc");
    if (!workers.length) performers.title = t("work.noPerformer");
    choices(performers, "", workers.map(worker => ({ label: performerName(worker),
      title: [performerName(worker), worker.agentId, worker.runId, worker.title, !worker.runId ? t("work.noRun") : ""].filter(Boolean).join(" · "), worker,
      action: worker.agentId && worker.runId ? () => vscode.postMessage({ type: "worker.chat.open", agentId: worker.agentId, runId: worker.runId }) : undefined })));
    const requestTargets = workers.flatMap(worker => attemptsOf(worker).map((run, index) => ({ ...run, round: index + 1 })));
    const reportTargets = requestTargets.filter(hasReport);
    const documents = (targets, document) => {
      const unique = new Map();
      for (const target of targets) if (target.agentId && target.runId) unique.set(JSON.stringify([target.agentId, target.runId]), target);
      return [...unique.values()].map(target => ({ label: performerName(target) + " · " + t("work.round", target.round) + " · " + target.agentId,
        title: [t(document === "request" ? "maestro.requestDoc" : "maestro.reportDoc"), target.agentId, target.runId].join(" · "),
        action: () => vscode.postMessage({ type: "team.run.open", agentId: target.agentId, runId: target.runId, document }) }));
    };
    const requestDocs = documents(requestTargets, "request"), reportDocs = documents(reportTargets, "result");
    choices(requests, t("maestro.requestDoc"), requestDocs);
    choices(reports, t("maestro.reportDoc"), reportDocs);
    for (const [cell, count, key] of [[requests, requestDocs.length, "work.requestCount"], [reports, reportDocs.length, "work.reportCount"]]) {
      if (count) { const link = cell.querySelector("button"); link.textContent = t(key, count); link.setAttribute("aria-label", t(key, count)); }
    }
    if (!workers.length) performers.replaceChildren(node("span", item.taskMode === "direct" ? t("work.directProcessing") : t("work.noPerformer"), "work-cell-empty"));
    head.append(status, text, performers, requests, reports);
  }
  function executionHead(head, item, actions, { children, folded, toggle }) {
    const attempt = item.kind === "attempt", run = item.runItem || item, state = stateOf(run);
    head.replaceChildren(); head.classList.add("work-fields-head", attempt ? "work-attempt-head" : "work-performer-head");
    const status = node("div", "", "work-query-status"), icon = button("", () => {}, "work-state work-query-icon");
    icon.append(...stateMark(state)); icon.title = state.label; icon.setAttribute("aria-label", state.label + " · " + run.title);
    status.append(children ? foldButton(folded, toggle, run.title) : node("span", "", "work-fold-space"), node("span", "", "work-review-space"), popup(icon, actions));
    const text = node("div", "", "work-query-text");
    if (attempt) {
      const round = node("span", t("work.round", item.round), "work-attempt-round"); round.title = run.runId || t("work.noRun"); text.append(round);
    }
    const task = button(run.title, () => openDetail(run, "execution"), "work-query-title");
    task.title = [run.title, state.label, run.detail, run.runId].filter(Boolean).join("\n");
    text.append(task, node("span", state.label, "work-query-meta"));
    const performers = node("div", "", "work-query-performers");
    choices(performers, "", [{ label: performerName(run), worker: run, title: [performerName(run), run.agentId, run.runId].filter(Boolean).join(" · "),
      action: run.agentId && run.runId ? () => vscode.postMessage({ type: "worker.chat.open", agentId: run.agentId, runId: run.runId }) : undefined }]);
    const docs = ["request", "result"].map(document => {
      const cell = node("div", "", "work-query-doc");
      if (!run.agentId || !run.runId || document === "result" && !hasReport(run)) { cell.append(node("span", "—", "work-cell-empty")); return cell; }
      const link = button(t(document === "request" ? "maestro.requestDoc" : "maestro.reportDoc"), () => vscode.postMessage({ type: "team.run.open", agentId: run.agentId, runId: run.runId, document }));
      link.dataset.document = document; link.title = [performerName(run), attempt ? t("work.round", item.round) : "", run.runId].filter(Boolean).join(" · "); cell.append(link); return cell;
    });
    head.append(status, text, performers, ...docs);
  }
  function queryGroupHead(head, item, folded, toggle) {
    head.replaceChildren(); head.classList.add("work-fields-head", "work-query-group-head");
    const title = button(item.title, toggle, "work-query-title"); title.title = item.title;
    const counts = new Map();
    const priority = ["input", "failed", "running", "waiting", "unknown", "cancelled", "completed"];
    for (const query of [...item.members].sort((a, b) => priority.indexOf(stateOf(a).tone) - priority.indexOf(stateOf(b).tone))) {
      const label = stateOf(query).label; counts.set(label, (counts.get(label) || 0) + 1);
    }
    const summary = [...counts].map(([label, count]) => label + " " + count).join(" · ");
    const count = node("span", t("work.similarCount", item.members.length), "work-query-count"); count.title = summary;
    const status = node("div", "", "work-query-status"), icon = node("span", "", "work-state work-query-icon");
    icon.append(...stateMark(stateOf(item))); icon.title = summary;
    status.append(foldButton(folded, toggle, item.title), node("span", "", "work-review-space"), icon);
    const text = node("div", "", "work-query-text"), meta = node("span", "", "work-group-summary");
    meta.title = count.textContent + " · " + summary; meta.append(count, " · ", node("span", summary, "work-group-states"));
    title.title += "\n" + meta.title; text.append(title, meta);
    const cells = ["work-query-performers", "work-query-doc", "work-query-doc"].map(className => {
      const cell = node("div", "", className); cell.append(node("span", "—", "work-cell-empty")); return cell;
    });
    head.append(status, text, ...cells);
  }
  // The performers a conductor called, under its queries: the group row names how many there are and their states.
  function performerGroupHead(head, item, folded, toggle) {
    head.replaceChildren(); head.classList.add("work-fields-head", "work-query-group-head", "work-performer-group-head");
    const workers = item.workers || [], counts = new Map();
    const priority = ["input", "failed", "running", "waiting", "unknown", "cancelled", "completed"];
    for (const worker of [...workers].sort((a, b) => priority.indexOf(stateOf(a).tone) - priority.indexOf(stateOf(b).tone))) {
      const label = stateOf(worker).label; counts.set(label, (counts.get(label) || 0) + 1);
    }
    const name = t("work.performers", workers.length), summary = [...counts].map(([label, count]) => label + " " + count).join(" · ");
    const status = node("div", "", "work-query-status"), icon = node("span", "", "work-state work-query-icon");
    icon.append(...stateMark(stateOf(item))); icon.title = summary;
    status.append(foldButton(folded, toggle, name), node("span", "", "work-review-space"), icon);
    const title = button(name, toggle, "work-query-title"); title.title = name + "\n" + summary;
    const text = node("div", "", "work-query-text"); text.append(title, node("span", summary, "work-group-summary"));
    const cells = ["work-query-performers", "work-query-doc", "work-query-doc"].map(className => {
      const cell = node("div", "", className); cell.append(node("span", "", "work-cell-empty")); return cell;
    });
    head.append(status, text, ...cells);
  }
  function render(view, options) {
    latestRender = { view, options };
    const active = document.activeElement, editing = active?.closest(".work-label-editor");
    const focused = active?.closest("[data-tree-key]");
    if (focused && root.contains(focused)) focusedKey = focused.dataset.treeKey;
    const used = new Set(), pendingById = new Map(); let order = 0, entering = 0;
    function row(item, key, level, parent, { children = false, folded = false, toggle, history = false, attempts = [], queries = [] } = {}) {
      used.add(key);
      let el = rows.get(key);
      if (!el) { el = node("div"); root.append(el); rows.set(key, el); enter(el, entering++); }
      el.style.order = String(order += 2); el.style.setProperty("--work-level", level - 1);
      el.dataset.treeKey = key; el.dataset.parentKey = parent || ""; el.dataset.nodeId = item.id; el.dataset.sourceId = item.sourceId || item.id; el._item = item;
      el.dataset.kind = item.kind; el.dataset.requestId = item.kind === "request" ? item.id : "";
      if (item.runId) el.dataset.runId = item.runId; else delete el.dataset.runId;
      el.dataset.status = item.status; el.setAttribute("role", "treeitem"); el.setAttribute("aria-level", String(level));
      if (item.sessionId || item.agentId) el.dataset.sessionId = item.sessionId || item.agentId; else delete el.dataset.sessionId;
      if (item.domainId) el.dataset.domainId = item.domainId; else delete el.dataset.domainId;
      if (["performer", "verification"].includes(item.kind)) el.dataset.performerLink = "true"; else delete el.dataset.performerLink;
      if (children) el.setAttribute("aria-expanded", String(!folded)); else el.removeAttribute("aria-expanded");
      el._toggle = toggle;
      const labelEdit = item.kind === "conductor" && labelEdits.get(labelKey(item));
      const signature = JSON.stringify([item, level, folded, children, history, attempts.length, expandedHistory.has(key), queries.map(item => [item.id, item.status, item.tracked]), options.perSession, Boolean(labelEdit), teamRooms?.signature(item)]);
      if (el._signature !== signature) {
        if (openMenu && el.contains(openMenu)) closeMenu();
        el._signature = signature; el.replaceChildren();
        const conductor = item.kind === "conductor", domain = item.kind === "domain", request = item.kind === "request", worker = ["performer", "verification"].includes(item.kind);
        el.className = "flow-node work-row work-session" + (conductor || domain || item.kind === "nodomain" ? " work-group" : "") + (history ? " work-attempt" : "") + (item.kind === "request" ? " work-result-request" : "");
        const head = node("div", "", "work-session-head"), actions = node("div", "", "work-session-actions");
        const name = item.titleKey ? t(item.titleKey) : conductor ? conductorName(item) : worker ? performerName(item) : item.title || item.identity || item.id;
        // A conductor row opens that exact session's own tab instead of an inline detail; without a run it reveals the latest query.
        // Queue conductors keep their request controls.
        const sessionRow = conductor && !item.queueConductorId;
        const latest = sessionRow && !(item.agentId && item.runId) ? queries.findLast(query => query.chatId && query.messageId) : undefined;
        const session = sessionRow && item.agentId && item.runId ? () => vscode.postMessage({ type: "worker.chat.open", agentId: item.agentId, runId: item.runId })
          : latest ? () => reveal(latest) : undefined;
        const selectable = Boolean(item.agentId || item.chatId || item.workflowId || domain) && !sessionRow;
        const select = tab => { if (session) session(); else if (request && !tab) reveal(item); else if (selectable) openDetail(item.runItem || item, tab || (domain ? "controls" : "conversation")); else toggle?.(); };
        if (children) {
          const fold = foldButton(folded, toggle, name); fold.dataset.foldId = item.id; head.append(fold);
        } else head.append(node("span", "", "work-fold-space"));
        const kind = request ? "work.query" : conductor ? "conductorFlow.conductorName" : "conductorFlow.kind." + item.kind;
        if (!["unlinked", "unassigned", "nodomain"].includes(item.kind) && t(kind) !== name) head.append(node("span", t(kind), "work-session-kind"));
        const title = selectable || session ? button(name, () => select(), "work-session-name") : node("span", name, "work-session-name");
        title.title = conductor ? [item.chatTitle || item.title, item.sessionId || item.identity || item.agentId].filter(Boolean).join(" · ") : [name, item.agentId].filter(Boolean).join(" · "); head.append(title);
        if (sessionRow && item.chatId && item.agentId) {
          const label = button(item.sessionLabel || t("work.sessionLabel.add"), event => { event.stopPropagation(); editLabel(item); }, "work-session-label");
          label.toggleAttribute("data-empty", !item.sessionLabel);
          label.title = item.sessionLabel || t("work.sessionLabel.add");
          label.setAttribute("aria-label", t("work.sessionLabel.edit", name)); head.append(label);
        }
        if (conductor || worker) {
          head.append(modelLabel(item, conductor)); title.title += "\n" + modelDetails(item); title.setAttribute("aria-label", title.title);
        }
        if (!domain && !["unlinked", "unassigned", "nodomain"].includes(item.kind)) {
          const state = stateOf(item); el.dataset.stateTone = state.tone;
          const label = item.tracked?.stage === "result-check" ? t("work.reviewPending") : state.label;
          const badge = node("span", "", "work-state"); badge.append(...stateMark(state, label)); head.append(badge); changed(el, label);
        }
        if (queries.length) {
          const count = node("span", t("work.queryCount", Math.min(queries.length, options.perSession), queries.length), "work-query-count");
          count.title = t("work.queryAssignments", name); head.append(count);
        }
        const room = sessionRow && teamRooms?.button(item);
        if (room) head.append(room);
        const progress = item.taskTitle || (worker ? item.title : "");
        if (progress && progress !== name) {
          const text = node("span", progress, "work-current-query");
          text.title = [item.queryTitle, progress, item.activity || item.detail].filter(Boolean).join("\n"); head.append(text);
        }
        if (request && item.assignmentKey && !item.assignedSessionId) head.append(node("span", t(item.assignmentKey), "work-assignment"));
        if (!conductor && (item.agentId || item.chatId)) actions.append(button(t("work.conversation"), () => request ? reveal(item) : select("conversation")));
        if (!conductor && item.agentId && item.runId) actions.append(button(t("work.execution"), () => select("execution")), button(t("work.result"), () => select("result")));
        if (worker || domain) actions.append(button(t("work.controls"), () => select("controls")));
        if (attempts.length > 1 && !history) {
          const control = button(t("work.attempts", attempts.length), () => { expandedHistory.has(key) ? expandedHistory.delete(key) : expandedHistory.add(key); repaint(); });
          control.dataset.workHistory = key; control.setAttribute("aria-expanded", String(expandedHistory.has(key))); actions.append(control);
        }
        if (request && item.tracked) actions.append(...requestActions(item.tracked));
        if (!request && actions.childNodes.length) {
          const more = node("button", "⋯", "work-row-more"); more.type = "button";
          more.setAttribute("aria-label", t("work.rowActions", name)); head.append(popup(more, actions, "work-row-menu"));
        }
        if (request) queryHead(head, item, actions, { children, folded, toggle });
        if (worker || item.kind === "attempt") executionHead(head, item, actions, { children, folded, toggle });
        if (item.kind === "query-group") queryGroupHead(head, item, folded, toggle);
        if (item.kind === "performer-group") performerGroupHead(head, item, folded, toggle);
        el.append(head);
        if (labelEdit) el.append(labelEdit.element);
        if (history) el.title = t("work.previousAttempt");
        el.onclick = event => { if (!event.target.closest("button, a, input, select, summary, .work-label-editor")) select(); };
        el.onkeydown = event => {
          if (event.target !== el) return;
          const visible = [...rows.values()].filter(value => value.isConnected).sort((a, b) => Number(a.style.order) - Number(b.style.order));
          const index = visible.indexOf(el); let target;
          if (event.key === "ArrowDown") target = visible[index + 1];
          else if (event.key === "ArrowUp") target = visible[index - 1];
          else if (event.key === "Home") target = visible[0];
          else if (event.key === "End") target = visible.at(-1);
          else if (event.key === "ArrowRight") { if (el.getAttribute("aria-expanded") === "false") el._toggle?.(); else target = visible[index + 1]?.dataset.parentKey === key ? visible[index + 1] : undefined; }
          else if (event.key === "ArrowLeft") { if (el.getAttribute("aria-expanded") === "true") el._toggle?.(); else target = rows.get(el.dataset.parentKey); }
          else if (["Enter", " "].includes(event.key)) select();
          else return;
          event.preventDefault(); if (target) { focusedKey = target.dataset.treeKey; for (const value of visible) value.tabIndex = value === target ? 0 : -1; target.focus(); }
        };
      }
      const selected = item.id === (slot.dataset.selection || options.selected);
      el.classList.toggle("flow-node-selected", selected); el.setAttribute("aria-selected", String(selected)); el.setAttribute("aria-pressed", String(selected));
      return el;
    }
    function branch(value, level, parent) {
      const { item, attempts = [], queries = [] } = value;
      let children = value.children || [];
      if (item.kind === "unassigned") return;
      // A conductor's performer list shows one row per performer; its earlier runs open from that row's attempts control.
      if (item.kind === "performer-group") children = (item.workers || []).map(worker => ({
        item: { ...worker, id: JSON.stringify(["session-worker", item.id, worker.agentId || worker.id]), sourceId: worker.id, taskTitle: worker.title },
        attempts: (worker.attempts || []).map(run => ({ ...run, id: JSON.stringify(["session-attempt", item.id, run.id]), sourceId: run.id, runItem: run, kind: "attempt" }))
      }));
      if (item.kind === "request") children = (item.workers || []).map(worker => ({
        item: { ...worker, id: JSON.stringify(["query-worker", item.id, worker.agentId || worker.id]), sourceId: worker.id, taskTitle: worker.title },
        children: attemptsOf(worker).map((run, index) => ({ item: { ...run, kind: "attempt", id: JSON.stringify(["query-attempt", item.id, run.id]), sourceId: run.id, round: index + 1, runItem: run } }))
      }));
      const key = JSON.stringify([parent, value.treeId || item.id]);
      const expandable = children.length > 0 || queries.length > 0 || item.kind === "domain";
      const foldId = JSON.stringify(["session-tree-v3", item.id]);
      const detail = ["request", "query-group"].includes(item.kind);
      const folded = detail ? !expandedDetails.has(key) : isFolded(foldId, item.kind === "domain" && !children.length);
      const toggle = detail ? () => { folded ? expandedDetails.add(key) : expandedDetails.delete(key); repaint(); } : () => toggleGroup(foldId, folded);
      const el = row(item, key, level, parent, { children: expandable, folded, toggle, attempts, queries });
      el.toggleAttribute("data-empty", item.kind === "domain" && !children.length);
      if (!folded) {
        if (queries.length) {
          const visible = queries.slice(-options.perSession);
          for (const members of globalThis.AgentFactoryWorkQueryGroups(visible)) {
            if (members.length === 1) { branch({ item: members[0] }, level + 1, key); continue; }
            const tones = members.map(query => stateOf(query).tone);
            const tone = ["input", "failed", "running", "waiting", "unknown", "cancelled", "completed"].find(value => tones.includes(value)) || "unknown";
            const status = tone === "input" ? "needs-human-decision" : tone;
            branch({ item: { id: JSON.stringify(["similar-queries", item.id, members[0].id]), kind: "query-group", title: members[0].title, status, members }, children: members.map(item => ({ item })) }, level + 1, key);
          }
          for (const child of children) if (child.item.kind !== "request") branch(child, level + 1, key);
        } else for (const child of children) branch(child, level + 1, key);
      }
      if (expandedHistory.has(key) || attempts.slice(1).some(attempt => attempt.id === slot.dataset.selection)) {
        for (const attempt of attempts.slice(1)) row(attempt, JSON.stringify([key, attempt.id]), level + 1, key, { history: true });
      }
    }
    const tree = globalThis.AgentFactoryWorkTree(view);
    function collectPending(branches) {
      for (const value of branches) {
        if (value.item.kind === "unassigned") for (const child of value.children) pendingById.set(child.item.id, child.item);
        else collectPending(value.children || []);
      }
    }
    collectPending(tree);
    for (const value of tree) branch(value, 1, "");
    for (const [key, el] of rows) if (!used.has(key)) { el.remove(); rows.delete(key); }
    empty.hidden = used.size > 0;
    const visible = [...rows.values()].sort((a, b) => Number(a.style.order) - Number(b.style.order));
    // Keep keyboard/assistive reading order aligned when the visible query count changes.
    let following = null;
    for (const el of [...visible].reverse()) { if (el.nextSibling !== following) root.insertBefore(el, following); following = el; }
    if (!rows.has(focusedKey)) focusedKey = visible[0]?.dataset.treeKey;
    root.tabIndex = visible.length ? -1 : 0;
    const siblings = new Map();
    for (const el of visible) { const parent = el.dataset.parentKey; if (!siblings.has(parent)) siblings.set(parent, []); siblings.get(parent).push(el); el.tabIndex = el.dataset.treeKey === focusedKey ? 0 : -1; }
    for (const group of siblings.values()) for (const [index, el] of group.entries()) {
      el.setAttribute("aria-posinset", String(index + 1)); el.setAttribute("aria-setsize", String(group.length));
      el.toggleAttribute("data-last-sibling", index === group.length - 1);
    }
    // Flat rows also carry each ancestor's guide until that ancestor's next sibling.
    for (const el of visible) {
      const levels = [];
      for (let ancestor = rows.get(el.dataset.parentKey); ancestor; ancestor = rows.get(ancestor.dataset.parentKey)) {
        if (ancestor.dataset.parentKey && !ancestor.hasAttribute("data-last-sibling")) levels.push(ancestor.style.getPropertyValue("--work-level"));
      }
      const signature = levels.join(",");
      const previous = el.querySelector(".work-ancestor-guides");
      if (previous?.dataset.levels === signature || !previous && !levels.length) continue;
      previous?.remove();
      if (!levels.length) continue;
      const guides = node("span", "", "work-ancestor-guides"); guides.dataset.levels = signature;
      guides.setAttribute("aria-hidden", "true");
      for (const level of levels) {
        const guide = node("span", "", "work-ancestor-guide"); guide.setAttribute("aria-hidden", "true");
        guide.style.setProperty("--work-level", level); guides.append(guide);
      }
      el.append(guides);
    }
    // Routing status changes never reorder the original queries; domain copies share one footer row.
    const time = value => new Date(typeof value === "number" ? value * 1000 : value || 0).getTime() || 0;
    pendingItems = [...pendingById.values()].sort((a, b) => a.chatId === b.chatId && Number.isInteger(a.queryOrder) && Number.isInteger(b.queryOrder)
      ? a.queryOrder - b.queryOrder : time(a.queryAt) && time(b.queryAt) ? time(a.queryAt) - time(b.queryAt) : 0);
    for (const id of pendingErrors.keys()) if (!pendingById.has(id)) pendingErrors.delete(id);
    renderPending();
    if (editing && active.isConnected && active !== document.activeElement) active.focus({ preventScroll: true });
    else if (focused && !focused.contains(document.activeElement)) (rows.get(focusedKey) || root).focus({ preventScroll: true });
    teamRooms?.place(root, visible);
    root.dispatchEvent(new CustomEvent("work.list.rendered", { bubbles: true, detail: { items: [...visible.flatMap(el => [el._item, ...el._item.workers || []]), ...pendingItems] } }));
  }
  return { element: root, pending, footer, render, labelResult(message) {
    const key = labelKey(message), edit = labelEdits.get(key);
    if (!edit) return;
    if (message.error) {
      edit.saving = false; edit.error.textContent = message.error; edit.element.setAttribute("aria-busy", "false");
      for (const control of edit.element.querySelectorAll("input, select, button")) control.disabled = false;
      edit.input.focus();
    } else {
      labelEdits.delete(key); repaint();
      [...rows.values()].find(row => labelKey(row._item) === key)?.querySelector(".work-session-label")?.focus();
    }
  }, pendingResult(message) {
    const id = JSON.stringify(["message", message.chatId, message.messageId]);
    pendingActions.delete(id);
    if (message.error) pendingErrors.set(id, message.error); else pendingErrors.delete(id);
    renderPending();
  } };
};
