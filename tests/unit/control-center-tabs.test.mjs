import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createTypeScriptBuilder } from "../support/import-typescript.mjs";

const require = createRequire(import.meta.url);
const prepare = createTypeScriptBuilder({ format: "cjs", external: ["vscode"] });
const bundle = await prepare("src/infrastructure/vscode/windows/control-center-window.ts");
const localization = require("../../static/js/localization.js");
const titles = { performers: "domainCenter.tab", dashboard: "dashboard.tab", flow: "messageFlow.tab", logs: "logs.tab", docs: "docs.tab" };
const type = "agentFactory.controlCenter";
const root = "/projects/A";

function fixture({ folders = [root], close, render = async () => "<html></html>" } = {}) {
  const created = [], closed = [], groups = [], timers = [];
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
    setInterval() { const timer = { unref() {} }; timers.push(timer); return timer; },
    clearInterval(timer) { timer.cleared = true; },
    require: name => name === "vscode" ? vscode : require(name)
  });
  const windows = new module.exports.ControlCenterWindows({ localResourceRoots: [], render }, async () => [], async () => {});
  return { windows, panel, created, closed, groups, timers, tabs: () => groups.flatMap(value => value.tabs) };
}

for (const view of Object.keys(titles)) {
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
