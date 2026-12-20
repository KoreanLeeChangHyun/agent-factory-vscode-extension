import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createTypeScriptBuilder } from "../support/import-typescript.mjs";

const require = createRequire(import.meta.url);
const extensionRoot = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const prepare = createTypeScriptBuilder({ format: "cjs", external: ["vscode"] });
const root = "/projects/A";
const saved = { panelId: "chat-one", title: "Main Agent", role: "main", projectRoot: root, agentId: "main-one" };

// A window with a restored layout: `tabs` mirrors VS Code tab groups, and panels fire their dispose listeners like VS Code.
async function fixture({ tabs = [], connect = async () => ({ available: false }), saved: savedChats = [saved], existingState, activate, development = false, render = async () => "<html></html>" } = {}) {
  const created = [], closed = [], notices = [];
  const group = { tabs, viewColumn: 1, get activeTab() { return this.tabs.find(tab => tab.isActive); } };
  for (const tab of tabs) tab.group ??= group;
  const event = list => listener => { list.push(listener); return { dispose() {} }; };
  const panel = (tab) => {
    const disposeListeners = [], viewListeners = [];
    const value = {
      active: false, visible: false, viewColumn: 1, title: "", reveals: [], disposed: false,
      webview: { onDidReceiveMessage: () => ({ dispose() {} }), async postMessage() { return true; } },
      onDidDispose: event(disposeListeners), onDidChangeViewState: event(viewListeners),
      changeViewState() { for (const listener of viewListeners) listener({ webviewPanel: value }); },
      reveal(...args) { value.reveals.push(args); },
      dispose() { if (value.disposed) return; value.disposed = true; for (const listener of disposeListeners) listener(); }
    };
    if (tab) Object.defineProperties(value, {
      title: { get: () => tab.label, set: title => { tab.label = title; } },
      active: { get: () => tab.isActive, set: active => { tab.isActive = active; } }
    });
    return value;
  };
  const listeners = () => ({ dispose() {} });
  const vscode = {
    ExtensionMode: { Development: 2, Production: 1 },
    Disposable: class { constructor(fn) { this.fn = fn; } dispose() { this.fn?.(); } },
    RelativePattern: class { constructor(base, pattern) { this.baseUri = base; this.pattern = pattern; } },
    Uri: { file: fsPath => ({ fsPath }), joinPath: (base, ...parts) => ({ fsPath: [base.fsPath, ...parts].join("/") }) },
    ViewColumn: { Active: 1, One: 1 },
    commands: { async executeCommand(command, index) {
      if (command === "setContext") return;
      assert.equal(command, "workbench.action.openEditorAtIndex");
      const tab = group.tabs[index];
      for (const other of group.tabs) {
        other.isActive = other === tab;
        if (other.panel) other.panel.active = other.isActive;
      }
      if (activate) await activate(tab);
      else if (tab.input?.viewType?.endsWith("agentFactory.mainChat") && !tab.panel) {
        tab.panel = panel(tab); tab.panel.active = true;
        await manager.revive(tab.panel, tab.state ?? saved);
      }
    } },
    window: {
      showInformationMessage(text) { notices.push(text); return Promise.resolve(undefined); },
      tabGroups: { all: [group], activeTabGroup: group, async close(list) { closed.push(...list); group.tabs = group.tabs.filter(tab => !list.includes(tab)); return true; } },
      createWebviewPanel: (_type, _title, options) => { const value = panel(); value.options = options; created.push(value); return value; }
    },
    workspace: {
      getConfiguration: () => ({ get: (_key, fallback) => fallback }), workspaceFolders: [{ uri: { fsPath: root } }],
      createFileSystemWatcher: () => ({ onDidChange: listeners, onDidCreate: listeners, onDidDelete: listeners, dispose() {} })
    }
  };
  const module = { exports: {} };
  runInNewContext(await prepare("src/infrastructure/vscode/chat/panels/chat-panel-manager.ts"), {
    module, exports: module.exports, Buffer, console, process, URL, AbortController, setTimeout, clearTimeout, setInterval, clearInterval, structuredClone, global: { Date },
    require: name => name === "vscode" ? vscode : require(name)
  });
  const store = (map = new Map()) => ({ get: (key, fallback) => map.has(key) ? map.get(key) : fallback, async update(key, value) { map.set(key, value); } });
  const workspaceState = existingState ?? store(new Map([["agentFactory.sidebar.agents", savedChats], ["agentFactory.mainChat.lastPanel", saved.panelId]]));
  const manager = new module.exports.ChatPanelManager(
    { extensionUri: { fsPath: extensionRoot }, extensionMode: development ? 2 : 1, globalState: store(), workspaceState, subscriptions: [] },
    { localResourceRoots: [], render }, () => [], connect
  );
  manager.tabIcon = () => ({ fsPath: "icon" });
  manager.webviewOptions = () => ({});
  return { manager, created, closed, group, panel, vscode, workspaceState, notices, live: () => [...manager.panels.values()].filter(managed => !managed.disposed) };
}

