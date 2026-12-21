globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The helper dock (Human 2026-12-05: "클로드 코드 처럼 인터뷰 위치에 있는게 맞을거 같음"; it replaces the right-hand helper column
// of single-uiux L). A soloist chat that started helpers shows them directly above the composer, where the interview dock is,
// at every width: one bounded box whose list scrolls (Orca pattern 1: a question, then a failure, then an unread end, then
// work in progress, then the rest). Choosing a row shows that helper's detail in the same box in place of the list; the back
// button or Esc returns to the list and to that row. Every row shows its state by shape and tone with a tip (pattern 2); a
// helper that ended after the chat first showed its helpers and was not opened yet is bold with an unread mark (pattern 8).
// The selection, the read helpers and each detail's scroll are the chat's screen settings (pattern 5). Helpers come from the
// host's loops (`agents.list` workflows, the plugin snapshot of unit E7), so a reopened chat lists them too (single-uiux #2).
// A refresh redraws only what changed (helper-ux HC, H3): a row whose shown values are the same keeps its node, and the
// detail keeps its node while its helper's record is the same. A detail redrawn for the same helper keeps the place being
// read; only a helper chosen again returns to its saved place (H2).
globalThis.AgentFactoryChat.helperDock = function (host) {
  "use strict";

  const { state, t, persist, uiLocale, vscode } = host;
  const components = globalThis.AgentFactoryComponents;
  const dock = document.getElementById("helper-dock");
  const counts = document.getElementById("helper-dock-counts");
  const list = document.getElementById("helper-dock-list");
  const detail = document.getElementById("helper-dock-detail");
  const backButton = document.getElementById("helper-dock-back");
  // The composer button that opens and closes the dock (Human 2026-12-05, message 7b1af38f); closed stays per chat.
  const toggleButton = document.getElementById("helper-dock-button");
  const toggleCount = document.getElementById("helper-dock-button-count");
  const KEPT = 300;
  // An owner's helper worktree: Merge and Discard, and each file's accept and revert (helper-workspace.js, design 29.6).
  const workspaceReview = globalThis.AgentFactoryHelperWorkspace?.({ vscode, t, render: () => render() });
  // What a helper waits on 사용자님 for: its approval, plan and question cards in its detail (pending-requests.js, design 26.6).
  const requests = globalThis.AgentFactoryHelperRequests?.({ t, permissions: () => host.chatPermissions, markdown: host.markdown, helperName: agentId => nameOf(agentId) });
  // "list" or "detail": what the dock shows; a reopened chat starts at the list.
  let view = "list";
  let previousKinds, shownKey, countsSignature, shownTally = tallyOf([]);
  // The rows drawn, by helper key, with what each shows; the detail drawn and the record it shows.
  const rows = new Map();
  let shownDetail;

  // Screen settings, replaced (never changed in place) so the saved state sees each change. They keep the state key of the
  // helper column they came from; its dragged width is no longer read and drops out with the next change.
  function settings() {
    const saved = state.helperColumn || {};
    return { selected: typeof saved.selected === "string" ? saved.selected : undefined,
      seen: Array.isArray(saved.seen) ? saved.seen.filter(key => typeof key === "string") : [],
      scroll: saved.scroll && typeof saved.scroll === "object" ? saved.scroll : {}, since: typeof saved.since === "string" ? saved.since : undefined,
      known: Number.isSafeInteger(saved.known) && saved.known >= 0 ? saved.known : 0, closed: saved.closed === true };
  }
  function update(changes) {
    state.helperColumn = { ...settings(), ...changes };
    persist(false);
  }

  const rank = entry => entry.group === 3 ? -1 : entry.group;
  function entries() {
    const references = globalThis.agentFactoryExecutionReferences;
    if (!references || !host.enabled()) return [];
    const current = settings(), seen = new Set(current.seen), since = Date.parse(current.since);
    // This conversation's helpers only (helper-ux HC, L9): a loop this chat started in an earlier conversation stays in its
    // records and that conversation, not in the dock of a new one. A loop without a known conversation is kept.
    const conversation = state.conversationId;
    const earlier = flow => typeof conversation === "string" && flow.parentAgentId === state.agentId &&
      typeof flow.parentConversationId === "string" && flow.parentConversationId !== conversation;
    const all = (state.workflows || []).filter(flow => typeof flow.loopId === "string" && typeof flow.workAgentId === "string" && !earlier(flow)).map(flow => {
      const managed = { kind: "loop", agentId: flow.workAgentId, runId: flow.loopId, action: "start", observedStatus: flow.status,
        ...(typeof flow.workflow?.title === "string" ? { title: flow.workflow.title } : {}) };
      const view = references.managedView(managed, state.childAgents, state.workflows);
      const identity = host.helperIdentity(managed, view);
      let facts = host.chatActivities.helperFacts(managed, view, identity);
      // A working helper with an open approval, plan or question waits for 사용자님: its row asks (design 26.6).
      if (facts.running && requests?.count(flow.workAgentId)) facts = { ...facts, kind: "question", attention: true, asking: true, label: t("conductorFlow.phase.input") };
      const ended = Date.parse(facts.current?.finishedAt || flow.updatedAt);
      const unread = facts.kind === "done" && !seen.has(facts.rowKey) && Number.isFinite(since) && Number.isFinite(ended) && ended > since;
      return { key: facts.rowKey, flow, managed, view, identity, facts, unread, ended };
    });
    const retried = retriedBy(all);
    return all.map(entry => {
      const { facts, flow, unread, ended } = entry, retry = retried.get(entry);
      const group = facts.kind === "question" ? 0 : facts.kind === "failed" && !retry ? 1 : unread ? 2 : facts.running ? 3 : 4;
      // Asking and working helpers by when they were started, ended ones by when they ended: newest first, so the times
      // the rows show read in order (helper-ux HC, L12).
      const at = group === 0 || group === 3 ? Date.parse(flow.dispatchedAt || flow.createdAt) : ended;
      return { ...entry, ...(retry ? { retriedBy: retry } : {}), group, at: Number.isFinite(at) ? at : 0 };
    // Working helpers lead the list, then the ones that need the Human (asking, failed, unread), then the rest
    // (사용자님 2026-12-20, a6cb14c4: "실행 중인 보조자는 가장 하단 혹은 가장 상단에").
    }).sort((left, right) => rank(left) - rank(right) || right.at - left.at || left.key.localeCompare(right.key));
  }
  // A failed helper whose task Main gave to another helper of this chat (single chat 2026-12-08, 사용자님's answer "1"):
  // the plugin links them (`retriedBy`, from `loop.py start --retry-of`), never a guess from titles. Its row keeps its
  // failure and says which helper took it over, the latest one; it is not counted as failed (the dock's count and the
  // status bar's "보조자 실패 N명").
  function retriedBy(all) {
    const byLoop = new Map(all.map(entry => [entry.flow.workAgentId + "/" + entry.flow.loopId, entry])), found = new Map();
    for (const entry of all) {
      if (entry.facts.kind !== "failed" || !Array.isArray(entry.flow.retriedBy)) continue;
      const taker = entry.flow.retriedBy.map(link => byLoop.get(link?.workAgentId + "/" + link?.loopId)).filter(other => other && other !== entry).at(-1);
      if (taker) found.set(entry, taker);
    }
    return found;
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

  // One rule for every row and the detail (helper-ux HC, L12; helper screen E): a helper at work or asking shows how long
  // so far (the task-flow timer moves it), an ended one when it ended (today as a time, earlier days as a date) with the
  // exact local time and how long it took in the tip (chat/helpers/row-facts.js timeMeta). The conversation's one time
  // pattern (activity-model.js timeText), as the chat's stamps and notice lines show it.
  const rowFacts = globalThis.AgentFactoryHelperRow;
  function rowMeta(entry, detail) {
    const { current, running, kind } = entry.facts, activityRows = globalThis.agentFactoryActivityRows;
    return rowFacts.timeMeta({ running, asking: kind === "question" && !entry.facts.asking, startedAt: current?.startedAt, askedAt: entry.flow.pendingDecision?.createdAt,
      finishedAt: current?.finishedAt, updatedAt: entry.flow.updatedAt, retriedName: entry.retriedBy?.identity.name, detail },
    { t, timeText: activityRows.timeText, durationText: activityRows.durationText, locale: uiLocale() });
  }
  function metaNode(meta, className) {
    if (!meta) return undefined;
    const node = document.createElement("span");
    if (className) node.classList.add(className);
    if (meta.start !== undefined) {
      node.classList.add("task-flow-progress");
      node.dataset.durationStart = String(meta.start);
      host.chatTaskFlow.updateTaskDuration(node);
      return node;
    }
    node.textContent = meta.text;
    node.title = meta.tip;
    return node;
  }

  // Everything a row shows; a row is drawn again only when this changes. `title` is the list's title, without a lead-in
  // the other rows repeat (helper screen C).
  function rowView(entry, chosen, title) {
    const { facts, identity } = entry;
    // A helper at work says how far its task list is and what it does now (helper screen A); an ended one what it changed
    // (B). Neither is said while it starts or asks.
    const steps = facts.current?.recentActivities || loopRun(entry)?.recentActivities;
    const work = facts.running && !facts.starting && !facts.asking ? rowFacts.workNote({ todos: helperTodos(entry), steps, activity: facts.activity },
      globalThis.agentFactoryActivityRows.headline, t) : undefined;
    const changes = facts.phase === "started" ? undefined : changeOf(entry);
    // The helper's name ("보조자 15", "A01-15") tells rows apart; its profile is the same on most rows, so it is in the tip
    // and the detail (helper-ux HC, L11).
    return { kind: facts.kind, state: facts.label, label: identity.name, title: title || facts.title || facts.name, meta: rowMeta(entry),
      ...(work?.text ? { work: work.text } : {}), ...(changes ? { changes } : {}),
      unread: entry.unread, unreadLabel: t("helper.column.unread"), selected: entry.key === chosen, tabStop: entry.key === shownKey, group: entry.group,
      tip: [facts.name, facts.title, facts.label + (entry.unread ? " · " + t("helper.column.unread") : ""), work?.text || "", changes ? changeLabel(changes) : "",
        entry.retriedBy ? t("helper.column.retried", entry.retriedBy.identity.name) : ""].filter(Boolean).join("\n") };
  }
  // The row's change summary, "파일 3 · +52 −3" (helper screen B): pressing it opens the detail at its changed files, each
  // of which opens the run's diff (design-main-chat 29.3).
  function changeLabel(changes) {
    return [t("helper.row.files", changes.count), changes.measured ? t("helper.change.lines", changes.additions, changes.deletions) : ""].filter(Boolean).join(", ");
  }
  function changeNode(changes) {
    const node = document.createElement("span");
    node.className = "helper-row-changes";
    node.title = [changeLabel(changes), changes.reason ? t("changes.reason." + changes.reason) : "", t("helper.row.changes.open")].filter(Boolean).join("\n");
    node.append(t("helper.row.files", changes.count));
    if (changes.measured) {
      const added = document.createElement("span"), removed = document.createElement("span");
      added.className = "helper-change-added"; added.textContent = "+" + changes.additions;
      removed.className = "helper-change-removed"; removed.textContent = "−" + changes.deletions;
      node.append(" · ", added, " ", removed);
    }
    return node;
  }
  // Compact rows: one line each, the whole title in the tip and the detail. Each row is kept in an item that also holds its
  // quick action (below).
  function drawRow(key, shown) {
    const row = components.listRow({ key, mark: components.stateMark({ kind: shown.kind, label: shown.state }), label: shown.label, title: shown.title,
      note: shown.changes ? changeNode(shown.changes) : shown.work, metaNode: metaNode(shown.meta), unread: shown.unread, unreadLabel: shown.unreadLabel,
      selected: shown.selected, tip: shown.tip });
    // One Tab stop, the chosen row or else the first; the arrow keys move the selection (helper-ux HC, L14), Enter or a
    // click opens it. Only a row 사용자님 chose is marked selected.
    row.tabIndex = shown.tabStop ? 0 : -1;
    row.dataset.helperKey = key;
    row.dataset.group = String(shown.group);
    row.addEventListener("click", event => select(key, { read: true, ...(event.target.closest?.(".helper-row-changes") ? { at: "changes" } : {}) }));
    const item = document.createElement("div");
    item.className = "helper-dock-item";
    item.setAttribute("role", "none");
    item.append(row);
    return { node: item, row };
  }

  // The row's quick action (helper UI 2026-12-06): pointing at a row or focusing it shows one small icon button at its
  // end for what its state asks next — stop one at work (the task's own stop, task-actions.js, with its pending state),
  // answer a question (its detail with the answer box focused), restart a failure the plugin allows, or show an ended
  // one's result. Tab reaches the focused row's button, as in the work tree; it is named for the helper and the action.
  // Its glyphs (stop, answer, restart, result) are the shared icon set's actions (static/js/icon-set.js).
  const quickIcon = kind => globalThis.AgentFactoryIcons.action(kind);
  function quickAction(entry, tabStop) {
    const { facts, flow } = entry, name = [facts.name, facts.title].filter(Boolean).join(" · ");
    const quick = (kind, onClick, disabled) => components.iconButton({ icon: quickIcon(kind), ariaLabel: t("helper.quick." + kind, name),
      className: "helper-quick", dataset: { quick: kind }, disabled, onClick: event => { event.stopPropagation(); onClick(event); } });
    let button;
    if (facts.asking) button = quick("answer", () => select(entry.key, { read: true, request: "" }));
    else if (state.role === "main" && facts.running) {
      const flows = host.chatTaskFlow.currentTaskFlows().find(candidate => candidate.loopId === flow.loopId);
      if (flows?.tasks?.length) {
        const first = flows.tasks[0].taskId || flows.tasks[0].id, holder = document.createElement("span");
        host.chatTaskFlow.appendTaskAction(holder, flows, flows.tasks.filter(task => (task.taskId || task.id) === first), true);
        button = holder.querySelector(".task-flow-stop");
        if (button) {
          button.classList.add("af-icon-button", "helper-quick");
          button.dataset.quick = "stop";
          button.setAttribute("aria-label", t("helper.quick.stop", name) + (button.disabled ? " · " + button.dataset.label : ""));
          button.title = button.getAttribute("aria-label");
        }
      }
    } else if (facts.kind === "question") {
      button = quick("answer", () => { select(entry.key, { read: true }); detail.querySelector(".helper-answer-field")?.focus(); });
    } else if (facts.phase === "failed" && state.role === "main" && flow.taskActions?.canRestart?.allowed === true) {
      const key = flow.workAgentId + "/" + flow.loopId;
      button = quick("restart", event => {
        if (restarting.has(key)) return;
        restarting.set(key, Date.now());
        event.currentTarget.disabled = true;
        vscode.postMessage({ type: "workflow.restart", workAgentId: flow.workAgentId, loopId: flow.loopId });
      }, restarting.has(key));
    } else if (facts.kind === "done" && changeOf(entry)) {
      button = quick("changes", () => select(entry.key, { read: true, at: "changes" }));
    } else if (facts.kind === "done") {
      button = quick("result", () => select(entry.key, { read: true }));
    }
    if (!button) return undefined;
    button.tabIndex = tabStop ? 0 : -1;
    return button;
  }
  // The quick action is built each time (it follows a stop or restart in flight) and replaced only when it changed, keeping
  // its focus.
  function placeQuick(drawn, entry, tabStop) {
    const next = quickAction(entry, tabStop), signature = next ? next.outerHTML : "";
    if (drawn.quickSignature === signature) return;
    const focused = drawn.quick && document.activeElement === drawn.quick;
    drawn.quick?.remove();
    drawn.quick = next;
    drawn.quickSignature = signature;
    if (next) drawn.node.append(next);
    drawn.node.classList.toggle("helper-dock-item--quick", Boolean(next));
    if (focused) (next || drawn.row).focus({ preventScroll: true });
  }

  function renderList(all) {
    const chosen = settings().selected, titles = rowFacts.listTitles(all.map(entry => entry.facts.title || entry.facts.name));
    const wanted = all.map((entry, index) => {
      const shown = rowView(entry, chosen, titles[index]), signature = JSON.stringify(shown);
      let drawn = rows.get(entry.key);
      if (drawn?.signature !== signature) {
        const focused = drawn?.quick && document.activeElement === drawn.quick;
        drawn = { ...drawRow(entry.key, shown), signature };
        rows.set(entry.key, drawn);
        placeQuick(drawn, entry, shown.tabStop);
        if (focused) (drawn.quick || drawn.row).focus({ preventScroll: true });
      } else placeQuick(drawn, entry, shown.tabStop);
      return drawn.node;
    });
    const keep = new Set(wanted);
    for (const [key, drawn] of rows) if (!keep.has(drawn.node)) rows.delete(key);
    for (const node of [...list.children]) if (!keep.has(node)) node.remove();
    // Rows move only where the order changed.
    wanted.forEach((node, index) => { if (list.children[index] !== node) list.insertBefore(node, list.children[index] || null); });
  }

  // What 사용자님 can do next (helper-ux HC, L17), as icon buttons at the end of the detail's state line (helper screen D):
  // restart a failed helper (the plugin allows it once per failure, `taskActions.canRestart`), then stop while it works or
  // starts, delete its stored task after it ended — the task row's own actions (task-actions.js), each named in its tip.
  // They follow the restart, stop and delete in flight, so they are built each time and kept when the same.
  const restarting = new Map(), RETRY = 15000;
  function detailActions(entry) {
    const flow = host.chatTaskFlow.currentTaskFlows().find(candidate => candidate.loopId === entry.flow.loopId);
    const actions = document.createElement("span");
    actions.className = "helper-detail-actions";
    const { workAgentId, loopId, taskActions } = entry.flow;
    if (taskActions?.canRestart?.allowed === true && entry.facts.phase === "failed" && state.role === "main") {
      const key = workAgentId + "/" + loopId;
      actions.append(components.iconButton({ icon: quickIcon("restart"), className: "helper-restart", disabled: restarting.has(key),
        ariaLabel: [entry.facts.title, t("helper.restart")].filter(Boolean).join(" · "), onClick: event => {
          if (restarting.has(key)) return;
          restarting.set(key, Date.now());
          event.currentTarget.disabled = true;
          vscode.postMessage({ type: "workflow.restart", workAgentId, loopId });
        } }));
    }
    if (flow?.tasks?.length) {
      const first = flow.tasks[0].taskId || flow.tasks[0].id;
      host.chatTaskFlow.appendTaskAction(actions, flow, flow.tasks.filter(task => (task.taskId || task.id) === first), true);
      for (const button of actions.querySelectorAll(".task-flow-stop, .task-flow-dismiss")) {
        button.classList.add("af-icon-button");
        if (!button.title || button.title === button.getAttribute("aria-label")) button.title = button.getAttribute("aria-label") || t("flow.dismiss");
      }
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

  // The result's files and checks (helper-ux HC, L10; helper UI 2026-12-06), from its bound receipt (`card.receipt`,
  // helper-ux HP): how many files it changed and whether it ran checks, its own words on the checks, then each file with the
  // lines added and removed; a file opens its changes in a VS Code diff against HEAD. The line counts are the host's reading
  // of the working tree (`helper.changes`), asked once per run; a file the working tree no longer shows changed has none.
  const changeCounts = new Map();
  // "<agentId>/<runId>" → undefined while asked, then { available, paths, files } of the helper run's checkpoint.
  const runChanges = new Map();
  function runKey(current) {
    return typeof current?.agentId === "string" && typeof current?.runId === "string" ? current.agentId + "/" + current.runId : undefined;
  }
  function askRun(key, current) {
    if (runChanges.has(key)) return;
    runChanges.set(key, undefined);
    vscode.postMessage({ type: "changes.request", agentId: current.agentId, runId: current.runId });
  }
  /** An ended helper's change summary for its row (helper screen B), asked once per run; undefined without changes. */
  function changeOf(entry) {
    const current = entry.view.details?.current, key = runKey(current);
    if (!key) return undefined;
    askRun(key, current);
    const receipt = current.card?.receipt;
    const reading = runChanges.get(key), summary = rowFacts.changeSummary(reading, receipt && typeof receipt === "object" ? receipt : undefined);
    // Without the run's checkpoint its lines cannot be counted; the tip says why (design-main-chat 29.3).
    return summary && reading?.code && !summary.exact ? { ...summary, reason: reading.code } : summary;
  }
  function changeLines(counts) {
    return counts && Number.isSafeInteger(counts.added) && Number.isSafeInteger(counts.removed) ? counts : undefined;
  }
  function fillChangeLines(node, counts) {
    const lines = changeLines(counts);
    node.replaceChildren();
    if (!lines) return;
    const added = document.createElement("span"), removed = document.createElement("span");
    added.className = "helper-change-added"; added.textContent = "+" + lines.added;
    removed.className = "helper-change-removed"; removed.textContent = "−" + lines.removed;
    node.append(added, removed);
  }
  // The files are the run's checkpoint files with their lines when it can be read, with the receipt's other files after
  // them, so the detail lists what its row counts (helper screen B).
  function changesBlock(entry) {
    const current = entry.view.details?.current, key = runKey(current), reading = key ? runChanges.get(key) : undefined;
    const receipt = current?.card?.receipt && typeof current.card.receipt === "object" ? current.card.receipt : undefined;
    const checked = reading?.available ? reading.files : [];
    if (entry.facts.phase === "started" || !receipt && !checked.length) return undefined;
    const block = document.createElement("section");
    block.className = "helper-changes";
    block.setAttribute("aria-label", t("helper.changes"));
    const listed = Array.isArray(receipt?.changedPaths) ? receipt.changedPaths.filter(path => typeof path === "string" && path) : [];
    const files = [...new Set([...checked.map(file => file.path), ...listed])];
    receiptLines(block, receipt || {}, files);
    if (!files.length) return withWorkspace(block, entry);
    if (key) askChanges(key, current, files);
    const counts = lineCounts(key);
    const list = document.createElement("ul");
    list.className = "helper-change-list";
    for (const path of files) {
      const item = document.createElement("li");
      const open = document.createElement("button");
      open.type = "button";
      open.className = "helper-change";
      open.dataset.path = path;
      if (key) open.dataset.changeKey = key;
      const slash = path.lastIndexOf("/");
      const name = part(path.slice(slash + 1), "helper-change-name"), folder = part(slash > 0 ? path.slice(0, slash) : "", "helper-change-folder");
      const lines = part("", "helper-change-lines");
      fillChangeLines(lines, counts.get(path));
      open.append(name, folder, lines);
      open.title = path;
      labelChange(open, counts.get(path));
      // The helper run's own before and after when its checkpoint can be read (design-main-chat 29.3); otherwise the
      // working tree's diff as before.
      open.addEventListener("click", () => {
        const run = key && runChanges.get(key);
        if (run?.available && run.paths.has(path)) vscode.postMessage({ type: "changes.open", agentId: current.agentId, runId: current.runId, path });
        else vscode.postMessage({ type: "helper.change.open", path });
      });
      item.append(open, ...(workspaceReview?.fileReview(current, path) ?? []));
      list.append(item);
    }
    block.append(list);
    return withWorkspace(block, entry);
  }
  function withWorkspace(block, entry) {
    const workspace = workspaceReview?.block(entry);
    if (workspace) block.append(workspace);
    return block;
  }
  const part = (text, className) => { const node = document.createElement("span"); node.textContent = text; if (className) node.className = className; return node; };
  // How many files it changed and whether it ran checks, then its own words on the checks.
  function receiptLines(block, receipt, files) {
    const line = document.createElement("div");
    line.className = "helper-receipt";
    line.append(part(files.length ? t("helper.receipt.files", files.length) : t("helper.receipt.nofiles")));
    if (typeof receipt.checksRun === "boolean") line.append(part("·", "helper-detail-separator"), part(t(receipt.checksRun ? "helper.checks.run" : "helper.checks.notRun"), "helper-checks"));
    block.append(line);
    if (typeof receipt.checks === "string" && receipt.checks.trim()) {
      const words = part(receipt.checks.trim(), "helper-checks-reason");
      words.title = receipt.checks.trim();
      block.append(words);
    }
  }
  // The working tree's line counts, and the run's checkpoint that a file click opens when it can (design 29.3).
  function askChanges(key, current, files) {
    if (!changeCounts.has(key)) {
      changeCounts.set(key, undefined);
      vscode.postMessage({ type: "helper.changes.request", key, paths: files.slice(0, 500) });
    }
    askRun(key, current);
  }
  // A file's lines: the run's own (its checkpoint), else the working tree's reading (`helper.changes`).
  function lineCounts(key) {
    const reading = key ? runChanges.get(key) : undefined;
    if (reading?.available) return new Map(reading.files.map(file => [file.path, { added: file.additions, removed: file.deletions }]));
    return new Map((key && changeCounts.get(key) || []).map(file => [file.path, file]));
  }
  function labelChange(button, counts) {
    const lines = changeLines(counts);
    button.setAttribute("aria-label", [t("helper.change.open", button.dataset.path), lines ? t("helper.change.lines", lines.added, lines.removed) : ""].filter(Boolean).join(", "));
  }
  // The loop's work run as the host read it (`todos`, `recentActivities`): the helper's current run may be its agent's
  // summary, which carries neither.
  function loopRun(entry) {
    const workflow = entry.flow.workflow, tasks = Array.isArray(workflow?.tasks) ? workflow.tasks : [];
    return tasks[Math.min(Number.isInteger(workflow?.index) ? workflow.index : 0, Math.max(tasks.length - 1, 0))]?.workRun;
  }
  // The helper's task list: its run's, else its agent's.
  function helperTodos(entry) {
    const current = entry.view.details?.current, run = loopRun(entry);
    if (Array.isArray(current?.todos)) return current.todos;
    if (Array.isArray(run?.todos)) return run.todos;
    const agent = (state.childAgents || []).find(candidate => candidate.agentId === entry.managed.agentId);
    return Array.isArray(agent?.todos) ? agent.todos : [];
  }
  // The helper run's checkpoint reading (`changes.result`), which decides what a file click opens.
  window.addEventListener("message", event => {
    const message = event.data;
    if (message?.type !== "changes.result" || typeof message.agentId !== "string" || typeof message.runId !== "string") return;
    const key = message.agentId + "/" + message.runId;
    if (!runChanges.has(key)) return;
    const files = Array.isArray(message.files) ? message.files.filter(file => file && typeof file.path === "string") : [];
    runChanges.set(key, { available: message.available === true, paths: new Set(files.map(file => file.path)), files,
      ...(["missing", "native", "failed"].includes(message.code) ? { code: message.code } : {}) });
    // The rows' change summaries and an open detail's files take the reading.
    render();
  });
  // The host's line counts fill the open detail's files in place, so the place being read and the focus stay.
  window.addEventListener("message", event => {
    const message = event.data;
    if (message?.type !== "helper.changes" || typeof message.key !== "string" || !Array.isArray(message.files)) return;
    if (!changeCounts.has(message.key)) return;
    const files = message.files.filter(file => file && typeof file.path === "string");
    changeCounts.set(message.key, files);
    const counts = lineCounts(message.key);
    for (const button of detail.querySelectorAll(".helper-change")) {
      if (button.dataset.changeKey !== message.key) continue;
      fillChangeLines(button.querySelector(".helper-change-lines"), counts.get(button.dataset.path));
      labelChange(button, counts.get(button.dataset.path));
    }
  });

  // Puts the answer box under the question, keeping the focus and selection of what is being written.
  function placeAnswer(panel, box) {
    const field = box.node.querySelector("textarea"), focused = document.activeElement === field;
    const [start, end] = [field.selectionStart, field.selectionEnd];
    const result = panel.querySelector(".helper-result");
    if (result) result.after(box.node); else panel.append(box.node);
    if (focused) { field.focus({ preventScroll: true }); field.setSelectionRange(start, end); }
  }

  const usageView = globalThis.AgentFactoryRunUsage;
  // The detail is drawn from the helper's record alone, so the same record draws the same detail.
  function detailSignature(entry, todos, meta) {
    const reading = runChanges.get(runKey(entry.view.details?.current));
    return JSON.stringify([entry.managed, entry.view, entry.identity, uiLocale(), todos, meta, reading ? [reading.available, reading.files] : null,
      workspaceReview?.signature(entry) ?? "", usageView?.key(usageView.helper(state, entry.flow)) ?? "", requests?.key(entry.managed.agentId) ?? ""]);
  }
  // Around its report: its changed files, its tokens and cost under the state line, and its task list.
  function detailBody(panel, entry, todos) {
    const changes = changesBlock(entry);
    if (changes) panel.querySelector(".helper-result")?.after(changes);
    // All its runs' tokens and cost under the state line (design-main-chat 32.4).
    const spent = usageView?.line(usageView.helper(state, entry.flow), t, "helper-usage");
    if (spent) panel.querySelector(".helper-detail-state")?.after(spent);
    // Its open requests lead the detail, right under its state line (design 26.6).
    const asked = entry.facts.running ? requests?.block(entry.managed.agentId) : undefined;
    if (asked) panel.querySelector(".helper-detail-state")?.after(asked);
    // The helper's own task list, as the single chat draws its run's (design-main-chat 29.2).
    if (todos.length) {
      const list = document.createElement("section");
      list.className = "helper-todos";
      globalThis.AgentFactoryTodoList?.render(list, todos, t);
      const result = panel.querySelector(".helper-result");
      if (result) result.before(list); else panel.append(list);
    }
  }
  function renderDetail(entry) {
    const todos = helperTodos(entry), meta = rowMeta(entry, true), signature = detailSignature(entry, todos, meta);
    const actions = detailActions(entry), answer = answerBox(entry), same = shownDetail?.key === entry.key;
    if (same && shownDetail.signature === signature) {
      if (shownDetail.actions.signature !== actions.signature) {
        shownDetail.actions.node?.remove();
        if (actions.node) shownDetail.tools.append(actions.node);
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
    host.chatActivities.renderHelperDetail(panel, entry.managed, entry.view, entry.identity, { time: metaNode(meta, "helper-detail-time") });
    const tools = detailTools(panel);
    detailBody(panel, entry, todos);
    if (actions.node) tools.append(actions.node);
    panel.setAttribute("aria-label", [entry.facts.name, entry.facts.title].filter(Boolean).join(" · "));
    const writing = answer && answer.node.contains(document.activeElement);
    detail.replaceChildren(panel);
    if (answer) placeAnswer(panel, answer);
    if (writing && document.activeElement !== answer.node.querySelector("textarea")) answer.node.querySelector("textarea").focus({ preventScroll: true });
    detail.scrollTop = top;
    shownDetail = { key: entry.key, signature, panel, tools, actions, answer };
  }
  // One row of icon buttons at the end of the state line, beside the state and time (helper screen D): its request, report,
  // log and own chat, then what can be done next. Each is named in its tip and to a screen reader.
  const TOOL_ICONS = { request: "request", report: "report", logs: "logs", chat: "open" };
  function detailTools(panel) {
    const tools = document.createElement("span");
    tools.className = "helper-detail-tools";
    tools.setAttribute("role", "group");
    tools.setAttribute("aria-label", t("helper.detail.tools"));
    for (const link of panel.querySelectorAll(".helper-link")) {
      const label = link.textContent;
      link.className = "af-icon-button helper-detail-tool";
      link.replaceChildren(globalThis.AgentFactoryIcons.action(TOOL_ICONS[link.dataset.link] || "open"));
      link.setAttribute("aria-label", label);
      link.title = label;
      tools.append(link);
    }
    panel.querySelector(".helper-links")?.remove();
    panel.querySelector(".helper-detail-state")?.append(tools);
    return tools;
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
    // A chat that had helpers keeps its dock, loading, until the first list arrives (helper-ux HC, L19): the list is read by
    // the host after the chat opens, and the conversation should not jump under the reader when it comes.
    const known = Number(settings().known) || 0;
    const loading = !all.length && state.workUnitsKnown !== true && known > 0 && host.enabled();
    if (state.workUnitsKnown === true && known !== all.length) update({ known: all.length });
    const shown = all.length > 0 || loading;
    // Without helpers the dock and its button take no room; closed, only the button stays.
    const closed = settings().closed;
    dock.hidden = !shown || closed;
    if (toggleButton) {
      toggleButton.hidden = !shown;
      toggleButton.setAttribute("aria-expanded", String(shown && !closed));
      const count = String(all.length || "");
      if (toggleCount && toggleCount.textContent !== count) toggleCount.textContent = count;
    }
    if (!shown) {
      showView("list");
      detail.replaceChildren(); list.replaceChildren(); counts.replaceChildren();
      rows.clear(); shownDetail = countsSignature = undefined; shownTally = tallyOf([]);
      return;
    }
    if (loading) {
      showView("list");
      counts.replaceChildren(); detail.replaceChildren(); rows.clear();
      shownDetail = countsSignature = undefined;
      if (!list.querySelector(".helper-dock-loading")) list.replaceChildren(globalThis.AgentFactoryLoading.skeleton(t("helper.column.loading"), Math.min(known, 4), "helper-dock-loading"));
      return;
    }
    list.querySelector(".helper-dock-loading")?.remove();
    const current = settings();
    // The dock starts its unread count when it is first shown: what ended before was not missed.
    if (!current.since) update({ since: new Date().toISOString() });
    announceChanges(all);
    const selected = all.find(entry => entry.key === current.selected);
    // A helper whose detail was open and that left the list returns the dock to the list.
    if (view === "detail" && !selected) showView("list");
    const entry = selected || all[0];
    if (shownKey && shownKey !== entry.key) saveScroll();
    shownKey = entry.key;
    // A row drawn again or moved loses focus; the row that had it gets it back.
    const focused = document.activeElement?.closest?.("#helper-dock-list .af-list-row")?.dataset.helperKey;
    shownTally = tallyOf(all);
    const tally = JSON.stringify([uiLocale(), shownTally]);
    if (tally !== countsSignature) { countsSignature = tally; counts.replaceChildren(...countBadges(shownTally)); }
    renderList(all);
    const row = focused && rows.get(focused)?.row;
    if (row && document.activeElement !== row) row.focus({ preventScroll: true });
    settleAnswers(all);
    // The detail is drawn only while it is shown; the list is kept underneath so going back finds it as it was.
    if (view === "detail") renderDetail(entry);
    // A helper at work shows how long; the timer stops while the chat is hidden, so a kept row starts it again.
    if (all.some(entry => entry.facts.running || entry.facts.kind === "question")) host.chatTaskFlow.startTaskDurationTimer();
  }

  // The list or one helper's detail, never both: the list stays drawn (hidden) under the detail.
  function showView(next) {
    if (view === "detail" && next !== "detail") saveScroll();
    view = next;
    dock.dataset.view = next;
    list.hidden = next !== "list";
    detail.hidden = next !== "detail";
    backButton.hidden = next !== "detail";
  }

  function saveScroll() {
    clearTimeout(detail.scrollSaveTimer);
    if (!shownKey || view !== "detail") return;
    const scroll = { ...settings().scroll, [shownKey]: detail.scrollTop };
    const keys = Object.keys(scroll);
    for (const key of keys.slice(0, Math.max(0, keys.length - KEPT))) delete scroll[key];
    update({ scroll });
  }

  /** Selects a helper by its row key ("helper:<loop>") or agent ID and shows its detail in the dock; `read` clears its unread
   * mark. `keyboard` (the arrow keys) only moves the selection and the focus within the list. Every way to a helper (its
   * timeline line, a notice, a VS Code notification, the quick jump) comes here. */
  function select(key, options = {}) {
    const all = entries();
    const entry = all.find(candidate => candidate.key === key) || all.find(candidate => candidate.managed.agentId === key);
    if (!entry) return false;
    if (options.keyboard) {
      update({ selected: entry.key });
      render();
      const row = list.querySelector('[data-helper-key="' + CSS.escape(entry.key) + '"]');
      row?.focus();
      row?.scrollIntoView({ block: "nearest" });
      return true;
    }
    saveScroll();
    // Choosing a helper elsewhere (the timeline, a notice, the quick jump) opens a closed dock.
    if (settings().closed) update({ closed: false });
    // Only an ended helper's result is read; one opened while it works is marked again once it ends (pattern 8).
    const read = options.read && entry.facts.kind === "done", seen = settings().seen.filter(item => item !== entry.key);
    update({ selected: entry.key, ...(read ? { seen: [...seen, entry.key].slice(-KEPT) } : {}) });
    // A detail opened from the list (whose hidden box lost its scroll) or for another helper opens where it was left.
    if (view !== "detail" || shownKey !== entry.key) shownDetail = undefined;
    showView("detail");
    render();
    // A notification or the row's answer action brings up the request it is for ("" for the first one).
    if (options.request !== undefined && requests?.focus(detail, options.request)) return true;
    // From a row's change summary the detail opens at its changed files, the first one focused (helper screen B).
    const changes = options.at === "changes" ? detail.querySelector(".helper-changes") : undefined;
    if (changes) {
      changes.scrollIntoView({ block: "start" });
      (changes.querySelector(".helper-change") || detail).focus({ preventScroll: true });
    } else detail.focus({ preventScroll: true });
    return true;
  }

  /** Back to the list, with the focus on the row whose detail was open. */
  function back() {
    if (view !== "detail") return false;
    showView("list");
    render();
    const row = list.querySelector('[data-helper-key="' + CSS.escape(shownKey || "") + '"]');
    row?.scrollIntoView({ block: "nearest" });
    row?.focus({ preventScroll: true });
    return true;
  }

  detail.addEventListener("scroll", () => {
    clearTimeout(detail.scrollSaveTimer);
    detail.scrollSaveTimer = setTimeout(saveScroll, 200);
  }, { passive: true });
  backButton.addEventListener("click", () => back());
  toggleButton?.addEventListener("click", () => {
    update({ closed: !settings().closed });
    render();
  });
  dock.addEventListener("keydown", event => {
    if (event.key === "Escape" && view === "detail") { event.preventDefault(); event.stopPropagation(); back(); return; }
    // A listbox (helper-ux HC, L14): ↑ ↓ Home End move the selection; Enter or Space (the row is a button) opens it.
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) || !event.target.closest?.(".af-list-row")) return;
    const listed = [...list.querySelectorAll(".af-list-row")], index = listed.indexOf(event.target.closest(".af-list-row"));
    const next = event.key === "Home" ? listed[0] : event.key === "End" ? listed.at(-1) : listed[index + (event.key === "ArrowDown" ? 1 : -1)];
    event.preventDefault();
    if (next && next !== listed[index]) select(next.dataset.helperKey, { keyboard: true });
  });

  /** The helpers for the quick jump (G1): every helper of the chat, drawn in the timeline or not. */
  function jumpEntries() {
    return entries().map(entry => ({ key: entry.key, agentId: entry.managed.agentId, label: [entry.facts.name, entry.facts.title, entry.facts.label].filter(Boolean).join(", ") }));
  }

  /** The dock's counts as its header shows them, for the status bar: { question, failed, unread, working }. */
  const countsShown = () => ({ ...shownTally });

  // A reopened chat draws its dock (loading) before the host's first list.
  showView("list");
  render();

  /** The dock's name of a helper ("보조자 15"), which its requests' cards and questions show. */
  function nameOf(agentId) {
    return entries().find(entry => entry.managed.agentId === agentId)?.identity.name;
  }

  return { render, select, back, jumpEntries, counts: countsShown, nameOf };
};
