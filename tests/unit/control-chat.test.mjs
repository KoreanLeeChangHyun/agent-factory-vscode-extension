import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";

const i18n = createRequire(import.meta.url)("../../static/js/localization.js");

class Node {
  constructor(tag) { this.tagName = tag; this.children = []; this.dataset = {}; this.attributes = {}; this.listeners = {}; this.textContent = ""; this.className = ""; this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0; }
  append(...nodes) { for (const n of nodes) this.children.push(typeof n === "string" ? Object.assign(new Node("#text"), { textContent: n }) : n); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name]; }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  querySelector(selector) { return this.find(n => selector.startsWith(".") && String(n.className).split(" ").includes(selector.slice(1))) || null; }
  find(predicate) { for (const child of this.children) { if (predicate(child)) return child; const found = child.find?.(predicate); if (found) return found; } return null; }
  all(predicate, out = []) { for (const child of this.children) { if (predicate(child)) out.push(child); child.all?.(predicate, out); } return out; }
  text() { return [this.textContent, ...this.children.map(c => c.text ? c.text() : c.textContent)].join(" "); }
}
const byClass = (root, name) => root.all(n => String(n.className).split(" ").includes(name));

function chatView(saved) {
  const context = { document: { createElement: tag => new Node(tag) }, Date };
  context.globalThis = context;
  runInNewContext(readFileSync(new URL("../../static/js/control-chat.js", import.meta.url), "utf8"), context);
  const container = new Node("section"), posted = [], persisted = [];
  const view = context.AgentFactoryControlChat({ container, vscode: { postMessage: m => posted.push(JSON.parse(JSON.stringify(m))) }, t: (key, ...v) => i18n.format(key, "ko", ...v),
    language: "ko", saved, persist: value => persisted.push(JSON.parse(JSON.stringify(value))) });
  view.setVisible(true);
  return { container, view, posted, persisted };
}

const lead = "main-97c47c01-c5";
const rooms = [{ room: lead, entries: 3, lastAt: "2026-10-28T16:37:35Z", lastFrom: "team-api", lastText: "합의 확인: 차이 0건입니다.", label: "지휘자" },
  { room: "main-other", entries: 1, lastAt: "2026-10-27T10:00:00Z", lastFrom: "human", lastText: "hello" }];
const entries = [
  { id: "msg-1", kind: "room-post", from: { agentId: lead, role: "main" }, text: "두 분이 필드를 맞춰 주세요.", createdAt: "2026-10-28T16:30:00Z" },
  { id: "msg-2", kind: "room-direct", from: { agentId: "team-client", role: "work" }, to: "team-api", text: "필드를 알려 주세요.\n두 줄째", createdAt: "2026-10-28T16:30:25Z" },
  { id: "msg-3", kind: "room-direct", from: { agentId: "team-api", role: "work" }, to: lead, text: "합의 확인: 차이 0건입니다.", createdAt: "2026-10-28T16:37:35Z" }];
const profiles = { [lead]: { role: "main", provider: "codex", model: "gpt-6-astra" }, "team-api": { role: "work", workProfile: "work", provider: "claude" },
  "team-client": { role: "work", workProfile: "designer", provider: "codex" } };

test("with no team rooms the chat screen explains when conversations appear", () => {
  const { container, posted } = chatView();
  assert.match(container.text(), /대화를 불러오는 중/);
  const { view, container: empty } = chatView();
  view.receive({ type: "team.rooms", rooms: [] });
  assert.match(empty.text(), /아직 에이전트끼리 나눈 대화가 없습니다/);
  assert.equal(posted.length, 0);
});

