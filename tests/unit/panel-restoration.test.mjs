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
async function fixture({ tabs = [], connect = async () => ({ available: false }), saved: savedChats = [saved], existingState } = {}) {
  const created = [], closed = [];
  const group = { tabs, viewColumn: 1 };
  for (const tab of tabs) tab.group ??= group;
  const event = list => listener => { list.push(listener); return { dispose() {} }; };
  const panel = () => {
    const disposeListeners = [];
    const value = {
      active: false, visible: false, viewColumn: 1, title: "", reveals: [], disposed: false,
      webview: { onDidReceiveMessage: () => ({ dispose() {} }), async postMessage() { return true; } },
      onDidDispose: event(disposeListeners), onDidChangeViewState: () => ({ dispose() {} }),
      reveal(...args) { value.reveals.push(args); },
      dispose() { if (value.disposed) return; value.disposed = true; for (const listener of disposeListeners) listener(); }
    };
    return value;
  };
  const listeners = () => ({ dispose() {} });
  const vscode = {
    Disposable: class { constructor(fn) { this.fn = fn; } dispose() { this.fn?.(); } },
    RelativePattern: class { constructor(base, pattern) { this.baseUri = base; this.pattern = pattern; } },
    Uri: { file: fsPath => ({ fsPath }), joinPath: (base, ...parts) => ({ fsPath: [base.fsPath, ...parts].join("/") }) },
    ViewColumn: { Active: 1 },
    window: {
      tabGroups: { all: [group], async close(list) { closed.push(...list); group.tabs = group.tabs.filter(tab => !list.includes(tab)); return true; } },
      createWebviewPanel: (_type, _title, options) => { const value = panel(); value.options = options; created.push(value); return value; }
    },
    workspace: {
      getConfiguration: () => ({ get: (_key, fallback) => fallback }), workspaceFolders: [{ uri: { fsPath: root } }],
      createFileSystemWatcher: () => ({ onDidChange: listeners, onDidCreate: listeners, onDidDelete: listeners, dispose() {} })
    }
  };
  const module = { exports: {} };
  runInNewContext(await prepare("src/infrastructure/vscode/chat/chat-panel-manager.ts"), {
    module, exports: module.exports, Buffer, console, process, URL, setTimeout, clearTimeout, setInterval, clearInterval, structuredClone, global: { Date },
    require: name => name === "vscode" ? vscode : require(name)
  });
  const store = (map = new Map()) => ({ get: (key, fallback) => map.has(key) ? map.get(key) : fallback, async update(key, value) { map.set(key, value); } });
  const workspaceState = existingState ?? store(new Map([["agentFactory.sidebar.agents", savedChats], ["agentFactory.mainChat.lastPanel", saved.panelId]]));
  const manager = new module.exports.ChatPanelManager(
    { extensionUri: { fsPath: extensionRoot }, globalState: store(), workspaceState, subscriptions: [] },
    { localResourceRoots: [], render: async () => "<html></html>" }, () => [], connect
  );
  manager.tabIcon = () => ({ fsPath: "icon" });
  manager.webviewOptions = () => ({});
  return { manager, created, closed, group, panel, vscode, workspaceState, live: () => [...manager.panels.values()].filter(managed => !managed.disposed) };
}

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

test("opening a chat whose restored tab is hidden reopens it in that tab's place instead of adding a tab", async () => {
  const stale = restoredTab(false);
  const f = await fixture({ tabs: [stale] });
  await f.manager.openSidebarAgent(saved, true);
  assert.deepEqual(f.closed, [stale], "the unrevived copy is closed");
  assert.equal(f.created.length, 1);
  assert.deepEqual({ ...f.created[0].options }, { viewColumn: 1, preserveFocus: true }, "the chat reopens in the same group without taking focus");
  assert.deepEqual(f.live().map(managed => managed.panel), [f.created[0]]);
});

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
  await f.manager.initializeClient(m, []);
  assert.equal(posted.find(message => message.type === "host.initialize")?.conductorChat, true);
  await f.manager.openDraft();
  const solo = f.live().find(m => !f.manager.isConductorChat(m.state));
  const soloMessages = [];
  solo.panel.webview.postMessage = async message => { soloMessages.push(message); return true; };
  await f.manager.initializeClient(solo, []);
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
