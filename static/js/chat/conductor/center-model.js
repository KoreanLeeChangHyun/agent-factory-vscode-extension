// Conductor center projections (refactoring unit E8 split of maestro.js): statuses, worker index, purpose and result
// lines, relative times and worker order, from recorded state only. maestro.js draws them.
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The request dialog and worker history share the same inert Markdown rendering.
globalThis.AgentFactoryChat.requestMarkdown = function (text, tableLabel) {
  const body = document.createElement("div"); body.className = "maestro-request-markdown";
  if (!globalThis.markdownit) { body.textContent = text; body.classList.add("maestro-request-text"); return body; }
  const md = globalThis.markdownit({ html: false, linkify: false });
  md.renderer.rules.link_open = (tokens, index) => '<span class="document-link" title="' + md.utils.escapeHtml(tokens[index].attrGet("href") || "") + '">';
  md.renderer.rules.link_close = () => "</span>";
  md.renderer.rules.image = (tokens, index) => md.utils.escapeHtml(tokens[index].content || tokens[index].attrGet("src") || "");
  body.innerHTML = md.render(text);
  // A brief's Scope splits into English-headed "Do" and "Do not" lists (message 3e21c9f0); show them in the UI language.
  const i18n = globalThis.AgentFactoryI18n;
  if (i18n) {
    const language = i18n.locale("auto", document.documentElement.dataset.hostLanguage);
    const keys = { "do": "request.scopeDo", "do not": "request.scopeDont", "don't": "request.scopeDont" };
    for (const heading of body.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
      const key = keys[heading.textContent.trim().replace(/^\d+(?:\.\d+)*\.\s*/, "").toLowerCase()];
      if (key) heading.textContent = i18n.format(key, language);
      const placeholder = heading.nextElementSibling;
      if (key && placeholder?.tagName === "P" && placeholder.textContent.trim() === "None stated.") {
        placeholder.textContent = i18n.format("request.notSpecified", language);
      }
    }
  }
  for (const table of body.querySelectorAll("table")) {
    const scroll = document.createElement("div"); scroll.className = "maestro-request-table";
    scroll.tabIndex = 0; scroll.setAttribute("role", "region"); scroll.setAttribute("aria-label", tableLabel);
    table.before(scroll); scroll.append(table);
  }
  return body;
};
// Display is a projection of recorded state. Opening a view never drives a loop.
globalThis.AgentFactoryChat.maestroStatus = function (entry, task) {
  const run = task.runs?.find(value => value.role === "work");
  if (entry.status === "completed" || task.workStatus === "completed") {
    // A verification that was not requested (or skipped) keeps its initial "pending" record; it is not running.
    const verificationRequested = !["not-requested", "human-skipped"].includes(task.verificationDisposition);
    // Work ended and its requested Verification has not decided yet: the task is under check, not running work.
    if (verificationRequested && ["running", "pending"].includes(task.verificationStatus)) return "verifying";
    if (task.verificationStatus === "failed") return "failed";
    return run?.receipt?.outcome === "completed" ? "completed" : "unknown";
  }
  // A task cancelled by a later loop no longer waits for the decision its earlier run recorded.
  if (task.workStatus === "cancelled") return "cancelled";
  if (entry.status === "needs-human-decision" || run?.status === "needs-human-decision") return "decision";
  if (globalThis.AgentFactoryRunStatus.failure.includes(entry.status) || run?.status === "failed") return "failed";
  if (entry.status === "cancelled" || run?.status === "cancelled") return "cancelled";
  if (task.workStatus === "blocked") return "blocked";
  if (task.workStatus === "verifying") return "verifying";
  if (task.workStatus === "running" || run?.status === "running") return "running";
  if (["pending", "queued"].includes(task.workStatus)) {
    if ([...(task.allocation?.dependencies || []), ...(task.allocation?.sharedResources || [])].some(value => value.confirmed === false)) return "blocked";
    return "waiting";
  }
  return "unknown";
};
// Worker relationships are keyed by recorded agent IDs, never by model or task title.
globalThis.AgentFactoryChat.maestroWorkers = function (entries) {
  return entries.flatMap(entry => entry.tasks.flatMap(task => {
    const agents = new Set([task.workAgentId, task.verificationAgentId,
      ...(task.runs || []).map(run => run.agentId)].filter(Boolean));
    return [...agents].map(agentId => ({ entry, task, agentId,
      runs: (task.runs || []).filter(run => run.agentId === agentId) }));
  }));
};
// One entry per worker from its assignment rows: newest task first, its most urgent open task as the worker's state.
globalThis.AgentFactoryChat.maestroWorkerIndex = function (assignments) {
  const byAgent = new Map();
  for (const value of assignments) byAgent.set(value.agentId, [...(byAgent.get(value.agentId) || []), value]);
  return [...byAgent].map(([agentId, rows]) => {
    rows = rows.slice().sort((left, right) => String(right.at || "").localeCompare(String(left.at || "")));
    const latest = rows[0];
    // The Loops still running for this worker; only these can receive an addition or be force-stopped.
    const active = rows.filter(value => value.entry.status === "active" && value.entry.loopId && value.entry.workAgentId === agentId
      && ["running", "waiting", "blocked", "decision"].includes(value.status));
    // The model that executed this worker's newest recorded run; a run without one used its provider's default.
    const modelRun = rows.find(value => value.run?.model) || rows.find(value => value.run?.provider);
    // Purpose: the task this worker was first assigned (its oldest assignment) and the reason Main recorded for it.
    const origin = rows.at(-1);
    const reason = origin.task.allocation?.unitReason;
    // Current work is every assignment still open; past work shows only the newest finished one, with its own result.
    // Open tasks needing the Human come first, then running, then waiting; newest first within each.
    const open = ["decision", "blocked", "running", "waiting"];
    const current = rows.filter(value => open.includes(value.status))
      .sort((left, right) => open.indexOf(left.status) - open.indexOf(right.status) || String(right.at || "").localeCompare(String(left.at || "")));
    const ended = rows.find(value => !current.includes(value));
    // The row's task: its most urgent open task, else its newest one. The title, the state, the result line under the row
    // and the time all describe this one task; the first assignment stays the detail's "assigned for".
    const primary = current[0] || latest;
    return { agentId, rows, latest, primary, primaryTitle: primary.task.title || "", primaryShort: globalThis.AgentFactoryChat.maestroPurpose(primary.task.title),
      run: latest.run, status: primary.status, latestStatus: latest.status, at: latest.at,
      model: modelRun?.run.model || "", provider: modelRun?.run.provider || "", origin, purpose: origin.task.title || "", purposeShort: globalThis.AgentFactoryChat.maestroPurpose(origin.task.title), purposeReason: typeof reason === "string" ? reason.trim() : "",
      current, ended, active };
  });
};
// The worker index of a task list, computed again only where the list changed (it took about 5 ms of every conductor
// repaint over 454 briefs, measured 2026-12-08). A refresh keeps the object of every unchanged brief (control-center.js
// heldAfter), so a brief's assignment rows are kept by its object, and a worker whose rows are all the same objects keeps
// its entry. The result's rows equal maestroWorkers(entries).map(assignmentRow) and its index maestroWorkerIndex over them;
// assignmentRow must depend on its assignment alone.
globalThis.AgentFactoryChat.maestroWorkerIndexer = function (assignmentRow) {
  const rowsByEntry = new WeakMap();
  let workers = new Map(), last;
  return function (entries) {
    if (last?.entries === entries) return last;
    const all = [], byAgent = new Map();
    for (const entry of entries) {
      let rows = rowsByEntry.get(entry);
      if (!rows) { rows = globalThis.AgentFactoryChat.maestroWorkers([entry]).map(assignmentRow); rowsByEntry.set(entry, rows); }
      for (const row of rows) {
        all.push(row);
        const group = byAgent.get(row.agentId);
        if (group) group.push(row); else byAgent.set(row.agentId, [row]);
      }
    }
    const next = new Map();
    const index = [...byAgent].map(([agentId, rows]) => {
      const kept = workers.get(agentId);
      const worker = kept && kept.rows.length === rows.length && kept.rows.every((row, at) => row === rows[at])
        ? kept.worker : globalThis.AgentFactoryChat.maestroWorkerIndex(rows)[0];
      next.set(agentId, { rows, worker });
      return worker;
    });
    workers = next; last = { entries, rows: all, index };
    return last;
  };
};
// Short assignment purpose from a recorded task title, by rule only: nothing is added, guessed or counted.
// Briefs often open with who asked ("사용자님이 … 승인하셨습니다.") and end as an instruction ("…을 구현하십시오.");
// the list shows the task's own first clause as a headline. The full title stays in the tooltip and the detail.
globalThis.AgentFactoryChat.maestroPurpose = function (title) {
  const text = String(title || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  // "작업 조율 재시험 A: 독립 계산을 실행하고 …" names a series item; the task name is its object plus the item label
  // ("독립 계산 재시험 A"), so A and B stay distinct. Only applies when the instruction names an object (을/를).
  const series = text.match(/^(?:[^:：]{0,30}?\s)?(\S+\s+[A-Z0-9]{1,3})\s*[:：]\s*(.+)$/);
  if (series) {
    const object = series[2].match(/^([^,.:：]{2,30}?)[을를]\s/);
    if (object) return object[1].trim() + " " + series[1];
  }
  const sentences = text.split(/(?<=[.!?。])\s+/).filter(Boolean);
  const narration = sentence => /^(사용자님|The (user|Human)\b)/.test(sentence) && /(셨|했|였|습)니다[.!]?$|\b(asked|approved|requested)\b/.test(sentence);
  let head = sentences.find(sentence => !narration(sentence)) || sentences[0];
  // A leading "사용자님의 “…”에 따라" names the request, not the task.
  head = head.replace(/^사용자님[^.]{0,120}?(에 따라|대로)[,，]?\s+(?=\S)/, "");
  // First clause of a compound instruction: "…반복 시험하고, …보고하십시오." → "…반복 시험".
  head = head.replace(/^(.{6,}?)(하고|하며|하여|해서),\s.*$/, "$1");
  head = head.replace(/\s*(을|를)?\s*(진행|수행)?(하십시오|해 주십시오|해주십시오|하세요|해 주세요|해주세요|합니다)[.!]?$/, "$1").replace(/[.。]$/, "").trim();
  // A consonant-stem instruction becomes its noun form: "바로잡으십시오" → "바로잡기".
  head = head.replace(/(\S)으십시오$/, "$1기");
  // Headline form: "기반을 구현" → "기반 구현".
  head = head.replace(/(?<!\S)(\S{2,})[을를](\s\S+)$/, "$1$2").replace(/[을를]$/, "").trim();
  return head || text;
};
// One-line result from a recorded result summary: its first sentence without markup or the opening address.
// Facts are only shortened, never rewritten; an empty input stays empty so the caller can say nothing was recorded.
globalThis.AgentFactoryChat.maestroResultLine = function (summary) {
  // Scan each bracket run once. Retrying the link regexp at every unmatched '[' is quadratic.
  const raw = String(summary || ""), parts = [];
  let cursor = 0, kept = 0;
  while (cursor < raw.length) {
    const open = raw.indexOf("[", cursor);
    if (open < 0) break;
    const close = raw.indexOf("]", open + 1);
    if (close < 0) break;
    cursor = close + 1;
    if (close === open + 1 || raw[cursor] !== "(") continue;
    const end = raw.indexOf(")", cursor + 1);
    if (end < 0) break;
    parts.push(raw.slice(kept, open), raw.slice(open + 1, close));
    kept = cursor = end + 1;
  }
  parts.push(raw.slice(kept));
  const text = parts.join("").replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim()
    .replace(/^(사용자님|Dear user)[,，]\s*/, "").replace(/^사용자님(의)? (요청|변경 요청|지시)(에 따라|대로)[,，]?\s+(?=\S)/, "");
  if (!text) return "";
  const sentences = text.split(/(?<=[.!?。])\s+/).filter(Boolean);
  // A bare acknowledgement ("네.") carries no result; it keeps the next sentence with it.
  return sentences[0].length < 8 && sentences[1] ? sentences[0] + " " + sentences[1] : sentences[0];
};
globalThis.AgentFactoryChat.maestroActivity = function (run) {
  if (!run) return "unknown";
  return globalThis.AgentFactoryRunStatus.maestro.aliases[run.status]
    || (globalThis.AgentFactoryRunStatus.maestro.shown.includes(run.status) ? run.status : "unknown");
};
// A run still recorded as waiting for a decision or running cannot outlive its task: once the task's own
// record is terminal (for example cancelled by a later loop), that recorded task state is what the row shows.
globalThis.AgentFactoryChat.maestroAssignment = function (task, run) {
  // Without a run record the task's own recorded state is the only evidence.
  const recordedOnly = { pending: "waiting", queued: "waiting", running: "running", verifying: "running", blocked: "blocked" }[task.workStatus];
  const activity = run ? globalThis.AgentFactoryChat.maestroActivity(run) : recordedOnly || "unknown";
  const recorded = run?.role === "verification" ? task.verificationStatus : task.workStatus;
  const terminal = { completed: "completed", cancelled: "cancelled", failed: "failed" }[recorded];
  return ["decision", "running", "waiting", "blocked"].includes(activity) && terminal ? terminal : activity;
};
// Rows are grouped by what the reader must do next: act, watch, review recent results, or browse history.
globalThis.AgentFactoryChat.maestroSection = function (status, activityAt, now) {
  if (status === "decision" || status === "blocked") return "attention";
  if (status === "running" || status === "verifying" || status === "waiting") return "active";
  const time = Date.parse(activityAt);
  return Number.isFinite(time) && now - time < 86_400_000 ? "recent" : "earlier";
};
// Recorded instants only; an unparsable or missing time stays empty rather than guessed.
// One formatter per language: constructing Intl.RelativeTimeFormat per call took most of a task list repaint (measured
// 2026-12-08: 412 ms of 1.7 s over eleven 443-brief refreshes).
globalThis.AgentFactoryChat.maestroRelative = (function () {
  const relativeFormats = new Map();
  return function (value, now, language) {
    const time = Date.parse(value);
    if (!Number.isFinite(time)) return "";
    const seconds = Math.round((time - now) / 1000);
    const locale = language === "ko" ? "ko" : "en";
    let formats = relativeFormats.get(locale);
    // Date.prototype.toLocaleDateString(locale, options) builds this same DateTimeFormat on every call.
    if (!formats) { formats = { relative: new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "narrow" }), date: new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }) }; relativeFormats.set(locale, formats); }
    const format = formats.relative;
    for (const [unit, size] of [["day", 86_400], ["hour", 3_600], ["minute", 60]]) {
      if (Math.abs(seconds) >= size) return unit === "day" && Math.abs(seconds) >= 7 * 86_400
        ? formats.date.format(new Date(time))
        : format.format(Math.trunc(seconds / size), unit);
    }
    return format.format(0, "second");
  };
})();
// Display order of a group's workers from the Human's saved order, by agent ID only (never by model or title).
// Workers without a saved place (new ones) lead in their usual order; the others follow the saved order.
globalThis.AgentFactoryChat.maestroArrange = function (workers, order) {
  const place = new Map((Array.isArray(order) ? order : []).map((id, index) => [id, index]));
  return [...workers.filter(worker => !place.has(worker.agentId)),
    ...workers.filter(worker => place.has(worker.agentId)).sort((left, right) => place.get(left.agentId) - place.get(right.agentId))];
};
// Saved order after moving one worker before or after another worker of the same group. The group's whole shown order is
// kept so it stays fixed; other saved IDs follow, and IDs of workers no longer recorded are dropped. Nothing moving
// (dropped on itself or into its own place) returns undefined so nothing is saved.
globalThis.AgentFactoryChat.maestroReorder = function (group, order, agentId, targetId, after, known) {
  if (agentId === targetId || !group.includes(agentId) || !group.includes(targetId)) return undefined;
  const ids = group.filter(id => id !== agentId);
  ids.splice(ids.indexOf(targetId) + (after ? 1 : 0), 0, agentId);
  if (ids.every((id, index) => id === group[index])) return undefined;
  const moved = new Set(ids), recorded = known ? new Set(known) : undefined;
  return [...ids, ...(Array.isArray(order) ? order : []).filter(id => !moved.has(id) && (!recorded || recorded.has(id)))];
};