test("chat and control center tabs show the loading screen before binding, connecting or reading their template", async t => {
  let open;
  const gate = new Promise(resolve => { open = resolve; });
  const renders = [];
  const render = async (_webview, template) => { renders.push(template); await gate; return `<html><head></head><body>${template}</body></html>`; };
  const f = await fixture({ render }); t.after(() => f.manager.dispose());
  f.manager.context.globalStorageUri = { fsPath: "/tmp" };
  const loader = /^<!doctype html>.*id="af-page-loader"/s;
  // A tab VS Code restores: the loading screen is set before the first await of the restore.
  const restored = f.panel();
  const reviving = f.manager.revive(restored, saved);
  assert.match(restored.webview.html, loader);
  // A control center tab VS Code restores, even one whose project turns out to be missing.
  const center = f.panel();
  const centerReviving = f.manager.reviveControlCenter(center, { projectRoot: "/projects/missing", controlView: "dashboard" });
  assert.match(center.webview.html, loader);
  await centerReviving;
  assert.equal(center.disposed, true);
  // A new control center screen: created with the loading screen while its template read is pending.
  const opening = f.manager.controlCenterWindows().open(root, undefined, "dashboard");
  for (let index = 0; index < 50 && !renders.includes("control-center.html"); index++) await new Promise(resolve => setImmediate(resolve));
  const created = f.created.at(-1);
  assert.ok(created && renders.includes("control-center.html"), "The control center template read started");
  assert.match(created.webview.html, loader, "Still the loading screen while the template is read");
  for (let index = 0; index < 50 && !renders.includes("chat.html"); index++) await new Promise(resolve => setImmediate(resolve));
  assert.match(restored.webview.html, loader, "The restored chat waits for its template under the loading screen");
  open();
  await Promise.all([reviving, opening]);
  assert.equal(restored.webview.html, "<html><head></head><body>chat.html</body></html>");
  assert.equal(created.webview.html, "<html><head></head><body>control-center.html</body></html>");
});

test("the control screen registers query navigation immediately and targets the exact live chat", async t => {
  const f = await fixture(); t.after(() => f.manager.dispose());
  f.manager.context.globalStorageUri = { fsPath: '/tmp' };
  const panel = f.panel(), messages = [];
  panel.webview.postMessage = async message => { messages.push(message); return true; };
  const managed = { panel, state: { ...saved }, composerReady: true, subscriptions: [] };
  f.manager.panels.set(saved.panelId, managed);
  const centers = f.manager.controlCenterWindows();
  const request = { type: 'requests.reveal', chatId: saved.panelId, messageId: 'q1', runIds: ['old-run'] };
  assert.ok(centers.flowHost.requestBridge, 'Navigation works before any chat-side requests.request message');
  assert.equal(await centers.flowHost.requestBridge.reveal(root, request), true);
  assert.deepEqual(messages.at(-1), request);
  assert.deepEqual(panel.reveals.at(-1), [undefined, false]);
  assert.equal(await centers.flowHost.requestBridge.reveal('/projects/B', request), false);
  await f.manager.centers.requestTracking(managed, { type: 'requests.reveal.result', chatId: 'wrong-chat', messageId: 'q1', found: false });
  assert.equal(f.notices.length, 0, 'A foreign chat cannot report failure for this navigation');
  await f.manager.centers.requestTracking(managed, { type: 'requests.reveal.result', chatId: saved.panelId, messageId: 'q1', found: false });
  assert.equal(f.notices.length, 1, 'Cleared original messages produce a native toast');
  assert.equal(managed.requestReveal, undefined);
  await f.manager.centers.requestTracking(managed, { type: 'requests.reveal.result', chatId: saved.panelId, messageId: 'q1', found: false });
  assert.equal(f.notices.length, 1, 'A repeated response produces no duplicate toast');
});

test("query navigation reopens a saved chat and waits for history; deleted chats are never recreated", async t => {
  const f = await fixture(); t.after(() => f.manager.dispose());
  const request = { type: 'requests.reveal', chatId: saved.panelId, messageId: 'q1', runIds: ['old-run'] };
  assert.equal(await f.manager.centers.revealTrackedRequest(root, request), true);
  assert.equal(f.created.length, 1);
  assert.deepEqual(f.live()[0].requestReveal, request, 'The request is retained until initialization restores the timeline');
  assert.notEqual(f.live()[0].composerReady, true);
  const deleted = await fixture(); t.after(() => deleted.manager.dispose());
  deleted.manager.deletedPanels.add(saved.panelId);
  assert.equal(await deleted.manager.centers.revealTrackedRequest(root, request), false);
  assert.equal(deleted.created.length, 0);
  assert.equal(await f.manager.centers.revealTrackedRequest(root, { ...request, chatId: 'missing-chat' }), false);
});

test("closed chats publish their role through the saved project binding without reviving a tab", async () => {
  const f = await fixture(), calls = [];
  await f.workspaceState.update('agentFactory.panel.project.chat-one', root);
  f.manager.centers.current = { renameFlowChat(...args) { calls.push(args); }, flowRecords: () => [] };
  f.manager.conductors.renameFlowChat({ ...saved, projectRoot: undefined });
  assert.deepEqual(calls[0], [root, saved.panelId, saved.title, 'soloist']);
  await f.workspaceState.update('agentFactory.mainChat.conductorChats', { [root]: saved.panelId });
  f.manager.conductors.renameFlowChat({ ...saved, projectRoot: undefined, taskMode: 'direct' });
  assert.deepEqual(calls[1], [root, saved.panelId, saved.title, 'conductor'], 'Direct execution does not make the designated conductor a soloist');
  f.manager.conductors.renameFlowChat({ ...saved, projectRoot: root, role: 'work', title: 'Work agent · work-x' });
  assert.deepEqual(calls[2], [root, saved.panelId, 'Work agent · work-x', 'performer'], 'A saved Work agent chat is marked as a performer, not a conductor');
  assert.equal(f.created.length, 0);
});

