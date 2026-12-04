globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The helper column (single-uiux L; Human 2026-12-04, message 20ec37ed, answer "2": the Orca layout). A soloist chat that
// started helpers shows them beside the conversation, on the right like the owner window: their list above (Orca pattern 1:
// a question, then a failure, then an unread end, then work in progress, then the rest), the selected helper's detail below.
// Every row shows its state by shape and tone with a tip (pattern 2); a helper that ended after the chat showed the column
// and was not selected yet is bold with an unread mark (pattern 8). The width, the selection, the read helpers and each
// detail's scroll are the chat's screen settings (pattern 5). Below 720px the column gives way to one strip above the
// composer whose chips open a helper's detail over the conversation (pattern 10). Helpers come from the host's loops
// (`agents.list` workflows, the plugin snapshot of unit E7), so a reopened chat lists them too (single-uiux #2).
globalThis.AgentFactoryChat.helperColumn = function (host) {
  "use strict";

  const { state, t, persist, uiLocale } = host;
  const components = globalThis.AgentFactoryComponents;
  const shell = document.querySelector(".chat-shell");
  const column = document.getElementById("helper-column");
  const counts = document.getElementById("helper-column-counts");
  const list = document.getElementById("helper-column-list");
  const detail = document.getElementById("helper-column-detail");
  const closeButton = document.getElementById("helper-column-close");
  const strip = document.getElementById("helper-strip");
  const NARROW = 720, MIN_WIDTH = 240, DEFAULT_WIDTH = 340, KEPT = 300;
  const narrow = () => window.innerWidth < NARROW;
  let previousKinds, shownKey, overlayChip;

  // Screen settings, replaced (never changed in place) so the saved state sees each change.
  function settings() {
    const saved = state.helperColumn || {};
    return { width: Number.isFinite(saved.width) ? saved.width : undefined, selected: typeof saved.selected === "string" ? saved.selected : undefined,
      seen: Array.isArray(saved.seen) ? saved.seen.filter(key => typeof key === "string") : [],
      scroll: saved.scroll && typeof saved.scroll === "object" ? saved.scroll : {}, since: typeof saved.since === "string" ? saved.since : undefined };
  }
  function update(changes) {
    state.helperColumn = { ...settings(), ...changes };
    persist(false);
  }

  function entries() {
    const references = globalThis.agentFactoryExecutionReferences;
    if (!references || !host.enabled()) return [];
    const current = settings(), seen = new Set(current.seen), since = Date.parse(current.since);
    return (state.workflows || []).filter(flow => typeof flow.loopId === "string" && typeof flow.workAgentId === "string").map(flow => {
      const managed = { kind: "loop", agentId: flow.workAgentId, runId: flow.loopId, action: "start", observedStatus: flow.status,
        ...(typeof flow.workflow?.title === "string" ? { title: flow.workflow.title } : {}) };
      const view = references.managedView(managed, state.childAgents, state.workflows);
      const identity = host.helperIdentity(managed, view);
      const facts = host.chatActivities.helperFacts(managed, view, identity);
      const ended = Date.parse(facts.current?.finishedAt || flow.updatedAt);
      const unread = facts.kind === "done" && !seen.has(facts.rowKey) && Number.isFinite(since) && Number.isFinite(ended) && ended > since;
      const group = facts.kind === "question" ? 0 : facts.kind === "failed" ? 1 : unread ? 2 : facts.running ? 3 : 4;
      return { key: facts.rowKey, flow, managed, view, identity, facts, unread, group, at: String(flow.dispatchedAt || flow.createdAt || "") };
    }).sort((left, right) => left.group - right.group || right.at.localeCompare(left.at) || left.key.localeCompare(right.key));
  }

  // "Question 2 · Failed 1 · Working 4": several helpers in one state are counted together (pattern 1).
  function countBadges(all) {
    const tally = { question: 0, failed: 0, unread: 0, working: 0 };
    for (const entry of all) {
      if (entry.group === 0) tally.question++;
      else if (entry.group === 1) tally.failed++;
      else if (entry.group === 2) tally.unread++;
      else if (entry.group === 3) tally.working++;
    }
    const tones = { question: "attention", failed: "error", unread: "active", working: "active" };
    return Object.entries(tally).filter(([, count]) => count > 0).map(([kind, count]) => components.badge(t("helper.column.count." + kind, count), { tone: tones[kind] }));
  }

  // Working: how long; ended: when (today as a time, earlier days as a date), the exact time in the tip.
  function rowMeta(entry) {
    const { current, running } = entry.facts;
    const start = Date.parse(current?.startedAt), finish = Date.parse(current?.finishedAt || (running ? "" : entry.flow.updatedAt));
    const node = document.createElement("span");
    if (running && Number.isFinite(start)) {
      node.className = "task-flow-progress";
      node.dataset.durationStart = String(start);
      host.chatTaskFlow.updateTaskDuration(node);
      host.chatTaskFlow.startTaskDurationTimer();
      return node;
    }
    if (!Number.isFinite(finish)) return undefined;
    const date = new Date(finish), today = new Date().toDateString() === date.toDateString();
    node.textContent = today ? date.toLocaleTimeString(uiLocale(), { hour: "2-digit", minute: "2-digit" }) : date.toLocaleDateString(uiLocale(), { month: "numeric", day: "numeric" });
    node.title = t("helper.column.ended", date.toLocaleString(uiLocale()));
    return node;
  }

  function renderList(all) {
    list.replaceChildren();
    for (const entry of all) {
      const { facts, identity } = entry;
      const row = components.listRow({ key: entry.key, mark: components.stateMark({ kind: facts.kind, label: facts.label }), label: identity.kind || identity.name,
        title: facts.title || facts.name, metaNode: rowMeta(entry), unread: entry.unread, unreadLabel: t("helper.column.unread"), selected: entry.key === shownKey,
        tip: [facts.name, facts.title, facts.label + (entry.unread ? " · " + t("helper.column.unread") : "")].filter(Boolean).join("\n") });
      row.dataset.helperKey = entry.key;
      row.dataset.group = String(entry.group);
      row.addEventListener("click", () => select(entry.key, { read: true }));
      list.append(row);
    }
  }

  function renderDetail(entry) {
    detail.replaceChildren();
    const panel = document.createElement("article");
    panel.className = "helper-detail-panel";
    host.chatActivities.renderHelperDetail(panel, entry.managed, entry.view, entry.identity);
    // Stop while it works or starts, delete its stored task after it ended: the task row's own actions (task-actions.js).
    const flow = host.chatTaskFlow.currentTaskFlows().find(candidate => candidate.loopId === entry.flow.loopId);
    if (flow?.tasks?.length) {
      const first = flow.tasks[0].taskId || flow.tasks[0].id;
      const actions = document.createElement("div");
      actions.className = "helper-detail-actions";
      host.chatTaskFlow.appendTaskAction(actions, flow, flow.tasks.filter(task => (task.taskId || task.id) === first), true);
      actions.querySelector(".task-flow-dismiss")?.setAttribute("data-label", t("flow.dismiss"));
      if (actions.childElementCount) panel.append(actions);
    }
    panel.setAttribute("aria-label", [entry.facts.name, entry.facts.title].filter(Boolean).join(" · "));
    detail.append(panel);
    detail.scrollTop = Number(settings().scroll[entry.key]) || 0;
  }

  // Narrow: chips for the helpers that need 사용자님 (a question, a failure, an unread end; several of one kind as a count)
  // and one count of the helpers at work; each opens the detail over the conversation (pattern 10).
  function renderStrip(all) {
    strip.replaceChildren();
    // The strip redraws while a chip's overlay is open; the chip's kind finds it again to give focus back.
    const chip = (kind, mark, label, tip, onPress, count) => {
      const button = components.chip({ mark, label, tip, count, onPress: () => { overlayChip = kind; onPress(); } });
      button.dataset.chip = kind;
      strip.append(button);
      return button;
    };
    for (const [group, kind] of [[0, "question"], [1, "failed"], [2, "unread"]]) {
      const members = all.filter(entry => entry.group === group);
      if (!members.length) continue;
      const first = members[0];
      const text = members.length === 1 ? first.facts.title || first.facts.name : t("helper.column.count." + kind, members.length);
      chip(kind, components.stateMark({ kind: first.facts.kind, label: first.facts.label }), text, members.map(entry => entry.facts.name + " · " + entry.facts.title).join("\n"),
        () => select(first.key, { read: true, overlay: members.length === 1 ? "detail" : "list" }), members.length > 1).dataset.helperKey = first.key;
    }
    const working = all.filter(entry => entry.group === 3);
    if (working.length) chip("working", components.stateMark({ kind: "working", label: t("ui.in.progress") }), t("helper.column.count.working", working.length),
      working.map(entry => entry.facts.name + " · " + entry.facts.title).join("\n"), () => select(working[0].key, { overlay: "list" }), true);
    const rest = all.length - all.filter(entry => entry.group <= 3).length;
    if (rest) chip("done", components.stateMark({ kind: "done", label: t("ui.completed") }), t("helper.column.count.done", rest), t("helper.column.title"),
      () => select(all.find(entry => entry.group === 4).key, { overlay: "list" }), true);
  }

  // A helper changing to a question, a failure or an end is said once in the conversation, with a way to it (pattern 3).
  function announceChanges(all) {
    const kinds = new Map(all.map(entry => [entry.key, entry.facts.kind]));
    if (previousKinds) for (const entry of all) {
      const before = previousKinds.get(entry.key), kind = entry.facts.kind;
      if (!before || before === kind || !["question", "failed", "done"].includes(kind)) continue;
      host.appendNotice(kind === "failed" ? "warning" : "info", t("helper.notice." + kind, entry.facts.name, entry.facts.title || entry.facts.name), undefined,
        { key: entry.key, agentId: entry.managed.agentId });
    }
    previousKinds = kinds;
  }

  function render() {
    const all = entries();
    const shown = all.length > 0;
    shell.dataset.helperColumn = String(shown);
    column.hidden = !shown;
    strip.hidden = !shown;
    if (!shown) { closeOverlay(false); detail.replaceChildren(); list.replaceChildren(); strip.replaceChildren(); return; }
    const current = settings();
    // The column starts its unread count when it is first shown: what ended before was not missed.
    if (!current.since) update({ since: new Date().toISOString() });
    announceChanges(all);
    const selected = all.find(entry => entry.key === current.selected);
    const entry = selected || all[0];
    if (shownKey && shownKey !== entry.key) saveScroll();
    shownKey = entry.key;
    // A refresh redraws the rows; the row that had focus keeps it.
    const focused = document.activeElement?.closest?.("#helper-column-list .af-list-row")?.dataset.helperKey;
    counts.replaceChildren(...countBadges(all));
    renderList(all);
    if (focused) list.querySelector('[data-helper-key="' + CSS.escape(focused) + '"]')?.focus({ preventScroll: true });
    renderDetail(entry);
    renderStrip(all);
    applyWidth();
  }

  function saveScroll() {
    if (!shownKey) return;
    const scroll = { ...settings().scroll, [shownKey]: detail.scrollTop };
    const keys = Object.keys(scroll);
    for (const key of keys.slice(0, Math.max(0, keys.length - KEPT))) delete scroll[key];
    update({ scroll });
  }

  /** Selects a helper by its row key ("helper:<loop>") or agent ID; `read` clears its unread mark, `reveal` shows its row. */
  function select(key, options = {}) {
    const all = entries();
    const entry = all.find(candidate => candidate.key === key) || all.find(candidate => candidate.managed.agentId === key);
    if (!entry) return false;
    saveScroll();
    // Only an ended helper's result is read; one chosen while it works is marked again once it ends (pattern 8).
    const read = options.read && entry.facts.kind === "done", seen = settings().seen.filter(item => item !== entry.key);
    update({ selected: entry.key, ...(read ? { seen: [...seen, entry.key].slice(-KEPT) } : {}) });
    render();
    if (narrow()) openOverlay(options.overlay || "detail");
    const row = list.querySelector('[data-helper-key="' + CSS.escape(entry.key) + '"]');
    if (options.reveal && row) {
      row.scrollIntoView({ block: "nearest" });
      if (!narrow()) row.focus({ preventScroll: true });
      row.classList.add("request-revealed");
      setTimeout(() => row.classList.remove("request-revealed"), 2400);
    }
    if (narrow()) (closeButton.hidden ? detail : closeButton).focus({ preventScroll: true });
    return true;
  }

  function openOverlay(mode) {
    column.dataset.overlay = mode;
    closeButton.hidden = false;
  }
  function closeOverlay(restoreFocus = true) {
    if (!column.dataset.overlay) return;
    delete column.dataset.overlay;
    closeButton.hidden = true;
    if (restoreFocus) (strip.querySelector('[data-chip="' + overlayChip + '"]') || strip.querySelector(".af-chip"))?.focus();
    overlayChip = undefined;
  }

  // The width 사용자님 dragged, kept with the chat; at most 60% of the window so the conversation keeps its room.
  const widest = () => Math.max(MIN_WIDTH, Math.floor(window.innerWidth * 0.6));
  function applyWidth() {
    const width = Math.min(widest(), Math.max(MIN_WIDTH, settings().width || DEFAULT_WIDTH));
    shell.style.setProperty("--af-helper-column-width", width + "px");
    splitter.refresh();
  }
  const splitter = components.splitter({ label: t("helper.column.resize"), min: MIN_WIDTH, max: widest, edge: "start",
    width: () => column.getBoundingClientRect().width || settings().width || DEFAULT_WIDTH,
    onChange: (width, done) => {
      shell.style.setProperty("--af-helper-column-width", width + "px");
      if (done) update({ width });
    } });
  column.append(splitter);

  detail.addEventListener("scroll", () => {
    clearTimeout(detail.scrollSaveTimer);
    detail.scrollSaveTimer = setTimeout(saveScroll, 200);
  }, { passive: true });
  closeButton.addEventListener("click", () => closeOverlay());
  column.addEventListener("keydown", event => {
    if (event.key === "Escape" && column.dataset.overlay) { event.preventDefault(); event.stopPropagation(); closeOverlay(); return; }
    if (!["ArrowDown", "ArrowUp"].includes(event.key) || !event.target.closest?.(".af-list-row")) return;
    const rows = [...list.querySelectorAll(".af-list-row")], index = rows.indexOf(event.target.closest(".af-list-row"));
    const next = rows[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (next) { event.preventDefault(); next.focus(); }
  });
  window.addEventListener("resize", () => { if (!narrow()) closeOverlay(false); applyWidth(); });

  /** The helpers for the quick jump (G1): every helper of the chat, drawn in the timeline or not. */
  function jumpEntries() {
    return entries().map(entry => ({ key: entry.key, agentId: entry.managed.agentId, label: [entry.facts.name, entry.facts.title, entry.facts.label].filter(Boolean).join(", ") }));
  }

  return { render, select, jumpEntries, closeOverlay };
};
