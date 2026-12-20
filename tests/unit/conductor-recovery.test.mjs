import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createTypeScriptBuilder } from "../support/import-typescript.mjs";
import { pluginDesignationCommand } from "../support/plugin-designation.mjs";
import { pluginOwnerCommands } from "../support/plugin-owners.mjs";

// One conductor chat per project (Human 2026-11-25, messages 776deeaa and 14073c41): a conductor chat the durable records
// hold is reopened instead of creating another, and a later duplicate is demoted with its records kept. Since unit E8 the
// plugin records and decides the designation (`conductor_queue.py conductor-on|off|recover`, run here by the plugin's own
// module); the chat list shows it. The designation this workspace kept before (DESIGNATED, ENABLED) is imported once and
// left in place.
const require = createRequire(import.meta.url);
const extensionRoot = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const prepare = createTypeScriptBuilder({ format: "cjs", external: ["vscode"] });
const root = "/projects/A";
const FLOWS = "agentFactory.controlCenter.messageFlows";
const CHATS = "agentFactory.sidebar.agents";
const DESIGNATED = "agentFactory.mainChat.conductorChats";
const ENABLED = "agentFactory.mainChat.conductorEnabled";
const flow = (chatId, sessionNumbers, routes = []) => ({ chatId, title: "지휘자", sessionRole: "conductor", sessionNumbers, routes, outputs: [] });
// The original conductor holds A01–A06; the chat created by mistake holds A07.
const original = flow("f3803963", Object.fromEntries(["", "-c1", "-c2", "-c3", "-c4", "-c5"].map((suffix, index) => [`main-0775${suffix}`, `A0${index + 1}`])),
  [{ messageId: "old-1", producer: "chat", revision: 1, status: "completed", agentId: "main-0775-c2", observedAt: "2026-11-19T13:00:00Z" }]);
const duplicate = flow("3afb09dc", { "main-83c0": "A07" },
  [{ messageId: "new-1", producer: "chat", revision: 1, status: "failed", agentId: "main-83c0", observedAt: "2026-11-24T19:10:00Z" }]);