test("startup leaves a restored but not yet revived chat tab to VS Code instead of opening it again", async () => {
  const f = await fixture({ tabs: [{ label: "Main Agent", input: { viewType: "mainThreadWebview-agentFactory.mainChat" } }] });
  await f.manager.openStartup();
  assert.equal(f.created.length, 0, "startup must not create a second tab for the restored chat");

  // Revival happens when the Human shows the restored tab.
  const restored = f.panel();
  await f.manager.revive(restored, saved);
  assert.equal(restored.disposed, false);
  assert.equal(restored.title, "단독자");
  assert.equal((await f.manager.sidebarAgents())[0].state.title, "단독자");
  assert.deepEqual(f.live().map(managed => managed.panel), [restored]);
});

test("inline work conversations reuse the exact owner and require its compose capability plus explicit registration", async () => {
  const f = await fixture();
  const board = f.panel(), owner = f.panel(), calls = [], replies = [];
  board.webview.html = '<script nonce="owner-nonce"></script>';
  board.webview.postMessage = async message => { replies.push(message); return true; };
  const managed = { panel: owner, state: { ...saved }, subscriptions: [] };
  f.manager.panels.set(saved.panelId, managed);
  f.manager.dispatchMessage = async (target, message) => { calls.push({ target, message }); };
  await f.manager.centers.workChatMessage(root, board, { type: "work.chat.open", requestId: "read", agentId: saved.agentId, runId: "attempt-a" });
  assert.equal(replies.at(-1).canWrite, true); assert.equal(replies.at(-1).writable, false);
  assert.equal(f.created.length, 0, "No native editor is created");
  const send = message => f.manager.centers.workChatMessage(root, board, { type: "work.chat.message", chatId: saved.panelId, message });
  await send({ type: "client.ready" });
  await send({ type: "chat.send", id: "send-read", text: "read-only message", attachments: [], execution: { fast: false, goal: false } });
  assert.equal(calls.length, 1); assert.equal(calls[0].target, managed);
  await f.manager.centers.workChatMessage(root, board, { type: "work.chat.open", requestId: "write", agentId: saved.agentId, runId: "attempt-a", writable: true });
  await send({ type: "chat.send", id: "send-write", text: "explicit message", attachments: [], execution: { fast: false, goal: false } });
  assert.equal(calls.at(-1).message.text, "explicit message");
  assert.equal(calls.at(-1).target, managed);
  managed.state = { ...saved, role: "work", capturedRun: { agentId: saved.agentId, runId: "attempt-a" } };
  await f.manager.centers.workChatMessage(root, board, { type: "work.chat.open", requestId: "performer", agentId: saved.agentId, runId: "attempt-a", writable: true });
  assert.equal(replies.at(-1).canWrite, false); assert.equal(replies.at(-1).writable, false);
  await send({ type: "chat.send", id: "performer-write", text: "unavailable composer", attachments: [], execution: { fast: false, goal: false } });
  assert.equal(calls.length, 2, "A requested writable view cannot enable a read-only performer");
  await send({ type: "work.chat.open", requestId: "nested", agentId: saved.agentId, writable: true });
  await f.manager.centers.workChatMessage("/another-project", board, { type: "work.chat.message", chatId: saved.panelId, message: { type: "chat.send", id: "send-cross", text: "wrong project", attachments: [], execution: { fast: false, goal: false } } });
  assert.equal(calls.length, 2, "Nested and cross-project dispatches are rejected");
  board.dispose();
  assert.equal(f.manager.centers.workChatPeers.has(board), false);
  assert.equal(managed.disposed, undefined, "Closing the view does not cancel its session owner");
});

test("startup still opens the last chat when the layout holds no unrevived chat tab", async () => {
  const f = await fixture({ tabs: [{ label: "README.md", input: { uri: { fsPath: "/projects/A/README.md" } } },
    { label: "Archify", input: { viewType: "agentFactory.archify" } }] });
  await f.manager.openStartup();
  assert.equal(f.created.length, 1);
  assert.deepEqual(f.live().map(managed => managed.state.panelId), [saved.panelId]);
});

test("startup preserves an existing layout even when the startup preference is new chat", async () => {
  const tab = { label: "Main Agent", isActive: false, input: { viewType: "mainThreadWebview-agentFactory.mainChat" } };
  const f = await fixture({ tabs: [tab] });
  await f.manager.context.globalState.update("agentFactory.general.v1", { startup: "new" });
  await f.manager.openStartup();
  assert.equal(f.created.length, 0);
  assert.deepEqual(f.group.tabs, [tab]);
});

test("startup leaves a revived background chat in place without selecting it", async () => {
  const f = await fixture();
  const restored = f.panel();
  restored.viewColumn = 2;
  await f.manager.revive(restored, saved);
  await f.manager.openStartup();
  assert.equal(f.created.length, 0);
  assert.deepEqual(restored.reveals, []);
  assert.equal(restored.viewColumn, 2);
});

for (const viewType of ["agentFactory.controlCenter", "mainThreadWebview-agentFactory.controlCenter"]) {
  test(`startup leaves restored control-center tabs alone (${viewType})`, async () => {
    const f = await fixture({ tabs: [{ label: "Documents", input: { viewType } }] });
    await f.manager.openStartup();
    assert.equal(f.created.length, 0, "a previously closed chat must not appear over the restored screen");
    assert.equal(f.group.tabs.length, 1);
  });
}

