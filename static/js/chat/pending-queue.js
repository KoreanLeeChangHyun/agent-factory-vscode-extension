globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.pendingQueue = function (host) {
  "use strict";

  const {
    state, t, pendingQueueRows, vscode, uiLocale,
    hasComposerContent, prompt, renderAll, resizePrompt, persist
  } = host;

  let confirmationTimer;
  const removing = new Map();
  let focusVersion = 0;
  // A delayed Host reply must not undo navigation that happened after the action.
  document.addEventListener("focusin", () => { focusVersion++; });
  document.addEventListener("pointerdown", () => { focusVersion++; });

  // Persisted rows contain UI state; transport snapshots always use the chat.send contract.
  function requestSnapshots(items = state.pendingRequests || []) {
    return items.map(item => ({ type: "chat.send", id: item.id, text: item.text, ...(item.secureInput ? { secureInput: true } : {}),
      attachments: item.attachments.map(({ previewUri, pending, ...reference }) => reference),
      execution: item.execution, ...(item.conductorTarget ? { conductorTarget: item.conductorTarget } : {}) }));
  }

  function confirmationFailed() {
    clearTimeout(confirmationTimer);
    confirmationTimer = undefined;
    for (const item of state.pendingRequests || []) {
      item.rejected = true;
      item.retryable = false;
      item.confirming = false;
      item.hostAcknowledged = false;
    }
    document.getElementById("pending-queue-toggle").setAttribute("aria-expanded", "true");
    renderAll(); persist();
  }

  /** The original text, attachments and captured settings return to the composer unchanged. */
  function restoreToComposer(id) {
    const request = (state.pendingRequests || []).find(function (pending) { return pending.id === id; });
    if (!request) return;
    state.pendingRequests = state.pendingRequests.filter(function (pending) { return pending.id !== id; });
    state.chatFeedback = "restored";
    state.recoveredRequest = { id: request.id, execution: request.execution };
    host.restoreEvidence?.(request.execution.documentContext);
    state.secureInput = request.secureInput === true;
    state.draft = request.text;
    prompt.value = request.text;
    state.attachments = request.attachments;
    state.taskMode = "direct";
    state.businessMode = "normal";
    // The captured model returns to the settings of the mode it was sent with; the other mode keeps its own, and
    // the chat's rows a send does not carry (direct, Resolver) stay as they are.
    const { direct, resolver } = state.agentModels || {};
    state.agentModels = { ...(direct ? { direct } : {}), ...(resolver ? { resolver } : {}), ...(request.execution.agentModels || {}) };
    if (request.execution.taskMode === "direct" && state.role === "main") {
      const model = request.execution.model;
      if (model) {
        state.agentModels.direct = { model, reasoningEffort: request.execution.reasoningEffort, fast: request.execution.fast === true };
        state.agentFastModes = { ...state.agentFastModes, direct: { ...state.agentFastModes?.direct, [model]: request.execution.fast === true } };
      }
    } else {
      state.model = request.execution.model;
      state.reasoning = request.execution.reasoningEffort;
      state.fastMode = request.execution.fast;
    }
    renderAll();
    resizePrompt();
    persist();
  }
  function withdraw(id, restore) {
    if (removing.has(id) || (restore && hasComposerContent())) return;
    const focused = document.activeElement;
    const ownsFocus = focused?.dataset.queueRemove === id || focused?.dataset.queueEdit === id;
    removing.set(id, undefined);
    vscode.postMessage({ type: "queue.remove", id, ...(restore ? { restore: true } : {}) });
    renderPendingQueue();
    removing.set(id, ownsFocus ? focusVersion : undefined);
  }
  /** Move focus after withdrawal only while the user is still completing that action. */
  function handleRemoved(message) {
    const restoreFocus = removing.has(message.id) && removing.get(message.id) === focusVersion && document.hasFocus();
    removing.delete(message.id);
    const ids = (state.pendingRequests || []).map(function (item) { return item.id; });
    const next = ids[ids.indexOf(message.id) + 1] || ids[ids.indexOf(message.id) - 1];
    if (!message.removed) {
      state.chatFeedback = "removeLate";
      renderPendingQueue();
      if (restoreFocus) document.querySelector('[data-queue-remove="' + message.id + '"]')?.focus({ preventScroll: true });
      return;
    }
    if (message.restore && !hasComposerContent()) restoreToComposer(message.id);
    else state.pendingRequests = (state.pendingRequests || []).filter(function (item) { return item.id !== message.id; });
    state.chatFeedback = message.restore ? "restored" : "removed";
    renderAll();
    persist();
    if (!restoreFocus) return;
    const focusTarget = message.restore ? prompt
      : document.querySelector('[data-queue-remove="' + (next || "") + '"]') || document.getElementById("pending-queue-toggle");
    if (focusTarget && !focusTarget.hidden) focusTarget.focus({ preventScroll: true });
    else prompt.focus({ preventScroll: true });
  }
  function checkPendingConfirmations() {
    confirmationTimer = undefined;
    const ids = (state.pendingRequests || []).filter(item => !item.rejected).map(item => item.id);
    if (ids.length) vscode.postMessage({ type: "chat.status", ids, pendingRequests: requestSnapshots(state.pendingRequests.filter(item => ids.includes(item.id))) });
    scheduleConfirmationCheck();
  }
  function scheduleConfirmationCheck() {
    if (confirmationTimer !== undefined || !(state.pendingRequests || []).some(item => !item.rejected)) return;
    confirmationTimer = setTimeout(checkPendingConfirmations, 2000);
  }

  function renderPendingQueue() {
    scheduleConfirmationCheck();
    const queue = document.getElementById("pending-message-queue");
    const toggle = document.getElementById("pending-queue-toggle");
    const label = document.getElementById("pending-queue-label");
    const all = state.pendingRequests || [];
    // Only messages not yet assigned to a conductor wait here; an assigned one waits in that conductor's control
    // center (Human decision 2026-10-20). An assigned send that failed or is unconfirmed is not waiting either: it is
    // listed apart, under its recovery count, so its resend and receipt check stay available.
    const isAssigned = item => {
      const route = state.messageRoutes?.[item.id];
      return Boolean(route?.agentId) && ["completed", "skipped"].includes(route.status);
    };
    const pending = all.filter(item => !isAssigned(item));
    const recovery = all.filter(item => isAssigned(item) && item.rejected);
    const answerable = all.some(function (item) { return !item.rejected; }) && !state.running && Boolean(state.pendingDecisionRunId);
    const shown = pending.length > 0 || recovery.length > 0 || answerable;
    const expanded = shown && toggle.getAttribute("aria-expanded") === "true";
    toggle.hidden = !shown;
    toggle.setAttribute("aria-expanded", String(expanded));
    const listed = pending.concat(recovery);
    const failed = listed.filter(item => item.rejected && item.retryable);
    const unknown = listed.filter(item => item.rejected && !item.retryable);
    const pendingFailed = pending.filter(item => item.rejected && item.retryable).length;
    const pendingUnknown = pending.filter(item => item.rejected && !item.retryable).length;
    const recoveryFailed = recovery.filter(item => item.retryable).length;
    const recoveryText = [recoveryFailed ? t("queue.failedCount", recoveryFailed) : "",
      recovery.length - recoveryFailed ? t("queue.unknownCount", recovery.length - recoveryFailed) : ""].filter(Boolean).join(" · ");
    const pendingText = pending.length || !recovery.length
      ? t(!pending.length ? "queue.count" : pendingFailed === pending.length ? "queue.failedCount" : pendingUnknown === pending.length ? "queue.unknownCount" : "queue.count", pending.length) : "";
    label.textContent = [pendingText, recoveryText].filter(Boolean).join(" · ");
    // Waiting messages line up behind the current run; failed or unconfirmed ones stand still.
    toggle.dataset.flow = !listed.length ? "" : failed.length + unknown.length === listed.length ? "stopped" : "waiting";
    toggle.setAttribute("aria-label", t("queue.items", pending.length) + (recoveryText ? " · " + recoveryText : ""));
    toggle.title = t("queue.expand", pending.length);
    toggle.onclick = function () {
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(open));
      renderPendingQueue();
    };
    queue.hidden = !expanded;
    if (!expanded) {
      if (queue.childNodes.length) queue.replaceChildren();
      pendingQueueRows.clear();
      return;
    }
    const nodes = [];
    // When only assigned sends need recovery, their notice and action follow the recovery heading, not the waiting list.
    const recoveryOnly = recovery.length > 0 && failed.length + unknown.length === recovery.length;
    const recoveryNodes = [];
    if (failed.length || unknown.length) {
      const target = recoveryOnly ? recoveryNodes : nodes;
      const notice = queue.querySelector(".pending-queue-description") || document.createElement("p");
      notice.className = "pending-queue-description";
      notice.setAttribute("role", "status");
      notice.textContent = t(unknown.length ? "queue.unknown" : "queue.failed");
      target.push(notice);
      const action = queue.querySelector("[data-queue-check]") || document.createElement("button");
      action.type = "button";
      action.dataset.queueCheck = "true";
      action.textContent = t(unknown.length ? "queue.checkAgain" : "queue.retry");
      action.onclick = function () {
        const items = unknown.length ? unknown : failed;
        items.forEach(item => { item.rejected = false; item.hostAcknowledged = false; item.confirming = true; });
        vscode.postMessage({ type: "chat.status", ids: items.map(item => item.id),
          pendingRequests: requestSnapshots(items), ...(!unknown.length ? { retry: true } : {}) });
        renderAll(); persist();
      };
      target.push(action);
    }
    if (answerable) {
      // The waiting messages are the Human's reply: send them as the answer instead of leaving them locked behind the question.
      const answer = queue.querySelector("[data-queue-answer]") || document.createElement("button");
      answer.dataset.queueAnswer = "true";
      answer.type = "button";
      answer.textContent = t("ui.send.queued.messages.as.the.answer.now");
      answer.onclick = function () { vscode.postMessage({ type: "queue.answer" }); };
      nodes.push(answer);
    }
    const ids = new Set(listed.map(function (item) { return item.id; }));
    for (const id of pendingQueueRows.keys()) {
      if (!ids.has(id)) pendingQueueRows.delete(id);
    }
    listed.forEach(function (item) {
      if (item === recovery[0]) {
        // Assigned sends needing recovery are kept apart from the unassigned waiting messages.
        const heading = queue.querySelector(".pending-queue-recovery") || document.createElement("p");
        heading.className = "pending-queue-recovery";
        heading.textContent = recoveryText;
        nodes.push(heading, ...recoveryNodes);
      }
      const key = JSON.stringify([uiLocale(), item.secureInput, item.text, item.attachments.map(function (attachment) { return attachment.name; }), Boolean(item.rejected), Boolean(item.retryable), Boolean(item.confirming), Boolean(item.hostAcknowledged)]);
      const cached = pendingQueueRows.get(item.id);
      if (cached?.key === key) {
        const recover = cached.nodes[1];
        const edit = recover?.querySelector?.("[data-queue-edit]");
        if (edit) edit.disabled = hasComposerContent() || removing.has(item.id);
        nodes.push(...cached.nodes);
        return;
      }
      const rowNodes = [];
      const entry = document.createElement("div");
      entry.className = "pending-queue-item";
      entry.textContent = (item.secureInput ? t("secureInput.masked") : item.text) + (item.attachments.length ? " · " + item.attachments.map(function (attachment) { return attachment.name; }).join(", ") : "");
      const status = document.createElement("span");
      status.className = "pending-request-feedback";
      status.textContent = t(item.rejected ? item.retryable ? "queue.failedShort" : "queue.unknownShort" : item.hostAcknowledged ? "queue.waitingShort" : item.confirming ? "queue.checkingShort" : "queue.sendingShort");
      entry.append(status);
      rowNodes.push(entry);
      if ((!item.rejected && item.hostAcknowledged) || item.retryable) {
        // Still waiting in the host queue: it can be withdrawn, or withdrawn back into the composer to edit.
        const actions = document.createElement("div");
        actions.className = "pending-queue-actions";
        actions.setAttribute("role", "group");
        actions.setAttribute("aria-label", t("queue.item.actions", item.text.slice(0, 40)));
        const edit = document.createElement("button");
        edit.type = "button";
        edit.dataset.queueEdit = item.id;
        edit.textContent = t("queue.edit");
        edit.setAttribute("aria-label", t("queue.edit.named", item.text.slice(0, 40)));
        edit.disabled = hasComposerContent() || removing.has(item.id);
        edit.addEventListener("click", function () { withdraw(item.id, true); });
        const remove = document.createElement("button");
        remove.type = "button";
        remove.dataset.queueRemove = item.id;
        remove.textContent = t("queue.remove");
        remove.setAttribute("aria-label", t("queue.remove.named", item.text.slice(0, 40)));
        remove.disabled = removing.has(item.id);
        remove.addEventListener("click", function () { withdraw(item.id, false); });
        actions.append(edit, remove);
        rowNodes.push(actions);
      }
      pendingQueueRows.set(item.id, { key, nodes: rowNodes });
      nodes.push(...rowNodes);
    });
    // Remove obsolete nodes first so retained buttons keep their focus.
    const retained = new Set(nodes);
    for (const node of Array.from(queue.childNodes)) {
      if (!retained.has(node)) node.remove();
    }
    let cursor = queue.firstChild;
    for (const node of nodes) {
      if (node === cursor) cursor = cursor.nextSibling;
      else queue.insertBefore(node, cursor);
    }
  }

  return {
    renderPendingQueue,
    restoreToComposer,
    handleRemoved,
    requestSnapshots,
    confirmationFailed
  };
};