async function fixture({ chats = [], workspace = {}, flows = [original], sessions = Object.keys(original.sessionNumbers), runtime = { available: true }, listing = { fails: false } } = {}) {
  const created = [];
  const event = list => listener => { list.push(listener); return { dispose() {} }; };
  const panel = () => {
    const disposeListeners = [];
    const value = {
      active: false, visible: false, viewColumn: 1, title: "", reveals: [], disposed: false,
      webview: { onDidReceiveMessage: () => ({ dispose() {} }), async postMessage() { return true; } },
      onDidDispose: event(disposeListeners), onDidChangeViewState: event([]),
      reveal(...args) { value.reveals.push(args); },
      dispose() { if (value.disposed) return; value.disposed = true; for (const listener of disposeListeners) listener(); }
    };
    return value;
  };
  const listeners = () => ({ dispose() {} });
  const group = { tabs: [], viewColumn: 1, activeTab: undefined };
  const vscode = {
    ExtensionMode: { Development: 2, Production: 1 },
    Disposable: class { constructor(fn) { this.fn = fn; } dispose() { this.fn?.(); } },
    RelativePattern: class { constructor(base, pattern) { this.baseUri = base; this.pattern = pattern; } },
    Uri: { file: fsPath => ({ fsPath }), joinPath: (base, ...parts) => ({ fsPath: [base.fsPath, ...parts].join("/") }) },
    ViewColumn: { Active: 1, One: 1 },
    commands: { async executeCommand() {} },
    window: {
      showInformationMessage: () => Promise.resolve(undefined),
      tabGroups: { all: [group], activeTabGroup: group, async close() { return true; } },
      createWebviewPanel: (_type, _title, options) => { const value = panel(); value.options = options; created.push(value); return value; }
    },
    workspace: {
      getConfiguration: () => ({ get: (_key, fallback) => fallback }), workspaceFolders: [{ uri: { fsPath: root } }],
      createFileSystemWatcher: () => ({ onDidChange: listeners, onDidCreate: listeners, onDidDelete: listeners, dispose() {} })
    }
  };
  const module = { exports: {} };
  runInNewContext(await prepare("src/infrastructure/vscode/chat/panels/chat-panel-manager.ts"), {
    module, exports: module.exports, Buffer, console, process, URL, setTimeout, clearTimeout, setInterval, clearInterval, structuredClone, global: { Date },
    require: name => name === "vscode" ? vscode : require(name)
  });
  const store = map => ({ get: (key, fallback) => map.has(key) ? map.get(key) : fallback, async update(key, value) { map.set(key, value); } });
  const workspaceState = store(new Map([[CHATS, chats], ...Object.entries(workspace)]));
  const globalState = store(new Map([[FLOWS, { [root]: flows }]]));
  const calls = [];
  const plugin = pluginDesignationCommand(() => sessions);
  // The owner set (unit E9) is the plugin's record beside the designation, so a demoted chat's owners leave the count.
  const owners = pluginOwnerCommands({ shared: plugin.root });
  const client = new Proxy({ async listSessions() {
    if (listing.fails) throw Object.assign(new Error("session list unavailable"), { code: "lock_busy" });
    return sessions.map(agentId => ({ agentId, model: "claude-opus-5-5" }));
  }, queueCommand: plugin.command,
    ownerSetCommand: owners.command }, {
    get(target, name) { if (typeof name === "string" && name !== "then") calls.push(name); return target[name]; }
  });
  const manager = new module.exports.ChatPanelManager(
    { extensionUri: { fsPath: extensionRoot }, globalStorageUri: { fsPath: "/tmp" }, extensionMode: 1, globalState, workspaceState, subscriptions: [] },
    { localResourceRoots: [], render: async (_webview, _template, values) => `<html>${values?.initialRole ?? ""}</html>` }, () => [],
    async () => runtime.available ? { available: true, client } : { available: false, diagnostic: "runtime unreachable" }
  );
  manager.tabIcon = () => ({ fsPath: "icon" });
  manager.webviewOptions = () => ({});
  const dispose = manager.dispose.bind(manager);
  manager.dispose = () => { dispose(); plugin.dispose(); };
  return { manager, created, panel, workspaceState, globalState, calls, runtime, plugin, sessions, designated: () => plugin.record()?.chatId,
    live: () => [...manager.panels.values()].filter(managed => !managed.disposed) };
}

const recorded = (f, chatId) => f.globalState.get(FLOWS)[root].find(chat => chat.chatId === chatId);

for (const [name, workspace] of [
  ["the chat list and designation are empty (a new workspace identity)", {}],
  ["the designation names a chat missing from the chat list", { [DESIGNATED]: { [root]: original.chatId } }]
]) {
  test(`ON reopens the recorded conductor and creates no new chat when ${name}`, async t => {
    const f = await fixture({ workspace }); t.after(() => f.manager.dispose());
    assert.equal(f.manager.conductorEnabled(), false, "the lost designation reads as OFF, as the Human saw on 2026-11-24");
    await f.manager.toggleConductor();
    assert.equal(f.created.length, 1, "exactly one tab opens: the recorded conductor's");
    const [conductor] = f.live();
    assert.equal(conductor.state.panelId, original.chatId);
    assert.equal(conductor.state.agentId, "main-0775", "the existing primary session, with its owners A01–A06");
    assert.equal(conductor.state.title, "지휘자");
    assert.equal(f.manager.isConductorChat(conductor.state), true);
    assert.equal(f.designated(), original.chatId);
    assert.deepEqual(f.workspaceState.get(CHATS).map(chat => chat.panelId), [original.chatId], "the chat list holds it again");
    assert.equal(recorded(f, original.chatId).sessionRole, "conductor");
    assert.ok(!f.calls.some(call => /^(delete|reset|clear)/i.test(call)), `no runtime record is removed: ${f.calls}`);
  });
}