test("closing the last chat stays closed across restart; an explicit reopen clears that choice", async () => {
  const before = await fixture();
  await before.manager.openStartup();
  before.created[0].dispose();
  const after = await fixture({ existingState: before.workspaceState });
  await after.manager.openStartup();
  assert.equal(after.created.length, 0);
  assert.equal(after.workspaceState.get("agentFactory.sidebar.agents")[0].panelId, saved.panelId, "closing keeps the conversation");
  await after.manager.openSidebarAgent(saved);
  assert.equal(after.created.length, 1);
  after.manager.dispose();
  const reopened = await fixture({ existingState: after.workspaceState });
  await reopened.manager.openStartup();
  assert.equal(reopened.created.length, 1, "host disposal must not count as a user closing the tab");
});

test("closing a stale duplicate does not suppress startup restoration of its owner", async () => {
  const f = await fixture();
  const stale = f.panel(), owner = f.panel();
  await f.manager.revive(stale, saved);
  f.manager.panels.delete(saved.panelId);
  await f.manager.revive(owner, saved);
  stale.dispose();
  f.manager.dispose();
  const after = await fixture({ existingState: f.workspaceState });
  await after.manager.openStartup();
  assert.equal(after.created.length, 1);
});

test("a restored tab and the startup tab racing for the same chat leave one bound tab", async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const f = await fixture({ connect: async () => { await gate; return { available: true, client: { async listSessions() { return [{ agentId: saved.agentId }]; } } }; } });
  const restored = f.panel();
  // Revival passes its duplicate check, then waits on the runtime while startup binds the same chat.
  const reviving = f.manager.revive(restored, saved);
  await f.manager.openStartup();
  assert.equal(f.created.length, 1);
  const opened = f.created[0];
  release();
  await reviving;

  assert.equal(restored.disposed, true, "the later duplicate tab is closed");
  assert.equal(opened.reveals.length, 0, "passive restoration must not select or move the bound tab");
  assert.deepEqual(f.live().map(managed => managed.panel), [opened]);
  assert.equal(f.manager.panels.get(saved.panelId)?.panel, opened, "closing the duplicate keeps the bound tab registered");
});

test("closing a stale duplicate never unregisters the tab that owns the chat", async () => {
  const f = await fixture();
  const owner = f.panel(), stale = f.panel();
  // Before this fix a second bind overwrote the registration and left the first tab live but untracked.
  await f.manager.revive(stale, saved);
  f.manager.panels.delete(saved.panelId);
  await f.manager.revive(owner, saved);
  stale.dispose();
  assert.equal(f.manager.panels.get(saved.panelId)?.panel, owner);
});

// One tab per chat (Human report 2026-10-18): after a restart the bridge and the background resume opened the chat
// again while VS Code still held its restored tab, leaving two "디버그센터" tabs.
const restoredTab = (isActive) => ({ label: "Main Agent", isActive, input: { viewType: "mainThreadWebview-agentFactory.mainChat" } });

test("background recovery revives the original chat and retains its order and selected neighbor", async () => {
  const stale = restoredTab(false);
  const before = { label: "before.txt", input: {}, isActive: true }, after = { label: "after.txt", input: {} };
  const f = await fixture({ tabs: [before, stale, after] });
  await f.manager.openSidebarAgent(saved, true);
  assert.deepEqual(f.closed, []);
  assert.equal(f.created.length, 0);
  assert.deepEqual(f.group.tabs, [before, stale, after]);
  assert.equal(before.isActive, true);
  assert.equal(stale.isActive, false);
  assert.deepEqual(f.live().map(managed => managed.panel), [stale.panel]);
});

test("concurrent sidebar opens create only one chat", async () => {
  const f = await fixture();
  await Promise.all(Array.from({ length: 5 }, () => f.manager.openSidebarAgent(saved)));
  assert.equal(f.created.length, 1);
  assert.equal(f.live().length, 1);
});

test("same-title restored chats are identified by their saved identity without replacements", async () => {
  const twin = { ...saved, panelId: "chat-two", agentId: "main-two" };
  const first = { ...restoredTab(false), state: saved }, second = { ...restoredTab(false), state: twin };
  const f = await fixture({ tabs: [first, second], saved: [saved, twin] });
  await f.manager.openSidebarAgent(twin, true);
  assert.equal(f.created.length, 0);
  assert.deepEqual(f.closed, []);
  assert.deepEqual(f.group.tabs, [first, second]);
  assert.equal(f.manager.panels.get(twin.panelId)?.panel, second.panel);
  assert.equal(f.manager.panels.get(saved.panelId)?.panel, first.panel);
});

for (const background of [false, true]) {
  test(`same-title recovery waits for the selected serializer despite stale panel activation (background=${background})`, { timeout: 3000 }, async t => {
    const firstState = { ...saved, title: "단독자" };
    const secondState = { ...firstState, panelId: "chat-two", agentId: "main-two" };
    const first = { ...restoredTab(true), label: firstState.title }, second = { ...restoredTab(false), label: secondState.title };
    const f = await fixture({ tabs: [first, second], saved: [firstState, secondState] });
    t.after(() => f.manager.dispose());
    // Unlike Tab.isActive, WebviewPanel.active is delivered in a separate native notification.
    const owner = f.panel(); owner.active = true;
    await f.manager.revive(owner, firstState);
    let selected;
    const selection = new Promise(resolve => { selected = resolve; });
    f.vscode.commands.executeCommand = async (command, index) => {
      if (command === "setContext") return;
      assert.equal(command, "workbench.action.openEditorAtIndex");
      for (const tab of f.group.tabs) tab.isActive = tab === f.group.tabs[index];
      owner.changeViewState(); // An older activation must not rebind owner to second.
      selected();
    };
    let finished = false;
    const opening = f.manager.openSidebarAgent(secondState, background).then(() => { finished = true; });
    await selection;
    // Returning from the editor command is not evidence that its serializer has completed.
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(finished, false);
    assert.equal(f.created.length, 0);
    owner.active = false;
    const original = f.panel(); original.active = true;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    f.manager.connectRuntime = async () => { await gate; return { available: false }; };
    const reviving = f.manager.revive(original, secondState);
    try {
      await new Promise(resolve => setTimeout(resolve, 150));
      assert.equal(finished, false, "serializer entry alone does not make the panel ready");
      assert.equal(f.created.length, 0);
    } finally { release(); }
    await Promise.all([reviving, opening]);
    assert.equal(original.disposed, false);
    assert.equal(f.created.length, 0);
    assert.equal(f.manager.panels.get(secondState.panelId)?.panel, original);
    assert.deepEqual(f.group.tabs, [first, second]);
    assert.equal(first.isActive, background);
    assert.deepEqual(f.closed, []);
  });
}

