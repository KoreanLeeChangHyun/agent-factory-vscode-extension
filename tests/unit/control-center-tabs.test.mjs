import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createTypeScriptBuilder } from "../support/import-typescript.mjs";

const require = createRequire(import.meta.url);
const prepare = createTypeScriptBuilder({ format: "cjs", external: ["vscode"] });
const bundle = await prepare("src/infrastructure/vscode/windows/control-center-window.ts");
const localization = require("../../static/js/localization.js");
const titles = { home: "control.home", performers: "domainCenter.tab", dashboard: "dashboard.tab", flow: "messageFlow.tab", logs: "logs.tab", docs: "docs.tab", notes: "notes.title" };
const type = "agentFactory.controlCenter";
const root = "/projects/A";

test("conductor and performer entrypoints reuse one work editor without a separate management mode", async t => {
  const f = fixture(); t.after(() => f.windows.dispose());
  await f.windows.open(root, undefined, "flow");
  await f.windows.open(root, undefined, "performers");
  assert.equal(f.created.length, 1);
  assert.equal(f.created[0].title, localization.format("work.title", "en"));
  f.created[0].send({ type: "client.ready" });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(!f.created[0].messages.some(message => message.type === "work.management.open"));
});

function fixture({ folders = [root], close, activate, render = async () => "<html></html>", readTasks = async () => [], readDomains = async () => undefined, editDomains, documents, notes, store, openSettings, team, workers, settingsAccess } = {}) {
  const created = [], closed = [], groups = [], timers = [], actions = [], notices = [];
  let activeGroup;
  const group = column => {
    let found = groups.find(value => value.viewColumn === column);
    if (!found) { found = { viewColumn: column, tabs: [], get activeTab() { return this.tabs.find(tab => tab.isActive); } }; groups.push(found); }
    return found;
  };
  function panel(view, { project = root, column = 3, active = false, language = "en", viewType = type } = {}) {
    const disposeHandlers = new Set(), viewHandlers = new Set();
    let receive;
    const tab = { label: `${localization.format(titles[view], language)} · ${project.split("/").filter(Boolean).at(-1)}`,
      input: { viewType }, group: group(column), isActive: active };
    const value = {
      disposed: false, reveals: [], messages: [], tab, view, project,
      get title() { return tab.label; }, set title(title) { tab.label = title; },
      get viewColumn() { return tab.group.viewColumn; },
      get active() { return tab.isActive; },
      webview: {
        onDidReceiveMessage(listener) { receive = listener; return { dispose() { receive = undefined; } }; },
        async postMessage(message) { value.messages.push(message); return true; }
      },
      onDidDispose(listener) { disposeHandlers.add(listener); return { dispose() { disposeHandlers.delete(listener); } }; },
      onDidChangeViewState(listener) { viewHandlers.add(listener); return { dispose() { viewHandlers.delete(listener); } }; },
      move(column) {
        tab.group.tabs = tab.group.tabs.filter(other => other !== tab);
        tab.group = group(column);
        tab.group.tabs.push(tab);
        for (const listener of [...viewHandlers]) listener({ webviewPanel: value });
      },
      reveal(...args) {
        value.reveals.push(args);
        for (const other of tab.group.tabs) other.isActive = false;
        tab.isActive = true;
        for (const listener of [...viewHandlers]) listener({ webviewPanel: value });
      },
      dispose() {
        if (value.disposed) return;
        value.disposed = true;
        tab.group.tabs = tab.group.tabs.filter(other => other !== tab);
        for (const listener of [...disposeHandlers]) listener();
      },
      send(message) { receive?.(message); }
    };
    tab.panel = value;
    tab.group.tabs.push(tab);
    return value;
  }
  const vscode = {
    ViewColumn: { Beside: -2 },
    commands: { async executeCommand(command, index) {
      if (command === "workbench.action.focusNextGroup") {
        activeGroup = groups[(groups.indexOf(activeGroup ?? groups[0]) + 1) % groups.length];
      } else if (command === "workbench.action.openEditorAtIndex") {
        const target = (activeGroup ?? groups[0]).tabs[index];
        if (activate) await activate(target);
        for (const tab of target.group.tabs) tab.isActive = tab === target;
        if (target.panel && !windows.centers.has(`${target.panel.project}\0${target.panel.view}`)) {
          await windows.revive(target.panel.project, target.panel, target.panel.view);
        }
      } else throw new Error(`Unexpected command: ${command}`);
    } },
    window: {
      showInformationMessage(text) { notices.push(text); return Promise.resolve(undefined); },
      tabGroups: { all: groups, get activeTabGroup() { return activeGroup ?? groups[0]; }, async close(tabs, preserveFocus) {
        assert.equal(preserveFocus, true);
        if (close && !await close(tabs)) return false;
        for (const tab of tabs) { closed.push(tab); tab.panel?.dispose(); }
        return true;
      } },
      createWebviewPanel(viewType, title, options) {
        const column = typeof options === "object" ? options.viewColumn : options;
        const value = panel("performers", { column: column > 0 ? column : 2, active: true, viewType });
        value.title = title;
        value.options = options;
        created.push(value);
        return value;
      }
    },
    workspace: { workspaceFolders: folders.map(fsPath => ({ uri: { fsPath } })) }
  };
  const module = { exports: {} };
  runInNewContext(bundle, {
    module, exports: module.exports, Buffer, console, process, setTimeout, clearTimeout,
    setInterval(callback) { const timer = { callback, unref() {} }; timers.push(timer); return timer; },
    clearInterval(timer) { timer.cleared = true; },
    require: name => name === "vscode" ? vscode : require(name)
  });
  const windows = new module.exports.ControlCenterWindows({ localResourceRoots: [], render }, readTasks, async (...args) => { actions.push(args); }, readDomains, editDomains, workers, store, team, undefined, notes, undefined, documents, undefined, openSettings, settingsAccess);
  return { windows, panel, created, closed, groups, timers, actions, notices, tabs: () => groups.flatMap(value => value.tabs) };
}

