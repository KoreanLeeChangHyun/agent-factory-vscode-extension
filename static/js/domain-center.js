(function () {
  "use strict";
  // Model-bearing performer lines grouped by domain above complete session history. Line/session
  // selections filter the detail; domain activation restores all sessions. Only capacity settings
  // are edited here; execution records and provider identities remain immutable.
  globalThis.AgentFactoryDomainCenter = function ({ container, vscode, language, openTask, openWorker, detailWidth, saveDetailWidth }) {
    const ko = language.startsWith("ko");
    const label = (k, e) => ko ? k : e;
    let team, registry, entries = [], loaded = false, error = "", selectedId, view = "list", pendingTask, selectedExecution;
    let returnToPreview = false;
    let chosenDetailWidth = Number.isFinite(detailWidth) ? detailWidth : undefined;
    const open = new Set(), closed = new Set();
    const selectedWorkers = new Map(), workerNumbers = new Map();
    let layoutObserver, lineButtons = [];
    let rowButtons = new Map(), listScroll = 0, listNode, historyNode, actingNode;
    let durationTimer, durationUpdates = [];
    let pressedPointer, deferredRender = false, renderTimer;
    container.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0 || pressedPointer !== undefined || !event.target.closest?.(".domain-task-preview, .domain-detail-resize")) return;
      pressedPointer = event.pointerId;
      // A live snapshot must not detach the button between pointerdown and its native click.
      const release = event => {
        if (event.type !== "blur" && event.pointerId !== pressedPointer) return;
        pressedPointer = undefined;
        globalThis.removeEventListener("pointerup", release);
        globalThis.removeEventListener("pointercancel", release);
        globalThis.removeEventListener("blur", release);
        // Let the click update the selection first; also flush when released outside or cancelled.
        if (deferredRender) renderTimer = setTimeout(render, 0);
      };
      globalThis.addEventListener("pointerup", release);
      globalThis.addEventListener("pointercancel", release);
      globalThis.addEventListener("blur", release);
    });
    const statuses = {
      // Shape + text distinguish failure, decisions and normal activity without relying on colour.
      decision: { symbol: "◆", text: label("결정 필요", "Decision needed"), short: label("결정 필요", "Decision"), rank: 0 },
      failed: { symbol: "!", text: label("실패", "Failed"), rank: 1 },
      uncertain: { symbol: "◆", text: label("상태 확인", "Check state"), short: label("상태 확인", "Check"), rank: 2 },
      running: { symbol: "●", text: label("실행 중", "Running"), rank: 3 },
      waiting: { symbol: "◷", text: label("대기", "Waiting"), rank: 4 },
      done: { symbol: "✓", text: label("완료", "Completed"), short: label("완료", "Done"), rank: 5 },
      idle: { symbol: "○", text: label("유휴", "Idle"), rank: 6 },
      unhired: { symbol: "○", text: label("미고용", "Not hired"), rank: 7 }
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
    const owns = (worker, entry, task) => worker.agentId === task.workAgentId || [...(worker.currentTasks || []), ...(worker.queuedTasks || []), worker.latestRun].some(t => t?.workflowId === entry.id && t.taskId === task.id);
    const lastAt = worker => worker.latestRun?.updatedAt || worker.latestRun?.acceptedAt || "";
    function taskTitle(run) {
      if (!run) return "";
      const entry = entries.find(item => item.id === run.workflowId);
      return entry?.tasks?.find(task => task.id === run.taskId)?.title || "";
    }
    const runAt = run => run?.updatedAt || run?.finishedAt || run?.startedAt || run?.acceptedAt || "";
    /** Every attempt stays tied to its performer and recorded session, including retries and queued work. */
    function historyItems(domain) {
      const members = new Map(domain.historyMembers.map(w => [w.agentId, w]));
      const items = new Map();
      const key = (workflowId, taskId, agentId, runId) => JSON.stringify([workflowId, taskId, agentId, runId]);
      for (const entry of entries) for (const task of entry.tasks || []) {
        const allocated = task.domain === domain.id || task.domain === domain.name;
        const runs = (task.runs || []).filter(run => allocated || members.has(run.agentId));
        for (const run of runs) {
          const worker = members.get(run.agentId) || { agentId: run.agentId, workProfile: run.workProfile || run.role, provider: run.provider, model: run.model };
          const current = (worker.currentTasks || []).some(t => t.workflowId === entry.id && t.taskId === task.id)
            && (worker.latestRun?.runId === run.runId || ["running", "starting", "accepted", "queued"].includes(run.status));
          items.set(key(entry.id, task.id, run.agentId, run.runId), { entry, task, worker, run, current, at: runAt(run) });
        }
        if (!runs.length && (allocated || members.has(task.workAgentId) || domain.id === "__unassigned__" && !task.domain && !(task.runs || []).length && !(team?.workers || []).some(w => owns(w, entry, task) && w.domain?.domainId))) {
          const worker = members.get(task.workAgentId) || { agentId: task.workAgentId || "", workProfile: "work" };
          items.set(key(entry.id, task.id, worker.agentId, ""), { entry, task, worker, current: false, at: entry.updatedAt || entry.createdAt || "" });
        }
      }
      for (const worker of domain.historyMembers) {
        const assignments = [...(worker.currentTasks || []), ...(worker.queuedTasks || [])];
        // The roster can have an execution before the loop projection becomes available.
        if (!assignments.length && worker.latestRun?.workflowId && worker.latestRun?.taskId) assignments.push({ workflowId: worker.latestRun.workflowId, taskId: worker.latestRun.taskId, title: taskTitle(worker.latestRun) });
        for (const assignment of assignments) {
          if (!assignment.workflowId || !assignment.taskId) continue;
          const entry = entries.find(e => e.id === assignment.workflowId) || { id: assignment.workflowId };
          const task = entry.tasks?.find(t => t.id === assignment.taskId) || { id: assignment.taskId, title: assignment.title || label("제목 없음", "Untitled") };
          const run = worker.latestRun?.workflowId === entry.id && worker.latestRun?.taskId === task.id ? { ...worker.latestRun, agentId: worker.agentId } : undefined;
          const itemKey = key(entry.id, task.id, worker.agentId, run?.runId || "");
          if (!items.has(itemKey)) items.set(itemKey, { entry, task, worker, run, current: active(worker), at: runAt(run) });
          if (run) items.delete(key(entry.id, task.id, worker.agentId, ""));
        }
      }
      return [...items.values()].sort((a, b) => a.at.localeCompare(b.at));
    }
    /** Group the roster by domain; earlier members stay in the domain's history, never counted as current. */
    function domains() {
      const workers = (team?.status === "ok" ? team.workers || [] : []).filter(worker => worker.role !== "main");
      const names = new Map((registry?.domains || team?.domains?.map(d => ({ id: d.domainId, name: d.name })) || []).filter(d => !d.provisional).map(d => [d.id, d.name]));
      for (const worker of workers) if (worker.domain?.domainId && !names.has(worker.domain.domainId)) names.set(worker.domain.domainId, worker.domain.name || worker.domain.domainId);
      for (const entry of entries) for (const task of entry.tasks || []) {
        if (task.domain && !names.has(task.domain) && ![...names.values()].includes(task.domain)) names.set(task.domain, task.domain);
        if (!task.domain && !(task.runs || []).some(r => workers.some(w => w.agentId === r.agentId && w.domain?.domainId)) && !workers.some(w => owns(w, entry, task) && w.domain?.domainId)) names.set("__unassigned__", label("도메인 미지정", "Unassigned domain"));
      }
      return [...names].map(([id, name]) => {
        const historyMembers = workers.filter(worker => worker.domain?.domainId === id).sort((a, b) => lastAt(b).localeCompare(lastAt(a)));
        for (const entry of entries) for (const task of entry.tasks || []) for (const run of task.runs || []) {
          const orphan = !task.domain && !workers.some(w => w.agentId === run.agentId && w.domain?.domainId);
          if (!(task.domain === id || task.domain === name || id === "__unassigned__" && orphan)) continue;
          const known = historyMembers.find(w => w.agentId === run.agentId);
          if (known && (!known.projected || runAt(known.latestRun) > runAt(run))) continue;
          const availability = ["running", "starting"].includes(run.status) ? "busy" : run.status === "needs-human-decision" ? "waiting-human" : ["queued", "accepted"].includes(run.status) ? "queued" : "idle";
          const value = { projected: true, agentId: run.agentId, workProfile: run.workProfile || run.role, provider: run.provider, model: run.model, availability,
            currentTasks: availability !== "idle" ? [{ workflowId: entry.id, taskId: task.id, title: task.title }] : [], latestRun: { ...run, workflowId: entry.id, taskId: task.id } };
          if (known) Object.assign(known, value); else historyMembers.push(value);
        }
        const settings = registry?.domains?.find(d => d.id === id);
        const operating = settings?.operatingAgentIds ? new Set(settings.operatingAgentIds) : null;
        const members = historyMembers.filter(worker => !worker.removed && (!operating || operating.has(worker.agentId)));
        const acting = members.filter(active);
        const running = acting.filter(worker => worker.availability === "busy");
        const current = acting.length === 1 ? acting[0] : acting.length ? null : members[0] || null;
        const earlier = members.filter(worker => worker !== current && !acting.includes(worker));
        const focus = current || acting[0];
        const counts = {};
        for (const worker of members) { const state = workerState(worker); counts[state] = (counts[state] || 0) + 1; }
        const status = !members.length ? "unhired" : Object.keys(counts).sort((a, b) => statuses[a].rank - statuses[b].rank)[0];
        const task = (focus?.currentTasks || [])[0] || (focus?.queuedTasks || [])[0] || null;
        return { id, name, maxSessions: settings?.maxSessions, members, historyMembers, acting, running, current, earlier, status, counts, task, recent: focus?.latestRun || null, focus };
      });
    }
    const workerModel = worker => worker.model || worker.lastModel || worker.latestRun?.model || "";
    /** How many performers are assigned to the domain and how many of them are working now. */
    function staffing(domain) {
      return domain.maxSessions ? `${label("운영 세션", "Operating sessions")} ${domain.members.length} / ${domain.maxSessions} · ${label("진행 중", "running")} ${domain.running.length}`
        : `${label("배치", "Assigned")} ${domain.members.length}${label("명", "")} · ${label("진행 중", "running")} ${domain.running.length}${label("명", "")}`;
    }
    function stateSummary(domain) {
      return Object.keys(domain.counts).sort((a, b) => statuses[a].rank - statuses[b].rank)
        .map(state => ({ state, text: `${statuses[state].short || statuses[state].text} ${domain.counts[state]}` }));
    }
    const assignedLines = domain => `${label("배정", "Assigned")} ${domain.members.length}`;
    const summaryText = domain => stateSummary(domain).map(item => item.text).join(" · ") || statuses.unhired.text;
    function recentActivity(domain) {
      const timestamps = run => [run?.updatedAt, run?.finishedAt, run?.startedAt, run?.acceptedAt];
      const recorded = [...domain.historyMembers.flatMap(worker => timestamps(worker.latestRun)),
        ...historyItems(domain).flatMap(item => item.run ? timestamps(item.run) : [item.at])]
        .map(value => Date.parse(value || "")).filter(Number.isFinite);
      return recorded.length ? new Date(recorded.reduce((latest, time) => Math.max(latest, time))).toISOString() : undefined;
    }
    const shortWorker = w => [w.workProfile && (profiles[w.workProfile] || w.workProfile), w.provider, workerModel(w)].filter(Boolean).join(" · ") || label("정보 없음", "no details");
    const historyFilters = new Map(), capacityDrafts = new Map(), domainTones = new Map();
    let capacityPending, capacityError = "";
    const DOMAIN_TONE_COUNT = 32; // Matches the identity palette in domain-center.css.
    function domainTone(id) {
      if (!domainTones.has(id)) domainTones.set(id, domainTones.size % DOMAIN_TONE_COUNT);
      return String(domainTones.get(id));
    }
    function sessionGroups(domain) {
      const groups = new Map();
      for (const item of historyItems(domain)) {
        const key = JSON.stringify([item.worker.agentId, item.run?.provider || item.worker.provider || "", item.run?.sessionId || "unknown:" + (item.run?.runId || item.entry.id + "/" + item.task.id)]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(item);
      }
      return [...groups].map(([key, items]) => ({ key, items: items.sort((a, b) => b.at.localeCompare(a.at)) }))
        .sort((a, b) => b.items[0].at.localeCompare(a.items[0].at) || a.key.localeCompare(b.key));
    }
    function capacityControl(domain) {
      if (!domain.maxSessions) return null;
      const form = el("form", undefined, "domain-capacity");
      const caption = el("label", label("최대 운영 세션", "Maximum operating sessions"));
      const input = el("input"); input.type = "number"; input.min = "1"; input.step = "1"; input.required = true;
      input.value = capacityDrafts.get(domain.id) ?? String(domain.maxSessions);
      input.setAttribute("aria-label", caption.textContent); input.dataset.historyFocus = "capacity";
      input.addEventListener("input", () => capacityDrafts.set(domain.id, input.value));
      caption.append(input);
      const save = el("button", capacityPending === domain.id ? label("저장 중", "Saving") : label("저장", "Save"), "maestro-button"); save.type = "submit";
      save.disabled = capacityPending !== undefined;
      form.append(caption, save);
      if (capacityError) { const error = el("span", capacityError, "domain-capacity-error"); error.setAttribute("role", "alert"); form.append(error); }
      form.addEventListener("submit", event => {
        event.preventDefault(); const maximum = Number(input.value);
        if (!form.reportValidity() || !Number.isSafeInteger(maximum) || maximum < 1 || capacityPending) return;
        capacityPending = domain.id; capacityError = "";
        vscode.postMessage({ type: "domain.capacity", domainId: domain.id, maxSessions: maximum, revision: registry.revision }); render();
      });
      return form;
    }
    function workerNumber(domain, worker) {
      if (!workerNumbers.has(domain.id)) workerNumbers.set(domain.id, new Map());
      const numbers = workerNumbers.get(domain.id);
      if (!numbers.has(worker.agentId)) numbers.set(worker.agentId, numbers.size + 1);
      return numbers.get(worker.agentId);
    }
    function workerState(worker) {
      if (worker.availability === "waiting-human") return "decision";
      if (worker.availability === "failed" || (worker.attention || []).length) return "failed";
      if (worker.availability === "uncertain") return "uncertain";
      if (worker.availability === "busy") return "running";
      if (worker.availability === "queued") return "waiting";
      if (["failed", "runtime-error"].includes(worker.latestRun?.status)) return "failed";
      return worker.latestRun?.status === "completed" ? "done" : "idle";
    }
    const workerTask = worker => (worker.currentTasks || [])[0]?.title || (worker.queuedTasks || [])[0]?.title || taskTitle(worker.latestRun) || label("작업 정보 없음", "No task recorded");
    /** Prefer a recorded task title; legacy request-shaped titles get a bounded, single-line label. */
    function compactTaskTitle(worker) {
      const raw = workerTask(worker);
      const assignment = (worker.currentTasks || [])[0] || (worker.queuedTasks || [])[0] || worker.latestRun;
      const recorded = taskTitle(assignment);
      const source = raw.length > 80 && recorded && recorded.length <= 48 ? recorded : raw;
      const lines = source.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const explicit = lines.find(line => /^(?:작업 제목|제목|title)\s*[:：]/i.test(line));
      let title = (explicit ? explicit.replace(/^[^:：]+[:：]\s*/, "") : lines.find(line => !/^(?:#{1,6}\s*)?(?:Goal|Scope|Constraints|목표|범위)\s*$/i.test(line) && !/^```/.test(line)) || "")
        .replace(/^#{1,6}\s+/, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "")
        .split(/\s+[—–]\s+|[.!?。]\s+/)[0].replace(/\s+/g, " ").trim()
        .replace(/(?:해\s?주세요|하십시오|하세요|해라)[.!。]*$/, "").replace(/[.!。]+$/, "").trim();
      if (!title) return label("제목 없음", "Untitled");
      const characters = Array.from(title);
      if (characters.length > 36) {
        title = characters.slice(0, 35).join("");
        const boundary = title.lastIndexOf(" ");
        if (boundary >= 18) title = title.slice(0, boundary);
        title += "…";
      }
      return title;
    }
    /** Activity is evidence from this selected run, never guessed from its task title. */
    function workerActivity(worker) {
      const run = worker.latestRun;
      if (workerState(worker) !== "running" || run?.status !== "running") return "";
      const phase = run.progressKey;
      const phases = {
        "flow.activity.analyzing": label("생각", "Thinking"), "flow.activity.reasoning": label("생각", "Thinking"),
        "ui.analyzing.results": label("생각", "Thinking"), "ui.finalizing.response": label("응답", "Replying"),
        "ui.searching.the.web": label("검색", "Search"), "ui.applying.git.changes": label("편집", "Editing"),
        "ui.checking.git.changes": label("검토", "Review"), "ui.checking.command.failure": label("검토", "Review"),
        "ui.checking.connected.tool.failure": label("검토", "Review"),
        "ui.context.compaction.started": label("정리", "Compacting"), "ui.context.compaction.completed": label("정리", "Compacting")
      };
      if (phases[phase]) return phases[phase];
      const activity = run.liveActivity;
      const kinds = { read: label("읽기", "Reading"), list: label("읽기", "Reading"), skill: label("읽기", "Reading"),
        search: label("검색", "Search"), web: label("검색", "Search"), page: label("읽기", "Reading"),
        think: label("생각", "Thinking"), test: label("테스트", "Testing"), edit: label("편집", "Editing"),
        run: label("실행", "Running"), git: label("실행", "Running"), tool: label("실행", "Running") };
      if (activity?.phase === "started" && kinds[activity.kind]) return kinds[activity.kind];
      return ["ui.running.command", "ui.running.connected.tool"].includes(phase) ? label("실행", "Running") : "";
    }
    function sessionState(worker) {
      const state = workerState(worker);
      const text = { running: label("진행", "Running"), waiting: label("대기", "Waiting"), decision: label("대기", "Waiting"),
        idle: label("대기", "Waiting"), failed: label("실패", "Failed"), done: label("완료", "Done"), uncertain: label("확인", "Check") };
      return text[state];
    }
    function workerTiming(worker) {
      const run = worker.latestRun;
      if (!run?.runId) return {};
      const assignment = (worker.currentTasks || [])[0] || (worker.queuedTasks || [])[0];
      if (assignment && (assignment.latestRunId && assignment.latestRunId !== run.runId
        || assignment.taskId && assignment.taskId !== run.taskId || assignment.workflowId && assignment.workflowId !== run.workflowId)) return {};
      const recorded = entries.find(entry => entry.id === run.workflowId)?.tasks?.find(task => task.id === run.taskId)?.runs
        ?.find(item => item.runId === run.runId && item.agentId === worker.agentId);
      const start = Date.parse(run.startedAt || recorded?.startedAt || "");
      const end = Date.parse(run.finishedAt || recorded?.finishedAt || "");
      return { start, end, live: !Number.isFinite(end) && run.status === "running" && workerState(worker) === "running" };
    }
    function elapsedTime(timing) {
      const end = timing.live ? Date.now() : timing.end;
      if (!Number.isFinite(timing.start) || !Number.isFinite(end) || end < timing.start) return "—";
      const seconds = Math.floor((end - timing.start) / 1000), pad = value => String(value).padStart(2, "0");
      return seconds >= 3600 ? `${Math.floor(seconds / 3600)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`
        : `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
    }
    const modelFocusKey = (domainId, agentId) => encodeURIComponent(JSON.stringify([domainId, agentId]));
    function row(domain) {
      for (const worker of domain.historyMembers) workerNumber(domain, worker);
      const item = el("li", undefined, "domain-row"); item.dataset.status = domain.status; item.dataset.running = String(domain.running.length > 0);
      const row = el("div", undefined, "domain-row-button"); row.dataset.domainId = domain.id; row.dataset.tone = domainTone(domain.id);
      row.setAttribute("role", "group"); row.setAttribute("aria-label", domain.name);
      row.setAttribute("aria-current", String(view === "detail" && domain.id === selectedId));
      const showDetail = worker => {
        returnToPreview = Boolean(worker);
        if (worker) { selectedWorkers.set(domain.id, worker.agentId); historyFilters.set(domain.id, { agentId: worker.agentId }); }
        else historyFilters.delete(domain.id);
        selectedId = domain.id; view = "detail"; render();
        if (historyNode) historyNode.scrollTop = 0;
        container.querySelector(".domain-detail h3")?.focus({ preventScroll: true });
      };
      const top = el("h2", undefined, "domain-row-top");
      const lines = el("div", undefined, "domain-model-lines"); lines.id = "domain-lines-" + encodeURIComponent(domain.id);
      lines.setAttribute("role", "group"); lines.setAttribute("aria-label", `${domain.name} · ${label("수행자", "Performers")}`);
      const name = el("button", undefined, "domain-row-title"); name.type = "button"; name.dataset.domainFocus = domain.id;
      name.append(el("span", domain.name, "domain-tag")); name.title = `${domain.name} · ${staffing(domain)} · ${summaryText(domain)}`;
      name.setAttribute("aria-label", name.title); name.setAttribute("aria-expanded", String(view === "detail" && domain.id === selectedId));
      name.addEventListener("click", () => showDetail());
      const summary = el("span", undefined, "domain-summary"); summary.title = summaryText(domain);
      summary.setAttribute("aria-label", summary.title);
      const states = stateSummary(domain);
      if (!states.length) summary.append(el("span", statuses.unhired.text));
      states.forEach(({ state, text }, index) => {
        if (index) summary.append(el("span", " · ", "domain-summary-separator"));
        const count = el("span", text, "domain-summary-status"); count.dataset.status = state; summary.append(count);
      });
      const assigned = el("span", assignedLines(domain), "domain-assigned");
      assigned.title = label("현재 배정된 수행자 라인 수", "Currently assigned performer lines");
      top.append(name, summary, assigned); row.append(top, lines); lineButtons.push(name);
      for (const worker of [...domain.members].sort((a, b) => workerNumber(domain, a) - workerNumber(domain, b))) {
        const preview = el("button", undefined, "domain-task-preview"); preview.type = "button";
        preview.dataset.agentId = worker.agentId; preview.dataset.modelFocus = modelFocusKey(domain.id, worker.agentId);
        preview.dataset.status = workerState(worker);
        preview.setAttribute("aria-current", String(view === "detail" && domain.id === selectedId && historyFilters.get(domain.id)?.agentId === worker.agentId));
        const identity = `${label("수행자", "Performer")} ${workerNumber(domain, worker)} · ${shortWorker(worker)}`;
        preview.title = `${identity} — ${workerTask(worker)}`;
        preview.setAttribute("aria-label", `${label("작업 이력 열기", "Open task history")}: ${preview.title}`);
        const info = el("span", undefined, "domain-performer-info"); info.title = identity;
        const role = el("span", profiles[worker.workProfile] || worker.workProfile || label("수행자", "Performer"), "domain-performer-role maestro-role");
        const roleType = { work: "expert", workLight: "worker", explore: "explorer", scribe: "scribe", verification: "verifier" }[worker.workProfile];
        if (roleType) role.dataset.agentRole = roleType;
        info.append(role,
          el("span", workerModel(worker) || label("모델 미기록", "Model unrecorded"), "domain-performer-model"));
        const title = el("span", compactTaskTitle(worker), "domain-performer-task"); title.title = workerTask(worker);
        const activity = el("span", workerActivity(worker), "domain-performer-activity");
        if (activity.textContent) activity.setAttribute("aria-label", `${label("작업 현황", "Activity")}: ${activity.textContent}`);
        const timing = workerTiming(worker), duration = el("span", undefined, "domain-performer-duration");
        duration.setAttribute("aria-label", label("수행시간", "Elapsed time"));
        const updateDuration = () => { duration.textContent = elapsedTime(timing); };
        updateDuration();
        if (timing.live && Number.isFinite(timing.start)) durationUpdates.push(updateDuration);
        const state = el("span", sessionState(worker), "domain-performer-state"); state.dataset.status = workerState(worker);
        state.title = `${identity} · ${statuses[workerState(worker)].text}`;
        preview.append(info, title, activity, duration, state);
        preview.addEventListener("click", () => showDetail(worker)); lines.append(preview); lineButtons.push(preview);
      }
      if (!domain.members.length) {
        const empty = el("button", label("미고용 — 고용 합의 필요", "Not hired — employment agreement needed"), "domain-task-preview domain-unhired"); empty.type = "button";
        empty.addEventListener("click", () => showDetail()); lines.append(empty); lineButtons.push(empty);
      }
      row.addEventListener("keydown", event => {
        const index = lineButtons.indexOf(event.target);
        const next = { ArrowDown: index + 1, ArrowUp: index - 1 }[event.key];
        if (next === undefined || index < 0) return;
        event.preventDefault(); lineButtons[Math.max(0, Math.min(lineButtons.length - 1, next))]?.focus();
      });
      rowButtons.set(domain.id, name); item.append(row); return item;
    }
    function disclosure(key, title, fill, initiallyOpen = false) {
      const d = el("details", undefined, "domain-disclosure"); d.dataset.id = key; d.open = open.has(key) || initiallyOpen && !closed.has(key);
      d.addEventListener("toggle", () => { if (d.isConnected === false) return; if (d.open) { open.add(key); closed.delete(key); } else { open.delete(key); closed.add(key); } });
      const summary = el("summary", title); summary.dataset.historyFocus = encodeURIComponent(key);
      d.append(summary); fill(d); return d;
    }
    function workerSummary(worker) {
      // Generated performer IDs are not shown; the profile, provider and model describe a performer to a reader.
      return [worker.workProfile && (profiles[worker.workProfile] || worker.workProfile), [worker.provider, worker.model].filter(Boolean).join(" · "),
        worker.availability && worker.availability !== "idle" ? holds[worker.availability] || worker.availability : null, `${label("실행", "runs")} ${worker.runCount || 0}`].filter(Boolean).join(" · ");
    }
    /** Closing the detail restores focus without moving the list scroll. */
    function closeDetail(domainId) {
      view = "list"; render();
      const name = rowButtons.get(domainId);
      const preview = returnToPreview && name?.closest?.(".domain-row-button")?.querySelector(`[data-model-focus="${modelFocusKey(domainId, selectedWorkers.get(domainId))}"]`);
      (preview || name)?.focus({ preventScroll: true });
    }
    // The detail sits beside the list; the list keeps at least 240px unless the view is too narrow.
    function detailResizer(pane) {
      const handle = el("div", undefined, "domain-detail-resize"); handle.tabIndex = 0;
      handle.setAttribute("role", "separator"); handle.setAttribute("aria-orientation", "vertical");
      handle.setAttribute("aria-label", label("상세 너비 조절", "Resize details"));
      handle.setAttribute("aria-controls", pane.id); handle.dataset.historyFocus = "detail-resize";
      const bounds = () => { const total = pane.parentElement?.clientWidth || 520, max = Math.max(Math.min(320, total), total - 240); return { min: Math.min(320, max), max, total }; };
      // Without a chosen width the detail takes just under half, so both panes stay readable.
      const apply = () => {
        const { min, max, total } = bounds(), width = Math.round(Math.min(max, Math.max(min, chosenDetailWidth ?? Math.min(520, total * .48))));
        pane.style.setProperty("--domain-detail-width", width + "px");
        handle.setAttribute("aria-valuemin", String(min)); handle.setAttribute("aria-valuemax", String(max)); handle.setAttribute("aria-valuenow", String(width));
      };
      const change = (width, save = false) => {
        const { min, max } = bounds(); chosenDetailWidth = width === undefined ? undefined : Math.round(Math.min(max, Math.max(min, width)));
        apply();
        if (save) saveDetailWidth?.(chosenDetailWidth);
      };
      const direction = () => getComputedStyle(pane).direction === "rtl" ? -1 : 1;
      let drag;
      handle.addEventListener("pointerdown", event => {
        if (event.button !== 0) return;
        drag = { x: event.clientX, width: pane.getBoundingClientRect().width };
        handle.setPointerCapture(event.pointerId); handle.classList.add("is-dragging"); handle.focus({ preventScroll: true }); event.preventDefault();
      });
      handle.addEventListener("pointermove", event => { if (drag) change(drag.width + (drag.x - event.clientX) * direction()); });
      const end = () => { if (!drag) return; drag = undefined; handle.classList.remove("is-dragging"); saveDetailWidth?.(chosenDetailWidth); };
      handle.addEventListener("pointerup", end); handle.addEventListener("pointercancel", end); handle.addEventListener("lostpointercapture", end);
      handle.addEventListener("dblclick", () => change(undefined, true));
      handle.addEventListener("keydown", event => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const delta = { ArrowLeft: 24, ArrowRight: -24 }[event.key];
        if (delta) change(pane.getBoundingClientRect().width + delta * direction() * (event.shiftKey ? 4 : 1), true);
        else if (event.key === "Home") change(bounds().min, true);
        else if (event.key === "End") change(bounds().max, true);
        else return;
        event.preventDefault(); event.stopPropagation();
      });
      pane.append(handle); return apply;
    }
    function detail(domain) {
      const pane = el("article", undefined, "domain-detail"); pane.id = "domain-detail-panel"; pane.dataset.tone = domainTone(domain.id); pane.setAttribute("aria-label", `${label("상세", "Details")}: ${domain.name}`);
      pane.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); closeDetail(domain.id); } });
      const head = el("div", undefined, "domain-detail-head");
      const close = el("button", undefined, "maestro-icon-button domain-close"); close.type = "button";
      const closeLabel = label("상세 닫기", "Close details"); close.setAttribute("aria-label", closeLabel); close.title = closeLabel;
      close.append(icon("M4 4l8 8M12 4l-8 8"));
      close.addEventListener("click", () => closeDetail(domain.id));
      const heading = el("h3"); heading.tabIndex = -1; heading.dataset.historyFocus = "domain-heading"; heading.append(el("span", domain.name, "domain-tag"));
      head.append(heading, el("span", `${staffing(domain)} · ${statuses[domain.status].symbol} ${statuses[domain.status].text}`, "domain-status"), close);
      pane.append(head);
      const capacity = capacityControl(domain); if (capacity) pane.append(capacity);
      const filter = historyFilters.get(domain.id);
      const owner = filter?.agentId ? domain.historyMembers.find(w => w.agentId === filter.agentId) : null;
      const activeWorkers = owner ? [owner].filter(active) : domain.acting;
      if (activeWorkers.length) {
        const now = el("ul", undefined, "domain-acting"); now.setAttribute("aria-label", label("현재 작업", "Current tasks"));
        now.tabIndex = 0; now.dataset.domainId = domain.id; actingNode = now;
        for (const w of activeWorkers) now.append(el("li", `${label("수행자", "Performer")} ${workerNumber(domain, w)} · ${workerSummary(w)} — ${workerTask(w)}`));
        pane.append(now);
      }
      const sessions = sessionGroups(domain);
      const controls = el("div", undefined, "domain-history-controls");
      const all = el("button", label("전체 세션", "All sessions"), "maestro-button"); all.type = "button";
      all.setAttribute("aria-pressed", String(!filter)); all.dataset.historyFocus = "all-sessions";
      all.addEventListener("click", () => { historyFilters.delete(domain.id); render(); if (historyNode) historyNode.scrollTop = 0; });
      const select = el("select"); select.setAttribute("aria-label", label("세션 이력 필터", "Session history filter")); select.dataset.historyFocus = "session-filter";
      const option = (value, text) => { const node = el("option", text); node.value = value; select.append(node); };
      option("", label("전체 세션", "All sessions"));
      for (const worker of domain.historyMembers) option("worker:" + worker.agentId, `${label("수행자", "Performer")} ${workerNumber(domain, worker)} · ${shortWorker(worker)}`);
      for (const group of sessions) {
        const item = group.items[0];
        option(group.key, `${item.run?.sessionId || label("세션 미확인", "Session unrecorded")} · ${shortWorker({ ...item.worker, model: item.run?.model || item.worker.model })}`);
      }
      select.value = filter?.sessionKey || (owner ? "worker:" + owner.agentId : "");
      select.addEventListener("change", () => {
        if (!select.value) historyFilters.delete(domain.id);
        else if (select.value.startsWith("worker:")) {
          const agentId = select.value.slice(7); selectedWorkers.set(domain.id, agentId); historyFilters.set(domain.id, { agentId });
        } else historyFilters.set(domain.id, { sessionKey: select.value });
        render(); if (historyNode) historyNode.scrollTop = 0;
      });
      controls.append(all, select);
      const body = el("div", undefined, "domain-detail-body"); body.dataset.domainId = domain.id;
      body.tabIndex = 0; body.setAttribute("role", "region"); body.setAttribute("aria-label", label("작업 이력", "Task history"));
      pane.append(body); historyNode = body;
      const overview = el("div", undefined, "domain-overview");
      overview.append(el("p", `${assignedLines(domain)} · ${summaryText(domain)}`, "domain-detail-summary"));
      const recent = recentActivity(domain);
      if (recent) {
        const activity = el("p", `${label("최근 활동", "Latest activity")} · `, "domain-recent-activity");
        const time = el("time", when(recent)); time.setAttribute("datetime", recent); time.title = recent;
        activity.append(time); overview.append(activity);
      }
      body.append(overview);
      body.append(controls);
      const visible = sessions.filter(group => !filter || filter.sessionKey === group.key || filter.agentId === group.items[0].worker.agentId);
      body.append(el("h4", `${label("세션", "Sessions")} ${visible.length}/${sessions.length} · ${label("작업 이력", "Task history")} ${visible.reduce((n, g) => n + g.items.length, 0)}`));
      if (!visible.length) body.append(el("p", label("기록된 작업이 없습니다.", "No recorded tasks.")));
      for (const group of visible) {
        const first = group.items[0], worker = first.worker, agentId = worker.agentId;
        const identity = { ...worker, provider: first.run?.provider || worker.provider, model: first.run?.model || worker.model };
        const sessionId = first.run?.sessionId;
        const title = `${sessionId ? label("세션", "Session") + " " + sessionId : label("세션 미확인", "Session unrecorded")} · ${label("수행자", "Performer")} ${workerNumber(domain, worker)} · ${shortWorker(identity)} · ${group.items.length}${label("건", " executions")}`;
        const session = disclosure(domain.id + ":session:" + group.key, title, block => {
          if (agentId && openWorker) {
            const manage = el("button", label("수행자 관리", "Manage performer"), "maestro-button"); manage.type = "button";
            manage.addEventListener("click", () => openWorker(agentId)); block.append(manage);
          }
          const list = el("ol", undefined, "domain-timeline");
          for (const item of group.items) list.append(historyEntry(item));
          block.append(list);
        }, true);
        session.className += " domain-session-history"; session.dataset.sessionId = sessionId || ""; session.dataset.agentId = agentId;
        body.append(session);
      }
      return pane;
    }
    function workDescription(text, key) {
      const markdown = globalThis.AgentFactoryChat.requestMarkdown(text, label("작업 내용", "Work description"));
      const blocks = Array.from(markdown.children);
      // Use only an explicit recorded goal; never summarize prose, code fences or quoted headings by guessing.
      const goals = blocks.filter(block => /^H[1-6]$/.test(block.tagName)
        && /^(goal|objective|목표|목적)$/i.test(block.textContent.trim().replace(/^\d+(?:\.\d+)*\.\s*/, "")));
      if (goals.length !== 1) return markdown;
      const goal = goals[0], start = blocks.indexOf(goal) + 1;
      let end = start;
      while (end < blocks.length && !(/^H[1-6]$/.test(blocks[end].tagName) && blocks[end].tagName <= goal.tagName)) end++;
      const content = blocks.slice(start, end);
      if (!content.some(block => block.textContent.trim())) return markdown;
      const summary = el("div", undefined, "domain-work-goal maestro-request-markdown");
      summary.append(...content); goal.remove();
      if (!markdown.children.length) return summary;
      const body = el("div", undefined, "domain-work-description");
      const details = disclosure(key + ":instruction", label("작업 상세", "Work details"), block => block.append(markdown));
      details.classList.add("domain-work-details");
      body.append(summary, details); return body;
    }
    function historyEntry({ entry, task, worker, run, current, at }) {
      const item = el("li", undefined, "domain-timeline-item" + (current ? " domain-timeline-current" : ""));
      item.dataset.workflowId = entry.id; item.dataset.taskId = task.id; item.dataset.runId = run?.runId || "";
      item.dataset.historyFocus = encodeURIComponent(JSON.stringify([entry.id, task.id, worker.agentId, run?.runId]));
      item.dataset.at = at; item.tabIndex = -1;
      if (selectedExecution === item.dataset.historyFocus) item.setAttribute("aria-current", "true");
      const state = run ? runStates[run.status] || run.status : holds[worker.availability] || runStates[task.workStatus] || label("대기", "Waiting");
      item.append(el("strong", task.title), el("span", [when(at), state, run?.attempt ? `${label("실행", "Attempt")} ${run.attempt}` : ""].filter(Boolean).join(" · "), "domain-timeline-when"));
      const fields = el("dl", undefined, "domain-history-fields");
      const field = (name, text, cls) => { const value = el("dd", text, cls); fields.append(el("dt", name), value); return value; };
      const humanCommands = (task.commands || []).filter(c => c.sender === "human" && (run ? c.runId === run.runId : !c.runId));
      const userText = [run?.humanRequest?.text, ...humanCommands.map(c => c.text)].filter(Boolean).join("\n\n");
      const user = field(label("사용자 요청", "User request"), userText || label("연결된 사용자 요청이 없습니다.", "No linked user request."), "domain-history-request");
      if (run?.humanRequest) {
        const source = el("button", label("요청 원문", "Original request"), "maestro-button"); source.type = "button";
        source.addEventListener("click", () => vscode.postMessage({ type: "team.run.open", agentId: run.humanRequest.agentId, runId: run.humanRequest.runId, document: "request" }));
        user.append(source);
      }
      const instruction = run?.instruction || (!run && task.description);
      const work = field(label("작업 내용", "Work description"), instruction ? undefined : label("기록된 작업 내용이 없습니다.", "No recorded work description."), "domain-history-work");
      if (instruction) work.append(workDescription(instruction, item.dataset.historyFocus));
      const pending = !run || ["running", "starting", "accepted", "queued"].includes(run.status);
      const resultText = run?.result?.highlight || run?.result?.summary;
      field(label("작업 결과", "Result"), resultText || (run?.result?.availability === "error" ? label("보고서를 읽지 못했습니다.", "Could not read the report.") : pending ? label("보고서 작성 전", "Report pending") : label("기록된 결과 요약이 없습니다.", "No recorded result summary.")), "domain-timeline-result");
      item.append(fields);
      const actions = el("div", undefined, "domain-timeline-actions");
      const document = (kind, text, exists, missing) => {
        if (!exists || !run?.runId || !worker.agentId) { actions.append(el("span", missing, "domain-document-missing")); return; }
        const button = el("button", text, "maestro-button"); button.type = "button"; button.dataset.document = kind;
        button.setAttribute("aria-label", `${text}: ${task.title}`);
        button.addEventListener("click", () => vscode.postMessage({ type: "team.run.open", agentId: worker.agentId, runId: run.runId, document: kind })); actions.append(button);
      };
      document("request", label("작업요청서", "Work request"), run?.request?.availability === "recorded", !run ? label("작업요청서 작성 전", "Request pending") : run.request?.availability === "missing" ? label("작업요청서 없음", "Request unavailable") : label("작업요청서 미확인", "Request unconfirmed"));
      document("result", label("작업보고서", "Work report"), run?.result?.availability === "recorded" || run?.report === "present", pending ? label("보고서 작성 전", "Report pending") : run?.result?.availability === "missing" || run?.report === "missing" ? label("작업보고서 없음", "Report unavailable") : label("작업보고서 미확인", "Report unconfirmed"));
      if (openTask) {
        const manage = el("button", label("작업 관리", "Manage task"), "maestro-button"); manage.type = "button";
        manage.setAttribute("aria-label", `${label("작업 관리", "Manage task")}: ${task.title}`);
        manage.addEventListener("click", () => openTask({ workflowId: entry.id, taskId: task.id, agentId: worker.agentId })); actions.append(manage);
      }
      item.append(actions); return item;
    }
    function render() {
      if (pressedPointer !== undefined) { deferredRender = true; return; }
      if (renderTimer !== undefined) { clearTimeout(renderTimer); renderTimer = undefined; }
      deferredRender = false;
      if (durationTimer !== undefined) { clearInterval(durationTimer); durationTimer = undefined; }
      durationUpdates = [];
      const focused = document.activeElement, focusRow = focused?.dataset?.domainFocus;
      const focusHistory = focused?.dataset?.historyFocus, focusModel = focused?.dataset?.modelFocus;
      layoutObserver?.disconnect(); lineButtons = [];
      const historyScroll = historyNode && historyNode.dataset.domainId === selectedId ? historyNode.scrollTop : 0;
      const historyFocused = focused === historyNode;
      const actingScroll = actingNode && actingNode.dataset.domainId === selectedId ? actingNode.scrollTop : 0;
      const actingFocused = focused === actingNode;
      if (listNode) listScroll = listNode.scrollTop;
      // Native details toggles are queued; snapshot the current DOM before a live update can replace it.
      for (const d of container.querySelectorAll?.(".domain-disclosure") || []) {
        if (d.open) { open.add(d.dataset.id); closed.delete(d.dataset.id); }
        else { open.delete(d.dataset.id); closed.add(d.dataset.id); }
      }
      container.replaceChildren(); rowButtons = new Map(); historyNode = undefined; actingNode = undefined;
      const all = domains();
      if (!loaded) { container.append(el("p", error ? `${label("상태를 불러오지 못했습니다.", "Could not load state.")} ${error}` : label("도메인 상태를 불러오는 중입니다.", "Loading domain state."), "domain-state")); return restore(focusRow); }
      if (error) container.append(el("p", `${label("최근 갱신 실패 — 마지막 상태를 표시합니다.", "Last refresh failed — showing the last state.")} ${error}`, "domain-state"));
      if (team?.status === "unsupported") container.append(el("p", label("설치된 런타임이 수행자 기록을 제공하지 않아 도메인만 표시합니다.", "The installed runtime has no performer records; only domains are shown."), "domain-state"));
      else if (team?.status === "error") container.append(el("p", `${label("수행자 기록을 읽지 못했습니다.", "Performer records could not be read.")} ${team.error || ""}`, "domain-state"));
      const visible = all.sort((a, b) => statuses[a.status].rank - statuses[b.status].rank || a.name.localeCompare(b.name));
      if (!all.length) { container.append(el("p", label("등록된 도메인이 없습니다. 수행자 탭에서 분류를 만들거나 지휘자와 고용 범위를 합의하십시오.", "No domains yet. Create one in the Workers tab or agree on hiring with the conductor."), "domain-state")); return restore(focusRow); }
      const selected = view === "detail" ? visible.find(d => d.id === selectedId) : undefined;
      if (!selected) view = "list";
      const workspace = el("div", undefined, "domain-workspace"); workspace.dataset.view = view;
      listNode = el("div", undefined, "domain-list"); listNode.setAttribute("aria-label", label("도메인 목록", "Domain list"));
      const markNarrow = () => { listNode.dataset.narrow = String(listNode.clientWidth > 0 && listNode.clientWidth < 700); };
      const list = el("ul", undefined, "domain-group domain-table"); list.setAttribute("aria-label", label("도메인", "Domains"));
      for (const d of visible) list.append(row(d));
      listNode.append(list);
      workspace.append(listNode);
      let resizeDetail;
      if (selected) { const pane = detail(selected); workspace.append(pane); resizeDetail = detailResizer(pane); }
      container.append(workspace);
      // Set the wrapping layout before restoring scroll; a later row-height change would move the scroll anchor.
      const layout = () => { markNarrow(); resizeDetail?.(); };
      layout();
      if (typeof ResizeObserver === "function") { layoutObserver = new ResizeObserver(layout); layoutObserver.observe(listNode); layoutObserver.observe(workspace); }
      listNode.scrollTop = listScroll;
      if (durationUpdates.length && typeof setInterval === "function") durationTimer = setInterval(() => {
        if (container.isConnected === false) { clearInterval(durationTimer); durationTimer = undefined; return; }
        if (!container.hidden) for (const update of durationUpdates) update();
      }, 1000);
      if (historyNode) historyNode.scrollTop = historyScroll;
      if (actingNode) actingNode.scrollTop = actingScroll;
      if (focusModel) container.querySelector(`[data-model-focus="${focusModel}"]`)?.focus({ preventScroll: true });
      else if (historyFocused && historyNode) historyNode.focus({ preventScroll: true });
      else if (actingFocused && actingNode) actingNode.focus({ preventScroll: true });
      else if (focusHistory) container.querySelector(`[data-history-focus="${focusHistory}"]`)?.focus({ preventScroll: true });
      else restore(focusRow);
    }
    function restore(rowId) {
      rowButtons.get(rowId)?.focus({ preventScroll: true });
    }
    return {
      domainResult(message) {
        if (message.edit !== "domain.capacity") return;
        if (!message.error && capacityPending) capacityDrafts.delete(capacityPending);
        capacityPending = undefined; capacityError = message.error || ""; render();
      },
      restoreFocus() { (historyNode || rowButtons.get(selectedId))?.focus({ preventScroll: true }); },
      selectTask(workflowId, taskId) {
        pendingTask = { workflowId, taskId };
        const domain = domains().find(d => historyItems(d).some(item => item.entry.id === workflowId && item.task.id === taskId));
        if (domain) {
          const target = historyItems(domain).filter(item => item.entry.id === workflowId && item.task.id === taskId).at(-1);
          if (target?.worker.agentId) selectedWorkers.set(domain.id, target.worker.agentId);
          historyFilters.delete(domain.id);
          selectedId = domain.id; selectedExecution = undefined; view = "detail"; pendingTask = undefined; render();
          const item = [...container.querySelectorAll(".domain-timeline-item")].filter(n => n.dataset.workflowId === workflowId && n.dataset.taskId === taskId).sort((a, b) => a.dataset.at.localeCompare(b.dataset.at)).at(-1);
          if (item) {
            for (let parent = item.parentElement; parent && parent !== historyNode; parent = parent.parentElement) if (parent.tagName === "DETAILS") { parent.open = true; open.add(parent.dataset.id); closed.delete(parent.dataset.id); }
            selectedExecution = item.dataset.historyFocus; item.setAttribute("aria-current", "true");
            item.scrollIntoView({ block: "nearest" }); item.focus({ preventScroll: true });
          }
        }
      },
      receive(message) {
        if (message.type !== "project.tasks") return;
        if (message.error) { error = String(message.error); render(); return; }
        error = ""; loaded = true;
        entries = Array.isArray(message.entries) ? message.entries : entries;
        if (message.domains && typeof message.domains === "object") registry = message.domains;
        team = message.team && typeof message.team === "object" ? { ...message.team, workers: (message.team.workers || []).map(w => ({ ...w, currentTasks: w.currentTasks || w.current || [], queuedTasks: w.queuedTasks || w.queued || [] })) } : team;
        if (pendingTask) this.selectTask(pendingTask.workflowId, pendingTask.taskId);
        render();
      },
      count() { return domains().length; },
      render
    };
  };
})();