test("opening a chat whose restored tab is shown waits for VS Code to revive it and adds no tab", async () => {
  const shown = restoredTab(true);
  const f = await fixture({ tabs: [shown] });
  const restored = f.panel();
  setTimeout(() => { void f.manager.revive(restored, saved); }, 300);
  await f.manager.openSidebarAgent(saved);
  assert.equal(f.created.length, 0);
  assert.deepEqual(f.closed, []);
  assert.deepEqual(f.live().map(managed => managed.panel), [restored]);
  assert.equal(restored.reveals.length, 1, "an explicit open brings the revived tab forward");
});

test("a revived chat closes its other hidden restored copies, but never a tab another chat may own", async () => {
  const shown = restoredTab(true), hidden = restoredTab(false);
  const f = await fixture({ tabs: [shown, hidden] });
  const restored = f.panel();
  restored.active = true;
  await f.manager.revive(restored, saved);
  assert.deepEqual(f.closed, [hidden], "the stale copy goes; the shown tab is the revived one");

  const twin = { ...saved, panelId: "chat-two", agentId: "main-two" };
  const ambiguous = await fixture({ tabs: [restoredTab(true), restoredTab(false)], saved: [saved, twin] });
  const own = ambiguous.panel();
  own.active = true;
  await ambiguous.manager.revive(own, saved);
  assert.deepEqual(ambiguous.closed, [], "two saved chats share the title: nothing is closed");
});

// Project conductor is explicit ON/OFF; + always adds a soloist (Human request 2026-10-20).
test("new projects start OFF and concurrent + requests create independent soloists", async () => {
  const f = await fixture({ saved: [] });
  assert.equal(f.manager.conductorEnabled(), false);
  await Promise.all([f.manager.openDraft(), f.manager.openDraft(), f.manager.openDraft()]);
  assert.equal(f.created.length, 3);
  assert.equal(new Set(f.live().map(m => m.state.panelId)).size, 3);
  assert.ok(f.live().every(m => !f.manager.isConductorChat(m.state)));
  assert.equal(f.manager.conductorEnabled(), false);
  assert.equal(f.workspaceState.get("agentFactory.mainChat.conductorChats"), undefined);
});

test("ON opens one conductor; OFF preserves it and ON restores its conversation", async () => {
  const f = await fixture({ saved: [] });
  await Promise.all([f.manager.setConductorEnabled(true), f.manager.setConductorEnabled(true), f.manager.setConductorEnabled(true)]);
  assert.equal(f.created.length, 1);
  const original = f.live()[0];
  assert.equal(original.state.title, "지휘자");
  assert.equal(f.manager.isConductorChat(original.state), true);
  const state = { ...original.state, agentId: "main-existing", conversationId: "conversation-kept" };
  original.state = state;
  await f.manager.rememberAgent(state);
  await f.manager.setConductorEnabled(false);
  assert.equal(f.manager.conductorEnabled(), false);
  assert.equal(f.live().length, 0);
  assert.equal(f.workspaceState.get("agentFactory.sidebar.agents")[0].conversationId, "conversation-kept");
  assert.equal((await f.manager.sidebarAgents()).length, 0);
  const restored = f.panel();
  await f.manager.revive(restored, state);
  assert.equal(restored.disposed, true, "layout restoration respects OFF");
  await f.manager.openStartup();
  await f.manager.openSidebarAgent(state);
  assert.equal(f.live().length, 0);
  await f.manager.setConductorEnabled(true);
  assert.equal(f.created.length, 2);
  const reopened = f.live()[0];
  assert.equal(reopened.state.panelId, state.panelId);
  assert.equal(reopened.state.agentId, state.agentId);
  assert.equal(reopened.state.conversationId, state.conversationId);
  assert.equal((await f.manager.sidebarAgents()).length, 1);
  await f.manager.openDraft();
  assert.equal(f.live().length, 2);
  assert.equal(f.live().filter(m => f.manager.isConductorChat(m.state)).length, 1);
});

test("soloists keep their names and history when the conductor is enabled", async () => {
  const other = { ...saved, panelId: "chat-two", agentId: "main-two", title: "수행자테스트" };
  const f = await fixture({ saved: [saved, other] });
  await f.manager.openSidebarAgent(saved);
  assert.equal(f.live()[0].state.title, "단독자");
  await f.manager.setConductorEnabled(true);
  assert.equal(f.live().filter(m => f.manager.isConductorChat(m.state)).length, 1);
  assert.notEqual(f.live().find(m => f.manager.isConductorChat(m.state)).state.panelId, saved.panelId);
  assert.equal(f.workspaceState.get("agentFactory.sidebar.agents").find(s => s.panelId === other.panelId).title, other.title);
  assert.equal(f.workspaceState.get("agentFactory.sidebar.agents").length, 3);
});

