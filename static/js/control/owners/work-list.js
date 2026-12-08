/* Work tab: each conductor session with only the Human's own queries (Human request 2026-11-08, message 065af401),
   with state colours, conductor and model labels and row motion (Human, 2026-11-08, message c235c0e3); each owner is
   one bordered box with its current activity line, without tree guides (Human 2026-11-13). Performers, attempts, run
   documents, the pending queue, session labels, rooms and row menus stay removed; the per-session query count stays. */
globalThis.AgentFactoryWorkList = function (host) {
  "use strict";
  const { t, stateOf, isFolded, toggleGroup, vscode } = host;
  const node = (tag, text, className) => { const el = document.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; };
  // A repaint writes only what differs: writing an attribute or text again with the same value still invalidates style
  // and layout for every row (measured 2026-11-15: 2,372 attribute writes per repaint of six owners with 40 queries each).
  const setAttr = (el, name, value) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };
  const setText = (el, value) => { if (el && el.textContent !== value) el.textContent = value; };
  const root = node("div", "", "flow-graph work-list work-tree work-queries"); root.setAttribute("role", "tree"); root.setAttribute("aria-label", t("work.sessionTree"));
  const empty = node("p", t("work.noQueries"), "work-tree-empty"); empty.setAttribute("role", "status");
  // Each owner is one box (header, its query lines, its current activity line) instead of a tree with guides (Human
  // 2026-11-13, "트리는 없애야하나?", "담당자 마다 영역 구분이 명확하게"). The boxes hold the tree items; the keyboard
  // still moves through the items in order and folds an owner with ←/→.
  const rows = new Map(), boxes = new Map(); let focusedKey, columnsChanged = true;
  // Activity changes are announced through one status message outside the tree, without moving focus (WCAG ARIA22).
  const live = node("div", "", "work-activity-live"); live.setAttribute("role", "status");
  const announced = new Map();
  // The owner actions and the weekly usage sit in one bar at the end of the header row (bar.js).
  const ownerTabShown = () => root.isConnected && root.getClientRects().length > 0 && !document.hidden;
  const ownerBar = globalThis.AgentFactoryOwnerBar({ t, vscode, node, shown: ownerTabShown, repaint: () => repaint() });
  const bar = ownerBar.element;
  const activityBeat = () => { const beat = globalThis.AgentFactoryComponents.statusDot({ tone: "active", pulse: true }); beat.classList.add("work-activity-beat"); return beat; };
  const clockMark = () => { const mark = node("span", "", "work-owner-reserved"); mark.setAttribute("aria-hidden", "true"); return mark; };
  // The called mark and the working owner's beat are the shared status dot (unit E9; static/js/shared/components/status-dot.js).
  const callMark = () => { const mark = globalThis.AgentFactoryComponents.statusDot({ tone: "active", pulse: false }); mark.classList.add("work-owner-called"); return mark; };
  // The owner's state leads its header as a chat list shows presence (Human 2026-12-05, messages 7ca7b728 and 3eae2f79), told
  // by shape as well as tone: a filled dot while it or its helpers work (pulsing only for its own work), a dashed ring while
  // queued, a hollow ring at rest, and the shared question and failure glyphs; the state's name is its tip and accessible
  // name. A wait for 사용자님 adds the shared badge after the count, like an unread badge. No word tag for work (61be19b4).
  const OWNER_TONES = { working: "active", helpers: "active", input: "attention", failed: "error", queued: "neutral", idle: "neutral" };
  function ownerStateMark(state, badge) {
    const label = t("work.owner.state." + state), components = globalThis.AgentFactoryComponents;
    // The shared badge's markup (shared/components/badge.js, af-badge), which this page draws without loading that script.
    if (badge) { const mark = node("span", label, "af-badge work-owner-attention"); mark.dataset.tone = "attention"; return mark; }
    const mark = node("span", "", "work-owner-state"); mark.dataset.ownerState = state; mark.title = label;
    mark.append(state === "input" || state === "failed" ? components.stateMark({ kind: state === "input" ? "question" : "failed", label })
      : components.statusDot({ tone: OWNER_TONES[state] || "neutral", pulse: state === "working", label }));
    return mark;
  }
  const { oneLine, lineText, helperWait, arrow, currentActivity, queryOutcome, modelDetails, providerOf, time, helperDuration, soloist, visibleSessions } = globalThis.AgentFactoryOwnerActivity({ t, stateOf });
  // `grid` 24 draws a glyph of the shared icon set (an activity kind) with the same line as these 16-unit ones.
  const svg = (d, className, grid = 16) => {
    const mark = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS(mark.namespaceURI, "path");
    if (className) mark.setAttribute("class", className);
    mark.setAttribute("viewBox", `0 0 ${grid} ${grid}`); mark.setAttribute("aria-hidden", "true"); mark.setAttribute("focusable", "false");
    path.setAttribute("d", d); path.setAttribute("fill", "none"); path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", String(1.5 * grid / 16)); mark.append(path);
    return mark;
  };
  // The owner window's line icons (16-unit grid, 1.5 strokes, as the fold, stop and reset): close, the helpers a query
  // waits for, and the query count, so no state or action is told by a character such as × or → (Human 2026-12-05, 3eae2f79).
  const ICON = { close: "M4 4l8 8m0-8l-8 8", arrow: "M2.5 8h10M9 4.5L12.5 8 9 11.5", queries: "M2.5 3h11v7.5H7.5l-3 2.5v-2.5h-2z",
    detach: "M7 2.5H2.5v11H7M10 5l3 3-3 3M13 8H6" };
  // Providers whose runtime compacts a conversation in place (exec.py capabilities `compact`); others keep the button off.
  const COMPACTING_PROVIDERS = ["codex", "claude"];
  const PROVIDER_NAMES = { antigravity: "Antigravity", codex: "Codex", claude: "Claude" };
  /** The owner's "compact now" button: arrows pointing in to a line (after lucide fold-vertical), quiet like ↺ and ×; it turns while the owner compacts. */
  function compactButton(item, name, state) {
    const button = node("button", "", "work-owner-compact"); button.type = "button"; button.tabIndex = -1;
    button.dataset.compactState = state;
    // aria-disabled keeps the tooltip that tells why the button is off.
    if (state !== "ready") button.setAttribute("aria-disabled", "true");
    if (state === "compacting") button.setAttribute("aria-busy", "true");
    button.title = state === "working" ? t("sessionTabs.compact.working")
      : state === "unsupported" ? t("sessionTabs.compact.unsupportedProvider", PROVIDER_NAMES[providerOf(item)] || providerOf(item))
      : state === "compacting" ? t("sessionTabs.compact.progress", name) : t("sessionTabs.compact", name);
    button.setAttribute("aria-label", state === "ready" ? button.title : t("sessionTabs.compact", name) + " · " + button.title);
    // While it compacts, the shared spinner turns in its place (static/js/shared/components/spinner.js).
    button.append(state === "compacting" ? globalThis.AgentFactoryComponents.spinner() : svg("M8 1v5M5 3.5L8 6l3-2.5M8 15v-5M5 12.5L8 10l3 2.5M2 8h12"));
    button.addEventListener("click", event => {
      event.stopPropagation();
      if (button.getAttribute("aria-disabled") === "true") return;
      vscode.postMessage({ type: "work.session.compact", chatId: item.chatId, agentId: item.agentId });
    });
    return button;
  }
  // Stopping one owner and cancelling one waiting query (Human 2026-11-17, "담당자 잘못 지정하는 경우 … 담당자별로"): one
  // press acts, without a confirmation; the button stays pressed until the owner or the query changes (or 10 seconds pass,
  // when the host could not act and said why).
  const stopping = new Map(), cancelling = new Map();
  function pressOnce(pending, key) {
    if (pending.has(key)) return false;
    pending.set(key, setTimeout(() => { pending.delete(key); repaint(); }, 10000));
    return true;
  }
  const settlePress = (pending, key) => { if (!pending.has(key)) return; clearTimeout(pending.get(key)); pending.delete(key); };
  /** ■ on the header of an owner handling the Human's message: stops only that owner's current turn. */
  function stopButton(item, name) {
    const key = roleKey(item), button = node("button", "", "work-owner-stop"); button.type = "button"; button.tabIndex = -1;
    button.title = t("work.owner.stop", name); button.setAttribute("aria-label", button.title);
    if (stopping.has(key)) { button.setAttribute("aria-disabled", "true"); button.setAttribute("aria-busy", "true"); }
    const mark = svg("M4.5 4.5h7v7h-7z", "work-owner-stop-icon"); mark.firstElementChild.setAttribute("fill", "currentColor"); button.append(mark);
    button.addEventListener("click", event => {
      event.stopPropagation();
      if (!pressOnce(stopping, key)) return;
      vscode.postMessage({ type: "work.session.stop", chatId: item.chatId, agentId: item.agentId }); repaint();
    });
    return button;
  }
  // Only the Human's own query that waits to start (for its owner or for the distributor) can be cancelled; a query that
  // started, or only waits for its helpers, keeps running.
  const cancellable = (query, tone, waitsFor) => Boolean(query.chatId && query.messageId) && tone === "waiting" && !waitsFor && !query.runId;
  /** ✕ at the end of a waiting query: withdraws only that query before it runs. */
  function cancelQuery(query) {
    if (!pressOnce(cancelling, query.id)) return;
    vscode.postMessage({ type: "work.query.cancel", chatId: query.chatId, messageId: query.messageId }); repaint();
  }
  function cancelButton(query) {
    const button = node("button", "", "work-query-cancel"); button.type = "button"; button.tabIndex = -1;
    button.title = t("work.query.cancel", oneLine(lineText(query.title)).slice(0, 60)); button.setAttribute("aria-label", button.title);
    if (cancelling.has(query.id)) { button.setAttribute("aria-disabled", "true"); button.setAttribute("aria-busy", "true"); }
    button.append(svg(ICON.close, "work-query-cancel-icon"));
    button.addEventListener("click", event => { event.stopPropagation(); cancelQuery(query); });
    return button;
  }
  function foldButton(folded, toggle, name) {
    // Reached with Tab only from its focused header, as the header's other buttons (live audit L14: every owner's fold was a
    // Tab stop of its own and held Tab in the tree).
    const fold = node("button", "", "work-fold"); fold.type = "button"; fold.tabIndex = -1; fold.addEventListener("click", toggle);
    fold.append(svg(folded ? "M6 3l5 5-5 5" : "M3 6l5 5 5-5"));
    fold.dataset.folded = String(folded); fold.setAttribute("aria-expanded", String(!folded));
    fold.setAttribute("aria-label", t(folded ? "conductorFlow.unfold" : "conductorFlow.fold", name)); return fold;
  }
  // The state-mark kind of a tone that no run state named (a task assigned to a helper that has not started).
  const MARK_KINDS = { running: "working", waiting: "waiting", input: "question", failed: "failed", completed: "done", cancelled: "stopped", unknown: "unknown" };
  // Who is working shows in the animation (Human 2026-11-15, "담당자가 진행중인지 담당자 보조자가 진행중인지 애니매이션을 명확하게
  // 구분"): the owner's own work is the turning ring, the helpers' work is three dots lighting up in turn. Each carries its
  // meaning in its tooltip and accessible name; under reduced motion both stand still and keep their different shapes.
  function pulseMark() {
    const mark = node("span", "", "work-pulse"); mark.setAttribute("aria-hidden", "true");
    for (let index = 0; index < 3; index++) mark.append(node("i"));
    return mark;
  }
  function workerIcon(icon, who, mark) {
    icon.dataset.working = who; icon.replaceChildren(mark);
    icon.title = t(who === "helper" ? "work.helper.running" : "work.owner.running");
    icon.setAttribute("role", "img"); icon.setAttribute("aria-label", icon.title);
  }
  // Rows animate only on real events: first appearance (staggered) and a recorded state change.
  const settle = event => { const el = event.currentTarget; if (event.target !== el) return;
    if (event.animationName === "work-row-enter") { delete el.dataset.enter; delete el.dataset.afReveal; el.style.removeProperty("--work-enter-index"); }
    if (event.animationName === "work-row-changed") delete el.dataset.changed; };
  // Rows the reader unfolds (an owner or the closed owners) fade in with the row entrance (motion.css), also in an
  // owner's area, where rows otherwise never move (Human 2026-11-15, message 5bcdc85a: "애니메이션 … 부드럽게").
  let revealing = false;
  const unfold = toggle => () => { revealing = true; toggle(); requestAnimationFrame(() => { revealing = false; }); };
  const enter = (el, index) => { el.dataset.enter = ""; el.style.setProperty("--work-enter-index", String(Math.min(index, 10))); if (revealing) el.dataset.afReveal = ""; el.addEventListener("animationend", settle); };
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
  function modelLabel(item, tag = "span") {
    const value = item.model ? item.modelLabel || item.model : "-";
    // The model's name alone: its place on the header tells what it is, the tooltip says "모델 …" (Human 2026-12-05, 3eae2f79).
    const label = node(tag, value, "work-run-model"); label.title = modelDetails(item);
    const provider = providerOf(item);
    if (item.model && provider) label.dataset.provider = provider;
    if (!item.model) label.dataset.unrecorded = "true";
    return label;
  }
  // Context is drawn the same way for an owner and its helpers (Human 2026-11-11, proposal "담당자 컨텍스트·보조자 표시
  // 통일"), and the same way as the chat status bar's context meter (chat.js renderRemainingMeter): the share of the window
  // still left, green, yellow below 30% left and red below 10% left (Human 2026-11-11, message 98d8b478). Unrecorded: nothing.
  const tokens = value => value >= 1e6 ? (Math.round(value / 1e5) / 10) + "M" : value >= 1e3 ? Math.round(value / 1e3) + "K" : String(value);
  function contextMeter(context, compact) {
    const meter = node("span", "", "work-context" + (compact ? " work-context-compact" : ""));
    if (!context) { meter.dataset.unrecorded = "true"; meter.setAttribute("aria-hidden", "true"); return meter; }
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
  // The name every helper screen gives it (shared/components/state-mark.js helperName, live audit L5).
  const helperIdentity = (owner, helper) => globalThis.AgentFactoryComponents.helperName({ number: helper.helperNumber, ownerNumber: owner.sessionNumber,
    profile: helper.workProfile, role: helper.kind }, t);
  const helperName = (owner, helper) => helperIdentity(owner, helper).name;
  function helperEntry(owner, helper) {
    const state = stateOf(helper), running = state.tone === "running";
    // A helper's model is named only when it differs from its owner's.
    const model = helper.model && helper.model !== owner.model ? helper.modelLabel || helper.model : "";
    const { name, kind, role } = helperIdentity(owner, helper);
    return { helper, state, role, name, kind, model, took: helperDuration(helper, running) };
  }
  // The number, task, model, time and context of each helper at work, for the helper count's tooltip.
  const helperDetails = entry => [[entry.name, entry.kind].filter(Boolean).join(" · ") + (entry.helper.title ? " · " + entry.helper.title : ""),
    entry.state.label + (entry.helper.detail ? " · " + entry.helper.detail : ""), [entry.model, entry.took].filter(Boolean).join(" · "),
    entry.helper.context ? contextMeter(entry.helper.context).title : "", entry.helper.agentId].filter(Boolean).join("\n");
  // A helper's request and result open together from one quiet document mark at the line's end (Human 2026-11-18, message
  // 993f673e, before 2026-11-16 two marks), in the extension's line icons (24-unit grid, round 1.5 strokes), clear once the
  // line is pointed at or focused. It opens a modal in this screen, also while the helper still works; the webview names
  // only the helper and its run and the host reads the run's files (viewers/helper-report/helper-report.js).
  const DOCUMENT_ICON = "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7ZM14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8";
  const helperReport = globalThis.AgentFactoryHelperReport?.({ t, vscode });
  function documentButton(entry) {
    const button = node("button", "", "work-helper-doc"); button.type = "button"; button.tabIndex = -1;
    const ready = Boolean(entry.helper.agentId && entry.helper.runId && helperReport);
    button.title = t("work.helper.report", entry.name); button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-haspopup", "dialog");
    if (ready) { button.dataset.agentId = entry.helper.agentId; button.dataset.runId = entry.helper.runId; } else button.setAttribute("aria-disabled", "true");
    const icon = svg(DOCUMENT_ICON, "work-helper-doc-icon");
    icon.setAttribute("viewBox", "0 0 24 24"); icon.firstElementChild.setAttribute("stroke-linecap", "round"); icon.firstElementChild.setAttribute("stroke-linejoin", "round");
    button.append(icon);
    // The line's own choice (open the helper's box in the chat) does not follow a click on its mark.
    button.addEventListener("click", event => {
      event.stopPropagation();
      if (!ready) return;
      // The time is read when the modal opens; a running helper's line moves it on its own.
      const { helper, state } = entry;
      helperReport.open({ agentId: helper.agentId, runId: helper.runId, name: entry.name, kind: entry.kind, title: oneLine(lineText(helper.title)),
        status: state.label, tone: state.tone, model: helper.model ? helper.modelLabel || helper.model : "", took: helperDuration(helper, state.tone === "running") }, button);
    });
    return button;
  }
  // One helper line, at work on the right or listed under its query: "A04-1 · 개발 · 작업 제목 · 진행 중 · 3분", then its
  // request and report. The state mark and the dots already running stay; the passing time is written in by the caller.
  function helperLine(el, entry, task, timing, dismiss) {
    let head = el.firstElementChild;
    if (!head) {
      head = node("div", "", "work-session-head work-fields-head work-query-head");
      head.append(node("div", "", "work-query-status"), node("div", "", "work-query-text"), node("span", "", "work-helper-docs"));
      el.append(head);
    }
    const [status, line, documents] = head.children;
    // A helper at work shows the three dots; any other state is the shared state mark the chat's helper dock draws
    // (shared/components/state-mark.js, helper screens H9). Dots already running stay.
    if (entry.state.tone !== "running" || status.firstElementChild?.dataset.working !== "helper") {
      const icon = node("span", "", "work-state work-query-icon");
      icon.append(globalThis.AgentFactoryComponents.stateMark({ kind: entry.state.kind || MARK_KINDS[entry.state.tone] || "unknown" }));
      icon.setAttribute("role", "img"); icon.setAttribute("aria-label", entry.state.label); icon.title = entry.state.label;
      if (entry.state.tone === "running") workerIcon(icon, "helper", pulseMark());
      status.replaceChildren(icon);
    }
    // Only the task title gives way to a narrow column; the number, kind, state and time stay readable.
    const parts = node("span", "", "work-query-title work-helper-text");
    parts.append(node("span", [entry.name, entry.kind].filter(Boolean).join(" · ") + (task ? " · " : ""), "work-helper-name"));
    if (task) parts.append(node("span", task, "work-helper-task"));
    parts.append(node("span", timing, "work-helper-state"));
    line.replaceChildren(parts);
    documents.replaceChildren(documentButton(entry));
    // A failed or cancelled helper in the progress column stays until the Human closes it; its record stays under its query.
    if (dismiss) {
      const close = node("button", "", "work-helper-dismiss"); close.type = "button"; close.tabIndex = -1; close.append(svg(ICON.close));
      close.title = t("work.helper.dismiss", entry.name); close.setAttribute("aria-label", close.title);
      close.addEventListener("click", event => { event.stopPropagation(); dismiss(); });
      documents.append(close);
    }
    el._inner = [...documents.children];
  }
  // A row's own buttons are reached with Tab only from the row the keyboard is on, so the tree stays one Tab stop.
  const rove = (el, on) => { setAttr(el, "tabindex", on ? "0" : "-1"); for (const button of el._inner || []) setAttr(button, "tabindex", on ? "0" : "-1"); };
  // A session's role is the Human's own description of the work it owns, edited in place on its header and saved by the
  // host as that session's label (Human 2026-11-08, proposal "지휘자 역할 부여").
  const roleEdits = new Map(), roleKey = item => JSON.stringify([item.chatId, item.agentId]);
  // Each owner's own model menu (model-menu.js).
  const modelMenu = globalThis.AgentFactoryOwnerModelMenu({ t, vscode, node, root, roleKey, modelLabel, modelDetails });
  let latest;
  const repaint = () => latest && render(latest.view, latest.options);
  // The progress column's memory (Human 2026-11-17): each helper run's tone at the last repaint, so an ending is seen only
  // as it happens; when each run seen ending leaves (about five seconds, then a short fade unless motion is reduced); and
  // which queries' ended helpers the Human opened, kept only while this screen lives.
  const WORKING = ["running", "waiting", "input"], ENDED_BADLY = globalThis.AgentFactoryRunStatus.unsuccessful, HELPER_LINGER = 5000, HELPER_LEAVE = 240;
  const helperTones = new Map(), finishing = new Map();
  const leaveTime = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : HELPER_LEAVE;
  let seenRuns = new Set(), finishTimer, now = Date.now();
  // One timer repaints at the next moment a finished line starts to fade or leaves.
  function scheduleFinish() {
    clearTimeout(finishTimer);
    const leave = leaveTime(), moments = [...finishing.values()].flatMap(until => [until, until + leave]).filter(at => at > now);
    if (moments.length) finishTimer = setTimeout(repaint, Math.min(...moments) - now + 16);
  }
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
    latest = { view, options }; now = Date.now(); seenRuns = new Set();
    const perSession = Number.isSafeInteger(options.perSession) && options.perSession > 0 ? options.perSession : 5;
    // Each open conductor chat's primary session, called owners and reservations, from the host.
    const marks = new Map((Array.isArray(options.owners) ? options.owners : []).filter(item => item && typeof item.chatId === "string").map(item => [item.chatId, item]));
    const sessionCount = Number.isSafeInteger(options.sessionCount) && options.sessionCount > 0 ? options.sessionCount : 5;
    const active = document.activeElement, focused = root.contains(active) ? active.closest("[data-tree-key]") : undefined;
    const focusedEditor = [...roleEdits].find(([, edit]) => edit.input === active)?.[0];
    if (focused) focusedKey = focused.dataset.treeKey;
    const used = new Set(), ordered = [], layout = [], announcements = []; let entering = 0;
    // One area per owner: its header, a body with its query lines on the left and its working helpers on the right (Human
    // 2026-11-14, "왼쪽은 담당자 질의 오른쪽은 보조자 실행 현황"), and its activity line across both under them.
    function box(key, kind) {
      let entry = boxes.get(key);
      if (!entry) {
        const element = node("div", "", "work-owner"), body = node("div", "", "work-owner-body");
        const queries = node("div", "", "work-owner-queries"), helpers = node("div", "", "work-owner-helpers");
        const more = node("div", "", "work-helper-more");
        // The query lines scroll inside their owner, per-session lines tall, the thin bar shown only while pointed at (Human
        // 2026-11-30 b3bc1ad2, 2026-12-05 7ca7b728). As a chat's message list, the owner opens on its newest query and follows
        // new ones while the reader is within half a line of the end; once the reader scrolls up, a repaint leaves the place.
        const scroller = node("div", "", "work-owner-scroll");
        entry = { element, body, queries, helpers, more, scroller, stick: true }; boxes.set(key, entry);
        scroller.addEventListener("scroll", () => { entry.stick = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - (scroller.firstElementChild?.offsetHeight || 0) / 2 - 2; }, { passive: true });
      }
      setAttr(entry.element, "data-kind", kind); entry.children = []; entry.lines = []; entry.nested = new Map(); entry.helperLines = undefined; entry.open = undefined;
      layout.push([key, entry]); return entry;
    }
    // A row is rebuilt only when its signature changed. A row with moving marks passes `keep`: its content is updated in
    // place, so the activity beat and the helpers' dots keep running instead of starting over.
    function place(key, parent, level, signature, build, keep) {
      used.add(key); let el = rows.get(key);
      if (!el) { el = node("div"); rows.set(key, el); enter(el, entering++); }
      setAttr(el, "data-tree-key", key); setAttr(el, "data-parent-key", parent); setAttr(el, "role", "treeitem"); setAttr(el, "aria-level", String(level));
      if (el.style.getPropertyValue("--work-level") !== String(level - 1)) el.style.setProperty("--work-level", String(level - 1));
      const value = JSON.stringify(signature);
      if (el._signature !== value) {
        el._signature = value;
        if (!keep) el.replaceChildren();
        build(el);
        if (level === 1) columnsChanged = true;
      }
      ordered.push(el); return el;
    }
    // Only conductor sessions that hold at least one of the Human's own messages; internal reports are never queries.
    const branches = globalThis.AgentFactoryWorkTree(view).filter(branch => branch.item.kind === "conductor" && (branch.queries?.length || branch.item.registeredSession));
    // Sessions in number order, owners first; the owner set and the count pick the ones shown (owner-activity.js).
    const visible = visibleSessions(branches, options.visibleSessionIds, sessionCount);
    for (const { item, queries } of visible) {
      const key = JSON.stringify(["session", item.id]), foldId = JSON.stringify(["session-tree-v3", item.id]), folded = isFolded(foldId, false);
      const toggle = folded ? unfold(() => toggleGroup(foldId, folded)) : () => toggleGroup(foldId, folded);
      // The session's number replaces the runtime session suffix as its name.
      // The header carries no state of its own: every query row shows its state (Human 2026-11-08, message ac5165da).
      // Every query is listed; the setting is how many lines show at once, the older ones are scrolled to.
      const shown = queries.slice(-perSession), name = item.sessionNumber || conductorName(item);
      const edit = roleEdits.get(roleKey(item));
      // A helper belongs to its owner session: the header counts each helper still at work (running or waiting) once, with
      // the query it works for now; ended helpers, failed ones included, are read in the chat.
      // Each helper is judged by its latest run only: an older run left waiting for the Human does not count once a later
      // run of the same helper ended (Human 2026-11-14, "보조자 하나 대기 하고 있는데 저거 뭐임?").
      const latestRuns = new Map();
      // A worker entry leads with its active attempt (control-flow-model workersOf); every attempt is weighed here instead.
      for (const query of queries) for (const helper of (query.workers || []).flatMap(worker => worker.attempts?.length ? worker.attempts : [worker])) {
        if (!helper.agentId) continue;
        const known = latestRuns.get(helper.agentId);
        if (!known || time(helper.startedAt) >= time(known.helper.startedAt)) latestRuns.set(helper.agentId, { helper, query });
      }
      const working = new Map([...latestRuns].filter(([, run]) => WORKING.includes(stateOf(run.helper).tone))
        .map(([agentId, run]) => [agentId, { entry: helperEntry(item, run.helper), query: run.query }]));
      const byNumber = (a, b) => (a.entry.helper.helperNumber ?? Infinity) - (b.entry.helper.helperNumber ?? Infinity);
      const activeHelpers = [...working.values()].sort(byNumber);
      // The progress column beside the queries (Human 2026-11-17, "이렇게 히스토리 남는건 별로임"): the helpers at work, a
      // helper seen ending here as "✓ 완료" for about five seconds before it leaves, a failed helper of any query and a
      // cancelled one of the shown queries until the Human closes it with ×. A helper that had already ended well is not listed;
      // every ended helper stays under its query's "· 보조자 N".
      const shownIds = new Set(shown.map(query => query.id)), progress = [...activeHelpers];
      for (const [agentId, run] of latestRuns) {
        const state = stateOf(run.helper), runKey = JSON.stringify([agentId, run.helper.runId || ""]), before = helperTones.get(runKey);
        helperTones.set(runKey, state.tone); seenRuns.add(runKey);
        // A helper's change of state is told through the same status message as the owner's (helper screens H7).
        if (before && before !== state.tone) announcements.push(name + " · " + helperName(item, run.helper) + " · " + state.label);
        if (WORKING.includes(state.tone)) { finishing.delete(runKey); continue; }
        if (state.tone === "completed") {
          if (WORKING.includes(before) && !finishing.has(runKey) && ownerTabShown()) finishing.set(runKey, now + HELPER_LINGER);
          const until = finishing.get(runKey);
          if (until !== undefined && now < until + leaveTime()) progress.push({ entry: helperEntry(item, run.helper), query: run.query, runKey, leaving: now >= until });
          continue;
        }
        const dismissId = JSON.stringify(["helper-dismissed-v1", agentId, run.helper.runId || ""]);
        // A failed helper waits to be looked at however old its query is (live audit L3: the chat listed it first while the
        // tree, showing only the latest queries' helpers, left it out); a cancelled one only beside the shown queries.
        if (ENDED_BADLY.includes(state.tone) && (state.tone === "failed" || shownIds.has(run.query.id)) && !isFolded(dismissId, false)) {
          progress.push({ entry: helperEntry(item, run.helper), query: run.query, runKey, dismiss: () => toggleGroup(dismissId, false) });
        }
      }
      // A helper asking 사용자님 and a failed one come first, as in the chat's helper dock, so the "+N" line never hides
      // what waits to be looked at (live audit L3); the rest keep their number order.
      const attention = item => ({ input: 0, failed: 1 })[item.entry.state.tone] ?? 2;
      progress.sort((a, b) => attention(a) - attention(b) || byNumber(a, b));
      // The working helpers by the query each belongs to, for the queries that only wait for them.
      const waitingOn = new Map();
      for (const { entry, query } of activeHelpers) waitingOn.set(query.id, [...(waitingOn.get(query.id) || []), entry.name]);
      const owner = box(key, "owner");
      owner.element.toggleAttribute("data-folded", folded);
      if (owner.scroller.style.getPropertyValue("--work-query-rows") !== String(perSession)) owner.scroller.style.setProperty("--work-query-rows", String(perSession));
      // The marks the chat's session tab carried (Human 2026-11-15): a clock for the owner's own reservations, a dot for an
      // owner another owner called, and × to close every owner but the chat's first session.
      const mark = marks.get(item.chatId), primary = mark?.primaryAgentId;
      const closable = Boolean(item.chatId && item.agentId && primary && item.agentId !== primary);
      const reserved = (mark?.reservations || []).filter(entry => entry && entry.owner === item.agentId && typeof entry.dueAt === "string");
      const called = Array.isArray(mark?.mentioned) && mark.mentioned.includes(item.agentId);
      const close = closable ? () => vscode.postMessage({ type: "work.session.close", chatId: item.chatId, agentId: item.agentId }) : undefined;
      // Every owner of a conductor chat, its first session included, resets its own conversation alone (Human 2026-11-15,
      // message fcda0521); the host asks first.
      const resettable = Boolean(item.chatId && item.agentId && primary);
      // Whether the owner is at work shows on its header, where the eye lands first, even with the owner folded (Human
      // 2026-11-15, message 8af15088: "담당자가 현재 작업을 하고 있는지 안하는지 … 가시성이 떨어짐"). A still tag, no motion.
      const activity = currentActivity(queries, waitingOn, activeHelpers.length);
      const ownerState = activity.tone === "running" ? "working" : activity.helpers ? "helpers" : activity.tone === "input" ? "input"
        : activity.tone === "failed" ? "failed" : activity.tone === "waiting" ? "queued" : "idle";
      setAttr(owner.element, "data-owner-state", ownerState);
      const stoppable = ownerState === "working" && Boolean(item.chatId && item.agentId) && !soloist(item);
      if (!stoppable) settlePress(stopping, roleKey(item));
      // Each owner, the chat's first session included, compacts its own conversation now beside ↺ (Human 2026-11-16, message
      // cc65f550). It needs no confirmation; a working owner and a provider that cannot compact in place keep it disabled.
      const compactState = !resettable ? "" : (mark?.compacting || []).includes(item.agentId) ? "compacting"
        : providerOf(item) && !COMPACTING_PROVIDERS.includes(providerOf(item)) ? "unsupported" : ownerState === "working" ? "working" : "ready";
      const chosenModel = item.chatId && item.agentId ? mark?.sessionModels?.[item.agentId] : undefined;
      const ownModel = item.chatId && item.agentId && !soloist(item) ? [chosenModel || null, (mark?.models || []).join(" "),
        [chosenModel?.model, chosenModel?.helpers?.work?.model, chosenModel?.helpers?.workLight?.model, mark?.helperDefaults?.work?.model, mark?.helperDefaults?.workLight?.model].map(model => model ? [model, options.modelAliases?.[model] ?? null] : null)] : null;
      const session = place(key, "", 1, [ownerState, name, folded, item.model, item.modelLabel, item.provider, item.reasoningEffort, ownModel, item.context?.used, item.context?.window, shown.length, queries.length, item.chatTitle, item.sessionId, item.sessionLabel, Boolean(edit), closable, resettable, reserved, called, compactState, stoppable, stopping.has(roleKey(item))], el => {
        el.className = "flow-node work-row work-session work-group"; el.dataset.kind = "conductor";
        const head = node("div", "", "work-session-head"), fold = foldButton(folded, toggle, name); head.append(fold, ownerStateMark(ownerState));
        // Every header is an owner, so the word "담당자" is not repeated before its number (Human 2026-11-25, message 1e56f39c).
        const title = node("span", name, "work-session-name");
        title.title = [item.chatTitle || item.title, item.sessionId || item.identity || item.agentId].filter(Boolean).join(" · ") + "\n" + modelDetails(item);
        const notes = [];
        if (called) notes.push(t("sessionTabs.mentioned"));
        for (const entry of reserved) notes.push(t("sessionTabs.reserved", new Date(entry.dueAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), entry.note || "")
          + " · " + t("ownerRoom.reservation.importance." + (["high", "normal", "low"].includes(entry.importance) ? entry.importance : "normal")));
        if (notes.length) title.title += "\n" + notes.join("\n");
        // Only the session's total query count (Human 2026-11-08, message 521cb8e0).
        const count = node("span", "", "work-query-count"); count.append(svg(ICON.queries, "work-query-count-icon"), String(queries.length));
        count.title = t("work.queries", queries.length); count.setAttribute("role", "img"); count.setAttribute("aria-label", count.title);
        // The working helpers are listed on the right of the owner's body, so the header no longer counts them (Human 2026-11-14).
        const signs = node("span", "", "work-owner-signs");
        if (reserved.length) signs.append(clockMark());
        if (called) signs.append(callMark());
        if (notes.length) { signs.title = notes.join("\n"); signs.setAttribute("role", "img"); signs.setAttribute("aria-label", signs.title); title.append(signs); }
        // The marks sit inside the number, so the header columns stay aligned across owners.
        // No word tag for work in the header (Human 2026-11-25, message 61be19b4: "작업 중이라는 태그 필요 없음"): the dot
        // before the number tells the state and the activity line under the queries tells what the owner is doing.
        const model = ownModel ? modelMenu.button(item, name, mark, options.modelAliases) : modelLabel(item);
        // The model button comes after the owner's buttons in the document, so ■ stays the first Tab stop after the fold
        // (Human 2026-11-17); the stylesheet still draws it in the model column.
        head.append(title, ...(ownModel ? [] : [model]), contextMeter(item.context), count);
        if (ownerState === "input") head.append(ownerStateMark(ownerState, true));
        if (edit) head.append(edit.element);
        else if (item.chatId && item.agentId && !soloist(item)) {
          const role = node("button", item.sessionLabel || t("work.sessionRole.add"), "work-session-label work-session-role"); role.type = "button"; role.tabIndex = -1;
          role.toggleAttribute("data-empty", !item.sessionLabel); role.title = item.sessionLabel || t("work.sessionRole.add");
          role.setAttribute("aria-label", t("work.sessionRole.edit", name));
          role.addEventListener("click", event => { event.stopPropagation(); editRole(item, name); });
          head.append(role);
        }
        // The fold, then the owner's own stop, are reached with Tab from the focused header.
        el._inner = [fold];
        if (stoppable) { const stop = stopButton(item, name); head.append(stop); el._inner.push(stop); }
        if (compactState) head.append(compactButton(item, name, compactState));
        if (resettable) {
          const reset = node("button", "", "work-owner-reset"); reset.type = "button"; reset.tabIndex = -1;
          reset.title = t("sessionTabs.reset", name); reset.setAttribute("aria-label", reset.title);
          reset.append(svg("M3 8a5 5 0 1 1 5 5M3 4v4h4"));
          reset.addEventListener("click", event => { event.stopPropagation(); vscode.postMessage({ type: "work.session.reset", chatId: item.chatId, agentId: item.agentId }); });
          head.append(reset);
        }
        if (closable) {
          // The owner leaves the chat as a single, the same session in a chat of its own (사용자님 2026-12-05).
          const detach = node("button", "", "work-owner-detach"); detach.type = "button"; detach.tabIndex = -1; detach.append(svg(ICON.detach));
          detach.title = t("ownerMove.detach", name); detach.setAttribute("aria-label", detach.title);
          detach.addEventListener("click", event => { event.stopPropagation(); vscode.postMessage({ type: "work.session.detach", chatId: item.chatId, agentId: item.agentId }); });
          head.append(detach);
          // Delete on the focused owner does the same.
          const closer = node("button", "", "work-owner-close"); closer.type = "button"; closer.tabIndex = -1; closer.append(svg(ICON.close));
          closer.title = t("sessionTabs.close", name); closer.setAttribute("aria-label", closer.title);
          closer.addEventListener("click", event => { event.stopPropagation(); close(); });
          head.append(closer);
        }
        if (ownModel) { head.append(model); el._inner.push(model); }
        el.append(head);
      });
      setAttr(session, "aria-expanded", String(!folded)); session._select = toggle; session._toggle = toggle; session._roleKey = roleKey(item); session._close = close;
      if (edit && document.activeElement !== edit.input && !edit.saving && edit.element.isConnected && focusedEditor === roleKey(item)) edit.input.focus({ preventScroll: true });
      owner.children.push(session);
      // Announced when what the owner does changes, not when only its time moves on.
      const said = activity.steady ?? activity.text;
      if (announced.has(key) && announced.get(key) !== said) announcements.push(name + " · " + activity.text);
      announced.set(key, said);
      if (folded) continue;
      // A question on an older query was answered by the Human's next query to the same owner: it reads as answered, not
      // as still waiting; only the latest query can still wait for the Human (Human 2026-11-15, "중간에 ? 가 남아있는게좀 이상").
      const superseded = new Set(queries.slice(0, -1).map(query => query.id));
      const ownState = query => { const state = stateOf(query);
        return state.tone === "input" && superseded.has(query.id) ? { ...state, tone: "completed", outcome: "answered", label: t("work.outcome.answered") } : state; };
      queries.forEach(query => {
        const queryState = queryOutcome(query, ownState(query)), date = new Date(query.queryAt || ""), known = Number.isFinite(date.getTime()), linked = Boolean(query.chatId && query.messageId);
        // Only the owner's own work spins: a query waiting for helpers keeps a still mark and ends with "→ A02-8" (Human
        // 2026-11-15, "화면 이상하다"). The spinning mark stays on the query the owner works on now.
        const waitsFor = helperWait(query, queryState, waitingOn), shownState = waitsFor ? { ...queryState, tone: "waiting" } : queryState;
        // No per-query helper list to open (Human 2026-11-18, message 42fe1523: "보조자 남기지 말고 접었다 폈다 하는것도 삭제").
        const queryKey = JSON.stringify([key, query.id]);
        const canCancel = !soloist(item) && cancellable(query, shownState.tone, waitsFor);
        if (!canCancel) settlePress(cancelling, query.id);
        // A query line names no helper: the helpers at work are listed beside the queries, and their results are read in the
        // chat (Human 2026-11-12, proposal "작업 탭은 현재 수·상태, 결과는 채팅 박스").
        const answer = query.interviewAnswer;
        const queryTitle = answer ? t("work.interviewAnswer", answer.optionNumber, answer.optionLabel)
          + (answer.questionTotal > 1 ? t("work.interviewQuestion", answer.questionNumber, answer.questionTotal) : "") : query.title;
        const row = place(queryKey, key, 2, [queryTitle, shownState.tone, shownState.kind, queryState.label, queryState.outcome, queryState.detail, query.queryAt, query.model, query.reasoningEffort, query.activity || query.detail, linked, waitsFor, canCancel, cancelling.has(query.id)], el => {
          el.className = "flow-node work-row work-session work-result-request"; el.dataset.kind = "request";
          // Each line is the query and its state (Human 2026-12-05, message 7ca7b728): the shared state mark leads it in place of
          // the ">" mark (2026-11-26, 982b6348); a query that only waits for its helpers keeps their three dots.
          const head = node("div", "", "work-session-head work-fields-head work-query-head");
          const status = node("div", "", "work-query-status"), icon = node("span", "", "work-state work-query-icon");
          if (waitsFor) workerIcon(icon, "helper", pulseMark());
          else { icon.append(globalThis.AgentFactoryComponents.stateMark({ kind: shownState.kind || MARK_KINDS[shownState.tone] || "unknown" })); icon.setAttribute("role", "img"); icon.setAttribute("aria-label", icon.title = queryState.label); }
          status.append(icon); head.append(status);
          // The line drops the leading call marks and names attachments shortly; the tooltip and the accessible name keep the
          // message as sent.
          const title = node("button", lineText(queryTitle), "work-query-title"); title.type = "button"; title.tabIndex = -1;
          title.title = queryTitle + (answer ? "\n" + query.title : "") + "\n" + modelDetails(query) + (known ? "\n" + date.toLocaleString() : ""); title.setAttribute("aria-label", title.title);
          if (linked) title.addEventListener("click", () => reveal(query)); else title.disabled = true;
          // The outcome's word, then the time sent (today) or the date, faint at the line's end as in a compact chat.
          const meta = node("span", "", "work-query-meta");
          meta.title = [queryState.label, queryState.detail, query.activity || query.detail, known ? date.toLocaleString() : ""].filter(Boolean).join("\n");
          // A plain "완료" says what the state mark already says, so only a word that adds to the mark is written.
          if (queryState.label && (queryState.outcome || shownState.tone !== "completed")) meta.append(node("span", queryState.label, "work-query-outcome"));
          if (known) meta.append(node("time", date.toDateString() === new Date().toDateString() ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })
            : date.toLocaleDateString([], { month: "numeric", day: "numeric" }), "work-query-time"));
          const text = node("div", "", "work-query-text"); text.append(title);
          text.append(meta);
          if (waitsFor) { const helpers = node("span", "", "work-query-helpers"); helpers.append(svg(ICON.arrow, "work-arrow-icon"), waitsFor.join(", ")); helpers.title = arrow(waitsFor); helpers.setAttribute("aria-label", helpers.title); text.append(helpers); }
          el._inner = [];
          if (canCancel) { const cancel = cancelButton(query); text.append(cancel); el._inner.push(cancel); }
          head.append(text); el.append(head);
        });
        setAttr(row, "data-state-tone", shownState.tone); row.toggleAttribute("data-helper-wait", Boolean(waitsFor));
        if (queryState.outcome) setAttr(row, "data-outcome", queryState.outcome); else row.removeAttribute("data-outcome");
        const working = waitsFor ? "helper" : shownState.tone === "running" && query.executionStatus === "running" ? "owner" : "";
        if (working) setAttr(row, "data-working", working); else row.removeAttribute("data-working"); setAttr(row, "data-status", String(query.status));
        row.removeAttribute("aria-expanded");
        row._select = linked ? () => reveal(query) : undefined; row._toggle = undefined; changed(row, queryState.label);
        // Delete on a waiting query cancels it, as ✕ does.
        row._close = canCancel ? () => cancelQuery(query) : undefined;
        owner.lines.push(row);
      });
      // Each helper at work (running, waiting or asking) on its own line: "A02-1 · 개발 · 작업 제목 · 진행 중 · 3분". Ended
      // helpers are read in the chat. The list keeps to the query lines' height: a last "+N명" line counts the rest, and an
      // owner without working helpers has no helper column at all. Choosing a helper opens its box in the owner's message, as the
      // header's helper count did; pointing at it shows the same details.
      const fits = progress.length > perSession ? perSession - 1 : progress.length;
      const rest = progress.slice(fits), helperRows = [];
      progress.slice(0, fits).forEach(({ entry, query, leaving, dismiss }) => {
        const linked = Boolean(query.chatId && query.messageId);
        const task = oneLine(lineText(entry.helper.title)), timing = " · " + [entry.state.label, entry.took].filter(Boolean).join(" · ");
        const text = [entry.name, entry.kind, task, entry.state.label, entry.took].filter(Boolean).join(" · ");
        // The time, the live step and the context in the tooltip move on their own; they are written into the line below.
        const row = place(JSON.stringify([key, "helper", entry.helper.agentId]), key, 2, [entry.name, entry.kind, entry.role, task, entry.state.tone, entry.state.label, linked, entry.helper.runId, entry.helper.model, Boolean(dismiss)], el => {
          el.className = "flow-node work-row work-session work-helper"; setAttr(el, "data-kind", "helper");
          // The helper's kind is its word ("개발", "탐색"); no colour per kind (helper screens H4, Human 2026-12-03 3bd26b1a).
          setAttr(el, "data-helper-role", entry.role);
          helperLine(el, entry, task, timing, dismiss);
        }, true);
        setText(row.querySelector(".work-helper-state"), timing); setAttr(row, "title", helperDetails(entry)); setAttr(row, "aria-label", text);
        setAttr(row, "data-state-tone", entry.state.tone); row.removeAttribute("aria-expanded"); row.toggleAttribute("data-linked", linked);
        // A finished helper fades out at the end of its five seconds; a failed one closes with × or Delete.
        row.toggleAttribute("data-leaving", Boolean(leaving));
        row._select = linked ? () => reveal(query, entry.helper.agentId) : undefined; row._toggle = undefined; row._close = dismiss; changed(row, entry.state.label);
        helperRows.push(row);
      });
      setText(owner.more, t("work.helpers.more", rest.length)); setAttr(owner.more, "title", rest.map(({ entry }) => helperDetails(entry)).join("\n\n"));
      // "+N명" is a row of the tree too (helper screens H7): reached with the arrow keys, its tooltip names the rest.
      if (rest.length) {
        const moreKey = JSON.stringify([key, "helpers-more"]);
        used.add(moreKey); rows.set(moreKey, owner.more); ordered.push(owner.more);
        setAttr(owner.more, "data-tree-key", moreKey); setAttr(owner.more, "data-parent-key", key);
        setAttr(owner.more, "aria-label", [t("work.helpers.more", rest.length), ...rest.map(({ entry }) => entry.name + " · " + entry.state.label)].join(", "));
      }
      owner.helperLines = [...helperRows, ...(rest.length ? [owner.more] : [])];
      // The activity line sits under the newest query, where a chat shows what is happening now (Human 2026-11-15, message
      // eb38ae5e: "여기는 담당자의 채팅영역"). Pointing at it or focusing it shows the whole sentence; choosing it opens the
      // query it describes.
      const linked = Boolean(activity.query?.chatId && activity.query?.messageId);
      // Passing time alone does not rebuild the line ("steady" leaves it out); the time is written into its text below.
      const line = place(JSON.stringify([key, "activity"]), key, 2, [ownerState, activity.tone, activity.label, activity.lead, activity.icon, activity.detail, activity.steady ?? activity.text, Boolean(activity.extras), activity.helpers, linked, name], el => {
        el.className = "flow-node work-row work-session work-activity"; setAttr(el, "data-kind", "activity");
        let head = el.firstElementChild, lead = head?.firstElementChild, text = lead?.nextElementSibling;
        if (!head) { head = node("div", "", "work-session-head work-activity-head"); lead = node("span", "", "work-activity-lead"); text = node("span", "", "work-activity-text"); head.append(lead, text); el.append(head); }
        // The moving mark sits on this line, where "수행 중 · …" is told, not on the header tag (Human 2026-11-15, message
        // c885cc25: "헤더에 애니메이션이 아니라 수행 중 이런 부분 저기에 애니메이팅을 둬야지"), in the query lines' state column
        // so the words start where the queries' titles start. A beat already running stays while the words after it change,
        // so it never starts over.
        const beat = ["working", "helpers", "queued"].includes(ownerState) ? lead.querySelector(":scope > .work-activity-beat") || activityBeat() : undefined;
        for (const child of [...lead.childNodes]) if (child !== beat) child.remove();
        if (beat && !beat.parentNode) { beat.setAttribute("aria-hidden", "true"); lead.append(beat); }
        text.replaceChildren();
        // No progress mark: the state is told by its words, and the running query line already spins (Human 2026-11-14,
        // "저 동글뱅이는 없는게 맞을듯").
        // A concrete running activity stands alone, without its state word (lead false); other states lead with theirs.
        const leads = activity.label && activity.lead !== false;
        if (leads) text.append(node("span", activity.label, "work-activity-state"));
        if (activity.label && activity.detail) {
          if (leads) text.append(node("span", " · ", "work-activity-separator"));
          if (activity.icon) text.append(svg(activity.icon, "work-activity-kind", 24));
          const detail = node("span", activity.helpers ? activity.helpers.join(", ") : activity.detail, "work-activity-detail");
          if (activity.helpers) detail.prepend(svg(ICON.arrow, "work-arrow-icon"));
          text.append(detail);
        } else if (!leads) text.append(node("span", activity.extras ? activity.text.slice(0, -(activity.extras.length + 3)) : activity.text, "work-activity-state"));
        if (activity.extras) text.append(node("span", " · " + activity.extras, "work-activity-extras"));
      }, true);
      if (activity.extras) setText(line.querySelector(".work-activity-extras"), " · " + activity.extras);
      setAttr(line, "title", activity.text); setAttr(line, "aria-label", t("work.activity.label", name, activity.text));
      setAttr(line, "data-state-tone", activity.tone); line.removeAttribute("aria-expanded"); line.toggleAttribute("data-linked", linked); line.toggleAttribute("data-helper-wait", Boolean(activity.helpers));
      // One sibling set per owner in reading order, as in a chat: the query lines, the activity line under the newest one,
      // then the helpers and "+N명" (shared/components/list-row.js treeSet).
      globalThis.AgentFactoryComponents.treeSet([...owner.lines, line, ...owner.helperLines], 2);
      line._select = linked ? () => reveal(activity.query) : undefined; line._toggle = undefined;
      owner.children.push(line);
    }
    // The owners' room opens from the chat's message box (Human 2026-11-15). The closed owners open from the bar's toggle,
    // as a list right under it. Owners past the owner count have no list of their own: they take no message or mention
    // until the count shows them again (Human 2026-11-25, messages 75050906 and 859e1d2f: "숨긴 담당자라는건 불필요할 듯").
    const closed = branches.filter(branch => branch.item.sessionClosed && !soloist(branch.item)), groups = [];
    for (const [groupKind, members, titleKey] of [["closed", closed, "work.owners.closed"]]) {
      if (!members.length) continue;
      // Folded until opened: the group is kept in the collapse set only while it is open.
      const key = JSON.stringify([groupKind + "-sessions"]), openId = JSON.stringify([groupKind + "-sessions-open-v1"]), expanded = isFolded(openId, false);
      const toggle = expanded ? () => toggleGroup(openId, expanded) : unfold(() => toggleGroup(openId, expanded));
      groups.push({ kind: groupKind, count: members.length, open: expanded, toggle, id: "work-owner-group-" + groupKind });
      if (!expanded) continue;
      const holder = box(key, "group"); holder.open = true;
      setAttr(holder.element, "id", "work-owner-group-" + groupKind); setAttr(holder.element, "role", "group"); setAttr(holder.element, "aria-label", t(titleKey, members.length));
      members.forEach(({ item, queries }) => {
        const name = item.sessionNumber || conductorName(item);
        const row = place(JSON.stringify([key, item.id]), "", 1, [name, item.sessionLabel, queries.length], el => {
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
        row._select = () => host.openDetail?.(item); row._toggle = undefined;
        holder.lines.push(row);
      });
    }
    for (const [key, el] of rows) if (!used.has(key)) { if (el.dataset.parentKey === "") columnsChanged = true; el.remove(); rows.delete(key); }
    // Runs no longer listed are forgotten; a finished line past its time is dropped.
    for (const runKey of [...helperTones.keys()]) if (!seenRuns.has(runKey)) helperTones.delete(runKey);
    for (const [runKey, until] of [...finishing]) if (!seenRuns.has(runKey) || now >= until + leaveTime()) finishing.delete(runKey);
    scheduleFinish();
    // The bar acts on each conductor chat with owners in this list; a chat's "+" waits until its new owner appears.
    const conductorChats = new Map();
    for (const { item } of branches) if (item.chatId && !soloist(item) && !conductorChats.has(item.chatId)) conductorChats.set(item.chatId, { chatId: item.chatId, title: item.chatTitle || conductorName(item), count: 0 });
    for (const { item } of branches) if (conductorChats.has(item.chatId)) conductorChats.get(item.chatId).count++;
    ownerBar.render([...conductorChats.values()], groups, options.sessionLimit);
    ownerBar.ask();
    // The opened lists sit right under the bar, above the owners.
    layout.sort((a, b) => (a[1].element.dataset.kind === "group" ? 0 : 1) - (b[1].element.dataset.kind === "group" ? 0 : 1));
    const sessions = ordered.filter(el => el.dataset.parentKey === "");
    globalThis.AgentFactoryComponents.treeSet(sessions, 1);
    // Moves only what is out of place, so focus, hover and running animations survive a repaint.
    const arrange = (parent, items) => {
      for (const child of [...parent.children]) if (!items.includes(child)) child.remove();
      let following = null;
      for (const el of [...items].reverse()) { if (el.parentElement !== parent || el.nextSibling !== following) parent.insertBefore(el, following); following = el; }
    };
    const shownBoxes = new Set(layout.map(([key]) => key));
    for (const key of [...boxes.keys()]) if (!shownBoxes.has(key)) { boxes.get(key).element.remove(); boxes.delete(key); }
    for (const [, entry] of layout) {
      const [head, ...after] = entry.children, open = entry.open ?? !entry.element.hasAttribute("data-folded");
      // An opened list of closed owners has no header row; the bar's toggle names it.
      if (!head) { arrange(entry.body, entry.lines); arrange(entry.element, [entry.body]); continue; }
      if (open && entry.helperLines) {
        // An owner reads like its chat (Human 2026-11-15, message eb38ae5e): the query lines on the left with the activity
        // line under the newest one, and the working helpers on the right.
        // The query lines scroll in their own area; the activity line stays under it.
        const opening = !entry.scroller.isConnected;
        arrange(entry.scroller, entry.lines.flatMap(row => [row, ...(entry.nested.get(row) || [])]));
        arrange(entry.queries, [...(entry.lines.length ? [entry.scroller] : []), ...after]); arrange(entry.helpers, entry.helperLines); arrange(entry.body, [entry.queries, entry.helpers]);
        arrange(entry.element, [head, entry.body]);
        if (opening) entry.stick = true;
        continue;
      } else arrange(entry.body, open ? entry.lines : []);
      arrange(entry.element, open ? [head, entry.body, ...after] : [head]);
    }
    arrange(root, layout.length ? layout.map(([, entry]) => entry.element) : [empty]);
    for (const [, entry] of layout) pin(entry);
    if (root.parentElement && live.previousElementSibling !== root) root.after(live);
    // In the control center the actions join the header row after ↻; elsewhere they stay above the owners.
    const header = document.getElementById("control-tools");
    if (header) { if (bar.parentElement !== header) header.append(bar); }
    else if (root.parentElement && bar.nextElementSibling !== root) root.before(bar);
    if (announcements.length) live.textContent = announcements.join("\n");
    if (!rows.has(focusedKey)) focusedKey = ordered[0]?.dataset.treeKey;
    for (const el of ordered) rove(el, el.dataset.treeKey === focusedKey);
    setAttr(root, "tabindex", ordered.length ? "-1" : "0");
    alignColumns();
    if (focused && !focusedEditor && !root.contains(document.activeElement)) (rows.get(focusedKey) || root).focus({ preventScroll: true });
  }
  // An owner that follows its newest query is kept at the end of its query lines.
  function pin(entry) { const scroller = entry.scroller; if (entry.stick && scroller.isConnected && scroller.scrollTop !== scroller.scrollHeight - scroller.clientHeight) scroller.scrollTop = scroller.scrollHeight; }
  root.addEventListener("click", event => {
    const el = event.target.closest("[data-tree-key]");
    if (el && !event.target.closest("button")) el._select?.();
  });
  // The line the keyboard or a click lands on becomes the tree's one Tab stop at once, with its own buttons after it.
  root.addEventListener("focusin", event => {
    const el = event.target.closest?.("[data-tree-key]"), key = el?.dataset.treeKey;
    if (!el || rows.get(key) !== el || key === focusedKey) return;
    const previous = rows.get(focusedKey); if (previous) rove(previous, false);
    focusedKey = key; rove(el, true);
  });
  root.addEventListener("keydown", event => {
    // A row's own button moves through the tree with ↑, ↓, Home and End as its row does (live audit L14); it keeps Enter,
    // Space and ← → for itself, and a field or a menu button keeps every key.
    const el = event.target.closest?.("[data-tree-key]");
    if (!el || rows.get(el.dataset.treeKey) !== el) return;
    if (event.target !== el && (event.target.tagName !== "BUTTON" || event.target.getAttribute("role") === "combobox" || ["menu", "listbox", "true"].includes(event.target.getAttribute("aria-haspopup"))
      || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))) return;
    const visible = [...root.querySelectorAll("[data-tree-key]")], index = visible.indexOf(el); let target;
    if (event.key === "ArrowDown") target = visible[index + 1];
    else if (event.key === "ArrowUp") target = visible[index - 1];
    else if (event.key === "Home") target = visible[0];
    else if (event.key === "End") target = visible.at(-1);
    else if (event.key === "ArrowRight") { if (el.getAttribute("aria-expanded") === "false") el._toggle?.(); else target = visible[index + 1]?.dataset.parentKey === el.dataset.treeKey ? visible[index + 1] : undefined; }
    else if (event.key === "ArrowLeft") { if (el.getAttribute("aria-expanded") === "true") el._toggle?.(); else target = rows.get(el.dataset.parentKey); }
    else if (["Enter", " "].includes(event.key)) el._select?.();
    else if (event.key === "Delete" && el._close) el._close();
    else return;
    event.preventDefault();
    if (target) { focusedKey = target.dataset.treeKey; for (const value of visible) rove(value, value === target); target.focus(); }
  });
  // Header columns (name | number | model | context | count) take the widest text of each column across the sessions, so every
  // column starts at the same place in every header (Human 2026-11-08, message 3fe51a43). A hidden tab measures nothing;
  // the observer measures again once it is shown, and again when fonts finish loading.
  const columns = { kind: ".work-session-kind", name: ".work-session-name", model: ".work-run-model", context: ".work-context", count: ".work-query-count" };
  // A repaint measures again only when a header row was rebuilt; every width is read before any is written, so one
  // layout serves all five columns instead of one forced layout per column.
  function alignColumns(force) {
    if (!force && !columnsChanged) return;
    if (!root.isConnected || !root.getClientRects().length) return;
    columnsChanged = false;
    const widths = Object.entries(columns).map(([column, selector]) => {
      let width = 0;
      for (const el of root.querySelectorAll('[data-kind="conductor"] > .work-session-head > ' + selector)) {
        const range = document.createRange(); range.selectNodeContents(el); width = Math.max(width, Math.ceil(range.getBoundingClientRect().width));
      }
      return [column, width ? width + "px" : ""];
    });
    for (const [column, value] of widths) if (root.style.getPropertyValue("--work-column-" + column) !== value) root.style.setProperty("--work-column-" + column, value);
  }
  // A tab shown again lays its owners out again: owners following their newest query return to it.
  if (typeof ResizeObserver === "function") new ResizeObserver(() => { alignColumns(true); for (const entry of boxes.values()) if (entry.scroller) pin(entry); }).observe(root);
  document.fonts?.ready.then(() => alignColumns(true));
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
