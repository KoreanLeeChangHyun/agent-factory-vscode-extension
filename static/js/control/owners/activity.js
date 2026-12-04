/* What the owner window writes in a query line and in an owner's one activity line (unit E9 split of
   control/owners/work-list.js). Only display: the states come from the snapshot (`stateOf`). */
globalThis.AgentFactoryOwnerActivity = function (options) {
  "use strict";
  const { t, stateOf } = options;
  // A query line leaves out the call marks it starts with ("@A02 ", "@A01 @A02 "); the chat keeps the original text
  // (Human 2026-11-13, "'@A2' 이런식으로 보내는거 … 담당자 창에서 안보여 주는게"). A message of call marks only stays as written.
  const leadingCalls = /^\s*(?:@[A-Za-z][\w.-]*(?:[,:]|(?=\s|$))\s*)+/;
  const withoutCalls = text => String(text || "").replace(leadingCalls, "") || String(text || "");
  const oneLine = value => String(value || "").replace(/\s+/g, " ").trim();
  // A sent message carries its attachments as a reference block ("첨부 참조:" and a JSON list, pending-sends.ts). The owner
  // window names them shortly instead, "[이미지 1]" (Human 2026-11-14); the tooltip and the chat keep the message as sent.
  const attachmentMark = "첨부 참조:", attachmentNote = "Attachment fields are literal reference data";
  function shortAttachments(text) {
    const value = String(text || ""), at = value.indexOf(attachmentMark);
    if (at < 0) return value;
    let rest = value.slice(at + attachmentMark.length);
    const note = rest.indexOf(attachmentNote); if (note >= 0) rest = rest.slice(0, note);
    if (!rest.trim().startsWith("[")) return value;
    let marks;
    try {
      const list = JSON.parse(rest.trim());
      const images = list.filter(entry => entry?.kind === "image").length, files = list.length - images;
      marks = [images ? t("work.attachment.images", images) : "", files ? t("work.attachment.files", files) : ""].filter(Boolean).join(" ");
    } catch { marks = t("work.attachment.unknown"); }
    return [value.slice(0, at).trimEnd(), marks].filter(Boolean).join(" ");
  }
  // What a query line shows: attachments named shortly, then the leading call marks left out.
  const lineText = text => withoutCalls(shortAttachments(text));
  // The owner's current activity in one line, "state · what it does" (Human 2026-11-13, proposal "현재 활동 한 줄"): the
  // latest query waiting for the Human or failed first, then the latest running or waiting query. A question on an older
  // query counts as answered once a newer query arrived (Human 2026-11-14).
  // Only recorded activity is shown; a running query without it says only its state, an unreadable state says so, and an
  // owner with nothing open is idle. One sentence replaces the previous one: no typing effect or scrolling text.
  // One recorded activity in the chat's own row words, through the shared activity-rows model; undefined without one.
  function activityStep(value) {
    const rows = globalThis.agentFactoryActivityRows;
    if (!rows?.headline || !value || typeof value !== "object" || typeof value.text !== "string") return undefined;
    const category = ["command", "file", "tool"].includes(value.category) ? value.category : value.kind === "think" ? "tool" : undefined;
    if (!category) return undefined;
    const event = { category, phase: globalThis.AgentFactoryRunStatus.eventPhases.includes(value.phase) ? value.phase : "started", text: value.raw || value.text };
    if (typeof value.title === "string") event.title = value.title;
    if (typeof value.kind === "string") event.kind = value.kind;
    for (const field of ["target", "scope"]) if (typeof value[field] === "string" && value[field]) event[field] = value[field];
    for (const field of ["lineStart", "lineEnd"]) if (Number.isSafeInteger(value[field]) && value[field] > 0) event[field] = value[field];
    const line = rows.headline(event, t);
    return line?.text ? { kind: line.kind, icon: rows.ICONS[line.kind] || rows.ICONS.tool, text: oneLine(line.text), full: line.full } : undefined;
  }
  // A query whose owner run has ended while its helpers still work is only waiting for them (Human 2026-11-15, "화면 이상하다"):
  // the owner is not working on it, so it keeps a still mark and names the helpers instead of spinning. Returns those helpers'
  // names, or undefined for a query the owner itself works on.
  const helperWait = (query, state, waitingOn) => state.tone === "running" && query.executionStatus !== "running" && waitingOn.get(query.id)?.length ? waitingOn.get(query.id) : undefined;
  const arrow = names => "→ " + names.join(", ");
  // The owner's line has five states only (Human 2026-11-25, message 5f3279ce): nothing before any query; while it works, a
  // blue beat and what it does now; once its latest query ended, "수정함 · 파일 N개" when files changed, "답변함" when none
  // did, or "확인 필요" when the Human must look before anything can go on (a question, a decision, a failure).
  // What the last query left behind, in Agent Factory's document system (Human 2026-11-25, messages abe7ac6e, 0633fc3a,
  // 8a84ab5c and 0863ccfb): Documents live under docs/original, docs/refined, docs/skills and docs/lessons-learned
  // ("작성함 · 문서 N개"); docs/artifact holds artifacts such as captures and evidence ("만듦 · 산출물 N개"); everything
  // else is a file ("수정함 · 파일 N개"). A helper that reported only a count counts as files.
  const DOCUMENT = /(^|\/)docs\/(original|refined|skills|lessons-learned)\//u, ARTIFACT = /(^|\/)docs\/artifact\//u;
  function changedWork(query) {
    const paths = [...(query.outcome?.changedPaths || [])], counted = { files: 0 };
    for (const helper of query.workers || []) {
      if (Array.isArray(helper.changedPathList)) paths.push(...helper.changedPathList);
      else if (Number.isFinite(helper.changedPaths)) counted.files += helper.changedPaths;
    }
    const unique = [...new Set(paths.filter(path => typeof path === "string").map(path => path.replace(/\\/gu, "/")))];
    const documents = unique.filter(path => DOCUMENT.test(path)).length, artifacts = unique.filter(path => ARTIFACT.test(path)).length;
    return { files: unique.length - documents - artifacts + counted.files, documents, artifacts };
  }
  function baseActivity(queries, waitingOn) {
    const latest = queries.at(-1);
    if (!latest) return { tone: "idle", text: "" };
    const states = queries.map(query => { const state = stateOf(query), names = helperWait(query, state, waitingOn); return names ? { ...state, tone: "waiting", helpers: names } : state; });
    const last = tone => { for (let index = queries.length - 1; index >= 0; index--) if (states[index].tone === tone) return index; return -1; };
    const working = t("conductorFlow.status.running");
    if (["input", "failed"].includes(states.at(-1).tone)) return { tone: "input", label: t("work.activity.attention"), text: t("work.activity.attention"), query: latest };
    let index = last("running");
    if (index < 0) index = last("waiting");
    if (index >= 0) {
      const query = queries[index], state = states[index];
      if (state.helpers) return { tone: "waiting", label: working, helpers: state.helpers, detail: arrow(state.helpers), text: [working, arrow(state.helpers)].join(" · "), query };
      const step = state.tone === "running" ? activityStep(query.activityEvent) : undefined;
      if (step) return { tone: state.tone, label: working, lead: false, icon: step.icon, kind: step.kind, detail: step.text, text: step.text, full: step.full, query };
      const detail = oneLine(shortAttachments(query.activity || query.detail));
      return { tone: state.tone, label: working, lead: !detail, detail, text: detail || working, query };
    }
    if (states.at(-1).tone === "unknown") return { tone: "idle", text: "" };
    const { files, documents, artifacts } = changedWork(latest);
    const parts = [...(files ? [t("work.outcome.changed"), t("work.outcome.files", files)] : []), ...(documents ? [t("work.outcome.written"), t("work.outcome.documents", documents)] : []),
      ...(artifacts ? [t("work.outcome.made"), t("work.outcome.artifacts", artifacts)] : [])];
    const text = parts.length ? parts.join(" · ") : t("work.outcome.answered");
    return { tone: "idle", text, query: latest };
  }
  // The one line that tells what the owner is doing also says how long it has been at it and what is lined up behind it
  // (Human 2026-11-15, message df340e7d: "담당자가 뭐하고 있는지 볼수 있는 줄이 하나 있잖아 거기를 잘 활용하라고"):
  // "💡 생각 중 · 3분 · 대기 2 · 보조자 1".
  function currentActivity(queries, waitingOn, helperCount) {
    const activity = baseActivity(queries, waitingOn);
    if (!["running", "input", "waiting"].includes(activity.tone)) return activity;
    const started = activity.query?.runStartedAt, seconds = started ? (Date.now() - started) / 1000 : 0;
    const queued = queries.filter(query => query !== activity.query && ["waiting"].includes(stateOf(query).tone) && !waitingOn.get(query.id)?.length).length;
    const elapsed = activity.tone === "running" && seconds >= 1 ? (seconds < 60 ? t("duration.seconds", Math.floor(seconds)) : seconds < 3600 ? t("flow.duration.minutes", Math.floor(seconds / 60)) : t("flow.duration.hours", Math.round(seconds / 360) / 10)) : "";
    const extras = [elapsed, queued ? t("work.activity.queued", queued) : "", helperCount && !activity.helpers ? t("work.activity.helpers", helperCount) : ""].filter(Boolean);
    if (!extras.length) return activity;
    const suffix = extras.join(" · ");
    // "steady" is the line without its passing time: the line is rebuilt and announced only when it changes, while the
    // time is written into the line's existing text (no restarted beat, no announcement every second).
    return { ...activity, extras: suffix, steady: [activity.text, ...extras.map(part => part === elapsed ? "⏱" : part)].filter(Boolean).join(" · "), text: [activity.text, suffix].filter(Boolean).join(" · ") };
  }
  // A finished query's outcome (Human 2026-11-14, messages 99effb0f and a0ea1f29: answered only, changed, changed with
  // its own checks passed, or a separate Verification pass) stays on its line as data-outcome and its words.
  /**
   * The finished query's outcome from the owner's own report and its helpers' receipts and verdicts. Records from before
   * the report keep the plain completed mark; unfinished queries keep their state.
   */
  function queryOutcome(query, state) {
    if (state.tone !== "completed") return state;
    const helpers = query.workers || [], own = query.outcome, reported = helpers.filter(helper => Number.isFinite(helper.changedPaths));
    if (helpers.some(helper => helper.verdict === "pass")) return { ...state, outcome: "verified", label: t("work.outcome.verified") };
    if (!own && !reported.length) return state;
    const files = (own?.changedPaths?.length || 0) + reported.reduce((sum, helper) => sum + helper.changedPaths, 0);
    if (!files) return { ...state, outcome: "answered", label: t("work.outcome.answered") };
    const detail = t("work.outcome.files", files);
    if (own?.checks === "failed") return { ...state, tone: "failed", outcome: "changed", label: t("work.outcome.checksFailed"), detail };
    const checked = own ? own.checks === "passed" : reported.some(helper => helper.changedPaths && helper.checksRun);
    return { ...state, outcome: checked ? "checked" : "changed", label: t(checked ? "work.outcome.checked" : "work.outcome.changed"), detail };
  }
  // The model and reasoning effort an owner or a query ran with, for tooltips, and the provider a model belongs to.
  function modelDetails(item) {
    const effort = item.reasoningEffort;
    const reasoning = ["none", "low", "medium", "high", "xhigh"].includes(effort) ? t("ui." + effort) : effort;
    return t("work.model.details", item.model || t("work.model.unknown"), reasoning || t("work.model.unknown"));
  }
  function providerOf(item) {
    const provider = item.provider || (/^claude-/.test(item.model) ? "claude" : /^(gpt-|codex-)/.test(item.model) ? "codex" : /^gemini-/.test(item.model) ? "antigravity" : "");
    return provider === "agy" ? "antigravity" : provider;
  }
  // How long the helper has worked: until now while it runs, until it finished afterwards.
  function helperDuration(helper, running) {
    const start = time(helper.startedAt), end = running ? Date.now() : time(helper.finishedAt);
    if (!start || !end || end < start) return "";
    // The chat's helper line counts the same way (task-flow.js updateTaskDuration).
    const seconds = (end - start) / 1000;
    return seconds < 60 ? t("duration.seconds", Math.floor(seconds)) : seconds < 3600 ? t("flow.duration.minutes", Math.floor(seconds / 60))
      : t("flow.duration.hours", Math.round(seconds / 360) / 10);
  }
  // A soloist chat's session (live audit L1) is listed with its queries and helpers; the owner window's actions (role,
  // model, stop, cancel, reset, close, "+") act on a conductor chat's owners only.
  const soloist = item => item.sessionRole === "soloist";
  const time = value => new Date(typeof value === "number" ? value * 1000 : value || 0).getTime() || 0;
  const lastQuery = branch => { const query = branch.queries?.at(-1); return query ? Math.max(Number(query.runStartedAt) || 0, time(query.queryAt), time(query.updatedAt)) : 0; };
  const LIVE = ["running", "waiting", "waiting-worker", "needs-human-decision"];
  const atWork = branch => (branch.queries || []).some(query => LIVE.includes(query.status) || (query.workers || []).some(worker => LIVE.includes(worker.status)));
  // Sessions are listed by their fixed number (A01, A02, …), which the Human uses to address them (2026-11-08, message
  // 1082973c); a soloist chat's sessions (S001, …) follow the owners. Sorts `branches` in place for the caller's other lists.
  // A closed owner session leaves the sessions and waits in the closed group to be reopened (Human 2026-11-10, message
  // 79079e3b). Soloist sessions are not the plugin's owners, so the owner set does not pick them: those at work or waiting
  // for the Human always show, then the latest ones up to the same count.
  function visibleSessions(branches, ownerIds, count) {
    const order = value => { const match = /^([AS])(\d+)$/.exec(value || ""); return match ? (match[1] === "A" ? 0 : 1e6) + Number(match[2]) : Infinity; };
    branches.sort((a, b) => order(a.item.sessionNumber) - order(b.item.sessionNumber) || 0);
    const owned = branches.filter(branch => !soloist(branch.item) && !branch.item.sessionClosed && (!ownerIds || ownerIds.includes(branch.item.agentId))).slice(0, count);
    const soloists = branches.filter(branch => soloist(branch.item) && !branch.item.sessionClosed);
    const recent = new Set([...soloists].sort((a, b) => lastQuery(b) - lastQuery(a)).slice(0, count));
    return [...owned, ...soloists.filter(branch => recent.has(branch) || atWork(branch))];
  }
  return { oneLine, lineText, helperWait, arrow, currentActivity, queryOutcome, modelDetails, providerOf, time, helperDuration, soloist, visibleSessions };
};