test("rooms list by chat name with the newest line, and the open room shows who said what to whom", () => {
  const { container, view, posted, persisted } = chatView();
  view.receive({ type: "team.rooms", rooms });
  const buttons = byClass(container, "agent-chat-room");
  assert.equal(byClass(container, "agent-chat-rooms")[0].hidden, false, "two rooms show the list to choose from");
  assert.deepEqual(buttons.map(b => b.dataset.room), [lead, "main-other"]);
  assert.equal(buttons[0].attributes["aria-current"], "true", "the newest room opens first");
  assert.match(buttons[0].text(), /지휘자.*team-api: 합의 확인.*메시지 3개/s);
  assert.match(buttons[1].text(), /사용자님: hello/);
  assert.deepEqual(posted, [{ type: "team.room.request", room: lead }]);
  assert.deepEqual(persisted.at(-1), { room: lead });

  view.receive({ type: "team.room.result", room: lead, members: [lead, "team-api", "team-client", "worker-silent"], entries,
    profiles: { ...profiles, "worker-silent": { role: "work", workProfile: "workLight" } } });
  const messages = byClass(container, "agent-chat-message");
  assert.equal(messages.length, 3);
  const head = message => byClass(message, "agent-chat-head")[0].children.map(n => n.textContent).filter(Boolean);
  assert.deepEqual(head(messages[0]).slice(0, 3), ["지휘자", "지휘자", "→ 팀 전체"]);
  assert.equal(messages[0].dataset.lead, "true");
  assert.deepEqual(head(messages[1]).slice(0, 3), ["team-client", "도안자", "→ team-api"]);
  assert.deepEqual(head(messages[2]).slice(0, 3), ["team-api", "전문가", "→ 지휘자"]);
  assert.equal(byClass(messages[1], "agent-chat-text")[0].textContent, "필드를 알려 주세요.\n두 줄째", "the full text is kept as written");
  assert.equal(byClass(container, "agent-chat-day").length, 1, "one date separator per day");
  assert.deepEqual(byClass(container, "agent-chat-person-name").map(n => n.textContent), ["지휘자", "team-api", "team-client"],
    "participants are the speakers and addressees, the lead first");
});

test("the open room is read again only when it grows, and choosing another room reads that room", () => {
  const { container, view, posted, persisted } = chatView({ room: lead });
  view.receive({ type: "team.rooms", rooms });
  view.receive({ type: "team.room.result", room: lead, entries, profiles });
  view.receive({ type: "team.rooms", rooms: [...rooms] });
  assert.equal(posted.length, 1, "an unchanged count reads nothing");
  view.receive({ type: "team.rooms", rooms: [{ ...rooms[0], entries: 4 }, rooms[1]] });
  assert.deepEqual(posted.at(-1), { type: "team.room.request", room: lead });
  byClass(container, "agent-chat-room")[1].listeners.click();
  assert.deepEqual(posted.at(-1), { type: "team.room.request", room: "main-other" });
  assert.deepEqual(persisted.at(-1), { room: "main-other" });
  view.receive({ type: "team.room.result", room: "main-other", entries: [{ id: "msg-9", kind: "room-post", from: { actor: "human" }, text: "hello", createdAt: "2026-10-27T10:00:00Z" }], profiles: {} });
  const [message] = byClass(container, "agent-chat-message");
  assert.match(message.text(), /사용자님.*팀 전체.*hello/s);
});

test("a work run without a recorded profile is named a performer, not an expert", () => {
  const { container, view } = chatView({ room: lead });
  view.receive({ type: "team.rooms", rooms });
  view.receive({ type: "team.room.result", room: lead, entries: [entries[1]], profiles: {} });
  assert.equal(byClass(container, "agent-chat-profile")[0].textContent, "수행자");
});

test("consecutive lines from one speaker to the same addressee read as one block, as in Slack", () => {
  const { container, view } = chatView({ room: lead });
  view.receive({ type: "team.rooms", rooms });
  const line = (id, minute, to = lead) => ({ id, kind: "room-direct", from: { agentId: "team-api", role: "work" }, to, text: id, createdAt: `2026-10-28T16:${minute}:00Z` });
  view.receive({ type: "team.room.result", room: lead, entries: [line("a", "30"), line("b", "32"), line("c", "33", "team-client"), line("d", "50", "team-client")], profiles });
  const messages = byClass(container, "agent-chat-message");
  assert.deepEqual(messages.map(item => item.dataset.continued === "true"), [false, true, false, false],
    "a new addressee or a gap of five minutes or more starts a new block");
  assert.equal(byClass(messages[1], "agent-chat-head").length, 0, "a continued line repeats no name line");
  assert.equal(byClass(messages[0], "agent-chat-avatar")[0].textContent, "TA");
  assert.equal(byClass(messages[0], "agent-chat-avatar")[0].dataset.tone, byClass(messages[2], "agent-chat-avatar")[0].dataset.tone, "one speaker keeps one tone");
});

