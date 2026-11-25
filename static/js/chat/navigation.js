globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.navigation = function (host) {
  "use strict";

  const {
    closeSettingMenu, sessionMenu, state, vscode, prompt, questionMenu, questionButton,
    promptSurface, questionTabs, matchesShortcut, shortcuts, indexedTimeline, uiLocale,
    eventVersion, t, questionList, createModeIcon, renderTimeline, updateAutoScrollControl,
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
      questionList.querySelector("[data-question-id]")?.focus();
    }
  });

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

  function openQuestionMenu(tabName = "questions") {
    closeSettingMenu(false);
    closeSessionMenu(false);
    renderQuestionList();
    questionMenu.hidden = false;
    questionButton.setAttribute("aria-expanded", "true");
    selectQuestionTab(tabName);
    positionQuestionMenu();
  }

  function closeQuestionMenu(restoreFocus) {
    questionMenu.hidden = true;
    questionButton.setAttribute("aria-expanded", "false");
    if (restoreFocus) {
      questionButton.focus();
    }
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
    questionSearch.placeholder = t("ui.questions.search.loaded");
    questionSearch.setAttribute("aria-label", t("ui.questions.search.loaded"));
    const query = questionSearch.value.trim().normalize("NFC").toLocaleLowerCase(uiLocale());
    const questions = query ? index.questions.filter(question =>
      [host.displayUserText?.(question) ?? question.text ?? "", ...(question.attachments || []).map(attachment => attachment.name || "")]
        .join("\n").normalize("NFC").toLocaleLowerCase(uiLocale()).includes(query)) : index.questions;
    searchCount.textContent = t("ui.questions.matches", questions.length, index.questions.length);
    const pageSize = 100;
    host.questionPageStart = Math.min(host.questionPageStart, Math.max(0, Math.floor((questions.length - 1) / pageSize) * pageSize));
    const visible = questions.slice(host.questionPageStart, host.questionPageStart + pageSize);
    const key = [index.id, query, host.questionPageStart, questions.length, uiLocale(), ...visible.map(event => [eventVersion(event), host.secureMessage?.(event)])].join(":");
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
        questionList.querySelector("[data-question-id]")?.focus();
      });
      button.addEventListener("keydown", handleQuestionListKeydown);
      fragment.append(button);
    }
    if (questions.length > pageSize) pageButton("previous", "ui.history.previous", host.questionPageStart > 0, -pageSize);
    visible.forEach(function (question) {
      retained.add(question.id);
      let item = host.questionElements.get(question.id);
      if (!item) {
        item = document.createElement("button");
        item.type = "button";
        item.className = "question-item";
        item.dataset.questionId = question.id;

        const text = document.createElement("span");
        text.className = "question-item-text";
        item.append(text);
        item.addEventListener("click", function () {
          closeQuestionMenu(false);
          jumpToQuestion(question.id);
        });
        item.addEventListener("keydown", handleQuestionListKeydown);
        const row = document.createElement("div");
        row.className = "question-row";
        const copy = document.createElement("button");
        copy.type = "button";
        copy.className = "question-copy setting-button";
        copy.append(createModeIcon("M9 9h12v12H9z M6 15H3V3h12v3", "question-copy-icon"));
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
      const matchingAttachments = query ? attachmentNames.filter(name => name.normalize("NFC").toLocaleLowerCase(uiLocale()).includes(query)) : [];
      const label = (host.displayUserText?.(question) ?? question.text)?.trim() || (attachmentNames.length ? t("ui.attachments.c53076") + attachmentNames.join(", ") : t("ui.message.with.attachments"));
      const text = item.firstElementChild;
      text.replaceChildren();
      const display = label.normalize("NFC");
      if (!query) text.textContent = display;
      else {
        // Match by grapheme so case folding and composed Korean never split a displayed character.
        const segments = Array.from(new Intl.Segmenter(uiLocale(), { granularity: "grapheme" }).segment(display));
        const folded = segments.map(part => part.segment.toLocaleLowerCase(uiLocale()));
        const haystack = folded.join("");
        const ranges = [];
        if (query) for (let offset = 0, match; (match = haystack.indexOf(query, offset)) !== -1; offset = match + query.length) ranges.push([match, match + query.length]);
        let offset = 0;
        for (let i = 0; i < segments.length; i++) {
          const end = offset + folded[i].length;
          const marked = ranges.some(([start, finish]) => offset < finish && end > start);
          const last = text.lastChild;
          if (marked && last?.nodeName === "MARK") last.textContent += segments[i].segment;
          else if (marked) { const mark = document.createElement("mark"); mark.textContent = segments[i].segment; text.append(mark); }
          else text.append(document.createTextNode(segments[i].segment));
          offset = end;
        }
      }
      item.querySelector(".question-match-source")?.remove();
      if (matchingAttachments.length) {
        const source = document.createElement("span");
        source.className = "question-match-source";
        source.textContent = t("ui.questions.attachmentMatch", matchingAttachments.join(", "));
        item.append(source);
      }
      fragment.append(item.parentElement);
    });
    if (questions.length > pageSize) pageButton("next", "ui.history.next", host.questionPageStart + pageSize < questions.length, pageSize);
    if (!questions.length) fragment.append(sessionEmpty(t(query ? "ui.questions.no.matches" : "ui.no.user.questions.yet")));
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
    items[(index + offset + items.length) % items.length]?.focus();
  }

  function jumpToQuestion(id) {
    const position = indexedTimeline().positions.get(id);
    if (position === undefined || state.timeline[position].type !== "user") return;
    cancelAnimationFrame(host.autoScrollFrame);
    host.followLatest = false;
    if (!host.messageElements.has(id)) {
      const end = Math.min(state.timeline.length, (Math.floor(position / 200) + 1) * 200);
      host.timelineEndId = end === state.timeline.length ? undefined : state.timeline[end - 1].id;
      renderTimeline();
    }
    const target = host.messageElements.get(id);
    if (!target) return;
    updateAutoScrollControl();
    target.scrollIntoView({ block: "center" });
    target.focus({ preventScroll: true });
    target.classList.add("message-jump-target");
    window.setTimeout(function () {
      target.classList.remove("message-jump-target");
    }, 1200);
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
    renderSessionList, updateQuestionControl, renderQuestionList
  };
};
