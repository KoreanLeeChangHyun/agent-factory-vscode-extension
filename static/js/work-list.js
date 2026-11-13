/* Work tab: each conductor session with only the Human's own queries (Human request 2026-11-08, message 065af401),
   drawn in the work tree's design: tree guides, state colours, conductor and model labels, row motion (Human,
   2026-11-08, message c235c0e3). Performers, attempts, run documents, the pending queue, session labels, rooms and
   row menus stay removed; the per-session query count stays. */
globalThis.AgentFactoryWorkList = function (host) {
  "use strict";
  const { t, stateOf, isFolded, toggleGroup, vscode } = host;
  const node = (tag, text, className) => { const el = document.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; };
  const root = node("div", "", "flow-graph work-list work-tree work-queries"); root.setAttribute("role", "tree"); root.setAttribute("aria-label", t("work.sessionTree"));
  const empty = node("p", t("work.noQueries"), "work-tree-empty"); empty.setAttribute("role", "status");
  const rows = new Map(); let focusedKey;
  const svg = (d, className) => {
    const mark = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS(mark.namespaceURI, "path");
    if (className) mark.setAttribute("class", className);
    mark.setAttribute("viewBox", "0 0 16 16"); mark.setAttribute("aria-hidden", "true"); mark.setAttribute("focusable", "false");
    path.setAttribute("d", d); path.setAttribute("fill", "none"); path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "1.5"); mark.append(path);
    return mark;
  };
  function foldButton(folded, toggle, name) {
    const fold = node("button", "", "work-fold"); fold.type = "button"; fold.addEventListener("click", toggle);
    fold.append(svg(folded ? "M6 3l5 5-5 5" : "M3 6l5 5 5-5"));
    fold.dataset.folded = String(folded); fold.setAttribute("aria-expanded", String(!folded));
    fold.setAttribute("aria-label", t(folded ? "conductorFlow.unfold" : "conductorFlow.fold", name)); return fold;
  }
  const shapes = { completed: "M3 8l3 3 7-7", failed: "M8 3v6m0 2v2", input: "M5 5a3 3 0 116 0c0 2-3 2-3 4m0 2v1", running: "M8 2a6 6 0 11-6 6", waiting: "M8 2a6 6 0 110 12A6 6 0 018 2m0 3v3h3", cancelled: "M4 4l8 8m0-8l-8 8", unknown: "M4 8h8" };
  const stateMark = (state, text) => { const mark = svg(shapes[state.tone] || shapes.unknown, "work-state-symbol work-state-svg"); return text ? [mark, " " + text] : [mark]; };
  // Rows animate only on real events: first appearance (staggered) and a recorded state change.
  const settle = event => { const el = event.currentTarget; if (event.target !== el) return;
    if (event.animationName === "work-row-enter") { delete el.dataset.enter; el.style.removeProperty("--work-enter-index"); }
    if (event.animationName === "work-row-changed") delete el.dataset.changed; };
  const enter = (el, index) => { el.dataset.enter = ""; el.style.setProperty("--work-enter-index", String(Math.min(index, 10))); el.addEventListener("animationend", settle); };
  const changed = (el, label) => {
    if (el._stateLabel && el._stateLabel !== label) { delete el.dataset.enter; delete el.dataset.changed; void el.offsetWidth; el.dataset.changed = ""; }
    el._stateLabel = label;
  };
  function conductorName(item) {
    const identity = item.sessionId || item.identity || item.agentId || item.id;
    const savedName = item.displayName || item.chatTitle || item.title;
    const defaultName = !savedName || ["Main Agent", "Conductor", "지휘자", identity, item.agentId].includes(savedName);
    return defaultName ? t("conductorFlow.conductorName") : savedName;
  }
  function modelDetails(item) {
    const effort = item.reasoningEffort;
    const reasoning = ["none", "low", "medium", "high", "xhigh"].includes(effort) ? t("ui." + effort) : effort;
    return t("work.model.details", item.model || t("work.model.unknown"), reasoning || t("work.model.unknown"));
  }
  function modelLabel(item) {
    const value = item.model ? item.modelLabel || item.model : "-";
    const label = node("span", t("work.model.latest", value), "work-run-model"); label.title = modelDetails(item);
    const provider = item.provider || (/^claude-/.test(item.model) ? "claude" : /^(gpt-|codex-)/.test(item.model) ? "codex" : /^gemini-/.test(item.model) ? "antigravity" : "");
    if (item.model && provider) label.dataset.provider = provider === "agy" ? "antigravity" : provider;
    if (!item.model) label.dataset.unrecorded = "true";
    return label;
  }
  // Context is drawn the same way for an owner and its helpers (Human 2026-11-11, proposal "담당자 컨텍스트·보조자 표시
  // 통일"), and the same way as the chat status bar's context meter (chat.js renderRemainingMeter): the share of the window
  // still left, green, yellow below 30% left and red below 10% left (Human 2026-11-11, message 98d8b478). Unrecorded: "—".
  const tokens = value => value >= 1e6 ? (Math.round(value / 1e5) / 10) + "M" : value >= 1e3 ? Math.round(value / 1e3) + "K" : String(value);
  function contextMeter(context, compact) {
    const meter = node("span", "", "work-context" + (compact ? " work-context-compact" : ""));
    if (!context) { meter.append(node("span", "—", "work-context-value")); meter.dataset.unrecorded = "true"; meter.title = t("work.context.unknown"); return meter; }
    const left = Math.max(0, Math.min(100, Math.round((context.window - context.used) / context.window * 100)));
    meter.dataset.level = left < 10 ? "critical" : left < 30 ? "warning" : "healthy";
    if (!compact) { const bar = node("span", "", "work-context-bar"), fill = node("span", "", "work-context-fill"); fill.style.width = left + "%"; bar.append(fill); meter.append(bar); }
    meter.append(node("span", left + "%", "work-context-value"));
    meter.title = t("work.context.details", left, tokens(context.used), tokens(context.window));
    meter.setAttribute("role", "img"); meter.setAttribute("aria-label", meter.title);
    return meter;
  }
  // A helper row opens its owner's message and unfolds that helper's line in the chat (Human 2026-11-10, "보조자 호출 표시").
  const reveal = (query, helper) => vscode.postMessage({ type: "requests.reveal", chatId: query.chatId, messageId: query.messageId,
    runIds: query.tracked?.runs?.filter(run => ["conductor", "report"].includes(run.kind)).map(run => run.runId) || (query.runId ? [query.runId] : []),
    ...(helper ? { helper } : {}) });
  // Helpers are named after the owner session that called them: A04-1, A04-2 (Human 2026-11-10, proposal "보조자 호출 표시").
  const helperName = (owner, helper) => !Number.isSafeInteger(helper.helperNumber) ? t("helper.unnumbered")
    : owner.sessionNumber ? owner.sessionNumber + "-" + helper.helperNumber : t("helper.numbered", helper.helperNumber);
  const helperRole = helper => helper.kind === "verification" ? "verification" : helper.workProfile || "work";
  const helperKind = helper => { const key = "helper.kind." + helperRole(helper); return t(key) === key ? "" : t(key); };
  const time = value => new Date(typeof value === "number" ? value * 1000 : value || 0).getTime() || 0;
  // How long the helper has worked: until now while it runs, until it finished afterwards.
  function helperDuration(helper, running) {
    const start = time(helper.startedAt), end = running ? Date.now() : time(helper.finishedAt);
    if (!start || !end || end < start) return "";
    // The chat's helper line counts the same way (task-flow.js updateTaskDuration).
    const seconds = (end - start) / 1000;
    return seconds < 60 ? t("duration.seconds", Math.floor(seconds)) : seconds < 3600 ? t("flow.duration.minutes", Math.floor(seconds / 60))
      : t("flow.duration.hours", Math.round(seconds / 360) / 10);
  }
  function helperEntry(owner, helper) {
    const state = stateOf(helper), running = state.tone === "running";
    // A helper's model is named only when it differs from its owner's.
    const model = helper.model && helper.model !== owner.model ? helper.modelLabel || helper.model : "";
    return { helper, state, role: helperRole(helper), name: helperName(owner, helper), kind: helperKind(helper), model, took: helperDuration(helper, running) };
  }
  // The number, task, model, time and context of each helper at work, for the helper count's tooltip.
  const helperDetails = entry => [[entry.name, entry.kind].filter(Boolean).join(" · ") + (entry.helper.title ? " · " + entry.helper.title : ""),
    entry.state.label + (entry.helper.detail ? " · " + entry.helper.detail : ""), [entry.model, entry.took].filter(Boolean).join(" · "),
    entry.helper.context ? contextMeter(entry.helper.context).title : "", entry.helper.agentId].filter(Boolean).join("\n");
  // A session's role is the Human's own description of the work it owns, edited in place on its header and saved by the
  // host as that session's label (Human 2026-11-08, proposal "지휘자 역할 부여").
  const roleEdits = new Map(), roleKey = item => JSON.stringify([item.chatId, item.agentId]);
  let latest;
  const repaint = () => latest && render(latest.view, latest.options);
  const focusRow = key => [...rows.values()].find(row => row._roleKey === key)?.focus({ preventScroll: true });
  function editRole(item, name) {
    const key = roleKey(item), existing = roleEdits.get(key);
    if (existing) { existing.input.focus(); return; }
    const element = node("span", "", "work-role-editor"), input = node("input"); input.type = "text"; input.maxLength = 80;
    input.value = item.sessionLabel || ""; input.setAttribute("aria-label", t("work.sessionRole.input", name));
    const edit = { element, input, saving: false, original: item.sessionLabel || "" };
    const close = () => { roleEdits.delete(key); repaint(); focusRow(key); };
    const save = () => {
      if (edit.saving) return;
      const label = input.value.trim();
      if (label === edit.original) { close(); return; }
      edit.saving = true; input.readOnly = true; element.setAttribute("aria-busy", "true");
      vscode.postMessage({ type: "work.session.label", chatId: item.chatId, agentId: item.agentId, label });
    };
    input.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter") { event.preventDefault(); save(); }
      else if (event.key === "Escape" && !edit.saving) { event.preventDefault(); close(); }
    });
    // A committed value (Enter or leaving the field) saves; Escape alone cancels.
    input.addEventListener("change", () => { if (roleEdits.get(key) === edit) save(); });
    input.addEventListener("blur", () => { if (roleEdits.get(key) === edit && element.isConnected) save(); });
    element.addEventListener("click", event => event.stopPropagation());
    element.append(input); roleEdits.set(key, edit); repaint(); input.focus(); input.select();
  }
  function render(view, options) {
    latest = { view, options };
    const perSession = Number.isSafeInteger(options.perSession) && options.perSession > 0 ? options.perSession : 5;
    const sessionCount = Number.isSafeInteger(options.sessionCount) && options.sessionCount > 0 ? options.sessionCount : 5;
    const active = document.activeElement, focused = root.contains(active) ? active.closest("[data-tree-key]") : undefined;
    const focusedEditor = [...roleEdits].find(([, edit]) => edit.input === active)?.[0];
    if (focused) focusedKey = focused.dataset.treeKey;
    const used = new Set(), ordered = []; let entering = 0;
    function place(key, parent, level, signature, build) {
      used.add(key); let el = rows.get(key);
      if (!el) { el = node("div"); rows.set(key, el); enter(el, entering++); }
      el.dataset.treeKey = key; el.dataset.parentKey = parent; el.setAttribute("role", "treeitem"); el.setAttribute("aria-level", String(level));
      el.style.setProperty("--work-level", String(level - 1));
      const value = JSON.stringify(signature);
      if (el._signature !== value) { el._signature = value; el.replaceChildren(); build(el); }
      ordered.push(el); return el;
    }
    // Only conductor sessions that hold at least one of the Human's own messages; internal reports are never queries.
    const branches = globalThis.AgentFactoryWorkTree(view).filter(branch => branch.item.kind === "conductor" && (branch.queries?.length || branch.item.registeredSession));
    // Sessions are listed by their fixed number (A01, A02, …), which the Human uses to address them (2026-11-08, message 1082973c).
    const numbered = value => /^A(\d+)$/.exec(value || "")?.[1];
    branches.sort((a, b) => (numbered(a.item.sessionNumber) ? Number(numbered(a.item.sessionNumber)) : Infinity) - (numbered(b.item.sessionNumber) ? Number(numbered(b.item.sessionNumber)) : Infinity) || 0);
    // A closed owner session leaves the sessions and waits in the closed group to be reopened (Human 2026-11-10, message 79079e3b).
    const visible = branches.filter(branch => !branch.item.sessionClosed && (!options.visibleSessionIds || options.visibleSessionIds.includes(branch.item.agentId))).slice(0, sessionCount);
    const hidden = branches.filter(branch => !branch.item.sessionClosed && !visible.includes(branch));
    for (const { item, queries } of visible) {
      const key = JSON.stringify(["session", item.id]), foldId = JSON.stringify(["session-tree-v3", item.id]), folded = isFolded(foldId, false);
      const toggle = () => toggleGroup(foldId, folded);
      // The session's number replaces the runtime session suffix as its name.
      // The header carries no state of its own: every query row shows its state (Human 2026-11-08, message ac5165da).
      const shown = queries.slice(-perSession), name = item.sessionNumber || conductorName(item);
      const edit = roleEdits.get(roleKey(item));
      // A helper belongs to its owner session: the header counts each helper still at work (running or waiting) once, with
      // the query it works for now; ended helpers, failed ones included, are read in the chat.
      const working = new Map();
      for (const query of queries) for (const helper of query.workers || []) {
        if (!helper.agentId || !["running", "waiting", "input"].includes(stateOf(helper).tone)) continue;
        const known = working.get(helper.agentId);
        if (!known || time(helper.startedAt) >= time(known.entry.helper.startedAt)) working.set(helper.agentId, { entry: helperEntry(item, helper), query });
      }
      const activeHelpers = [...working.values()].sort((a, b) => (a.entry.helper.helperNumber ?? Infinity) - (b.entry.helper.helperNumber ?? Infinity));
      const activeSignature = activeHelpers.map(({ entry, query }) => [entry.helper.agentId, entry.name, entry.role, entry.state.tone, entry.state.label, entry.helper.title, entry.model, entry.took, entry.helper.detail, entry.helper.context?.used, entry.helper.context?.window, query.messageId]);
      const session = place(key, "", 1, [name, folded, item.model, item.modelLabel, item.provider, item.reasoningEffort, item.context?.used, item.context?.window, activeSignature, shown.length, queries.length, item.chatTitle, item.sessionId, item.sessionLabel, Boolean(edit)], el => {
        el.className = "flow-node work-row work-session work-group"; el.dataset.kind = "conductor";
        const head = node("div", "", "work-session-head"); head.append(foldButton(folded, toggle, name));
        if (t("conductorFlow.conductorName") !== name) head.append(node("span", t("conductorFlow.conductorName"), "work-session-kind"));
        const title = node("span", name, "work-session-name");
        title.title = [item.chatTitle || item.title, item.sessionId || item.identity || item.agentId].filter(Boolean).join(" · ") + "\n" + modelDetails(item);
        // Only the session's total query count (Human 2026-11-08, message 521cb8e0).
        const count = node("span", t("work.queries", queries.length), "work-query-count"); count.title = t("work.queryAssignments", name);
        head.append(title, modelLabel(item), contextMeter(item.context), count);
        // Only how many helpers work now and their states (Human 2026-11-12, proposal "작업 탭은 현재 수·상태, 결과는 채팅
        // 박스"): "보조자 2 · 진행 중 1 · 입력 필요 1". Results are read in the chat, where the count opens the first helper's
        // box. The column keeps one width across sessions and stays empty while no helper works.
        const helpers = node(activeHelpers.length ? "button" : "span", "", "work-helper-count");
        if (activeHelpers.length) {
          const states = new Map();
          for (const { entry } of activeHelpers) states.set(entry.state.label, (states.get(entry.state.label) || 0) + 1);
          helpers.textContent = [t("work.helpers.active", activeHelpers.length), ...[...states].map(([label, count]) => label + " " + count)].join(" · ");
          helpers.type = "button"; helpers.tabIndex = -1;
          helpers.toggleAttribute("data-attention", activeHelpers.some(({ entry }) => entry.state.tone === "input"));
          helpers.title = activeHelpers.map(({ entry }) => helperDetails(entry)).join("\n\n");
          const [{ entry: first, query: firstQuery }] = activeHelpers;
          if (firstQuery.chatId && firstQuery.messageId) helpers.addEventListener("click", event => { event.stopPropagation(); reveal(firstQuery, first.helper.agentId); });
          else helpers.disabled = true;
        }
        head.append(helpers);
        if (edit) head.append(edit.element);
        else if (item.chatId && item.agentId) {
          const role = node("button", item.sessionLabel || t("work.sessionRole.add"), "work-session-label work-session-role"); role.type = "button"; role.tabIndex = -1;
          role.toggleAttribute("data-empty", !item.sessionLabel); role.title = item.sessionLabel || t("work.sessionRole.add");
          role.setAttribute("aria-label", t("work.sessionRole.edit", name));
          role.addEventListener("click", event => { event.stopPropagation(); editRole(item, name); });
          head.append(role);
        }
        el.append(head);
      });
      session.setAttribute("aria-expanded", String(!folded)); session._select = toggle; session._toggle = toggle; session._roleKey = roleKey(item);
      if (edit && document.activeElement !== edit.input && !edit.saving && edit.element.isConnected && focusedEditor === roleKey(item)) edit.input.focus({ preventScroll: true });
      if (folded) continue;
      shown.forEach((query, index) => {
        const queryState = stateOf(query), date = new Date(query.queryAt || ""), known = Number.isFinite(date.getTime()), linked = Boolean(query.chatId && query.messageId);
        // A query line names no helper: the owner's header counts the helpers at work, and their results are read in the
        // chat (Human 2026-11-12, proposal "작업 탭은 현재 수·상태, 결과는 채팅 박스").
        const row = place(JSON.stringify([key, query.id]), key, 2, [query.title, queryState.tone, queryState.label, query.queryAt, query.model, query.reasoningEffort, query.activity || query.detail, linked], el => {
          el.className = "flow-node work-row work-session work-result-request"; el.dataset.kind = "request";
          const head = node("div", "", "work-session-head work-fields-head work-query-head"), status = node("div", "", "work-query-status");
          const icon = node("span", "", "work-state work-query-icon"); icon.append(...stateMark(queryState)); icon.title = queryState.label;
          icon.setAttribute("role", "img"); icon.setAttribute("aria-label", queryState.label);
          // The state icon sits right at the end of its branch line; the removed fold and review slots leave no gap (2026-11-08).
          status.append(icon);
          const title = node("button", query.title, "work-query-title"); title.type = "button"; title.tabIndex = -1;
          title.title = query.title + "\n" + modelDetails(query) + (known ? "\n" + date.toLocaleString() : ""); title.setAttribute("aria-label", title.title);
          if (linked) title.addEventListener("click", () => reveal(query)); else title.disabled = true;
          const meta = node("span", queryState.label, "work-query-meta");
          meta.title = [queryState.label, query.activity || query.detail, known ? date.toLocaleString() : ""].filter(Boolean).join("\n");
          if (known) meta.append(" · " + date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }));
          const text = node("div", "", "work-query-text"); text.append(title);
          text.append(meta);
          head.append(status, text); el.append(head);
        });
        row.dataset.stateTone = queryState.tone; row.dataset.status = query.status; row.removeAttribute("aria-expanded");
        row.setAttribute("aria-posinset", String(index + 1)); row.setAttribute("aria-setsize", String(shown.length));
        row.toggleAttribute("data-last-sibling", index === shown.length - 1);
        row._select = linked ? () => reveal(query) : undefined; row._toggle = undefined; changed(row, queryState.label);
      });
    }
    // The owners' chat is read in the chat's own 채팅 tab, not in the work tab (Human 2026-11-09, message 90fc159b).
    const closed = branches.filter(branch => branch.item.sessionClosed);
    for (const [groupKind, members, titleKey] of [["more", hidden, "sessionTabs.more"], ["closed", closed, "work.closedSessions"]]) {
      if (!members.length) continue;
      // Folded until opened: the group is kept in the collapse set only while it is open.
      const key = JSON.stringify([groupKind + "-sessions"]), openId = JSON.stringify([groupKind + "-sessions-open-v1"]), expanded = isFolded(openId, false);
      const toggle = () => toggleGroup(openId, expanded);
      const group = place(key, "", 1, [expanded, members.length], el => {
        el.className = "flow-node work-row work-session work-group work-closed-group"; el.dataset.kind = groupKind;
        const head = node("div", "", "work-session-head"); head.append(foldButton(!expanded, toggle, t(titleKey)));
        head.append(node("span", t(titleKey), "work-session-kind"), node("span", "", "work-session-name"), node("span", "", "work-run-model"), node("span", "", "work-context"),
          node("span", t("work.closedSessions.count", members.length), "work-query-count"));
        el.append(head);
      });
      group.setAttribute("aria-expanded", String(expanded)); group._select = toggle; group._toggle = toggle;
      if (expanded) members.forEach(({ item, queries }, index) => {
        const name = item.sessionNumber || conductorName(item);
        const row = place(JSON.stringify([key, item.id]), key, 2, [name, item.sessionLabel, queries.length], el => {
          el.className = "flow-node work-row work-session work-closed-row"; el.dataset.kind = groupKind + "-session";
          const head = node("div", "", "work-session-head work-fields-head work-query-head");
          const status = node("div", "", "work-query-status"); status.append(node("span", "", "work-room-dot"));
          const text = node("div", "", "work-query-text");
          const title = node("span", [name, item.sessionLabel].filter(Boolean).join(" · "), "work-query-title work-closed-name");
          title.title = [name, item.sessionLabel, item.sessionId || item.agentId].filter(Boolean).join("\n");
          const reopen = node("button", t("work.closedSessions.reopen"), "work-closed-reopen"); reopen.type = "button"; reopen.tabIndex = -1;
          reopen.setAttribute("aria-label", t("work.closedSessions.reopenLabel", name));
          reopen.addEventListener("click", event => { event.stopPropagation(); reopen.disabled = true; vscode.postMessage({ type: "work.session.reopen", chatId: item.chatId, agentId: item.agentId }); });
          const view = node("button", t("work.session.view"), "work-closed-reopen"); view.type = "button";
          view.addEventListener("click", event => { event.stopPropagation(); host.openDetail?.(item); });
          text.append(title, node("span", t("work.queries", queries.length), "work-query-meta"), view);
          if (groupKind === "closed") text.append(reopen);
          head.append(status, text); el.append(head);
        });
        row.removeAttribute("aria-expanded");
        row.setAttribute("aria-posinset", String(index + 1)); row.setAttribute("aria-setsize", String(members.length));
        row.toggleAttribute("data-last-sibling", index === members.length - 1);
        row._select = () => host.openDetail?.(item); row._toggle = undefined;
      });
    }
    for (const [key, el] of rows) if (!used.has(key)) { el.remove(); rows.delete(key); }
    const sessions = ordered.filter(el => el.dataset.parentKey === "");
    sessions.forEach((el, index) => { el.setAttribute("aria-posinset", String(index + 1)); el.setAttribute("aria-setsize", String(sessions.length)); el.toggleAttribute("data-last-sibling", index === sessions.length - 1); });
    let following = null;
    for (const el of [...ordered, ...(ordered.length ? [] : [empty])].reverse()) { if (el.parentElement !== root || el.nextSibling !== following) root.insertBefore(el, following); following = el; }
    if (ordered.length) empty.remove();
    if (!rows.has(focusedKey)) focusedKey = ordered[0]?.dataset.treeKey;
    for (const el of ordered) el.tabIndex = el.dataset.treeKey === focusedKey ? 0 : -1;
    root.tabIndex = ordered.length ? -1 : 0;
    alignColumns();
    if (focused && !focusedEditor && !root.contains(document.activeElement)) (rows.get(focusedKey) || root).focus({ preventScroll: true });
  }
  root.addEventListener("click", event => {
    const el = event.target.closest("[data-tree-key]");
    if (el && !event.target.closest("button")) el._select?.();
  });
  root.addEventListener("keydown", event => {
    const el = event.target;
    if (!el.dataset?.treeKey) return;
    const visible = [...root.querySelectorAll("[data-tree-key]")], index = visible.indexOf(el); let target;
    if (event.key === "ArrowDown") target = visible[index + 1];
    else if (event.key === "ArrowUp") target = visible[index - 1];
    else if (event.key === "Home") target = visible[0];
    else if (event.key === "End") target = visible.at(-1);
    else if (event.key === "ArrowRight") { if (el.getAttribute("aria-expanded") === "false") el._toggle?.(); else target = visible[index + 1]?.dataset.parentKey === el.dataset.treeKey ? visible[index + 1] : undefined; }
    else if (event.key === "ArrowLeft") { if (el.getAttribute("aria-expanded") === "true") el._toggle?.(); else target = rows.get(el.dataset.parentKey); }
    else if (["Enter", " "].includes(event.key)) el._select?.();
    else return;
    event.preventDefault();
    if (target) { focusedKey = target.dataset.treeKey; for (const value of visible) value.tabIndex = value === target ? 0 : -1; target.focus(); }
  });
  // Header columns (name | number | model | context | count) take the widest text of each column across the sessions, so every
  // column starts at the same place in every header (Human 2026-11-08, message 3fe51a43). A hidden tab measures nothing;
  // the observer measures again once it is shown, and again when fonts finish loading.
  const columns = { kind: ".work-session-kind", name: ".work-session-name", model: ".work-run-model", context: ".work-context", count: ".work-query-count", helpers: ".work-helper-count" };
  function alignColumns() {
    if (!root.isConnected || !root.getClientRects().length) return;
    for (const [column, selector] of Object.entries(columns)) {
      let width = 0;
      for (const el of root.querySelectorAll('[data-kind="conductor"] > .work-session-head > ' + selector)) {
        const range = document.createRange(); range.selectNodeContents(el); width = Math.max(width, Math.ceil(range.getBoundingClientRect().width));
      }
      const value = width ? width + "px" : "";
      if (root.style.getPropertyValue("--work-column-" + column) !== value) root.style.setProperty("--work-column-" + column, value);
    }
  }
  if (typeof ResizeObserver === "function") new ResizeObserver(() => alignColumns()).observe(root);
  document.fonts?.ready.then(() => alignColumns());
  return { element: root, render, labelResult(message) {
    const key = JSON.stringify([message.chatId, message.agentId]), edit = roleEdits.get(key);
    if (!edit) return;
    if (message.error) {
      edit.saving = false; edit.input.readOnly = false; edit.element.removeAttribute("aria-busy");
      edit.input.setAttribute("aria-invalid", "true"); edit.input.title = message.error; edit.input.focus(); return;
    }
    roleEdits.delete(key); repaint(); focusRow(key);
  } };
};