test("query confirmation changes only the exact delivered request and survives restoration", async t => {
  const data = new Map(), store = { get: key => data.get(key), async update(key, value) { data.set(key, value); } };
  const f = fixture({ store }); t.after(() => f.windows.dispose());
  for (const [messageId, status] of [['done', 'completed'], ['running', 'running']]) {
    f.windows.recordFlow(root, 'chat-a', '지휘자', { route: { messageId, request: messageId, agentId: 'main-a', status: 'completed', producer: 'host', revision: 1 } }, 'conductor');
    f.windows.recordFlow(root, 'chat-a', '지휘자', { output: { id: messageId, producer: 'host', revision: 1, runs: [{ agentId: 'main-a', runId: messageId, messageIds: [messageId], request: messageId, status, final: status === 'completed', text: status === 'completed' ? '답변' : undefined }] } }, 'conductor');
  }
  assert.equal(f.windows.trackedRequests(root).find(item => item.messageId === 'done').stage, 'result-check');
  assert.equal(f.windows.acknowledgeRequest(root, 'chat-a', 'running'), false, 'Running work cannot be confirmed');
  assert.equal(f.windows.acknowledgeRequest(root, 'another-chat', 'done'), false);
  await f.windows.requestTracking(root, {}, { type: 'requests.acknowledge', chatId: 'chat-a', messageId: 'done' });
  assert.equal(f.windows.trackedRequests(root).find(item => item.messageId === 'done').stage, 'completed');
  assert.equal(f.windows.acknowledgeRequest(root, 'chat-a', 'done'), false, 'Confirmation is idempotent');
  await f.windows.saveFlows();
  const restored = fixture({ store }); t.after(() => restored.windows.dispose());
  assert.equal(restored.windows.trackedRequests(root).find(item => item.messageId === 'done').stage, 'completed');
  assert.equal(restored.windows.trackedRequests(root).find(item => item.messageId === 'running').stage, 'unconfirmed', 'Restored live work is rechecked, never marked completed by another query’s confirmation');
  assert.equal(f.actions.length, 0, 'Confirmation starts no task and modifies no execution');
});

test('session label messages persist per project and session, and failed saves retain the previous label', async t => {
  const data = new Map(); let fail = false, gate;
  const store = { get: key => data.get(key), async update(key, value) {
    if (gate) await gate;
    if (fail) throw new Error('label storage unavailable');
    data.set(key, structuredClone(value));
  } };
  const f = fixture({ store }); t.after(() => f.windows.dispose());
  for (const agentId of ['main-a', 'main-a-c1']) f.windows.recordFlow(root, 'chat-a', '지휘자', { route: {
    messageId: agentId, request: agentId, agentId, status: 'completed', producer: 'host', revision: 1
  } }, 'conductor');
  await f.windows.open(root, undefined, 'flow');
  const panel = f.created[0]; panel.send({ type: 'client.ready' });
  const edit = (agentId, label, chatId = 'chat-a') => panel.send({ type: 'work.session.label', chatId, agentId, label });
  edit('main-a', '화면'); edit('main-a-c1', '런타임');
  await f.windows.labelWrite;
  assert.equal(panel.messages.filter(message => message.type === 'work.session.label.result' && !message.error).length, 2);
  const restored = fixture({ store }); t.after(() => restored.windows.dispose());
  assert.equal(restored.windows.sessionLabel(root, 'chat-a', 'main-a'), '화면');
  assert.equal(restored.windows.sessionLabel(root, 'chat-a', 'main-a-c1'), '런타임');
  assert.equal(restored.windows.sessionLabel('/projects/B', 'chat-a', 'main-a'), undefined);
  let release;
  gate = new Promise(resolve => { release = resolve; });
  edit('main-a', '화면 수정'); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.windows.sessionLabel(root, 'chat-a', 'main-a'), '화면', 'Routing cannot read an uncommitted label');
  release(); await f.windows.labelWrite; gate = undefined;
  assert.equal(f.windows.sessionLabel(root, 'chat-a', 'main-a'), '화면 수정');
  edit('main-a', 'unknown chat', 'not-chat'); await f.windows.labelWrite;
  assert.ok(panel.messages.at(-1).error);
  fail = true; edit('main-a', 'unsaved'); await f.windows.labelWrite; fail = false;
  assert.match(panel.messages.at(-1).error, /label storage unavailable$/);
  assert.equal(f.windows.sessionLabel(root, 'chat-a', 'main-a'), '화면 수정');
  edit('main-a', ''); await f.windows.labelWrite;
  const removed = fixture({ store }); t.after(() => removed.windows.dispose());
  assert.equal(removed.windows.sessionLabel(root, 'chat-a', 'main-a'), undefined);
  assert.equal(removed.windows.sessionLabel(root, 'chat-a', 'main-a-c1'), '런타임');
  assert.equal(f.actions.length, 0, 'Label edits do not start execution');
});

