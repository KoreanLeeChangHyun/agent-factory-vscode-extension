globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The helper column (single-uiux L; Human 2026-12-04, message 20ec37ed, answer "2": the Orca layout). A soloist chat that
// started helpers shows them beside the conversation, on the right like the owner window: their list above (Orca pattern 1:
// a question, then a failure, then an unread end, then work in progress, then the rest), the selected helper's detail below.
// Every row shows its state by shape and tone with a tip (pattern 2); a helper that ended after the chat showed the column
// and was not selected yet is bold with an unread mark (pattern 8). The width, the selection, the read helpers and each
// detail's scroll are the chat's screen settings (pattern 5). Below 720px the column gives way to one strip above the
// composer whose chips open a helper's detail over the conversation (pattern 10). Helpers come from the host's loops
// (`agents.list` workflows, the plugin snapshot of unit E7), so a reopened chat lists them too (single-uiux #2).
// A refresh redraws only what changed (helper-ux HC, H3): a row whose shown values are the same keeps its node, and the
// detail keeps its node while its helper's record is the same. A detail redrawn for the same helper keeps the place being
// read; only a helper chosen again returns to its saved place (H2).
globalThis.AgentFactoryChat.helperColumn = function (host) {
  "use strict";

  const { state, t, persist, uiLocale, vscode } = host;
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
  let previousKinds, shownKey, overlayChip, countsSignature, stripSignature, appliedWidth, shownTally = tallyOf([]);
  // The rows drawn, by helper key, with what each shows; the detail drawn and the record it shows.
  const rows = new Map();
  let shownDetail;

  // Screen settings, replaced (never changed in place) so the saved state sees each change.
  function settings() {
    const saved = state.helperColumn || {};
    return { width: Number.isFinite(saved.width) ? saved.width : undefined, selected: typeof saved.selected === "string" ? saved.selected : undefined,
      seen: Array.isArray(saved.seen) ? saved.seen.filter(key => typeof key === "string") : [],
      scroll: saved.scroll && typeof saved.scroll === "object" ? saved.scroll : {}, since: typeof saved.since === "string" ? saved.since : undefined,
      known: Number.isSafeInteger(saved.known) && saved.known >= 0 ? saved.known : 0 };
  }
  function update(changes) {
    state.helperColumn = { ...settings(), ...changes };
    persist(false);
  }

  function entries() {
    const references = globalThis.agentFactoryExecutionReferences;
    if (!references || !host.enabled()) return [];
    const current = settings(), seen = new Set(current.seen), since = Date.parse(current.since);
    // This conversation's helpers only (helper-ux HC, L9): a loop this chat started in an earlier conversation stays in its
    // records and that conversation, not in the column of a new one. A loop without a known conversation is kept.
    const conversation = state.conversationId;
    const earlier = flow => typeof conversation === "string" && flow.parentAgentId === state.agentId &&
      typeof flow.parentConversationId === "string" && flow.parentConversationId !== conversation;
    return (state.workflows || []).filter(flow => typeof flow.loopId === "string" && typeof flow.workAgentId === "string" && !earlier(flow)).map(flow => {
      const managed = { kind: "loop", agentId: flow.workAgentId, runId: flow.loopId, action: "start", observedStatus: flow.status,
        ...(typeof flow.workflow?.title === "string" ? { title: flow.workflow.title } : {}) };
      const view = references.managedView(managed, state.childAgents, state.workflows);
      const identity = host.helperIdentity(managed, view);
      const facts = host.chatActivities.helperFacts(managed, view, identity);
      const ended = Date.parse(facts.current?.finishedAt || flow.updatedAt);
      const unread = facts.kind === "done" && !seen.has(facts.rowKey) && Number.isFinite(since) && Number.isFinite(ended) && ended > since;
      const group = facts.kind === "question" ? 0 : facts.kind === "failed" ? 1 : unread ? 2 : facts.running ? 3 : 4;
      // Asking and working helpers by when they were started, ended ones by when they ended: newest first, so the times
      // the rows show read in order (helper-ux HC, L12).
      const at = group === 0 || group === 3 ? Date.parse(flow.dispatchedAt || flow.createdAt) : ended;
      return { key: facts.rowKey, flow, managed, view, identity, facts, unread, group, at: Number.isFinite(at) ? at : 0 };
    }).sort((left, right) => left.group - right.group || right.at - left.at || left.key.localeCompare(right.key));
  }

  // "Question 2 · Failed 1 · Working 4": several helpers in one state are counted together (pattern 1).
  function tallyOf(all) {
    const tally = { question: 0, failed: 0, unread: 0, working: 0 };
    for (const entry of all) {
      if (entry.group === 0) tally.question++;
      else if (entry.group === 1) tally.failed++;
      else if (entry.group === 2) tally.unread++;
      else if (entry.group === 3) tally.working++;
    }
    return tally;
  }
  function countBadges(tally) {
    const tones = { question: "attention", failed: "error", unread: "active", working: "active" };
    return Object.entries(tally).filter(([, count]) => count > 0).map(([kind, count]) => components.badge(t("helper.column.count." + kind, count), { tone: tones[kind] }));
  }

  // One rule for every row (helper-ux HC, L12): a helper at work or asking shows how long so far (the task-flow timer moves
  // it), an ended one when it ended (today as a time, earlier days as a date) with the exact local time in the tip.
  function rowMeta(entry) {
    const { current, running, kind } = entry.facts;
    const asking = kind === "question";
    const start = Date.parse(asking ? entry.flow.pendingDecision?.createdAt || entry.flow.updatedAt : current?.startedAt);
    const finish = Date.parse(current?.finishedAt || (running || asking ? "" : entry.flow.updatedAt));
    if ((running || asking) && Number.isFinite(start)) return { start };
    if (!Number.isFinite(finish)) return undefined;
    const date = new Date(finish), today = new Date().toDateString() === date.toDateString(), format = formats();
    return { text: (today ? format.time : format.day).format(date), tip: t("helper.column.ended", format.full.format(date)) };
  }
  // The same texts as toLocaleTimeString/toLocaleDateString/toLocaleString, with one formatter each per UI language
  // instead of one per row and refresh (they took about half of a refresh's time with 36 helpers).
  let formatCache;
  function formats() {
    const locale = uiLocale();
    if (formatCache?.locale !== locale) formatCache = { locale, time: new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }),
      day: new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric" }),
      full: new Intl.DateTimeFormat(locale, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }) };
    return formatCache;
  }
  function metaNode(meta) {
    if (!meta) return undefined;
    const node = document.createElement("span");
    if (meta.start !== undefined) {
      node.className = "task-flow-progress";
      node.dataset.durationStart = String(meta.start);
      host.chatTaskFlow.updateTaskDuration(node);
      return node;
    }
    node.textContent = meta.text;
    node.title = meta.tip;
    return node;
  }

  // Everything a row shows; a row is drawn again only when this changes.
  function rowView(entry) {
    const { facts, identity } = entry;
    // The helper's name ("보조자 15", "A01-15") tells rows apart; its profile is the same on most rows, so it is in the tip
    // and the detail (helper-ux HC, L11).
    return { kind: facts.kind, state: facts.label, label: identity.name, title: facts.title || facts.name, meta: rowMeta(entry),
      unread: entry.unread, unreadLabel: t("helper.column.unread"), selected: entry.key === shownKey, group: entry.group,
      tip: [facts.name, facts.title, facts.label + (entry.unread ? " · " + t("helper.column.unread") : "")].filter(Boolean).join("\n") };
  }
  function drawRow(key, view) {
    const row = components.listRow({ key, mark: components.stateMark({ kind: view.kind, label: view.state }), label: view.label, title: view.title,
      metaNode: metaNode(view.meta), unread: view.unread, unreadLabel: view.unreadLabel, selected: view.selected, tip: view.tip, lines: 2 });
    // One Tab stop, the selected row; the arrow keys move the selection (helper-ux HC, L14).
    row.tabIndex = view.selected ? 0 : -1;
    row.dataset.helperKey = key;
    row.dataset.group = String(view.group);
    row.addEventListener("click", () => select(key, { read: true }));
    return row;
  }

  function renderList(all) {
    const wanted = all.map(entry => {
      const view = rowView(entry), signature = JSON.stringify(view);
      let drawn = rows.get(entry.key);
      if (drawn?.signature !== signature) {
        drawn = { node: drawRow(entry.key, view), signature };
        rows.set(entry.key, drawn);
      }
      return drawn.node;
    });
    const keep = new Set(wanted);
    for (const [key, drawn] of rows) if (!keep.has(drawn.node)) rows.delete(key);
    for (const node of [...list.children]) if (!keep.has(node)) node.remove();
    // Rows move only where the order changed.
    wanted.forEach((node, index) => { if (list.children[index] !== node) list.insertBefore(node, list.children[index] || null); });
  }

  // What 사용자님 can do next, as the common buttons (helper-ux HC, L17): restart a failed helper (the plugin allows it once
  // per failure, `taskActions.canRestart`), then stop while it works or starts, delete its stored task after it ended —
  // the task row's own actions (task-actions.js). They follow the restart, stop and delete in flight, so they are built
  // each time and kept when the same.
  const restarting = new Map(), RETRY = 15000;
  function detailActions(entry) {
    const flow = host.chatTaskFlow.currentTaskFlows().find(candidate => candidate.loopId === entry.flow.loopId);
    const actions = document.createElement("div");
    actions.className = "helper-detail-actions";
    const { workAgentId, loopId, taskActions } = entry.flow;
    if (taskActions?.canRestart?.allowed === true && entry.facts.phase === "failed" && state.role === "main") {
      const key = workAgentId + "/" + loopId;
      actions.append(components.button({ label: t("helper.restart"), variant: "primary", size: "small", className: "helper-restart",
        disabled: restarting.has(key), ariaLabel: [entry.facts.title, t("helper.restart")].filter(Boolean).join(" · "), onClick: event => {
          if (restarting.has(key)) return;
          restarting.set(key, Date.now());
          event.currentTarget.disabled = true;
          vscode.postMessage({ type: "workflow.restart", workAgentId, loopId });
        } }));
    }
    if (flow?.tasks?.length) {
      const first = flow.tasks[0].taskId || flow.tasks[0].id;
      host.chatTaskFlow.appendTaskAction(actions, flow, flow.tasks.filter(task => (task.taskId || task.id) === first), true);
      actions.querySelector(".task-flow-dismiss")?.setAttribute("data-label", t("flow.dismiss"));
      for (const button of actions.querySelectorAll(".task-flow-stop, .task-flow-dismiss")) button.classList.add(...components.buttonClass(undefined, "small").split(" "));
    }
    // The buttons act on the flow they were built for, so equal markup alone does not keep them.
    return actions.childElementCount ? { node: actions, signature: actions.outerHTML + JSON.stringify([flow, workAgentId, loopId, taskActions]) } : { signature: "" };
  }

  // A helper waiting for 사용자님's answer is answered here (helper-ux HC, L4): the loop's open question and its hash, sent
  // as `workflow.answer` the way the host checks it against the plugin snapshot. The box is kept per question, so a
  // refresh keeps what is being written and its focus.
  const answers = new Map();
  function answerBox(entry) {
    const decision = entry.flow.pendingDecision;
    if (entry.facts.kind !== "question" || state.role !== "main" || typeof decision?.id !== "string" || typeof decision.questionHash !== "string") return undefined;
    const key = entry.flow.loopId + "/" + decision.id;
    let box = answers.get(key);
    if (box) return box;
    const form = document.createElement("form");
    form.className = "helper-answer";
    const field = document.createElement("textarea");
    field.className = "helper-answer-field";
    field.rows = 3;
    field.setAttribute("aria-label", t("helper.answer.label", entry.facts.title || entry.facts.name));
    const send = components.button({ label: t("helper.answer.send"), variant: "primary", size: "small", type: "submit", className: "helper-answer-send" });
    const ready = () => { send.disabled = box.sent || !field.value.trim(); };
    form.append(field, send);
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (box.sent || !field.value.trim()) return;
      box.sent = true;
      box.sentAt = Date.now();
      field.readOnly = true;
      ready();
      vscode.postMessage({ type: "workflow.answer", workAgentId: entry.flow.workAgentId, loopId: entry.flow.loopId, decisionId: decision.id,
        questionHash: decision.questionHash, answer: field.value });
    });
    // Ctrl/Cmd+Enter sends, as in the composer; Enter alone starts a new line.
    field.addEventListener("keydown", event => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); form.requestSubmit(); } });
    field.addEventListener("input", () => ready());
    box = { key, node: form, sent: false };
    ready();
    answers.set(key, box);
    return box;
  }
  // A sent answer frees its box once the helper no longer asks that question; a failure (the host's notice) frees it after
  // a while so it can be sent again.
  function settleAnswers(all) {
    const open = new Set(all.filter(entry => entry.facts.kind === "question" && entry.flow.pendingDecision?.id).map(entry => entry.flow.loopId + "/" + entry.flow.pendingDecision.id));
    for (const [key, box] of answers) {
      if (!open.has(key)) answers.delete(key);
      else if (box.sent && Date.now() - box.sentAt > RETRY) { box.sent = false; box.node.querySelector("textarea").readOnly = false; box.node.querySelector("button").disabled = false; }
    }
    for (const [key, at] of restarting) {
      if (Date.now() - at > RETRY || !all.some(entry => entry.flow.workAgentId + "/" + entry.flow.loopId === key && entry.facts.phase === "failed")) restarting.delete(key);
    }
  }

  // The result in short (helper-ux HC, L10): how many files the helper changed and whether it ran checks, from its bound
  // receipt (`card.receipt`, helper-ux HP); the files and its own words on the checks are their tips.
  function receiptLine(entry) {
    const receipt = entry.view.details?.current?.card?.receipt;
    if (entry.facts.phase === "started" || !receipt || typeof receipt !== "object") return undefined;
    const line = document.createElement("div");
    line.className = "helper-receipt";
    const files = Array.isArray(receipt.changedPaths) ? receipt.changedPaths.filter(path => typeof path === "string") : [];
    const part = (text, tip) => { const node = document.createElement("span"); node.textContent = text; if (tip) node.title = tip; return node; };
    line.append(part(files.length ? t("helper.receipt.files", files.length) : t("helper.receipt.nofiles"), files.join("\n")));
    if (typeof receipt.checksRun === "boolean") {
      const separator = part("·");
      separator.className = "helper-detail-separator";
      line.append(separator, part(receipt.checksRun ? t("helper.receipt.checks") : t("helper.receipt.nochecks"), typeof receipt.checks === "string" ? receipt.checks : ""));
    }
    return line;
  }

  // Puts the answer box under the question, keeping the focus and selection of what is being written.
  function placeAnswer(panel, box) {
    const field = box.node.querySelector("textarea"), focused = document.activeElement === field;
    const [start, end] = [field.selectionStart, field.selectionEnd];
    const result = panel.querySelector(".helper-result");
    if (result) result.after(box.node); else panel.append(box.node);
    if (focused) { field.focus({ preventScroll: true }); field.setSelectionRange(start, end); }
  }

  function renderDetail(entry) {
    // The detail is drawn from the helper's record alone, so the same record draws the same detail.
    const signature = JSON.stringify([entry.managed, entry.view, entry.identity, uiLocale()]);
    const actions = detailActions(entry), answer = answerBox(entry), same = shownDetail?.key === entry.key;
    if (same && shownDetail.signature === signature) {
      if (shownDetail.actions.signature !== actions.signature) {
        shownDetail.actions.node?.remove();
        if (actions.node) shownDetail.panel.append(actions.node);
        shownDetail.actions = actions;
      }
      if (shownDetail.answer !== answer) {
        shownDetail.answer?.node.remove();
        if (answer) placeAnswer(shownDetail.panel, answer);
        shownDetail.answer = answer;
      }
      return;
    }
    // The place being read stays when the same helper is drawn again; another helper opens where it was left.
    const top = same ? detail.scrollTop : Number(settings().scroll[entry.key]) || 0;
    const panel = document.createElement("article");
    panel.className = "helper-detail-panel";
    host.chatActivities.renderHelperDetail(panel, entry.managed, entry.view, entry.identity);
    // Its documents and sessions as the common small buttons, so they read as actions (helper-ux HC, L17).
    for (const link of panel.querySelectorAll(".helper-link")) link.className = components.buttonClass(undefined, "small") + " helper-detail-link";
    const receipt = receiptLine(entry);
    if (receipt) panel.querySelector(".helper-result")?.after(receipt);
    if (actions.node) panel.append(actions.node);
    panel.setAttribute("aria-label", [entry.facts.name, entry.facts.title].filter(Boolean).join(" · "));
    const writing = answer && answer.node.contains(document.activeElement);
    detail.replaceChildren(panel);
    if (answer) placeAnswer(panel, answer);
    if (writing && document.activeElement !== answer.node.querySelector("textarea")) answer.node.querySelector("textarea").focus({ preventScroll: true });
    detail.scrollTop = top;
    shownDetail = { key: entry.key, signature, panel, actions, answer };
  }

  // Narrow: chips for the helpers that need 사용자님 (a question, a failure, an unread end; several of one kind as a count)
  // and one count of the helpers at work; each opens the detail over the conversation (pattern 10).
  function renderStrip(all) {
    // Each chip's text, tip and the helpers it opens; the strip is drawn again only when one of them changes.
    const signature = JSON.stringify([uiLocale(), ...all.map(entry => [entry.key, entry.group, entry.facts.kind, entry.facts.label, entry.facts.name, entry.facts.title])]);
    if (signature === stripSignature) return;
    stripSignature = signature;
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
    // A chat that had helpers keeps their column, loading, until the first list arrives (helper-ux HC, L19): the list is
    // read by the host after the chat opens, and the conversation should not narrow under the reader when it comes.
    const known = Number(settings().known) || 0;
    const loading = !all.length && state.workUnitsKnown !== true && known > 0 && host.enabled();
    if (state.workUnitsKnown === true && known !== all.length) update({ known: all.length });
    const shown = all.length > 0 || loading;
    shell.dataset.helperColumn = String(shown);
    column.hidden = !shown;
    strip.hidden = !shown;
    if (!shown) {
      closeOverlay(false); detail.replaceChildren(); list.replaceChildren(); strip.replaceChildren(); counts.replaceChildren();
      rows.clear(); shownDetail = countsSignature = stripSignature = appliedWidth = undefined; shownTally = tallyOf([]);
      return;
    }
    if (loading) {
      strip.hidden = true;
      counts.replaceChildren(); detail.replaceChildren(); strip.replaceChildren(); rows.clear();
      shownDetail = countsSignature = stripSignature = undefined;
      if (!list.querySelector(".helper-column-loading")) list.replaceChildren(globalThis.AgentFactoryLoading.skeleton(t("helper.column.loading"), Math.min(known, 6), "helper-column-loading"));
      applyWidth(false);
      return;
    }
    list.querySelector(".helper-column-loading")?.remove();
    const current = settings();
    // The column starts its unread count when it is first shown: what ended before was not missed.
    if (!current.since) update({ since: new Date().toISOString() });
    announceChanges(all);
    const selected = all.find(entry => entry.key === current.selected);
    const entry = selected || all[0];
    if (shownKey && shownKey !== entry.key) saveScroll();
    shownKey = entry.key;
    // A row drawn again or moved loses focus; the row that had it gets it back.
    const focused = document.activeElement?.closest?.("#helper-column-list .af-list-row")?.dataset.helperKey;
    shownTally = tallyOf(all);
    const tally = JSON.stringify([uiLocale(), shownTally]);
    if (tally !== countsSignature) { countsSignature = tally; counts.replaceChildren(...countBadges(shownTally)); }
    renderList(all);
    const row = focused && rows.get(focused)?.node;
    if (row && document.activeElement !== row) row.focus({ preventScroll: true });
    settleAnswers(all);
    renderDetail(entry);
    renderStrip(all);
    // A helper at work shows how long; the timer stops while the chat is hidden, so a kept row starts it again.
    if (all.some(entry => entry.facts.running || entry.facts.kind === "question")) host.chatTaskFlow.startTaskDurationTimer();
    applyWidth(false);
  }

  function saveScroll() {
    clearTimeout(detail.scrollSaveTimer);
    if (!shownKey) return;
    const scroll = { ...settings().scroll, [shownKey]: detail.scrollTop };
    const keys = Object.keys(scroll);
    for (const key of keys.slice(0, Math.max(0, keys.length - KEPT))) delete scroll[key];
    update({ scroll });
  }

  /** Selects a helper by its row key ("helper:<loop>") or agent ID; `read` clears its unread mark, `reveal` shows its row,
   * `keyboard` keeps focus on its row (the arrow keys) and the narrow overlay as it is. */
  function select(key, options = {}) {
    const all = entries();
    const entry = all.find(candidate => candidate.key === key) || all.find(candidate => candidate.managed.agentId === key);
    if (!entry) return false;
    saveScroll();
    // Only an ended helper's result is read; one chosen while it works is marked again once it ends (pattern 8).
    const read = options.read && entry.facts.kind === "done", seen = settings().seen.filter(item => item !== entry.key);
    update({ selected: entry.key, ...(read ? { seen: [...seen, entry.key].slice(-KEPT) } : {}) });
    render();
    if (narrow() && !options.keyboard) openOverlay(options.overlay || "detail");
    const row = list.querySelector('[data-helper-key="' + CSS.escape(entry.key) + '"]');
    if (options.keyboard) {
      row?.focus();
      row?.scrollIntoView({ block: "nearest" });
      return true;
    }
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
  // A refresh measures the column only when its width changes; a resize always does.
  function applyWidth(always = true) {
    const width = Math.min(widest(), Math.max(MIN_WIDTH, settings().width || DEFAULT_WIDTH));
    if (!always && width === appliedWidth) return;
    appliedWidth = width;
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
    // A listbox whose selection follows focus (helper-ux HC, L14): ↑ ↓ Home End choose the row and show its detail.
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) || !event.target.closest?.(".af-list-row")) return;
    const listed = [...list.querySelectorAll(".af-list-row")], index = listed.indexOf(event.target.closest(".af-list-row"));
    const next = event.key === "Home" ? listed[0] : event.key === "End" ? listed.at(-1) : listed[index + (event.key === "ArrowDown" ? 1 : -1)];
    event.preventDefault();
    if (next && next !== listed[index]) select(next.dataset.helperKey, { read: true, keyboard: true });
  });
  window.addEventListener("resize", () => { if (!narrow()) closeOverlay(false); applyWidth(); });

  /** The helpers for the quick jump (G1): every helper of the chat, drawn in the timeline or not. */
  function jumpEntries() {
    return entries().map(entry => ({ key: entry.key, agentId: entry.managed.agentId, label: [entry.facts.name, entry.facts.title, entry.facts.label].filter(Boolean).join(", ") }));
  }

  /** The column's counts as its header shows them, for the status bar: { question, failed, unread, working }. */
  const countsShown = () => ({ ...shownTally });

  // A reopened chat draws its column (loading) before the host's first list.
  render();

  return { render, select, jumpEntries, closeOverlay, counts: countsShown };
};
