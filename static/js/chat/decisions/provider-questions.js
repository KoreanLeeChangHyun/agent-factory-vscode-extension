// A provider's questions to the Human during a run (Claude AskUserQuestion, Codex request_user_input) in the interview box
// above the composer (design-main-chat 29.1, references/questions-todos-changes.md). Each question of a request becomes
// an `interview` entry; the next appears once the previous is answered, and the last answer sends them all back to the
// asking run (`permission.respond` with `decision: "answer"`), which goes on with them. A helper's questions show its
// name and go back to its run. A request whose run ended unanswered closes. permissions.js feeds this module the
// requests of kind `question`; interview.js asks it whether a provider question can be answered and hands it the answers.
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.providerQuestions = function (host) {
  "use strict";

  const { state, t, vscode, changed, helperName } = host;
  // request id → { request, answers: {questionId: [..]}, sent?: true, closed?: reason }
  const requests = new Map();
  const RECOMMENDED = /\((?:recommended|권장|추천|권고)\)$/i;
  const plain = label => label.trim().replace(RECOMMENDED, "").trim();

  function entries(requestId) {
    return state.timeline.filter(entry => entry.type === "interview" && entry.question?.provider?.requestId === requestId);
  }
  function question(record, index) {
    const request = record.request, asked = request.questions[index];
    let recommendedValue;
    const options = asked.options.map(option => {
      const recommended = RECOMMENDED.test(option.label.trim());
      const label = recommended ? plain(option.label) : option.label;
      if (recommended) recommendedValue ??= option.label;
      return { value: option.label, label, description: option.description || "" };
    });
    const asker = request.helper ? helperName(request) : undefined;
    return { id: request.id + ":" + asked.id, current: index + 1, total: request.questions.length, text: asked.text, options,
      yesNo: false, multiSelect: asked.multiSelect === true, ...(recommendedValue ? { recommendedValue } : {}),
      provider: { requestId: request.id, agentId: request.agentId, runId: request.runId, questionId: asked.id,
        title: asker ? t("questions.helper", asker) : t("questions.title"), ...(asked.header ? { header: asked.header } : {}) } };
  }
  function push(record, index) {
    const value = question(record, index);
    const id = "interview-" + record.request.id + "-" + (index + 1);
    if (state.timeline.some(entry => entry.id === id)) return;
    state.timeline.push({ type: "interview", id, runId: record.request.runId, agentId: record.request.agentId, text: value.text,
      question: value, at: new Date().toISOString() });
  }

  /** A `question` request of a run, its own or a helper's; its first unanswered question is shown. */
  function upsert(request) {
    if (!Array.isArray(request?.questions) || !request.questions.length) return;
    const record = requests.get(request.id) || { request, answers: {} };
    record.request = request;
    requests.set(request.id, record);
    const shown = entries(request.id);
    if (!shown.length) push(record, 0);
    changed();
  }

  function record(event) {
    return requests.get(event.question?.provider?.requestId);
  }
  /** The request is gone (restored chat), decided, or closed: its questions take no answer. */
  function closed(event) {
    const value = record(event);
    return !value || Boolean(value.closed) || Boolean(value.sent);
  }
  function canAnswer(event) {
    return !event.choiceAnswer && !closed(event) && state.runtimeAvailable !== false;
  }
  function selected(event) {
    return Array.isArray(event.question?.selected) ? event.question.selected : [];
  }

  function send(value, decision) {
    value.sent = true;
    vscode.postMessage({ type: "permission.respond", agentId: value.request.agentId, runId: value.request.runId, requestId: value.request.id,
      decision, ...(decision === "answer" ? { answers: value.answers } : {}) });
  }

  /**
   * One answer from the box: a chosen option (`optionIndex`), typed text, a skip or the stop of the whole request.
   * A multi-select question toggles its options and sends them, with any typed text, from the box's send button.
   */
  function answer(event, value, optionIndex, action) {
    const current = record(event);
    if (!current || !canAnswer(event)) return;
    const asked = event.question;
    if (action === "decline") { decline(current, value); return; }
    if (asked.multiSelect && Number.isInteger(optionIndex) && action !== "skip") {
      toggle(event, value);
      return;
    }
    // Skip goes on with the recommended option when the question has one, as the box's hover tip says.
    const answers = action === "skip" ? [event.question.recommendedValue].filter(Boolean) : given(event, value);
    if (action === "skip") event.choiceAnswer = t("questions.skipped");
    else if (!answers.length || !answers.every(Boolean)) return;
    else event.choiceAnswer = answers.join(", ");
    if (answers.length) current.answers[asked.provider.questionId] = answers;
    const index = asked.current;
    if (index < asked.total) push(current, index);
    else send(current, "answer");
    changed();
  }
  function decline(current, value) {
    for (const entry of entries(current.request.id)) if (!entry.choiceAnswer) entry.choiceAnswer = value;
    send(current, "decline");
    changed();
  }
  function toggle(event, value) {
    const chosen = new Set(selected(event));
    if (chosen.has(value)) chosen.delete(value); else chosen.add(value);
    event.question.selected = [...chosen];
    changed();
  }
  /** The answer to one question: a choice or typed text, or a multi-select question's choices with any typed text. */
  function given(event, value) {
    const typed = String(value || "").trim();
    if (!event.question.multiSelect) return [typed];
    return typed ? [...selected(event), typed] : [...selected(event)];
  }

  /** The plugin's decision: answers given elsewhere fill the questions; an unanswered request closes. */
  function resolve(id, decision, answers) {
    const current = requests.get(id);
    if (!current) return false;
    current.sent = true;
    for (const entry of entries(id)) {
      if (entry.choiceAnswer) continue;
      const chosen = answers?.[entry.question.provider.questionId];
      const unanswered = decision === "answer" ? "questions.skipped" : "questions.closed";
      entry.choiceAnswer = Array.isArray(chosen) && chosen.length ? chosen.join(", ") : t(unanswered);
    }
    changed();
    return true;
  }
  /** The asking run ended or its request failed: unanswered questions show as closed. */
  function close(id, reason) {
    const current = requests.get(id);
    if (!current || current.closed || current.sent) return false;
    current.closed = reason || "closed";
    for (const entry of entries(id)) if (!entry.choiceAnswer) entry.choiceAnswer = t("questions.closed");
    changed();
    return true;
  }
  /** Reopens a request whose answer the host could not deliver, at its last question. */
  function failed(id) {
    const current = requests.get(id);
    if (!current || !current.sent) return false;
    delete current.sent;
    const last = entries(id).at(-1);
    if (last) { delete last.choiceAnswer; delete current.answers[last.question.provider.questionId]; }
    changed();
    return true;
  }
  function open(predicate) {
    return [...requests.values()].filter(value => !value.closed && !value.sent && predicate(value.request)).map(value => value.request.id);
  }

  return { upsert, canAnswer, closed, selected, answer, resolve, close, failed, open, has: id => requests.has(id), request: id => requests.get(id)?.request };
};