test("existing designated conductors retain their identity, fixed name and initialization mode", async () => {
  const f = await fixture();
  await f.workspaceState.update("agentFactory.mainChat.conductorChats", { [root]: saved.panelId });
  assert.equal(f.manager.conductorEnabled(), true);
  const restored = f.panel(), posted = [];
  restored.webview.postMessage = async message => { posted.push(message); return true; };
  await f.manager.revive(restored, saved);
  const m = f.live()[0];
  assert.equal(m.state.title, "지휘자");
  await f.manager.views.initialize(m, []);
  assert.equal(posted.find(message => message.type === "host.initialize")?.conductorChat, true);
  await f.manager.openDraft();
  const solo = f.live().find(m => !f.manager.isConductorChat(m.state));
  const soloMessages = [];
  solo.panel.webview.postMessage = async message => { soloMessages.push(message); return true; };
  await f.manager.views.initialize(solo, []);
  assert.equal(soloMessages.find(message => message.type === "host.initialize")?.conductorChat, false);
  f.manager.dispose();
});

test("the conductor cannot be renamed and no other chat can take its name", async () => {
  const f = await fixture({ saved: [] });
  const notices = [];
  let prompted = 0;
  f.vscode.window.showInformationMessage = async text => { notices.push(text); };
  f.vscode.window.showInputBox = async options => { prompted++; return options.validateInput?.("지휘자") ?? "새 이름"; };
  await f.manager.setConductorEnabled(true);
  const conductor = f.live()[0];
  conductor.panel.active = true;
  await f.manager.renameActive();
  assert.equal(prompted, 0);
  await f.manager.renameSidebarAgent(conductor.state, "다른 이름");
  assert.equal(conductor.panel.title, "지휘자");
  assert.equal(notices.length, 2);
  const other = { ...saved, panelId: "chat-other", agentId: "main-other", title: "작업 채팅" };
  await f.manager.openSidebarAgent(other);
  const solo = f.live().find(m => m.state.panelId === other.panelId);
  await f.manager.renameSidebarAgent(solo.state, "지휘자");
  assert.equal(solo.panel.title, "작업 채팅");
});

test("project switches are independent and rapid toggles keep the requested final state", async () => {
  const f = await fixture({ saved: [] });
  await f.manager.setConductorEnabled(true);
  const a = f.live()[0].state.panelId;
  assert.equal(f.manager.conductorEnabled("/projects/B"), false);
  await f.manager.setConductorEnabled(true, "/projects/B");
  assert.equal(f.live().filter(m => f.manager.isConductorChat(m.state)).length, 2);
  await Promise.all([f.manager.toggleConductor(), f.manager.toggleConductor(), f.manager.toggleConductor()]);
  assert.equal(f.manager.conductorEnabled(root), false);
  assert.equal(f.manager.conductorEnabled("/projects/B"), true);
  assert.ok(f.live().every(m => m.state.panelId !== a));
  await f.manager.setConductorEnabled(true);
  assert.equal(f.live().find(m => m.state.projectRoot === root).state.panelId, a);
});

test("deleting a conductor never promotes an older soloist; ON creates its replacement", async () => {
  const f = await fixture();
  await f.manager.setConductorEnabled(true);
  const old = f.live().find(m => f.manager.isConductorChat(m.state));
  await f.workspaceState.update("agentFactory.mainChat.deletedPanels", [old.state.panelId]);
  old.panel.dispose();
  await f.manager.openDraft();
  assert.ok(f.live().every(m => !f.manager.isConductorChat(m.state)));
  await f.manager.setConductorEnabled(true);
  const replacement = f.live().find(m => f.manager.isConductorChat(m.state));
  assert.notEqual(replacement.state.panelId, old.state.panelId);
  assert.notEqual(replacement.state.panelId, saved.panelId);
});


test("OFF persists across host restart and ON restores the original chat", async () => {
  const before = await fixture({ saved: [] });
  await before.manager.setConductorEnabled(true);
  const state = before.live()[0].state;
  await before.manager.setConductorEnabled(false);
  before.manager.dispose();
  const after = await fixture({ existingState: before.workspaceState });
  assert.equal(after.manager.conductorEnabled(), false);
  await after.manager.openStartup();
  assert.equal(after.created.length, 0, "startup cannot reopen the saved OFF conductor");
  await after.manager.setConductorEnabled(true);
  assert.equal(after.live()[0].state.panelId, state.panelId);
  assert.equal(after.live()[0].state.title, "지휘자");
  after.manager.dispose();
});

test("an opening failure restores OFF and a later ON retries successfully", async () => {
  const f = await fixture({ saved: [] });
  const create = f.vscode.window.createWebviewPanel;
  f.vscode.window.createWebviewPanel = () => { throw new Error("fixture open failure"); };
  await assert.rejects(f.manager.setConductorEnabled(true), /fixture open failure/);
  assert.equal(f.manager.conductorEnabled(), false);
  f.vscode.window.createWebviewPanel = create;
  await f.manager.setConductorEnabled(true);
  assert.equal(f.live().length, 1);
  assert.equal(f.live()[0].state.title, "지휘자");
  f.manager.dispose();
});

