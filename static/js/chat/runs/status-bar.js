globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.statusBar = function (host) {
  "use strict";

  const {
    chatBot, statusBar, statusCatalog, state, uiLocale, agentsMenu, t, renderContextStatus, renderRemainingMeter, accountLimits,
    normalizeStatusItems, persist, vscode, statusSettings, statusCatalogList, defaultStatusItems, defaultPerformerStatusItems,
    modelButton, safeCountOrUndefined, currentCapabilities, safePercentOrUndefined,
    safeResetsAtOrUndefined, chatWorkUnits, contextStatusLabel, contextUsedStatusLabel,
    contextRemainingTokensLabel, contextUsedPercentLabel, formatPercent, formatResetsAt,
    formatElapsed, reasoningDisplayLabel, taskModeNames, enterAction, singleSettings, conducting
  } = host;

  // One 16px outline icon per item, drawn in the item's own colour (Human request 2026-10-17, message 068cbc4a).
  // Shapes are ["path", d] or ["circle", cx, cy, r]; items that share a meaning share an icon.
  const clock = [["circle", 8, 8, 6], ["path", "M8 4.75V8l2.25 1.5"]];
  const calendar = [["path", "M2.5 3.75h11v9.5h-11z"], ["path", "M2.5 6.75h11M5.5 2.25v3M10.5 2.25v3"]];
  const page = [["path", "M3.5 1.75h6l3 3v9.5h-9z"], ["path", "M9.5 1.75v3h3M5.75 8h4.5M5.75 10.75h3"]];
  const target = [["circle", 8, 8, 6], ["circle", 8, 8, 3], ["circle", 8, 8, 0.6]];
  const people = [["circle", 6, 5, 2.25], ["path", "M1.75 13.5c.4-2.4 2.1-3.75 4.25-3.75s3.85 1.35 4.25 3.75"],
    ["path", "M10.5 7.15a2.1 2.1 0 1 0-.35-4.15M11.75 9.9c1.35.45 2.2 1.6 2.5 3.6"]];
  const STATUS_ICONS = {
    agent: [["path", "M2.25 3.25h11.5v7.5H6.5l-3 2.5v-2.5H2.25z"]],
    status: [["path", "M1.5 8h3l1.5-4 3 8 1.5-4h4"]],
    agents: people, agentsTotal: people,
    project: [["path", "M1.75 4.25v8.5h12.5v-7.5H7.75l-1.5-2h-4.5z"]],
    branch: [["circle", 4.5, 3.5, 1.5], ["circle", 4.5, 12.5, 1.5], ["circle", 11.5, 4.5, 1.5], ["path", "M4.5 5v6M11.5 6c0 3.25-7 2.25-7 5"]],
    context: page, contextUsed: page, contextRemainingTokens: page, contextUsedPercent: page, contextWindow: page,
    elapsed: [["circle", 8, 9, 5.25], ["path", "M8 6.5V9l1.75 1.25M6.25 2h3.5M8 2v1.75"]],
    queue: [["path", "M3 4.5h10M3 8h10M3 11.5h6"]],
    runtime: [["path", "M5.5 1.75v3M10.5 1.75v3M3.75 4.75h8.5v2.5a4.25 4.25 0 0 1-8.5 0zM8 11.5v2.75"]],
    role: [["circle", 8, 5.25, 2.5], ["path", "M3.25 13.75c.5-2.75 2.4-4.25 4.75-4.25s4.25 1.5 4.75 4.25"]],
    model: [["path", "M4.5 4.5h7v7h-7z"], ["path", "M6.5 2v2.5M9.5 2v2.5M6.5 11.5V14M9.5 11.5V14M2 6.5h2.5M2 9.5h2.5M11.5 6.5H14M11.5 9.5H14"]],
    reasoning: [["path", "M8 1.75a4.25 4.25 0 0 0-2.5 7.7c.4.3.6.7.6 1.2v.6h3.8v-.6c0-.5.2-.9.6-1.2A4.25 4.25 0 0 0 8 1.75zM6.25 13.5h3.5"]],
    fast: [["path", "M9 1.75 3.75 9h4l-1 5.25L12.25 7h-4z"]],
    goal: target, goalTokens: target, goalTime: target, goalBudget: target,
    task: [["path", "M2.75 4.5 4 5.75l2-2.25M8 4.75h5.25M2.75 10 4 11.25l2-2.25M8 10.25h5.25"]],
    execution: [["path", "M8 1.75 2.75 3.75v4c0 3.1 2.2 5.5 5.25 6.5 3.05-1 5.25-3.4 5.25-6.5v-4z"]],
    fiveHour: clock, fiveHourRemaining: clock, fiveHourReset: clock,
    weekly: calendar, weeklyRemaining: calendar, weeklyReset: calendar
  };
  // The status item shows its state by shape as well as colour (Orca pattern O2); idle and running keep the pulse.
  // The shapes are the common state mark's, so the helper dock and this item draw one state alike (single-uiux L).
  const shapes = globalThis.AgentFactoryComponents.stateShapes;
  const RUN_STATE_ICONS = {
    cancelling: shapes.cancelling,
    decision: shapes.decision,
    failed: shapes.failed,
    helperQuestion: shapes.decision,
    helperFailed: shapes.failed,
    offline: shapes.failed,
    helpers: people
  };
  function statusIcon(itemId, shapes = STATUS_ICONS[itemId]) {
    const ns = "http://www.w3.org/2000/svg";
    const icon = document.createElementNS(ns, "svg");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    icon.classList.add("status-icon");
    for (const [kind, ...values] of shapes || []) {
      const shape = document.createElementNS(ns, kind);
      if (kind === "path") shape.setAttribute("d", values[0]);
      else { shape.setAttribute("cx", String(values[0])); shape.setAttribute("cy", String(values[1])); shape.setAttribute("r", String(values[2])); }
      icon.append(shape);
    }
    return icon;
  }

  function renderStatusBar() {
    if (chatBot.botRenderKey !== chatBot.factoryBotKey()) chatBot.renderFactoryBot();
    // The helper window's header says the same state as the status item below (helper screens L7).
    host.chatHelperSession?.renderHeader?.();
    if (host.statusDragId) { host.statusRenderPending = true; return; }
    const focusedId = statusBar.contains(document.activeElement) ? document.activeElement.dataset.itemId : undefined;
    const catalog = statusCatalog();
    const retained = new Set();
    let previous;
    for (const itemId of activeStatusItems().filter(statusItemAvailable)) {
      retained.add(itemId);
      let item = host.statusElements.get(itemId);
      if (!item) {
        item = document.createElement("span");
        item.draggable = true;
        item.tabIndex = 0;
        item.dataset.itemId = itemId;
        bindStatusDrag(item, itemId, false);
        item.addEventListener("click", function () {
          if (host.conductorUI?.enabled) {
            if (["agents", "context", "status"].includes(itemId)) host.conductorUI.openSessions();
            return;
          }
          if (itemId === "agents" && state.role === "main") host.chatAgents.openAgentsMenu();
        });
        item.addEventListener("keydown", function (event) {
          if (host.conductorUI?.enabled && ["agents", "context", "status"].includes(itemId) && ["Enter", " "].includes(event.key)) {
            event.preventDefault(); host.conductorUI.openSessions(); return;
          }
          if (itemId === "agents" && state.role === "main" && ["Enter", " "].includes(event.key)) {
            event.preventDefault();
            host.chatAgents.openAgentsMenu();
          } else if (event.altKey && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
            event.preventDefault();
            moveStatus(itemId, event.key === "ArrowLeft" ? -1 : 1, undefined, statusScope());
          }
        });
        host.statusElements.set(itemId, item);
      }
      const label = statusLabel(itemId);
      // The elapsed item rebuilds when it appears; tickElapsed changes its text each second.
      const renderKey = JSON.stringify([itemId === "elapsed" ? statusItemAvailable(itemId) : label, catalog[itemId], uiLocale(),
        itemId === "status" ? runState() : null,
        itemId === "runtime" ? state.runtimeAvailable : null,
        itemId === "agents" ? [state.role, state.workUnitsKnown, state.workUnits.activeUnits, state.workUnits.totalCalled, agentsMenu.hidden] : null,
        itemId === "context" ? [state.contextUsedTokens, state.contextWindowTokens] : null,
        ["fiveHourRemaining", "weeklyRemaining"].includes(itemId) ? accountLimits() : null]);
      const sibling = previous ? previous.nextElementSibling : statusBar.firstElementChild;
      if (sibling !== item) statusBar.insertBefore(item, sibling);
      previous = item;
      if (host.statusRenderKeys.get(item) === renderKey) continue;
      host.statusRenderKeys.set(item, renderKey);
      item.className = "status-item";
      for (const attr of ["role", "aria-haspopup", "aria-expanded", "data-active", "data-state", "data-progress-echo"]) item.removeAttribute(attr);
      if (itemId === "runtime" && !state.runtimeAvailable) {
        item.classList.add("runtime-offline");
      }
      item.textContent = label;
      item.title = itemId === "model" && state.role !== "main" && state.capturedRun ? t("ui.captured.run.model") + " · " + state.capturedRun.runId : catalog[itemId][1];
      item.setAttribute("aria-description", item.title);
      item.setAttribute("aria-label", catalog[itemId][0] + ": " + item.textContent + t("ui.move.with.alt.left.right"));
      if (itemId === "agents" && state.role === "main") {
        item.classList.add("work-unit-activity");
        item.dataset.active = String(state.workUnits.activeUnits > 0);
        item.title = state.workUnitsKnown ? t("ui.active.agent.tasks") + state.workUnits.activeUnits + t("ui.total.calls") + state.workUnits.totalCalled : t("ui.agent.status.unavailable.click.to.refresh");
        item.setAttribute("role", "button");
        item.setAttribute("aria-haspopup", "dialog");
        item.setAttribute("aria-expanded", String(!agentsMenu.hidden));
      } else if (itemId === "status" && !host.conductorUI?.enabled) {
        const run = runState();
        item.dataset.state = run.state;
        // Running or stopping with nothing else to say repeats the progress line above the composer; status.css hides it
        // while that line shows (orca-keys, area 6). Helpers or queued messages beside it keep it shown.
        item.toggleAttribute("data-progress-echo", ["running", "cancelling"].includes(run.state) && !run.asking && !run.failing && !run.helpers && !run.queued);
        item.title = runStateTitle(run);
        item.setAttribute("aria-description", item.title);
      } else if (itemId === "context" && state.contextUsedTokens !== undefined && state.contextWindowTokens > 0) {
        if (!host.conductorUI?.enabled) renderContextStatus(item);
      } else if (itemId === "fiveHourRemaining" || itemId === "weeklyRemaining") {
        const window = itemId === "fiveHourRemaining" ? "fiveHour" : "weekly";
        const limits = accountLimits();
        renderRemainingMeter(item, label, Math.max(0, 100 - limits[window + "UsedPercent"]) / 100, catalog[itemId][0]);
        if (safeResetsAtOrUndefined(limits[window + "ResetsAt"]) !== undefined) {
          item.title = catalog[itemId][1] + " · " + t(window === "fiveHour" ? "ui.5h.reset" : "ui.wk.reset") + formatResetsAt(limits[window + "ResetsAt"]);
          item.setAttribute("aria-description", item.title);
        }
      }
      if (host.conductorUI?.enabled && ["agents", "context", "status"].includes(itemId)) {
        item.setAttribute("role", "button"); item.setAttribute("aria-haspopup", "dialog");
        item.title = label; item.setAttribute("aria-description", label); item.removeAttribute("aria-expanded");
      }
      if (STATUS_ICONS[itemId]) {
        const icon = statusIcon(itemId, itemId === "status" && item.dataset.state ? RUN_STATE_ICONS[item.dataset.state] : undefined);
        // The Work-unit and offline runtime icons carry the activity colour the former dot did.
        if ((itemId === "agents" && state.role === "main") || (itemId === "runtime" && !state.runtimeAvailable)) icon.classList.add("status-indicator");
        item.prepend(icon);
      }
    }
    for (const [id, item] of host.statusElements) {
      if (!retained.has(id)) { item.remove(); host.statusElements.delete(id); }
    }
    if (focusedId && document.activeElement?.dataset.itemId !== focusedId) statusBar.querySelector('[data-item-id="' + focusedId + '"]')?.focus();
    refreshStatusPreview();
  }


  // Settings edit either status bar; the shown one follows the chat's role and mode. Each list is saved apart.
  function setStatusItems(items, scope = statusScope()) {
    const performer = scope === "performer";
    const normalized = normalizeStatusItems(items);
    if (performer) state.performerStatusItems = normalized.filter(id => offered(id, scope));
    else state.statusItems = normalized;
    renderStatusBar();
    renderStatusCatalog();
    persist();
    if (performer) vscode.postMessage({ type: "status.reorder", items: state.performerStatusItems, scope: "performer" });
    else vscode.postMessage({ type: "status.reorder", items: state.statusItems });
  }

  function reorderStatus(sourceId, targetId, after = false, scope = statusScope()) {
    const items = activeStatusItems(scope).slice();
    if (sourceId === targetId || !items.includes(sourceId) || !items.includes(targetId)) return;
    items.splice(items.indexOf(sourceId), 1);
    items.splice(items.indexOf(targetId) + (after ? 1 : 0), 0, sourceId);
    setStatusItems(items, scope);
  }

  function moveStatus(itemId, offset, order, scope = statusScope()) {
    const visible = order || activeStatusItems(scope).filter(statusItemAvailable);
    const index = visible.indexOf(itemId);
    const target = visible[index + offset];
    if (index >= 0 && target) reorderStatus(itemId, target, offset > 0, scope);
  }

  function clearStatusDropTargets() {
    for (const element of document.querySelectorAll(".status-drop-before, .status-drop-after")) {
      element.classList.remove("status-drop-before", "status-drop-after");
    }
  }

  let dragScope;
  // Settings rows pass the column's own list; status bar items reorder the shown one.
  function bindStatusDrag(element, itemId, vertical, listScope) {
    const scope = () => listScope ?? statusScope();
    element.draggable = true;
    element.addEventListener("dragstart", function (event) {
      if (!activeStatusItems(scope()).includes(itemId)) { event.preventDefault(); return; }
      host.statusDragId = itemId;
      dragScope = scope();
      event.stopPropagation();
      event.dataTransfer?.setData("text/status-item", itemId);
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
      element.classList.add("dragging");
    });
    element.addEventListener("dragend", function () {
      host.statusDragId = undefined;
      dragScope = undefined;
      element.classList.remove("dragging");
      clearStatusDropTargets();
      if (host.statusRenderPending) { host.statusRenderPending = false; renderStatusBar(); renderStatusCatalog(); }
    });
    function isAfter(event) {
      const rect = element.getBoundingClientRect();
      return vertical ? event.clientY > rect.top + rect.height / 2 : event.clientX > rect.left + rect.width / 2;
    }
    element.addEventListener("dragover", function (event) {
      if (!host.statusDragId || host.statusDragId === itemId || dragScope !== scope() || !activeStatusItems(scope()).includes(itemId)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      clearStatusDropTargets();
      element.classList.add(isAfter(event) ? "status-drop-after" : "status-drop-before");
    });
    element.addEventListener("dragleave", function (event) {
      if (!element.contains(event.relatedTarget)) element.classList.remove("status-drop-before", "status-drop-after");
    });
    element.addEventListener("drop", function (event) {
      const sourceId = host.statusDragId;
      if (!sourceId || dragScope !== scope() || event.dataTransfer?.getData("text/status-item") !== sourceId) return;
      event.preventDefault();
      event.stopPropagation();
      host.statusDragId = undefined;
      dragScope = undefined;
      host.statusRenderPending = false;
      clearStatusDropTargets();
      reorderStatus(sourceId, itemId, isAfter(event), scope());
    });
  }

  // Both status bars are edited side by side (Human request 2026-10-28, message 6b9c1eda): each side lists its shown
  // items numbered in status bar order, left to right, and below them only the items it can still add (message
  // bde65cac), so a selected item is never listed twice.
  function renderStatusCatalog() {
    if (host.statusDragId) { host.statusRenderPending = true; return; }
    if (statusSettings.hidden || statusCatalogList.closest("[hidden]")) return;
    const focusKey = statusCatalogList.contains(document.activeElement) ? document.activeElement.dataset.focusKey : undefined;
    statusCatalogList.replaceChildren();
    // The catalog is fixed: every item stays listed so settings do not shift with model or run state.
    // Availability only decides whether a selected item currently appears in the status bar.
    statusCatalogList.dataset.available = availabilityKey();
    const columns = document.createElement("div");
    columns.className = "status-scope-columns";
    // Shown lists form the first grid row and available lists the second, so both "Available" headings line up.
    for (const shown of [true, false]) {
      for (const scope of statusScopes) {
        const visible = activeStatusItems(scope).slice();
        const column = document.createElement("section");
        column.className = shown ? "status-scope-column" : "status-available-column";
        column.dataset.scope = scope;
        column.setAttribute("aria-label", t("ui.status.scope." + scope) + (shown ? "" : " · " + t("ui.available")));
        const heading = document.createElement("h3");
        heading.className = "status-catalog-heading";
        heading.textContent = shown ? t("ui.status.scope." + scope) + " · " + visible.length : t("ui.available");
        column.append(heading);
        if (shown) visible.forEach((id, index) => column.append(createShownRow(id, index, visible, scope)));
        else {
          const list = document.createElement("div");
          list.className = "status-available-list";
          for (const id of Object.keys(statusCatalog())) {
            if (offered(id, scope) && !visible.includes(id)) list.append(createAvailableRow(id, scope));
          }
          column.append(list);
        }
        columns.append(column);
      }
    }
    // Each side's own actions (Human request 2026-10-28, message dd014674): its defaults, clearing it, and copying it to
    // the other bar, which drops items that bar never offers.
    for (const scope of statusScopes) {
      const other = scope === "conductor" ? "performer" : "conductor";
      const actions = document.createElement("div");
      actions.className = "status-side-actions";
      actions.dataset.scope = scope;
      const visible = activeStatusItems(scope);
      const defaults = scope === "conductor" ? defaultStatusItems : defaultPerformerStatusItems;
      for (const [action, label, items, disabled] of [
        ["defaults", t("ui.status.side.defaults"), defaults, JSON.stringify(visible) === JSON.stringify(defaults)],
        ["clear", t("ui.status.side.clear"), [], visible.length === 0],
        ["copy", t("ui.status.side.copy." + other), visible, JSON.stringify(visible.filter(id => offered(id, other))) === JSON.stringify(activeStatusItems(other))]
      ]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "status-side-action maestro-button af-button--small";
        button.dataset.action = action;
        button.dataset.focusKey = scope + "-" + action;
        button.textContent = label;
        button.setAttribute("aria-label", t("ui.status.scope." + scope) + ": " + label);
        button.disabled = disabled;
        button.addEventListener("click", function () { setStatusItems(items.slice(), action === "copy" ? other : scope); });
        actions.append(button);
      }
      columns.append(actions);
    }
    statusCatalogList.append(columns);
    if (focusKey) {
      const target = statusCatalogList.querySelector('[data-focus-key="' + focusKey + '"]');
      // A disabled order button hands focus to its row's checkbox; a disabled side action to its first enabled sibling.
      (target?.disabled ? target.closest(".status-catalog-row")?.querySelector("input") ?? target.parentElement.querySelector("button:not(:disabled)") : target)?.focus();
    }
  }

  function createStatusCheckbox(id, scope, checked, label) {
    const control = document.createElement("span");
    control.className = "status-checkbox";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = checked;
    checkbox.dataset.scope = scope;
    checkbox.dataset.focusKey = scope + "-" + id + "-select";
    checkbox.setAttribute("aria-label", label);
    checkbox.setAttribute("aria-description", statusCatalog()[id][1]);
    checkbox.addEventListener("change", function () {
      setStatusItems(checkbox.checked ? [...activeStatusItems(scope), id] : activeStatusItems(scope).filter(item => item !== id), scope);
    });
    const check = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    check.setAttribute("viewBox", "0 0 16 16");
    check.setAttribute("aria-hidden", "true");
    check.setAttribute("focusable", "false");
    const checkPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    checkPath.setAttribute("d", "m3 8 3 3 7-7");
    check.append(checkPath);
    control.append(checkbox, check);
    return control;
  }

  function createStatusPreview(id) {
    const available = statusItemAvailable(id);
    const preview = document.createElement("span");
    preview.className = "status-preview";
    preview.dataset.previewId = id;
    if (available) { preview.textContent = statusLabel(id); return preview; }
    // "Not shown now" says why in a ? tip next to it (live audit #20; help text becomes tips, Human 2026-12-03 d9579d68).
    const text = document.createElement("span");
    text.className = "status-preview-text";
    text.textContent = t("ui.status.item.unavailable");
    preview.append(text, globalThis.AgentFactoryComponents.helpTip(t("ui.status.item.unavailable.hint"), { label: t("ui.status.item.unavailable.why") }));
    return preview;
  }

  function createShownRow(id, index, visible, scope) {
    const row = document.createElement("div");
    row.className = "status-catalog-row";
    row.dataset.itemId = id;
    row.dataset.scope = scope;
    row.dataset.selected = "true";
    row.dataset.available = String(statusItemAvailable(id));
    // The number is the item's place in the status bar, counted from the left.
    const order = document.createElement("span");
    order.className = "status-order-number";
    order.textContent = String(index + 1);
    const label = document.createElement("label");
    const name = document.createElement("span");
    name.textContent = statusCatalog()[id][0];
    label.append(createStatusCheckbox(id, scope, true, t("ui.status.scope." + scope) + " " + (index + 1) + ": " + statusCatalog()[id][0]), name);
    label.title = statusCatalog()[id][1];
    const actions = document.createElement("div");
    actions.className = "status-order-actions";
    for (const [offset, title] of [[-1, t("ui.earlier")], [1, t("ui.later")]]) {
      const button = document.createElement("button");
      button.type = "button";
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.setAttribute("viewBox", "0 0 16 16");
      icon.setAttribute("aria-hidden", "true");
      icon.setAttribute("focusable", "false");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", offset < 0 ? "m4 10 4-4 4 4" : "m4 6 4 4 4-4");
      icon.append(path);
      button.append(icon);
      button.title = title + t("ui.move");
      button.dataset.focusKey = scope + "-" + id + "-" + offset;
      button.setAttribute("aria-label", statusCatalog()[id][0] + " " + title + t("ui.move"));
      button.disabled = index + offset < 0 || index + offset >= visible.length;
      button.addEventListener("click", function () { moveStatus(id, offset, visible, scope); });
      actions.append(button);
    }
    row.append(order, label, createStatusPreview(id), actions);
    bindStatusDrag(row, id, true, scope);
    return row;
  }

  function createAvailableRow(id, scope) {
    const row = document.createElement("div");
    row.className = "status-catalog-row";
    row.dataset.itemId = id;
    row.dataset.scope = scope;
    row.dataset.selected = "false";
    row.dataset.available = String(statusItemAvailable(id));
    const label = document.createElement("label");
    const name = document.createElement("span");
    name.textContent = statusCatalog()[id][0];
    label.append(createStatusCheckbox(id, scope, false, t("ui.status.scope." + scope) + ": " + statusCatalog()[id][0]), name);
    label.title = statusCatalog()[id][1];
    // No preview here: the value shows in the list above once the item is chosen (message 4e1464e1).
    row.append(label);
    return row;
  }

  function refreshStatusPreview() {
    if (statusSettings.hidden || statusCatalogList.closest("[hidden]")) return;
    if (statusCatalogList.dataset.available !== availabilityKey()) renderStatusCatalog();
    for (const preview of statusCatalogList.querySelectorAll("[data-preview-id]")) {
      if (statusItemAvailable(preview.dataset.previewId)) preview.textContent = statusLabel(preview.dataset.previewId);
    }
  }
  function availabilityKey() {
    return Object.keys(statusCatalog()).filter(statusItemAvailable).join(",");
  }
  function closeStatusSettings() {
    if (host.settingsHome) return;
    // Chat-local preferences are opened from the model menu; return to its visible trigger.
    if (statusSettings.hidden) return;
    statusSettings.hidden = true;
    modelButton.focus();
  }
  // The conductor and performer status bars are kept apart (Human request 2026-10-18, message 97810a9c). A performer
  // chat, or a Main chat in performer mode, shows the performer list; that list never offers conductor-only items.
  // Either chat edits both lists (Human request 2026-10-19, message 5a31f38b).
  const statusScopes = ["conductor", "performer"];
  const conductorOnly = ["agents", "agentsTotal"];
  const ACCOUNT_LIMIT_ITEMS = ["fiveHour", "fiveHourRemaining", "weekly", "weeklyRemaining", "fiveHourReset", "weeklyReset"];
  const mainChatOnly = ["task", "goal", "goalTokens", "goalTime", "goalBudget", "queue"];
  // The status bar this chat shows.
  function statusScope() {
    if (host.conductorUI?.enabled) return "conductor";
    // A conductor chat keeps the conductor bar although its owner sessions work directly (Human decision 2026-11-10).
    const conductor = typeof conducting === "function" ? conducting() : enterAction() === "orchestrate";
    return state.role !== "main" || !conductor ? "performer" : "conductor";
  }
  function offered(id, scope = statusScope()) {
    return scope === "conductor" || (!conductorOnly.includes(id) && (state.role === "main" || !mainChatOnly.includes(id)));
  }
  function activeStatusItems(scope = statusScope()) {
    return scope === "conductor" ? state.statusItems : (state.performerStatusItems ?? defaultPerformerStatusItems).filter(id => offered(id, scope));
  }

  function statusItemAvailable(id) {
    if (host.conductorUI?.enabled) {
      if (["status", "agents", "queue", "context"].includes(id)) return true;
      if (["agent", "role", "agentsTotal", "contextUsed", "contextRemainingTokens", "contextUsedPercent", "contextWindow", "elapsed", "goal", "goalTokens", "goalBudget", "goalTime"].includes(id)) return false;
    }
    // The conductor chat's [전체] tab names no session, so no one provider's account limits (Human 2026-11-12).
    if (host.conductorAllTab?.() && ACCOUNT_LIMIT_ITEMS.includes(id)) return false;
    const main = state.role === "main";
    const hasUsage = safeCountOrUndefined(state.contextUsedTokens) !== undefined;
    const hasWindow = state.contextWindowTokens > 0;
    const supported = currentCapabilities();
    const limits = accountLimits();
    switch (id) {
      case "context": case "contextRemainingTokens": case "contextUsedPercent": return hasUsage && hasWindow;
      case "contextUsed": return hasUsage;
      case "contextWindow": return hasWindow;
      case "fiveHour": case "fiveHourRemaining": return safePercentOrUndefined(limits.fiveHourUsedPercent) !== undefined;
      case "weekly": case "weeklyRemaining": return safePercentOrUndefined(limits.weeklyUsedPercent) !== undefined;
      case "fiveHourReset": return safeResetsAtOrUndefined(limits.fiveHourResetsAt) !== undefined;
      case "weeklyReset": return safeResetsAtOrUndefined(limits.weeklyResetsAt) !== undefined;
      case "agents": case "agentsTotal": return main && state.workUnitsKnown;
      case "goalTokens": return main && !host.goalError && safeCountOrUndefined(host.nativeGoal?.tokensUsed) !== undefined;
      case "goalTime": return main && !host.goalError && safeCountOrUndefined(host.nativeGoal?.timeUsedSeconds) !== undefined;
      case "goalBudget": return main && !host.goalError && safeCountOrUndefined(host.nativeGoal?.tokenBudget) !== undefined;
      case "goal": return main && !host.goalError && Boolean(host.nativeGoal || supported.goal);
      case "task": return main;
      case "model": if (state.role !== "main") return true; return Boolean(supported.model);
      case "reasoning": case "fast": return Boolean(supported[id]);
      case "elapsed": return Boolean(state.running && state.runStartedAt);
      case "project": return Boolean(state.projectName || chatWorkUnits.conversationWorktree?.workingDirectory);
      case "branch": return Boolean(state.branch);
      case "execution": return Boolean(state.permissionMode || state.executionMode);
      default: return true;
    }
  }
  function statusLabel(itemId) {
    const projected = host.conductorUI?.statusLabel(itemId);
    if (projected !== undefined) return projected;
    const pipeline = host.pipelineStatus?.statusLabel(itemId);
    if (pipeline !== undefined) return pipeline;
    const main = state.role === "main";
    const count = value => safeCountOrUndefined(value) === undefined ? "—" : value.toLocaleString(uiLocale());
    const goalLabels = { active: t("ui.active.a733b8"), paused: t("ui.paused"), blocked: t("ui.awaiting.input"), usageLimited: t("ui.usage.limit"), budgetLimited: t("ui.budget.limit"), complete: t("ui.done") };
    const executionLabels = { "cli-default": t("ui.cli.default"), "workspace-write": t("ui.workspace"), "danger-full-access": t("ui.full.access"), bypass: t("ui.full.bypass"), "read-only": t("ui.read.only") };
    const supported = currentCapabilities();
    const limits = accountLimits();
    const labels = {
      agent: state.title,
      status: runStateLabel(runState()),
      role: { main: t("ui.main"), work: t("ui.work"), verification: t("ui.verify") }[state.role],
      agents: main ? state.workUnitsKnown ? [t("status.agents", state.workUnits.workActive, state.workUnits.verificationActive),
        state.childAgents.some(agent => agent.status === "needs-human-decision") ? t("ui.agents.decisions", state.childAgents.filter(agent => agent.status === "needs-human-decision").length) : "",
        state.childAgents.some(agent => agent.status === "failed") ? t("ui.agents.failures", state.childAgents.filter(agent => agent.status === "failed").length) : ""].filter(Boolean).join(" · ") : t("ui.agents") : t("ui.agents.main.only"),
      agentsTotal: main ? t("ui.calls") + (state.workUnitsKnown ? count(state.workUnits.totalCalled) : "—") : t("ui.calls.main.only"),
      project: t(chatWorkUnits.conversationWorktree?.worktree && chatWorkUnits.conversationWorktree.worktree.phase !== "merged" ? "worktree.status.tree" : "worktree.status.home"),
      branch: state.branch || "—",
      context: contextStatusLabel(),
      contextUsed: contextUsedStatusLabel(),
      contextRemainingTokens: contextRemainingTokensLabel(),
      contextUsedPercent: contextUsedPercentLabel(),
      contextWindow: t("ui.ctx.window") + (state.contextWindowTokens > 0 ? count(state.contextWindowTokens) : "—") + t("ui.tokens"),
      fiveHour: t("ui.5h.used") + (limits.fiveHourUsedPercent === undefined ? "—" : formatPercent(limits.fiveHourUsedPercent)),
      fiveHourRemaining: t("ui.5h.left") + (limits.fiveHourUsedPercent === undefined ? "—" : formatPercent(100 - limits.fiveHourUsedPercent)),
      weekly: t("ui.wk.used") + (limits.weeklyUsedPercent === undefined ? "—" : formatPercent(limits.weeklyUsedPercent)),
      weeklyRemaining: t("ui.wk.left") + (limits.weeklyUsedPercent === undefined ? "—" : formatPercent(100 - limits.weeklyUsedPercent)),
      fiveHourReset: t("ui.5h.reset") + formatResetsAt(limits.fiveHourResetsAt),
      weeklyReset: t("ui.wk.reset") + formatResetsAt(limits.weeklyResetsAt),
      elapsed: state.running && state.runStartedAt ? t("ui.elapsed") + formatElapsed(Math.max(0, Date.now() - state.runStartedAt)) : t("ui.elapsed.54e60c"),
      queue: t("ui.queue") + Math.max(state.queueCount, (state.pendingRequests || []).length),
      runtime: state.runtimeAvailable ? t("ui.runtime.online") : t("ui.runtime.offline"),
      model: t("ui.model.b32422") + (state.role !== "main" ? state.capturedRun?.model || t("flow.model.unavailable") : supported.model ? host.chatAgentSettings.sessionAgentValue("model", (typeof singleSettings === "function" ? singleSettings() : enterAction() === "direct")) || t("ui.default") : t("ui.unknown")),
      reasoning: t("ui.reasoning.529e9c") + (supported.reasoning ? reasoningDisplayLabel(host.chatAgentSettings.sessionAgentValue("reasoningEffort", (typeof singleSettings === "function" ? singleSettings() : enterAction() === "direct"))) : t("ui.unknown")),
      fast: t("ui.fast.314aef") + (host.chatAgentSettings.sessionSupports("fast", (typeof singleSettings === "function" ? singleSettings() : enterAction() === "direct")) ? host.chatAgentSettings.sessionAgentValue("fast", (typeof singleSettings === "function" ? singleSettings() : enterAction() === "direct")) === true ? t("ui.on") : t("ui.off") : t("ui.unknown")),
      task: main ? t("ui.task") + taskModeNames()[enterAction()]?.replaceAll(t("ui.verification"), t("ui.verify")) : t("ui.task.main.only"),
      execution: t("ui.perms") + (state.permissionMode && state.capabilities?.permissions ? t("permission.mode." + state.permissionMode) : executionLabels[state.executionMode] || "—"),
      goal: !main ? t("ui.goal.main.only") : host.goalError ? t("ui.goal.0c4444") : host.nativeGoal ? t("ui.goal.8c9d70") + (goalLabels[host.nativeGoal.status] || "—") : t("ui.goal.8c9d70") + t("ui.off"),
      goalTokens: t("ui.goal.used") + (main && !host.goalError ? count(host.nativeGoal?.tokensUsed) : "—") + t("ui.tokens"),
      goalBudget: t("ui.goal.budget") + (main && !host.goalError ? count(host.nativeGoal?.tokenBudget) : "—") + t("ui.tokens"),
      goalTime: t("ui.goal.time") + (main && !host.goalError && safeCountOrUndefined(host.nativeGoal?.timeUsedSeconds) !== undefined ? formatElapsed(host.nativeGoal.timeUsedSeconds * 1000) : "—")
    };
    return labels[itemId] || itemId;
  }

  function queuedCount() {
    return Math.max(state.queueCount, (state.pendingRequests || []).length);
  }
  // The status item says one state, the first of rules/run-status.js chatStatus.order that holds, and adds the helpers
  // still working and the queued messages unless their own items are shown (single-chat package C, 2026-12-03). The
  // facts are the host's: the run's observed status (whose failure the progress line shows too), the pending decision
  // and the helper agents of the plugin's screen snapshots. An owner's chat also says how many of its helpers wait for an
  // answer or failed, counted as the helper dock counts them; a helper's own window says the state of the run it shows
  // (helper screens L7).
  const RUN_STATE_LABELS = { cancelling: "ui.cancellation.requested", decision: "ui.awaiting.input", running: "ui.running.73989d",
    failed: "feedback.failed", offline: "ui.offline", helperQuestion: "ui.status.helpers.question", helperFailed: "ui.status.helpers.failed",
    helpers: "ui.status.helpers.working", idle: "ui.idle" };
  const RUN_STATE_NOTES = { cancelling: "ui.cancellation.requested.note", running: "ui.status.note.running", failed: "ui.status.note.failed",
    helperQuestion: "ui.status.note.helpers.question", helperFailed: "ui.status.note.helpers.failed", helpers: "ui.status.note.helpers" };
  const RUN_STATE_COUNTS = { helperQuestion: "asking", helperFailed: "failing", helpers: "helpers" };
  function runState() {
    const helpers = state.workUnitsKnown ? safeCountOrUndefined(state.workUnits.activeUnits) ?? 0 : 0;
    const counts = state.role === "main" ? host.chatHelperDock?.counts?.() : undefined;
    const asking = safeCountOrUndefined(counts?.question) ?? 0, failing = safeCountOrUndefined(counts?.failed) ?? 0;
    const session = host.chatHelperSession?.sessionState?.();
    const holds = { cancelling: state.cancellationRequested, decision: Boolean(state.pendingDecisionRunId) || session?.kind === "question",
      running: state.running || ["working", "starting"].includes(session?.kind),
      failed: (!state.running && state.chatFeedback === "failed") || session?.kind === "failed", offline: !state.runtimeAvailable,
      helperQuestion: asking > 0, helperFailed: failing > 0, helpers: helpers > 0, ended: ["done", "stopped"].includes(session?.kind), idle: true };
    const shown = activeStatusItems().filter(statusItemAvailable);
    const run = { state: globalThis.AgentFactoryRunStatus.chatStatus.order.find(id => holds[id]), asking, failing,
      helpers: shown.includes("agents") ? 0 : helpers, queued: shown.includes("queue") ? 0 : queuedCount(),
      ...(session ? { session: session.labelKey } : {}) };
    return run;
  }
  function runStateLabel(run) {
    const parts = [run.state === "ended" ? t(run.session) : t(RUN_STATE_LABELS[run.state], run[RUN_STATE_COUNTS[run.state]])];
    // Helpers that need 사용자님 come before the ones still at work, whatever state leads.
    if (run.asking > 0 && run.state !== "helperQuestion") parts.push(t("ui.status.helpers.question", run.asking));
    if (run.failing > 0 && run.state !== "helperFailed") parts.push(t("ui.status.helpers.failed", run.failing));
    // Beside helpers that need 사용자님, the ones still at work are said to be working.
    if (run.helpers > 0 && run.state !== "helpers") parts.push(t(["helperQuestion", "helperFailed"].includes(run.state) ? "ui.status.helpers.working" : "ui.status.helpers", run.helpers));
    if (run.queued > 0) parts.push(t("ui.status.queued", run.queued));
    // Idle says nothing the counts beside it do not.
    return (run.state === "idle" && parts.length > 1 ? parts.slice(1) : parts).join(" · ");
  }
  function runStateTitle(run) {
    const note = RUN_STATE_NOTES[run.state];
    return [statusCatalog().status[1], note && t(note, run[RUN_STATE_COUNTS[run.state]] ?? run.helpers),
      run.asking > 0 && run.state !== "helperQuestion" && t("ui.status.note.helpers.question", run.asking),
      run.failing > 0 && run.state !== "helperFailed" && t("ui.status.note.helpers.failed", run.failing),
      run.queued > 0 && t("ui.status.note.queued", run.queued)].filter(Boolean).join("\n");
  }
  // Each second of a run changes only the elapsed item's text, so its leading icon stays.
  function tickElapsed() {
    const elapsedItem = statusBar.querySelector('[data-item-id="elapsed"]');
    if (!elapsedItem) return false;
    const label = statusLabel("elapsed");
    const text = [...elapsedItem.childNodes].find(node => node.nodeType === Node.TEXT_NODE);
    if (text) text.nodeValue = label; else elapsedItem.append(label);
    elapsedItem.setAttribute("aria-label", label + t("ui.move.with.alt.left.right"));
    return true;
  }

  return {
    renderStatusBar, closeStatusSettings, renderStatusCatalog, statusLabel, refreshStatusPreview,
    setStatusItems, tickElapsed
  };
};
