globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.navigation = function (host) {
  "use strict";

  const {
    closeSettingMenu, sessionMenu, state, vscode, prompt, questionMenu, questionButton,
    promptSurface, questionTabs, matchesShortcut, shortcuts, indexedTimeline, uiLocale,
    eventVersion, t, questionList, updateAutoScrollControl,
    sessionList
  } = host;

  const questionSearch = document.createElement("input");
  questionSearch.id = "question-search";
  questionSearch.type = "search";
  questionSearch.className = "chat-list-search";
  questionSearch.setAttribute("aria-controls", "question-list");
  const searchCount = document.createElement("div");
  searchCount.className = "question-search-count";
  searchCount.setAttribute("role", "status");
  questionList.before(questionSearch, searchCount);
  questionSearch.addEventListener("input", () => {
    host.questionPageStart = 0;
    renderQuestionList();
  });
  questionSearch.addEventListener("keydown", event => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      questionList.querySelector("[data-jump-key]")?.focus();
    }
    // Quick jump (Orca pattern 4, single-uiux G1): Enter goes to the first result, as the palette's top row.
    if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const first = questionList.querySelector("[data-jump-key]");
      if (!first) return;
      event.preventDefault();
      first.click();
    }
  });

  // The timeline's first screen tells a conversation still loading from a first conversation (Orca pattern 9,
  // single-uiux G1). host.initialize names the agent whose history the host restores when the runtime is available;
  // that agent's conversation.history, or the host's restore failure, ends the wait. Only the single chat's hero shows it.
  let historyWait;
  const emptyGuide = document.createElement("div");
  emptyGuide.className = "empty-guide";
  emptyGuide.dataset.roleOnly = "performer";
  document.getElementById("empty-state")?.append(emptyGuide);
  window.addEventListener("message", event => {
    const message = event.data;
    if (!message || typeof message !== "object") return;
    if (message.type === "host.initialize") historyWait = message.agentId && message.runtimeAvailable !== false ? message.agentId : undefined;
    else if (message.type === "conversation.history" && !message.session && message.agentId === historyWait) historyWait = undefined;
    else if (message.type === "host.notice" && message.level === "error" && /conversation history/i.test(String(message.text || ""))) historyWait = undefined;
    else return;
    // After the chat's own handler has applied the same message (its language, its timeline).
    setTimeout(() => {
      renderEmptyGuide();
      if (!questionMenu.hidden) renderQuestionList();
    }, 0);
  });

  function renderEmptyGuide() {
    const loading = historyWait !== undefined;
    const key = loading ? "loading" : "first";
    if (emptyGuide.dataset.state === key && emptyGuide.dataset.locale === uiLocale()) return;
    emptyGuide.dataset.state = key;
    emptyGuide.dataset.locale = uiLocale();
    emptyGuide.replaceChildren(loading
      ? globalThis.AgentFactoryLoading.indicator(t("ui.empty.conversation.loading"))
      // One quiet line: the composer right below is where the first message goes, so the hero needs no button to it
      // (사용자님 2026-12-08).
      : globalThis.AgentFactoryComponents.emptyState(t("ui.empty.conversation.first")), ...(loading ? [] : [starterLinks()]));
  }
  // A few starting requests as quiet text links (prompt-suggestion pattern, 사용자님 2026-12-08): each fills the composer
  // for editing and sends nothing; they leave with the hero once the conversation starts.
  const STARTERS = {
    ko: ["최근 변경 사항을 검토해 주세요.", "실패한 검사의 원인을 찾아 주세요.", "이 프로젝트의 구조를 설명해 주세요."],
    en: ["Review the recent changes.", "Find why the failing check fails.", "Explain how this project is organised."]
  };
  function starterLinks() {
    const list = document.createElement("p");
    list.className = "empty-starters";
    for (const text of STARTERS[uiLocale() === "ko" ? "ko" : "en"]) {
      const link = document.createElement("button");
      link.type = "button";
      link.className = "empty-starter";
      link.textContent = text;
      link.addEventListener("click", () => {
        prompt.value = text;
        prompt.dispatchEvent(new Event("input", { bubbles: true }));
        prompt.focus();
        prompt.setSelectionRange(text.length, text.length);
      });
      list.append(link);
    }
    return list;
  }
  renderEmptyGuide();

  function openSessionMenu() {
    closeSettingMenu(false);
    closeQuestionMenu(false);
    sessionMenu.hidden = false;
    state.sessionsLoading = true;
    renderSessionList();
    vscode.postMessage({ type: "sessions.request" });
  }

  function closeSessionMenu(restoreFocus) {
    sessionMenu.hidden = true;
    if (restoreFocus) {
      prompt.focus();
    }
  }

  function positionQuestionMenu() {
    if (questionMenu.hidden) return;
    // Use the whole action row so wrapped buttons share the same available height.
    const anchor = questionButton.closest(".composer-actions").getBoundingClientRect();
    const frame = promptSurface.closest(".composer").getBoundingClientRect();
    const gap = 8, margin = 12;
    questionMenu.style.width = frame.width + "px";
    questionMenu.style.left = frame.left + "px";
    questionMenu.style.bottom = (window.innerHeight - anchor.top + gap) + "px";
    questionMenu.style.maxHeight = Math.max(0, anchor.top - gap - margin) + "px";
  }
  window.addEventListener("resize", positionQuestionMenu);
  const questionPositionObserver = new ResizeObserver(positionQuestionMenu);
  questionPositionObserver.observe(promptSurface);
  questionPositionObserver.observe(questionButton);

  function selectQuestionTab(name, focus = true, requestHistory = true) {
    if (name === "history" && state.role !== "main") name = "questions";
    for (const tab of questionTabs) {
      const selected = tab.dataset.questionTab === name;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      document.getElementById(tab.getAttribute("aria-controls")).hidden = !selected;
      if (selected && focus) tab.focus();
    }
    if (name === "questions") {
      renderQuestionList();
    } else if (requestHistory) {
      // Reopening keeps the listed conversations while they refresh; the first open shows the list's shape.
      const list = host.chatHistory.conversationList;
      if (list.querySelector(".conversation-history-entry")) globalThis.AgentFactoryLoading.refreshing(list, true);
      else list.replaceChildren(globalThis.AgentFactoryLoading.skeleton(t("ui.conversation.loading"), 4, "history-empty"));
      vscode.postMessage({ type: "conversations.request" });
    }
  }

  for (const tab of questionTabs) {
    tab.addEventListener("click", function () { selectQuestionTab(tab.dataset.questionTab); });
    tab.addEventListener("keydown", function (event) {
      const available = questionTabs.filter(item => !item.hidden);
      const index = available.indexOf(tab);
      let next;
      if (matchesShortcut(event, shortcuts.settingsTabNext)) next = (index + 1) % available.length;
      if (matchesShortcut(event, shortcuts.settingsTabPrevious)) next = (index + available.length - 1) % available.length;
      if (matchesShortcut(event, shortcuts.settingsTabFirst)) next = 0;
      if (matchesShortcut(event, shortcuts.settingsTabLast)) next = available.length - 1;
      if (next === undefined) return;
      event.preventDefault();
      selectQuestionTab(available[next].dataset.questionTab);
    });
  }

  // The quick-jump shortcut opens this list with its search focused and returns focus where it was on Escape.
  let returnFocus;
  function openQuestionMenu(tabName = "questions", options = {}) {
    const focused = document.activeElement;
    closeSettingMenu(false);
    closeSessionMenu(false);
    renderQuestionList();
    questionMenu.hidden = false;
    questionButton.setAttribute("aria-expanded", "true");
    selectQuestionTab(tabName, !options.search);
    positionQuestionMenu();
    returnFocus = undefined;
    if (options.search && tabName === "questions") {
      if (focused && focused !== document.body && !questionMenu.contains(focused)) returnFocus = focused;
      questionSearch.focus();
      questionSearch.select();
    }
  }

  function closeQuestionMenu(restoreFocus) {
    questionMenu.hidden = true;
    questionButton.setAttribute("aria-expanded", "false");
    const back = returnFocus;
    returnFocus = undefined;
    if (restoreFocus) {
      if (back?.isConnected && !back.closest("[hidden], [inert]")) back.focus();
      else questionButton.focus();
    }
  }

  // Quick jump (Orca pattern 4, single-uiux G1) widens the sent-message list instead of opening a second palette: with
  // words typed it also finds answers and the helper boxes drawn in the timeline, each row naming its scope.
  const answerWords = new WeakMap();
  const textMatch = globalThis.AgentFactoryComponents.textMatch;
  function fold(text) { return textMatch.fold(text, uiLocale()); }
  function messageWords(question) {
    return [host.displayUserText?.(question) ?? question.text ?? "", ...(question.attachments || []).map(attachment => attachment.name || "")].join("\n");
  }
  // An answer's readable words: no interview markers, markdown marks or link targets.
  function answerText(event) {
    const cached = answerWords.get(event);
    if (cached?.source === event.text) return cached.text;
    const text = String(event.text || "").replace(/<\/?agent-factory-[^>]*>/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[`*_#>|~]+/g, " ").replace(/\s+/g, " ").trim().normalize("NFC");
    answerWords.set(event, { source: event.text, text });
    return text;
  }
  // A long answer shows the words around its first match.
  function snippet(text, query) { return textMatch.snippet(text, query, uiLocale()); }
  // Every helper of the chat from the helper dock's list, drawn in the timeline or not (single-uiux L); a drawn one keeps
  // its place after its owner's message. A chat without the dock (a conductor chat) finds the helper lines drawn.
  function helperEntries(positions) {
    const seen = new Set();
    const drawn = [...document.querySelectorAll("#timeline .helper-row[data-row-key]")].flatMap(row => {
      const rowKey = row.dataset.rowKey;
      if (seen.has(rowKey)) return [];
      seen.add(rowKey);
      const head = row.querySelector(".helper-head");
      const label = (head?.getAttribute("aria-label") || head?.textContent || "").replace(/\s+/g, " ").trim();
      const ownerId = row.closest(".message")?.dataset.id;
      const position = positions.get(ownerId);
      return [{ kind: "helper", key: "helper:" + rowKey, rowKey, ownerId, label, words: label + "\n" + (row.dataset.helperAgent || ""), order: (position ?? Number.MAX_SAFE_INTEGER) + 0.5 }];
    });
    const listed = host.chatHelperDock?.jumpEntries() || [];
    if (!listed.length) return drawn;
    const places = new Map(drawn.map(entry => [entry.rowKey, entry]));
    return listed.map(entry => ({ kind: "helper", key: "helper:" + entry.key, rowKey: entry.key, ownerId: places.get(entry.key)?.ownerId, label: entry.label,
      words: entry.label + "\n" + entry.agentId, order: places.get(entry.key)?.order ?? Number.MAX_SAFE_INTEGER }));
  }
  function jumpEntries(index, query) {
    const messages = index.questions.map(event => ({ kind: "message", key: "message:" + event.id, id: event.id, event, order: index.positions.get(event.id) ?? 0 }));
    if (!query) return messages;
    const answers = state.timeline.filter(event => event.type === "assistant" && event.phase !== "commentary" && typeof event.text === "string" && event.text.trim())
      .map(event => ({ kind: "answer", key: "answer:" + event.id, id: event.id, event, label: answerText(event), order: index.positions.get(event.id) ?? 0 }))
      .filter(entry => fold(entry.label).includes(query));
    return [
      ...messages.filter(entry => fold(messageWords(entry.event)).includes(query)),
      ...answers,
      ...helperEntries(index.positions).filter(entry => fold(entry.words).includes(query))
    ].sort((a, b) => a.order - b.order);
  }
  function markMatches(text, display, query) { textMatch.mark(text, display, query, uiLocale()); }
  // The row's first line: its scope while searching, then its words.
  function itemLine(item, kind, query) {
    let line = item.querySelector(".question-item-line");
    if (!line) {
      line = document.createElement("span");
      line.className = "question-item-line";
      const text = document.createElement("span");
      text.className = "question-item-text";
      line.append(text);
      item.prepend(line);
    }
    const text = line.querySelector(".question-item-text");
    line.replaceChildren(...(query ? [globalThis.AgentFactoryComponents.badge(t("ui.jump.scope." + kind), { className: "jump-scope" })] : []), text);
    return text;
  }
  function emptyAction(label, run) {
    // The list is replaced before the outside-click handler sees the click.
    return { label: t(label), onClick: event => { event.stopPropagation(); run(); } };
  }

  function renderQuestionList() {
    const index = indexedTimeline();
    if (host.questionSourceId !== index.id) {
      questionSearch.value = "";
      host.questionSourceId = index.id;
      host.questionPageStart = 0;
      host.questionListKey = undefined;
      host.questionElements.clear();
    }
    questionSearch.placeholder = t("ui.jump.search");
    questionSearch.setAttribute("aria-label", t("ui.jump.search"));
    const typed = questionSearch.value.trim();
    const query = fold(typed);
    const entries = jumpEntries(index, query);
    const counts = { message: 0, answer: 0, helper: 0 };
    for (const entry of entries) counts[entry.kind]++;
    searchCount.textContent = query ? t("ui.jump.matches", entries.length, counts.message, counts.answer, counts.helper)
      : index.questions.length ? t("ui.questions.matches", entries.length, index.questions.length) : "";
    const pageSize = 100;
    host.questionPageStart = Math.min(host.questionPageStart, Math.max(0, Math.floor((entries.length - 1) / pageSize) * pageSize));
    const visible = entries.slice(host.questionPageStart, host.questionPageStart + pageSize);
    const key = [index.id, query, host.questionPageStart, entries.length, uiLocale(), historyWait !== undefined, ...visible.map(entry =>
      entry.kind === "helper" ? entry.key + entry.label : [entry.key, eventVersion(entry.event), entry.kind === "message" ? host.secureMessage?.(entry.event) : ""])].join(":");
    if (host.questionListKey === key) return;
    host.questionListKey = key;
    const fragment = document.createDocumentFragment();
    const retained = new Set();
    function pageButton(direction, label, enabled, offset) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "question-item question-page";
      button.dataset.questionPage = direction;

      button.textContent = t(label);
      button.disabled = !enabled;
      button.addEventListener("click", function (event) {
        // Replacing the page detaches this button before the outside-click handler.
        event.stopPropagation();
        host.questionPageStart += offset;
        renderQuestionList();
        questionList.querySelector("[data-jump-key]")?.focus();
      });
      button.addEventListener("keydown", handleQuestionListKeydown);
      fragment.append(button);
    }
    if (entries.length > pageSize) pageButton("previous", "ui.history.previous", host.questionPageStart > 0, -pageSize);
    visible.forEach(function (entry) {
      if (entry.kind !== "message") {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "question-item";
        Object.assign(item.dataset, { jumpKey: entry.key, jumpKind: entry.kind });
        markMatches(itemLine(item, entry.kind, query), entry.kind === "answer" ? snippet(entry.label, query) : entry.label, query);
        item.addEventListener("click", function () {
          closeQuestionMenu(false);
          if (entry.kind === "answer") jumpToEntry(entry.id);
          else jumpToHelper(entry);
        });
        item.addEventListener("keydown", handleQuestionListKeydown);
        const row = document.createElement("div");
        row.className = "question-row";
        row.append(item);
        fragment.append(row);
        return;
      }
      const question = entry.event;
      retained.add(question.id);
      let item = host.questionElements.get(question.id);
      if (!item) {
        item = document.createElement("button");
        item.type = "button";
        item.className = "question-item";
        Object.assign(item.dataset, { questionId: question.id, jumpKey: entry.key, jumpKind: "message" });
        item.addEventListener("click", function () {
          closeQuestionMenu(false);
          jumpToEntry(question.id);
        });
        item.addEventListener("keydown", handleQuestionListKeydown);
        const row = document.createElement("div");
        row.className = "question-row";
        const copy = document.createElement("button");
        copy.type = "button";
        copy.className = "question-copy setting-button";
        copy.append(globalThis.AgentFactoryIcons.action("copy", "question-copy-icon"));
        copy.addEventListener("click", function () {
          const position = indexedTimeline().positions.get(question.id);
          const current = position === undefined ? undefined : state.timeline[position];
          if (typeof current?.text === "string" && current.text.length) {
            vscode.postMessage({ type: "message.copy", text: current.text });
          }
        });
        copy.addEventListener("keydown", handleQuestionListKeydown);
        row.append(item, copy);
        host.questionElements.set(question.id, item);
      }
      const copy = item.parentElement.querySelector(".question-copy");
      copy.title = t("ui.copy.question");
      copy.setAttribute("aria-label", t("ui.copy.question"));
      copy.hidden = host.secureMessage?.(question) === true;
      copy.disabled = typeof question.text !== "string" || !question.text.length;
      const attachmentNames = (Array.isArray(question.attachments) ? question.attachments : [])
        .map(function (attachment) { return attachment.name; }).filter(Boolean);
      const matchingAttachments = query ? attachmentNames.filter(name => fold(name).includes(query)) : [];
      const label = (host.displayUserText?.(question) ?? question.text)?.trim() || (attachmentNames.length ? t("ui.attachments.c53076") + attachmentNames.join(", ") : t("ui.message.with.attachments"));
      markMatches(itemLine(item, "message", query), label.normalize("NFC"), query);
      item.querySelector(".question-match-source")?.remove();
      if (matchingAttachments.length) {
        const source = document.createElement("span");
        source.className = "question-match-source";
        source.textContent = t("ui.questions.attachmentMatch", matchingAttachments.join(", "));
        item.append(source);
      }
      fragment.append(item.parentElement);
    });
    if (entries.length > pageSize) pageButton("next", "ui.history.next", host.questionPageStart + pageSize < entries.length, pageSize);
    // An empty list says which empty it is and the next step (Orca pattern 9, single-uiux G1).
    if (!entries.length) {
      const components = globalThis.AgentFactoryComponents;
      if (query) fragment.append(components.emptyState(t("ui.jump.no.matches", typed), "question-empty", emptyAction("ui.empty.clear.search", () => {
        questionSearch.value = "";
        host.questionPageStart = 0;
        renderQuestionList();
        questionSearch.focus();
      })));
      else if (historyWait !== undefined) fragment.append(globalThis.AgentFactoryLoading.indicator(t("ui.empty.conversation.loading"), "question-empty"));
      else fragment.append(components.emptyState(t("ui.no.user.questions.yet"), "question-empty", emptyAction("ui.empty.write.first", () => {
        closeQuestionMenu(false);
        prompt.focus();
      })));
    }
    questionList.replaceChildren(fragment);
    for (const id of host.questionElements.keys()) if (!retained.has(id)) host.questionElements.delete(id);
  }

  function handleQuestionListKeydown(event) {
    const copy = event.currentTarget.classList.contains("question-copy");
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const row = event.currentTarget.closest(".question-row");
      const target = row?.querySelector(event.key === "ArrowRight" ? ".question-copy:not(:disabled)" : ".question-item");
      if (target) { event.preventDefault(); target.focus(); }
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = Array.from(questionList.querySelectorAll(copy ? ".question-copy:not(:disabled)" : ".question-item:not(:disabled)"));
    const index = items.indexOf(event.currentTarget);
    const offset = event.key === "ArrowDown" ? 1 : -1;
    event.preventDefault();
    // Up from the first result returns to the search, as in a palette.
    if (!copy && index === 0 && offset < 0) { questionSearch.focus(); return; }
    items[(index + offset + items.length) % items.length]?.focus();
  }

  // A sent message or an answer: the mounted window moves to it when it is not mounted.
  function jumpToEntry(id) {
    const position = indexedTimeline().positions.get(id);
    if (position === undefined || !["user", "assistant"].includes(state.timeline[position].type)) return;
    cancelAnimationFrame(host.autoScrollFrame);
    host.followLatest = false;
    if (!host.messageElements.has(id)) host.showAround(id);
    const target = host.messageElements.get(id);
    if (!target) return;
    updateAutoScrollControl();
    // A long answer starts at its top; a short one sits in the middle.
    const timeline = target.closest(".timeline") || document.getElementById("timeline");
    target.scrollIntoView({ block: timeline && target.offsetHeight > timeline.clientHeight * 0.8 ? "start" : "center" });
    if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.classList.add("message-jump-target");
    window.setTimeout(function () {
      target.classList.remove("message-jump-target");
    }, 1200);
  }

  // The sent message before or after the one being read: the focused message, else the first one in view.
  function jumpToQuestion(step) {
    const { positions } = indexedTimeline();
    const view = document.getElementById("timeline").getBoundingClientRect();
    const current = document.activeElement?.closest?.("#timeline .message[data-id]") ||
      [...document.querySelectorAll("#timeline .message[data-id]:not([hidden])")].find(element => element.getBoundingClientRect().bottom > view.top + 1);
    const from = positions.get(current?.dataset.id) ?? (step < 0 ? state.timeline.length : -1);
    for (let index = from + step; index >= 0 && index < state.timeline.length; index += step) {
      if (state.timeline[index].type === "user") { jumpToEntry(state.timeline[index].id); return; }
    }
  }

  // A helper goes to the helper dock; without the dock, to its line in the timeline (its owner's message is drawn
  // first when the line went out of the page window).
  function jumpToHelper(entry) {
    if (host.chatHelperDock?.select(entry.rowKey, { reveal: true, read: true })) return;
    const find = () => [...document.querySelectorAll("#timeline .helper-row")].find(row => row.dataset.rowKey === entry.rowKey);
    let row = find();
    if (!row && entry.ownerId) { jumpToEntry(entry.ownerId); row = find(); }
    if (!row) return;
    cancelAnimationFrame(host.autoScrollFrame);
    host.followLatest = false;
    updateAutoScrollControl();
    row.scrollIntoView({ block: "center" });
    if (!row.hasAttribute("tabindex")) row.tabIndex = -1;
    row.focus({ preventScroll: true });
  }

  function renderSessionList() {
    sessionList.replaceChildren();
    globalThis.AgentFactoryLoading.refreshing(sessionList, false);
    // Reopening keeps the last list while it refreshes; only the first open shows the list's shape.
    if (state.sessionsLoading && state.sessions.length === 0) {
      sessionList.append(globalThis.AgentFactoryLoading.skeleton(t("ui.loading.sessions"), 3, "session-empty"));
      return;
    }
    if (state.sessions.length === 0) {
      sessionList.append(sessionEmpty(t("ui.no.main.agent.sessions.to.load")));
      return;
    }
    for (const session of state.sessions) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "session-item";
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(session.agentId === state.agentId));
      const name = document.createElement("span");
      name.className = "session-item-name";
      name.textContent = session.agentId;
      const meta = document.createElement("span");
      meta.className = "session-item-meta";
      meta.textContent = [session.model, formatSessionDate(session.updatedAt)].filter(Boolean).join(" · ") || t("ui.main.agent");
      item.append(name, meta);
      item.addEventListener("click", function () {
        vscode.postMessage({ type: "session.select", agentId: session.agentId });
      });
      item.addEventListener("keydown", handleSessionListKeydown);
      sessionList.append(item);
    }
    // Marked after the rows are back, so measuring the scrolling box cannot reset the scroll.
    globalThis.AgentFactoryLoading.refreshing(sessionList, state.sessionsLoading);
  }

  function sessionEmpty(text) {
    const empty = document.createElement("div");
    empty.className = "session-empty";
    empty.textContent = text;
    return empty;
  }

  function formatSessionDate(value) {
    if (typeof value !== "string") {
      return "";
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(uiLocale());
  }

  function handleSessionListKeydown(event) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
      return;
    }
    const items = Array.from(event.currentTarget.parentElement.querySelectorAll('[role="option"]:not(:disabled)'));
    const index = items.indexOf(event.currentTarget);
    const offset = event.key === "ArrowDown" ? 1 : -1;
    event.preventDefault();
    items[(index + offset + items.length) % items.length]?.focus();
  }

  function updateQuestionControl() {
    // A single chat's one-to-one button (chat.js) shows once the chat is known to be a single with a session.
    const direct = document.getElementById("direct-button");
    if (direct) direct.hidden = !(state.role === "main" && state.conductorChat === false && state.agentId);
    // A conductor chat's two-bubble button opens the owners' room instead (Human 2026-11-15, message 99d1efd1).
    if (state.role === "main" && state.conductorChat === true) {
      const open = document.querySelector(".timeline-region")?.classList.contains("owner-room-open") === true;
      questionButton.title = t(open ? "ownerRoom.back" : "ownerRoom.title");
      questionButton.setAttribute("aria-label", questionButton.title);
      questionButton.removeAttribute("aria-haspopup"); questionButton.removeAttribute("aria-controls");
      questionButton.setAttribute("aria-pressed", String(open));
      return;
    }
    questionButton.setAttribute("aria-haspopup", "dialog"); questionButton.setAttribute("aria-controls", "question-menu"); questionButton.removeAttribute("aria-pressed");
    const count = indexedTimeline().questions.length;
    questionButton.title = t("toolbar.questions", count);
    questionButton.setAttribute("aria-label", questionButton.title);
    if (!questionMenu.hidden) renderQuestionList();
  }

  return {
    selectQuestionTab, openQuestionMenu, closeQuestionMenu, closeSessionMenu, openSessionMenu,
    renderSessionList, updateQuestionControl, renderQuestionList, jumpToQuestion
  };
};
