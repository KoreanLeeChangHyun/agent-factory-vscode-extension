(function () {
  "use strict";
  // Model-bearing performer lines grouped by domain above complete session history. Line/session
  // selections filter the detail; domain activation restores all sessions. Only capacity settings
  // are edited here; execution records and provider identities remain immutable.
  globalThis.AgentFactoryDomainCenter = function ({ container, vscode, language, openWorker, detailWidth, saveDetailWidth, hiddenToggle }) {
    const ko = language.startsWith("ko");
    const label = (k, e) => ko ? k : e;
    let team, registry, entries = [], loaded = false, error = "", selectedId, view = "list", pendingTask, selectedExecution;
    let returnToPreview = false, modelAliases = {}, filter = { query: "", statuses: [] };
    // Parts still being read for the first view: the domain names arrive first; tasks and performer
    // records fill in later. Counts and lines stay skeletons until then instead of showing zero.
    let pending = new Set();
    const loading = globalThis.AgentFactoryLoading;
    // Performer actions in the detail: one pending action per performer, its last error, the open form and its drafts.
    const actionPending = new Map(), actionNotice = new Map(), actionDrafts = new Map();
    let actionForm, handoffModels, handoffModelsError, pendingVisibility;
    let chosenDetailWidth = Number.isFinite(detailWidth) ? detailWidth : undefined;
    const open = new Set(), closed = new Set();
    // Domains folded by their heading chevron; every domain starts expanded.
    const collapsedDomains = new Set();
    const selectedWorkers = new Map(), workerNumbers = new Map();
    let hiddenWorkerIds = new Set();
    let showHiddenWorkers = false;
    hiddenToggle?.addEventListener("click", () => {
      showHiddenWorkers = !showHiddenWorkers; view = "list"; render(); hiddenToggle.focus();
    });
    hiddenToggle?.append(icon("M1 8s2.5-4 7-4 7 4 7 4-2.5 4-7 4-7-4-7-4zM10 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0"));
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
    // Results render as the chat renders an answer: the same Markdown module, message markup and transcript styles.
    const chatText = (key, ...args) => globalThis.AgentFactoryI18n?.format(key, language, ...args) ?? key;
    const chatMarkdown = globalThis.AgentFactoryChat?.markdown?.({ t: chatText, vscode, applySyntaxHighlighting: async () => {}, state: { role: "work", childAgents: [] } });
    // Full result texts by run, read on demand when a run is shown: { text } once read, { error } when it failed.
    const results = new Map(), resultRequests = new Set();
    const profiles = { work: label("전문가", "Expert"), workLight: label("작업자", "Worker"), explore: label("탐색자", "Explorer"), scribe: label("기록자", "Scribe"), designer: label("도안자", "Designer"), verification: label("검증자", "Verifier") };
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
    const filterGroups = { running: ["running"], attention: ["decision", "failed", "uncertain"], waiting: ["waiting", "idle"], done: ["done"] };
    const filtering = () => showHiddenWorkers || Boolean(filter.query.trim()) || filter.statuses.length > 0;
    /** Header search matches the domain name, task, profile or model; the status choice keeps lines in that state group. */
    function lineMatches(domain, worker) {
      if (hiddenWorkerIds.has(worker.agentId) !== showHiddenWorkers) return false;
      if (filter.statuses.length && !filter.statuses.some(status => filterGroups[status].includes(workerState(worker)))) return false;
      const query = filter.query.trim().toLocaleLowerCase();
      if (!query) return true;
      return [domain.name, workerTask(worker), profiles[worker.workProfile], worker.provider, workerModel(worker), modelAlias(workerModel(worker))]
        .some(text => String(text || "").toLocaleLowerCase().includes(query));
    }
    /** List lines show a registered short name; a model without one keeps its full ID. */
    const modelAlias = model => Object.hasOwn(modelAliases, model) ? modelAliases[model] : model;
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
    const historyFilters = new Map();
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
      // The cell's CSS ellipsis shortens the title only when the list is actually too narrow.
      return title || label("제목 없음", "Untitled");
    }
    /**
     * Activity is evidence from this selected run, never guessed from its task title. Wording follows the Main chat's
     * in-progress activity verbs (activity.verb.*.started), one per kind (Human request 2026-10-18, message 617d70ab).
     */
    const activityVerbs = {
      read: label("읽는 중", "Reading"), list: label("확인 중", "Listing"), skill: label("스킬 읽는 중", "Reading Skill"),
      search: label("검색 중", "Searching"), web: label("웹 검색 중", "Searching the web"), page: label("페이지 여는 중", "Opening page"),
      think: label("생각 중", "Thinking"), test: label("테스트 중", "Testing"), edit: label("수정 중", "Editing"),
      run: label("실행 중", "Running"), git: label("Git 실행 중", "Running Git"), tool: label("도구 호출 중", "Calling tool")
    };
    const phaseVerbs = {
      "flow.activity.analyzing": activityVerbs.think, "flow.activity.reasoning": activityVerbs.think, "ui.analyzing.results": activityVerbs.think,
      "ui.finalizing.response": label("답변 작성 중", "Writing answer"), "ui.searching.the.web": activityVerbs.web,
      "ui.applying.git.changes": activityVerbs.edit, "ui.checking.git.changes": label("확인 중", "Checking"),
      "ui.checking.command.failure": label("확인 중", "Checking"), "ui.checking.connected.tool.failure": label("확인 중", "Checking"),
      "ui.context.compaction.started": label("정리 중", "Compacting"), "ui.context.compaction.completed": label("정리 중", "Compacting"),
      // Run start and commentary between tools: the model is producing its next step with no tool open, as the Main status bar says.
      "ui.working": label("작업 중", "Working")
    };
    function workerActivity(worker) {
      const run = worker.latestRun;
      if (workerState(worker) !== "running" || run?.status !== "running") return "";
      const phase = run.progressKey;
      if (phaseVerbs[phase]) return phaseVerbs[phase];
      const activity = run.liveActivity;
      if (activity?.phase === "started" && activityVerbs[activity.kind]) return activityVerbs[activity.kind];
      return phase === "ui.running.command" ? activityVerbs.run : phase === "ui.running.connected.tool" ? activityVerbs.tool : "";
    }
    /**
     * What the running session is acting on now, as its session view shows it: the command, file, search or tool target.
     * Only an action still in progress counts (Human report 2026-10-18: the line showed only "실행", never the work itself).
     */
    function workerActing(worker) {
      const run = worker.latestRun, activity = run?.liveActivity;
      if (workerState(worker) !== "running" || run?.status !== "running" || activity?.phase !== "started") return "";
      // Thinking has no target; its recorded text only repeats the verb ("생각 중 · 추론").
      if (activity.kind === "think") return "";
      // Like the Main chat row, the target (path, query, page) names the action; the raw command only when there is none.
      return String(activity.target || activity.text || "").replace(/\s+/g, " ").trim();
    }
    const activityLine = worker => [workerActivity(worker), workerActing(worker)].filter(Boolean).join(" · ");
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
    /** Negative delays place a rebuilt running line at the wall-clock phase of the pulse (1.8s) and scan (2.4s) in domain-center.css. */
    function syncRunningMotion(node) {
      const scale = Number.parseFloat(globalThis.getComputedStyle?.(document.documentElement).getPropertyValue("--af-motion-scale")) || 1;
      const now = Date.now();
      node.style?.setProperty("--domain-pulse-delay", `-${now % (1800 * scale)}ms`);
      node.style?.setProperty("--domain-scan-delay", `-${now % (2400 * scale)}ms`);
    }
    const modelFocusKey = (domainId, agentId) => encodeURIComponent(JSON.stringify([domainId, agentId]));
    function row(domain) {
      for (const worker of domain.historyMembers) workerNumber(domain, worker);
      const item = el("li", undefined, "domain-row"); item.dataset.status = domain.status; item.dataset.running = String(domain.running.length > 0);
      const row = el("div", undefined, "domain-row-button"); row.dataset.domainId = domain.id;
      row.setAttribute("role", "group"); row.setAttribute("aria-label", domain.name);
      row.setAttribute("aria-current", String(view === "detail" && domain.id === selectedId));
      const showDetail = worker => {
        returnToPreview = true; selectedWorkers.set(domain.id, worker.agentId); historyFilters.set(domain.id, { agentId: worker.agentId });
        selectedId = domain.id; view = "detail"; render();
        if (historyNode) historyNode.scrollTop = 0;
        container.querySelector(".domain-detail h3")?.focus({ preventScroll: true });
      };
      const top = el("h2", undefined, "domain-row-top");
      const lines = el("div", undefined, "domain-model-lines"); lines.id = "domain-lines-" + encodeURIComponent(domain.id);
      lines.setAttribute("role", "group"); lines.setAttribute("aria-label", `${domain.name} · ${label("수행자", "Performers")}`);
      // A tree node: the heading chevron folds the domain's lines, which hang from its indent guide.
      const expanded = !collapsedDomains.has(domain.id);
      const setExpanded = next => { if (next) collapsedDomains.delete(domain.id); else collapsedDomains.add(domain.id); render(); };
      const toggle = el("button", undefined, "domain-row-toggle"); toggle.type = "button";
      toggle.dataset.domainToggle = encodeURIComponent(domain.id);
      toggle.setAttribute("aria-expanded", String(expanded)); toggle.setAttribute("aria-controls", lines.id);
      toggle.setAttribute("aria-label", domain.name); toggle.title = expanded ? label("접기", "Collapse") : label("펼치기", "Expand");
      toggle.append(icon("m6 4 4 4-4 4")); lineButtons.push(toggle);
      lines.hidden = !expanded;
      // Clicking anywhere on the heading folds it, as in a tree; the chevron is its keyboard control. Details open per performer line.
      top.addEventListener("click", () => setExpanded(!expanded));
      const name = el("span", undefined, "domain-row-title"); name.dataset.domainFocus = domain.id;
      if (pending.size) {
        name.append(el("span", domain.name, "domain-tag"));
        const summary = el("span", undefined, "domain-summary");
        summary.append(loading.skeleton(label("수행자 기록을 불러오는 중입니다.", "Loading performer records."), 1, "domain-summary-skeleton"));
        top.append(toggle, name, summary); row.append(top, lines);
        if (expanded) lines.append(loading.skeleton(label("수행자 라인을 불러오는 중입니다.", "Loading performer lines."), 2, "domain-line-skeleton"));
        rowButtons.set(domain.id, toggle); item.append(row); return item;
      }
      const recent = recentActivity(domain);
      name.append(el("span", domain.name, "domain-tag"));
      name.title = [domain.name, staffing(domain), summaryText(domain), recent && `${label("최근 활동", "Latest activity")} ${when(recent)}`].filter(Boolean).join(" · ");
      if (recent) name.dataset.recent = recent;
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
      top.append(toggle, name, summary, assigned); row.append(top, lines);
      if (expanded) for (const worker of domain.members.filter(worker => lineMatches(domain, worker)).sort((a, b) => workerNumber(domain, a) - workerNumber(domain, b))) {
        const preview = el("button", undefined, "domain-task-preview"); preview.type = "button";
        preview.dataset.agentId = worker.agentId; preview.dataset.modelFocus = modelFocusKey(domain.id, worker.agentId);
        preview.dataset.status = workerState(worker);
        if (preview.dataset.status === "running") syncRunningMotion(preview);
        preview.setAttribute("aria-current", String(view === "detail" && domain.id === selectedId && historyFilters.get(domain.id)?.agentId === worker.agentId));
        const identity = `${label("수행자", "Performer")} ${workerNumber(domain, worker)} · ${shortWorker(worker)}`;
        preview.title = `${identity} — ${workerTask(worker)}`;
        preview.setAttribute("aria-label", `${label("수행 이력 열기", "Open execution history")}: ${preview.title}`);
        const info = el("span", undefined, "domain-performer-info"); info.title = identity;
        const role = el("span", profiles[worker.workProfile] || worker.workProfile || label("수행자", "Performer"), "domain-performer-role maestro-role");
        const roleType = { work: "expert", workLight: "worker", explore: "explorer", scribe: "scribe", designer: "designer", verification: "verifier" }[worker.workProfile];
        if (roleType) role.dataset.agentRole = roleType;
        const model = el("span", workerModel(worker) ? modelAlias(workerModel(worker)) : label("모델 미기록", "Model unrecorded"), "domain-performer-model");
        if (workerModel(worker)) model.title = [worker.provider, workerModel(worker)].filter(Boolean).join(" · ");
        if (worker.provider && workerModel(worker)) model.dataset.provider = worker.provider;
        // Status leads the line as a coloured dot; its text stays for tooltips and screen readers.
        const state = el("span", sessionState(worker), "domain-performer-state"); state.dataset.status = workerState(worker);
        state.title = statuses[workerState(worker)].text; state.setAttribute("role", "img"); state.setAttribute("aria-label", state.title);
        info.append(state, role, model);
        const title = el("span", compactTaskTitle(worker), "domain-performer-task"); title.title = workerTask(worker);
        // A re-run of the same task says so on the line; a first execution adds nothing.
        const latestEntry = worker.latestRun && entries.find(e => e.id === worker.latestRun.workflowId);
        const latestTask = latestEntry?.tasks?.find(t => t.id === worker.latestRun.taskId);
        const latestRound = latestTask ? executionRound(latestTask, worker.latestRun) : "";
        if (latestRound && (latestTask.runs || []).filter(r => r.role !== "verification").length > 1) {
          title.dataset.round = latestRound; title.title += " · " + latestRound;
        }
        const activity = el("span", activityLine(worker), "domain-performer-activity");
        if (activity.textContent) { activity.title = activity.textContent; activity.setAttribute("aria-label", `${label("작업 현황", "Activity")}: ${activity.textContent}`); }
        const timing = workerTiming(worker), duration = el("span", undefined, "domain-performer-duration");
        duration.setAttribute("aria-label", label("수행시간", "Elapsed time"));
        const updateDuration = () => { duration.textContent = elapsedTime(timing); };
        updateDuration();
        if (timing.live && Number.isFinite(timing.start)) durationUpdates.push(updateDuration);
        preview.title = `${identity} · ${statuses[workerState(worker)].text} — ${workerTask(worker)}`;
        preview.setAttribute("aria-label", `${label("수행 이력 열기", "Open execution history")}: ${preview.title}`);
        preview.append(info, title, activity, duration);
        preview.addEventListener("click", () => showDetail(worker)); lines.append(preview); lineButtons.push(preview);
      }
      if (expanded && !domain.members.length && !filtering()) {
        lines.append(el("span", label("미고용 — 고용 합의 필요", "Not hired — employment agreement needed"), "domain-task-preview domain-unhired"));
      }
      const firstLine = lines.querySelector?.(".domain-task-preview[data-agent-id]") || lineButtons.find(button => button.dataset.agentId && button.closest?.(".domain-row-button") === row);
      row.addEventListener("keydown", event => {
        const index = lineButtons.indexOf(event.target);
        if (index < 0) return;
        // Tree keys: Left folds the domain or returns to its chevron; Right unfolds it, then enters its first line.
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          if (event.target !== toggle) { if (event.key === "ArrowLeft") toggle.focus(); }
          else if (expanded !== (event.key === "ArrowRight")) setExpanded(!expanded);
          else if (expanded) firstLine?.focus();
          return;
        }
        const next = { ArrowDown: index + 1, ArrowUp: index - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault(); lineButtons[Math.max(0, Math.min(lineButtons.length - 1, next))]?.focus();
      });
      rowButtons.set(domain.id, firstLine || toggle); item.append(row); return item;
    }
    function workerSummary(worker) {
      // Generated performer IDs are not shown; the profile, provider and model describe a performer to a reader.
      return [worker.workProfile && (profiles[worker.workProfile] || worker.workProfile), [worker.provider, worker.model].filter(Boolean).join(" · "),
        worker.availability && worker.availability !== "idle" ? holds[worker.availability] || worker.availability : null, `${label("실행", "runs")} ${worker.runCount || 0}`].filter(Boolean).join(" · ");
    }
    /** Closing the detail restores focus without moving the list scroll. */
    function closeDetail(domainId) {
      view = "list"; render();
      const preview = container.querySelector?.(`[data-model-focus="${modelFocusKey(domainId, selectedWorkers.get(domainId))}"]`);
      (preview || rowButtons.get(domainId))?.focus({ preventScroll: true });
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
    /** Details belong to one performer: its identity, current task and its own session history; domain settings stay folded below. */
    function detail(domain) {
      const agentId = historyFilters.get(domain.id)?.agentId || selectedWorkers.get(domain.id);
      const owner = domain.historyMembers.find(w => w.agentId === agentId);
      if (!owner) return null;
      const pane = el("article", undefined, "domain-detail"); pane.id = "domain-detail-panel";
      const identity = [profiles[owner.workProfile] || owner.workProfile || label("수행자", "Performer"), workerModel(owner) ? modelAlias(workerModel(owner)) : label("모델 미기록", "Model unrecorded")].join(" · ");
      pane.setAttribute("aria-label", `${label("수행자 상세", "Performer details")}: ${identity}`);
      pane.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); closeDetail(domain.id); } });
      const head = el("div", undefined, "domain-detail-head");
      const close = el("button", undefined, "maestro-icon-button domain-close"); close.type = "button";
      const closeLabel = label("상세 닫기", "Close details"); close.setAttribute("aria-label", closeLabel); close.title = closeLabel;
      close.append(icon("M4 4l8 8M12 4l-8 8"));
      close.addEventListener("click", () => closeDetail(domain.id));
      // The model name opens this performer's chat (view-only) in its own editor tab.
      const heading = el("h3"); heading.tabIndex = -1; heading.dataset.historyFocus = "domain-heading";
      const runId = owner.latestRun?.runId;
      heading.append(el("span", `${profiles[owner.workProfile] || owner.workProfile || label("수행자", "Performer")} · `));
      if (workerModel(owner) && runId) {
        const chat = el("button", modelAlias(workerModel(owner)), "domain-chat-open"); chat.type = "button"; chat.dataset.openChat = owner.agentId;
        chat.title = `${[owner.provider, workerModel(owner)].filter(Boolean).join(" · ")} · ${label("수행자 채팅 열기", "Open performer chat")}`;
        chat.setAttribute("aria-label", chat.title);
        chat.addEventListener("click", () => vscode.postMessage({ type: "worker.chat.open", agentId: owner.agentId, runId }));
        heading.append(chat);
      } else heading.append(el("span", workerModel(owner) ? modelAlias(workerModel(owner)) : label("모델 미기록", "Model unrecorded")));
      const state = workerState(owner);
      // A running performer's heading dot and current-task lines move with the list's motion phase.
      pane.dataset.status = state; if (state === "running") syncRunningMotion(pane);
      const where = el("span", undefined, "domain-status");
      const dot = el("span", "", "domain-performer-state"); dot.dataset.status = state; dot.setAttribute("aria-hidden", "true");
      where.append(dot, el("span", `${statuses[state].text} · `), el("span", domain.name, "domain-tag"));
      // Performer actions sit in the heading row; only an open form or a notice takes a line of its own.
      const actions = performerActions(domain, owner);
      head.append(heading, where, actions.bar, close);
      pane.append(head);
      if (active(owner)) {
        const now = el("ul", undefined, "domain-acting"); now.setAttribute("aria-label", label("현재 작업", "Current tasks"));
        now.tabIndex = 0; now.dataset.domainId = domain.id; actingNode = now;
        now.append(el("li", `${label("현재 작업", "Current task")} — ${workerTask(owner)}`));
        pane.append(now);
      }
      // One performer is one model session, so its executions form a single newest-first list without session headings.
      const executions = historyItems(domain).filter(item => item.worker.agentId === owner.agentId).sort((a, b) => b.at.localeCompare(a.at));
      const body = el("div", undefined, "domain-detail-body"); body.dataset.domainId = domain.id;
      body.tabIndex = 0; body.setAttribute("role", "region"); body.setAttribute("aria-label", label("수행 이력", "Execution history"));
      if (actions.children.length) pane.append(actions);
      pane.append(body); historyNode = body;
      if (!executions.length) body.append(el("p", label("기록된 수행이 없습니다.", "No recorded executions.")));
      else {
        const list = el("ol", undefined, "domain-timeline domain-execution-history"); list.dataset.agentId = owner.agentId;
        executions.forEach(item => list.append(historyEntry(item)));
        body.append(list);
      }
      return pane;
    }
    /** The loops this performer runs now: each can be stopped or moved to another model. */
    function performerLoops(owner) {
      const loops = new Map();
      for (const entry of entries) {
        if (!entry.loopId || ["completed", "cancelled"].includes(entry.status)) continue;
        for (const task of entry.tasks || []) if ((task.workAgentId || entry.workAgentId) === owner.agentId) loops.set(entry.loopId, { entry, task });
      }
      for (const current of owner.currentTasks || []) {
        const entry = entries.find(value => value.id === current.workflowId);
        if (entry?.loopId && !loops.has(entry.loopId)) loops.set(entry.loopId, { entry, task: { id: current.taskId, title: current.title } });
      }
      return [...loops.values()];
    }
    /** Marks the performer's action as pending before its literal message is posted; render follows the post. */
    function pend(owner, type) { actionPending.set(owner.agentId, type); actionNotice.delete(owner.agentId); }
    /** Visibility belongs to the screen; model changes and stops go through the host. */
    function performerActions(domain, owner) {
      const box = el("div", undefined, "domain-performer-actions");
      const bar = el("div", undefined, "domain-action-bar");
      const pending = actionPending.get(owner.agentId);
      const loops = performerLoops(owner), running = active(owner);
      const action = (text, onClick, extra = "") => {
        const button = el("button", text, "maestro-button " + extra); button.type = "button";
        button.disabled = Boolean(pending); button.addEventListener("click", onClick); bar.append(button); return button;
      };
      const toggle = (kind, text) => {
        const open = actionForm?.agentId === owner.agentId && actionForm.kind === kind;
        const button = action(text, () => {
          actionForm = open ? undefined : { agentId: owner.agentId, kind };
          if (!open && kind === "handoff" && !handoffModels) vscode.postMessage({ type: "handoff.models.request" });
          render(); container.querySelector(".domain-action-form textarea, .domain-action-form select")?.focus();
        });
        button.setAttribute("aria-expanded", String(open)); button.dataset.actionToggle = kind;
        return button;
      };
      // Instructions go through the conductor; a running task can move to another model or stop.
      if (running && loops.length) toggle("handoff", label("모델 변경", "Change model"));
      for (const { entry, task } of running ? loops : []) {
        const stop = action(pending === "worker.stop" ? label("중지 중", "Stopping") : label("강제 중지", "Force stop"),
          () => { pend(owner, "worker.stop"); vscode.postMessage({ type: "worker.stop", agentId: owner.agentId, loopId: entry.loopId, workflowId: entry.id, taskId: task.id }); render(); }, "maestro-danger");
        stop.title = task.title || task.id; stop.setAttribute("aria-label", `${stop.textContent} · ${stop.title}`); stop.dataset.stopLoop = entry.loopId;
      }
      const hidden = hiddenWorkerIds.has(owner.agentId);
      const visibility = action(hidden ? label("숨김 해제", "Unhide performer") : label("수행자 숨김", "Hide performer"), () => {
        pendingVisibility = owner.agentId; actionNotice.delete(owner.agentId);
        vscode.postMessage({ type: "worker.visibility", agentId: owner.agentId, hidden: !hidden }); render();
      });
      visibility.dataset.hideWorker = owner.agentId;
      visibility.disabled = Boolean(pendingVisibility);
      // The bar goes in the detail heading; the box keeps only an open form or a notice.
      box.bar = bar;
      if (actionForm?.agentId === owner.agentId && actionForm.kind === "handoff" && running && loops.length) box.append(handoffForm(owner, loops, Boolean(pending)));
      if (actionNotice.get(owner.agentId)) { const notice = el("p", actionNotice.get(owner.agentId), "domain-capacity-error"); notice.setAttribute("role", "alert"); box.append(notice); }
      return box;
    }
    function handoffForm(owner, loops, busy) {
      const form = el("form", undefined, "domain-action-form");
      const key = owner.agentId + ":handoff", draft = actionDrafts.get(key) || {};
      const select = (name, options, value) => {
        const field = el("label", name, "domain-action-label"), input = el("select");
        for (const [optionValue, text] of options) { const option = el("option", text); option.value = optionValue; input.append(option); }
        if (value !== undefined) input.value = value; field.append(input); form.append(field); return input;
      };
      const loop = loops.length > 1 ? select(label("작업", "Task"), loops.map(({ entry, task }) => [entry.loopId, task.title || task.id]), draft.loopId) : undefined;
      const models = (handoffModels || []).filter(model => model.id !== workerModel(owner));
      const model = select(label("새 모델", "New model"), models.length ? models.map(item => [item.id, `${modelAlias(item.id)} · ${item.provider}`])
        : [["", handoffModels ? label("바꿀 수 있는 모델이 없습니다.", "No other model is available.") : label("모델 목록을 불러오는 중입니다.", "Loading models.")]], draft.model);
      const reason = el("textarea"); reason.rows = 2; reason.maxLength = 2000; reason.value = draft.reason || "";
      reason.placeholder = label("변경 사유", "Reason"); reason.setAttribute("aria-label", reason.placeholder);
      const keep = () => actionDrafts.set(key, { loopId: loop?.value, model: model.value, reason: reason.value });
      for (const input of [loop, model, reason].filter(Boolean)) input.addEventListener("input", keep);
      const submit = el("button", label("변경", "Change"), "maestro-button is-primary"); submit.type = "submit";
      submit.disabled = model.disabled = reason.disabled = busy || !models.length;
      form.append(reason);
      if (handoffModelsError) { const problem = el("p", handoffModelsError, "domain-capacity-error"); problem.setAttribute("role", "alert"); form.append(problem); }
      form.append(el("p", label("진행 중인 실행을 먼저 멈추고 새 세션에서 이어 갑니다. 이전 세션 기록은 그대로 남습니다.", "The running work stops first and continues in a new session; earlier records stay."), "domain-detail-summary"), submit);
      form.addEventListener("submit", event => {
        event.preventDefault();
        const target = loops.find(({ entry }) => entry.loopId === (loop?.value || loops[0]?.entry.loopId));
        if (!target || !model.value || !reason.value.trim() || submit.disabled) { if (!reason.value.trim()) reason.focus(); return; }
        keep(); { pend(owner, "worker.handoff"); vscode.postMessage({ type: "worker.handoff", agentId: target.entry.workAgentId || owner.agentId, loopId: target.entry.loopId, toModel: model.value, reason: reason.value.trim() }); render(); };
      });
      return form;
    }
    function workDescription(text) {
      // The brief's Title line is the task title already shown above it.
      const markdown = globalThis.AgentFactoryChat.requestMarkdown(text.replace(/^\s*Title:[^\n]*(?:\n|$)/, ""), label("수행요청서", "Work request"));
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
      // An opened execution never folds again inside it: the goal leads and the rest of the request follows.
      const body = el("div", undefined, "domain-work-description");
      body.append(summary, markdown); return body;
    }
    /** The run's full result once read; the first request asks the host, later renders reuse the reply. */
    function fullResult(agentId, runId) {
      const key = agentId + "/" + runId;
      if (!results.has(key) && !resultRequests.has(key) && agentId) {
        resultRequests.add(key); vscode.postMessage({ type: "team.run.result", agentId, runId });
      }
      return results.get(key);
    }
    function resultMessage(text, options) {
      const transcript = el("div", undefined, "timeline domain-result-transcript");
      const message = el("article", undefined, "message message-assistant message-final");
      const content = el("div", undefined, "message-content");
      chatMarkdown.renderAssistantText(content, chatMarkdown.assistantDisplayText(text), "final", options);
      message.append(content); transcript.append(message); return transcript;
    }
    /** The open report modal, filled when its result arrives: { key, body }. */
    let reportDialog;
    function reportBody(key) {
      const full = results.get(key);
      if (full?.text) {
        const documents = globalThis.AgentFactoryWorkDocuments;
        const report = chatMarkdown && documents.report(chatMarkdown.assistantDisplayText(full.text), chatMarkdown.markdown);
        const content = chatMarkdown ? resultMessage(full.text, { reportCard: false }) : el("pre", full.text, "maestro-request-text");
        return documents.card({ kind: "report", title: report?.title, body: [content] });
      }
      return full ? el("p", label("보고서를 읽지 못했습니다.", "Could not read the report."), "maestro-text") : loading.indicator(label("보고서를 불러오는 중입니다.", "Loading the report."), "maestro-text");
    }
    /** The work report in the same fixed-size modal as the work request. */
    function reportView(worker, run, task) {
      document.querySelector(".maestro-request-view")?.remove();
      const priorFocus = document.activeElement, key = worker.agentId + "/" + run.runId;
      const dialog = el("dialog", undefined, "maestro-request-view domain-report-view");
      dialog.setAttribute("aria-labelledby", "report-view-title");
      const header = el("header", undefined, "maestro-detail-title");
      const title = el("h2", task.title); title.id = "report-view-title";
      const close = el("button", undefined, "maestro-icon-button"); close.type = "button";
      close.setAttribute("aria-label", label("닫기", "Close")); close.append(icon("M4 4l8 8M12 4l-8 8"));
      close.addEventListener("click", () => dialog.close());
      header.append(title, close);
      const section = el("section", undefined, "maestro-block");
      const body = el("div", undefined, "domain-report-body"); body.append(reportBody(key)); section.append(body);
      dialog.append(header, section);
      reportDialog = { key, body };
      dialog.addEventListener("close", () => { dialog.remove(); if (reportDialog?.body === body) reportDialog = undefined; if (priorFocus?.isConnected) priorFocus.focus(); });
      document.body.append(dialog); dialog.showModal(); close.focus();
      fullResult(worker.agentId, run.runId);
    }
    /** First execution or the Nth round of the same task; a different task is a separate execution, never a re-run. */
    function executionRound(task, run) {
      if (!run?.runId || run.role === "verification") return "";
      const runs = (task.runs || []).filter(r => r.role !== "verification")
        .sort((a, b) => (a.acceptedAt || a.startedAt || "").localeCompare(b.acceptedAt || b.startedAt || ""));
      const index = runs.findIndex(r => r.runId === run.runId);
      if (index < 0) return "";
      return index === 0 ? label("첫 수행", "First execution") : label(`재수행 · ${index + 1}회차`, `Re-run · round ${index + 1}`);
    }
    /** One execution in the performer's history: what it was asked (work request) and what it reported (work report). */
    function historyEntry({ entry, task, worker, run, current, at }) {
      const item = el("li", undefined, "domain-timeline-item" + (current ? " domain-timeline-current" : ""));
      item.dataset.workflowId = entry.id; item.dataset.taskId = task.id; item.dataset.runId = run?.runId || "";
      item.dataset.historyFocus = encodeURIComponent(JSON.stringify([entry.id, task.id, worker.agentId, run?.runId]));
      item.dataset.at = at; item.tabIndex = -1;
      if (run?.status) item.dataset.status = run.status;
      if (selectedExecution === item.dataset.historyFocus) item.setAttribute("aria-current", "true");
      const state = run ? runStates[run.status] || run.status : holds[worker.availability] || runStates[task.workStatus] || label("대기", "Waiting");
      const round = executionRound(task, run);
      const head = el("div", undefined, "domain-timeline-head");
      head.append(el("strong", task.title));
      // Each execution's work request and work report open from its folded heading, beside the title (message 5bb73e27).
      if (run?.runId && worker.agentId) {
        const documents = el("span", undefined, "domain-entry-documents");
        for (const [kind, name, exists] of [["request", label("요청서", "Request"), run.request?.availability === "recorded"], ["result", label("보고서", "Report"), run.result?.availability === "recorded" || run.report === "present"]]) {
          if (!exists) continue;
          const open = el("button", name, "domain-document-open"); open.type = "button"; open.dataset.document = kind;
          open.setAttribute("aria-label", `${name} ${label("열기", "open")}: ${task.title}`);
          // The click opens the document as a fixed-size modal (message ba128904): the request through the host's request view,
          // the report rendered here; the heading it sits in does not fold or unfold.
          open.addEventListener("click", event => { event.preventDefault(); event.stopPropagation();
            if (kind === "result") reportView(worker, run, task);
            else vscode.postMessage({ type: "team.run.open", agentId: worker.agentId, runId: run.runId, document: kind }); });
          documents.append(open);
        }
        if (documents.children.length) head.append(documents);
      }
      head.append(el("span", [when(at), state, round].filter(Boolean).join(" · "), "domain-timeline-when"));
      if (round) head.lastChild.dataset.round = round;
      const fields = el("dl", undefined, "domain-history-fields");
      const resultText = run?.result?.highlight || run?.result?.summary;
      const field = (name, cls) => {
        const term = el("dt");
        term.append(el("span", name));
        const value = el("dd", undefined, cls); fields.append(term, value); return value;
      };
      // The run in progress says what it is doing now, read again with each roster refresh.
      const live = run?.runId && worker.latestRun?.runId === run.runId ? activityLine(worker) : "";
      if (live) field(label("지금 하는 일", "Doing now"), "domain-history-now").textContent = live;
      const humanCommands = (task.commands || []).filter(c => c.sender === "human" && (run ? c.runId === run.runId : !c.runId));
      const userText = [run?.humanRequest?.text, ...humanCommands.map(c => c.text)].filter(Boolean).join("\n\n");
      const user = field(label("사용자 요청", "User request"), "domain-history-request");
      user.textContent = userText || label("연결된 사용자 요청이 없습니다.", "No linked user request.");
      // The whole user message is shown here; the conductor's run record is not a work request and opens nowhere.
      const pending = !run || ["running", "starting", "accepted", "queued"].includes(run.status);
      // The work report and the work request are the documents of the conductor–performer exchange; each is a card of its
      // own (Human request 2026-10-18, message 6c7de5cf). The outcome comes right after the user request; the conductor's
      // request mostly restates the user request, so it comes last.
      const cards = el("div", undefined, "work-doc-cards");
      // "Original" opens the recorded file itself; the card already shows its rendered form.
      const openRecorded = kind => run?.runId && worker.agentId ? () => vscode.postMessage({ type: "team.run.open", agentId: worker.agentId, runId: run.runId, document: kind, raw: true }) : undefined;
      const reported = run?.result?.availability === "recorded" || run?.report === "present";
      const report = el("div", undefined, "domain-timeline-result");
      const full = run?.result?.availability === "recorded" ? fullResult(worker.agentId, run.runId) : undefined;
      // The folded heading already carries the stated result, so an opened execution shows the whole report.
      const structuredReport = full?.text && chatMarkdown && globalThis.AgentFactoryWorkDocuments.report(chatMarkdown.assistantDisplayText(full.text), chatMarkdown.markdown);
      if (full?.text && chatMarkdown) report.append(resultMessage(full.text, { reportCard: false }));
      else report.textContent = resultText || (run?.result?.availability === "error" || full?.error ? label("보고서를 읽지 못했습니다.", "Could not read the report.") : pending ? label("보고서 작성 전", "Report pending") : run?.result?.availability === "missing" || run?.report === "missing" ? label("수행보고서 없음", "Report unavailable") : label("기록된 결과 요약이 없습니다.", "No recorded result summary."));
      const instruction = run?.instruction || (!run && task.description);
      const request = el("div", undefined, "domain-history-work");
      if (instruction) request.append(workDescription(instruction));
      else request.textContent = !run ? label("수행요청서 작성 전", "Request pending") : run.request?.availability === "missing" ? label("수행요청서 없음", "Request unavailable") : label("기록된 수행요청서가 없습니다.", "No recorded work request.");
      const card = globalThis.AgentFactoryWorkDocuments.card;
      cards.append(card({ kind: "report", title: structuredReport?.title, status: run ? runStates[run.status] || run.status : "", onOpen: reported ? openRecorded("result") : undefined, body: [report] }),
        card({ kind: "request", onOpen: run?.request?.availability === "recorded" ? openRecorded("request") : undefined, body: [request] }));
      // Each execution folds to its title, time and stated result (message 444166ea: all start folded); only the running
      // execution and one opened from another screen start open.
      const fold = el("details", undefined, "domain-entry"); const entryKey = item.dataset.historyFocus + ":entry"; fold.dataset.id = entryKey;
      fold.open = open.has(entryKey) || (current || selectedExecution === item.dataset.historyFocus) && !closed.has(entryKey);
      fold.addEventListener("toggle", () => { if (fold.open) { open.add(entryKey); closed.delete(entryKey); } else { open.delete(entryKey); closed.add(entryKey); } });
      const summary = el("summary", undefined, "domain-entry-summary"); summary.dataset.historyFocus = encodeURIComponent(entryKey);
      const chevron = icon("M6 4l4 4-4 4"); chevron.classList?.add("domain-entry-chevron");
      head.prepend(chevron);
      summary.append(head);
      if (resultText) summary.append(el("span", resultText, "domain-entry-outcome"));
      fold.append(summary, fields, cards);
      item.append(fold);
      // Recorded identities and times stay available for diagnosis.
      if (run?.runId) {
        const facts = [
          [label("세션", "Session"), run.sessionId], [label("실행", "Run"), run.runId], [label("수행자", "Performer"), worker.agentId],
          [label("공급자 · 모델", "Provider · model"), [run.provider || worker.provider, run.model || workerModel(worker)].filter(Boolean).join(" · ")],
          [label("작업", "Task"), [entry.id, task.id].filter(Boolean).join(" / ")],
          [label("접수", "Accepted"), run.acceptedAt && when(run.acceptedAt)], [label("시작", "Started"), run.startedAt && when(run.startedAt)],
          [label("종료", "Finished"), run.finishedAt && when(run.finishedAt)]
        ].filter(([, value]) => value);
        // IDs stay out of the reading content and need no fold of their own: the time line's tooltip carries them.
        const time = head.querySelector(".domain-timeline-when");
        if (time && facts.length) time.title = facts.map(([name, value]) => `${name}: ${value}`).join("\n");
      }
      return item;
    }
    function render() {
      if (pressedPointer !== undefined) { deferredRender = true; return; }
      if (renderTimer !== undefined) { clearTimeout(renderTimer); renderTimer = undefined; }
      deferredRender = false;
      if (durationTimer !== undefined) { clearInterval(durationTimer); durationTimer = undefined; }
      durationUpdates = [];
      const focused = document.activeElement, focusRow = focused?.dataset?.domainFocus;
      const focusHistory = focused?.dataset?.historyFocus, focusModel = focused?.dataset?.modelFocus, focusToggle = focused?.dataset?.domainToggle;
      layoutObserver?.disconnect(); lineButtons = [];
      const historyScroll = historyNode && historyNode.dataset.domainId === selectedId ? historyNode.scrollTop : 0;
      const historyFocused = focused === historyNode;
      const actingScroll = actingNode && actingNode.dataset.domainId === selectedId ? actingNode.scrollTop : 0;
      const actingFocused = focused === actingNode;
      if (listNode) listScroll = listNode.scrollTop;
      // Native details toggles are queued; snapshot the current DOM before a live update can replace it.
      for (const d of container.querySelectorAll?.(".domain-entry") || []) {
        if (d.open) { open.add(d.dataset.id); closed.delete(d.dataset.id); }
        else { open.delete(d.dataset.id); closed.add(d.dataset.id); }
      }
      container.replaceChildren(); rowButtons = new Map(); historyNode = undefined; actingNode = undefined;
      const all = domains();
      const hiddenCount = new Set(all.flatMap(domain => domain.members.filter(worker => hiddenWorkerIds.has(worker.agentId)).map(worker => worker.agentId))).size;
      if (!hiddenCount) showHiddenWorkers = false;
      if (hiddenToggle) {
        hiddenToggle.hidden = hiddenCount === 0;
        hiddenToggle.title = `${label("숨긴 수행자", "Hidden performers")} ${hiddenCount}`;
        hiddenToggle.setAttribute("aria-label", hiddenToggle.title);
        hiddenToggle.setAttribute("aria-pressed", String(showHiddenWorkers));
      }
      if (!loaded && (error || !pending.size)) { container.append(error ? el("p", `${label("상태를 불러오지 못했습니다.", "Could not load state.")} ${error}`, "domain-state") : loading.skeleton(label("도메인 상태를 불러오는 중입니다.", "Loading domain state."), 4, "domain-state domain-skeleton")); return restore(focusRow); }
      if (error) container.append(el("p", `${label("최근 갱신 실패 — 마지막 상태를 표시합니다.", "Last refresh failed — showing the last state.")} ${error}`, "domain-state"));
      if (pending.size) container.append(loading.indicator(label("작업과 수행자 기록을 불러오는 중입니다.", "Loading tasks and performer records."), "domain-state"));
      if (team?.status === "unsupported") container.append(el("p", label("설치된 런타임이 수행자 기록을 제공하지 않아 도메인만 표시합니다.", "The installed runtime has no performer records; only domains are shown."), "domain-state"));
      else if (team?.status === "error") container.append(el("p", `${label("수행자 기록을 읽지 못했습니다.", "Performer records could not be read.")} ${team.error || ""}`, "domain-state"));
      const visible = all.sort((a, b) => statuses[a.status].rank - statuses[b.status].rank || a.name.localeCompare(b.name));
      if (!all.length && pending.size) return restore(focusRow);
      if (!all.length) { container.append(el("p", label("등록된 도메인이 없습니다. 수행자 탭에서 분류를 만들거나 지휘자와 고용 범위를 합의하십시오.", "No domains yet. Create one in the Workers tab or agree on hiring with the conductor."), "domain-state")); return restore(focusRow); }
      const selected = view === "detail" ? visible.find(d => d.id === selectedId) : undefined;
      if (!selected) view = "list";
      const workspace = el("div", undefined, "domain-workspace"); workspace.dataset.view = view;
      listNode = el("div", undefined, "domain-list"); listNode.setAttribute("aria-label", label("도메인 목록", "Domain list"));
      const markNarrow = () => { listNode.dataset.narrow = String(listNode.clientWidth > 0 && listNode.clientWidth < 700); };
      const list = el("ul", undefined, "domain-group domain-table"); list.setAttribute("aria-label", label("도메인", "Domains"));
      const shown = filtering() ? visible.filter(d => d.members.some(worker => lineMatches(d, worker))) : visible;
      for (const d of shown) list.append(row(d));
      if (!shown.length) listNode.append(el("p", label("검색·필터에 맞는 수행자가 없습니다.", "No performers match the search and filter."), "domain-state"));
      listNode.append(list);
      workspace.append(listNode);
      let resizeDetail;
      const pane = selected && detail(selected);
      if (pane) { workspace.append(pane); resizeDetail = detailResizer(pane); } else if (selected) { view = "list"; workspace.dataset.view = view; }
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
      else if (focusToggle) container.querySelector(`[data-domain-toggle="${focusToggle}"]`)?.focus({ preventScroll: true });
      else restore(focusRow);
    }
    function restore(rowId) {
      rowButtons.get(rowId)?.focus({ preventScroll: true });
    }
    return {
      restoreFocus() { (historyNode || rowButtons.get(selectedId))?.focus({ preventScroll: true }); },
      selectTask(workflowId, taskId) {
        pendingTask = { workflowId, taskId };
        const domain = domains().find(d => historyItems(d).some(item => item.entry.id === workflowId && item.task.id === taskId));
        if (domain) {
          const target = historyItems(domain).filter(item => item.entry.id === workflowId && item.task.id === taskId).at(-1);
          if (target?.worker.agentId) {
            selectedWorkers.set(domain.id, target.worker.agentId); historyFilters.set(domain.id, { agentId: target.worker.agentId });
            showHiddenWorkers = hiddenWorkerIds.has(target.worker.agentId);
          }
          // The selected performer's line must be visible, so its folded domain opens.
          collapsedDomains.delete(domain.id);
          selectedId = domain.id; selectedExecution = undefined; view = "detail"; pendingTask = undefined; render();
          const item = [...container.querySelectorAll(".domain-timeline-item")].filter(n => n.dataset.workflowId === workflowId && n.dataset.taskId === taskId).sort((a, b) => a.dataset.at.localeCompare(b.dataset.at)).at(-1);
          if (item) {
            for (let parent = item.parentElement; parent && parent !== historyNode; parent = parent.parentElement) if (parent.tagName === "DETAILS") { parent.open = true; open.add(parent.dataset.id); closed.delete(parent.dataset.id); }
            selectedExecution = item.dataset.historyFocus; item.setAttribute("aria-current", "true");
            item.scrollIntoView({ block: "nearest" }); item.focus({ preventScroll: true });
          }
        }
      },
      runResult(message) {
        const key = message.agentId + "/" + message.runId;
        if (!resultRequests.delete(key)) return;
        results.set(key, typeof message.text === "string" ? { text: message.text } : { error: String(message.error || "") });
        if (reportDialog?.key === key) reportDialog.body.replaceChildren(reportBody(key));
        if (view === "detail") render();
      },
      /** First-view domain names before tasks and performer records; ignored once the full state arrived. */
      preview(message) {
        if (loaded || error) return;
        if (message.domains && typeof message.domains === "object") registry = message.domains;
        pending = new Set((Array.isArray(message.pending) ? message.pending : []).filter(part => part === "tasks" || part === "team"));
        if (pending.size) render();
      },
      receive(message) {
        if (message.type !== "project.tasks") return;
        if (message.error) { error = String(message.error); pending = new Set(); render(); return; }
        error = ""; loaded = true; pending = new Set();
        entries = Array.isArray(message.entries) ? message.entries : entries;
        if (Array.isArray(message.hiddenWorkers)) hiddenWorkerIds = new Set(message.hiddenWorkers.filter(id => typeof id === "string" && id));
        if (message.domains && typeof message.domains === "object") registry = message.domains;
        if (message.modelAliases && typeof message.modelAliases === "object") modelAliases = message.modelAliases;
        team = message.team && typeof message.team === "object" ? { ...message.team, workers: (message.team.workers || []).map(w => ({ ...w, currentTasks: w.currentTasks || w.current || [], queuedTasks: w.queuedTasks || w.queued || [] })) } : team;
        if (pendingTask) this.selectTask(pendingTask.workflowId, pendingTask.taskId);
        render();
      },
      workerVisibilityResult(message) {
        const pending = pendingVisibility; pendingVisibility = undefined;
        if (pending && message.error) actionNotice.set(pending, `${label("실패", "Failed")}: ${message.error}`);
        if (Array.isArray(message.hiddenWorkers)) hiddenWorkerIds = new Set(message.hiddenWorkers.filter(id => typeof id === "string" && id));
        const close = !message.error && pending && selectedWorkers.get(selectedId) === pending;
        if (close) {
          if (actionForm?.agentId === pending) actionForm = undefined;
          view = "list";
        }
        render();
        if (close) (rowButtons.get(selectedId) || hiddenToggle)?.focus({ preventScroll: true });
      },
      /** The host's answer to a performer action: clear its pending state, keep an error, close a finished form. */
      workerResult(message) {
        if (actionPending.get(message.agentId) === message.action) actionPending.delete(message.agentId);
        if (message.error) actionNotice.set(message.agentId, `${label("실패", "Failed")}: ${message.error}`);
        else if (!message.cancelled) {
          actionNotice.delete(message.agentId);
          if (actionForm?.agentId === message.agentId) { actionDrafts.delete(message.agentId + ":" + actionForm.kind); actionForm = undefined; }
        }
        render();
      },
      handoffModels(message) {
        handoffModels = Array.isArray(message.models) ? message.models.filter(item => item && typeof item.id === "string") : [];
        handoffModelsError = message.error; render();
      },
      setFilter(next) {
        filter = { query: String(next?.query || ""), statuses: Array.isArray(next?.statuses) ? [...new Set(next.statuses.filter(status => Object.hasOwn(filterGroups, status)))] : [] };
        render();
      },
      render
    };
  };
})();