test('conductor labels live in the runtime domain record: older labels move there, Main labels reach routing, Human edits write it', async t => {
  // The window runs in its own VM context; compare its objects as plain data.
  const plain = value => JSON.parse(JSON.stringify(value));
  const data = new Map(), store = { get: key => data.get(key), async update(key, value) { data.set(key, structuredClone(value)); } };
  const by = actor => ({ actor, at: '2026-10-29T00:00:00Z', source: actor === 'human' ? 'control-center' : 'run-1' });
  const common = { id: 'domain-000000000000', name: '공통', common: true, aliases: [], createdBy: by('ai'), nameSetBy: by('ai') };
  const record = { revision: 1, domains: [common], assignments: {}, conductors: {} }, edits = [];
  const readDomains = async () => structuredClone(record);
  const editDomains = async (_root, edit) => {
    edits.push(edit);
    if (edit.clear) delete record.conductors[edit.agentId];
    else {
      let domain = record.domains.find(item => item.name === edit.name);
      if (!domain) record.domains.push(domain = { id: `domain-${String(record.domains.length).padStart(12, 'a')}`, name: edit.name, aliases: [], createdBy: by('human'), nameSetBy: by('human') });
      record.conductors[edit.agentId] = { domainId: domain.id, setBy: by('human') };
    }
    record.revision += 1;
    return structuredClone(record);
  };
  // A label the Human gave while labels lived only in this host.
  const before = fixture({ store }); t.after(() => before.windows.dispose());
  for (const agentId of ['main-a', 'main-a-c1']) before.windows.recordFlow(root, 'chat-a', '지휘자', { route: {
    messageId: agentId, request: agentId, agentId, status: 'completed', producer: 'host', revision: 1 } }, 'conductor');
  await before.windows.open(root, undefined, 'flow');
  before.created[0].send({ type: 'client.ready' });
  before.created[0].send({ type: 'work.session.label', chatId: 'chat-a', agentId: 'main-a', label: '화면' });
  await before.windows.labelWrite;
  // Main labeled that session before the move; the Human's older label still wins.
  record.conductors['main-a'] = { domainId: common.id, setBy: by('ai') };
  const f = fixture({ store, readDomains, editDomains }); t.after(() => f.windows.dispose());
  await f.windows.refreshConductorLabels(root);
  assert.deepEqual(plain(edits), [{ type: 'conductor.label', agentId: 'main-a', name: '화면' }], 'An older label moves to the runtime once, as the Human\'s');
  assert.equal(record.conductors['main-a'].setBy.actor, 'human');
  assert.equal(f.windows.sessionLabel(root, 'chat-a', 'main-a'), '화면');
  await f.windows.refreshConductorLabels(root);
  assert.equal(edits.length, 1);
  // Main labels its other session through domains.py; the next routing reads it.
  record.conductors['main-a-c1'] = { domainId: common.id, setBy: by('ai') };
  assert.equal(f.windows.sessionLabel(root, 'chat-a', 'main-a-c1'), undefined);
  await f.windows.refreshConductorLabels(root);
  assert.equal(f.windows.sessionLabel(root, 'chat-a', 'main-a-c1'), '공통');
  await f.windows.open(root, undefined, 'flow');
  const panel = f.created.at(-1); panel.send({ type: 'client.ready' });
  panel.send({ type: 'work.session.label', chatId: 'chat-a', agentId: 'main-a-c1', label: '런타임' });
  await f.windows.labelWrite;
  assert.deepEqual(plain(edits.at(-1)), { type: 'conductor.label', agentId: 'main-a-c1', name: '런타임' });
  assert.equal(f.windows.sessionLabel(root, 'chat-a', 'main-a-c1'), '런타임');
  const shown = panel.messages.filter(message => message.type === 'control.flow.snapshot').at(-1);
  assert.deepEqual(plain(shown.chats[0].sessionLabels), { 'main-a': '화면', 'main-a-c1': '런타임' });
  panel.send({ type: 'work.session.label', chatId: 'chat-a', agentId: 'main-a-c1', label: '' });
  await f.windows.labelWrite;
  assert.deepEqual(plain(edits.at(-1)), { type: 'conductor.label', agentId: 'main-a-c1', clear: true });
  assert.equal(f.windows.sessionLabel(root, 'chat-a', 'main-a-c1'), undefined);
  assert.equal(f.actions.length, 0, 'Label edits do not start execution');
});