test("a recorded conductor whose runtime session no longer exists is not recovered; ON creates the project's first one", async t => {
  const f = await fixture({ sessions: [] }); t.after(() => f.manager.dispose());
  await f.manager.setConductorEnabled(true);
  assert.equal(f.live().length, 1);
  assert.notEqual(f.live()[0].state.panelId, original.chatId);
  assert.equal(f.manager.isConductorChat(f.live()[0].state), true);
});

test("with two conductor chats the earlier one is the only conductor; the later one is demoted with its records kept", async t => {
  const second = { panelId: duplicate.chatId, title: "지휘자", role: "main", projectRoot: root, agentId: "main-83c0" };
  // Any number of soloist chats may exist (Human 2026-11-25, message 75d2077c); the rule never touches them.
  const soloFlows = ["solo-1", "solo-2"].map((chatId, index) => ({ chatId, title: `단독 ${index + 1}`, sessionRole: "soloist",
    sessionNumbers: { [`main-${chatId}`]: `S00${index + 1}` }, routes: [{ messageId: `${chatId}-m`, producer: "chat", revision: 1, status: "completed",
      agentId: `main-${chatId}`, observedAt: "2026-11-20T00:00:00Z" }], outputs: [] }));
  const soloChats = soloFlows.map(chat => ({ panelId: chat.chatId, title: chat.title, role: "main", projectRoot: root, agentId: `main-${chat.chatId}` }));
  const f = await fixture({ flows: [original, ...soloFlows, duplicate], sessions: [...Object.keys(original.sessionNumbers), "main-83c0", "main-solo-1", "main-solo-2"],
    chats: [...soloChats, second],
    workspace: { [DESIGNATED]: { [root]: duplicate.chatId }, [ENABLED]: { [root]: true } } });
  t.after(() => f.manager.dispose());
  // The duplicate's tab is restored first and still opens as the conductor.
  const restored = f.panel();
  await f.manager.revive(restored, second);
  const later = f.live().find(managed => managed.state.panelId === duplicate.chatId);
  assert.equal(f.manager.isConductorChat(later.state), true);
  const centers = f.manager.controlCenterWindows();
  await centers.refreshOwners(root);
  assert.equal(centers.sessionDisplay(root).open, 7, "before the repair both chats' owners are counted");
  assert.equal(centers.sessionHidden(root, "main-83c0"), true, "the incident: A07 is hidden behind A01–A05 and routing refuses it");

  await f.manager.repairConductorChats();
  assert.equal(f.designated(), original.chatId);
  assert.equal(f.manager.isConductorChat(later.state), false);
  assert.equal(later.state.title, "지휘자 (정리됨)");
  assert.equal(restored.title, "지휘자 (정리됨)");
  assert.equal(restored.webview.html, "<html>performer</html>", "the idle demoted chat reloads as a soloist");
  const kept = f.live().find(managed => managed.state.panelId === original.chatId);
  assert.ok(kept, "the kept conductor opens in place of the demoted one");
  assert.equal(f.manager.isConductorChat(kept.state), true);
  assert.equal(f.live().filter(managed => f.manager.isConductorChat(managed.state)).length, 1);

  // Owner window and routing count only the kept conductor's owners A01–A06.
  await centers.refreshOwners(root);
  const display = centers.sessionDisplay(root);
  assert.equal(display.open, 6);
  assert.deepEqual([...display.agentIds], Object.keys(original.sessionNumbers).slice(0, 5));
  assert.equal(centers.sessionHidden(root, "main-83c0"), false, "A07 is no longer a hidden owner of a conductor chat");
  assert.equal(centers.sessionIdentities(root, duplicate.chatId).length, 0);
  // Records kept: the demoted chat's flow, its number and its message, the chat list entry and the runtime sessions.
  const demoted = recorded(f, duplicate.chatId);
  assert.equal(demoted.sessionRole, "soloist");
  assert.equal(demoted.title, "지휘자 (정리됨)");
  // It continues as an ordinary soloist chat: a soloist number, its former owner number kept as a record only.
  assert.equal(demoted.sessionNumbers["main-83c0"], "S003");
  assert.deepEqual({ ...demoted.formerConductorNumbers }, { "main-83c0": "A07" });
  assert.equal(centers.sessionIdentity(root, duplicate.chatId, "main-83c0").number, "S003");
  assert.deepEqual(demoted.routes.map(route => route.messageId), ["new-1"]);
  assert.deepEqual(recorded(f, original.chatId).routes.map(route => route.messageId), ["old-1"]);
  const list = f.workspaceState.get(CHATS);
  assert.deepEqual(list.map(chat => [chat.panelId, chat.title]).sort(), [[duplicate.chatId, "지휘자 (정리됨)"], [original.chatId, "지휘자"],
    ["solo-1", "단독 1"], ["solo-2", "단독 2"]]);
  const essentials = chat => JSON.parse(JSON.stringify({ title: chat.title, sessionRole: chat.sessionRole, sessionNumbers: chat.sessionNumbers,
    formerConductorNumbers: chat.formerConductorNumbers, routes: chat.routes.map(route => route.messageId) }));
  for (const solo of soloFlows) assert.deepEqual(essentials(recorded(f, solo.chatId)), essentials(solo), "soloist chats are unchanged");
  assert.equal(f.workspaceState.get("agentFactory.mainChat.deletedPanels"), undefined);
  assert.ok(!f.calls.some(call => /^(delete|reset|clear)/i.test(call)), `no runtime record is removed: ${f.calls}`);

  // The demoted chat's tab restored later keeps the soloist name, and a second repair changes nothing.
  restored.dispose();
  const again = f.panel();
  await f.manager.revive(again, second);
  assert.equal(again.title, "지휘자 (정리됨)");
  await f.manager.repairConductorChats();
  assert.equal(f.designated(), original.chatId);
  assert.equal(f.live().filter(managed => f.manager.isConductorChat(managed.state)).length, 1);
});

