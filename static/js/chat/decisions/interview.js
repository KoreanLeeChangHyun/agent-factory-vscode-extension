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
  // The interview's own two-line reply box (Human 2026-11-15, message 8e5591d1): replies typed in the main composer
  // are ordinary messages and never answer the interview, so talking about something else cannot disturb it.
  // Ctrl+↑ in the composer moves here and Ctrl+↓ moves back.
  let answerInput, answerLabel, answerSend, answerRow, answerInputQuestionId;
  let arrivalFocusId; // the question whose arrival may still move the focus to its choices
  const QUESTION_TEXT_ID = "interview-dock-question-text";
  const parsedQuestions = new WeakMap();
  const STOP_ANSWERS = ["인터뷰를 여기서 중단하겠습니다.", "I will stop the interview here."];

  // The interview button is always there in a Main chat, conductor or single (Human 2026-11-15, message 8f431db4: "지휘자에
  // 인터뷰 아이콘 어디갔음? 단독자에는 인터뷰 아이콘 추가 필요"). It only opens and closes the interview window (Human
  // 2026-11-15, message 5303f26f: "인터뷰로 시작은 아니고 인터뷰 창 열었다가 닫았다가"); with no open interview the
  // window says so.
  let emptyOpen = false;
  host.toggle?.addEventListener("click", () => {
    const entries = interviewQuestions();
    if (!entries.length || finishedInterview(entries)) {
      emptyOpen = !emptyOpen;
      renderInterviewDock();
      return;
    }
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
      const decision = openDecisionQuestion(event);
      const current = decision || (indexedTimeline().latestTurn === parent && parent?.presentation?.runs.at(-1)?.runId === event.runId);
      // In a conductor chat other owners keep working and the Human keeps writing to them, so neither the chat-wide running
      // state nor a later message to another owner closes this owner's choices; only a later message to the same owner does
      // (Human 2026-11-15, message 6ce17ba0: "인터뷰 선택이 안되는데"). A run without its owner recorded is still such an
      // answer (Human report 2026-11-16: "인터뷰 버그 있는데 선택이 안됨").
      if (state.conductorChat === true) {
        return Boolean(run?.final && !run.conflicts?.length) && conductorChoiceOpen(event, questionOwner(event), state.timeline.indexOf(parent));
      }
      return Boolean(run?.final && !run.conflicts?.length && current && !event.choiceAnswer && (decision || nextMessageAnswers()) && state.runtimeAvailable);
    }
    const scoped = host.conductorUI?.canAnswerChoice?.(event);
    if (scoped !== undefined) return scoped;
    if (event.type === "interview") {
      const position = indexedTimeline().positions.get(event.id);
      if (position === undefined) return false;
      const later = state.timeline.slice(position + 1);
      // A conductor chat's running and waiting state covers every owner session; one owner working or a message queued
      // for another owner disabled every interview button (Human report 2026-11-14, message e1da4153). The answer goes to
      // the interviewing session, so only an answer already waiting for this same question blocks it.
      // A bound question is answered only from its box (answer() sets choiceAnswer) or replaced by the owner's next
      // question; other messages never close it (Human reports 2026-11-15, messages 16388d04 and 8e5591d1).
      if (event.question?.intent) {
        const intent = event.question.intent;
        if (later.some(item => item.type === "interview" && sameInterviewOwner(event, item))) return false;
        return !event.choiceAnswer && state.runtimeAvailable && !(state.pendingRequests || []).some(item => {
          const sent = item.execution?.intentAnswer;
          return sent?.agentId === intent.agentId && sent?.requestId === intent.requestId && sent?.questionId === intent.questionId;
        });
      }
      if (state.conductorChat === true) {
        // A marker question carries no answer binding; its owner's next question or a later message to that owner closes it.
        if (later.some(item => item.type === "interview" && sameInterviewOwner(event, item))) return false;
        return conductorChoiceOpen(event, questionOwner(event), position);
      }
      if (later.some(item => sameInterviewOwner(event, item) && (item.type === "user" || item.type === "interview"))) return false;
      return !event.choiceAnswer && (openDecisionQuestion(event) || nextMessageAnswers()) && state.runtimeAvailable;
    }
    if (state.conductorChat === true) {
      const position = state.timeline.indexOf(event);
      if (position >= 0) return conductorChoiceOpen(event, questionOwner(event), position);
    }
    return indexedTimeline().latestTurn === event && !event.choiceAnswer && (openDecisionQuestion(event) || nextMessageAnswers()) && state.runtimeAvailable;
  }
  // The plugin's verdict on the agent's open decision (unit E2, K1). The host sends the run whose decision the agent's
  // next message answers (`decision.pending`, plugin `openDecision.actions.canAnswer`); the screen keeps no judgment of its
  // own. A question of that run stays answerable whatever runs or waits in the queue: the answer goes first and the host
  // holds the queue behind it. A question that carries no run is the decision's when it is the latest turn.
  function openDecisionQuestion(event) {
    const open = state.pendingDecisionRunId;
    return Boolean(open) && (event.runId ? event.runId === open : indexedTimeline().latestTurn === event);
  }
  // A question no open decision holds is answered by an ordinary message: its choices open when nothing waits and no run
  // goes on as the plugin reports it (unit E3: the agent snapshot's status of the followed run, `run.observed`).
  function nextMessageAnswers() {
    return !(state.running && !globalThis.AgentFactoryRunStatus.settled.includes(state.runExecutionStatus)) && !state.pendingRequests?.length;
  }
  // The owner session an answer of a conductor chat came from: its own agent, the run's recorded owner, or the route of the
  // message it answers.
  function conductorOwner(event) {
    if (event.agentId) return event.agentId;
    for (const item of state.timeline) for (const run of item.presentation?.runs || []) if (run.runId === event.runId && run.agentId) return run.agentId;
    const position = state.timeline.indexOf(event);
    for (let index = position - 1; index >= 0; index--) {
      const item = state.timeline[index];
      if (item.type !== "user") continue;
      if (item.submission?.runId && item.submission.runId !== event.runId) continue;
      return item.agentId || state.messageRoutes?.[item.id]?.agentId || item.submission?.sessionTarget;
    }
    return undefined;
  }
  // The session a Human message went to, once known: its own agent, its assignment, or its mention.
  function messageOwner(item) {
    return item.agentId || state.messageRoutes?.[item.id]?.agentId || item.submission?.sessionTarget;
  }
  // Whether the Human has written to that owner since, or a message to it is waiting: only that closes its choices.
  function ownerMovedOn(owner, position) {
    return state.timeline.slice(position + 1).some(item => item.type === "user" && messageOwner(item) === owner)
      || (state.pendingRequests || []).some(item => item.execution?.sessionTarget === owner);
  }
  // The session that asked a question: the bound intent, the answer's run, or the message the answer replies to.
  function questionOwner(event) {
    if (typeof event.question?.intent?.agentId === "string") return event.question.intent.agentId;
    if (event.outputParentId) {
      const parent = state.timeline.find(item => item.id === event.outputParentId);
      const run = parent?.presentation?.runs.find(item => item.runId === event.runId);
      return run?.agentId || (run?.messageIds || []).map(id => messageOwner(state.timeline.find(item => item.id === id) || { id })).find(Boolean)
        || (parent ? conductorOwner(parent) : undefined);
    }
    return conductorOwner(event) || interviewOwner([{ event, question: questionOf(event) || {} }]);
  }
  // The asker of the question being checked, kept while the timeline and its assignments are unchanged: a decision scan
  // asks it once per later message.
  let askerCache;
  function askerOf(event) {
    const key = [event, state.timeline, state.timeline.length, state.messageRoutes];
    if (!askerCache || askerCache.key.some((value, index) => value !== key[index])) askerCache = { key, owner: questionOwner(event) };
    return askerCache.owner;
  }
  // A conductor chat question stays answerable while other owners work, messages wait for them or messages are not yet
  // assigned; an answer, a later message to the same owner, or one waiting for it closes it. With its owner unknown only
  // an answer closes it.
  function conductorChoiceOpen(event, owner, position) {
    return position >= 0 && !event.choiceAnswer && Boolean(state.runtimeAvailable) && !(owner && ownerMovedOn(owner, position));
  }

  // The main composer never answers an interview; its replies come from the box's own input (message 8e5591d1).
  function pendingIntentAnswer() {
    return undefined;
  }

  function isKorean(question) {
    return /[가-힣]/.test(question.text + question.options.map(option => option.label + option.pros + option.cons).join(""));
  }

  // A question's number as the box shows it ("질문 1/2"), in place of the "질문 [1/2]:" the agent writes (audit #8).
  function questionMark(current, total, korean) {
    return element("span", "af-badge interview-question-mark", (korean ? "질문 " : "Question ") + current + "/" + total);
  }

  function questionOf(event) {
    if (event.type === "interview") return Array.isArray(event.question?.options) ? event.question : undefined;
    if (event.type !== "assistant" || event.streaming || event.phase === "commentary" || typeof event.text !== "string") return undefined;
    const lenient = state.conductorChat === true;
    const cached = parsedQuestions.get(event);
    if (cached && cached.text === event.text && cached.lenient === lenient) return cached.question || decisionQuestion(event);
    const question = markdownQuestion(event.text, lenient);
    parsedQuestions.set(event, { text: event.text, lenient, question });
    return question || decisionQuestion(event);
  }

  // Every question to the Human goes through the interview (Human 2026-11-18, messages f05509ff and f95610ed). A Main
  // answer that ended needing the Human's decision without an interview question (no structured question, no
  // "질문 [n/m]:" heading) is shown in the box as "답변 필요": no choices, only the reply input and a link to the answer.
  function decisionQuestion(event) {
    if (state.role !== "main") return undefined;
    const runIds = (event.presentation?.runs || []).filter(run => run.final && run.status === "needs-human-decision" && run.text).map(run => run.runId);
    if (event.runId && event.runId === state.pendingDecisionRunId && !runIds.includes(event.runId)) runIds.push(event.runId);
    if (!runIds.length || state.timeline.some(item => item.type === "interview" && runIds.includes(item.runId))) return undefined;
    const korean = /[가-힣]/.test(event.text);
    return { current: 1, total: 1, text: korean ? "답변 필요" : "Answer needed", options: [], yesNo: false, decisionRequired: true, runIds };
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
    // One interview is named by the box's title; the picker appears only with a choice to make (audit #11).
    picker.hidden = visible.length < 2;
    const korean = !entries.length || isKorean(entries.at(-1).question);
    const pickerLabel = korean ? "인터뷰 선택" : "Select interview";
    picker.setAttribute("aria-label", pickerLabel);
    const options = [element("option", "", pickerLabel)];
    options[0].value = "";
    for (const group of visible) {
      const owner = interviewOwner(group);
      // Before the host has sent the session numbers no session is named, never the raw agent ID (message 5c81787b).
      const session = host.sessionLabel?.(owner);
      const pending = group.filter(({ event, question }) => interviewDecision(event, question) === undefined).length;
      // "대기" names the message queue on this screen; the interview counts the questions still to answer (audit #12).
      const option = element("option", "", group[0].question.decisionRequired ? `${session || (korean ? "인터뷰" : "Interview")} · ${group[0].question.text}`
        : [session, (korean ? "인터뷰 #" : "Interview #") + interviewNumber(group[0]),
          pending ? (korean ? `답할 질문 ${pending}개` : `${pending} to answer`) : (korean ? "다음 질문을 기다리는 중" : "Awaiting next question")].filter(Boolean).join(" · "));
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
    if (decision === undefined) return supersededQuestion(last.event);
    return last.question.current >= last.question.total || STOP_ANSWERS.includes(decision);
  }
  // In a conductor chat a question without an answer binding is closed once the Human writes to its owner again: the
  // owner continues from that message, so the box no longer keeps the old question with controls nobody can press
  // (Human report 2026-11-16: the box stayed on an earlier question with every choice disabled).
  function supersededQuestion(event) {
    if (state.conductorChat !== true || event.question?.intent) return false;
    const owner = questionOwner(event), position = state.timeline.indexOf(event);
    return Boolean(owner) && position >= 0 && ownerMovedOn(owner, position);
  }

  /** While an interview is open, every reply goes to the session conducting it; the router does not choose. */
  // Messages from the main composer are assigned as usual even while an interview is open: the interview is answered
  // in its own box (Human 2026-11-15, message 8e5591d1, replacing the composer pinning of message 99af754c).
  function activeInterviewOwner() {
    return undefined;
  }

  const QUESTION_HEADING = /^(?:#{1,6}\s*)?(?:[*_]+\s*)?(?:질문|Question)\s*\[(\d+)\s*\/\s*(\d+)(?:\s*,[^\]\n]+)?\]\s*:\s*(?:[*_]+(?![*_])\s*)?(?!\s)(.*)$/i;
  // Conductor chat owners also write "질문 [1/4] (다시):" and number their options as a list; earlier answers often marked
  // each with [[proposal: ...]] (Human report 2026-11-16: those questions never reached the box).
  const LENIENT_HEADING = /^(?:#{1,6}\s*)?(?:[*_]+\s*)?(?:질문|Question)\s*\[(\d+)\s*\/\s*(\d+)(?:\s*,[^\]\n]+)?\](?:\s*\([^)\n]{1,30}\))?\s*:\s*(?:[*_]+(?![*_])\s*)?(?!\s)(.*)$/i;
  const LIST_ITEM = /^(\d+)\.\s+(.*)$/;
  const RECOMMENDED_MARK = /\s*(?:[*_]+\s*)?\((?:추천|권장|Recommended)\)(?:\s*[*_]+)?/i;
  const plain = text => text.replace(/\*\*|__|`/g, "").trim();
  const cellsOf = line => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map(cell => plain(cell.replace(/\\\|/g, "|")));

  // The last designated question of an answer written in the Markdown interview structure.
  function markdownQuestion(text, lenient = false) {
    if (typeof text !== "string" || !/(?:질문|Question)\s*\[/i.test(text)) return undefined;
    const lines = text.split(/\r?\n/);
    const headingPattern = lenient ? LENIENT_HEADING : QUESTION_HEADING;
    let found;
    for (let index = 0; index < lines.length; index++) {
      const heading = headingPattern.exec(lines[index].trim());
      if (!heading) continue;
      let cursor = index + 1;
      while (cursor < lines.length && !lines[cursor].trim().startsWith("|")) {
        const line = lines[cursor].trim();
        if (/^#{1,6}\s/.test(line) || headingPattern.test(line) || /^[*_]*(?:권고|이전 결정|Recommendation|Previous decision)\s*:/i.test(line)) break;
        cursor++;
      }
      if (lenient && (cursor >= lines.length || !lines[cursor].trim().startsWith("|"))) {
        const listed = listQuestion(lines, index + 1, cursor, heading);
        if (listed) found = listed;
        continue;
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

  // Options written as a numbered list ("1. ...", two or three items) between a question heading and the next section.
  function listQuestion(lines, start, end, heading) {
    const first = lines.slice(start, end).findIndex(line => LIST_ITEM.exec(line.trim())?.[1] === "1");
    if (first < 0) return undefined;
    const items = [];
    for (let row = start + first; row < end; row++) {
      const line = lines[row];
      const item = LIST_ITEM.exec(line.trim());
      if (item && !/^\s{2,}/.test(line)) {
        if (item[1] !== String(items.length + 1)) return undefined;
        items.push(item[2]);
      } else if (line.trim() && /^\s{2,}/.test(line)) items[items.length - 1] += " " + line.trim();
      else if (line.trim()) break;
    }
    if (items.length < 2 || items.length > 3) return undefined;
    let recommendedValue;
    const options = items.map((raw, index) => {
      const value = String(index + 1);
      if (RECOMMENDED_MARK.test(raw)) recommendedValue ??= value;
      const body = raw.replace(RECOMMENDED_MARK, "").replace(/\[\[topic:[^\]\n]*\]\]/gi, "").trim();
      const marked = /^\[\[proposal:([^\]\n]*)\]\]\s*(.*)$/i.exec(body);
      const bold = !marked && /^\*\*([^*]+)\*\*[\s:：.-]*(.*)$/.exec(body);
      const label = plain(marked?.[1] || bold?.[1] || body.replace(/\[\[proposal:([^\]\n]*)\]\]/gi, "$1"));
      const description = plain((marked?.[2] || bold?.[2] || "").replace(/\[\[proposal:([^\]\n]*)\]\]/gi, "$1"));
      return { value, label: label || value, description };
    });
    for (const line of lines.slice(end)) {
      const match = /^[*_]*(?:권고|Recommendation)\s*:[*_]*(?![*_])\s*(?!\s)(.*)$/i.exec(line.trim());
      if (!match || recommendedValue) break;
      const number = /(?:^|\D)([1-3])\s*(?:번|\)|\.|$)|option\s*([1-3])/i.exec(plain(match[1]));
      if (number && Number(number[1] || number[2]) <= options.length) recommendedValue = number[1] || number[2];
      break;
    }
    const text = plain(heading[3].replace(/\[\[(?:topic|proposal):([^\]\n]*)\]\]/gi, "$1"));
    return { current: Number(heading[1]), total: Number(heading[2]), text, options, yesNo: false,
      ...(recommendedValue ? { recommendedValue } : {}) };
  }

  // What the Human decided for a question: the chosen option, or the reply written after it.
  function sameInterviewOwner(event, item) {
    const owner = interviewOwner([{ event, question: event.question || {} }]);
    const other = item.question?.intent?.agentId || item.agentId || state.messageRoutes?.[item.id]?.agentId;
    if (state.conductorChat !== true) return !owner || !other || owner === other;
    // A conductor chat has many owners: a message not yet assigned, or an item whose owner is unknown, is not this
    // owner's (Human report 2026-11-16).
    if (item.type !== "user" && item.type !== "interview" && !questionOf(item)) return false;
    const asker = askerOf(event) || owner;
    const known = other || (item.type === "user" ? messageOwner(item) : questionOwner(item));
    return Boolean(asker && known && asker === known);
  }

  function interviewDecision(event, question = questionOf(event)) {
    if (!question) return undefined;
    if (event.choiceAnswer) return question.options.find(option => option.value === event.choiceAnswer)?.label || event.choiceAnswer;
    const position = indexedTimeline().positions.get(event.id);
    if (position === undefined) return undefined;
    // A decision asked in prose is answered by the next message to the same session, from the box or the composer.
    if (question.decisionRequired) {
      const reply = state.timeline.slice(position + 1).find(item => item.type === "user" && sameInterviewOwner(event, item));
      return reply ? String(reply.text || "").trim().split(/\r?\n/)[0] || "…" : undefined;
    }
    for (const item of state.timeline.slice(position + 1)) {
      if (!sameInterviewOwner(event, item)) continue;
      if (item.type === "interview" || (item.type === "assistant" && item !== event && questionOf(item))) return undefined;
      if (item.type === "user") {
        // A typed option number or value names that option.
        let reply = String(item.text || "").trim().split(/\r?\n/)[0];
        // A conductor chat reply names its owner first ("@A05 1").
        if (state.conductorChat === true) reply = reply.replace(/^(?:@\S+\s+)+/, "");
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
    // Only a reply bound to this question records it; composer messages are never inferred as answers (message 8e5591d1).
    const linked = Boolean(intent) && execution.intentAnswer?.agentId === intent.agentId && execution.intentAnswer?.questionId === intent.questionId && execution.intentAnswer?.requestId === intent.requestId;
    if (linked) event.choiceAnswer = message.text;
  }

  function answer(event, value, optionIndex) {
    if (!canAnswerInterview(event)) return;
    const intent = event.question?.intent;
    // In a conductor chat an answer without a binding goes to the session that asked, never to the router.
    submit.resendTo = !intent && state.conductorChat === true ? questionOwner(event) : undefined;
    const question = questionOf(event);
    const option = Number.isInteger(optionIndex) ? question?.options[optionIndex] : undefined;
    const owner = questionOwner(event) || state.agentId;
    const selection = option?.value === value && owner ? {
      questionId: question.id || event.id, questionNumber: question.current, questionTotal: question.total,
      optionNumber: optionIndex + 1, optionLabel: option.label, value, agentId: owner
    } : undefined;
    let sent;
    try { sent = submit("direct", "normal", false, value, false, intent, selection); } finally { submit.resendTo = undefined; }
    if (sent) {
      event.choiceAnswer = value;
      renderAll();
      persist();
      // The answered box closes or moves on; the keyboard continues in the composer instead of the page.
      if (document.activeElement === document.body || document.activeElement?.isConnected === false) host.focusPrompt?.();
    }
  }

  // The timeline keeps one line per question: the question, then the decision once answered. The open question is
  // answered in the box above the composer.
  function renderStructuredInterview(content, event) {
    const question = event.question;
    if (!question || !Array.isArray(question.options)) return;
    const korean = isKorean(question), heading = element("p", "interview-record-question interview-question-heading"), decision = interviewDecision(event);
    content.classList.add("interview-record");
    heading.append(questionMark(question.current, question.total, korean), question.text);
    content.append(heading);
    if (!decision) return;
    const line = element("p", "interview-record-decision");
    line.append(element("strong", "", korean ? "결정: " : "Decision: "), decision);
    content.append(line);
  }

  // Badges and buttons of the dock are the common components (static/js/shared/components, unit E12); the dock's own
  // classes keep its layout and the selectors its checks use.
  const components = globalThis.AgentFactoryComponents;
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
    if (last && last.event.id !== latestSeenId) { latestSeenId = last.event.id; viewedId = undefined; arrivalFocusId = last.event.id; }
    const index = Math.max(0, entries.findIndex(entry => entry.event.id === viewedId));
    const visible = !finished && !hiddenInterviews.has(entries[0]?.event.id) && (host.tabShows?.(interviewOwner(entries)) ?? true);
    const shown = !visible ? undefined : viewedId === undefined ? last : entries[index];
    const event = shown?.event;
    const question = shown?.question;
    const decision = shown && interviewDecision(event, question);
    const enabled = Boolean(shown && shown === last && decision === undefined && canAnswerInterview(event));
    const position = shown ? entries.indexOf(shown) : -1;
    const number = shown && !question.decisionRequired ? interviewNumber(entries[0]) : undefined;
    const owner = shown ? interviewOwner(entries) : undefined;
    const ownerLabel = owner ? host.sessionLabel?.(owner) : undefined;
    const key = shown ? JSON.stringify([event.id, question, decision, event.choiceAnswer, enabled, folded, position, entries.length, number, ownerLabel]) : JSON.stringify(["closed", entries[0]?.event.id]);
    if (host.toggle) {
      host.toggle.hidden = state.role !== "main";
      host.toggle.disabled = false;
      const none = !entries.length || finished;
      if (!none) emptyOpen = false;
      host.toggle.setAttribute("aria-expanded", String(Boolean(shown) || (none && emptyOpen)));
      const label = host.t?.("interview.toggle") || "인터뷰 창";
      host.toggle.setAttribute("aria-label", label);
      host.toggle.title = label;
    }
    const emptyKey = !shown && emptyOpen ? "empty" : key;
    if (dock.dataset.renderKey === emptyKey) return;
    dock.dataset.renderKey = emptyKey;
    if (!shown && emptyOpen) {
      const note = document.createElement("p"); note.className = "interview-dock-empty"; note.textContent = host.t?.("interview.none") || "진행 중인 인터뷰가 없습니다.";
      dock.hidden = false; dock.classList.remove("is-folded"); dock.replaceChildren(note); return;
    }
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
    const title = element("span", "interview-dock-title", question.decisionRequired ? question.text : (korean ? "인터뷰 #" : "Interview #") + number);
    if (owner) title.title = owner;
    fold.append(title);
    // With two or more interviews the picker names the current one in place of the title, so the number is not shown
    // twice; the progress badge and a typed decision then follow the picker in the header (사용자님 2026-12-08).
    const besidePicker = picker.hidden ? undefined : [];
    const addLeading = node => besidePicker ? besidePicker.push(node) : fold.append(node);
    if (!question.decisionRequired) addLeading(element("span", "af-badge interview-dock-progress", (korean ? "질문 " : "Question ") + question.current + "/" + question.total));
    fold.addEventListener("click", () => { folded = !folded; renderInterviewDock(); });
    const navigation = element("div", "interview-dock-navigation");
    for (const [glyph, step, ariaLabel] of [["previous", -1, korean ? "이전 질문" : "Previous question"], ["next", 1, korean ? "다음 질문" : "Next question"]]) {
      const target = entries[position + step];
      navigation.append(components.iconButton({ icon: globalThis.AgentFactoryIcons.action(glyph), ariaLabel, className: "interview-dock-step", disabled: !target, onClick: () => {
        if (target) { viewedId = target === last ? undefined : target.event.id; renderInterviewDock(); }
      } }));
    }
    // Everything the box offers sits in the header: a typed decision, then skip and stop, then the arrows.
    if (decision !== undefined && !question.options.some(option => option.value === event.choiceAnswer || option.label === decision)) {
      const line = element("span", "interview-dock-decision", (korean ? "결정: " : "Decision: ") + decision);
      line.title = decision;
      addLeading(line);
    }
    const actions = element("div", "interview-dock-actions");
    if (shown === last && decision === undefined && !question.decisionRequired) {
      // Skip hands the call back to the agent on a stated default (clarifying-question pattern, 사용자님 2026-12-08): the
      // recommendation when there is one, otherwise the agent's own choice; the hover tip says which.
      const recommended = question.options.find(option => option.value === question.recommendedValue)?.label;
      for (const [name, value, title] of korean
        ? [["건너뛰기", "이 질문은 건너뛰겠습니다. " + (recommended ? `권고안(${recommended})으로 진행해 주십시오.` : "알아서 정해 진행해 주십시오."),
          recommended ? `권고안(${recommended})으로 진행` : "에이전트가 정해 진행"], ["인터뷰 중단", STOP_ANSWERS[0]]]
        : [["Skip", "I will skip this question. " + (recommended ? `Go ahead with the recommendation (${recommended}).` : "Decide and go ahead."),
          recommended ? `Go ahead with the recommendation (${recommended})` : "Let the agent decide"], ["Stop interview", STOP_ANSWERS[1]]]) {
        actions.append(components.button({ label: name, title, variant: "ghost", size: "small", className: "interview-dock-action", disabled: !enabled, onClick: () => answer(event, value) }));
      }
    }
    const close = components.iconButton({ icon: globalThis.AgentFactoryIcons.action("close"), ariaLabel: korean ? "인터뷰 닫기" : "Close interview", className: "interview-dock-close",
      onClick: () => { hiddenInterviews.add(entries[0].event.id); renderInterviewDock(); } });
    // The arrows appear only when the interview has another question to step to (사용자님 2026-12-08).
    header.classList.toggle("has-picker", !picker.hidden);
    header.append(fold, picker, ...(besidePicker || []), ...(actions.children.length ? [actions] : []),
      ...(entries.length > 1 ? [navigation] : []), close);
    const questionText = question.decisionRequired ? decisionText(question, korean) : element("p", "interview-dock-question", question.text);
    questionText.id = QUESTION_TEXT_ID; // the choices and the reply input read it as their description
    // A folded box is one question line; the reply row comes back, with its draft, when the box opens (사용자님 2026-12-08).
    const reply = !folded && shown === last && decision === undefined ? replyBox(event, question, korean, enabled) : undefined;
    const focusedReply = reply && document.activeElement === answerInput;
    const selection = focusedReply ? [answerInput.selectionStart, answerInput.selectionEnd] : undefined;
    const place = (...children) => {
      dock.replaceChildren(...children, ...(reply ? [reply] : []));
      if (focusedReply) { answerInput.focus(); answerInput.setSelectionRange(...selection); }
      focusArrivedQuestion(event, enabled && !folded);
    };
    if (folded || question.decisionRequired) { place(header, questionText); return; }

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
      button.setAttribute("aria-describedby", QUESTION_TEXT_ID);
      button.disabled = !enabled;
      button.addEventListener("click", () => answer(event, option.value, optionIndex));
      choiceCell.append(button);
      const labelCell = element("td", "interview-dock-label");
      const labelContent = element("span", "interview-dock-label-content");
      labelContent.append(element("span", "interview-dock-option-name", option.label));
      if (option.value === question.recommendedValue) labelContent.append(element("span", "af-badge interview-dock-recommended", korean ? "권고" : "Recommended"));
      labelCell.append(labelContent);
      row.append(choiceCell, labelCell);
      for (const value of comparison ? [option.pros, option.cons] : [option.description]) row.append(element("td", "", value || ""));
      body.append(row);
    }
    table.append(head, body);
    place(header, questionText, table);
  }

  // The asked decision stays in the answer; the box links there instead of repeating or summarizing it.
  function decisionText(question, korean) {
    const line = element("p", "interview-dock-question interview-dock-decision-required",
      korean ? "이 답변에 사용자님의 답이 필요합니다. " : "This answer needs your reply. ");
    const link = element("button", "interview-dock-answer-link", korean ? "답변으로 이동" : "Go to the answer");
    link.type = "button";
    link.addEventListener("click", () => host.revealAnswer?.(question.runIds));
    line.append(link);
    return line;
  }

  // The box's own reply input: two lines, Enter sends to the interviewing session as this question's answer,
  // Shift+Enter adds a line and Ctrl+↓ returns to the main composer. A labelled row with its own send button keeps the
  // answer's place apart from the main composer (single-chat audit #11).
  function replyBox(event, question, korean, enabled) {
    if (!answerInput) {
      answerInput = Object.assign(element("textarea", "interview-dock-input"), { id: "interview-dock-input", rows: 2 });
      answerInput.setAttribute("aria-describedby", QUESTION_TEXT_ID);
      answerInput.addEventListener("input", fitAnswerInput);
      answerInput.addEventListener("keydown", keyEvent => {
        if ((keyEvent.ctrlKey || keyEvent.metaKey) && keyEvent.key === "ArrowDown") {
          keyEvent.preventDefault();
          document.getElementById("prompt")?.focus();
          return;
        }
        if (keyEvent.key !== "Enter" || keyEvent.shiftKey || keyEvent.isComposing || keyEvent.keyCode === 229) return;
        keyEvent.preventDefault();
        sendReply();
      });
      answerLabel = Object.assign(element("label", "interview-dock-reply-label"), { htmlFor: answerInput.id });
      answerSend = components.button({ variant: "primary", size: "small", className: "interview-dock-send", onClick: sendReply });
      answerRow = element("div", "interview-dock-reply");
      answerRow.append(answerLabel, answerInput, answerSend);
    }
    if (answerInputQuestionId !== event.id) { answerInputQuestionId = event.id; answerInput.value = ""; }
    answerInput.disabled = answerSend.disabled = !enabled;
    answerLabel.textContent = korean ? "답변" : "Answer";
    // No help text in the box; the keys are the input's hover tip (사용자님 2026-12-08, UI principles 2026-12-03).
    answerInput.placeholder = question.options.length ? (korean ? "직접 답 쓰기" : "Write your own answer") : (korean ? "답 쓰기" : "Write your answer");
    answerInput.title = korean ? "Enter 보내기 · Shift+Enter 줄바꿈 · Ctrl+↓ 작성기로" : "Enter send · Shift+Enter new line · Ctrl+↓ to the composer";
    fitAnswerInput();
    answerSend.textContent = korean ? "보내기" : "Send";
    answerSend.setAttribute("aria-label", korean ? "이 질문에 답 보내기" : "Send this answer");
    return answerRow;
  }
  // The reply box grows with its text from two lines up to its CSS max-height, then scrolls.
  function fitAnswerInput() {
    if (!answerInput) return;
    answerInput.style.height = "";
    if (answerInput.scrollHeight > answerInput.clientHeight) answerInput.style.height = answerInput.scrollHeight + 2 + "px";
  }
  function sendReply() {
    const text = answerInput.value.trim(), current = interviewQuestions().at(-1)?.event;
    if (!text || !current || !canAnswerInterview(current)) return;
    answerInput.value = "";
    fitAnswerInput();
    answer(current, text);
  }

  // A newly arrived question takes the focus unless something is being typed or a menu is open, so it is answered from
  // the keyboard (audit #13: the focus fell to the page, about a hundred Tabs from a choice). Ctrl+↑ still reaches it.
  const textEntry = node => Boolean(node?.isContentEditable || /^(?:TEXTAREA|INPUT)$/.test(node?.tagName || ""));
  let lastTypedAt = 0;
  globalThis.document?.addEventListener?.("keydown", keyEvent => { if (textEntry(keyEvent.target)) lastTypedAt = Date.now(); }, true);
  function focusArrivedQuestion(event, ready) {
    if (arrivalFocusId !== event.id || !ready) return;
    arrivalFocusId = undefined;
    const active = document.activeElement, typing = textEntry(active) && (String(active.value ?? active.textContent).trim() || Date.now() - lastTypedAt < 2000);
    if (active && active !== document.body && !dock.contains?.(active) && (typing || active.closest?.('select, [role="dialog"], [role="menu"], [role="listbox"]'))) return;
    const target = [...(dock.querySelectorAll?.(".interview-dock-option") || [])].find(button => !button.disabled);
    (target || (dock.contains?.(answerInput) && !answerInput.disabled ? answerInput : undefined))?.focus({ preventScroll: true });
  }

  // Ctrl+↑ in the main composer moves to the open interview's reply box.
  globalThis.document?.getElementById("prompt")?.addEventListener("keydown", keyEvent => {
    if (!(keyEvent.ctrlKey || keyEvent.metaKey) || keyEvent.key !== "ArrowUp" || keyEvent.altKey || keyEvent.shiftKey) return;
    if (!answerInput || dock.hidden || !dock.contains(answerInput) || answerInput.disabled) return;
    keyEvent.preventDefault();
    keyEvent.stopImmediatePropagation();
    answerInput.focus();
  }, true);

  function renderInterviewChoices(content, event) {
    if (event.phase === "commentary") return;
    for (const table of content.querySelectorAll("table")) {
      // Explanatory paragraphs may separate an explicitly designated question and its table.
      let preceding = (table.closest(".table-block") || table).previousElementSibling; // the question precedes the table's frame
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
          button.addEventListener("click", () => answer(event, value, index));
          row.cells[0].replaceChildren(button);
        }
      }
      // The question is answered in the box above the composer; the table stays as the record.
    }
    markQuestionHeadings(content);
  }

  // An answer's "질문 [1/2]: …" line is the interview's question heading: its "질문 [1/2]:" becomes the question mark the
  // box shows, so a past question reads as a question instead of plain text (audit #8). Copying keeps the agent's text.
  const HEADING_PREFIX = /^\s*(질문|Question)\s*\[(\d+)\s*\/\s*(\d+)(?:\s*,[^\]\n]+)?\](?:\s*\([^)\n]{1,30}\))?\s*:\s*/i;
  function markQuestionHeadings(content) {
    for (const block of content.querySelectorAll("p, h1, h2, h3, h4, h5, h6")) {
      if (block.classList.contains("interview-question-heading") || block.closest("li, td, th, blockquote, pre")) continue;
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      let first = walker.nextNode();
      while (first && !first.textContent.trim()) first = walker.nextNode();
      const prefix = first && HEADING_PREFIX.exec(first.textContent);
      if (!prefix || (first.textContent.length === prefix[0].length && !walker.nextNode())) continue;
      first.textContent = first.textContent.slice(prefix[0].length);
      block.classList.add("interview-question-heading");
      block.prepend(questionMark(prefix[2], prefix[3], prefix[1] === "질문"));
    }
  }

  // Decision and interview messages from the host (unit E2, moved from chat.js). `decision.pending` carries the plugin's
  // verdict on the agent's open decision: its run while the agent's next message answers it (plugin
  // `openDecision.actions.canAnswer`) and whether one click may approve it (`canApprove`). The screen draws it as it is.
  function decisionApproval(value) {
    if (!value || typeof value !== "object") return undefined;
    const request = typeof value.request === "string" && value.request.trim() ? value.request.trim() : undefined;
    const irreversible = Array.isArray(value.irreversible) ? value.irreversible.filter(item => typeof item === "string" && item.trim()) : [];
    return request || irreversible.length ? { request, irreversible } : undefined;
  }
  // Handles one host message of this feature; false for any other message.
  function receive(message) {
    if (message.type === "decision.pending") {
      state.pendingDecisionCanApprove = Boolean(message.runId) && message.canApprove === true;
      state.pendingDecisionApproval = message.runId ? decisionApproval(message.approval) : undefined;
      state.pendingDecisionRunId = typeof message.runId === "string" ? message.runId : undefined;
      if (state.pendingDecisionRunId) state.chatFeedback = "decision";
      else if (state.chatFeedback === "decision") state.chatFeedback = state.running ? "awaiting" : "ready";
      state.decisionSubmitting = false;
      host.renderRunStatus();
      host.renderPendingQueue();
      host.scheduleTimelineRender();
      host.renderStatusBar();
      host.updateConversationClearControl();
      return true;
    }
    if (message.type === "chat.human-decision") {
      if (typeof message.text === "string" && message.text) {
        state.timeline.push({ type: "user", id: host.createId(), text: message.text, submission: message.submission });
        host.scheduleTimelineRender();
        persist(false);
      }
      return true;
    }
    if (message.type === "interview.question") {
      if (message.question && typeof message.question.id === "string" && typeof message.question.text === "string"
          && Number.isSafeInteger(message.question.current) && Number.isSafeInteger(message.question.total)
          && Array.isArray(message.question.options) && message.question.options.length >= 2 && message.question.options.length <= 3) {
        const identity = "interview-" + (message.runId || "runtime") + "-" + message.question.id;
        const existing = state.timeline.find(entry => entry.type === "interview" && entry.id === identity);
        const entry = { type: "interview", id: identity, runId: message.runId, text: message.question.text, question: message.question };
        if (existing) Object.assign(existing, entry);
        else state.timeline.push(entry);
        host.scheduleTimelineRender();
        persist(false);
      }
      return true;
    }
    return false;
  }

  return {
    receive, canAnswerInterview, pendingIntentAnswer, recordSubmission, renderStructuredInterview, renderInterviewChoices, renderInterviewDock, interviewDecision, activeInterviewOwner
  };
};