test("missing query conversations produce a short native toast instead of a hidden screen error", async t => {
  const f = fixture(); t.after(() => f.windows.dispose());
  const requests = [];
  f.windows.setRequestBridge({ publish() {}, async reveal(project, request) { requests.push({ project, request }); return false; } });
  const request = { type: 'requests.reveal', chatId: 'deleted-chat', messageId: 'q1', runIds: ['run-1'] };
  await f.windows.requestTracking(root, { closed: false }, request);
  assert.deepEqual(requests, [{ project: root, request }]);
  assert.equal(f.notices.length, 1);
  assert.ok(['대화를 찾을 수 없습니다.', 'This conversation is no longer available.'].includes(f.notices[0]));
});

test("a closed screen reopens in its last column rather than its sibling's column", async t => {
  const f = fixture(); t.after(() => f.windows.dispose());
  await f.windows.revive(root, f.panel("home", { column: 2 }), "home");
  const logs = f.panel("logs", { column: 4 });
  await f.windows.revive(root, logs, "logs");
  logs.dispose();
  // VS Code no longer allows reading a disposed panel's properties.
  Object.defineProperty(logs, "viewColumn", { get() { throw new Error("Disposed panel"); } });
  await f.windows.open(root, undefined, "logs");
  assert.equal(f.created.length, 1);
  assert.equal(f.created[0].viewColumn, 4);
  f.created[0].move(3);
  f.created[0].dispose();
  await f.windows.open(root, undefined, "logs");
  assert.equal(f.created[1].viewColumn, 3);
});

test("moved screen columns persist across hosts with separate projects and screens", async t => {
  const data = new Map();
  const store = { get: key => data.get(key), async update(key, value) { await Promise.resolve(); data.set(key, value); } };
  const otherRoot = "/projects/B";
  const before = fixture({ store, folders: [root, otherRoot] });
  const logs = before.panel("logs", { column: 4 });
  await Promise.all([
    before.windows.revive(root, logs, "logs"),
    before.windows.revive(otherRoot, before.panel("logs", { project: otherRoot, column: 5 }), "logs"),
    before.windows.revive(root, before.panel("docs", { column: 2 }), "docs"),
    before.windows.revive(root, before.panel("performers", { column: 6 }), "performers")
  ]);
  logs.move(3);
  await before.windows.orderWrite;
  before.windows.dispose();
  const after = fixture({ store, folders: [root, otherRoot] }); t.after(() => after.windows.dispose());
  for (const [project, view, column] of [[`${root}/`, "logs", 3], [otherRoot, "logs", 5], [root, "docs", 2], [root, "flow", 6]]) {
    await after.windows.open(project, undefined, view);
    assert.equal(after.created.at(-1).viewColumn, column, `${project}: ${view}`);
  }
});

test("a pending storage write does not lose the latest in-memory position", async t => {
  const data = new Map(); let release;
  const gate = new Promise(resolve => { release = resolve; });
  const store = { get: key => data.get(key), async update(key, value) { await gate; data.set(key, value); } };
  const f = fixture({ store }); t.after(() => f.windows.dispose());
  try {
    const logs = f.panel("logs", { column: 4 });
    await f.windows.revive(root, logs, "logs");
    logs.move(3);
    logs.dispose();
    await f.windows.open(root, undefined, "logs");
    assert.equal(f.created[0].viewColumn, 3);
  } finally { release(); }
  await f.windows.orderWrite;
  assert.equal(data.get("agentFactory.controlCenter.editorPositions")[`${root}\0logs`], 3);
});

test("invalid stored columns fall back to an existing sibling", async t => {
  for (const column of [0, -2, 1.5, "4", null, Infinity]) {
    const store = { get: key => key === "agentFactory.controlCenter.editorPositions" ? { [`${root}\0logs`]: column } : undefined, async update() {} };
    const f = fixture({ store }); t.after(() => f.windows.dispose());
    await f.windows.revive(root, f.panel("home", { column: 3 }), "home");
    await f.windows.open(root, undefined, "logs");
    assert.equal(f.created[0].viewColumn, 3);
  }
});