test("startup repair leaves a project with one recorded conductor unchanged", async t => {
  const chat = { panelId: original.chatId, title: "지휘자", role: "main", projectRoot: root, agentId: "main-0775" };
  const f = await fixture({ chats: [chat], workspace: { [DESIGNATED]: { [root]: original.chatId } } });
  t.after(() => f.manager.dispose());
  await f.manager.repairConductorChats();
  assert.equal(f.created.length, 0);
  assert.deepEqual(f.workspaceState.get(CHATS), [chat]);
  assert.equal(recorded(f, original.chatId).sessionRole, "conductor");
});

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test("case 1: with the runtime unreachable, ON opens the recorded conductor, never a new one, and demotes only once the runtime answers", async t => {
  const f = await fixture({ flows: [duplicate, original], runtime: { available: false } }); t.after(() => f.manager.dispose());
  await f.manager.toggleConductor();
  assert.equal(f.created.length, 1, "one tab: the recorded conductor's");
  assert.equal(f.live()[0].state.panelId, original.chatId);
  assert.equal(f.live()[0].state.agentId, "main-0775");
  assert.equal(f.manager.isConductorChat(f.live()[0].state), true);
  assert.equal(recorded(f, duplicate.chatId).sessionRole, "conductor", "no demotion on a guess while the runtime cannot confirm the sessions");
  // The runtime comes back: the deferred repair demotes the later chat without any further action.
  f.runtime.available = true;
  for (let index = 0; index < 80 && recorded(f, duplicate.chatId).sessionRole === "conductor"; index++) await wait(100);
  assert.equal(recorded(f, duplicate.chatId).sessionRole, "soloist");
  assert.equal(f.designated(), original.chatId);
  assert.equal(f.created.length, 1);
});

