(function () {
  "use strict";
  // Domain → one logical performer → current task, as a list with a selected detail, read from the queue ledger.
  // Sessions, models, attempts and Resolver handoffs are details of that performer; they never count as performers.
  globalThis.AgentFactoryPerformers = function ({ container, vscode, language, contextual = false }) {
    let context, enabled = true;
    let projection, chats = [], cursor = -1, version = -1, noticeText = "", syncedAt, connection = "loading", connectionError = "";
    let selectedId, view = "list", order = [], query = "", statusFilter = "all", sort = "attention", listScroll = 0;
    const commands = new Set(), drafts = new Map(), armed = new Set(), announced = new Set();
    const commandDomains = new Map(), notices = new Map();
    const ko = language.startsWith("ko");
    const label = (k, e) => ko ? k : e;
    const tiers = { expert: label("전문가", "Expert"), resolver: label("해결사", "Resolver") };
    // Status is always text plus a symbol; colour is only a secondary cue.
    const statuses = {
      decision: { symbol: "!", text: label("결정 필요", "Decision needed"), rank: 0 },
      failed: { symbol: "×", text: label("실패", "Failed"), rank: 1 },
      waiting: { symbol: "◷", text: label("대기", "Waiting"), rank: 2 },
      running: { symbol: "●", text: label("실행 중", "Running"), rank: 3 },
      idle: { symbol: "○", text: label("유휴", "Idle"), rank: 4 },
      unhired: { symbol: "◌", text: label("미고용", "Not hired"), rank: 5 }
    };
    const waits = { approval: label("승인 대기", "Waiting for approval"), dispatch: label("배정 대기", "Waiting for dispatch"), "worker-start": label("시작 대기", "Waiting to start"),
      question: label("질문 응답 대기", "Waiting for an answer"), cancellation: label("중지 요청 처리 중", "Stop requested"), backoff: label("재시도 대기", "Retry backoff"),
      "employment-required": label("고용 합의 필요", "Employment agreement needed"), "resolver-selection-required": label("해결사 모델 선택 필요", "Resolver model selection needed") };
    const filters = [["all", label("전체", "All")], ["attention", label("주의 필요", "Needs attention")], ["running", statuses.running.text], ["waiting", statuses.waiting.text], ["unhired", statuses.unhired.text]];
    const sorts = [["attention", label("주의 필요순", "Attention first")], ["name", label("이름순", "Name")], ["updated", label("최근 갱신순", "Recently updated")]];
    function el(tag, text, cls) { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; }
    function time(seconds) { return seconds ? new Date(seconds * 1000).toLocaleTimeString() : "—"; }
    function wait(reason) { return reason ? waits[reason] || (reason.startsWith("dependency") ? label("선행 작업 대기", "Waiting for a dependency") : reason.startsWith("employment-limit") ? label("고용 한도 대기", "Waiting for capacity") : reason) : ""; }
    function send(fields) { const commandId = crypto.randomUUID(); commands.add(commandId); commandDomains.set(commandId, fields.domainId || context?.domainId); vscode.postMessage({ type: "role.pool.control", commandId, ...fields }); }
    function button(text, onClick, disabled, name) { const b = el("button", text, "maestro-button"); b.type = "button"; b.disabled = Boolean(disabled); if (name) b.setAttribute("aria-label", name); b.addEventListener("click", onClick); return b; }
    /** A second click confirms an employment change; the first only arms it. */
    function confirmed(key, text, confirmText, run, disabled, name) {
      return button(armed.has(key) ? confirmText : text, () => { if (armed.has(key)) { armed.delete(key); run(); } else armed.add(key); render(); }, disabled, name);
    }
    function status(domain) {
      if (!domain.performer) return "unhired";
      const task = domain.currentTask;
      if (task && (task.waitReason === "question" || task.waitReason === "approval" || task.waitReason === "resolver-selection-required" || task.status === "awaiting-answer" || task.status === "awaiting-approval")) return "decision";
      if (!task && domain.recentResult?.status === "failed") return "failed";
      if (task?.waitReason) return "waiting";
      if (task) return "running";
      return "idle";
    }
    function updatedAt(domain) { return Math.max(domain.currentTask?.updatedAt || 0, domain.recentResult?.updatedAt || 0); }
    function matches(domain) {
      const s = status(domain);
      if (statusFilter === "attention" && s !== "decision" && s !== "failed") return false;
      if (["running", "waiting", "unhired"].includes(statusFilter) && s !== statusFilter) return false;
      if (!query) return true;
      const haystack = [domain.domainName, domain.performer?.name, domain.currentTask?.title, domain.currentTask?.goal, domain.recentResult?.title].filter(Boolean).join(" ").toLocaleLowerCase();
      return haystack.includes(query.toLocaleLowerCase());
    }
    function sorted(domains) {
      const by = { attention: (a, b) => statuses[status(a)].rank - statuses[status(b)].rank || a.domainName.localeCompare(b.domainName),
        name: (a, b) => a.domainName.localeCompare(b.domainName), updated: (a, b) => updatedAt(b) - updatedAt(a) || a.domainName.localeCompare(b.domainName) };
      return [...domains].sort(by[sort]).map(d => d.domainId);
    }
    /** Live updates change row contents in place; the order changes only when the reader asks for it. */
    function stableOrder() {
      const ids = new Set(projection.domains.map(d => d.domainId));
      const kept = order.filter(id => ids.has(id));
      const added = sorted(projection.domains.filter(d => !kept.includes(d.domainId)));
      order = [...kept, ...added];
      return order;
    }
    function announce(text, urgent) {
      const node = urgent ? alertRegion : statusRegion;
      node.textContent = ""; node.textContent = text;
    }
    /** One announcement per decision or failure (task, status and version); repeats are suppressed. */
    function announceChanges(previous) {
      for (const domain of projection.domains) {
        const before = previous?.domains.find(d => d.domainId === domain.domainId);
        const task = domain.currentTask || domain.recentResult;
        const s = status(domain);
        if (!task || (s !== "decision" && s !== "failed")) continue;
        const key = [task.delegationId, s, task.version].join(":");
        if (announced.has(key)) continue;
        announced.add(key);
        if (!previous || (before && status(before) === s)) continue; // The first view and unchanged rows are not news.
        announce(`${domain.domainName}: ${statuses[s].text} — ${task.title}`, s === "failed");
      }
    }
    function taskBlock(title, task, kind) {
      const block = el("section", undefined, "performer-task");
      block.append(el("h4", title));
      if (!task) { block.append(el("p", label("없음", "None"))); return block; }
      block.append(el("p", task.title, "performer-task-title"));
      if (task.goal && task.goal !== task.title) block.append(el("p", `${label("목적", "Goal")}: ${task.goal}`));
      block.append(el("p", [`${label("단계", "Stage")}: ${task.status}${task.stage && task.stage !== task.status ? " / " + task.stage : ""}`, `${label("등급", "Tier")}: ${tiers[task.tier] || task.tier}`,
        `${label("시도", "Attempts")}: ${task.attemptCount ?? "—"}`, `${label("최근 갱신", "Updated")}: ${time(task.updatedAt)}`].join(" · ")));
      if (task.waitReason) block.append(el("p", `${label("대기 이유", "Waiting because")}: ${wait(task.waitReason)}`, "performer-wait"));
      const finished = globalThis.AgentFactoryRunStatus.terminal.includes(task.status);
      if (task.progress?.step && !finished) block.append(el("p", `${label("진행", "Progress")}: ${task.progress.step}${Number.isInteger(task.progress.total) ? ` (${task.progress.completed}/${task.progress.total})` : ""}`));
      if (task.summary) block.append(el("p", `${label("결과", "Result")}: ${task.summary}`));
      if (task.error?.code) block.append(el("p", `${label("오류", "Error")}: ${task.error.code}${task.error.message ? " — " + task.error.message : ""}`));
      if (task.resolverHandoffs?.length) block.append(el("p", `${label("해결사 인계", "Resolver handoff")}: ${task.resolverHandoffs.join(", ")}`));
      if (task.chatId) block.append(button(label("관련 채팅 열기", "Open related chat"), () => send({ action: "open-chat", chatId: task.chatId }), false,
        `${label("관련 채팅 열기", "Open related chat")}: ${task.title}${kind ? " (" + kind + ")" : ""}`));
      return block;
    }
    function resolverControls(domain, task) {
      const wrap = el("div", undefined, "performer-actions");
      const resolver = domain.resolver || {};
      const settings = resolver.settings || {};
      wrap.append(el("p", resolver.state === "configured"
        ? `${tiers.resolver}: ${[settings.provider, settings.model, settings.reasoningEffort].filter(Boolean).join(" · ")}`
        : `${tiers.resolver}: ${label("모델 선택 필요", "model selection needed")}`));
      wrap.append(button(label("해결사 설정 적용", "Apply Resolver setting"), () => send({ action: "configure-resolver", chatId: task?.chatId || chats[0]?.id, areaId: domain.domainId }), !chats.length,
        `${label("해결사 설정 적용", "Apply Resolver setting")}: ${domain.domainName}`));
      const engageable = task && (task.status === "failed" || task.status === "awaiting-answer" || task.stage === "pending" || task.stage === "lost");
      if (engageable) {
        const form = el("form", undefined, "performer-escalate"), reason = el("textarea"), key = task.delegationId + ":reason";
        reason.required = true; reason.setAttribute("aria-label", `${label("해결사 투입 사유", "Reason for engaging the Resolver")}: ${task.title}`);
        reason.dataset.performerField = key; reason.value = drafts.get(key) || "";
        reason.addEventListener("input", () => drafts.set(key, reason.value));
        const submit = el("button", label("해결사 투입", "Engage Resolver"), "maestro-button"); submit.type = "submit";
        submit.disabled = resolver.state !== "configured";
        form.append(el("p", `${label("대상 작업", "Target task")}: ${task.title} · v${task.version}`), reason, submit);
        form.addEventListener("submit", event => { event.preventDefault(); if (reason.value.trim()) send({ action: "escalate-resolver", chatId: task.chatId, delegationId: task.delegationId, expectedVersion: task.version, reason: reason.value.trim() }); });
        wrap.append(form);
      }
      return wrap;
    }
    function detail(domain) {
      const pane = el("article", undefined, "performers-detail");
      pane.setAttribute("aria-label", `${label("상세", "Details")}: ${domain.domainName}`);
      const back = button(label("← 도메인 목록", "← Domain list"), () => { view = "list"; render(); focusRow(domain.domainId); }, false);
      back.className += " performers-back";
      const s = status(domain);
      if (!contextual) pane.append(back);
      pane.append(el("h3", `${statuses[s].symbol} ${domain.domainName} · ${statuses[s].text}`));
      pane.append(el("p", domain.performer ? `${label("수행자", "Performer")}: ${domain.performer.name}` : label("미고용 — 고용 합의 필요", "Not hired — employment agreement needed")));
      const employment = el("div", undefined, "performer-actions");
      if (domain.employment) {
        employment.append(el("p", `${label("고용", "Employment")}: r${domain.employment.revision} · ${domain.employment.decisionRef}`));
        employment.append(confirmed(domain.domainId + ":replace", label("수행자 교체", "Replace performer"), label("교체 확인", "Confirm replacement"),
          () => send({ action: "replace-performer", chatId: chats[0]?.id, domainId: domain.domainId }), !chats.length, `${label("수행자 교체", "Replace performer")}: ${domain.domainName}`));
        employment.append(confirmed(domain.domainId + ":retire", label("고용 종료", "End employment"), label("종료 확인", "Confirm end"),
          () => send({ action: "retire-performer", chatId: chats[0]?.id, domainId: domain.domainId }), !chats.length, `${label("고용 종료", "End employment")}: ${domain.domainName}`));
      } else {
        employment.append(button(label("고용 합의", "Agree to hire"), () => send({ action: "hire-performer", chatId: chats[0]?.id, domainId: domain.domainId }), !chats.length,
          `${label("고용 합의", "Agree to hire")}: ${domain.domainName}`));
      }
      pane.append(employment);
      pane.append(taskBlock(label("현재 작업", "Current task"), domain.currentTask, label("현재 작업", "current task")));
      pane.append(taskBlock(label("최근 결과", "Recent result"), domain.recentResult, label("최근 결과", "recent result")));
      pane.append(resolverControls(domain, domain.currentTask || (domain.recentResult?.status === "failed" ? domain.recentResult : null)));
      // Diagnostics stay collapsed until asked for.
      const sessions = el("details", undefined, "performer-sessions"); sessions.dataset.id = domain.domainId + ":sessions"; sessions.open = openDetails.has(sessions.dataset.id);
      sessions.addEventListener("toggle", () => { if (sessions.open) openDetails.add(sessions.dataset.id); else openDetails.delete(sessions.dataset.id); });
      sessions.append(el("summary", `${label("내부 세션", "Internal sessions")} ${domain.sessions.length}`));
      if (!domain.sessions.length) sessions.append(el("p", label("기록된 세션 없음", "No recorded sessions")));
      for (const session of domain.sessions) {
        const model = [session.settings?.provider, session.settings?.model].filter(Boolean).join(" · ");
        sessions.append(el("p", `${session.id} · ${tiers[session.tier] || session.tier} · ${session.state}${model ? " · " + model : ""} · ${session.task ? session.task.title : label("담당 작업 없음", "No assigned task")} · ${time(session.updatedAt)}`));
      }
      pane.append(sessions);
      if (domain.history.length) {
        const history = el("details", undefined, "performer-history"); history.dataset.id = domain.domainId + ":history"; history.open = openDetails.has(history.dataset.id);
        history.addEventListener("toggle", () => { if (history.open) openDetails.add(history.dataset.id); else openDetails.delete(history.dataset.id); });
        history.append(el("summary", `${label("고용 이력", "Employment history")} ${domain.history.length}`));
        for (const item of domain.history) history.append(el("p", `${item.performerName} · r${item.revision} · ${item.status} · ${time(item.createdAt)} · ${item.decisionRef}`));
        pane.append(history);
      }
      return pane;
    }
    const openDetails = new Set();
    let rowButtons = new Map(), statusRegion, alertRegion, listNode;
    function focusRow(id) { rowButtons.get(id)?.focus(); }
    function row(domain) {
      const s = status(domain);
      const item = el("li", undefined, "performer-row");
      item.dataset.status = s;
      const choose = el("button", undefined, "performer-row-button"); choose.type = "button";
      choose.dataset.domainId = domain.domainId;
      choose.setAttribute("aria-current", String(domain.domainId === selectedId));
      const line = el("span", undefined, "performer-row-line");
      line.append(el("span", `${statuses[s].symbol} ${statuses[s].text}`, "performer-status"), el("strong", domain.domainName));
      choose.append(line);
      choose.append(el("span", domain.performer ? `${label("수행자", "Performer")}: ${domain.performer.name}` : label("미고용 — 고용 합의 필요", "Not hired — employment agreement needed"), domain.performer ? "performer-name" : "performer-unhired"));
      const task = domain.currentTask;
      choose.append(el("span", task ? `${label("현재 작업", "Current task")}: ${task.title}` : label("현재 작업 없음", "No current task"), "performer-row-task"));
      if (task?.waitReason) choose.append(el("span", `${label("대기", "Waiting")}: ${wait(task.waitReason)}`, "performer-wait"));
      else if (!task && domain.recentResult) choose.append(el("span", `${label("최근 결과", "Recent result")}: ${domain.recentResult.summary || domain.recentResult.status}`, "performer-row-result"));
      choose.addEventListener("click", () => {
        selectedId = domain.domainId; view = "detail"; render();
        // In the narrow layout the list is replaced by the detail; move focus there instead of a hidden row.
        const pane = container.querySelector?.(".performers-detail h3");
        if (pane && rowButtons.get(domain.domainId)?.offsetParent === null) { pane.tabIndex = -1; pane.focus(); }
      });
      choose.addEventListener("keydown", event => {
        const ids = [...rowButtons.keys()], index = ids.indexOf(domain.domainId);
        const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: ids.length - 1 }[event.key];
        if (next === undefined || !ids.length) return;
        event.preventDefault();
        focusRow(ids[Math.max(0, Math.min(ids.length - 1, next))]);
      });
      rowButtons.set(domain.domainId, choose);
      item.append(choose);
      return item;
    }
    function toolbar() {
      const bar = el("div", undefined, "performers-toolbar");
      bar.setAttribute("role", "search");
      const search = el("input"); search.type = "search"; search.value = query; search.dataset.performerField = "search";
      search.setAttribute("aria-label", label("도메인·작업 검색", "Search domains and tasks")); search.placeholder = label("검색", "Search");
      search.addEventListener("input", () => { query = search.value.trim(); order = []; render(); });
      const filter = el("select"); filter.dataset.performerField = "filter"; filter.setAttribute("aria-label", label("상태 필터", "Status filter"));
      for (const [value, text] of filters) { const o = el("option", text); o.value = value; filter.append(o); }
      filter.value = statusFilter; filter.addEventListener("change", () => { statusFilter = filter.value; order = []; render(); });
      const sorter = el("select"); sorter.dataset.performerField = "sort"; sorter.setAttribute("aria-label", label("정렬", "Sort"));
      for (const [value, text] of sorts) { const o = el("option", text); o.value = value; sorter.append(o); }
      sorter.value = sort; sorter.addEventListener("change", () => { sort = sorter.value; order = []; render(); });
      const refresh = button(label("새로고침", "Refresh"), () => { connection = connection === "error" ? "retrying" : connection; vscode.postMessage({ type: "conductor.resync" }); render(); });
      refresh.dataset.performerField = "refresh";
      bar.append(search, filter, sorter, refresh);
      return bar;
    }
    function render() {
      if (contextual) {
        if (!enabled) { container.hidden = true; return; }
        if (!statusRegion) {
          statusRegion = el("p", undefined, "performers-live"); statusRegion.setAttribute("role", "status"); statusRegion.setAttribute("aria-live", "polite");
          alertRegion = el("p", undefined, "performers-live"); alertRegion.setAttribute("role", "alert");
        }
        const domain = context?.domainId && projection?.domains.find(item => item.domainId === context.domainId);
        container.hidden = !domain;
        if (!domain) return;
        const focused = document.activeElement?.dataset.performerField, start = document.activeElement?.selectionStart, end = document.activeElement?.selectionEnd;
        container.replaceChildren();
        container.append(statusRegion, alertRegion);
        const notice = el("p", noticeText, "performers-notice"); notice.setAttribute("role", "status"); container.append(notice);
        if (connection === "error") container.append(el("p", connectionError || label("상태 동기화에 연결할 수 없습니다.", "Cannot connect to state sync."), "performers-state"));
        container.append(detail(domain));
        if (focused) { const field = container.querySelector(`[data-performer-field="${CSS.escape(focused)}"]`); field?.focus({ preventScroll: true }); if (typeof start === "number") field?.setSelectionRange(start, end); }
        return;
      }
      const focusKey = document.activeElement?.dataset?.performerField;
      const focusRowId = document.activeElement?.dataset?.domainId;
      if (listNode) listScroll = listNode.scrollTop;
      container.replaceChildren(); container.hidden = false; rowButtons = new Map();
      container.append(el("h2", label("도메인 수행자", "Domain performers")));
      // Live regions persist across renders so an announcement is not lost when the section is rebuilt.
      if (!statusRegion) {
        statusRegion = el("p", undefined, "performers-live"); statusRegion.setAttribute("role", "status"); statusRegion.setAttribute("aria-live", "polite");
        alertRegion = el("p", undefined, "performers-live"); alertRegion.setAttribute("role", "alert");
      }
      container.append(statusRegion, alertRegion);
      const notice = el("p", noticeText, "performers-notice"); notice.setAttribute("role", "status"); container.append(notice);
      container.append(toolbar());
      if (!projection) {
        container.append(connection === "error" ? el("p", `${label("상태 동기화에 연결할 수 없습니다.", "Cannot connect to state sync.")} ${connectionError}`, "performers-state")
          : globalThis.AgentFactoryLoading.indicator(label("수행자 상태를 불러오는 중입니다.", "Loading performer state."), "performers-state"));
        return restoreFocus(focusKey, focusRowId);
      }
      const conductor = projection.conductor || { sessions: [] };
      const lead = el("details", undefined, "performer-conductor"); lead.dataset.id = "conductor"; lead.open = openDetails.has("conductor");
      lead.addEventListener("toggle", () => { if (lead.open) openDetails.add("conductor"); else openDetails.delete("conductor"); });
      lead.append(el("summary", `${label("지휘자 1명", "One conductor")} · ${label("내부 세션", "internal sessions")} ${conductor.sessions.length}`));
      for (const session of conductor.sessions) lead.append(el("p", `${session.instanceId} · ${session.slot}${session.owner ? " ★" : ""} · ${session.status} · epoch ${session.epoch}`));
      container.append(lead);
      const visible = projection.domains.filter(matches);
      const ids = stableOrder().filter(id => visible.some(d => d.domainId === id));
      const fresh = sorted(visible);
      const meta = el("p", `${label("결과", "Results")} ${visible.length}${label("개", "")} · ${label("마지막 동기화", "Last sync")} ${syncedAt ? new Date(syncedAt).toLocaleTimeString() : "—"}${connection === "error" ? " · " + label("연결 끊김 — 표시된 상태는 오래되었을 수 있습니다", "Disconnected — the shown state may be stale") : ""}`, "performers-meta");
      container.append(meta);
      if (connection === "error") container.append(el("p", `${label("상태 동기화에 연결할 수 없습니다.", "Cannot connect to state sync.")} ${connectionError}`, "performers-state"));
      if (fresh.join() !== ids.join()) {
        container.append(button(label("새 순서 적용", "Apply new order"), () => { order = []; render(); }, false));
      }
      if (!projection.domains.length) {
        container.append(el("p", label("등록된 도메인이 없습니다. 지휘자와 도메인과 고용 범위를 합의한 뒤 수행자를 고용할 수 있습니다.", "No domains are registered. Agree on domains and hiring scope with the conductor, then hire performers."), "performers-state"));
        return restoreFocus(focusKey, focusRowId);
      }
      if (!visible.length) {
        container.append(el("p", label("현재 검색·필터에 일치하는 도메인이 없습니다.", "No domains match the current search and filter."), "performers-state"));
        container.append(button(label("필터 지우기", "Clear filters"), () => { query = ""; statusFilter = "all"; order = []; render(); }));
        return restoreFocus(focusKey, focusRowId);
      }
      if (!selectedId || !projection.domains.some(d => d.domainId === selectedId)) {
        if (selectedId) announce(label("선택한 도메인이 목록에서 사라져 첫 도메인을 선택했습니다.", "The selected domain left the list; the first domain is selected."));
        selectedId = ids[0];
      }
      const workspace = el("div", undefined, "performers-workspace");
      workspace.dataset.view = view;
      listNode = el("ul", undefined, "performers-list");
      listNode.setAttribute("aria-label", label("도메인 목록", "Domain list"));
      for (const id of ids) listNode.append(row(projection.domains.find(d => d.domainId === id)));
      workspace.append(listNode);
      const chosen = projection.domains.find(d => d.domainId === selectedId);
      if (chosen) workspace.append(detail(chosen));
      container.append(workspace);
      listNode.scrollTop = listScroll;
      restoreFocus(focusKey, focusRowId);
    }
    function restoreFocus(key, rowId) {
      if (rowId && rowButtons.has(rowId)) { focusRow(rowId); return; }
      const node = key ? container.querySelector?.(`[data-performer-field="${CSS.escape(key)}"]`) : null;
      if (!node) return;
      node.focus();
      if (node.type === "search" || node.tagName === "TEXTAREA") node.setSelectionRange(node.value.length, node.value.length);
    }
    function result(value) {
      const key = commandDomains.get(value.commandId), text = value.error || label("반영되었습니다.", "Applied.");
      if (contextual) { notices.set(key, text); if (key !== context?.domainId) return; }
      noticeText = text; render();
    }
    function apply(next) {
      const previous = projection; projection = next; syncedAt = Date.now(); connection = "connected";
      if (statusRegion) { statusRegion.textContent = ""; alertRegion.textContent = ""; }
      render();
      announceChanges(previous);
    }
    return { receive(message) {
      if (message.type === "conductor.state") {
        if (message.enabled === false) { enabled = false; container.hidden = true; return; }
        if (message.enabled === true) enabled = true;
        if (message.role === "disconnected" || message.error) { connection = "error"; connectionError = message.error || ""; render(); }
        else if (!projection) render(); // Connected but not yet loaded: say so instead of an empty section.
        return;
      }
      const rows = message.type === "conductor.snapshot" ? message.snapshot.state || [] : message.type === "conductor.feed" ? message.entries || [] : [];
      for (const r of rows) {
        const payload = r.payload || {};
        if (!commands.has(payload.commandId)) continue;
        if (r.kind === "role-control" || r.key?.startsWith("role-control:")) result(payload.outcome ? { commandId: payload.commandId } : payload);
        else if (payload.status === "rejected") result({ commandId: payload.commandId, error: payload.code || label("처리가 거부되었습니다.", "Control rejected.") });
      }
      if (message.type === "role.pool.result" && commands.has(message.commandId)) {
        if (message.error) result(message);
        else if (!message.opened) { const key = commandDomains.get(message.commandId); if (contextual) { notices.set(key, label("처리 중입니다.", "Processing.")); if (key !== context?.domainId) return; } noticeText = label("처리 중입니다.", "Processing."); render(); }
        return;
      }
      if (message.type === "conductor.snapshot" && message.snapshot.performers && message.snapshot.cursor >= cursor) {
        chats = message.snapshot.rolePools?.chats || chats; cursor = message.snapshot.cursor; apply(message.snapshot.performers);
      }
      if (message.type === "conductor.feed") for (const r of message.entries || []) if (r.key === "performers" && r.id > cursor && r.version > version) { cursor = r.id; version = r.version; apply(r.payload); }
    }, render, setContext(value) { context = value; if (contextual) noticeText = notices.get(value?.domainId) || ""; render(); } };
  };
})();