for (const view of Object.keys(titles)) {
  test(`${view}: serializer preserves the restored column, tab order and selection`, async t => {
    const f = fixture();
    t.after(() => f.windows.dispose());
    const before = f.panel("logs", { column: 4 });
    before.tab.input = { uri: { fsPath: "/projects/A/before.txt" } };
    const restored = f.panel(view, { column: 4 });
    const after = f.panel("docs", { column: 4, active: true });
    after.tab.input = { uri: { fsPath: "/projects/A/after.txt" } };
    const order = [...restored.tab.group.tabs];
    await f.windows.revive(root, restored, view);
    assert.equal(f.created.length, 0);
    assert.equal(f.closed.length, 0);
    assert.deepEqual(restored.tab.group.tabs, order);
    assert.equal(restored.viewColumn, 4);
    assert.equal(restored.active, false);
    assert.equal(after.active, true);
    assert.deepEqual(restored.reveals, []);
    assert.equal(before.disposed, false);
  });

  test(`${view}: concurrent opens revive the original tab and preserve order and background selection`, async t => {
    const f = fixture();
    t.after(() => f.windows.dispose());
    const hidden = f.panel(view, { language: "ko", viewType: `mainThreadWebview-${type}` });
    const copy = f.panel(view, { column: 4 });
    const other = f.panel(view === "logs" ? "docs" : "logs", { active: true });
    const file = { label: hidden.title, input: { uri: { fsPath: "/projects/A/readme" } }, group: hidden.tab.group };
    file.group.tabs.push(file);

    await Promise.all(Array.from({ length: 6 }, () => f.windows.open(root, undefined, view, true)));
    assert.equal(f.created.length, 0);
    assert.equal(hidden.disposed, false);
    assert.equal(copy.disposed, true);
    assert.equal(other.disposed, false, "another screen stays open");
    assert.equal(f.tabs().includes(file), true, "a file with the same title stays open");
    assert.equal(hidden.viewColumn, 3);
    assert.deepEqual(hidden.tab.group.tabs, [hidden.tab, other.tab, file]);
    assert.equal(other.active, true, "background recovery restores the selected editor");
    assert.equal(hidden.reveals.length, 0);

    await f.windows.open(`${root}/`, undefined, view);
    assert.equal(f.created.length, 0, "equivalent project paths share their tab");
    assert.equal(hidden.reveals.length, 1);
    hidden.dispose();
    await f.windows.open(root, undefined, view);
    assert.equal(f.created.length, 1, "closing a tab permits one fresh tab");
  });
}

test("an active restored tab attaches while open waits for it, without deadlocking or creating a tab", { timeout: 2000 }, async t => {
  const f = fixture();
  t.after(() => f.windows.dispose());
  const restored = f.panel("logs", { active: true });
  const selection = { workflowId: "flow-one", taskId: "task-one" };
  const opening = f.windows.open(root, selection, "logs");
  await f.windows.revive(root, restored, "logs");
  await opening;
  restored.send({ type: "client.ready" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.created.length, 0);
  assert.equal(restored.disposed, false);
  assert.equal(restored.reveals.length, 1);
  assert.deepEqual(f.closed, []);
  assert.equal(restored.messages.find(message => message.type === "control.center.selection").taskId, selection.taskId);
});

test("reviving one tab closes hidden restored duplicates and keeps its own tab registered", async t => {
  const f = fixture();
  t.after(() => f.windows.dispose());
  const restored = f.panel("logs", { active: true });
  const duplicate = f.panel("logs");
  const elsewhere = f.panel("logs", { column: 4 });
  await f.windows.revive(root, restored, "logs");
  assert.equal(duplicate.disposed, true);
  assert.equal(elsewhere.disposed, true);
  assert.equal(restored.disposed, false);
  await f.windows.revive(root, restored, "logs");
  await f.windows.open(root, undefined, "logs");
  assert.equal(f.created.length, 0);
  assert.deepEqual(f.tabs(), [restored.tab]);
});

test("an inactive owner removes duplicate copies when it is revealed", async t => {
  const f = fixture();
  t.after(() => f.windows.dispose());
  const owner = f.panel("docs"), duplicate = f.panel("docs");
  await f.windows.revive(root, owner, "docs");
  assert.equal(duplicate.disposed, false, "inactive copies in one group have no distinct identity yet");
  await f.windows.open(root, undefined, "docs");
  assert.equal(owner.disposed, false);
  assert.equal(duplicate.disposed, true);
});

test("projects with the same folder name keep their restored tabs separate", async t => {
  const otherRoot = "/elsewhere/A";
  const f = fixture({ folders: [root, otherRoot] });
  t.after(() => f.windows.dispose());
  const restored = f.panel("logs", { project: otherRoot });
  await f.windows.open(root, undefined, "logs");
  assert.equal(restored.disposed, false);
  await f.windows.revive(otherRoot, restored, "logs");
  assert.equal(f.tabs().length, 2);
  await f.windows.open(otherRoot, undefined, "logs");
  assert.equal(f.created.length, 1);
});

test("failed activation preserves the restored tab and permits a later retry", async t => {
  let allowed = false;
  const f = fixture({ activate: async () => { if (!allowed) throw new Error("Activation failed"); } });
  t.after(() => f.windows.dispose());
  const restored = f.panel("docs");
  await assert.rejects(f.windows.open(root, undefined, "docs"), /Activation failed/);
  assert.equal(f.created.length, 0);
  assert.equal(restored.disposed, false);
  allowed = true;
  await f.windows.open(root, undefined, "docs");
  assert.equal(f.created.length, 0);
  assert.equal(restored.disposed, false);
});

test("a new screen joins a restored sibling even before that sibling's serializer has run", async t => {
  const f = fixture();
  t.after(() => f.windows.dispose());
  const sibling = f.panel("home", { column: 4 });
  await f.windows.open(root, undefined, "docs");
  assert.equal(f.created.length, 1);
  assert.equal(f.created[0].viewColumn, 4);
  assert.equal(sibling.disposed, false);
});

test("restoring the only tab in a split never closes that group", async t => {
  const f = fixture();
  t.after(() => f.windows.dispose());
  f.panel("home", { column: 1, active: true });
  const target = f.panel("docs", { column: 3 });
  target.tab.isPinned = true;
  await f.windows.open(root, undefined, "docs");
  assert.deepEqual(f.closed, []);
  assert.equal(f.created.length, 0);
  assert.equal(target.viewColumn, 3);
  assert.equal(target.tab.isPinned, true);
});

test("restoration during activation takes ownership before a new panel can be created", async t => {
  let owner;
  const f = fixture({ activate: async () => { await f.windows.revive(root, owner, "logs"); } });
  t.after(() => f.windows.dispose());
  f.panel("logs");
  owner = f.panel("logs", { project: "/not-matching-title", active: true, column: 4 });
  await f.windows.open(root, undefined, "logs");
  assert.equal(f.created.length, 0);
  assert.equal(owner.disposed, false);
  assert.deepEqual(f.tabs(), [owner.tab]);
});

test("shutdown during restored tab activation prevents a late panel from being created", async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const f = fixture({ activate: async () => { await gate; } });
  f.panel("docs");
  const opening = f.windows.open(root, undefined, "docs");
  f.windows.dispose();
  release();
  await opening;
  assert.equal(f.created.length, 0);
});