test("case 2: the rule holds at designation time, not only at startup; a fresh conductor never sits beside an old record", async t => {
  // A later conductor chat is the designated one and open; no startup repair runs.
  const second = { panelId: duplicate.chatId, title: "지휘자", role: "main", projectRoot: root, agentId: "main-83c0" };
  const f = await fixture({ flows: [original, duplicate], sessions: [...Object.keys(original.sessionNumbers), "main-83c0"], chats: [second],
    workspace: { [DESIGNATED]: { [root]: duplicate.chatId }, [ENABLED]: { [root]: false } } });
  t.after(() => f.manager.dispose());
  await f.manager.setConductorEnabled(true);
  assert.equal(f.designated(), original.chatId, "ON itself moves the designation to the existing conductor");
  assert.equal(recorded(f, duplicate.chatId).sessionRole, "soloist");
  assert.deepEqual(f.live().map(managed => managed.state.panelId), [original.chatId]);
  assert.equal(f.created.length, 1);
  // Draft creation asks for a conductor while one is recorded: the recorded one opens, no draft becomes a conductor.
  const before = f.created.length;
  await f.manager.createDraftChat(root, true);
  assert.equal(f.created.length, before, "no new tab");
  assert.equal(f.live().filter(managed => f.manager.isConductorChat(managed.state)).length, 1);
  // Soloist chats stay unrestricted (Human 2026-11-25, message 75d2077c).
  await Promise.all([f.manager.openDraft(), f.manager.openDraft(), f.manager.openDraft()]);
  assert.equal(f.live().filter(managed => !f.manager.isConductorChat(managed.state)).length, 3);
  assert.equal(f.live().filter(managed => f.manager.isConductorChat(managed.state)).length, 1);
});

test("case 2: a conductor created after its predecessor was deleted demotes the old record at once", async t => {
  // The old conductor's runtime session is gone (deleted); its flow record must not keep its owners counted.
  const f = await fixture({ sessions: [] }); t.after(() => f.manager.dispose());
  await f.manager.setConductorEnabled(true);
  const created = f.live()[0];
  assert.notEqual(created.state.panelId, original.chatId);
  assert.equal(f.manager.isConductorChat(created.state), true);
  assert.equal(recorded(f, original.chatId).sessionRole, "soloist", "the deleted conductor's record is demoted at designation");
  assert.equal(f.manager.controlCenterWindows().sessionDisplay(root).open, 0, "no dead owner is counted beside the new conductor");
});

test("case 3: a tab showing the conductor's session under another panel ID is the conductor, not a second one", async t => {
  const alias = { panelId: "rebuilt-list-entry", title: "main-0775", role: "main", projectRoot: root, agentId: "main-0775" };
  const f = await fixture({ chats: [alias] }); t.after(() => f.manager.dispose());
  await f.manager.openSidebarAgent(alias);
  const opened = f.live()[0];
  assert.equal(f.manager.isConductorChat(opened.state), false);
  await f.manager.setConductorEnabled(true);
  assert.equal(opened.panel.disposed, true, "the idle alias tab closes");
  const live = f.live();
  assert.equal(live.length, 1, "no second chat on the session and no new conductor");
  assert.equal(live[0].state.panelId, original.chatId);
  assert.equal(live[0].state.agentId, "main-0775", "the same runtime session");
  assert.equal(f.manager.isConductorChat(live[0].state), true);
  assert.deepEqual(f.workspaceState.get(CHATS).map(chat => chat.panelId), [original.chatId], "one chat list entry for the session");
});

test("case 3: a busy alias tab stays in front and becomes the conductor's chat once it is idle", async t => {
  const alias = { panelId: "rebuilt-list-entry", title: "main-0775", role: "main", projectRoot: root, agentId: "main-0775" };
  const f = await fixture({ chats: [alias] }); t.after(() => f.manager.dispose());
  await f.manager.openSidebarAgent(alias);
  const opened = f.live()[0];
  opened.pendingMessageIds = new Set(["working"]);
  await f.manager.setConductorEnabled(true);
  assert.equal(opened.panel.disposed, false, "work in flight is not interrupted");
  assert.equal(f.live().length, 1, "nothing new is created meanwhile");
  assert.equal(f.designated(), original.chatId);
  opened.pendingMessageIds.clear();
  for (let index = 0; index < 50 && !opened.panel.disposed; index++) await wait(100);
  assert.equal(opened.panel.disposed, true);
  assert.deepEqual(f.live().map(managed => managed.state.panelId), [original.chatId]);
  assert.equal(f.manager.isConductorChat(f.live()[0].state), true);
});

