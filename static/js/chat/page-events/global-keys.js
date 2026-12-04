globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Page-wide listeners: the bot's glance, rest and menus, shortcut recording and the chat-wide keys routed before
// every other handler (split from chat.js at unit 30). Created where chat.js registered them, so their order holds.
globalThis.AgentFactoryChat.globalKeys = function (host) {
  "use strict";

  const {
    chatBot, chatShortcuts, chatUserShell, factoryBot, persist, prompt, renderRunStatus, state, t
  } = host;

  document.addEventListener("pointermove", chatBot.maybeGlanceAtPointer, { passive: true });
  document.documentElement.addEventListener("pointerleave", chatBot.clearBotGlance);
  window.addEventListener("blur", chatBot.clearBotGlance);
  document.addEventListener("visibilitychange", function () {
    chatBot.clearBotGlance();
    if (document.hidden) {
      chatBot.botRestingSince = Date.now();
      persist();
    } else if (chatBot.botRestingSince !== undefined && !chatBot.companionSnapshot) {
      state.botCare = { ...state.botCare,
        energy: Math.min(100, state.botCare.energy + Math.max(0, Date.now() - chatBot.botRestingSince) / 30000),
        updatedAt: Date.now() };
      chatBot.botRestingSince = undefined;
    }
    document.documentElement.dataset.afHidden = String(document.hidden);
    if (document.hidden && host.elapsedTimerId) {
      clearInterval(host.elapsedTimerId);
      host.elapsedTimerId = undefined;
    }
    chatBot.renderFactoryBot();
    if (!document.hidden) renderRunStatus();
  });
  chatBot.botReducedMotion.addEventListener("change", function () { chatBot.clearBotGlance(); chatBot.renderFactoryBot(); });
  factoryBot.addEventListener("pointerenter", chatBot.wakeFactoryBot);

  window.addEventListener("resize", chatBot.positionBotMenu);
  window.addEventListener("resize", function () { chatBot.positionBotSpeech(); chatBot.positionAboveCompanion(document.getElementById("companion-reaction")); });
  chatBot.botTalkButton.addEventListener("click", chatBot.talkToBot);
  // Capture before every other handler so recorded keys never trigger actions.
  document.addEventListener("keydown", function (event) {
    if (!chatShortcuts.shortcutRecording) return;
    const listening = !chatShortcuts.shortcutRecording.binding;
    // The close shortcut cancels, except while recording the close shortcut itself.
    if (chatShortcuts.shortcutRecording.id !== "close" && chatShortcuts.shortcutFromEvent(event) === chatShortcuts.shortcuts.close && !chatShortcuts.shortcutComposing(event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      chatShortcuts.cancelShortcut(true);
      return;
    }
    if (!listening || chatShortcuts.shortcutComposing(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const binding = chatShortcuts.shortcutFromEvent(event);
    if (!binding || event.repeat) return;
    const action = chatShortcuts.shortcutActions.find(item => item.id === chatShortcuts.shortcutRecording.id);
    const problem = chatShortcuts.shortcutProblem(action, binding);
    if (problem) { chatShortcuts.shortcutStatus.textContent = t(problem); return; }
    const owner = chatShortcuts.shortcutActions.find(item => item.id !== action.id && chatShortcuts.shortcuts[item.id] === binding);
    chatShortcuts.shortcutRecording.binding = binding;
    chatShortcuts.shortcutRecording.problem = owner ? "conflict" : "";
    chatShortcuts.shortcutStatus.textContent = owner ? t("ui.shortcuts.conflict.named", owner.label()) : t("ui.shortcuts.pending", chatShortcuts.shortcutLabel(binding));
    chatShortcuts.renderShortcuts();
    chatShortcuts.focusShortcutControl(action.id, owner ? ".shortcut-cancel" : ".shortcut-confirm");
  }, true);
  document.addEventListener("pointerdown", function (event) {
    if (chatShortcuts.shortcutRecording && !event.target.closest?.('[data-shortcut-action="' + chatShortcuts.shortcutRecording.id + '"]')) chatShortcuts.cancelShortcut(false);
  }, true);
  document.getElementById("shortcuts-reset").addEventListener("click", () => {
    chatShortcuts.shortcutRecording = undefined;
    for (const action of chatShortcuts.shortcutActions) chatShortcuts.shortcuts[action.id] = action.fallback;
    chatShortcuts.shortcutStatus.textContent = "";
    chatShortcuts.renderShortcuts();
    persist();
  });
  // Routes trusted keys first: rebound basic controls, displaced default keys
  // and every chat-wide action.
  window.addEventListener("keydown", function (event) {
    if (chatShortcuts.shortcutRecording || !event.isTrusted || chatShortcuts.shortcutComposing(event)) return;
    const binding = chatShortcuts.shortcutFromEvent(event);
    if (!binding) return;
    const action = chatShortcuts.shortcutActions.find(item => chatShortcuts.shortcuts[item.id] === binding);
    if (action?.native) {
      if (binding === action.native) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (action.id === "close") { if (!event.repeat) chatShortcuts.emulateEscape(); }
      else chatShortcuts.moveFocus(action.id === "focusNext" ? 1 : -1);
      return;
    }
    const displaced = chatShortcuts.shortcutActions.some(item => item.native === binding);
    if (action && !action.scope) {
      if (chatShortcuts.runGlobalShortcut(event, action) && displaced) event.stopImmediatePropagation();
      return;
    }
    if (displaced && !action) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  prompt.addEventListener("keydown", function (event) {
    if (!chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.bot)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) chatBot.talkToBot();
  }, true);
  prompt.addEventListener("keydown", event => chatUserShell.shellKeydown(event), true);
  chatShortcuts.renderShortcuts();
  document.getElementById("bot-speech-close").addEventListener("click", function () {
    chatBot.botSpeechVisible = false;
    chatBot.renderBotTalk();
    prompt.focus({ preventScroll: true });
  });

  document.addEventListener("pointerdown", function (event) {
    if (!chatBot.botMenu.contains(event.target) && !factoryBot.contains(event.target)) chatBot.closeBotMenu();
  });
};
