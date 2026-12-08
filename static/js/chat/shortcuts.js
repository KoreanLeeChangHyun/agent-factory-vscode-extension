globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.shortcuts = function (host) {
  "use strict";

  const {
    t, botDisplayName, saved, sendButton, factoryBot, persist
  } = host;

  // Every chat action is bindable. Prompt-scoped actions read the draft; the
  // rest run anywhere in the chat. Bindings are "Mod+Alt+Shift+Key" strings.
  const shortcutGroups = [
    { id: "composer", label: () => t("ui.shortcuts.group.composer") },
    { id: "history", label: () => t("ui.shortcuts.group.history") },
    { id: "bot", bot: true, label: () => t("ui.bot") },
    { id: "basic", label: () => t("ui.shortcuts.group.basic") }
  ];
  const shortcutActions = [
    { id: "send", group: "composer", scope: "prompt", required: true, fallback: "Enter", label: () => t("ui.send.message") },
    { id: "bot", group: "composer", scope: "prompt", bot: true, fallback: "Mod+Shift+Enter", label: () => t("bot.named.shortcut", botDisplayName()) },
    { id: "newLine", group: "composer", scope: "prompt", fallback: "Shift+Enter", label: () => t("ui.new.line") },
    // Send a waiting message now (Cursor 1.4 Ctrl+Enter, Zed Send Now). Ctrl/Cmd+Enter and Alt+Enter are VS Code editor,
    // find and notebook keys; Alt+Shift+Enter has no VS Code, GNOME, Windows or macOS default and no chat action.
    { id: "sendNow", group: "composer", fallback: "Alt+Shift+Enter", label: () => t("ui.shortcuts.send.now") },
    // Unmodified Up/Down stay valid here: they recall only at the first/last line, so caret movement still works.
    { id: "inputPrevious", group: "composer", scope: "prompt", lineEdge: true, fallback: "ArrowUp", label: () => t("ui.shortcuts.input.previous") },
    { id: "inputNext", group: "composer", scope: "prompt", lineEdge: true, fallback: "ArrowDown", label: () => t("ui.shortcuts.input.next") },
    { id: "openContracts", group: "history", fallback: "Alt+Shift+K", history: "task-history", historyTab: "contracts", label: () => t("contracts.title") },
    { id: "openTaskHistory", group: "history", fallback: "Alt+Shift+T", history: "task-history", historyTab: "tasks", label: () => t("flow.history") },
    { id: "openConversationHistory", group: "history", fallback: "Alt+Shift+H", questionTab: "history", label: () => t("ui.conversation.history") },
    // Quick jump (Orca pattern 4, single-uiux G1): the sent-message list with its search focused. Orca's Cmd/Ctrl+J and
    // Ctrl+Shift+J are VS Code's panel and search-details keys; Alt+Shift+J has no VS Code default and no chat action.
    { id: "quickJump", group: "history", fallback: "Alt+Shift+J", questionTab: "questions", search: true, label: () => t("ui.shortcuts.quick.jump") },
    // Previous/next sent message in the conversation (VS Code 1.105 chat, Zed, Claude Code). VS Code's Ctrl+Alt+Up/Down
    // (⌥⌘↑/↓) is "add cursor" on Windows and switches workspaces on GNOME; Alt+Shift+Up/Down acts only in a focused editor.
    { id: "questionPrevious", group: "history", fallback: "Alt+Shift+ArrowUp", questionStep: -1, label: () => t("ui.shortcuts.question.previous") },
    { id: "questionNext", group: "history", fallback: "Alt+Shift+ArrowDown", questionStep: 1, label: () => t("ui.shortcuts.question.next") },
    { id: "botMenu", group: "bot", bot: true, fallback: "Alt+Shift+B", label: () => t("ui.shortcuts.bot.menu", botDisplayName()) },
    { id: "botFeed", group: "bot", bot: true, fallback: "Alt+Shift+1", button: '[data-bot-action="feed"]', label: () => t("bot.feed") },
    { id: "botPlay", group: "bot", bot: true, fallback: "Alt+Shift+2", button: '[data-bot-action="play"]', label: () => t("bot.play") },
    { id: "botSleep", group: "bot", bot: true, fallback: "Alt+Shift+3", button: '[data-bot-action="sleep"]', label: () => t("bot.sleep") },
    { id: "botPet", group: "bot", bot: true, fallback: "Alt+Shift+4", button: '[data-companion-action="pet"]', label: () => t("bot.pet") },
    { id: "botPraise", group: "bot", bot: true, fallback: "Alt+Shift+5", button: '[data-companion-action="praise"]', label: () => t("bot.praise") },
    { id: "botCall", group: "bot", bot: true, fallback: "Alt+Shift+6", button: '[data-companion-action="call"]', label: () => t("bot.call") },
    // Basic controls keep their browser behavior on the default key and are
    // emulated when rebound, so the default key stops acting once replaced.
    { id: "close", group: "basic", required: true, native: "Escape", fallback: "Escape", label: () => t("ui.close.settings.or.an.open.menu") },
    { id: "focusNext", group: "basic", required: true, native: "Tab", fallback: "Tab", label: () => t("ui.shortcuts.focus.next") },
    { id: "focusPrevious", group: "basic", required: true, native: "Shift+Tab", fallback: "Shift+Tab", label: () => t("ui.shortcuts.focus.previous") },
    { id: "settingsTabPrevious", group: "basic", scope: "tabs", fallback: "ArrowLeft", label: () => t("ui.shortcuts.tab.previous") },
    { id: "settingsTabNext", group: "basic", scope: "tabs", fallback: "ArrowRight", label: () => t("ui.shortcuts.tab.next") },
    { id: "settingsTabFirst", group: "basic", scope: "tabs", fallback: "Home", label: () => t("ui.shortcuts.tab.first") },
    { id: "settingsTabLast", group: "basic", scope: "tabs", fallback: "End", label: () => t("ui.shortcuts.tab.last") }
  ];
  const legacyShortcuts = { enter: "Enter", "mod-enter": "Mod+Enter", "alt-enter": "Alt+Enter", "mod-shift-enter": "Mod+Shift+Enter", none: "" };
  const shortcutApple = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");
  const shortcutKeyNames = { Mod: shortcutApple ? "⌘" : "Ctrl", Alt: shortcutApple ? "⌥" : "Alt", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Plus: "+", Escape: "Esc" };
  const shortcutList = document.getElementById("shortcut-bindings");
  const shortcutStatus = document.getElementById("shortcuts-status");
  // Recording flow: choose an action, press the keys, then confirm or cancel.
  let shortcutRecording;
  const shortcuts = {};
  // Version 1 stored "" for actions that had no default yet; give them one.
  const shortcutDefaultsVersion = 2;
  const legacyEmpty = saved?.shortcutDefaultsVersion !== shortcutDefaultsVersion;
  // An action added after the bindings were saved takes its default only when no saved binding already uses that key.
  const savedKeys = new Set(Object.values(saved?.shortcuts || {}).filter(value => typeof value === "string" && value));
  for (const action of shortcutActions) {
    let value = saved?.shortcuts?.[action.id];
    if (legacyEmpty && value === "" && !Object.values(saved?.shortcuts || {}).includes(action.fallback)) value = action.fallback;
    if (Object.hasOwn(legacyShortcuts, value)) value = legacyShortcuts[value];
    const valid = typeof value === "string" && (value ? !shortcutProblem(action, value) : !action.required) &&
      !(value && Object.values(shortcuts).includes(value));
    const added = saved?.shortcuts && !Object.hasOwn(saved.shortcuts, action.id) && !action.required && savedKeys.has(action.fallback);
    shortcuts[action.id] = valid ? value : added ? "" : action.fallback;
  }
  if (new Set(Object.values(shortcuts).filter(Boolean)).size !== Object.values(shortcuts).filter(Boolean).length) {
    for (const action of shortcutActions) shortcuts[action.id] = action.fallback;
  }
  function shortcutFromEvent(event) {
    if (event.ctrlKey && event.metaKey) return "";
    const code = event.code || "";
    const raw = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit\d$/.test(code) ? code.slice(5) : event.key;
    if (!raw || ["Control", "Meta", "Shift", "Alt", "AltGraph", "CapsLock", "Process", "Unidentified", "Dead"].includes(raw)) return "";
    const key = raw === " " ? "Space" : raw === "+" ? "Plus" : raw.length === 1 ? raw.toUpperCase() : raw;
    return [event.ctrlKey || event.metaKey ? "Mod" : "", event.altKey ? "Alt" : "", event.shiftKey ? "Shift" : "", key].filter(Boolean).join("+");
  }
  function shortcutProblem(action, binding) {
    const parts = binding.split("+"), key = parts.at(-1);
    if (parts.includes("Mod") || parts.includes("Alt")) return "";
    // Unmodified typing and editing keys would stop working in text fields.
    if (key.length === 1 || key === "Space" || key === "Backspace" || key === "Delete") return "ui.shortcuts.needs.modifier";
    if (key === "Enter" && action.scope !== "prompt") return "ui.shortcuts.needs.modifier";
    if (/^(Arrow|Page)|^(Home|End)$/.test(key) && action.scope !== "tabs" && !(action.lineEdge && /^Arrow(Up|Down)$/.test(key))) return "ui.shortcuts.needs.modifier";
    return "";
  }
  // isComposing alone misses some IMEs (for example the Enter that ends a Hangul composition), so the
  // composition events themselves are tracked; the end clears only after that same key event has run.
  let composing = false;
  document.addEventListener("compositionstart", function () { composing = true; }, true);
  document.addEventListener("compositionend", function () { setTimeout(function () { composing = false; }, 0); }, true);
  function shortcutComposing(event) {
    return composing || event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229;
  }
  function matchesShortcut(event, binding) {
    return !!binding && !shortcutComposing(event) && shortcutFromEvent(event) === binding;
  }
  function shortcutLabel(binding) {
    return binding ? binding.split("+").map(part => shortcutKeyNames[part] || part).join(" + ") : t("ui.shortcuts.none");
  }
  function shortcutAria(binding) {
    if (!binding) return "";
    const keys = binding.split("+").map(part => part === "Space" ? "Space" : part === "Plus" ? "+" : part);
    return keys.includes("Mod") ? ["Control", "Meta"].map(mod => keys.map(part => part === "Mod" ? mod : part).join("+")).join(" ") : keys.join("+");
  }
  function shortcutButton(text, handler, className) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    if (className) button.className = className;
    button.addEventListener("click", handler);
    return button;
  }
  function renderShortcutRow(action) {
      const row = document.createElement("div");
      row.id = action.id === "bot" ? "bot-talk-shortcut-row" : "shortcut-row-" + action.id;
      row.dataset.shortcutAction = action.id;
      row.hidden = !!action.bot && !host.state.botsAvailable;
      const term = document.createElement("dt"), detail = document.createElement("dd");
      const label = document.createElement("label");
      label.textContent = action.label();
      term.append(label);
      const recording = shortcutRecording?.id === action.id;
      const value = document.createElement("kbd");
      value.className = "shortcut-binding";
      value.id = "shortcut-" + action.id;
      value.dataset.binding = recording ? shortcutRecording.binding || "" : shortcuts[action.id];
      if (recording) {
        row.dataset.recording = shortcutRecording.binding ? "pending" : "listening";
        value.textContent = shortcutRecording.binding ? shortcutLabel(shortcutRecording.binding) : t("ui.shortcuts.recording");
        const confirm = shortcutButton(t("ui.shortcuts.confirm"), confirmShortcut, "shortcut-confirm");
        confirm.disabled = !shortcutRecording.binding || !!shortcutRecording.problem;
        detail.append(value, confirm, shortcutButton(t("ui.shortcuts.cancel"), () => cancelShortcut(true), "shortcut-cancel"));
      } else {
        const change = shortcutButton(t("ui.shortcuts.change"), () => startShortcut(action.id), "shortcut-change");
        change.setAttribute("aria-label", t("ui.shortcuts.change.named", action.label()));
        value.textContent = shortcutLabel(shortcuts[action.id]);
        detail.append(value, change);
        if (!action.required) {
          const clear = shortcutButton(t("ui.shortcuts.clear"), () => clearShortcut(action.id), "shortcut-clear");
          clear.disabled = !shortcuts[action.id];
          clear.setAttribute("aria-label", t("ui.shortcuts.clear.named", action.label()));
          detail.append(clear);
        }
      }
      label.htmlFor = value.id;
      row.append(term, detail);
      return row;
  }
  function renderShortcuts() {
    shortcutList.replaceChildren(...shortcutGroups.map(group => {
      const section = document.createElement("section");
      section.className = "shortcut-group";
      section.dataset.shortcutGroup = group.id;
      section.hidden = !!group.bot && !host.state.botsAvailable;
      const heading = document.createElement("h3");
      heading.id = "shortcut-group-" + group.id;
      heading.textContent = group.label();
      const list = document.createElement("dl");
      list.className = "settings-shortcuts";
      list.setAttribute("aria-labelledby", heading.id);
      list.append(...shortcutActions.filter(action => action.group === group.id).map(renderShortcutRow));
      section.append(heading, list);
      return section;
    }));
    const sendLabel = shortcutLabel(shortcuts.send);
    sendButton.title = t("ui.send.message") + " (" + sendLabel + ")";
    for (const [button, action] of [[sendButton, "send"], [host.botTalkButton, "bot"]]) {
      if (shortcuts[action]) button.setAttribute("aria-keyshortcuts", shortcutAria(shortcuts[action]));
      else button.removeAttribute("aria-keyshortcuts");
    }
    for (const action of shortcutActions.filter(action => action.button)) {
      const button = host.botMenu.querySelector(action.button);
      if (shortcuts[action.id]) button.setAttribute("aria-keyshortcuts", shortcutAria(shortcuts[action.id]));
      else button.removeAttribute("aria-keyshortcuts");
    }
    if (shortcuts.botMenu) factoryBot.setAttribute("aria-keyshortcuts", shortcutAria(shortcuts.botMenu));
    else factoryBot.removeAttribute("aria-keyshortcuts");
  }
  function focusShortcutControl(id, selector) {
    document.querySelector('[data-shortcut-action="' + id + '"] ' + selector)?.focus({ preventScroll: true });
  }
  function startShortcut(id) {
    shortcutRecording = { id: id };
    shortcutStatus.textContent = id === "close" ? t("ui.shortcuts.recording.plain") : t("ui.shortcuts.recording.hint", shortcutLabel(shortcuts.close));
    renderShortcuts();
    focusShortcutControl(id, ".shortcut-cancel");
  }
  function cancelShortcut(restoreFocus) {
    if (!shortcutRecording) return;
    const id = shortcutRecording.id;
    shortcutRecording = undefined;
    shortcutStatus.textContent = "";
    renderShortcuts();
    if (restoreFocus) focusShortcutControl(id, ".shortcut-change");
  }
  function confirmShortcut() {
    if (!shortcutRecording?.binding || shortcutRecording.problem) return;
    const id = shortcutRecording.id;
    shortcuts[id] = shortcutRecording.binding;
    shortcutRecording = undefined;
    shortcutStatus.textContent = "";
    renderShortcuts();
    persist();
    focusShortcutControl(id, ".shortcut-change");
  }
  function clearShortcut(id) {
    shortcuts[id] = "";
    shortcutStatus.textContent = "";
    renderShortcuts();
    persist();
    focusShortcutControl(id, ".shortcut-change");
  }
  function runShortcut(action) {
    if (action.history) {
      const details = document.getElementById(action.history);
      if (details.hidden) return;
      host.chatHistory?.selectHistoryTab(action.historyTab);
      details.open = true;
      details.querySelector("summary").focus({ preventScroll: true });
      return;
    }
    if (action.questionStep) { host.chatNavigation.jumpToQuestion(action.questionStep); return; }
    if (action.questionTab) {
      if (host.state.role !== "main") return;
      host.chatNavigation.openQuestionMenu(action.questionTab, { search: action.search === true });
      return;
    }
    if (action.id === "botMenu") { factoryBot.click(); return; }
    if (action.id === "sendNow") { host.chatPendingQueue?.sendNowShortcut(); return; }
    const button = host.botMenu.querySelector(action.button);
    if (!button || button.disabled || button.hidden) return;
    // Menu actions restore focus to the bot; a shortcut keeps the Human's place.
    const focused = document.activeElement;
    button.click();
    if (focused && focused !== document.body && document.contains(focused)) focused.focus({ preventScroll: true });
  }
  function runGlobalShortcut(event, action) {
    if (document.querySelector("dialog[open]")) return false;
    if (action.bot && (!host.state.botsEnabled || factoryBot.hidden)) return false;
    event.preventDefault();
    if (!event.repeat) runShortcut(action);
    return true;
  }
  function moveFocus(step) {
    const root = document.querySelector("dialog[open]") || document;
    const items = [...root.querySelectorAll("a[href], button, input, select, textarea, summary, [tabindex]")].filter(item =>
      !item.disabled && item.tabIndex >= 0 && !item.closest("[hidden], [inert]") && item.getClientRects().length);
    if (!items.length) return;
    const index = items.indexOf(document.activeElement);
    items[index < 0 ? (step > 0 ? 0 : items.length - 1) : (index + step + items.length) % items.length].focus();
  }
  function emulateEscape() {
    const target = document.activeElement || document.body;
    const escape = new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true });
    if (!target.dispatchEvent(escape)) return;
    const dialog = document.querySelector("dialog[open]");
    if (dialog && dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
  }

  return {
    matchesShortcut, shortcuts,
    get shortcutRecording() { return shortcutRecording; },
    set shortcutRecording(value) { shortcutRecording = value; },
    shortcutFromEvent, shortcutComposing, cancelShortcut, shortcutActions, shortcutProblem,
    shortcutStatus, shortcutLabel, renderShortcuts, focusShortcutControl, emulateEscape, moveFocus,
    runGlobalShortcut, shortcutAria, shortcutDefaultsVersion
  };
};
