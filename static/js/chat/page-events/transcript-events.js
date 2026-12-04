globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Listeners of the conversation surface: closing keys and clicks, transcript selection, copy and paste, unload,
// and dropping files on the chat (split from chat.js at unit 30).
globalThis.AgentFactoryChat.transcriptEvents = function (host) {
  "use strict";

  const {
    agentsMenu, attachButton, cancelRun, chatAgents, chatAttachments, chatNavigation, chatScrollFollow,
    chatSecureInput, chatSessionTabs, chatStatusBar, chatTimeline, closeOwnerRoom, closeSettingMenu, dropOverlay,
    longPasteThreshold, prompt, questionMenu, sessionMenu, state, statusSettings, timeline, vscode
  } = host;

  document.addEventListener("keydown", function (event) {
    // Escape that cancels an IME composition belongs to the IME: it neither closes a menu nor stops the run (orca-keys).
    if (event.key === "Escape" && (event.isComposing || event.keyCode === 229)) return;
    if (event.key === "Escape") {
      // The open dialog owns Escape; background menus/history must not consume it.
      if (document.querySelector("dialog[open]")) return;
      // Let the native picker consume Escape before closing its settings dialog.
      if (CSS.supports("selector(select:open)") && document.querySelector("#model-menu select:open, #status-settings select:open")) return;
      if (!statusSettings.hidden) { event.preventDefault(); chatStatusBar.closeStatusSettings(); return; }
      if (document.getElementById("conversation-reader").open) return;
      const history = document.querySelector(".task-history[open]") || document.getElementById("task-history");
      if (history?.open) {
        event.preventDefault();
        history.open = false;
        history.querySelector("summary").focus();
        return;
      }
      if (!sessionMenu.hidden) {
        event.preventDefault();
        chatNavigation.closeSessionMenu(true);
        return;
      }
      if (!questionMenu.hidden) {
        event.preventDefault();
        chatNavigation.closeQuestionMenu(true);
        return;
      }
      if (host.openSettingId) {
        event.preventDefault();
        closeSettingMenu(true);
        return;
      }
      if (!agentsMenu.hidden) {
        event.preventDefault();
        chatAgents.closeAgentsMenu();
        return;
      }
      // The open owners' room (or a single chat's one-to-one room) takes Escape before it can cancel a run; a closed room
      // leaves it alone.
      if (chatSessionTabs.roomShown?.()) {
        event.preventDefault();
        closeOwnerRoom();
        return;
      }
      event.preventDefault();
      // A fresh press retries a cancellation that did not stop the run.
      if (!event.repeat) cancelRun(true);
      // After a stop from the transcript or the composer's buttons the caret returns to the composer; focus in another
      // control (a helper, a setting) stays where it is.
      const focused = document.activeElement;
      if (state.running && !prompt.disabled && (!focused || focused === document.body || focused.closest("#timeline, .composer")) &&
        !focused?.matches?.("input, textarea, select, [contenteditable]")) prompt.focus({ preventScroll: true });
    }
  });

  document.addEventListener("click", function (event) {
    const history = document.getElementById("task-history");
    if (history && !event.target.closest("#task-history")) history.open = false;
    const link = event.target.closest(".markdown-body a");
    if (link) {
      event.preventDefault();
      vscode.postMessage({ type: "link.open", href: link.getAttribute("href") || "" });
      return;
    }
    if (host.openSettingId && !event.target.closest(".setting-control")) {
      closeSettingMenu(false);
    }
    if (!sessionMenu.hidden && !event.target.closest(".session-picker")) {
      chatNavigation.closeSessionMenu(false);
    }
    if (!questionMenu.hidden && !event.target.closest(".question-picker")) {
      chatNavigation.closeQuestionMenu(false);
    }
    if (!agentsMenu.hidden && !event.target.closest(".agents-menu") && !event.target.closest(".work-unit-activity") && !event.target.closest("#unit-create-dialog, #deploy-dialog")) {
      chatAgents.closeAgentsMenu();
    }
  });

  // Preserve the drag anchor before the browser creates a nonempty selection.
  timeline.addEventListener("pointerdown", function (event) {
    if (event.isPrimary && event.button === 0 && !event.target.closest("input, textarea, [contenteditable]")) {
      host.transcriptPointerId = event.pointerId;
      cancelAnimationFrame(host.autoScrollFrame);
    }
  }, true);
  function finishTranscriptPointer(event) {
    if (host.transcriptPointerId === undefined || event.type !== "blur" && event.pointerId !== host.transcriptPointerId) return;
    host.transcriptPointerId = undefined;
    if (host.selectionRenderPending) chatTimeline.scheduleTimelineRender();
  }
  window.addEventListener("pointerup", finishTranscriptPointer, true);
  window.addEventListener("pointercancel", finishTranscriptPointer, true);
  window.addEventListener("blur", finishTranscriptPointer);

  document.addEventListener("selectionchange", function () {
    if (chatTimeline.hasTranscriptSelection()) {
      host.followLatest = false;
      cancelAnimationFrame(host.autoScrollFrame);
      chatScrollFollow.updateAutoScrollControl();
    } else if (host.selectionRenderPending) {
      host.selectionRenderPending = false;
      chatTimeline.scheduleTimelineRender();
    }
  });

  document.addEventListener("copy", function (event) {
    // Editable fields retain native clipboard behavior, including partial selections.
    if (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]:not([contenteditable='false'])")) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !timeline.contains(selection.anchorNode) || !timeline.contains(selection.focusNode)) return;
    const text = selection.toString();
    if (!text) return;
    if (event.clipboardData) {
      event.clipboardData.setData("text/plain", text);
      event.preventDefault();
    }
    vscode.postMessage({ type: "message.copy", text });
  });

  document.addEventListener("paste", function (event) {
    // Other text fields (settings, questions, dialogs) own their native paste.
    if (event.target !== prompt || !event.clipboardData) {
      return;
    }
    // Capture File objects while clipboardData is still readable in the event.
    const images = chatAttachments.clipboardImages(event.clipboardData);
    if (images.length) {
      event.preventDefault();
      chatAttachments.addBrowserImages(images);
      return;
    }
    const text = event.clipboardData.getData("text/plain");
    if (event.target === prompt && text.length >= longPasteThreshold) {
      event.preventDefault();
      vscode.postMessage({ type: "attachments.createText", text });
    }
  });

  window.addEventListener("beforeunload", function () {
    for (const attachment of state.attachments) {
      if (attachment.previewUri?.startsWith("blob:")) URL.revokeObjectURL(attachment.previewUri);
    }
  });

  let dragDepth = 0;
  document.addEventListener("dragenter", function (event) {
    if (!chatSecureInput.hasReferenceData(event.dataTransfer) && !chatAttachments.hasAttachmentData(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    dragDepth += 1;
    dropOverlay.hidden = false;
  });
  document.addEventListener("dragover", function (event) {
    if (!chatSecureInput.hasReferenceData(event.dataTransfer) && !chatAttachments.hasAttachmentData(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "copy";
    }
  });
  document.addEventListener("dragleave", function (event) {
    if (!chatSecureInput.hasReferenceData(event.dataTransfer) && !chatAttachments.hasAttachmentData(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      dropOverlay.hidden = true;
    }
  });
  document.addEventListener("drop", function (event) {
    if (!chatSecureInput.hasReferenceData(event.dataTransfer) && !chatAttachments.hasAttachmentData(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    dragDepth = 0;
    dropOverlay.hidden = true;
    if (document.activeElement === document.body || document.activeElement === attachButton) {
      prompt.focus({ preventScroll: true });
    }
    if (!chatSecureInput.addDroppedReference(event.dataTransfer)) chatAttachments.addDroppedData(event.dataTransfer);
  });
};
