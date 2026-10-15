(function () {
  "use strict";
  // The control center's first view: one row per domain. A row shows the domain's current performer (one logical
  // performer, or "contested" when several act at once), what it is doing, its status and the latest result. Earlier
  // performers, sessions and model details are disclosed in the selected domain's detail. Read-only over the team
  // roster and recorded tasks: nothing is renamed, merged, moved or deleted here.
  globalThis.AgentFactoryDomainCenter = function ({ container, toolbar, vscode, language, openTask, listWidth, saveListWidth }) {
    const ko = language.startsWith("ko");
    const label = (k, e) => ko ? k : e;
    let team, registry, entries = [], loaded = false, error = "", selectedId, view = "list", query = "", statusFilter = "all";
    // The chosen list width in the split view; undefined means the panes share the width. Kept by the host's saved state.
    let chosenListWidth = Number.isFinite(listWidth) ? listWidth : undefined;
    const open = new Set();
    let rowButtons = new Map(), listScroll = 0, listNode;
    const statuses = {
      decision: { symbol: "!", text: label("결정 필요", "Decision needed"), rank: 0 },
      failed: { symbol: "×", text: label("실패", "Failed"), rank: 1 },
      contested: { symbol: "⇄", text: label("수행자 경합", "Contested"), rank: 2 },
      running: { symbol: "●", text: label("실행 중", "Running"), rank: 3 },
      waiting: { symbol: "◷", text: label("대기", "Waiting"), rank: 4 },
      done: { symbol: "✓", text: label("완료", "Completed"), rank: 5 },
      idle: { symbol: "○", text: label("유휴", "Idle"), rank: 6 },
      unhired: { symbol: "◌", text: label("미고용", "Not hired"), rank: 7 }
    };
    const profiles = { work: label("전문가", "Expert"), workLight: label("작업자", "Worker"), explore: label("탐색자", "Explorer"), scribe: label("기록자", "Scribe"), verification: label("검증자", "Validator") };
    const runStates = { completed: label("완료", "Completed"), failed: label("실패", "Failed"), cancelled: label("취소됨", "Cancelled"), "runtime-error": label("실행 오류", "Runtime error"),
      "needs-human-decision": label("결정 필요", "Decision needed"), running: label("실행 중", "Running"), starting: label("시작 중", "Starting"), queued: label("대기", "Queued"), accepted: label("접수됨", "Accepted") };
    const holds = { busy: label("실행 중", "running"), queued: label("대기열", "queued"), "waiting-human": label("사용자님 결정 대기", "waiting for your decision"), uncertain: label("상태 확인 필요", "state uncertain"), failed: label("실패", "failed") };
    function el(tag, text, cls) { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; }
    /** Decorative inline icon in the shared search/select design; absent where the document has no SVG namespace. */
    function icon(path) {
      if (typeof document.createElementNS !== "function") return el("span");
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", path); svg.append(p); return svg;
    }
    function when(value) { const time = Date.parse(value || ""); return Number.isFinite(time) ? new Date(time).toLocaleString(ko ? "ko" : "en") : "—"; }
    const active = worker => worker.availability && worker.availability !== "idle" || (worker.currentTasks || []).length > 0;
    const lastAt = worker => worker.latestRun?.updatedAt || worker.latestRun?.acceptedAt || "";
    function taskTitle(run) {
      if (!run) return "";
      const entry = entries.find(item => item.id === run.workflowId);
      return entry?.tasks?.find(task => task.id === run.taskId)?.title || run.taskId || "";
    }
    const ACTIVE = new Set(["decision", "failed", "contested", "running", "waiting"]);
    const runAt = run => run?.updatedAt || run?.finishedAt || run?.startedAt || run?.acceptedAt || "";
    /** The recorded result line of a run: the report's highlight, else its summary, else nothing. */
    function resultLine(run) {
      const recorded = entries.flatMap(e => e.tasks || []).flatMap(task => task.runs || []).find(r => r.runId === run?.runId && r.agentId === run?.agentId);
      return recorded?.result?.highlight || recorded?.result?.summary || "";
    }
    /** Every recorded task of a domain (by allocation domain or by a member's run), latest activity first. */
    function domainTasks(domain) {
      const members = new Set(domain.members.map(w => w.agentId));
      const out = [];
      for (const entry of entries) for (const task of entry.tasks || []) {
        const runs = (task.runs || []).filter(r => members.has(r.agentId));
        if (!runs.length && task.domain !== domain.id && task.domain !== domain.name) continue;
        const latest = [...runs].sort((a, b) => runAt(b).localeCompare(runAt(a)))[0];
        out.push({ workflowId: entry.id, id: task.id, title: task.title || task.id, state: task.workStatus || "", runs, latest, at: runAt(latest) || entry.updatedAt || "" });
      }
      return out.sort((a, b) => b.at.localeCompare(a.at));
    }
    /** Group the roster by domain; earlier members stay in the domain's history, never counted as current. */
    function domains() {
      const workers = (team?.status === "ok" ? team.workers || [] : []).filter(worker => !worker.removed && worker.role !== "main");
      const names = new Map((registry?.domains || team?.domains?.map(d => ({ id: d.domainId, name: d.name })) || []).filter(d => !d.provisional).map(d => [d.id, d.name]));
      for (const worker of workers) if (worker.domain?.domainId && !names.has(worker.domain.domainId)) names.set(worker.domain.domainId, worker.domain.name || worker.domain.domainId);
      return [...names].map(([id, name]) => {
        const members = workers.filter(worker => worker.domain?.domainId === id).sort((a, b) => lastAt(b).localeCompare(lastAt(a)));
        const acting = members.filter(active);
        const current = acting.length === 1 ? acting[0] : acting.length ? null : members[0] || null;
        const earlier = members.filter(worker => worker !== current && !acting.includes(worker));
        const focus = current || acting[0];
        const holds = acting.flatMap(worker => worker.availability ? [worker.availability] : []);
        const failed = (focus?.attention || []).length > 0 || ["failed", "runtime-error"].includes(focus?.latestRun?.status);
        const status = !members.length ? "unhired" : acting.length > 1 ? "contested" : holds.includes("waiting-human") ? "decision"
          : failed && !acting.length ? "failed" : holds.includes("busy") || holds.includes("uncertain") ? "running" : holds.includes("queued") ? "waiting"
          : focus?.latestRun?.status === "completed" ? "done" : "idle";
        const task = (focus?.currentTasks || [])[0] || (focus?.queuedTasks || [])[0] || null;
        return { id, name, members, acting, current, earlier, status, task, recent: focus?.latestRun || null, focus };
      });
    }
    function matches(domain) {
      if (statusFilter === "attention" && !["decision", "failed", "contested"].includes(domain.status)) return false;
      if (["running", "waiting", "unhired"].includes(statusFilter) && domain.status !== statusFilter) return false;
      if (!query) return true;
      const text = [domain.name, ...domain.members.map(w => w.agentId), domain.task?.title, taskTitle(domain.recent)].filter(Boolean).join(" ").toLocaleLowerCase();
      return text.includes(query.toLocaleLowerCase());
    }
    function performerLine(domain) {
      if (!domain.members.length) return label("미고용 — 고용 합의 필요", "Not hired — employment agreement needed");
      if (domain.acting.length > 1) return label(`수행자 경합: ${domain.acting.length}명이 동시에 활동 중 — 상세에서 확인`, `Contested: ${domain.acting.length} performers active — see details`);
      const w = domain.current;
      return `${label("수행자", "Performer")}: ${w.agentId}${w.workProfile ? " · " + (profiles[w.workProfile] || w.workProfile) : ""}`;
    }
    function row(domain) {
      const item = el("li", undefined, "domain-row"); item.dataset.status = domain.status;
      const b = el("button", undefined, "domain-row-button"); b.type = "button"; b.dataset.domainId = domain.id;
      b.setAttribute("aria-current", String(view === "detail" && domain.id === selectedId));
      b.setAttribute("aria-expanded", String(view === "detail" && domain.id === selectedId));
      const head = el("span", undefined, "domain-row-line");
      head.append(el("span", `${statuses[domain.status].symbol} ${statuses[domain.status].text}`, "domain-status"), el("strong", domain.name));
      b.append(head, el("span", performerLine(domain), domain.members.length ? "domain-performer" : "domain-unhired"));
      if (ACTIVE.has(domain.status)) {
        item.className += " domain-row-active";
        b.append(el("span", domain.task ? `${label("현재 작업", "Current task")}: ${domain.task.title || domain.task.taskId}` : label("현재 작업 없음", "No current task"), "domain-row-task"));
        const line = resultLine(domain.recent);
        if (line) b.append(el("span", line, "domain-row-result"));
      } else if (domain.recent) {
        b.append(el("span", `${label("최근", "Last")}: ${runStates[domain.recent.status] || domain.recent.status}${taskTitle(domain.recent) ? " — " + taskTitle(domain.recent) : ""} · ${when(domain.recent.updatedAt || domain.recent.acceptedAt)}`, "domain-row-result"));
      }
      b.addEventListener("click", () => {
        if (selectedId === domain.id && view === "detail") { closeDetail(domain.id); return; }
        selectedId = domain.id; view = "detail"; render();
        const heading = container.querySelector(".domain-detail h3");
        if (heading && b.offsetParent === null) { heading.tabIndex = -1; heading.focus(); }
      });
      b.addEventListener("keydown", event => {
        const ids = [...rowButtons.keys()], index = ids.indexOf(domain.id);
        const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: ids.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault(); rowButtons.get(ids[Math.max(0, Math.min(ids.length - 1, next))])?.focus();
      });
      rowButtons.set(domain.id, b); item.append(b);
      return item;
    }
    function disclosure(key, title, fill) {
      const d = el("details", undefined, "domain-disclosure"); d.dataset.id = key; d.open = open.has(key);
      d.addEventListener("toggle", () => { if (d.open) open.add(key); else open.delete(key); });
      d.append(el("summary", title)); fill(d); return d;
    }
    function workerSummary(worker) {
      return [worker.agentId, worker.workProfile && (profiles[worker.workProfile] || worker.workProfile), [worker.provider, worker.model].filter(Boolean).join(" · "),
        worker.availability && worker.availability !== "idle" ? holds[worker.availability] || worker.availability : null, `${label("실행", "runs")} ${worker.runCount || 0}`].filter(Boolean).join(" · ");
    }
    /** The detail pane opens only from a row click and closes from its button, Escape or a second click on the row. */
    function closeDetail(domainId) { view = "list"; render(); rowButtons.get(domainId)?.focus(); }
    // Draggable boundary between list and detail. The width is clamped whenever it is applied, so a smaller panel or a
    // stale value never leaves either pane unusable. SPLITTER matches the 6px grid track in domain-center.css.
    const LIST_MIN = 200, DETAIL_MIN = 260, SPLIT_STEP = 24, SPLITTER = 6;
    function listBounds(workspace) { const total = workspace.clientWidth - SPLITTER; return { min: LIST_MIN, max: Math.max(LIST_MIN, total - DETAIL_MIN) }; }
    function clampList(workspace, width) { const { min, max } = listBounds(workspace); return Math.round(Math.min(max, Math.max(min, width))); }
    function applyListWidth(workspace, splitter) {
      if (Number.isFinite(chosenListWidth)) {
        const width = clampList(workspace, chosenListWidth);
        workspace.style.setProperty("--domain-list-width", width + "px");
        splitter.setAttribute("aria-valuenow", String(width));
      } else {
        workspace.style.removeProperty("--domain-list-width");
        splitter.setAttribute("aria-valuenow", String(Math.round(listNode.getBoundingClientRect().width)));
      }
      const { min, max } = listBounds(workspace);
      splitter.setAttribute("aria-valuemin", String(min)); splitter.setAttribute("aria-valuemax", String(max));
    }
    function setListWidth(workspace, splitter, width, save) {
      chosenListWidth = width === undefined ? undefined : clampList(workspace, width);
      applyListWidth(workspace, splitter);
      if (save) saveListWidth?.(chosenListWidth);
    }
    function splitterFor(workspace) {
      const splitter = el("div", undefined, "domain-splitter");
      splitter.setAttribute("role", "separator"); splitter.tabIndex = 0; splitter.setAttribute("aria-orientation", "vertical");
      const name = label("목록과 상세 너비 조절", "Resize list and detail"); splitter.setAttribute("aria-label", name); splitter.title = name;
      const rtl = () => getComputedStyle(workspace).direction === "rtl";
      let drag;
      splitter.addEventListener("pointerdown", event => {
        if (event.button !== 0) return;
        drag = { x: event.clientX, width: listNode.getBoundingClientRect().width };
        splitter.setPointerCapture(event.pointerId);
        splitter.classList.add("is-dragging"); workspace.classList.add("is-resizing");
        event.preventDefault();
      });
      splitter.addEventListener("pointermove", event => { if (drag) setListWidth(workspace, splitter, drag.width + (event.clientX - drag.x) * (rtl() ? -1 : 1), false); });
      const end = () => { if (!drag) return; drag = undefined; splitter.classList.remove("is-dragging"); workspace.classList.remove("is-resizing"); saveListWidth?.(chosenListWidth); };
      splitter.addEventListener("pointerup", end);
      splitter.addEventListener("lostpointercapture", end);
      splitter.addEventListener("dblclick", () => setListWidth(workspace, splitter, undefined, true));
      splitter.addEventListener("keydown", event => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const direction = { ArrowLeft: rtl() ? 1 : -1, ArrowRight: rtl() ? -1 : 1 }[event.key];
        if (direction) setListWidth(workspace, splitter, listNode.getBoundingClientRect().width + direction * SPLIT_STEP * (event.shiftKey ? 4 : 1), true);
        else if (event.key === "Home") setListWidth(workspace, splitter, undefined, true);
        else if (event.key === "End") setListWidth(workspace, splitter, listBounds(workspace).max, true);
        else return;
        event.preventDefault();
      });
      return splitter;
    }
    let activeSplit;
    // A panel resize re-applies the saved width within the new bounds.
    window.addEventListener("resize", () => { if (activeSplit && activeSplit.workspace.isConnected) applyListWidth(activeSplit.workspace, activeSplit.splitter); });
    function detail(domain) {
      const pane = el("article", undefined, "domain-detail"); pane.setAttribute("aria-label", `${label("상세", "Details")}: ${domain.name}`);
      pane.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); closeDetail(domain.id); } });
      const head = el("div", undefined, "domain-detail-head");
      const close = el("button", undefined, "maestro-icon-button domain-close"); close.type = "button";
      const closeLabel = label("상세 닫기", "Close details"); close.setAttribute("aria-label", closeLabel); close.title = closeLabel;
      close.append(icon("M4 4l8 8M12 4l-8 8"));
      close.addEventListener("click", () => closeDetail(domain.id));
      head.append(el("h3", `${statuses[domain.status].symbol} ${domain.name} · ${statuses[domain.status].text}`), close);
      pane.append(head);
      const owner = domain.focus;
      pane.append(el("p", owner ? `${label("담당", "Owner")}: ${workerSummary(owner)}${domain.earlier.length ? ` · ${label("이전", "earlier")} ${domain.earlier.length}` : ""}` : performerLine(domain), "domain-owner"));
      if (domain.acting.length > 1) {
        const list = el("ul", undefined, "domain-contested");
        for (const worker of domain.acting) list.append(el("li", `${workerSummary(worker)} — ${(worker.currentTasks || [])[0]?.title || label("작업 정보 없음", "no task recorded")}`));
        pane.append(el("p", label("기록에 활동 중인 수행자가 여럿 있습니다. 화면은 이들을 합치거나 옮기지 않습니다.", "Records show several active performers; this view does not merge or move them.")), list);
      }
      // The current task (if any) leads; the rest of the history follows in one timeline instead of repeating the row.
      const tasks = domainTasks(domain);
      if (domain.task && !tasks.some(task => task.id === domain.task.taskId && task.workflowId === domain.task.workflowId)) {
        tasks.unshift({ workflowId: domain.task.workflowId, id: domain.task.taskId, title: domain.task.title || domain.task.taskId, state: domain.task.state || "", runs: [], latest: domain.recent, at: "" });
      }
      const history = el("section", undefined, "domain-history");
      history.append(el("h4", `${label("작업 이력", "Task history")} ${tasks.length}`));
      if (!tasks.length) history.append(el("p", label("기록된 작업이 없습니다.", "No recorded tasks.")));
      const list = el("ol", undefined, "domain-timeline");
      for (const task of tasks) {
        const item = el("li", undefined, "domain-timeline-item");
        const isCurrent = domain.task && task.id === domain.task.taskId && task.workflowId === domain.task.workflowId;
        if (isCurrent) item.className += " domain-timeline-current";
        const latest = task.latest || (isCurrent ? domain.recent : null);
        const state = isCurrent ? (holds[domain.focus?.availability] || domain.task.state || label("진행 중", "in progress"))
          : latest ? (runStates[latest.status] || latest.status) : task.state;
        item.append(el("span", `${when(task.at || runAt(latest))}`, "domain-timeline-when"));
        const body = el("div", undefined, "domain-timeline-body");
        body.append(el("strong", task.title), el("span", `${isCurrent ? label("현재", "Now") + " · " : ""}${state}${task.runs.length > 1 ? ` · ${label("실행", "runs")} ${task.runs.length}` : ""}`, "domain-timeline-state"));
        const line = resultLine(latest);
        if (line) body.append(el("p", line, "domain-timeline-result"));
        const actions = el("div", undefined, "domain-timeline-actions");
        const go = el("button", label("작업 보기", "View task"), "maestro-button"); go.type = "button";
        go.setAttribute("aria-label", `${label("작업 보기", "View task")}: ${task.title}`);
        go.addEventListener("click", () => openTask({ workflowId: task.workflowId, taskId: task.id }));
        actions.append(go);
        if (latest?.runId && latest?.agentId) {
          const result = el("button", label("결과 열기", "Open result"), "maestro-button"); result.type = "button";
          result.addEventListener("click", () => vscode.postMessage({ type: "team.run.open", agentId: latest.agentId, runId: latest.runId, document: "result" }));
          actions.append(result);
        }
        body.append(actions); item.append(body); list.append(item);
      }
      history.append(list); pane.append(history);
      const focus = domain.focus;
      if (focus) pane.append(disclosure(domain.id + ":sessions", `${label("내부 세션·모델", "Sessions and model")}`, d => {
        d.append(el("p", workerSummary(focus)));
        if (focus.latestRun?.sessionId) d.append(el("p", `${label("세션", "Session")}: ${focus.latestRun.sessionId} · ${label("시도", "attempt")} ${focus.latestRun.attempt ?? "—"}`));
        if (focus.lastModel && focus.lastModel !== focus.model) d.append(el("p", `${label("최근 실행 모델", "Last run model")}: ${focus.lastModel}`));
        for (const t of focus.queuedTasks || []) d.append(el("p", `${label("대기 작업", "Queued")}: ${t.title || t.taskId}`));
      }));
      if (domain.earlier.length) pane.append(disclosure(domain.id + ":history", `${label("이전 수행자", "Earlier performers")} ${domain.earlier.length}`, d => {
        for (const worker of domain.earlier) d.append(el("p", `${workerSummary(worker)} · ${label("최근", "last")} ${when(lastAt(worker))}${worker.latestRun ? " · " + (runStates[worker.latestRun.status] || worker.latestRun.status) : ""}`));
      }));
      return pane;
    }
    function render() {
      const focused = document.activeElement, focusRow = focused?.dataset?.domainId, focusField = focused?.dataset?.domainField;
      if (listNode) listScroll = listNode.scrollTop;
      container.replaceChildren(); rowButtons = new Map();
      // Search, status filter and the domain count share the header row with the view tabs (the shared search design).
      const bar = toolbar || el("div", undefined, "domain-toolbar");
      if (toolbar) toolbar.replaceChildren(); else { bar.setAttribute("role", "search"); container.append(bar); }
      const searchBox = el("div", undefined, "maestro-search domain-search");
      const search = el("input"); search.type = "search"; search.value = query; search.dataset.domainField = "search";
      search.placeholder = label("도메인·수행자·작업 검색", "Search domains, performers, tasks"); search.setAttribute("aria-label", search.placeholder);
      search.addEventListener("input", () => { query = search.value.trim(); render(); });
      searchBox.append(icon("M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM10.5 10.5L14 14"), search);
      const filterBox = el("span", undefined, "maestro-select domain-filter");
      const filter = el("select"); filter.dataset.domainField = "filter"; filter.setAttribute("aria-label", label("상태 필터", "Status filter"));
      for (const [v, text] of [["all", label("전체", "All")], ["attention", label("주의 필요", "Needs attention")], ["running", statuses.running.text], ["waiting", statuses.waiting.text], ["unhired", statuses.unhired.text]]) { const o = el("option", text); o.value = v; filter.append(o); }
      filter.value = statusFilter; filter.addEventListener("change", () => { statusFilter = filter.value; render(); });
      filterBox.append(filter, icon("M4 6l4 4 4-4"));
      const meta = el("span", undefined, "domain-meta"); meta.setAttribute("aria-live", "polite");
      bar.append(searchBox, filterBox, meta);
      if (!loaded) { container.append(el("p", error ? `${label("상태를 불러오지 못했습니다.", "Could not load state.")} ${error}` : label("도메인 상태를 불러오는 중입니다.", "Loading domain state."), "domain-state")); return restore(focusRow, focusField); }
      if (error) container.append(el("p", `${label("최근 갱신 실패 — 마지막 상태를 표시합니다.", "Last refresh failed — showing the last state.")} ${error}`, "domain-state"));
      if (team?.status === "unsupported") container.append(el("p", label("설치된 런타임이 수행자 기록을 제공하지 않아 도메인만 표시합니다.", "The installed runtime has no performer records; only domains are shown."), "domain-state"));
      else if (team?.status === "error") container.append(el("p", `${label("수행자 기록을 읽지 못했습니다.", "Performer records could not be read.")} ${team.error || ""}`, "domain-state"));
      const all = domains();
      const visible = all.filter(matches).sort((a, b) => statuses[a.status].rank - statuses[b.status].rank || a.name.localeCompare(b.name));
      meta.textContent = `${label("도메인", "Domains")} ${visible.length}/${all.length} · ${label("활동 중", "active")} ${all.filter(d => d.acting.length).length}`;
      if (!all.length) { container.append(el("p", label("등록된 도메인이 없습니다. 수행자 탭에서 분류를 만들거나 지휘자와 고용 범위를 합의하십시오.", "No domains yet. Create one in the Workers tab or agree on hiring with the conductor."), "domain-state")); return restore(focusRow, focusField); }
      if (!visible.length) {
        container.append(el("p", label("현재 검색·필터에 일치하는 도메인이 없습니다.", "No domains match the current search and filter."), "domain-state"));
        const clear = el("button", label("필터 지우기", "Clear filters"), "maestro-button"); clear.type = "button";
        clear.addEventListener("click", () => { query = ""; statusFilter = "all"; render(); }); container.append(clear);
        return restore(focusRow, focusField);
      }
      const selected = view === "detail" ? visible.find(d => d.id === selectedId) : undefined;
      if (!selected) view = "list";
      const workspace = el("div", undefined, "domain-workspace"); workspace.dataset.view = view;
      listNode = el("div", undefined, "domain-list"); listNode.setAttribute("aria-label", label("도메인 목록", "Domain list"));
      const activeDomains = visible.filter(d => ACTIVE.has(d.status)), quiet = visible.filter(d => !ACTIVE.has(d.status));
      if (activeDomains.length) {
        const list = el("ul", undefined, "domain-group domain-group-active"); list.setAttribute("aria-label", label("조치·진행 중", "Needs action or in progress"));
        for (const d of activeDomains) list.append(row(d));
        listNode.append(list);
      } else listNode.append(el("p", label("지금 조치가 필요하거나 진행 중인 도메인이 없습니다.", "No domain needs action or is in progress right now."), "domain-state domain-quiet-notice"));
      if (quiet.length) {
        const group = el("details", undefined, "domain-group domain-group-quiet"); group.open = !activeDomains.length || open.has("quiet");
        group.addEventListener("toggle", () => { if (group.open) open.add("quiet"); else open.delete("quiet"); });
        const counts = ["done", "idle", "unhired"].map(s => [s, quiet.filter(d => d.status === s).length]).filter(([, n]) => n).map(([s, n]) => `${statuses[s].text} ${n}`).join(" · ");
        group.append(el("summary", `${label("완료·유휴·미고용", "Completed, idle and not hired")} ${quiet.length}${counts ? ` (${counts})` : ""}`));
        const list = el("ul", undefined, "domain-group-list");
        for (const d of quiet) list.append(row(d));
        group.append(list); listNode.append(group);
      }
      workspace.append(listNode);
      activeSplit = undefined;
      if (selected) {
        const splitter = splitterFor(workspace);
        workspace.append(splitter, detail(selected));
        activeSplit = { workspace, splitter };
      }
      container.append(workspace);
      if (activeSplit) applyListWidth(workspace, activeSplit.splitter);
      listNode.scrollTop = listScroll;
      restore(focusRow, focusField);
    }
    function restore(rowId, field) {
      if (rowId && rowButtons.has(rowId)) { rowButtons.get(rowId).focus(); return; }
      const node = field ? (toolbar || container).querySelector(`[data-domain-field="${field}"]`) : null;
      if (node) { node.focus(); if (node.type === "search") node.setSelectionRange(node.value.length, node.value.length); }
    }
    return {
      receive(message) {
        if (message.type !== "project.tasks") return;
        if (message.error) { error = String(message.error); render(); return; }
        error = ""; loaded = true;
        entries = Array.isArray(message.entries) ? message.entries : entries;
        if (message.domains && typeof message.domains === "object") registry = message.domains;
        team = message.team && typeof message.team === "object" ? message.team : team;
        render();
      },
      count() { return domains().length; },
      render
    };
  };
})();
