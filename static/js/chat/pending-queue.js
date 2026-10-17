globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.pendingQueue = function (host) {
  "use strict";

  const {
    state, t, pendingQueueRows, vscode, uiLocale,
    hasComposerContent, prompt, renderAll, resizePrompt, persist
  } = host;

  let confirmationTimer;
  const removing = new Set();

  // Persisted rows contain UI state; transport snapshots always use the chat.send contract.
  function requestSnapshots(items = state.pendingRequests || []) {
    return items.map(item => ({ type: "chat.send", id: item.id, text: item.text,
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
    state.draft = request.text;
    prompt.value = request.text;
    state.attachments = request.attachments;
    state.taskMode = "direct";
    state.businessMode = "normal";
    state.model = request.execution.model;
    state.agentModels = request.execution.agentModels || {};
    state.reasoning = request.execution.reasoningEffort;
    state.fastMode = request.execution.fast;
    renderAll();
    resizePrompt();
    persist();
  }
  function withdraw(id, restore) {
    if (removing.has(id) || (restore && hasComposerContent())) return;
    removing.add(id);
    vscode.postMessage({ type: "queue.remove", id, ...(restore ? { restore: true } : {}) });
    renderPendingQueue();
  }
  /** The host withdrew the message, or it had already started; focus moves to the next queued item. */
  function handleRemoved(message) {
    removing.delete(message.id);
    const ids = (state.pendingRequests || []).map(function (item) { return item.id; });
    const next = ids[ids.indexOf(message.id) + 1] || ids[ids.indexOf(message.id) - 1];
    if (!message.removed) {
      state.chatFeedback = "removeLate";
      renderPendingQueue();
      return;
    }
    if (message.restore && !hasComposerContent()) restoreToComposer(message.id);
    else state.pendingRequests = (state.pendingRequests || []).filter(function (item) { return item.id !== message.id; });
    state.chatFeedback = message.restore ? "restored" : "removed";
    renderAll();
    persist();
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
    const pending = state.pendingRequests || [];
    const expanded = pending.length > 0 && toggle.getAttribute("aria-expanded") === "true";
    toggle.hidden = pending.length === 0;
    toggle.setAttribute("aria-expanded", String(expanded));
    const failed = pending.filter(item => item.rejected && item.retryable);
    const unknown = pending.filter(item => item.rejected && !item.retryable);
    label.textContent = t(failed.length === pending.length ? "queue.failedCount" : unknown.length === pending.length ? "queue.unknownCount" : "queue.count", pending.length);
    toggle.setAttribute("aria-label", t("queue.items", pending.length));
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
    if (failed.length || unknown.length) {
      const notice = queue.querySelector(".pending-queue-description") || document.createElement("p");
      notice.className = "pending-queue-description";
      notice.setAttribute("role", "status");
      notice.textContent = t(unknown.length ? "queue.unknown" : "queue.failed");
      nodes.push(notice);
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
      nodes.push(action);
    }
    if (pending.some(function (item) { return !item.rejected; }) && !state.running && state.pendingDecisionRunId) {
      // The waiting messages are the Human's reply: send them as the answer instead of leaving them locked behind the question.
      const answer = queue.querySelector("[data-queue-answer]") || document.createElement("button");
      answer.dataset.queueAnswer = "true";
      answer.type = "button";
      answer.textContent = t("ui.send.queued.messages.as.the.answer.now");
      answer.onclick = function () { vscode.postMessage({ type: "queue.answer" }); };
      nodes.push(answer);
    }
    const ids = new Set(pending.map(function (item) { return item.id; }));
    for (const id of pendingQueueRows.keys()) {
      if (!ids.has(id)) pendingQueueRows.delete(id);
    }
    pending.forEach(function (item) {
      const key = JSON.stringify([uiLocale(), item.text, item.attachments.map(function (attachment) { return attachment.name; }), Boolean(item.rejected), Boolean(item.retryable), Boolean(item.confirming), Boolean(item.hostAcknowledged)]);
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
      entry.textContent = item.text + (item.attachments.length ? " · " + item.attachments.map(function (attachment) { return attachment.name; }).join(", ") : "");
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
    handleRemoved,
    requestSnapshots,
    confirmationFailed
  };
};
