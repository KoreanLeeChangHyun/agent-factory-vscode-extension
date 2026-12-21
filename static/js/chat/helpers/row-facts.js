// What a helper dock row says besides its state, name and title, and the one time rule its rows and its detail share
// (helper screen A–E, 사용자님 2026-12-20 a0aa14e5, answer "3"; design-main-chat 29.5). Pure functions over the helper's
// record; chat/helpers/helper-dock.js draws them. The same for every provider: the task list, the steps and the run's
// checkpoint are recorded the same way for Claude, Codex and Antigravity (29.2–29.3).
/* global module -- the unit check loads this file with require (tests/unit/row-facts.test.mjs) */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AgentFactoryHelperRow = api;
})(globalThis, function () {
  "use strict";

  // C. A lead-in that two or more rows repeat ("담당자 채팅 — ", "Owner chat: ") is left out of the list, so each row starts
  // with what it is about. A lead-in on one row only is kept; the whole title stays in the row's tip and in the detail.
  const LEAD = /^(\S(?:.{0,38}\S)?)(?:\s+[—–-]\s+|:\s+)(?=\S)/u;
  function leadOf(title) {
    const match = typeof title === "string" ? LEAD.exec(title) : null;
    return match ? { head: match[1], length: match[0].length } : undefined;
  }
  /** The titles as the list shows them, in the same order. */
  function listTitles(titles) {
    const leads = titles.map(leadOf), repeated = new Map();
    for (const lead of leads) if (lead) repeated.set(lead.head, (repeated.get(lead.head) || 0) + 1);
    return titles.map((title, index) => {
      const lead = leads[index];
      return lead && repeated.get(lead.head) > 1 ? title.slice(lead.length) : title;
    });
  }

  // A. A helper at work says how far its task list is ("3/5") and what it does now in one line. Its step now is its last
  // recorded step while that step still runs, else the task its list marks in progress, else what the runtime says. A
  // helper without a task list shows its step only.
  const STATES = ["pending", "in_progress", "completed"];
  function todoItems(todos) {
    return Array.isArray(todos) ? todos.filter(item => item && typeof item.text === "string" && STATES.includes(item.status)) : [];
  }
  function todoProgress(todos) {
    const items = todoItems(todos);
    return items.length ? { done: items.filter(item => item.status === "completed").length, total: items.length } : undefined;
  }
  function stepEvent(step) {
    if (!step || typeof step !== "object" || !["command", "file", "tool"].includes(step.category) || typeof step.text !== "string") return undefined;
    const event = { category: step.category, phase: step.phase, text: step.text };
    for (const field of ["title", "kind", "target", "scope"]) if (typeof step[field] === "string" && step[field]) event[field] = step[field];
    for (const field of ["lineStart", "lineEnd"]) if (Number.isSafeInteger(step[field]) && step[field] >= 0) event[field] = step[field];
    return event;
  }
  /** { todos, steps, activity } → the step it is on now, or "". `headline` is the activity rows' one-line wording. */
  function currentStep(record, headline, t) {
    const steps = Array.isArray(record.steps) ? record.steps : [], last = stepEvent(steps.at(-1));
    if (last?.phase === "started" && typeof headline === "function") {
      const line = headline(last, t);
      if (line?.text) return line.text;
    }
    const doing = todoItems(record.todos).find(item => item.status === "in_progress");
    if (doing) return typeof doing.activeForm === "string" && doing.activeForm ? doing.activeForm : doing.text;
    return typeof record.activity === "string" ? record.activity : "";
  }
  /** The row's note for a helper at work: "3/5 · npm run build 실행 중", either part alone, or "". */
  function workNote(record, headline, t) {
    const progress = todoProgress(record.todos), step = currentStep(record, headline, t);
    return { progress, step, text: [progress ? progress.done + "/" + progress.total : "", step].filter(Boolean).join(" · ") };
  }

  // B. An ended helper's changes: the files and lines of its run's checkpoint (`changes.result`), or, while that cannot be
  // read (not a Git project, an older run), the files its receipt names without lines.
  function changeSummary(reading, receipt) {
    if (reading?.available) {
      const files = Array.isArray(reading.files) ? reading.files.filter(file => file && typeof file.path === "string") : [];
      if (!files.length) return undefined;
      const measured = files.filter(file => Number.isSafeInteger(file.additions) && Number.isSafeInteger(file.deletions));
      return { count: files.length, measured: measured.length > 0, exact: true,
        additions: measured.reduce((sum, file) => sum + file.additions, 0), deletions: measured.reduce((sum, file) => sum + file.deletions, 0) };
    }
    const paths = Array.isArray(receipt?.changedPaths) ? new Set(receipt.changedPaths.filter(path => typeof path === "string" && path)) : new Set();
    return paths.size ? { count: paths.size, measured: false, exact: false, additions: 0, deletions: 0 } : undefined;
  }

  // E. One time rule for a row and the detail: a helper at work or asking shows how long so far (the task-flow timer moves
  // it); an ended one when it ended — today as a time, earlier days as a date — with the exact time and how long it took in
  // the tip. A failed helper another one took over says so in the list; its detail shows when it ended.
  /** { running, asking, startedAt, askedAt, finishedAt, updatedAt, retriedName, detail } → { start } | { text, tip } | undefined. */
  function timeMeta(record, deps) {
    const { t, timeText, durationText, locale } = deps;
    const start = Date.parse(record.asking ? record.askedAt || record.updatedAt : record.startedAt);
    const finish = Date.parse(record.finishedAt || (record.running || record.asking ? "" : record.updatedAt));
    const ended = Number.isFinite(finish) ? timeText(finish, locale) : undefined;
    const took = ended && Number.isFinite(start) && finish >= start && !record.asking ? t("helper.row.took", durationText(finish - start, t)) : "";
    if (record.retriedName && !record.detail) {
      return { text: t("helper.column.retried", record.retriedName),
        tip: [t("helper.column.retried.tip", record.retriedName), ended ? t("helper.column.ended", ended.full) : ""].filter(Boolean).join("\n") };
    }
    if ((record.running || record.asking) && Number.isFinite(start)) return { start };
    if (!ended) return undefined;
    return { text: ended.short, tip: [t("helper.column.ended", ended.full), took].filter(Boolean).join("\n") };
  }

  return Object.freeze({ listTitles, todoProgress, currentStep, workNote, changeSummary, timeMeta });
});
