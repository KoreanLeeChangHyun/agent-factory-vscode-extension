import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { parseRolePoolMessage } = await importTypeScript("src/protocol/role-pools.ts");
test("area role controls validate their private channel and strip supplied model overrides", () => {
  const area = { domainId: "domain-one" };
  const value = parseRolePoolMessage({ type: "role.pool.control", action: "hire-role", chatId: "chat-one", area, profile: "verification", settings: { model: "untrusted" } });
  assert.deepEqual(value, { type: "role.pool.control", action: "hire-role", chatId: "chat-one", area, profile: "verification" });
  assert.equal(parseRolePoolMessage({ ...value, profile: "main" }), undefined);
  assert.equal(parseRolePoolMessage({ ...value, area: { domainId: "" } }), undefined);
  assert.deepEqual(parseRolePoolMessage({ ...value, area: { domainId: "domain-one", subdomainId: "sub-one" } }).area, area);
  assert.equal(parseRolePoolMessage({ type: "role.pool.control", action: "create-child", chatId: "chat-one", areaId: "domain-one", name: "Child", expectedRevision: 1 }), undefined);
  assert.equal(parseRolePoolMessage({ ...value, action: "accept-area-task", text: "task" }), undefined);
  const task = parseRolePoolMessage({ ...value, profile: "workLight", action: "accept-area-task", text: "bounded", route: "work-verification" });
  assert.equal(task.profile, "workLight");
  assert.equal(task.route, "work-verification");
});

