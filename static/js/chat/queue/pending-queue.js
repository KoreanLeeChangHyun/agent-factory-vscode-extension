globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.pendingQueue = function (host) {
  "use strict";
  const components = globalThis.AgentFactoryComponents;

  const {
    state, t, pendingQueueRows, vscode, uiLocale,
    hasComposerContent, prompt, renderAll, resizePrompt, persist
  } = host;
  const transcriptRows = new Map();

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
    // A conductor chat's direct messages run on the owner (main) settings (Human decision 2026-11-10).
    if (request.execution.taskMode === "direct" && state.role === "main" && state.conductorChat !== true) {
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
    // A send whose acceptance is unconfirmed is cleared, not withdrawn: nothing is resent or cancelled.
    const request = (state.pendingRequests || []).find(item => item.id === id);
    const dismiss = request?.rejected === true && request.retryable !== true;
    vscode.postMessage({ type: "queue.remove", id, ...(restore ? { restore: true } : {}), ...(dismiss ? { dismiss: true } : {}) });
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
    const request = (state.pendingRequests || []).find(function (item) { return item.id === message.id; });
    if (message.restore && !hasComposerContent()) restoreToComposer(message.id);
    else state.pendingRequests = (state.pendingRequests || []).filter(function (item) { return item.id !== message.id; });
    // A query the Human cancelled from the owner window stays in the conversation, marked cancelled, so the chat still
    // shows what was sent and that it never ran (Human 2026-11-17).
    if (message.cancelled === true && request && !message.restore && !state.timeline.some(function (item) { return item.type === "user" && item.id === request.id; })) {
      state.timeline.push({ type: "user", id: request.id, text: request.text, secureInput: request.secureInput === true, submittedAt: request.submittedAt,
        submission: host.submissionFromExecution?.(request.execution), attachments: request.attachments, cancelled: true });
    }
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

  // Assignment ends distribution and leaves the input queue count. Keep the message in its owner's transcript
  // until chat.started replaces it; failed or unconfirmed sends keep their separate recovery controls.
  function isAssigned(item) {
    const route = state.messageRoutes?.[item.id];
    return Boolean(route?.agentId) && ["completed", "skipped"].includes(route.status);
  }

  /**
   * A sent message appears in the conversation at once, after the latest output, marked as waiting until its turn
   * starts (Human request 2026-11-09). There it can still be edited or removed. Failed or unconfirmed sends leave the
   * conversation for the list above the composer, which keeps their resend and receipt check.
   */
  function renderPendingTranscript() {
    const timeline = host.timeline;
    if (!timeline) return;
    const pending = (state.pendingRequests || []).filter(item => !item.rejected);
    const items = host.atLatest?.() === false ? [] : host.filterPending ? host.filterPending(pending) : pending;
    const ids = new Set(items.map(item => item.id));
    for (const [id, row] of transcriptRows) {
      if (!ids.has(id)) { row.element.remove(); transcriptRows.delete(id); }
    }
    const messages = timeline.querySelectorAll(":scope > article.message:not(.message-pending)");
    let anchor = messages[messages.length - 1] || host.emptyState;
    if (host.emptyState) host.emptyState.hidden = items.length > 0 || state.timeline.length > 0 || anchor !== host.emptyState;
    if (!anchor) return;
    for (const item of items) {
      const route = state.messageRoutes?.[item.id];
      const assigned = isAssigned(item);
      const stopped = globalThis.AgentFactoryRunStatus.routeStopped.includes(route?.status);
      const status = assigned ? "queue.waitingShort" : stopped ? "messageFlow.state." + route.status
        : route?.status === "running" && !route.restored ? "pipeline.router.running"
        : item.hostAcknowledged ? "queue.waitingShort" : item.confirming ? "queue.checkingShort" : "queue.sendingShort";
      const sendingNow = item.sendingNow === true && !assigned && !stopped;
      const shownStatus = sendingNow ? "queue.sendingNowShort" : status;
      const busy = sendingNow || (!assigned && !stopped && !route?.restored);
      const withdrawable = item.hostAcknowledged === true && !assigned;
      const key = JSON.stringify([uiLocale(), item.secureInput, item.text, item.attachments.map(attachment => attachment.name), shownStatus, withdrawable,
        busy, assigned && route.agentId, assigned && host.sessionLabel?.(route.agentId), sendable(item), sendNowKey()]);
      let row = transcriptRows.get(item.id);
      if (row?.key !== key) {
        const element = pendingTranscriptElement(item, shownStatus, withdrawable, busy, assigned);
        if (row) {
          const focused = row.element.contains(document.activeElement) ? document.activeElement : undefined;
          row.element.replaceWith(element);
          if (focused) (focused.dataset.queueSendNow && element.querySelector("[data-queue-send-now]:not(:disabled)") ||
            element.querySelector(focused.dataset.queueEdit ? "[data-queue-edit]" : "[data-queue-remove]"))?.focus({ preventScroll: true });
        } else element.dataset.afEnter = ""; // a newly waiting request fades in once (motion.css)
        row = { key, element };
        transcriptRows.set(item.id, row);
      } else {
        // A retained row keeps its focused control; editing still needs an empty composer.
        const edit = row.element.querySelector("[data-queue-edit]");
        if (edit) edit.disabled = hasComposerContent() || removing.has(item.id);
      }
      if (anchor.nextElementSibling !== row.element) anchor.after(row.element);
      anchor = row.element;
    }
  }

  function pendingTranscriptElement(item, status, withdrawable, busy, assigned) {
    const message = document.createElement("article");
    message.className = "message message-user message-pending";
    message.dataset.pendingId = item.id;
    message.dataset.assigned = String(Boolean(assigned));
    const marker = document.createElement("span");
    marker.className = "transcript-marker";
    marker.setAttribute("aria-hidden", "true");
    if (host.createModeIcon) marker.append(host.createModeIcon("m9 5 7 7-7 7", "submission-chevron"));
    const content = document.createElement("div");
    content.className = "message-content";
    if (item.secureInput) content.textContent = t("secureInput.masked");
    else if (host.renderUserText) host.renderUserText(content, item.text);
    else content.textContent = item.text;
    host.renderSubmission?.(content, host.submissionFromExecution?.(item.execution));
    if (item.attachments.length) host.renderHistoryAttachments?.(content, item.attachments);
    if (assigned) host.renderAssignment?.(content, item.id, false);
    const footer = document.createElement("div");
    footer.className = "pending-transcript-status";
    // The common status line and spinner (static/js/shared/components, unit E12): the spinner shows while it is busy.
    const label = components.statusLine({ icon: busy ? components.spinner() : null, label: t(status), className: "pending-request-feedback", role: "status" });
    label.dataset.busy = String(Boolean(busy));
    footer.append(label);
    if (withdrawable) {
      // Still waiting in the host queue: it can be withdrawn, or withdrawn back into the composer to edit.
      const name = item.secureInput ? t("secureInput.masked") : item.text.slice(0, 40);
      const actions = document.createElement("div");
      actions.className = "pending-queue-actions";
      actions.setAttribute("role", "group");
      actions.setAttribute("aria-label", t("queue.item.actions", name));
      const edit = components.button({ label: t("queue.edit"), size: "small", ariaLabel: t("queue.edit.named", name), dataset: { queueEdit: item.id },
        disabled: hasComposerContent() || removing.has(item.id), onClick: function () { withdraw(item.id, true); } });
      const remove = components.button({ label: t("queue.remove"), size: "small", ariaLabel: t("queue.remove.named", name), dataset: { queueRemove: item.id },
        disabled: removing.has(item.id), onClick: function () { withdraw(item.id, false); } });
      if (sendable(item)) actions.append(sendNowButton(item, name));
      actions.append(edit, remove);
      footer.append(actions);
    }
    // The state and actions sit where a sent message has its copy button, so starting it keeps the row height.
    message.append(marker, content, footer);
    return message;
  }

  /** Send now (2026-12-08 interview answer 3): stops the current run and sends this message at once, without asking. */
  function sendNowButton(item, name) {
    const keys = sendNowKey();
    const button = components.button({ label: t("queue.sendNow"), size: "small", ariaLabel: t("queue.sendNow.named", name),
      title: t("queue.sendNow") + (keys ? " (" + host.chatShortcuts.shortcutLabel(keys) + ")" : ""), dataset: { queueSendNow: item.id },
      disabled: item.sendingNow === true || removing.has(item.id), onClick: function () { sendNow(item.id); } });
    if (keys) button.setAttribute("aria-keyshortcuts", host.chatShortcuts.shortcutAria(keys));
    return button;
  }
  /** A waiting message of a single chat's running turn can be sent now: the run stops and it goes first. */
  function sendable(item) {
    return state.running === true && state.conductorChat !== true && state.pendingDecisionRunId == null &&
      item.hostAcknowledged === true && !item.rejected && !isAssigned(item);
  }
  function sendNowKey() { return host.chatShortcuts?.shortcuts.sendNow || ""; }
  function sendNow(id) {
    const item = (state.pendingRequests || []).find(pending => pending.id === id);
    if (!item || !sendable(item) || item.sendingNow === true || removing.has(id)) return false;
    item.sendingNow = true;
    vscode.postMessage({ type: "queue.sendNow", id });
    renderPendingQueue();
    return true;
  }
  /** The send-now shortcut acts on the waiting message holding focus, else on the first one that can be sent now. */
  function sendNowShortcut() {
    const focused = document.activeElement?.closest?.("article.message-pending")?.dataset.pendingId;
    const items = (state.pendingRequests || []).filter(item => sendable(item) && item.sendingNow !== true);
    const target = items.find(item => item.id === focused) || items[0];
    return target ? sendNow(target.id) : false;
  }
  /** chat.sendNow: the host moved it to the front and stops the run; one a batch already took is on its way anyway. */
  function sendNowSettled(message) {
    const item = (state.pendingRequests || []).find(pending => pending.id === message.id);
    if (item && message.sent !== true) delete item.sendingNow;
    if (message.sent === true && state.running) state.cancellationRequested = true;
    renderPendingQueue();
  }

  function renderPendingQueue() {
    scheduleConfirmationCheck();
    renderPendingTranscript();
    const queue = document.getElementById("pending-message-queue");
    const toggle = document.getElementById("pending-queue-toggle");
    const label = document.getElementById("pending-queue-label");
    const all = state.pendingRequests || [];
    const pending = all.filter(item => !isAssigned(item));
    const waiting = pending.filter(item => !item.rejected);
    // Waiting messages are shown in the conversation; this list keeps only sends that need a resend or receipt check.
    const stuck = pending.filter(item => item.rejected);
    const recovery = all.filter(item => isAssigned(item) && item.rejected);
    const answerable = all.some(function (item) { return !item.rejected; }) && !state.running && Boolean(state.pendingDecisionRunId);
    const shown = stuck.length > 0 || recovery.length > 0 || answerable;
    const expanded = shown && toggle.getAttribute("aria-expanded") === "true";
    toggle.hidden = !shown;
    toggle.setAttribute("aria-expanded", String(expanded));
    const listed = stuck.concat(recovery);
    const failed = listed.filter(item => item.rejected && item.retryable);
    const unknown = listed.filter(item => item.rejected && !item.retryable);
    const stuckFailed = stuck.filter(item => item.retryable).length;
    const recoveryFailed = recovery.filter(item => item.retryable).length;
    const recoveryText = [recoveryFailed ? t("queue.failedCount", recoveryFailed) : "",
      recovery.length - recoveryFailed ? t("queue.unknownCount", recovery.length - recoveryFailed) : ""].filter(Boolean).join(" · ");
    const pendingText = stuck.length
      ? [stuckFailed ? t("queue.failedCount", stuckFailed) : "", stuck.length - stuckFailed ? t("queue.unknownCount", stuck.length - stuckFailed) : ""].filter(Boolean).join(" · ")
      : !recovery.length ? t("queue.count", waiting.length) : "";
    label.textContent = [pendingText, recoveryText].filter(Boolean).join(" · ");
    // Failed or unconfirmed sends stand still; only the decision answer is left waiting here.
    toggle.dataset.flow = !listed.length ? (answerable ? "waiting" : "") : "stopped";
    toggle.setAttribute("aria-label", label.textContent);
    toggle.title = t("queue.expand", listed.length || waiting.length);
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
      const key = JSON.stringify([uiLocale(), item.secureInput, item.text, item.attachments.map(function (attachment) { return attachment.name; }), Boolean(item.rejected), Boolean(item.retryable), Boolean(item.confirming), Boolean(item.hostAcknowledged), item.rejectReason, item.submittedAt]);
      const cached = pendingQueueRows.get(item.id);
      if (cached?.key === key) {
        const edit = cached.nodes.map(node => node.querySelector?.("[data-queue-edit]")).find(Boolean);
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
      const unconfirmed = item.rejected && !item.retryable && !item.confirming;
      if (unconfirmed) {
        // When it was sent and why its acceptance could not be confirmed.
        const sentAt = item.submittedAt ? new Date(item.submittedAt) : undefined;
        const details = [sentAt && !Number.isNaN(sentAt.getTime()) ? t("queue.sentAt", sentAt.toLocaleString(uiLocale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })) : "",
          t("queue.reason." + (item.rejectReason || "unknown"))].filter(Boolean).join(" · ");
        const detail = document.createElement("p");
        detail.className = "pending-queue-detail";
        detail.textContent = details;
        rowNodes.push(detail);
      }
      if (unconfirmed) {
        // It may already have run, so it is never resent from here: it can be restored to the composer for the
        // Human to check and send again, or cleared from this list.
        const name = item.secureInput ? t("secureInput.masked") : item.text.slice(0, 40);
        const actions = document.createElement("div");
        actions.className = "pending-queue-actions";
        actions.setAttribute("role", "group");
        actions.setAttribute("aria-label", t("queue.item.actions", name));
        const restore = document.createElement("button");
        restore.type = "button";
        restore.dataset.queueEdit = item.id;
        restore.textContent = t("queue.restoreDraft");
        restore.setAttribute("aria-label", t("queue.restoreDraft.named", name));
        restore.disabled = hasComposerContent() || removing.has(item.id);
        restore.addEventListener("click", function () { withdraw(item.id, true); });
        const dismiss = document.createElement("button");
        dismiss.type = "button";
        dismiss.dataset.queueRemove = item.id;
        dismiss.textContent = t("queue.dismiss");
        dismiss.setAttribute("aria-label", t("queue.dismiss.named", name));
        dismiss.disabled = removing.has(item.id);
        dismiss.addEventListener("click", function () { withdraw(item.id, false); });
        actions.append(restore, dismiss);
        rowNodes.push(actions);
      } else if ((!item.rejected && item.hostAcknowledged) || item.retryable) {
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

  /** chat.restored: inputs an earlier view kept wait again, unless the transcript already has them. */
  function restored(requests) {
    for (const request of requests) {
      if (!(state.pendingRequests || []).some(item => item.id === request.id) &&
          !state.timeline.some(item => item.type === "user" && item.id === request.id)) {
        (state.pendingRequests ??= []).push({ ...request, confirming: true, hostAcknowledged: false });
      }
    }
    renderPendingQueue();
  }

  /** chat.pending: the host holds this input and will send it. */
  function acknowledged(id) {
    const pending = (state.pendingRequests || []).find(item => item.id === id);
    if (pending) { pending.rejected = false; pending.hostAcknowledged = true; pending.confirming = false; pending.retryable = false; }
    renderPendingQueue();
  }

  /** chat.rejected: the input was not sent; a retryable one waits for the Human's retry. */
  function rejected(message) {
    const pending = (state.pendingRequests || []).find(function (item) { return item.id === message.id; });
    if (pending) { pending.rejected = true; pending.retryable = message.retryable === true; pending.confirming = false; pending.hostAcknowledged = false;
      pending.rejectReason = message.retryable === true ? undefined : message.reason; }
    if (pending) document.getElementById("pending-queue-toggle").setAttribute("aria-expanded", "true");
    renderPendingQueue();
  }

  return {
    restored,
    acknowledged,
    rejected,
    renderPendingQueue,
    renderPendingTranscript,
    restoreToComposer,
    handleRemoved,
    requestSnapshots,
    confirmationFailed,
    sendNowShortcut,
    sendNowSettled
  };
};