test("a conductor tab restored after the designation was lost keeps its conductor record, and ON makes it the conductor in place", async t => {
  const state = { panelId: original.chatId, title: "지휘자", role: "main", projectRoot: root, agentId: "main-0775" };
  const f = await fixture(); t.after(() => f.manager.dispose());
  const restored = f.panel();
  await f.manager.revive(restored, state);
  const managed = f.live()[0];
  assert.equal(f.manager.isConductorChat(managed.state), false, "no designation yet");
  f.manager.conductors.renameFlowChat(managed.state);
  f.manager.controlCenterWindows().recordFlow(root, original.chatId, "지휘자", { route: { messageId: "after", producer: "chat", revision: 1, status: "waiting",
    agentId: "main-0775", observedAt: "2026-11-25T00:00:00Z" } }, f.manager.conductors.recordedFlowRole(managed.state));
  assert.equal(recorded(f, original.chatId).sessionRole, "conductor", "recording never turns the conductor record into a soloist");
  await f.manager.setConductorEnabled(true);
  assert.equal(f.created.length, 0, "the restored tab itself is the conductor");
  assert.equal(f.manager.isConductorChat(managed.state), true);
  assert.equal(managed.tabRole, "conductor");
  assert.equal(restored.webview.html, "<html>conductor</html>");
});

// Characterization (refactoring phase 1, unit E8): concurrent requests to open the conductor of a project that has none
// designate one chat; neither path creates a second conductor.
test("concurrent ON requests on a fresh project open one conductor chat", async t => {
  for (const open of [f => f.manager.createDraftChat(root, true), f => f.manager.openConductor(root)]) {
    const f = await fixture({ flows: [], sessions: [] });
    t.after(() => f.manager.dispose());
    await Promise.all([open(f), open(f)]);
    const live = f.live();
    assert.equal(live.length, 1);
    assert.equal(live[0].state.title, "지휘자");
    assert.equal(f.designated(), live[0].state.panelId, "the plugin recorded that chat");
    assert.equal(f.workspaceState.get(DESIGNATED), undefined, "the workspace keeps no designation of its own");
  }
});

// Unit E8: the designation this workspace kept before (workspace state) is recorded in the plugin once, ON or OFF as it
// was. Unit 30 (사용자님 2026-12-03, message 8a5f46ba): once the plugin holds the record the old keys are removed.
test("the designation this workspace kept is imported once, OFF as it was, and its keys are then removed", async t => {
  const chat = { panelId: original.chatId, title: "지휘자", role: "main", projectRoot: root, agentId: "main-0775" };
  const workspace = { [DESIGNATED]: { [root]: original.chatId }, [ENABLED]: { [root]: false } };
  const f = await fixture({ chats: [chat], workspace }); t.after(() => f.manager.dispose());
  await f.manager.repairConductorChats();
  const record = f.plugin.record();
  assert.deepEqual([record.chatId, record.agentId, record.enabled], [original.chatId, "main-0775", false]);
  assert.equal(f.manager.conductorEnabled(), false);
  assert.equal(f.manager.isConductorChat(chat), true);
  assert.equal(f.workspaceState.get(DESIGNATED), undefined, "the old keys are removed after the import");
  assert.equal(f.workspaceState.get(ENABLED), undefined);
  const ons = () => f.plugin.calls.filter(call => call[0] === "conductor-on").length;
  const imported = ons();
  assert.equal(imported, 1);
  await f.manager.repairConductorChats();
  await f.manager.setConductorEnabled(true);
  assert.equal(ons(), imported + 1, "only the Human's ON after the import");
  assert.equal(f.plugin.record().enabled, true);
});