test("with a single room the room list is hidden and the conversation takes the full width", () => {
  const { container, view, posted } = chatView();
  const list = () => byClass(container, "agent-chat-rooms")[0], layout = () => byClass(container, "agent-chat")[0];
  assert.equal(list().hidden, true, "nothing to choose before the rooms arrive");
  view.receive({ type: "team.rooms", rooms: [rooms[0]] });
  assert.equal(list().hidden, true);
  assert.equal(layout().dataset.single, "true");
  assert.deepEqual(posted, [{ type: "team.room.request", room: lead }], "the only room opens by itself");
  view.receive({ type: "team.rooms", rooms });
  assert.equal(list().hidden, false, "a second room brings the list back");
  assert.equal(layout().dataset.single, "false");
  view.receive({ type: "team.rooms", rooms: [], error: "messages.py failed" });
  assert.equal(list().hidden, true);
  assert.match(container.text(), /messages\.py failed/, "a failed list is reported in the conversation pane");
});

/** The screen as the control center loads it: the vendored markdown-it first, then the chat module. */
function renderedView() {
  const context = { document: { createElement: tag => new Node(tag) }, Date };
  context.globalThis = context;
  runInNewContext(readFileSync(new URL("../../static/vendor/markdown-it.min.js", import.meta.url), "utf8"), context);
  assert.equal(typeof context.markdownit, "function", "markdown-it is the renderer under test");
  runInNewContext(readFileSync(new URL("../../static/js/control-chat.js", import.meta.url), "utf8"), context);
  const container = new Node("section"), posted = [];
  const view = context.AgentFactoryControlChat({ container, vscode: { postMessage: m => posted.push(m) }, t: (key, ...v) => i18n.format(key, "ko", ...v), language: "ko", saved: { room: lead } });
  view.setVisible(true);
  view.receive({ type: "team.rooms", rooms: [rooms[0]] });
  return { container, view, posted };
}
const html = (container, index = 0) => byClass(container, "agent-chat-text")[index].innerHTML;

test("agent text cannot inject markup, scripts, live links or remote images into the screen", () => {
  const { container, view } = renderedView();
  const hostile = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    '<a href="https://evil.example">raw link</a>',
    "[click](javascript:alert(1))",
    "[docs](https://evil.example/\" onmouseover=\"alert(1))",
    "<https://evil.example/autolink>",
    "![tracker](https://evil.example/pixel.png)",
    '<iframe src="https://evil.example"></iframe><style>body{display:none}</style>'];
  view.receive({ type: "team.room.result", room: lead, profiles, entries: hostile.map((text, index) => ({ id: `msg-${index}`, kind: "room-post",
    from: { agentId: "team-api", role: "work" }, text, createdAt: `2026-10-28T16:${10 + index * 6}:00Z` })) });
  const rendered = hostile.map((_, index) => html(container, index));
  for (const [index, value] of rendered.entries()) {
    assert.doesNotMatch(value, /<(script|img|iframe|style|a)\b/i, `entry ${index} renders no live element: ${value}`);
    // Attributes only count inside a real tag; escaped text such as "&lt;img src=x&gt;" is harmless.
    assert.doesNotMatch(value, /<[^>]*\son\w+\s*=/i, `entry ${index} carries no event handler attribute: ${value}`);
    assert.doesNotMatch(value, /<[^>]*\s(href|src)\s*=/i, `entry ${index} carries no navigable URL: ${value}`);
  }
  assert.match(rendered[0], /&lt;script&gt;alert\(1\)&lt;\/script&gt;/, "raw HTML stays visible as text");
  assert.match(rendered[3], /\[click\]\(javascript:alert\(1\)\)/, "a javascript: link stays plain text");
  assert.match(rendered[5], /<span class="document-link" title="https:\/\/evil.example\/autolink">/, "links become inert labels with the address on hover");
  assert.match(rendered[6], /tracker/, "an image shows its text, never loads");
});

test("names and room labels are shown as text, never as markup", () => {
  const { container, view } = renderedView();
  view.receive({ type: "team.rooms", rooms: [{ ...rooms[0], label: "<b onclick=x>지휘자</b>" }] });
  view.receive({ type: "team.room.result", room: lead, profiles: {}, entries: [{ id: "msg-1", kind: "room-direct", from: { agentId: lead, role: "main", provider: "<i>p</i>" },
    to: "team-api", text: "ok", createdAt: "2026-10-28T16:30:00Z" }] });
  const sender = byClass(container, "agent-chat-sender")[0];
  assert.equal(sender.textContent, "<b onclick=x>지휘자</b>");
  assert.equal(sender.innerHTML, undefined, "names are set through textContent only");
});

