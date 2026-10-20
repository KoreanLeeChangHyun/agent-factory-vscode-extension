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

function fixture({ folders = [root], close, render = async () => "<html></html>", readTasks = async () => [], readDomains = async () => undefined, documents, notes, store, openSettings } = {}) {
  const created = [], closed = [], groups = [], timers = [], actions = [];
  const group = column => {
    let found = groups.find(value => value.viewColumn === column);
    if (!found) { found = { viewColumn: column, tabs: [] }; groups.push(found); }
    return found;
  };
  function panel(view, { project = root, column = 3, active = false, language = "en", viewType = type } = {}) {
    const disposeHandlers = new Set(), viewHandlers = new Set();
    let receive;
    const tab = { label: `${localization.format(titles[view], language)} · ${project.split("/").filter(Boolean).at(-1)}`,
      input: { viewType }, group: group(column), isActive: active };
    const value = {
      disposed: false, reveals: [], messages: [], tab,
      get title() { return tab.label; }, set title(title) { tab.label = title; },
      get viewColumn() { return tab.group.viewColumn; },
      get active() { return tab.isActive; },
      webview: {
        onDidReceiveMessage(listener) { receive = listener; return { dispose() { receive = undefined; } }; },
        async postMessage(message) { value.messages.push(message); return true; }
      },
      onDidDispose(listener) { disposeHandlers.add(listener); return { dispose() { disposeHandlers.delete(listener); } }; },
      onDidChangeViewState(listener) { viewHandlers.add(listener); return { dispose() { viewHandlers.delete(listener); } }; },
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
    window: {
      tabGroups: { all: groups, async close(tabs, preserveFocus) {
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
  const windows = new module.exports.ControlCenterWindows({ localResourceRoots: [], render }, readTasks, async (...args) => { actions.push(args); }, readDomains, undefined, undefined, store, undefined, undefined, notes, undefined, documents, undefined, openSettings);
  return { windows, panel, created, closed, groups, timers, actions, tabs: () => groups.flatMap(value => value.tabs) };
}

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

  test(`${view}: repeated and concurrent opens replace hidden restored copies in their original group`, async t => {
    const f = fixture();
    t.after(() => f.windows.dispose());
    const hidden = f.panel(view, { language: "ko", viewType: `mainThreadWebview-${type}` });
    const copy = f.panel(view, { column: 4 });
    const other = f.panel(view === "logs" ? "docs" : "logs");
    const file = { label: hidden.title, input: { uri: { fsPath: "/projects/A/readme" } }, group: hidden.tab.group };
    file.group.tabs.push(file);

    await Promise.all(Array.from({ length: 6 }, () => f.windows.open(root, undefined, view, true)));
    assert.equal(f.created.length, 1);
    assert.equal(hidden.disposed, true);
    assert.equal(copy.disposed, true);
    assert.equal(other.disposed, false, "another screen stays open");
    assert.equal(f.tabs().includes(file), true, "a file with the same title stays open");
    assert.deepEqual({ ...f.created[0].options }, { viewColumn: 3, preserveFocus: true });
    assert.equal(f.created[0].reveals.length, 0, "background requests preserve focus");

    await f.windows.open(`${root}/`, undefined, view);
    assert.equal(f.created.length, 1, "equivalent project paths share their tab");
    assert.equal(f.created[0].reveals.length, 1);
    f.created[0].dispose();
    await f.windows.open(root, undefined, view);
    assert.equal(f.created.length, 2, "closing a tab permits one fresh tab");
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

test("a refused tab closure prevents creation and permits a later retry", async t => {
  let allowed = false;
  const f = fixture({ close: async () => allowed });
  t.after(() => f.windows.dispose());
  const restored = f.panel("docs");
  await assert.rejects(f.windows.open(root, undefined, "docs"), /Unable to close/);
  assert.equal(f.created.length, 0);
  assert.equal(restored.disposed, false);
  allowed = true;
  await f.windows.open(root, undefined, "docs");
  assert.equal(f.created.length, 1);
  assert.equal(restored.disposed, true);
});

test("restoration during tab closure takes ownership before a new panel can be created", async t => {
  let owner;
  const f = fixture({ close: async () => { await f.windows.revive(root, owner, "logs"); return true; } });
  t.after(() => f.windows.dispose());
  f.panel("logs");
  owner = f.panel("logs", { project: "/not-matching-title", active: true, column: 4 });
  await f.windows.open(root, undefined, "logs");
  assert.equal(f.created.length, 0);
  assert.equal(owner.disposed, false);
  assert.deepEqual(f.tabs(), [owner.tab]);
});

test("shutdown during restored tab closure prevents a late panel from being created", async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const f = fixture({ close: async () => { await gate; return true; } });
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
  assert.equal(f.created.length, 7);
  assert.equal(home.disposed, false);
  assert.deepEqual(rendered.map(value => value.controlView), ["home", "flow", "performers", "dashboard", "logs", "docs", "notes"]);
  assert.ok(rendered.every(value => value.template === "control-center.html"));
  for (const view of Object.keys(titles)) home.send({ type: "control.view.open", view });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.created.length, 7, "each feature has one panel per project");
  home.send({ type: "control.view.open", view: "unknown" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.created.length, 7, "invalid navigation is rejected");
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

test("home loads resource metadata without reading or polling tasks, and navigation selects exact independent editors", async t => {
  let reads = 0, fail = false;
  const state = {};
  const store = { get: key => state[key], update: async (key, value) => { state[key] = value; } };
  const note = { id: "note-a", title: "A note", body: "private body", revision: 1, updatedAt: new Date().toISOString() };
  const documents = { library: { list: async () => { if (fail) throw new Error("Unavailable"); return [{ entries: [{ source: "project", path: "docs/design.md", title: "Design", files: ["docs/ref.md"] }] }]; },
    resolve: async (_root, _source, path) => "/projects/A/" + path, watched: async () => [], read: async () => ({ text: "# Design" }) } };
  const settings = [];
  const f = fixture({ readTasks: async () => { reads++; return []; }, documents, notes: { store: { list: async scope => scope === "workspace" ? [note] : [] } }, store,
    openSettings: async (...args) => { settings.push(args); } });
  t.after(() => f.windows.dispose());
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await f.windows.open(root, undefined, "home");
  const home = f.created[0]; home.send({ type: "client.ready" }); await flush();
  const snapshot = () => home.messages.findLast(message => message.type === "control.home.state");
  assert.equal(snapshot().resources.length, 3);
  assert.equal(JSON.stringify(snapshot()).includes("private body"), false);
  assert.equal(snapshot().recent.length, 0, "modification times never masquerade as visits");
  assert.equal(reads, 0); assert.equal(f.timers.length, 0);
  assert.equal(home.messages.some(message => ["project.tasks", "requests.state"].includes(message.type)), false);
  await assert.rejects(f.windows.folderPath(process.cwd(), ".."), /folder inside|프로젝트 안/);
  assert.equal(await f.windows.folderPath(process.cwd(), "templates"), process.cwd() + "/templates");
  const docKey = JSON.stringify(["document", "project", "docs/design.md"]);
  home.send({ type: "control.home.pin", key: docKey, pinned: true }); await flush();
  assert.equal(snapshot().pinned[0].title, "Design");
  home.send({ type: "control.home.open", key: docKey }); await flush();
  const docs = f.created[1]; docs.send({ type: "client.ready" }); await flush();
  assert.equal(docs.messages.find(message => message.type === "control.docs.open").path, "docs/design.md");
  assert.equal(snapshot().recent.length, 0, "navigation alone is not an opened document");
  docs.send({ type: "docs.read.request", requestId: 1, source: "project", path: "docs/design.md", recordRecent: true }); await flush();
  assert.equal(snapshot().recent[0].path, "docs/design.md");
  home.send({ type: "control.home.open", key: JSON.stringify(["note", "workspace", "note-a"]) }); await flush();
  const notes = f.created[2]; notes.send({ type: "client.ready" }); await flush();
  assert.equal(notes.messages.find(message => message.type === "control.notes.select").id, "note-a");
  notes.send({ type: "control.home.visit", scope: "workspace", id: "note-a" }); await flush();
  assert.equal(snapshot().recent[0].id, "note-a");
  home.send({ type: "control.home.settings", section: "providers" }); await flush();
  assert.deepEqual(settings, [[root, "providers"]]);
  home.send({ type: "control.home.open", key: "unrecorded" }); await flush();
  assert.equal(f.created.length, 3); assert.ok(home.messages.some(message => message.type === "host.notice"));
  fail = true; home.send({ type: "control.home.request" }); await flush();
  assert.match(snapshot().error, /Unavailable/); assert.equal(snapshot().pinned.length, 1);
  fail = false; home.send({ type: "control.home.request" }); await flush();
  assert.equal(snapshot().error, undefined); assert.equal(reads, 1, "only the existing document editor refresh read tasks");
});