test("control-center role messages are sent, privately validated and handled using captured role presets", () => {
  const browser = readFileSync(new URL("../../static/js/role-pools.js", import.meta.url), "utf8");
  const host = readFileSync(new URL("../../src/infrastructure/vscode/windows/control-center-window.ts", import.meta.url), "utf8");
  assert.match(browser, /type: "role\.pool\.control"/);
  assert.match(host, /parseRolePoolMessage\(raw\)/);
  assert.match(host, /readAgentDefaults\(this\.orderStore\)\.project/);
  assert.match(host, /modelSelectionCatalog\(\)/);
  assert.match(host, /settings.*selected.*provider: detected\.provider/);
  assert.match(host, /this\.conductor\.control\(root, message\.chatId/);
});

test("performer and resolver controls are validated privately and never carry model settings", () => {
  const base = { type: "role.pool.control", chatId: "chat-one", commandId: "c1" };
  assert.deepEqual(parseRolePoolMessage({ ...base, action: "hire-performer", domainId: "domain-one", settings: { model: "x" } }),
    { ...base, action: "hire-performer", domainId: "domain-one" });
  assert.equal(parseRolePoolMessage({ ...base, action: "retire-performer" }), undefined);
  assert.deepEqual(parseRolePoolMessage({ ...base, action: "configure-resolver", areaId: "domain-one", settings: { model: "untrusted" } }),
    { ...base, action: "configure-resolver", areaId: "domain-one" });
  const escalate = { ...base, action: "escalate-resolver", delegationId: "del-1", expectedVersion: 4, reason: "stalled" };
  assert.deepEqual(parseRolePoolMessage({ ...escalate, settings: { model: "untrusted" } }), escalate);
  assert.equal(parseRolePoolMessage({ ...escalate, reason: " " }), undefined);
  assert.equal(parseRolePoolMessage({ ...escalate, expectedVersion: "4" }), undefined);
});

test("the Resolver is its own role-set row with no fallback and no supplied preset model", async () => {
  // Human request 2026-10-13: a Resolver tier above Expert; its model stays a Human selection.
  const { AGENT_ROLES, AGENT_ROLE_FALLBACK, mergeAgentSettings } = await importTypeScript("src/core/config/agent-settings.ts");
  const { factoryAgentPresets } = await importTypeScript("src/infrastructure/agent-factory/providers/provider-defaults.ts");
  const { DELEGATED_MODEL_ROLES, parseAgentFastModes } = await importTypeScript("src/common/types/agent-models.ts");
  assert.ok(AGENT_ROLES.includes("resolver"));
  assert.equal(AGENT_ROLE_FALLBACK.resolver, undefined);
  assert.ok(!DELEGATED_MODEL_ROLES.includes("resolver"), "Main's delegated agentModels never include the Resolver");
  // Provider sets never choose a Resolver; Maestro uses Fable 5.1 as the Human chose (2026-10-17).
  for (const preset of factoryAgentPresets().filter(preset => preset.id !== "factory-maestro")) assert.deepEqual(preset.settings.resolver, {}, preset.id);
  assert.deepEqual(factoryAgentPresets().find(preset => preset.id === "factory-maestro").settings.resolver, { model: "claude-fable-5-1", reasoningEffort: "high", fast: false });
  assert.deepEqual(mergeAgentSettings({ resolver: { model: "claude-fable-5-1", reasoningEffort: "high" } }).resolver,
    { model: "claude-fable-5-1", reasoningEffort: "high" });
  assert.deepEqual(parseAgentFastModes({ resolver: { "gpt-6-astra": true } }), { resolver: { "gpt-6-astra": true } });
  const settings = readFileSync(new URL("../../static/js/chat/agent-settings.js", import.meta.url), "utf8");
  // The set editor lists every role, Conductor-side first, then performers including the Resolver (Human request 2026-10-18).
  // The performer (direct) mode row sits beside the Conductor (Human request 2026-10-19).
  assert.match(settings, /\["conductor", "\w+", \["main", "direct", "router", "editor"\]\]/);
  assert.match(settings, /for \(const role of ROLE_GROUPS\.flatMap/);
  const host = readFileSync(new URL("../../src/infrastructure/vscode/windows/control-center-window.ts", import.meta.url), "utf8");
  assert.match(host, /message\.action === "configure-resolver" \? "resolver"/);
  assert.match(host, /Select the Resolver model in the agent settings first/);
  const template = readFileSync(new URL("../../templates/control-center.html", import.meta.url), "utf8");
  assert.match(template, /id="performers"/);
  assert.match(template, /performers\.js/);
});

class Node {
  constructor(tag) { this.tagName = tag; this.children = []; this.dataset = {}; this.attributes = {}; this.listeners = {}; this.textContent = ""; this.style = { setProperty() {}, removeProperty() {} }; this.isConnected = true; }
  getBoundingClientRect() { return { x: 0, y: 0, width: 0, height: 0, left: 0, right: 0, top: 0, bottom: 0 }; }
  setPointerCapture() {}
  releasePointerCapture() {}
  append(...nodes) { for (const n of nodes) this.children.push(typeof n === "string" ? Object.assign(new Node("#text"), { textContent: n }) : n); }
  prepend(...nodes) { this.children.unshift(...nodes); }
  replaceChildren() { this.children = []; }
  setAttribute(name, value) { this.attributes[name] = value; }
  focus() { this.focused = true; }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  querySelectorAll() { return []; }
  querySelector(selector) { return selector === "#performer-notice" ? this.find(n => n.id === "performer-notice") : null; }
  find(predicate) { for (const child of this.children) { if (predicate(child)) return child; const found = child.find?.(predicate); if (found) return found; } return null; }
  all(predicate, out = []) { for (const child of this.children) { if (predicate(child)) out.push(child); child.all?.(predicate, out); } return out; }
  text() { return [this.textContent, ...this.children.map(c => c.text ? c.text() : c.textContent)].join(" "); }
}

// Webview modules draw their loading states with the shared static/js/loading-state.js.
function withLoading(context, runInNewContext) {
  Object.assign(context.document, { hidden: false, documentElement: { dataset: {} }, addEventListener() {} });
  runInNewContext(readFileSync(new URL("../../static/js/loading-state.js", import.meta.url), "utf8"), context);
}

function performerView() {
  return import("node:vm").then(({ runInNewContext }) => {
    const posted = [];
    const context = { globalThis: {}, document: { createElement: tag => new Node(tag), activeElement: null }, crypto: { randomUUID: () => "cmd-" + posted.length }, CSS: { escape: v => v }, Date };
    context.globalThis = context;
    withLoading(context, runInNewContext);
    runInNewContext(readFileSync(new URL("../../static/js/performers.js", import.meta.url), "utf8"), context);
    const container = new Node("section");
    const view = context.AgentFactoryPerformers({ container, vscode: { postMessage: m => posted.push(JSON.parse(JSON.stringify(m))) }, language: "ko" });
    return { container, view, posted };
  });
}
const failedTask = { delegationId: "del-1", requestId: "req-1", chatId: "chat-1", title: "큐 복구 설계", goal: "중복 외부 효과 방지", status: "failed", version: 5, stage: "failed",
  waitReason: null, attemptId: "att-2", attemptCount: 2, tier: "expert", ownerEpoch: 2, taskRevision: 1, progress: null, summary: null, error: { code: "stuck" }, updatedAt: 1 };
function fixture() {
  return { conductor: { id: "logical-conductor", instanceCount: 1, sessions: [{ instanceId: "cond-1", slot: "A", owner: true, status: "idle", epoch: 0 }, { instanceId: "cond-1", slot: "B", owner: false, status: "standby", epoch: 0 }] },
    domains: [
      { domainId: "d1", domainName: "에이전트 실행·조율", status: "hired", performer: { id: "performer-1", name: "실행 수행자" },
        employment: { id: "e1", revision: 1, decisionRef: "human-control:c1" }, currentTask: { ...failedTask, status: "running", stage: "running", waitReason: "backoff", updatedAt: 3 }, recentResult: failedTask,
        sessions: [{ id: "work-cq-a", tier: "expert", state: "active", task: { title: "큐 복구 설계" }, settings: {} }, { id: "resolve-cq-b", tier: "resolver", state: "retired", task: null, settings: {} }],
        history: [], resolver: { state: "selection-required", settings: null } },
      { domainId: "d2", domainName: "문서", status: "unhired", performer: null, employment: null, currentTask: null, recentResult: null, sessions: [], history: [],
        resolver: { state: "configured", settings: { provider: "claude", model: "resolver-model" } } },
      { domainId: "d3", domainName: "배포", status: "hired", performer: { id: "performer-3", name: "배포 수행자" }, employment: { id: "e3", revision: 1, decisionRef: "human-control:c3" },
        currentTask: { ...failedTask, delegationId: "del-3", title: "릴리스 승인", status: "awaiting-approval", stage: "pending", waitReason: "approval", chatId: "chat-2", updatedAt: 2 }, recentResult: null, sessions: [], history: [], resolver: { state: "selection-required" } }] };
}
const snapshot = performers => ({ type: "conductor.snapshot", snapshot: { cursor: 3, performers, rolePools: { chats: [{ id: "chat-1" }] }, state: [] } });

test("the control center lists one performer per domain, attention first, with the selected detail", async () => {
  const { container, view, posted } = await performerView();
  view.receive({ type: "conductor.state", enabled: true, role: "leader" });
  assert.match(container.text(), /수행자 상태를 불러오는 중입니다/);
  view.receive(snapshot(fixture()));
  const rows = container.all(n => n.className === "performer-row");
  assert.deepEqual(rows.map(r => r.dataset.status), ["decision", "waiting", "unhired"], "decision, then waiting, then unhired");
  assert.match(rows[0].text(), /! 결정 필요 배포/);
  assert.match(rows[1].text(), /수행자: 실행 수행자/);
  assert.match(rows[1].text(), /현재 작업: 큐 복구 설계/);
  assert.match(rows[1].text(), /재시도 대기/);
  assert.match(rows[2].text(), /미고용 — 고용 합의 필요/);
  assert.equal(container.text().match(/수행자: 실행 수행자/g).length, 1, "sessions and the Resolver session never appear as more performers");
  assert.match(container.text(), /결과 3개 · 마지막 동기화/);
  assert.match(container.text(), /지휘자 1명 · 내부 세션 2/);
  const detail = container.find(n => n.className === "performers-detail");
  assert.match(detail.text(), /릴리스 승인/);
  rows[1].find(n => n.tagName === "button").listeners.click();
  const chosen = container.find(n => n.className === "performers-detail");
  assert.match(chosen.text(), /내부 세션 2/);
  assert.match(chosen.text(), /해결사: 모델 선택 필요/);
  assert.match(chosen.text(), /최근 결과 큐 복구 설계/);
  assert.equal(container.find(n => n.className === "performers-workspace").dataset.view, "detail");
  chosen.find(n => n.tagName === "button" && n.textContent === "관련 채팅 열기").listeners.click();
  assert.deepEqual(posted.at(-1), { type: "role.pool.control", commandId: "cmd-0", action: "open-chat", chatId: "chat-1" });
  container.find(n => n.className?.includes("performers-back")).listeners.click();
  assert.equal(container.find(n => n.className === "performers-workspace").dataset.view, "list");
});

test("filters, empty states and live updates keep their meaning and the reader's order", async () => {
  const { container, view, posted } = await performerView();
  view.receive(snapshot({ ...fixture(), domains: [] }));
  assert.match(container.text(), /등록된 도메인이 없습니다/);
  assert.equal(container.find(n => n.textContent === "필터 지우기"), null, "an empty project offers no filter reset");
  view.receive({ ...snapshot(fixture()), snapshot: { ...snapshot(fixture()).snapshot, cursor: 4 } });
  const filter = container.find(n => n.dataset?.performerField === "filter");
  filter.value = "running"; filter.listeners.change();
  assert.match(container.text(), /현재 검색·필터에 일치하는 도메인이 없습니다/);
  container.find(n => n.textContent === "필터 지우기").listeners.click();
  assert.equal(container.all(n => n.className === "performer-row").length, 3);
  const search = container.find(n => n.dataset?.performerField === "search");
  search.value = "릴리스"; search.listeners.input();
  assert.deepEqual(container.all(n => n.className === "performer-row").map(r => r.dataset.status), ["decision"]);
  search.value = ""; search.listeners.input();
  // A new failure arrives: it is announced once, and the list does not reorder under the reader.
  const next = fixture();
  next.domains[2].currentTask = null;
  next.domains[2].recentResult = { ...failedTask, delegationId: "del-3", title: "릴리스 승인", chatId: "chat-2" };
  next.domains[1] = { ...next.domains[1], performer: { id: "performer-2", name: "문서 수행자" }, currentTask: { ...failedTask, delegationId: "del-2", title: "문서 승인", status: "awaiting-approval", waitReason: "approval" } };
  view.receive({ type: "conductor.feed", entries: [{ key: "performers", id: 9, version: 9, payload: next }] });
  assert.match(container.find(n => n.attributes?.role === "alert").textContent, /배포: 실패 — 릴리스 승인/);
  assert.ok(container.find(n => n.textContent === "새 순서 적용"));
  view.receive({ type: "conductor.feed", entries: [{ key: "performers", id: 10, version: 10, payload: next }] });
  assert.equal(container.find(n => n.attributes?.role === "alert").textContent, "", "the same failure is not announced again");
  view.receive({ type: "conductor.state", enabled: true, role: "disconnected", error: "serve exited" });
  assert.match(container.text(), /상태 동기화에 연결할 수 없습니다\. serve exited/);
  assert.equal(container.all(n => n.className === "performer-row").length, 3, "cached rows stay visible while disconnected");
  container.find(n => n.dataset?.performerField === "refresh").listeners.click();
  assert.deepEqual(posted.at(-1), { type: "conductor.resync" });
});

test("Resolver defaults follow the set's provider and never override an explicit Resolver", async () => {
  // Human request 2026-10-13: a high-end Resolver; Anthropic uses Fable. Codex default gpt-6-astra (Main's choice).
  const { effectiveResolver, RESOLVER_DEFAULTS } = await importTypeScript("src/core/config/agent-settings.ts");
  const { parseAgentModels } = await importTypeScript("src/common/types/agent-models.ts");
  const { delegatedModelGuidance } = await importTypeScript("src/modules/chat/session-controller.ts");
  assert.deepEqual(RESOLVER_DEFAULTS, { codex: { model: "gpt-6-astra", reasoningEffort: "high" }, claude: { model: "claude-fable-5-1", reasoningEffort: "high" } });
  assert.deepEqual(effectiveResolver({ work: { model: "gpt-6.1-sol" } }), { setting: { model: "gpt-6-astra", reasoningEffort: "high" }, source: "default" });
  assert.deepEqual(effectiveResolver({ work: { model: "claude-opus-5-5" } }).setting.model, "claude-fable-5-1");
  assert.deepEqual(effectiveResolver({ main: { model: "claude-opus-5-5" } }).setting.model, "claude-fable-5-1", "Main's provider when no Expert model");
  assert.deepEqual(effectiveResolver({ work: { model: "gemini-3.8-flash" } }), { source: "unset" }, "Antigravity has no default");
  assert.deepEqual(effectiveResolver({ work: { model: "gpt-6-astra" }, resolver: { model: "gpt-6.1-sol", reasoningEffort: "low", fast: true } }),
    { setting: { model: "gpt-6.1-sol", reasoningEffort: "low", fast: true }, source: "explicit" });
  assert.deepEqual(effectiveResolver({ work: { model: "gpt-6-astra" }, resolver: { reasoningEffort: "max" } }).setting, { model: "gpt-6-astra", reasoningEffort: "max" }, "an explicit effort is kept over the default");
  assert.deepEqual(parseAgentModels({ work: { model: "gpt-6-astra" }, resolver: { model: "claude-fable-5-1" } }), { work: { model: "gpt-6-astra" }, resolver: { model: "claude-fable-5-1" } }, "chat state keeps the Resolver row");
  const guidance = delegatedModelGuidance({ work: { model: "gpt-6-astra" }, resolver: { model: "claude-fable-5-1" } });
  assert.match(guidance, /gpt-6-astra/);
  assert.doesNotMatch(guidance, /claude-fable-5-1/, "Main is never told to dispatch the Resolver");
  const host = readFileSync(new URL("../../src/infrastructure/vscode/chat/conductor-queue-bridge.ts", import.meta.url), "utf8");
  assert.match(host, /action: "configure-chat-resolver"/);
  const settings = readFileSync(new URL("../../static/js/chat/agent-settings.js", import.meta.url), "utf8");
  // Roles are listed under Conductor and Performer headings (Human request 2026-10-18); the Resolver is a performer row.
  assert.match(settings, /\["performer", "\w+", \["work", "workLight", "explore", "scribe", "designer", "verification", "resolver"\]\]/, "the chat menu lists the Resolver row");
});

test("the Domains view groups parallel performers and preserves each task and decision state", async () => {
  const { runInNewContext } = await import("node:vm");
  const context = { globalThis: {}, document: { createElement: tag => new Node(tag), activeElement: null }, Date, queueMicrotask };
  context.globalThis = context;
  // The detail renders requests and reports as work-document cards.
  runInNewContext(readFileSync(new URL("../../static/js/work-documents.js", import.meta.url), "utf8"), context);
  withLoading(context, runInNewContext); runInNewContext(readFileSync(new URL("../../static/js/domain-center.js", import.meta.url), "utf8"), context);
  const container = new Node("section");
  const view = context.AgentFactoryDomainCenter({ container, vscode: { postMessage() {} }, language: "ko" });
  view.render();
  // The first paint is the list's skeleton, announced by its label; nothing claims "no domains".
  const labels = node => [node.attributes?.["aria-label"], ...(node.children || []).flatMap(labels)].filter(Boolean);
  assert.ok(labels(container).includes("도메인 상태를 불러오는 중입니다."));
  assert.doesNotMatch(container.text(), /등록된 도메인이 없습니다/);
  // Domain names arrive first; counts and lines stay skeletons until tasks and performer records arrive.
  view.preview({ type: "project.tasks.preview", domains: { domains: [{ id: "Alpha", name: "Alpha" }] }, pending: ["tasks", "team"] });
  assert.match(container.text(), /Alpha/);
  assert.match(container.text(), /작업과 수행자 기록을 불러오는 중입니다/);
  assert.ok(labels(container).includes("수행자 기록을 불러오는 중입니다."));
  assert.doesNotMatch(container.text(), /미고용|등록된 도메인이 없습니다/, "pending records are never shown as unhired or empty");
  const run = (agentId, status, at, taskId = "t1") => ({ agentId, runId: "run-" + agentId, status, updatedAt: at, workflowId: "wf", taskId, sessionId: "s-" + agentId, attempt: 1 });
  const worker = (agentId, domainId, extra = {}) => ({ agentId, role: "work", workProfile: "work", provider: "codex", model: "gpt-6-luna", domain: { domainId, name: domainId }, availability: "idle", currentTasks: [], queuedTasks: [], attention: [], runCount: 3, ...extra });
  const team = { status: "ok", workers: [
    worker("old-1", "docs", { latestRun: run("old-1", "completed", "2026-10-12T10:00:00Z") }),
    worker("old-2", "docs", { latestRun: run("old-2", "completed", "2026-10-12T09:00:00Z") }),
    worker("now-1", "docs", { availability: "busy", currentTasks: [{ workflowId: "wf", taskId: "t2", title: "목록 정리", state: "current" }], latestRun: run("now-1", "running", "2026-10-13T10:00:00Z", "t2") }),
    worker("a", "ui", { availability: "busy", currentTasks: [{ workflowId: "wf", taskId: "t3", title: "A", state: "current" }] }),
    worker("b", "ui", { availability: "waiting-human", currentTasks: [{ workflowId: "wf", taskId: "t4", title: "B", state: "waiting-human" }] }),
    { ...worker("main", "docs"), role: "main" }] };
  const domains = { domains: [{ id: "docs", name: "문서 관리" }, { id: "ui", name: "확장 UI" }, { id: "deploy", name: "배포" }] };
  view.receive({ type: "project.tasks", entries: [{ id: "wf", tasks: [{ id: "t1", title: "이전 작업" }, { id: "t2", title: "목록 정리" }] }], domains, team });
  const rows = container.all(n => (n.className || "").startsWith("domain-row") && n.tagName === "li");
  assert.deepEqual(rows.map(r => r.dataset.status), ["decision", "running", "unhired"]);
  assert.equal(rows.length, 3, "one row per domain");
  assert.doesNotMatch(rows[0].text(), /경합/);
  const performers = rows[0].all(n => n.className === "domain-task-preview");
  assert.equal(performers.length, 2);
  assert.deepEqual(performers.map(n => n.dataset.status), ["running", "decision"]);
  assert.equal(rows[0].all(n => n.className === "domain-performer-task").length, 2, "each parallel model line keeps its own task");
  assert.equal(rows[0].dataset.running, "true", "running work remains visible alongside a pending decision");
  assert.match(rows[1].find(n => n.className?.split(" ").includes("domain-performer-role")).text(), /전문가/);
  assert.match(rows[1].find(n => n.className === "domain-task-preview").title, /codex · gpt-6-luna/, "full identity stays on the summary and detail");
  assert.match(rows[1].text(), /목록 정리/);
  assert.match(rows[2].text(), /미고용 — 고용 합의 필요/);
  assert.doesNotMatch(rows[1].text(), /old-1|old-2/, "earlier performers stay out of the summary");
  assert.equal(rows[1].find(n => n.className === "domain-row-title").listeners.click, undefined, "the domain name opens no domain detail");
  rows[1].find(n => n.className === "domain-task-preview" && n.dataset.agentId === "now-1").listeners.click();
  const detail = container.find(n => n.className === "domain-detail");
  const histories = detail.all(n => (n.className || "").includes("domain-execution-history"));
  assert.deepEqual(histories.map(n => n.dataset.agentId), ["now-1"], "the detail shows only the chosen performer's executions");
  assert.equal(detail.find(n => n.tagName === "select"), null, "no domain-wide session filter remains");
  // Message eab1e1b3: the history shows each request and report itself, so no task-management button remains.
  assert.equal(detail.find(n => n.tagName === "button" && /작업 관리/.test(n.textContent)), null);
  detail.find(n => n.className === "maestro-icon-button domain-close").listeners.click();
  assert.ok(!container.find(n => n.className === "domain-detail"), "the close button removes the detail");
  container.find(n => n.className === "domain-task-preview" && n.dataset.agentId === "b").listeners.click();
  assert.match(container.find(n => n.className === "domain-acting").text(), /B/);
  team.workers.find(w => w.agentId === "a").latestRun = run("a", "running", "2026-10-14T11:00:00Z");
  view.receive({ type: "project.tasks", team });
  assert.equal(container.find(n => n.className === "domain-task-preview" && n.dataset.agentId === "b").attributes["aria-current"], "true", "newer activity does not rotate the open model line");
  view.receive({ type: "project.tasks", error: "boom" });
  assert.match(container.text(), /최근 갱신 실패/);
});


test("domain session lines use concise titles and the selected run's observed activity", async () => {
  const { runInNewContext } = await import("node:vm");
  const context = { globalThis: {}, document: { createElement: tag => new Node(tag), activeElement: null }, Date, queueMicrotask };
  context.globalThis = context;
  // The detail renders requests and reports as work-document cards.
  runInNewContext(readFileSync(new URL("../../static/js/work-documents.js", import.meta.url), "utf8"), context);
  withLoading(context, runInNewContext); runInNewContext(readFileSync(new URL("../../static/js/domain-center.js", import.meta.url), "utf8"), context);
  const container = new Node("section");
  const view = context.AgentFactoryDomainCenter({ container, vscode: { postMessage() {} }, language: "ko" });
  const original = "# Goal\n제목: 세션 재사용 검사\n# Scope\n이 요청 원문과 경로 및 세부 지시 전체는 목록 제목에 표시하지 않습니다.";
  const worker = { agentId: "one", role: "work", workProfile: "workLight", model: "gpt-6-luna", availability: "busy",
    domain: { domainId: "ui", name: "확장 UI" }, currentTasks: [{ workflowId: "wf", taskId: "one", title: original }],
    latestRun: { runId: "run-one", status: "running", workflowId: "wf", taskId: "one", liveActivity: { kind: "read", phase: "started" } } };
  const other = { ...worker, agentId: "two", workProfile: "work", currentTasks: [{ title: "UI 테스트" }], latestRun: { runId: "run-two", status: "running", liveActivity: { kind: "test", phase: "started" } } };
  const team = { status: "ok", workers: [worker, other] };
  const post = () => view.receive({ type: "project.tasks", team, domains: { domains: [{ id: "ui", name: "확장 UI" }] }, entries: [] });
  const row = () => container.find(n => n.className === "domain-row-button");
  let agentId = "one";
  const line = () => row().find(n => n.className === "domain-task-preview" && n.dataset.agentId === agentId);
  const field = cls => line().find(n => n.className?.split(" ").includes(cls));
  post();
  assert.deepEqual(row().children.map(n => n.className), ["domain-row-top", "domain-model-lines"]);
  assert.equal(row().find(n => n.className === "domain-model-lines").children.length, 2);
  assert.deepEqual(line().children.map(n => n.className),
    ["domain-performer-info", "domain-performer-task", "domain-performer-activity", "domain-performer-duration"]);
  assert.equal(field("domain-performer-task").textContent, "세션 재사용 검사");
  assert.equal(field("domain-performer-task").title, original, "original requests remain available");
  assert.equal(field("domain-performer-state").textContent, "진행");
  assert.equal(row().all(n => n.className === "domain-performer-choice").length, 0);
  assert.equal(field("domain-performer-model").textContent, "gpt-6-luna");
  assert.doesNotMatch(row().find(n => n.className === "domain-row-top").text(), /작업자|gpt-6-luna|[!✓✔]/);
  assert.equal(field("domain-performer-role").textContent, "작업자");
  assert.match(field("domain-performer-info").title, /gpt-6-luna/, "the model remains available in the identity tooltip");

  // Main chat in-progress verbs, one per kind: search and web search, list and read stay distinct (message 617d70ab).
  for (const [kind, expected] of [["read", "읽는 중"], ["list", "확인 중"], ["skill", "스킬 읽는 중"], ["search", "검색 중"], ["web", "웹 검색 중"],
    ["page", "페이지 여는 중"], ["think", "생각 중"], ["test", "테스트 중"], ["edit", "수정 중"], ["run", "실행 중"], ["git", "Git 실행 중"], ["tool", "도구 호출 중"]]) {
    worker.latestRun.liveActivity = { kind, phase: "started" }; post();
    assert.equal(field("domain-performer-activity").textContent, expected);
  }
  // Human report 2026-10-18: the line said only "실행"; the command itself is what the performer is doing.
  worker.latestRun.liveActivity = { kind: "run", phase: "started", text: "npm   test\n  -- --grep queue" }; post();
  assert.equal(field("domain-performer-activity").textContent, "실행 중 · npm test -- --grep queue");
  assert.equal(field("domain-performer-activity").title, "실행 중 · npm test -- --grep queue");
  worker.latestRun.liveActivity = { kind: "think", phase: "started", text: "추론" }; post();
  assert.equal(field("domain-performer-activity").textContent, "생각 중", "thinking does not repeat its verb as a target");
  worker.latestRun.liveActivity = { kind: "read", phase: "started", text: "sed -n 1,40p src/app.ts", target: "src/app.ts" }; post();
  assert.equal(field("domain-performer-activity").textContent, "읽는 중 · src/app.ts", "the target names the action as the Main chat row does");
  worker.latestRun.liveActivity = { kind: "test", phase: "completed", text: "npm test" }; post();
  assert.equal(field("domain-performer-activity").textContent, "", "completed tools do not remain active");
  for (const [phase, expected] of [["flow.activity.reasoning", "생각 중"], ["ui.analyzing.results", "생각 중"], ["ui.finalizing.response", "답변 작성 중"], ["ui.searching.the.web", "웹 검색 중"], ["ui.working", "작업 중"]]) {
    worker.latestRun.progressKey = phase; post();
    assert.equal(field("domain-performer-activity").textContent, expected, phase);
  }
  delete worker.latestRun.progressKey;
  worker.latestRun.liveActivity = { kind: "test", phase: "started" };
  for (const [availability, status, expected] of [["waiting-human", "needs-human-decision", "대기"], ["idle", "failed", "실패"], ["idle", "completed", "완료"], ["idle", "", "대기"]]) {
    worker.availability = availability; worker.latestRun.status = status; post();
    assert.equal(field("domain-performer-state").textContent, expected);
    assert.equal(field("domain-performer-activity").textContent, "", "inactive sessions never inherit stale activity");
  }
  agentId = "two"; line().listeners.click();
  assert.equal(field("domain-performer-task").textContent, "UI 테스트");
  assert.equal(field("domain-performer-role").textContent, "전문가", "session switching updates the performer column");
  assert.equal(field("domain-performer-activity").textContent, "테스트 중");
  assert.equal(field("domain-performer-state").textContent, "진행");
  other.currentTasks[0].title = "긴 작업 요청을 모든 세부 조건과 함께 전달합니다. " + "세부 조건 ".repeat(40); post();
  assert.doesNotMatch(field("domain-performer-task").textContent, /세부 조건 세부 조건/);
  other.currentTasks[0].title = "테스트를 실행한다는 요청만으로 현재 활동을 추정하지 않습니다";
  delete other.latestRun.liveActivity; post();
  assert.equal(field("domain-performer-activity").textContent, "");
});


test("domain headings fold their lines with a tree chevron; summaries refresh and navigation reaches every line", async () => {
  const { runInNewContext } = await import("node:vm");
  const context = { document: { createElement: tag => new Node(tag), activeElement: null }, Date, queueMicrotask };
  context.globalThis = context;
  // The detail renders requests and reports as work-document cards.
  runInNewContext(readFileSync(new URL("../../static/js/work-documents.js", import.meta.url), "utf8"), context);
  withLoading(context, runInNewContext); runInNewContext(readFileSync(new URL("../../static/js/domain-center.js", import.meta.url), "utf8"), context);
  const container = new Node("section");
  const view = context.AgentFactoryDomainCenter({ container, vscode: { postMessage() {} }, language: "ko" });
  const id = 'ui / "한글"';
  const domains = { domains: [{ id, name: "확장 UI" }, { id: "docs", name: "문서 관리" }] };
  const worker = { agentId: "one", role: "work", availability: "failed", domain: { domainId: id }, currentTasks: [] };
  const post = () => view.receive({ type: "project.tasks", domains, entries: [], team: { status: "ok", workers: [worker] } });
  const row = domainId => container.find(n => n.dataset?.domainId === domainId);
  const lines = domainId => row(domainId).find(n => n.className === "domain-model-lines");
  const toggle = domainId => row(domainId).find(n => n.className === "domain-row-toggle");
  const heading = domainId => row(domainId).find(n => n.className === "domain-row-top");
  post();
  assert.equal(lines(id).hidden, false); assert.equal(lines("docs").hidden, false, "every domain starts expanded");
  assert.equal(toggle(id).attributes["aria-expanded"], "true");
  assert.equal(toggle(id).attributes["aria-controls"], lines(id).id);
  // The heading click (the chevron's click bubbles to it) folds the domain and keeps the fold across live updates.
  heading(id).listeners.click();
  assert.equal(lines(id).hidden, true); assert.equal(toggle(id).attributes["aria-expanded"], "false");
  assert.equal(row(id).find(n => n.className === "domain-task-preview"), null, "a folded domain renders no lines");
  assert.equal(lines("docs").hidden, false, "folding one domain leaves the others open");
  post(); assert.equal(lines(id).hidden, true, "a live update keeps the fold");
  heading(id).listeners.click(); assert.equal(lines(id).hidden, false);
  assert.match(row(id).find(n => n.className === "domain-summary").text(), /실패 1/);
  worker.availability = "waiting-human"; post();
  assert.match(row(id).find(n => n.className === "domain-summary").text(), /결정 필요 1/);
  assert.equal(row(id).find(n => n.className === "domain-assigned").textContent, "배정 1");
  const line = row(id).find(n => n.className === "domain-task-preview");
  line.listeners.click();
  assert.ok(container.find(n => n.className === "domain-detail"), "a performer line opens its detail");
  container.find(n => n.className === "maestro-icon-button domain-close").listeners.click();
  assert.equal(container.find(n => n.className === "domain-detail"), null);
});

test("domain headings count operating lines, prioritize attention and show only recorded activity times", async () => {
  const { runInNewContext } = await import("node:vm");
  const context = { document: { createElement: tag => new Node(tag), activeElement: null }, Date, queueMicrotask };
  context.globalThis = context;
  // The detail renders requests and reports as work-document cards.
  runInNewContext(readFileSync(new URL("../../static/js/work-documents.js", import.meta.url), "utf8"), context);
  withLoading(context, runInNewContext); runInNewContext(readFileSync(new URL("../../static/js/domain-center.js", import.meta.url), "utf8"), context);
  const container = new Node("section");
  const view = context.AgentFactoryDomainCenter({ container, vscode: { postMessage() {} }, language: "ko" });
  const worker = (agentId, availability, extra = {}) => ({ agentId, role: "work", workProfile: "workLight", model: "same-model",
    domain: { domainId: "ui", name: "확장 UI" }, availability, currentTasks: [], ...extra });
  const workers = [worker("run-one", "busy"), worker("run-two", "busy"), worker("decision", "waiting-human"), worker("failure", "failed"),
    worker("queued", "queued"), worker("idle", "idle"), worker("done", "idle", { latestRun: { status: "completed" } }),
    worker("removed", "failed", { removed: true })];
  const domains = { domains: [{ id: "ui", name: "확장 UI" }, { id: "empty", name: "빈 도메인" }] };
  const entries = [{ id: "wf", tasks: [{ id: "old", domain: "ui", title: "이전 작업", runs: [
    { agentId: "run-one", runId: "old-failure", status: "failed", updatedAt: "2026-10-12T10:00:00Z" },
    { agentId: "archived", runId: "archived", status: "completed", updatedAt: "invalid", finishedAt: "2026-10-16T11:20:00Z", acceptedAt: "2026-10-13T08:00:00Z" }
  ] }] }];
  const post = () => view.receive({ type: "project.tasks", team: { status: "ok", workers }, domains, entries });
  const heading = () => container.find(n => n.dataset?.domainId === "ui").find(n => n.className === "domain-row-top");
  const counts = () => heading().all(n => n.className === "domain-summary-status").map(n => [n.dataset.status, n.textContent]);
  post();
  assert.deepEqual(counts(), [["decision", "결정 필요 1"], ["failed", "실패 1"], ["running", "실행 중 2"], ["waiting", "대기 1"], ["done", "완료 1"], ["idle", "유휴 1"]]);
  assert.equal(heading().find(n => n.className === "domain-assigned").textContent, "배정 7", "same-model lines count separately; removed, unassigned and historical lines do not count");
  assert.equal(container.find(n => n.dataset?.domainId === "ui").all(n => n.className === "domain-task-preview").length, 7);
  assert.doesNotMatch(heading().text(), /상태 확인|미고용|[!✓✔]/);
  const recent = domainId => container.find(n => n.dataset?.domainFocus === domainId).dataset.recent;
  assert.equal(recent("ui"), "2026-10-16T11:20:00.000Z", "the newest valid recorded timestamp wins, including archived executions");
  workers.find(w => w.agentId === "failure").availability = "idle";
  workers.find(w => w.agentId === "failure").latestRun = { status: "completed" };
  workers.find(w => w.agentId === "decision").availability = "busy";
  post();
  assert.deepEqual(counts(), [["running", "실행 중 3"], ["waiting", "대기 1"], ["done", "완료 2"], ["idle", "유휴 1"]], "live snapshots clear stale attention counts without counting previous attempts");
  assert.equal(recent("empty"), undefined, "no timestamp or placeholder is invented for an unrecorded domain");
});

test("domain elapsed time follows exact run timestamps and stops ticking when inactive", async () => {
  const { runInNewContext } = await import("node:vm");
  const start = Date.parse("2026-10-16T12:00:00Z"); let now = start + 125000;
  const timers = new Set();
  const context = { globalThis: {}, document: { createElement: tag => new Node(tag), activeElement: null },
    Date: class extends Date { static now() { return now; } }, queueMicrotask,
    setInterval: fn => { timers.add(fn); return fn; }, clearInterval: fn => timers.delete(fn) };
  context.globalThis = context;
  // The detail renders requests and reports as work-document cards.
  runInNewContext(readFileSync(new URL("../../static/js/work-documents.js", import.meta.url), "utf8"), context);
  withLoading(context, runInNewContext); runInNewContext(readFileSync(new URL("../../static/js/domain-center.js", import.meta.url), "utf8"), context);
  const container = new Node("section");
  const view = context.AgentFactoryDomainCenter({ container, vscode: { postMessage() {} }, language: "ko" });
  const worker = { agentId: "one", role: "work", workProfile: "workLight", availability: "busy", domain: { domainId: "ui", name: "UI" },
    currentTasks: [{ workflowId: "wf", taskId: "task", title: "검사" }],
    latestRun: { runId: "run-one", workflowId: "wf", taskId: "task", status: "running", startedAt: new Date(start).toISOString() } };
  let entries = [];
  const post = () => view.receive({ type: "project.tasks", entries, team: { status: "ok", workers: [worker] }, domains: { domains: [{ id: "ui", name: "UI" }] } });
  const cell = () => container.find(n => n.className === "domain-performer-duration");
  post(); assert.equal(cell().textContent, "02:05"); assert.equal(timers.size, 1);
  const firstCell = cell(); now += 2000; for (const tick of timers) tick();
  assert.equal(cell(), firstCell, "clock updates preserve DOM and focus"); assert.equal(cell().textContent, "02:07");
  post(); assert.equal(timers.size, 1, "snapshot refresh replaces its previous timer");
  worker.availability = "idle"; worker.latestRun.status = "completed";
  worker.latestRun.finishedAt = new Date(start + 3665000).toISOString();
  post(); assert.equal(cell().textContent, "1:01:05"); assert.equal(timers.size, 0);
  now += 5000; post(); assert.equal(cell().textContent, "1:01:05", "finished durations do not grow");
  delete worker.latestRun.finishedAt; worker.latestRun.updatedAt = new Date(now).toISOString();
  post(); assert.equal(cell().textContent, "—", "a metadata update is not an invented finish time");
  delete worker.latestRun.startedAt;
  const recorded = { agentId: "one", runId: "run-one", startedAt: new Date(start).toISOString(), finishedAt: new Date(start + 5000).toISOString() };
  entries = [{ id: "wf", tasks: [{ id: "task", title: "검사", runs: [recorded] }] }];
  post(); assert.equal(cell().textContent, "00:05", "same-run history supplies recorded timing");
  recorded.agentId = "other"; post(); assert.equal(cell().textContent, "—", "another performer's timestamps are never borrowed");
  worker.currentTasks[0].taskId = "next-task"; worker.latestRun.startedAt = new Date(start).toISOString();
  worker.latestRun.finishedAt = new Date(start + 5000).toISOString();
  post(); assert.equal(cell().textContent, "—", "a newly assigned task does not show the previous run's time");
  worker.currentTasks[0].taskId = "task"; worker.latestRun.startedAt = "invalid";
  post(); assert.equal(cell().textContent, "—");
  worker.latestRun.startedAt = new Date(start + 6000).toISOString();
  post(); assert.equal(cell().textContent, "—", "negative time is not displayed");
});