test("very long messages and long rooms render whole and in bounded time", () => {
  const { container, view } = renderedView();
  const long = "가".repeat(100_000);
  const entries = Array.from({ length: 2000 }, (_, index) => ({ id: `msg-${String(index).padStart(5, "0")}`, kind: index % 2 ? "room-direct" : "room-post",
    from: { agentId: index % 3 ? "team-api" : "team-client", role: "work" }, to: "team-client", text: index === 0 ? long : `line ${index} with \`code\``,
    createdAt: new Date(Date.parse("2026-10-20T00:00:00Z") + index * 7 * 60_000).toISOString() }));
  const started = performance.now();
  view.receive({ type: "team.room.result", room: lead, profiles, entries });
  const elapsed = performance.now() - started;
  assert.equal(byClass(container, "agent-chat-message").length, 2000);
  assert.ok(html(container).includes(long), "a 100,000-character message is shown in full, not cut");
  assert.ok(elapsed < 3000, `2,000 messages rendered in ${Math.round(elapsed)} ms`);
});

test("missing or malformed fields in a room entry do not break the conversation", () => {
  const { container, view } = renderedView();
  view.receive({ type: "team.room.result", room: lead, profiles: { "team-api": null }, entries: [
    { id: "msg-1", kind: "room-post", from: {}, text: "no sender", createdAt: "not a date" },
    { id: "msg-2", kind: "room-direct", from: { agentId: "team-api" }, text: "" },
    { id: "msg-3", kind: "room-post", from: { actor: "runtime" }, text: "runtime notice", createdAt: "2026-10-28T16:30:00Z" }] });
  const messages = byClass(container, "agent-chat-message");
  assert.equal(messages.length, 3);
  assert.match(messages[0].text(), /사용자님/, "an entry without a sender is shown as the user's");
  assert.match(html(container, 0), /no sender/);
  assert.equal(byClass(messages[0], "agent-chat-time")[0].textContent, "", "an unreadable time is left blank");
  assert.match(messages[2].text(), /런타임/);
  assert.match(html(container, 2), /runtime notice/);
});

test("records the plugin could not read are reported above the conversation, not silently dropped", () => {
  const { container, view } = renderedView();
  view.receive({ type: "team.room.result", room: lead, profiles, unreadable: 2, entries: [entries[1]] });
  assert.equal(byClass(container, "agent-chat-unreadable")[0].textContent, "읽을 수 없는 메시지 기록 2개는 표시하지 않았습니다.");
  assert.equal(byClass(container, "agent-chat-message").length, 1, "the readable messages still show");
  view.receive({ type: "team.room.result", room: lead, profiles, entries: [entries[1]] });
  assert.equal(byClass(container, "agent-chat-unreadable").length, 0);
});

