globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Listeners of the composer and its menus: Escape and menu keys, the bot button, prompt input and keys, and the
// send, attach, model, Fast, mode, isolation and question buttons (split from chat.js at unit 30).
globalThis.AgentFactoryChat.composerEvents = function (host) {
  "use strict";

  const {
    attachButton, cancelRun, chatAgents, chatAgentSettings, chatAttachments, chatBot, chatComposer, chatInputHistory,
    chatNavigation, chatPromptShortcuts, chatScrollFollow, chatSecureKeyPicker, chatSessionMentions, chatSessionTabs,
    chatShortcuts, chatUserShell, factoryBot, fastModeButton, hasComposerContent, inputFeedback, isolationSession,
    modelButton, openSetting, orchestrateModeButton, persist, prompt, questionButton, questionMenu, renderRunStatus,
    resizePrompt, saveComposerSettings, sendButton, singleSettings, state, t, updateComposerControls,
    updateModeControls, vscode, workIsolationButton, workIsolationValue
  } = host;

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && !chatBot.botSpeech.hidden) {
      event.preventDefault();
      event.stopImmediatePropagation();
      chatBot.botSpeechVisible = false;
      chatBot.renderBotTalk();
      factoryBot.focus();
      return;
    }
    if (event.key === "Escape" && !chatBot.botMenu.hidden) {
      event.preventDefault();
      event.stopImmediatePropagation();
      chatBot.closeBotMenu(true);
    }
  }, true);
  chatBot.botMenu.addEventListener("click", function (event) {
    const button = event.target.closest("[data-bot-action]");
    if (!button || button.disabled) return;
    const action = button.dataset.botAction;
    if (action === "play" && chatBot.botTalkPending) return;
    if (state.companionAvailable && ["feed", "play", "sleep"].includes(action)) {
      chatBot.interactCompanion(action);
      chatBot.closeBotMenu(true);
      if (action === "play") chatBot.startBotConversation(t("bot.play.prompt"), false);
      return;
    }
    if (!["feed", "play", "sleep"].includes(action)) return;
    chatBot.updateBotCare();
    const care = state.botCare;
    state.botCare = { ...care,
      fullness: Math.min(100, care.fullness + (action === "feed" ? 25 : 0)),
      happiness: Math.min(100, care.happiness + (action === "play" ? 20 : action === "feed" ? 5 : 0)),
      energy: Math.max(0, care.energy - (action === "play" ? 5 : 0)),
      careCount: care.careCount + 1 };
    chatBot.closeBotMenu(true);
    chatBot.clearBotGlance();
    clearTimeout(chatBot.botGestureTimer);
    chatBot.botGestureTimer = undefined;
    if (action === "sleep") {
      chatBot.botIdleSince = Date.now() - 60000;
      chatBot.renderFactoryBot();
    } else {
      let gesture = action;
      if (action === "play") {
        const choices = chatBot.botPlayActivities.filter(activity =>
          activity !== chatBot.botLastPlayActivity && activity !== factoryBot.dataset.gesture);
        gesture = choices[Math.floor(Math.random() * choices.length)];
        chatBot.botLastPlayActivity = gesture;
      }
      delete factoryBot.dataset.gesture;
      factoryBot.getBoundingClientRect();
      factoryBot.dataset.gesture = gesture;
      chatBot.botGestureTimer = window.setTimeout(function () {
        chatBot.botGestureTimer = undefined;
        chatBot.renderFactoryBot();
      }, 8000);
    }
    chatBot.renderBotCare();
    persist();
    if (action === "play") chatBot.startBotConversation(t("bot.play.prompt"), false);
  });
  factoryBot.addEventListener("click", function (event) {
    if (chatBot.consumeDragClick(event)) return;
    const opening = chatBot.botMenu.hidden;
    chatBot.wakeFactoryBot();
    clearTimeout(chatBot.botReactionTimer);
    delete factoryBot.dataset.reacting;
    chatBot.botMenu.hidden = !opening;
    if (opening) { chatBot.botSpeechVisible = false; chatBot.renderBotTalk(); }
    chatBot.renderBotCare();
    factoryBot.setAttribute("aria-expanded", String(opening));
    if (opening) {
      chatBot.positionBotMenu();
      const first = chatBot.botMenu.querySelector("button:not(:disabled)");
      if (first) first.focus();
    }
  });
  document.addEventListener("pointerdown", chatBot.wakeFactoryBot);
  document.addEventListener("keydown", chatBot.wakeFactoryBot);
  document.addEventListener("input", chatBot.wakeFactoryBot);

  prompt.addEventListener("input", function () {
    chatBot.botDraftRevision++;
    chatBot.renderBotTalk();
    state.draft = prompt.value;
    persist(false, 150);
    if (host.composerLayoutFrame !== undefined) return;
    host.composerLayoutFrame = requestAnimationFrame(function () {
      host.composerLayoutFrame = undefined;
      resizePrompt();
      updateComposerControls();
    });
  });
  prompt.addEventListener("blur", function () { persist(); });

  let compositionSendPending = false;
  prompt.addEventListener("keydown", function (event) {
    if (chatShortcuts.shortcuts.send === "Enter" && !chatPromptShortcuts.open && !chatSessionMentions.open && !chatSecureKeyPicker.open &&
      chatShortcuts.shortcutFromEvent(event) === "Enter" &&
      (compositionSendPending || chatShortcuts.shortcutComposing(event))) {
      event.preventDefault();
      if (event.repeat || compositionSendPending) return;
      compositionSendPending = true;
      // Commit the native IME before submit clears the textarea. Waiting until the
      // next task also includes the final input event and absorbs a trailing Enter.
      prompt.blur();
      prompt.focus({ preventScroll: true });
      setTimeout(function () {
        compositionSendPending = false;
        chatComposer.submit();
      }, 0);
      return;
    }
    if (chatShortcuts.shortcuts.newLine !== "Shift+Enter" && !chatShortcuts.shortcutComposing(event) && chatShortcuts.shortcutFromEvent(event) === "Shift+Enter" &&
      !chatShortcuts.shortcutActions.some(action => action.scope === "prompt" && chatShortcuts.shortcuts[action.id] === "Shift+Enter")) {
      event.preventDefault();
      return;
    }
    if (chatShortcuts.shortcuts.newLine !== "Shift+Enter" && chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.newLine)) {
      event.preventDefault();
      if (!document.execCommand("insertText", false, "\n")) {
        prompt.setRangeText("\n", prompt.selectionStart, prompt.selectionEnd, "end");
        prompt.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return;
    }
    const recall = chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.inputPrevious) ? -1
      : chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.inputNext) ? 1 : 0;
    if (recall && chatInputHistory.move(recall)) {
      event.preventDefault();
      return;
    }
    if (
      chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.send) &&
      !event.isComposing &&
      !event.nativeEvent?.isComposing
    ) {
      event.preventDefault();
      if (!event.repeat) chatComposer.submit();
    }
  });

  sendButton.addEventListener("click", function () {
    if (chatUserShell.shellActive()) { chatUserShell.runShell(); return; }
    if (state.running && !hasComposerContent()) {
      cancelRun();
    } else {
      chatComposer.submit();
    }
  });
  attachButton.addEventListener("click", function () {
    chatAgents.closeAgentsMenu();
    // Let the native picker return to the existing draft and selection.
    prompt.focus({ preventScroll: true });
    document.getElementById("attachment-file-input").click();
  });
  document.getElementById("attachment-file-input").addEventListener("change", async function (event) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    await chatAttachments.addBrowserFiles(files);
  });
  modelButton.addEventListener("click", function () {
    openSetting("model");
  });
  // The switch edits the mode the next message runs with: the Conductor's or the performer (direct) settings.
  fastModeButton.addEventListener("click", function () {
    const performing = singleSettings();
    chatAgentSettings.setSessionFast(performing, chatAgentSettings.sessionAgentValue("fast", performing) !== true);
    updateModeControls();
    persist();
    saveComposerSettings();
  });
  orchestrateModeButton.addEventListener("click", function () {
    if (typeof state.conductorChat === "boolean") return;
    state.orchestrateMode = !state.orchestrateMode;
    updateModeControls();
    renderRunStatus();
    persist();
  });
  workIsolationButton.addEventListener("click", function () {
    // A numbered tab of a conductor chat switches only that owner session; elsewhere the project's value.
    const session = isolationSession(), value = !workIsolationValue();
    if (session) state.sessionWorkIsolation = { ...state.sessionWorkIsolation, [session]: value };
    else state.workIsolation = value;
    updateModeControls();
    vscode.postMessage({ type: "workIsolation.set", value, ...(session ? { agentId: session } : {}) });
  });
  prompt.addEventListener("input", function () { inputFeedback.hidden = true; });
  // In a conductor chat the two-bubble button opens the owners' room (Human 2026-11-15, message 99d1efd1: "이거 대화방으로
  // 바꿉시다"); a single chat keeps its question list there.
  const roomButton = () => state.role === "main" && state.conductorChat === true;
  questionButton.addEventListener("click", function () {
    if (roomButton()) {
      chatNavigation.closeQuestionMenu(false);
      chatSessionTabs.showRoom?.(!chatSessionTabs.room?.());
      return;
    }
    if (questionMenu.hidden) {
      chatNavigation.openQuestionMenu();
    } else {
      chatNavigation.closeQuestionMenu(true);
    }
  });

  chatScrollFollow.start();
};