test("screen masking metadata survives a new panel and marks history without changing originals", async () => {
  const first = await fixture();
  const panel = first.panel(), managed = { state: { ...saved }, panel };
  first.manager.panels.set(saved.panelId, managed);
  const outbound = [];
  panel.webview.postMessage = async message => { outbound.push(message); return true; };
  await Promise.all(['secure-demo', 'another-secure-demo'].map(id => first.manager.sessions.rememberSecureInput(managed, id)));
  await first.manager.post(panel, { type: 'chat.started', id: 'secure-demo', text: 'DEMO_ORIGINAL_ONLY', attachments: [],
    submission: { taskMode: 'direct', businessMode: 'normal', goal: false, runId: 'run-screen-demo' } });
  assert.equal(outbound.at(-1).secureInput, true);
  assert.equal(outbound.at(-1).text, 'DEMO_ORIGINAL_ONLY');
  const reopened = await fixture({ existingState: first.workspaceState });
  const next = { state: { ...saved, panelId: 'different-panel' }, panel: reopened.panel() };
  reopened.manager.panels.set(next.state.panelId, next);
  const restored = [];
  next.panel.webview.postMessage = async message => { restored.push(message); return true; };
  await reopened.manager.post(next.panel, { type: 'host.initialize', panelId: next.state.panelId, title: 'demo', role: 'main', runtimeAvailable: false });
  assert.ok(restored.at(-1).secureMessageIds.includes('secure-demo'));
  assert.ok(restored.at(-1).secureMessageIds.includes('another-secure-demo'), 'concurrent metadata writes are retained');
  const history = { messages: [
    { type: 'user', id: 'history-user-run-screen-demo', runId: 'run-screen-demo', text: 'DEMO_ORIGINAL_ONLY' },
    { type: 'user', id: 'history-public', runId: 'run-public', text: 'public demo' }
  ] };
  for (const type of ['conversation.history', 'conversation.read.result']) {
    await reopened.manager.post(next.panel, { type, agentId: saved.agentId, requestId: 'read-demo', history });
    const messages = restored.at(-1).history.messages;
    assert.equal(messages[0].secureInput, true);
    assert.equal(messages[0].text, 'DEMO_ORIGINAL_ONLY');
    assert.equal(messages[1].secureInput, undefined);
  }
  assert.equal(history.messages[0].secureInput, undefined, 'presentation does not mutate runtime history');
});

test("sandbox UI reset clears only deleted sandbox chats and prevents their restoration", async () => {
  const sandbox = extensionRoot.replace(/\/extension$/, "/sandbox");
  const old = { ...saved, panelId: "sandbox-chat", projectRoot: sandbox };
  const f = await fixture({ development: true, saved: [old, saved], connect: async () => ({ available: true, client: { listSessions: async () => [] } }) });
  f.vscode.workspace.workspaceFolders = [{ uri: { fsPath: sandbox } }];
  const resets = [], opened = [];
  f.manager.controlCenterWindows = () => ({ async resetObservations(project) { resets.push(project); return 6; } });
  f.manager.createDraftChat = async (project, conductor, column) => { assert.equal(conductor, true); assert.equal(column, 1); opened.push(project); };
  const result = await f.manager.debugHost().resetSandboxView("message:reset");
  assert.equal(result.clearedChats, 1);
  assert.equal(result.clearedFlows, 6);
  assert.deepEqual(resets, [sandbox]);
  assert.deepEqual(opened, [sandbox]);
  assert.deepEqual(f.workspaceState.get("agentFactory.sidebar.agents").map(state => state.panelId), [saved.panelId]);
  assert.ok(f.workspaceState.get("agentFactory.mainChat.deletedPanels").includes(old.panelId));
  assert.equal(f.manager.removedChat(old), true);
  assert.equal(f.manager.removedChat(saved), false);
});

test("sandbox UI reset rejects production hosts, other workspaces, absent authorization and surviving sessions", async () => {
  const sandbox = extensionRoot.replace(/\/extension$/, "/sandbox");
  for (const variant of ["production", "workspace", "authority", "sessions"]) {
    const f = await fixture({ development: variant !== "production", connect: async () => ({ available: true,
      client: { listSessions: async () => variant === "sessions" ? [{ agentId: "main-live" }] : [] } }) });
    if (variant !== "workspace") f.vscode.workspace.workspaceFolders = [{ uri: { fsPath: sandbox } }];
    await assert.rejects(f.manager.debugHost().resetSandboxView(variant === "authority" ? "" : "message:reset"), /Sandbox view reset|Delete the sandbox runtime/);
    assert.equal(f.workspaceState.get("agentFactory.sidebar.agents").length, 1);
    assert.equal(f.created.length, 0);
  }
});

// Human 2026-12-06 (b74a0a48): a chat whose session directory was removed showed session.json, "agent was not found"
// (history and active run), worktree and .dispatch.lock failures together on every open. The runtime's `agent_not_found`
// releases the chat once; a busy, unreadable or unreachable runtime keeps it bound.
function missingSessionClient({ capabilitiesError, resetError } = {}) {
  const calls = [];
  const missing = () => Object.assign(new Error(`agent was not found: ${saved.agentId}`), { code: "agent_not_found" });
  const client = {
    calls,
    async capabilities(agentId) {
      calls.push(["capabilities", agentId]);
      if (agentId === saved.agentId && capabilitiesError) throw capabilitiesError();
      return { submit: { worktrees: true }, send: {} };
    },
    // Opened as the conductor chat or for a queued message, the chat is not checked against this list (12-02~12-05 logs).
    async listSessions() { return [{ agentId: saved.agentId }]; },
    async history(agentId) { calls.push(["history", agentId]); if (capabilitiesError) throw capabilitiesError(); return { messages: [], conversationId: "conversation-current" }; },
    async activeRun(agentId) { calls.push(["activeRun", agentId]); if (capabilitiesError) throw capabilitiesError(); return undefined; },
    async worktree(agentId, action) { calls.push(["worktree", agentId, action]); if (capabilitiesError) throw capabilitiesError(); return { branch: "main" }; },
    async resetConversation(agentId) { calls.push(["reset", agentId]); if (resetError) throw resetError(); return { conversationId: "conversation-reset", startedAt: "now" }; }
  };
  return { client, missing };
}