test("the project room comes first by name, shows the status board and labels claims, conflicts and change notices", () => {
  const { container, view, posted } = chatView();
  const ui = "domain-aaaaaaaaaaaa";
  view.receive({ type: "team.rooms", rooms: [
    { room: "project", kind: "project", entries: 3, lastAt: "2026-10-29T10:02:00Z", lastFrom: "main-plugin", lastFromName: "플러그인 런타임", lastText: "kind 추가" },
    { room: ui, kind: "domain", name: "확장 UI", entries: 1, lastAt: "2026-10-29T09:00:00Z", lastFrom: "runtime", lastKind: "signal", lastText: "Conductor sessions ..." }] });
  const titles = byClass(container, "agent-chat-room-name").map(n => n.textContent);
  assert.deepEqual(titles, ["프로젝트", "확장 UI"]);
  assert.deepEqual(byClass(container, "agent-chat-room-preview").map(n => n.textContent), ["플러그인 런타임: kind 추가", "런타임: 경계 신호"],
    "a conductor previews by its domain; a runtime notice by its form");
  assert.deepEqual(posted, [{ type: "team.room.request", room: "project" }]);
  const status = [
    { domainId: "domain-000000000000", name: "공통", common: true, conductor: "main-common", active: false, performers: 0, working: [], claims: [] },
    { domainId: ui, name: "확장 UI", common: false, conductor: "main-ui", active: true, performers: 2, working: ["work-ui"],
      claims: [{ id: "msg-1", paths: ["extension/static/js/chat.js"], text: "채팅 화면 수정" }] }];
  view.receive({ type: "team.room.result", room: "project", status, profiles: { "main-ui": { role: "main" }, "main-plugin": { role: "main" } }, entries: [
    { id: "msg-1", kind: "claim", from: { agentId: "main-ui", role: "main" }, domainId: ui, paths: ["extension/static/js/chat.js"], text: "채팅 화면 수정", createdAt: "2026-10-29T10:00:00Z" },
    { id: "msg-2", kind: "conflict", from: { actor: "runtime" }, domains: [ui, "domain-bbbbbbbbbbbb"], paths: ["extension/static/js"], text: "Work claims overlap.", createdAt: "2026-10-29T10:01:00Z" },
    { id: "msg-3", kind: "change", from: { agentId: "main-plugin", role: "main" }, paths: ["extension/src/protocol/messages.ts"], text: "kind 추가", createdAt: "2026-10-29T10:02:00Z" }] });
  const rows = byClass(container, "agent-chat-board-row");
  assert.equal(rows.length, 2);
  assert.match(rows[1].text(), /확장 UI.*작업 중.*수행자 1\/2 작업 중.*extension\/static\/js\/chat\.js/s);
  assert.match(rows[0].text(), /공통.*쉬는 중.*선언 없음/s);
  const messages = byClass(container, "agent-chat-message");
  assert.deepEqual(messages.map(m => m.dataset.form), ["claim", "conflict", "change"]);
  assert.deepEqual(messages.map(m => byClass(m, "agent-chat-form")[0].textContent), ["작업 선언", "선언 충돌", "변경 완료"]);
  assert.equal(byClass(messages[0], "agent-chat-sender")[0].textContent, "확장 UI", "a conductor is named by its domain from the board");
  assert.equal(byClass(messages[2], "agent-chat-sender")[0].textContent, "main-plugin", "a conductor missing from the board keeps its id");
  assert.deepEqual(byClass(messages[2], "agent-chat-paths")[0].all(n => n.tagName === "code").map(n => n.textContent), ["extension/src/protocol/messages.ts"]);
  assert.equal(byClass(container, "agent-chat-people").length, 0, "the board already lists the conductors");
  const conflict = byClass(messages[1], "agent-chat-text")[0];
  assert.match(conflict.textContent, /^확장 UI, domain-bbbbbbbbbbbb 도메인의 작업 선언이 겹칩니다/, "a runtime notice shows a short summary");
  assert.equal(conflict.title, "Work claims overlap.", "the agents' original stays on hover");
});

test("in a domain room the conductor is named by the domain and its lines stand apart", () => {
  const { container, view } = chatView();
  const ui = "domain-aaaaaaaaaaaa";
  view.receive({ type: "team.rooms", rooms: [{ room: ui, kind: "domain", name: "확장 UI", entries: 2, lastAt: "2026-10-29T10:00:00Z" }] });
  view.receive({ type: "team.room.result", room: ui, profiles: { "main-ui-c5": { role: "main" }, "work-ui": { role: "work", workProfile: "workLight" } }, entries: [
    { id: "msg-1", kind: "room-post", from: { agentId: "main-ui-c5", role: "main" }, text: "필드 맞춰 주세요", createdAt: "2026-10-29T10:00:00Z" },
    { id: "msg-2", kind: "room-direct", from: { agentId: "work-ui", role: "work" }, to: "main-ui-c5", text: "확인", createdAt: "2026-10-29T10:01:00Z" }] });
  const title = byClass(container, "agent-chat-title")[0];
  assert.deepEqual([title.textContent, byClass(title, "agent-chat-room-id")[0].textContent], ["확장 UI", ui], "named by the domain, its id beside");
  const messages = byClass(container, "agent-chat-message");
  assert.equal(byClass(messages[0], "agent-chat-sender")[0].textContent, "확장 UI");
  assert.equal(messages[0].dataset.lead, "true");
  assert.match(messages[1].text(), /→ 확장 UI/);
});
