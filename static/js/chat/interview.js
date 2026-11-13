globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.interview = function (host) {
  "use strict";

  const {
    indexedTimeline, state, submit, renderAll, persist, dock
  } = host;
  // The bottom question box: folded or open as the reader leaves it, and which question of the interview is shown.
  let folded = false;
  let viewedId;
  let latestSeenId;
  let selectedInterviewId;
  const hiddenInterviews = new Set();
  let picker;
  const parsedQuestions = new WeakMap();
  const STOP_ANSWERS = ["인터뷰를 여기서 중단하겠습니다.", "I will stop the interview here."];

  host.toggle?.addEventListener("click", () => {
    const entries = interviewQuestions();
    if (!entries.length) return;
    if (dock.hidden) {
      hiddenInterviews.delete(entries[0].event.id);
      folded = false;
    } else {
      hiddenInterviews.add(entries[0].event.id);
    }
    renderInterviewDock();
  });

  function canAnswerInterview(event) {
    if (event.streaming) return false;
    if (event.outputParentId) {
      const parent = state.timeline.find(item => item.id === event.outputParentId);
      const run = parent?.presentation?.runs.find(item => item.runId === event.runId);
      const current = state.pendingDecisionRunId === event.runId ||
        (indexedTimeline().latestTurn === parent && parent?.presentation?.runs.at(-1)?.runId === event.runId);
      return Boolean(run?.final && !run.conflicts?.length && current && !event.choiceAnswer && !state.running && !state.pendingRequests?.length && state.runtimeAvailable);
    }
    const scoped = host.conductorUI?.canAnswerChoice?.(event);
    if (scoped !== undefined) return scoped;
    if (event.type === "interview") {
      const position = indexedTimeline().positions.get(event.id);
      if (position === undefined || state.timeline.slice(position + 1).some(item => sameInterviewOwner(event, item) && (item.type === "user" || item.type === "interview"))) return false;
      return !event.choiceAnswer && !state.running && !state.pendingRequests?.length && state.runtimeAvailable;
    }
    return indexedTimeline().latestTurn === event && !event.choiceAnswer && !state.running && !state.pendingRequests?.length && state.runtimeAvailable;
  }

  function pendingIntentAnswer() {
    const entries = interviewQuestions();
    if (hiddenInterviews.has(entries[0]?.event.id)) return undefined;
    const event = entries.at(-1)?.event;
    return event?.question?.intent && canAnswerInterview(event) ? event.question.intent : undefined;
  }

  function isKorean(question) {
    return /[가-힣]/.test(question.text + question.options.map(option => option.label + option.pros + option.cons).join(""));
  }

  function questionHeading(question, korean) {
    return (korean ? "질문" : "Question") + ` [${question.current}/${question.total}]: ` + question.text;
  }

  function questionOf(event) {
    if (event.type === "interview") return Array.isArray(event.question?.options) ? event.question : undefined;
    if (event.type !== "assistant" || event.streaming || event.phase === "commentary" || typeof event.text !== "string") return undefined;
    const cached = parsedQuestions.get(event);
    if (cached && cached.text === event.text) return cached.question;
    const question = markdownQuestion(event.text);
    parsedQuestions.set(event, { text: event.text, question });
    return question;
  }

  // The questions of the latest interview, oldest first. A question numbered lower than the one after it belongs to the
  // same interview; the first question (1/n) starts it. A Markdown question is answered by its table's number.
  function availableInterviews() {
    const owners = new Map();
    for (const event of state.timeline) {
      const question = questionOf(event);
      if (!question) continue;
      const entry = { event, question };
      const owner = interviewOwner([entry]);
      let entries = owners.get(owner);
      if (!entries || question.current === 1 || entries.at(-1).question.current > question.current) {
        entries = [];
        owners.set(owner, entries);
      }
      entries.push(entry);
    }
    return [...owners.values()].filter(entries => !finishedInterview(entries));
  }

  function interviewQuestions(groups = availableInterviews()) {
    const visible = groups.filter(entries => host.tabShows?.(interviewOwner(entries)) ?? true);
    return visible.find(entries => entries[0].event.id === selectedInterviewId) || visible.at(-1) || [];
  }

  function renderInterviewPicker(groups, entries) {
    if (!picker) {
      picker = element("select", "interview-picker");
      picker.addEventListener("change", () => {
        selectedInterviewId = picker.value;
        hiddenInterviews.delete(selectedInterviewId);
        viewedId = undefined;
        renderInterviewDock();
      });
    }
    const visible = groups.filter(group => host.tabShows?.(interviewOwner(group)) ?? true);
    picker.hidden = !visible.length;
    const korean = !entries.length || isKorean(entries.at(-1).question);
    const pickerLabel = korean ? "인터뷰 선택" : "Select interview";
    picker.setAttribute("aria-label", pickerLabel);
    const options = [element("option", "", pickerLabel)];
    options[0].value = "";
    for (const group of visible) {
      const owner = interviewOwner(group);
      const label = host.sessionLabel?.(owner) || owner || "인터뷰";
      const pending = group.filter(({ event, question }) => interviewDecision(event, question) === undefined).length;
      const option = element("option", "", `${label} · #${interviewNumber(group[0])} · ${pending ? (korean ? "대기 " : "Pending ") + pending : (korean ? "다음 질문 대기" : "Awaiting next question")}`);
      option.value = group[0].event.id;
      options.push(option);
    }
    const optionsKey = JSON.stringify(options.map(option => [option.value, option.textContent]));
    if (picker.dataset.optionsKey !== optionsKey) {
      picker.replaceChildren(...options);
      picker.dataset.optionsKey = optionsKey;
    }
    picker.value = entries.length && !hiddenInterviews.has(entries[0].event.id) ? entries[0].event.id : "";
  }

  // Each interview gets a number when its first question appears; the number is kept on that question's event.
  function interviewNumber(first) {
    if (Number.isSafeInteger(first.event.interviewNumber)) return first.event.interviewNumber;
    const used = state.timeline.map(event => event.interviewNumber).filter(Number.isSafeInteger);
    first.event.interviewNumber = (used.length ? Math.max(...used) : 0) + 1;
    persist();
    return first.event.interviewNumber;
  }

  // The session conducting the interview: the owner bound to a structured question, else the session that received
  // the message the question answered.
  function interviewOwner(entries) {
    for (const { event, question } of [...entries].reverse()) {
      if (typeof question.intent?.agentId === "string") return question.intent.agentId;
      if (typeof event.agentId === "string") return event.agentId;
      const position = indexedTimeline().positions.get(event.id);
      for (let index = (position ?? 0) - 1; index >= 0; index--) {
        const item = state.timeline[index];
        if (item.type !== "user") continue;
        const routed = state.messageRoutes?.[item.id]?.agentId;
        if (typeof routed === "string") return routed;
        break;
      }
    }
    return undefined;
  }

  function finishedInterview(entries) {
    const last = entries.at(-1);
    if (!last) return true;
    const decision = interviewDecision(last.event, last.question);
    return decision !== undefined && (last.question.current >= last.question.total || STOP_ANSWERS.includes(decision));
  }

  /** While an interview is open, every reply goes to the session conducting it; the router does not choose. */
  function activeInterviewOwner() {
    const entries = interviewQuestions();
    return finishedInterview(entries) || hiddenInterviews.has(entries[0]?.event.id) ? undefined : interviewOwner(entries);
  }

  const QUESTION_HEADING = /^(?:#{1,6}\s*)?(?:[*_]+\s*)?(?:질문|Question)\s*\[(\d+)\s*\/\s*(\d+)(?:\s*,[^\]\n]+)?\]\s*:\s*(?:[*_]+(?![*_])\s*)?(?!\s)(.*)$/i;
  const plain = text => text.replace(/\*\*|__|`/g, "").trim();
  const cellsOf = line => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map(cell => plain(cell.replace(/\\\|/g, "|")));

  // The last designated question of an answer written in the Markdown interview structure.
  function markdownQuestion(text) {
    if (typeof text !== "string" || !/(?:질문|Question)\s*\[/i.test(text)) return undefined;
    const lines = text.split(/\r?\n/);
    let found;
    for (let index = 0; index < lines.length; index++) {
      const heading = QUESTION_HEADING.exec(lines[index].trim());
      if (!heading) continue;
      let cursor = index + 1;
      while (cursor < lines.length && !lines[cursor].trim().startsWith("|")) {
        const line = lines[cursor].trim();
        if (/^#{1,6}\s/.test(line) || QUESTION_HEADING.test(line) || /^[*_]*(?:권고|이전 결정|Recommendation|Previous decision)\s*:/i.test(line)) break;
        cursor++;
      }
      if (cursor >= lines.length || !lines[cursor].trim().startsWith("|")) continue;
      const header = cellsOf(lines[cursor]);
      if (!/^(?:선택지?|Option)$/i.test(header[0] || "") || !/^\|?\s*:?-{2,}/.test(lines[cursor + 1]?.trim() || "")) continue;
      const rows = [];
      for (let row = cursor + 2; row < lines.length && lines[row].trim().startsWith("|"); row++) rows.push(cellsOf(lines[row]));
      if (rows.length < 2 || rows.length > 3 || rows.some((cells, number) => cells[0] !== String(number + 1))) continue;
      const comparison = header.length >= 4;
      const options = rows.map(cells => ({ value: cells[0], label: cells[1] || cells[0],
        ...(comparison ? { pros: cells[2] || "", cons: cells[3] || "" } : { description: cells.slice(2).filter(Boolean).join(" · ") }) }));
      let recommendedValue;
      for (const line of lines.slice(index + 1)) {
        const match = /^[*_]*(?:권고|Recommendation)\s*:[*_]*(?![*_])\s*(?!\s)(.*)$/i.exec(line.trim());
        if (!match) continue;
        const advice = plain(match[1]);
        const number = /(?:^|\D)([1-3])\s*(?:번|\)|\.|$)|option\s*([1-3])/i.exec(advice);
        recommendedValue = options.find(option => advice.includes(option.label))?.value || (number && (number[1] || number[2]));
        break;
      }
      found = { current: Number(heading[1]), total: Number(heading[2]), text: plain(heading[3]), options,
        yesNo: options.length === 2 && options[0].label === "Yes" && options[1].label === "No",
        ...(recommendedValue ? { recommendedValue } : {}) };
    }
    return found;
  }

  // What the Human decided for a question: the chosen option, or the reply written after it.
  function sameInterviewOwner(event, item) {
    const owner = interviewOwner([{ event, question: event.question || {} }]);
    const other = item.question?.intent?.agentId || item.agentId || state.messageRoutes?.[item.id]?.agentId;
    return !owner || !other || owner === other;
  }

  function interviewDecision(event, question = questionOf(event)) {
    if (!question) return undefined;
    if (event.choiceAnswer) return question.options.find(option => option.value === event.choiceAnswer)?.label || event.choiceAnswer;
    const position = indexedTimeline().positions.get(event.id);
    if (position === undefined) return undefined;
    for (const item of state.timeline.slice(position + 1)) {
      if (!sameInterviewOwner(event, item)) continue;
      if (item.type === "interview" || (item.type === "assistant" && item !== event && questionOf(item))) return undefined;
      if (item.type === "user") {
        // A typed option number or value names that option.
        const reply = String(item.text || "").trim().split(/\r?\n/)[0];
        const option = question.options.find((choice, index) => reply === choice.value || reply === String(index + 1));
        return option ? option.label : undefined;
      }
    }
    return undefined;
  }

  // Bind a submitted reply at submission time; later unrelated messages are never inferred as free-text answers.
  function recordSubmission(message) {
    const entries = interviewQuestions();
    const event = entries.at(-1)?.event;
    if (!event || hiddenInterviews.has(entries[0].event.id) || !canAnswerInterview(event)) return;
    const intent = event.question?.intent;
    const execution = message.execution || {};
    const owner = interviewOwner(entries);
    const linked = intent
      ? execution.intentAnswer?.agentId === intent.agentId && execution.intentAnswer?.questionId === intent.questionId && execution.intentAnswer?.requestId === intent.requestId
      : execution.interviewTarget && execution.sessionTarget === owner || !owner && !execution.sessionTarget && !execution.newSession;
    if (linked) event.choiceAnswer = message.text;
  }

  function answer(event, value) {
    if (!canAnswerInterview(event)) return;
    if (submit("direct", "normal", false, value, false, event.question?.intent)) {
      event.choiceAnswer = value;
      renderAll();
      persist();
    }
  }

  // The timeline keeps one line per question: the question, then the decision once answered. The open question is
  // answered in the box above the composer.
  function renderStructuredInterview(content, event) {
    const question = event.question;
    if (!question || !Array.isArray(question.options)) return;
    const korean = isKorean(question);
    content.classList.add("interview-record");
    const heading = document.createElement("p");
    heading.className = "interview-record-question";
    heading.textContent = questionHeading(question, korean);
    content.append(heading);
    const decision = interviewDecision(event);
    if (decision) {
      const line = document.createElement("p");
      line.className = "interview-record-decision";
      const label = document.createElement("strong");
      label.textContent = korean ? "결정: " : "Decision: ";
      line.append(label, decision);
      content.append(line);
    }
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // The box stays while the latest interview is in progress, through replies and other messages; it closes once its
  // last question is answered or the interview is stopped. Earlier questions are browsed with the arrows.
  function renderInterviewDock() {
    if (!dock) return;
    const groups = availableInterviews();
    const entries = interviewQuestions(groups);
    renderInterviewPicker(groups, entries);
    const last = entries.at(-1);
    const finished = finishedInterview(entries);
    if (last && last.event.id !== latestSeenId) { latestSeenId = last.event.id; viewedId = undefined; }
    const index = Math.max(0, entries.findIndex(entry => entry.event.id === viewedId));
    const visible = !finished && !hiddenInterviews.has(entries[0]?.event.id) && (host.tabShows?.(interviewOwner(entries)) ?? true);
    const shown = !visible ? undefined : viewedId === undefined ? last : entries[index];
    const event = shown?.event;
    const question = shown?.question;
    const decision = shown && interviewDecision(event, question);
    const enabled = Boolean(shown && shown === last && decision === undefined && canAnswerInterview(event));
    const position = shown ? entries.indexOf(shown) : -1;
    const number = shown ? interviewNumber(entries[0]) : undefined;
    const owner = shown ? interviewOwner(entries) : undefined;
    const ownerLabel = owner ? host.sessionLabel?.(owner) : undefined;
    const key = shown ? JSON.stringify([event.id, question, decision, event.choiceAnswer, enabled, folded, position, entries.length, number, ownerLabel]) : JSON.stringify(["closed", entries[0]?.event.id]);
    if (host.toggle) {
      host.toggle.hidden = !entries.length;
      host.toggle.disabled = false;
      host.toggle.setAttribute("aria-expanded", String(Boolean(shown)));
      const label = !last || isKorean(last.question) ? "인터뷰" : "Interview";
      host.toggle.setAttribute("aria-label", label);
      host.toggle.title = label;
    }
    if (dock.dataset.renderKey === key) return;
    dock.dataset.renderKey = key;
    dock.hidden = !shown;
    if (!shown) { dock.replaceChildren(); return; }
    const korean = isKorean(question);
    dock.classList.toggle("is-folded", folded);

    // The header carries the interview's controls; the question has its own area below it.
    const header = element("div", "interview-dock-header");
    const fold = element("button", "interview-dock-fold");
    fold.type = "button";
    fold.setAttribute("aria-expanded", String(!folded));
    fold.setAttribute("aria-label", folded ? (korean ? "인터뷰 펼치기" : "Expand interview") : (korean ? "인터뷰 접기" : "Collapse interview"));
    const title = element("span", "interview-dock-title", (korean ? "인터뷰 #" : "Interview #") + number);
    if (owner) title.title = owner;
    fold.append(title,
      element("span", "interview-dock-progress", (korean ? "질문 " : "Question ") + question.current + "/" + question.total));
    fold.addEventListener("click", () => { folded = !folded; renderInterviewDock(); });
    const navigation = element("div", "interview-dock-navigation");
    for (const [label, step, name] of [["<", -1, korean ? "이전 질문" : "Previous question"], [">", 1, korean ? "다음 질문" : "Next question"]]) {
      const button = element("button", "interview-dock-step", label);
      button.type = "button";
      button.setAttribute("aria-label", name);
      const target = entries[position + step];
      button.disabled = !target;
      button.addEventListener("click", () => {
        if (!target) return;
        viewedId = target === last ? undefined : target.event.id;
        renderInterviewDock();
      });
      navigation.append(button);
    }
    // Everything the box offers sits in the header: a typed decision, then skip and stop, then the arrows.
    if (decision !== undefined && !question.options.some(option => option.value === event.choiceAnswer || option.label === decision)) {
      const line = element("span", "interview-dock-decision", (korean ? "결정: " : "Decision: ") + decision);
      line.title = decision;
      fold.append(line);
    }
    const actions = element("div", "interview-dock-actions");
    if (shown === last && decision === undefined) {
      for (const [name, value] of korean
        ? [["건너뛰기", "이 질문은 건너뛰겠습니다."], ["인터뷰 중단", STOP_ANSWERS[0]]]
        : [["Skip", "I will skip this question."], ["Stop interview", STOP_ANSWERS[1]]]) {
        const button = element("button", "interview-dock-action", name);
        button.type = "button";
        button.disabled = !enabled;
        button.addEventListener("click", () => answer(event, value));
        actions.append(button);
      }
    }
    const close = element("button", "interview-dock-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", korean ? "인터뷰 닫기" : "Close interview");
    close.addEventListener("click", () => {
      hiddenInterviews.add(entries[0].event.id);
      renderInterviewDock();
    });
    header.append(fold, picker, ...(actions.children.length ? [actions] : []), navigation, close);
    const questionText = element("p", "interview-dock-question", question.text);
    if (folded) { dock.replaceChildren(header, questionText); return; }

    const comparison = question.options.some(option => option.pros || option.cons);
    const table = element("table", "interview-dock-table");
    const head = element("thead");
    const headRow = element("tr");
    for (const label of korean ? ["선택", "결정", ...(comparison ? ["장점", "단점"] : ["설명"])]
      : ["Choice", "Decision", ...(comparison ? ["Advantages", "Disadvantages"] : ["Description"])]) headRow.append(element("th", "", label));
    head.append(headRow);
    const body = element("tbody");
    for (const [optionIndex, option] of question.options.entries()) {
      const row = element("tr");
      const chosen = event.choiceAnswer === option.value || (!event.choiceAnswer && decision === option.label);
      row.classList.toggle("is-chosen", chosen);
      const choiceCell = element("td", "interview-dock-choice");
      const button = element("button", "interview-choice interview-dock-option", String(optionIndex + 1));
      button.type = "button";
      button.dataset.answerValue = option.value;
      button.setAttribute("aria-label", `${optionIndex + 1}: ${option.label}`);
      button.disabled = !enabled;
      button.addEventListener("click", () => answer(event, option.value));
      choiceCell.append(button);
      const labelCell = element("td", "interview-dock-label");
      const labelContent = element("span", "interview-dock-label-content");
      labelContent.append(element("span", "interview-dock-option-name", option.label));
      if (option.value === question.recommendedValue) labelContent.append(element("span", "interview-dock-recommended", korean ? "권고" : "Recommended"));
      labelCell.append(labelContent);
      row.append(choiceCell, labelCell);
      for (const value of comparison ? [option.pros, option.cons] : [option.description]) row.append(element("td", "", value || ""));
      body.append(row);
    }
    table.append(head, body);
    dock.replaceChildren(header, questionText, table);
  }

  function renderInterviewChoices(content, event) {
    if (event.phase === "commentary") return;
    for (const table of content.querySelectorAll("table")) {
      // Explanatory paragraphs may separate an explicitly designated question and its table.
      let preceding = table.previousElementSibling;
      let designated = false;
      while (preceding && /^(?:P|H[1-6])$/.test(preceding.tagName)) {
        const heading = preceding.textContent.trim();
        if (/^(?:질문|Question)\s*\[\d+\s*\/\s*\d+(?:\s*,[^\]\n]+)?\]\s*:/i.test(heading)) {
          designated = true;
          break;
        }
        if (/^H[1-6]$/.test(preceding.tagName) || /^(?:권고|이전 결정|Recommendation|Previous decision)\s*:/i.test(heading)) break;
        preceding = preceding.previousElementSibling;
      }
      if (!designated) continue;
      if (!/^(?:선택지?|Option)$/i.test(table.querySelector("th")?.textContent.trim() || "")) continue;
      const rows = Array.from(table.querySelectorAll("tbody tr"));
      if (rows.length < 2 || rows.length > 3 || rows.some((row, index) => row.cells[0]?.textContent.trim() !== String(index + 1))) continue;
      table.classList.add("interview-options");
      // Legacy task-scoped questions are not session interviews in the dock.
      // Keep their answer bound to the originating task through the timeline's capture handler.
      if (host.conductorUI?.canAnswerChoice?.(event) !== undefined) {
        for (const [index, row] of rows.entries()) {
          const value = String(index + 1);
          const button = element("button", "interview-choice", value);
          button.type = "button";
          button.dataset.answerValue = value;
          button.disabled = !canAnswerInterview(event);
          button.addEventListener("click", () => answer(event, value));
          row.cells[0].replaceChildren(button);
        }
      }
      // The question is answered in the box above the composer; the table stays as the record.
    }
  }

  return {
    canAnswerInterview, pendingIntentAnswer, recordSubmission, renderStructuredInterview, renderInterviewChoices, renderInterviewDock, interviewDecision, activeInterviewOwner
  };
};