test("a new conductor chat's first session is recorded in the plugin once it exists", async t => {
  const f = await fixture({ flows: [], sessions: [] }); t.after(() => f.manager.dispose());
  await f.manager.setConductorEnabled(true);
  const [conductor] = f.live();
  assert.equal(f.plugin.record().agentId, null);
  // The chat is bound once its first message created the session in the runtime.
  f.sessions.push("main-new");
  await f.manager.rememberAgent({ ...conductor.state, agentId: "main-new" });
  for (let index = 0; index < 50 && !f.plugin.record().agentId; index++) await wait(20);
  assert.equal(f.plugin.record().agentId, "main-new");
  assert.equal(f.plugin.record().chatId, conductor.state.panelId);
});

// 사용자님 2026-12-06 (b74a0a48): the conductor chat f3803963 kept reopening on its deleted session main-0775. The chat list
// entry restored from the flow record, and ON, attached the deleted session again; the new session never became the
// designation's, so the next repair dropped the chat.
async function designateBeforeFirstSession(f) {
  await f.plugin.command(["conductor-on", "--chat-id", original.chatId]);
  assert.deepEqual([f.plugin.record().chatId, f.plugin.record().agentId], [original.chatId, null]);
}

test("a conductor chat restored to the chat list does not take back a session the runtime no longer has", async t => {
  const f = await fixture({ sessions: [] }); t.after(() => f.manager.dispose());
  await designateBeforeFirstSession(f);
  await f.manager.setConductorEnabled(true);
  const entry = f.workspaceState.get(CHATS).find(chat => chat.panelId === original.chatId);
  assert.ok(entry, "the designated chat is listed again");
  assert.equal(entry.agentId, undefined);
  const [conductor] = f.live();
  assert.equal(conductor.state.panelId, original.chatId);
  assert.equal(conductor.state.agentId, undefined);
  assert.equal(f.plugin.record().agentId, null, "the designation records no deleted session");
  // Its first message's session becomes the designation's.
  f.sessions.push("main-next");
  await f.manager.rememberAgent({ ...conductor.state, agentId: "main-next" });
  for (let index = 0; index < 50 && f.plugin.record().agentId !== "main-next"; index++) await wait(20);
  assert.deepEqual([f.plugin.record().chatId, f.plugin.record().agentId, f.plugin.record().demoted], [original.chatId, "main-next", []]);
});

test("a recorded conductor session is kept when the runtime cannot list its sessions or still has it", async t => {
  for (const [name, options] of [["unreadable list", { listing: { fails: true } }], ["existing session", {}]]) {
    const f = await fixture({ sessions: Object.keys(original.sessionNumbers), ...options }); t.after(() => f.manager.dispose());
    await designateBeforeFirstSession(f);
    await f.manager.setConductorEnabled(true);
    const entry = f.workspaceState.get(CHATS).find(chat => chat.panelId === original.chatId);
    assert.equal(entry?.agentId, "main-0775", name);
  }
});

test("a designation naming a deleted session follows the conductor chat's new session", async t => {
  const chat = { panelId: original.chatId, title: "지휘자", role: "main", projectRoot: root, agentId: "main-0775" };
  const f = await fixture({ chats: [chat] }); t.after(() => f.manager.dispose());
  await f.manager.setConductorEnabled(true);
  assert.deepEqual([f.plugin.record().chatId, f.plugin.record().agentId], [original.chatId, "main-0775"]);
  const [conductor] = f.live();
  // The session directory is removed; the chat is released from it and its next message starts main-next.
  f.sessions.splice(0, f.sessions.length, "main-next");
  await f.manager.rememberAgent({ ...conductor.state, agentId: "main-next" });
  for (let index = 0; index < 50 && f.plugin.record().agentId !== "main-next"; index++) await wait(20);
  assert.deepEqual([f.plugin.record().chatId, f.plugin.record().agentId, f.plugin.record().enabled], [original.chatId, "main-next", true]);
  assert.deepEqual(f.plugin.record().demoted.map(item => item.chatId).filter(id => id === original.chatId), []);
  // A live recorded session is not replaced by another session the chat shows.
  f.sessions.push("main-other");
  await f.manager.rememberAgent({ ...conductor.state, agentId: "main-other" });
  await wait(200);
  assert.equal(f.plugin.record().agentId, "main-next");
});
