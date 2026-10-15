import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { parseRolePoolMessage } = await importTypeScript("src/protocol/role-pools.ts");
test("area role controls validate their private channel and strip supplied model overrides", () => {
  const area = { domainId: "domain-one", subdomainId: "sub-one" };
  const value = parseRolePoolMessage({ type: "role.pool.control", action: "hire-role", chatId: "chat-one", area, profile: "verification", settings: { model: "untrusted" } });
  assert.deepEqual(value, { type: "role.pool.control", action: "hire-role", chatId: "chat-one", area, profile: "verification" });
  assert.equal(parseRolePoolMessage({ ...value, profile: "main" }), undefined);
  assert.equal(parseRolePoolMessage({ ...value, area: { domainId: "domain-one" } }), undefined);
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
  for (const preset of factoryAgentPresets()) assert.deepEqual(preset.settings.resolver, {}, preset.id);
  assert.deepEqual(mergeAgentSettings({ resolver: { model: "claude-fable-5-1", reasoningEffort: "high" } }).resolver,
    { model: "claude-fable-5-1", reasoningEffort: "high" });
  assert.deepEqual(parseAgentFastModes({ resolver: { "gpt-6-astra": true } }), { resolver: { "gpt-6-astra": true } });
  const settings = readFileSync(new URL("../../static/js/chat/agent-settings.js", import.meta.url), "utf8");
  assert.match(settings, /"main", "resolver", "work", "workLight", "explore", "scribe", "verification"\]\) \{/);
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

function performerView() {
  return import("node:vm").then(({ runInNewContext }) => {
    const posted = [];
    const context = { globalThis: {}, document: { createElement: tag => new Node(tag), activeElement: null }, crypto: { randomUUID: () => "cmd-" + posted.length }, CSS: { escape: v => v }, Date };
    context.globalThis = context;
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
  assert.match(settings, /\["resolver", t\("ui\.role\.resolver"\)\]/, "the chat menu lists the Resolver row");
});

test("the Domains view lists each domain once with its current performer, contested owners and earlier performers in details", async () => {
  const { runInNewContext } = await import("node:vm");
  const context = { globalThis: {}, document: { createElement: tag => new Node(tag), activeElement: null }, Date };
  context.globalThis = context;
  runInNewContext(readFileSync(new URL("../../static/js/domain-center.js", import.meta.url), "utf8"), context);
  const container = new Node("section");
  const opened = [];
  const view = context.AgentFactoryDomainCenter({ container, vscode: { postMessage() {} }, language: "ko", openTask: s => opened.push(s) });
  view.render();
  assert.match(container.text(), /도메인 상태를 불러오는 중입니다/);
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
  assert.deepEqual(rows.map(r => r.dataset.status), ["contested", "running", "unhired"]);
  assert.equal(rows.length, 3, "one row per domain");
  assert.match(rows[0].text(), /수행자 경합: 2명/);
  assert.match(rows[1].text(), /수행자: 전문가 · codex · gpt-6-luna/, "the row shows the performer's profile, provider and model, not its internal id");
  assert.match(rows[1].text(), /현재 작업: 목록 정리/);
  assert.match(rows[2].text(), /미고용 — 고용 합의 필요/);
  assert.doesNotMatch(rows[1].text(), /old-1|old-2/, "earlier performers stay out of the summary");
  assert.equal(view.count(), 3);
  rows[1].find(n => n.tagName === "button").listeners.click();
  const detail = container.find(n => n.className === "domain-detail");
  assert.match(detail.text(), /이전 수행자 2/);
  assert.match(detail.text(), /수행자·모델/);
  assert.equal(detail.all(n => n.tagName === "details").every(d => !d.open), true, "history and sessions start collapsed");
  detail.find(n => n.tagName === "button" && n.textContent === "작업 보기").listeners.click();
  assert.deepEqual(JSON.parse(JSON.stringify(opened)), [{ workflowId: "wf", taskId: "t2" }]);
  // The detail opens only from a row click and closes from its button or a second click on the same row.
  detail.find(n => n.className === "maestro-icon-button domain-close").listeners.click();
  assert.ok(!container.find(n => n.className === "domain-detail"), "the close button removes the detail");
  const docsRow = () => container.all(n => (n.className || "").startsWith("domain-row") && n.tagName === "li")[1].find(n => n.tagName === "button");
  docsRow().listeners.click(); assert.ok(container.find(n => n.className === "domain-detail"), "a row click opens the detail");
  docsRow().listeners.click(); assert.ok(!container.find(n => n.className === "domain-detail"), "a second click closes it");
  const filter = container.find(n => n.dataset?.domainField === "filter");
  filter.value = "attention"; filter.listeners.change();
  assert.deepEqual(container.all(n => (n.className || "").startsWith("domain-row") && n.tagName === "li").map(r => r.dataset.status), ["contested"]);
  const search = container.find(n => n.dataset?.domainField === "search");
  filter.value = "all"; filter.listeners.change(); search.value = "없는 도메인"; search.listeners.input();
  assert.match(container.text(), /현재 검색·필터에 일치하는 도메인이 없습니다/);
  view.receive({ type: "project.tasks", error: "boom" });
  assert.match(container.text(), /최근 갱신 실패/);
});
