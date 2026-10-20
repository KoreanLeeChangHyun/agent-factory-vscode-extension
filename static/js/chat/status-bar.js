globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.statusBar = function (host) {
  "use strict";

  const {
    chatBot, statusBar, statusCatalog, state, uiLocale, agentsMenu, t, renderContextStatus, renderRemainingMeter, accountLimits,
    normalizeStatusItems, persist, vscode, statusSettings, statusCatalogList, defaultPerformerStatusItems,
    statusSettingsButton, safeCountOrUndefined, currentCapabilities, safePercentOrUndefined,
    safeResetsAtOrUndefined, chatWorkUnits, contextStatusLabel, contextUsedStatusLabel,
    contextRemainingTokensLabel, contextUsedPercentLabel, formatPercent, formatResetsAt,
    formatElapsed, reasoningDisplayLabel, taskModeNames, enterAction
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
  function statusIcon(itemId) {
    const ns = "http://www.w3.org/2000/svg";
    const icon = document.createElementNS(ns, "svg");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    icon.classList.add("status-icon");
    for (const [kind, ...values] of STATUS_ICONS[itemId] || []) {
      const shape = document.createElementNS(ns, kind);
      if (kind === "path") shape.setAttribute("d", values[0]);
      else { shape.setAttribute("cx", String(values[0])); shape.setAttribute("cy", String(values[1])); shape.setAttribute("r", String(values[2])); }
      icon.append(shape);
    }
    return icon;
  }

  function renderStatusBar() {
    if (chatBot.botRenderKey !== chatBot.factoryBotKey()) chatBot.renderFactoryBot();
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
      const renderKey = JSON.stringify([label, catalog[itemId], uiLocale(),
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
      for (const attr of ["role", "aria-haspopup", "aria-expanded", "data-active"]) item.removeAttribute(attr);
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
        const icon = statusIcon(itemId);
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


  // Settings edit the chosen status bar; the shown one follows the chat's role and mode. Each list is saved apart.
  function setStatusItems(items, scope = editingScope()) {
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

  function reorderStatus(sourceId, targetId, after = false, scope = editingScope()) {
    const items = activeStatusItems(scope).slice();
    if (sourceId === targetId || !items.includes(sourceId) || !items.includes(targetId)) return;
    items.splice(items.indexOf(sourceId), 1);
    items.splice(items.indexOf(targetId) + (after ? 1 : 0), 0, sourceId);
    setStatusItems(items, scope);
  }

  function moveStatus(itemId, offset, order, scope = editingScope()) {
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
  function bindStatusDrag(element, itemId, vertical) {
    const scope = () => vertical ? editingScope() : statusScope();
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

  function renderStatusCatalog() {
    if (host.statusDragId) { host.statusRenderPending = true; return; }
    // Opening the settings starts with the status bar this chat shows (following its mode); once the picker chooses,
    // that choice is edited until the settings close.
    if (statusSettings.hidden) { editScope = undefined; return; }
    const focusKey = statusCatalogList.contains(document.activeElement) ? document.activeElement.dataset.focusKey : undefined;
    statusCatalogList.replaceChildren();
    // The catalog is fixed: every item stays listed so settings do not shift with model or run state.
    // Availability only decides whether a selected item currently appears in the status bar.
    const scope = editingScope();
    const live = scope === statusScope();
    const visible = activeStatusItems(scope).slice();
    const ids = [...visible, ...Object.keys(statusCatalog()).filter(id => offered(id, scope) && !visible.includes(id))];
    statusCatalogList.dataset.available = availabilityKey();
    statusCatalogList.dataset.scope = scope;
    statusCatalogList.dataset.live = String(live);
    statusCatalogList.append(createScopePicker(scope));
    let previousGroup;
    for (const id of ids) {
      const selected = visible.includes(id);
      if (previousGroup !== selected) {
        const heading = document.createElement("h3");
        heading.className = "status-catalog-heading";
        // The picker above names whose status bar is being edited.
        heading.textContent = selected ? t("ui.visible") + visible.length : t("ui.available");
        statusCatalogList.append(heading);
        previousGroup = selected;
      }
      const row = document.createElement("div");
      row.className = "status-catalog-row";
      row.dataset.itemId = id;
      row.dataset.selected = String(selected);
      // Another role's status bar has no live values in this chat, so its previews never show this chat's values.
      const available = live && statusItemAvailable(id);
      row.dataset.available = String(available);
      const label = document.createElement("label");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = selected;
      checkbox.dataset.focusKey = id + "-select";
      checkbox.addEventListener("change", function () {
        setStatusItems(checkbox.checked ? [...activeStatusItems(scope), id] : activeStatusItems(scope).filter(item => item !== id), scope);
      });
      const name = document.createElement("span");
      name.textContent = statusCatalog()[id][0];
      const checkboxControl = document.createElement("span");
      checkboxControl.className = "status-checkbox";
      const check = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      check.setAttribute("viewBox", "0 0 16 16");
      check.setAttribute("aria-hidden", "true");
      check.setAttribute("focusable", "false");
      const checkPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
      checkPath.setAttribute("d", "m3 8 3 3 7-7");
      check.append(checkPath);
      checkboxControl.append(checkbox, check);
      label.append(checkboxControl, name);
      label.title = statusCatalog()[id][1];
      checkbox.setAttribute("aria-description", statusCatalog()[id][1]);
      const preview = document.createElement("span");
      preview.className = "status-preview";
      preview.dataset.previewId = id;
      preview.textContent = !live ? t("ui.status.preview.other.scope") : available ? statusLabel(id) : t("ui.status.item.unavailable");
      if (!live) preview.title = t("ui.status.preview.other.scope.hint", t("ui.status.scope." + scope));
      else if (!available) preview.title = t("ui.status.item.unavailable.hint");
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
        button.dataset.focusKey = id + "-" + offset;
        button.setAttribute("aria-label", statusCatalog()[id][0] + " " + title + t("ui.move"));
        const index = visible.indexOf(id);
        button.disabled = !selected || index + offset < 0 || index + offset >= visible.length;
        button.addEventListener("click", function () { moveStatus(id, offset, visible, scope); });
        actions.append(button);
      }
      actions.hidden = !selected;
      row.append(label, actions, preview);
      if (selected) bindStatusDrag(row, id, true);
      statusCatalogList.append(row);
    }
    if (focusKey) {
      const target = statusCatalogList.querySelector('[data-focus-key="' + focusKey + '"]');
      (target?.disabled ? target.closest(".status-catalog-row").querySelector("input") : target)?.focus();
    }
  }

  function refreshStatusPreview() {
    if (statusSettings.hidden) { editScope = undefined; return; }
    if (statusCatalogList.dataset.available !== availabilityKey() || statusCatalogList.dataset.live !== String(editingScope() === statusScope())) {
      renderStatusCatalog();
    }
    if (editingScope() !== statusScope()) return;
    for (const preview of statusCatalogList.querySelectorAll("[data-preview-id]")) {
      if (statusItemAvailable(preview.dataset.previewId)) preview.textContent = statusLabel(preview.dataset.previewId);
    }
  }
  function availabilityKey() {
    const scope = editingScope();
    return Object.keys(statusCatalog()).filter(id => offered(id, scope) && statusItemAvailable(id)).join(",");
  }

  // Either chat edits both status bars (Human request 2026-10-19, message 5a31f38b). The common settings select
  // chooses the target only; the chat's role and mode stay as they are.
  function createScopePicker(scope) {
    const picker = document.createElement("label");
    picker.className = "general-language status-scope-picker";
    const name = document.createElement("span");
    name.textContent = t("ui.status.bar");
    const select = document.createElement("select");
    select.dataset.focusKey = "status-scope";
    select.setAttribute("aria-label", t("ui.status.bar"));
    for (const value of ["conductor", "performer"]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = t("ui.status.scope." + value);
      select.append(option);
    }
    select.value = scope;
    select.addEventListener("change", function () {
      editScope = select.value === "conductor" ? "conductor" : "performer";
      renderStatusCatalog();
    });
    picker.append(name, select);
    return picker;
  }

  function closeStatusSettings() {
    // Other menus close this one before opening; focus returns to the status button only when this menu was open.
    if (statusSettings.hidden) return;
    statusSettings.hidden = true;
    editScope = undefined;
    statusSettingsButton.setAttribute("aria-expanded", "false");
    statusSettingsButton.focus();
  }
  // The conductor and performer status bars are kept apart (Human request 2026-10-18, message 97810a9c). A performer
  // chat, or a Main chat in performer mode, shows and edits the performer list; it never offers conductor-only items.
  const conductorOnly = ["agents", "agentsTotal"];
  const mainChatOnly = ["task", "goal", "goalTokens", "goalTime", "goalBudget", "queue"];
  // The status bar this chat shows.
  function statusScope() {
    return state.role !== "main" || enterAction() !== "orchestrate" ? "performer" : "conductor";
  }
  // The status bar the open settings edit: the picker's choice, else the shown one.
  let editScope;
  function editingScope() {
    return statusSettings.hidden ? statusScope() : editScope ?? statusScope();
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
      case "execution": return Boolean(state.executionMode);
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
      status: state.cancellationRequested ? t("ui.cancellation.requested") : state.pendingDecisionRunId ? t("ui.awaiting.input") : state.running ? t("ui.running.73989d") : state.runtimeAvailable ? t("ui.idle") : t("ui.offline"),
      role: { main: t("ui.main"), work: t("ui.work"), verification: t("ui.verify") }[state.role],
      agents: main ? state.workUnitsKnown ? t("status.agents", state.workUnits.workActive, state.workUnits.verificationActive) : t("ui.agents") : t("ui.agents.main.only"),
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
      model: t("ui.model.b32422") + (state.role !== "main" ? state.capturedRun?.model || t("flow.model.unavailable") : supported.model ? host.chatAgentSettings.sessionAgentValue("model", enterAction() === "direct") || t("ui.default") : t("ui.unknown")),
      reasoning: t("ui.reasoning.529e9c") + (supported.reasoning ? reasoningDisplayLabel(host.chatAgentSettings.sessionAgentValue("reasoningEffort", enterAction() === "direct")) : t("ui.unknown")),
      fast: t("ui.fast.314aef") + (supported.fast ? host.chatAgentSettings.sessionAgentValue("fast", enterAction() === "direct") === true ? t("ui.on") : t("ui.off") : t("ui.unknown")),
      task: main ? t("ui.task") + taskModeNames()[enterAction()]?.replaceAll(t("ui.verification"), t("ui.verify")) : t("ui.task.main.only"),
      execution: t("ui.perms") + (executionLabels[state.executionMode] || "—"),
      goal: !main ? t("ui.goal.main.only") : host.goalError ? t("ui.goal.0c4444") : host.nativeGoal ? t("ui.goal.8c9d70") + (goalLabels[host.nativeGoal.status] || "—") : t("ui.goal.8c9d70") + t("ui.off"),
      goalTokens: t("ui.goal.used") + (main && !host.goalError ? count(host.nativeGoal?.tokensUsed) : "—") + t("ui.tokens"),
      goalBudget: t("ui.goal.budget") + (main && !host.goalError ? count(host.nativeGoal?.tokenBudget) : "—") + t("ui.tokens"),
      goalTime: t("ui.goal.time") + (main && !host.goalError && safeCountOrUndefined(host.nativeGoal?.timeUsedSeconds) !== undefined ? formatElapsed(host.nativeGoal.timeUsedSeconds * 1000) : "—")
    };
    return labels[itemId] || itemId;
  }

  return {
    renderStatusBar, closeStatusSettings, renderStatusCatalog, statusLabel, refreshStatusPreview,
    // Callers outside (Restore defaults) act on the status bar being edited, which is the shown one while closed.
    setStatusItems, statusScope: editingScope
  };
};