test("the capture bridge preserves a tab restored on behalf of the user", async t => {
  const f = fixture();
  t.after(() => f.windows.dispose());
  const restored = f.panel("logs", { active: true });
  const capturing = f.windows.debugTarget(root, "logs");
  await f.windows.revive(root, restored, "logs");
  restored.send({ type: "client.ready" });
  const target = await capturing;
  assert.equal(target.opened, false);
  assert.equal(restored.reveals.length, 0);
  target.close();
  assert.equal(restored.disposed, false);
  assert.equal(f.created.length, 0);
});

test("settings reuses a restored Control Center title in either language without creating a duplicate editor", async t => {
  for (const legacy of ["Control Center", "제어화면", "Control Center · A", "제어화면 · A"]) {
    const f = fixture(); t.after(() => f.windows.dispose());
    const panel = f.panel("home", { column: 3 }); panel.title = legacy;
    await f.windows.open(root, undefined, "home");
    assert.equal(f.created.length, 0, legacy);
    assert.equal(panel.title, "Settings");
    assert.equal(panel.disposed, false);
  }
});

test("a tab title names only its screen while one project is open, and the project once another joins", async t => {
  const f = fixture({ folders: [root] });
  t.after(() => f.windows.dispose());
  await f.windows.open(root, undefined, "logs");
  assert.equal(f.created[0].title, "Logs");
  await f.windows.open("/projects/B", undefined, "docs");
  assert.equal(f.created[0].title, "Logs · A");
  assert.equal(f.created[1].title, "Documents · B");
  f.created[1].dispose();
  assert.equal(f.created[0].title, "Logs");
});