async function openMissingSession(client) {
  const f = await fixture({ saved: [saved], connect: async () => ({ available: true, client }) });
  const restored = f.panel(), posted = [];
  restored.webview.postMessage = async message => { posted.push(message); return true; };
  await f.manager.revive(restored, { ...saved, conversationId: "conversation-current" });
  const m = f.live()[0];
  m.runtimeClient = client;
  return { f, m, posted };
}

const failures = posted => posted.filter(message => message.type === "host.notice" && message.level === "error").map(message => message.text);

test("a chat whose session was removed is released once instead of failing in every restore step", async t => {
  const probe = missingSessionClient();
  const { client } = missingSessionClient({ capabilitiesError: probe.missing });
  const { f, m, posted } = await openMissingSession(client); t.after(() => { m.controller?.dispose(); m.disposed = true; f.manager.dispose(); });
  const title = m.state.title;
  await f.manager.views.initialize(m, []);
  assert.equal(m.state.agentId, undefined);
  assert.equal(m.state.conversationId, undefined);
  assert.equal(m.state.panelId, saved.panelId);
  assert.equal(m.state.title, title);
  // No history, active-run or worktree call reaches the missing session, and no step reports it as an error.
  assert.deepEqual(client.calls.filter(call => call[1] === saved.agentId), [["capabilities", saved.agentId]]);
  assert.deepEqual(failures(posted), []);
  assert.deepEqual(posted.filter(message => message.type === "session.detached").map(message => message.agentId), [saved.agentId]);
  const notices = posted.filter(message => message.type === "host.notice");
  assert.equal(notices.length, 1);
  assert.equal(notices[0].level, "warning");
  assert.match(notices[0].text, new RegExp(saved.agentId));
  // The detach comes before host.initialize, so the view keeps its timeline (no boundary change) and is told no session.
  const order = posted.map(message => message.type);
  assert.ok(order.indexOf("session.detached") < order.indexOf("host.initialize"));
  assert.equal(posted.find(message => message.type === "host.initialize").agentId, undefined);
  // The saved chat keeps its panel and title; only the binding to the missing session is dropped.
  const entry = f.workspaceState.get("agentFactory.sidebar.agents").find(state => state.panelId === saved.panelId);
  assert.equal(entry.title, title);
  assert.equal(entry.agentId, undefined);
  // Clearing it afterwards starts a new conversation without asking the runtime about the missing session.
  await f.manager.sessions.clearConversation(m);
  assert.equal(client.calls.some(call => call[0] === "reset"), false);
  assert.equal(posted.filter(message => message.type === "conversation.cleared").length, 1);
  assert.deepEqual(failures(posted), []);
});

test("a busy, unreadable or unreachable session keeps the chat bound and reports its own failure", async t => {
  for (const code of ["lock_busy", "file_not_found", "runtime_path_unsafe", undefined]) {
    const error = () => Object.assign(new Error(`transient ${code}`), code ? { code } : {});
    const { client } = missingSessionClient({ capabilitiesError: error });
    const { f, m, posted } = await openMissingSession(client); t.after(() => { m.controller?.dispose(); m.disposed = true; f.manager.dispose(); });
    await f.manager.views.initialize(m, []);
    assert.equal(m.state.agentId, saved.agentId, String(code));
    assert.equal(posted.some(message => message.type === "session.detached"), false, String(code));
    assert.ok(failures(posted).some(text => text.includes(`transient ${code}`)), String(code));
  }
});

test("a restored chat whose session exists keeps its binding and restores its history", async t => {
  const { client } = missingSessionClient();
  const { f, m, posted } = await openMissingSession(client); t.after(() => { m.controller?.dispose(); m.disposed = true; f.manager.dispose(); });
  await f.manager.views.initialize(m, []);
  assert.equal(m.state.agentId, saved.agentId);
  assert.ok(client.calls.some(call => call[0] === "history" && call[1] === saved.agentId));
  assert.equal(posted.some(message => message.type === "session.detached"), false);
  assert.equal(posted.find(message => message.type === "host.initialize").agentId, saved.agentId);
});

test("a session removed while its chat is open is released when the chat is cleared", async t => {
  const probe = missingSessionClient();
  const { client } = missingSessionClient({ resetError: probe.missing });
  const { f, m, posted } = await openMissingSession(client); t.after(() => { m.controller?.dispose(); m.disposed = true; f.manager.dispose(); });
  await f.manager.views.initialize(m, []);
  assert.equal(m.state.agentId, saved.agentId);
  posted.length = 0;
  await f.manager.sessions.transitionConversation(m);
  assert.equal(m.state.agentId, undefined);
  assert.deepEqual(failures(posted), []);
  assert.equal(posted.filter(message => message.type === "session.detached").length, 1);
  assert.equal(posted.filter(message => message.type === "conversation.cleared").length, 1);
});