// Navigation is handled by the actual window manager and validated protocol, including the launcher and Notes.
test("launcher buttons open and reuse independent feature panels while the launcher remains open", async t => {
  const rendered = [];
  const f = fixture({ render: async (_webview, template, options) => { rendered.push({ template, ...options }); return "<html></html>"; } });
  t.after(() => f.windows.dispose());
  await f.windows.open(root, undefined, "home");
  const home = f.created[0];
  home.send({ type: "client.ready" });
  await new Promise(resolve => setImmediate(resolve));
  for (const view of ["flow", "performers", "dashboard", "logs", "docs", "notes"]) {
    home.send({ type: "control.view.open", view });
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(f.created.length, 6);
  assert.equal(home.disposed, false);
  assert.deepEqual(rendered.map(value => value.controlView), ["home", "flow", "dashboard", "logs", "docs", "notes"]);
  assert.ok(rendered.every(value => value.template === "control-center.html"));
  for (const view of Object.keys(titles)) home.send({ type: "control.view.open", view });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.created.length, 6, "the work screen shares one panel per project");
  home.send({ type: "control.view.open", view: "unknown" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.created.length, 6, "invalid navigation is rejected");
});

test("a note recovered from a chat opens its own editor and leaves performers and the launcher intact", async t => {
  const f = fixture();
  t.after(() => f.windows.dispose());
  await f.windows.open(root, undefined, "home");
  await f.windows.open(root, undefined, "performers");
  const draft = { id: "note-a", scope: "workspace", title: "Recovered", body: "Unsaved", revision: 0 };
  await f.windows.showNotes(root, { sourceChatId: "chat-a", chatTitle: "Chat A", draft });
  const notes = f.created[2];
  notes.send({ type: "client.ready" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(notes.title, "Notes");
  assert.equal(notes.messages.find(message => message.type === "control.center.project").view, "notes");
  assert.equal(notes.messages.find(message => message.type === "control.notes.open").draft.body, "Unsaved");
  assert.ok(f.created.slice(0, 2).every(panel => !panel.disposed));
  await f.windows.showNotes(root, { sourceChatId: "chat-a", chatTitle: "Chat A" });
  assert.equal(f.created.length, 3);
});

test("restoration promotes a legacy open Notes popup to the independent Notes editor", async () => {
  const module = { exports: {} };
  runInNewContext(bundle, { module, exports: module.exports, Buffer, console, process, require: name => name === "vscode" ? {} : require(name) });
  const restore = module.exports.restoredControlCenterView;
  assert.equal(restore({ controlView: "dashboard", notesVisible: true, noteDraft: { body: "Unsaved" } }), "notes");
  assert.equal(restore({ controlView: "home" }), "home");
  assert.equal(restore({ controlView: "notes" }), "notes");
});

test("home reads no project records, ignores polling and forwards settings navigation", async t => {
  let reads = 0, domains = 0, catalog = 0;
  const settings = [];
  const f = fixture({ readTasks: async () => { reads++; return []; }, readDomains: async () => { domains++; },
    documents: { library: { list: async () => { catalog++; return []; }, watched: async () => [] } }, openSettings: async (...args) => { settings.push(args); } });
  t.after(() => f.windows.dispose());
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await f.windows.open(root, undefined, "home");
  const home = f.created[0]; home.send({ type: "client.ready" }); await flush();
  assert.equal(home.messages.some(message => ["project.tasks", "requests.state"].includes(message.type) || message.type.startsWith("control.home.")), false);
  f.timers[0]?.callback(); await flush();
  assert.equal(reads, 0); assert.equal(domains, 0); assert.equal(catalog, 0);
  for (const type of ["control.home.request", "control.home.open", "control.home.session"]) home.send({ type, status: "running" });
  await flush(); assert.equal(f.created.length, 1, "removed session drill-down messages open nothing");
  home.send({ type: "control.home.settings", section: "providers" }); await flush(); assert.deepEqual(settings, [[root, "providers"]]);
});

test("home owns inline configuration initialization and category navigation without opening a chat", async t => {
  const calls = [], handled = [], disposed = [];
  const f = fixture({ settingsAccess: {
    initialize: async (...args) => { calls.push(args); },
    handle: async (_root, _panel, message) => { if (message.type === "general.set") handled.push(message); return message.type === "general.set"; },
    dispose: panel => { disposed.push(panel); }
  } });
  t.after(() => f.windows.dispose());
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await f.windows.showSettings(root, "providers");
  const home = f.created[0]; home.send({ type: "client.ready" }); await flush();
  assert.equal(f.created.length, 1); assert.equal(calls.length, 1); assert.equal(calls[0][0], root);
  assert.ok(home.messages.some(message => message.type === "settings.open" && message.section === "providers"));
  home.send({ type: "general.set", key: "notifySound", value: true }); await flush(); assert.equal(handled.length, 1);
  home.send({ type: "control.home.settings", section: "general" }); await flush();
  assert.equal(f.created.length, 1); assert.equal(home.messages.findLast(message => message.type === "settings.open").section, "general");
  home.dispose(); assert.ok(disposed.includes(home));
});


test("work result replies retain missing-file classification and the selected execution identity", async t => {
  const requests = [];
  const f = fixture({team:{roster:async()=>({status:"ok",workers:[]}),runResult:async(project,agentId,runId)=>{requests.push([project,agentId,runId]);throw Object.assign(new Error("required file was not found: /record/state.json"),{code:"file_not_found"});}}});
  t.after(()=>f.windows.dispose());
  await f.windows.open(root,undefined,"flow");
  const panel=f.created[0]; panel.send({type:"client.ready"});
  panel.send({type:"team.run.result",agentId:"main-reported",runId:"run-missing"});
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(requests,[[root,"main-reported","run-missing"]]);
  const reply=panel.messages.find(message=>message.type==="team.run.result");
  assert.equal(reply.errorCode,"file_not_found");
  assert.equal(reply.agentId,"main-reported"); assert.equal(reply.runId,"run-missing");
  assert.match(reply.error,/required file was not found/);
});

test("pending recovery routes to the exact source and deletion survives reopening the work screen", async t => {
  const key = "agentFactory.controlCenter.messageFlows";
  const route = messageId => ({ messageId, producer: "host", revision: 1, status: "failed", request: messageId });
  const data = new Map([[key, { [root]: [{ chatId: "chat", title: "Chat", routes: [route("remove"), route("keep")], outputs: [] }], "/projects/B": [] }]]);
  const store = { get: name => data.get(name), async update(name, value) { data.set(name, value); } };
  const f = fixture({ store }); t.after(() => f.windows.dispose());
  const calls = [];
  f.windows.setWorkChatBridge(async (...args) => { calls.push(args); });
  const panel = f.panel("flow"); await f.windows.revive(root, panel, "flow");
  panel.send({ type: "client.ready" }); await new Promise(resolve => setTimeout(resolve, 0));
  const request = { type: "work.pending.action", chatId: "chat", messageId: "remove", action: "remove" };
  panel.send(request); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(calls.length, 1); assert.equal(calls[0][0], root); assert.equal(calls[0][1], panel);
  assert.equal(calls[0][2].messageId, "remove");
  assert.equal(await f.windows.dismissPendingQuery(root, "chat", "remove"), true);
  assert.equal(data.get(key)[root][0].dismissed.remove, true);
  assert.equal(data.get(key)[root][0].routes.length, 1);
  assert.equal(panel.messages.filter(message => message.type === "control.flow.snapshot").at(-1).chats[0].routes[0].messageId, "keep");
  const reloaded = fixture({ store }); t.after(() => reloaded.windows.dispose());
  assert.equal(reloaded.windows.pendingQuery(root, "chat", "remove"), false);
  assert.equal(reloaded.windows.pendingQuery(root, "chat", "keep"), true);
  assert.equal(await reloaded.windows.dismissPendingQuery("/projects/B", "chat", "keep"), false);
});

test("a failed pending deletion write keeps the query available for a later explicit retry", async t => {
  const key = "agentFactory.controlCenter.messageFlows";
  const data = new Map([[key, { [root]: [{ chatId: "chat", title: "Chat", routes: [{ messageId: "retry", producer: "host", revision: 1, status: "failed", request: "retry" }], outputs: [] }] }]]);
  let unavailable = true;
  const store = { get: name => data.get(name), async update(name, value) { if (unavailable) throw new Error("storage offline"); data.set(name, value); } };
  const f = fixture({ store }); t.after(() => f.windows.dispose());
  await assert.rejects(f.windows.dismissPendingQuery(root, "chat", "retry"), /storage offline/);
  assert.equal(f.windows.pendingQuery(root, "chat", "retry"), true);
  unavailable = false;
  assert.equal(await f.windows.dismissPendingQuery(root, "chat", "retry"), true);
  assert.equal(data.get(key)[root][0].routes.length, 0);
});

test("resetting sandbox observations persists an empty tree without clearing another project", async t => {
  const flow = id => ({ chatId: id, title: id, routes: [{ messageId: id, agentId: "main-" + id, status: "completed" }], outputs: [] });
  const key = "agentFactory.controlCenter.messageFlows";
  const data = new Map([[key, { [root]: [flow("sandbox-old")], "/projects/B": [flow("keep")] }]]);
  const store = { get: name => data.get(name), async update(name, value) { data.set(name, value); } };
  const f = fixture({ store }); t.after(() => f.windows.dispose());
  const panel = f.panel("flow"); await f.windows.revive(root, panel, "flow");
  panel.send({ type: "client.ready" }); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(await f.windows.resetObservations(root), 1);
  assert.equal(data.get(key)[root].length, 0);
  assert.equal(data.get(key)["/projects/B"][0].chatId, "keep");
  assert.equal(f.windows.trackedRequests(root).length, 0);
  assert.equal(panel.messages.filter(item => item.type === "control.flow.snapshot").at(-1).chats.length, 0);
  const reloaded = fixture({ store }); t.after(() => reloaded.windows.dispose());
  assert.equal(reloaded.windows.trackedRequests(root).length, 0);
  assert.equal(reloaded.windows.trackedRequests("/projects/B").length, 1);
});

test("explicit sandbox reset replaces its stale work tab beside the chat without reviving old content", async t => {
  const store = { get: () => ({}), async update() {} };
  const f = fixture({ store, activate: () => { throw new Error("Must not restore deleted work history"); } });
  t.after(() => f.windows.dispose());
  const stale = f.panel("flow", { column: 2 });
  const unrelated = f.panel("logs", { column: 2 });
  const oldTab = f.tabs().find(tab => tab.panel === stale);
  await f.windows.resetObservations(root, true);
  assert.equal(f.created.length, 1);
  assert.equal(f.created[0].viewColumn, 2);
  assert.equal(f.created[0].options.preserveFocus, true);
  assert.ok(f.closed.includes(oldTab));
  assert.ok(!f.closed.some(tab => tab.panel === unrelated));
  assert.equal(f.tabs().filter(tab => tab.panel === f.created[0]).length, 1);
});
