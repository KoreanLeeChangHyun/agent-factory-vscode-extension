import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const output = await build({ entryPoints: [new URL("../../src/infrastructure/vscode/windows/agent-sidebar.ts", import.meta.url).pathname],
  bundle: true, write: false, platform: "node", format: "cjs", external: ["vscode"] });

function harness(storage = new Map(), options = {}) {
  const commands = new Map(), inputs = [], picks = [], quickPicks = [], opened = [], renamed = [], confirmations = [], deleted = [], errors = [], deleteOptionsSeen = [], warnings = [];
  const agents = options.agents ?? [{ state: { panelId: "draft-one", title: "First", role: "main" }, running: false },
    { state: { panelId: "second", agentId: "main-second", title: "Second" }, running: true }];
  let listener;
  const tree = { onDidChangeVisibility() { return { dispose() {} }; }, dispose() {} };
  const vscode = {
    DataTransferItem: class { constructor(value) { this.value = value; } },
    EventEmitter: class { event = () => ({ dispose() {} }); fire() {} dispose() {} },
    TreeItem: class { constructor(label, collapsibleState) { this.label = label; this.collapsibleState = collapsibleState; } },
    ThemeIcon: class { constructor(id, color) { this.id = id; this.color = color; } },
    ThemeColor: class { constructor(id) { this.id = id; } },
    TreeItemCollapsibleState: { None: 0, Expanded: 2 },
    window: { createTreeView() { return tree; }, async showInputBox() { return inputs.shift(); },
      async showQuickPick(items) { quickPicks.push(items); const index = picks.shift(); return index === undefined ? undefined : items[index]; },
      async showWarningMessage(message, _options, action) { warnings.push(message); return confirmations.shift() ? action : undefined; },
      async showErrorMessage(message, options) { errors.push({ message, options }); if (!options?.modal) throw new Error(message); } },
    commands: { registerCommand(id, handler) { commands.set(id, handler); return { dispose() { commands.delete(id); } }; } }
  };
  const module = { exports: {} };
  runInNewContext(output.outputFiles[0].text, { module, exports: module.exports, setTimeout, clearTimeout,
    require: name => name === "vscode" ? vscode : require(name) });
  const panels = { async sidebarAgents() { return agents; },
    onAgentsChanged(callback) { listener = callback; return { dispose() { listener = undefined; } }; },
    ...(options.preview ? { async previewSidebarAgentDeletion() { return options.preview(); } } : {}),
    async deleteSidebarAgent(state, deleteOptions) {
      deleteOptionsSeen.push(deleteOptions);
      if (options.deleteError) throw Object.assign(new Error(options.deleteError), { code: options.deleteCode });
      deleted.push(state.panelId);
      agents.splice(agents.findIndex(agent => agent.state.panelId === state.panelId), 1);
    },
    async openSidebarAgent(state) { opened.push(state); },
    isConductorChat(state) { return state.panelId === options.conductor; },
    async renameSidebarAgent(state, title) { renamed.push(title); agents.find(agent => agent.state.panelId === state.panelId).state.title = title; }
  };
  const sidebar = new module.exports.AgentSidebar({ workspaceState: {
    get: key => storage.get(key), async update(key, value) {
      const snapshot = structuredClone(value);
      if (options.update) await options.update(key, snapshot, storage);
      else storage.set(key, snapshot);
    }
  } }, panels);
  return { sidebar, agents, inputs, picks, quickPicks, opened, renamed, confirmations, deleted, errors, deleteOptionsSeen, warnings, storage, tree, notify: () => listener?.(),
    run: (name, node) => commands.get(`agentFactory.sidebar.${name}`)(node) };
}

function agent(panelId) {
  return { state: { panelId, agentId: `main-${panelId}`, title: panelId }, running: false };
}

/** The shown row of one chat. */
function row(h, panelId, group) {
  return h.sidebar.getChildren(group).find(node => node.kind === "agent" && node.agent.state.panelId === panelId);
}

function agentIds(nodes) {
  return Array.from(nodes).filter(node => node.kind === "agent").map(node => node.agent.state.panelId);
}

test("sidebar opens agents, renames them and displays running status", async () => {
  const h = harness();
  await h.sidebar.refresh();
  const first = row(h, "draft-one"), second = row(h, "second");
  assert.equal(h.sidebar.getTreeItem(second).iconPath.id, "loading~spin");
  await h.run("open", first);
  assert.equal(h.opened[0].panelId, "draft-one");
  h.inputs.push("Renamed");
  await h.run("rename", first);
  assert.equal(h.sidebar.getTreeItem(row(h, "draft-one")).label, "Renamed");
  assert.equal(h.sidebar.getTreeItem(first).contextValue, "agentFactoryAgent");
  h.sidebar.dispose();
});

test("the conductor chat is marked for its menus and is never asked for a new name", async () => {
  const h = harness(new Map(), { conductor: "draft-one" });
  await h.sidebar.refresh();
  const conductor = row(h, "draft-one");
  assert.equal(h.sidebar.getTreeItem(conductor).contextValue, "agentFactoryConductor");
  h.inputs.push("Should not be read");
  await h.run("rename", conductor);
  assert.deepEqual(h.inputs, ["Should not be read"], "no name prompt opens");
  assert.deepEqual(h.renamed, ["First"], "the manager receives the unchanged name and explains the fixed name");
  h.sidebar.dispose();
});

test("groups persist across reload and session binding; removing a group preserves its agents", async () => {
  const h = harness();
  await h.sidebar.refresh();
  const first = row(h, "draft-one");
  h.inputs.push("Project A");
  await h.run("newGroup");
  h.picks.push(1);
  await h.run("move", first);
  let group = h.sidebar.getChildren()[0];
  assert.equal(h.sidebar.getChildren(group).length, 1);
  h.agents[0].state.agentId = "main-bound";
  await h.sidebar.refresh();
  assert.equal(h.sidebar.getChildren(group)[0].agent.state.agentId, "main-bound");
  h.inputs.push("Project B");
  await h.run("renameGroup", group);
  assert.equal(h.sidebar.getTreeItem(group).label, "Project B");
  h.sidebar.dispose();
  const restored = harness(h.storage);
  await restored.sidebar.refresh();
  group = restored.sidebar.getChildren()[0];
  assert.equal(group.group.name, "Project B");
  assert.equal(restored.sidebar.getChildren(group)[0].agent.state.panelId, "draft-one");
  await restored.run("deleteGroup", group);
  assert.equal(restored.sidebar.getChildren().length, 2);
  assert.ok(restored.sidebar.getChildren().every(node => node.kind === "agent"));
  restored.sidebar.dispose();
});

test("cancelled name and group prompts leave the layout intact", async () => {
  const h = harness();
  await h.sidebar.refresh();
  await h.run("newGroup");
  await h.run("rename", h.sidebar.getChildren()[0]);
  await h.run("move", h.sidebar.getChildren()[0]);
  assert.equal(h.sidebar.getChildren().length, 2);
  assert.equal(h.renamed.length, 0);
  h.sidebar.dispose();
});

test("drag and drop moves multiple agents, supports agent targets, persists and ungroups", async () => {
  const h = harness();
  await h.sidebar.refresh();
  const agents = h.sidebar.getChildren();
  h.inputs.push("Drag group");
  await h.run("newGroup");
  const group = h.sidebar.getChildren()[0];
  const transfer = new Map(), token = { isCancellationRequested: false };
  h.sidebar.handleDrag([agents[0]], transfer, token);
  await h.sidebar.handleDrop(group, transfer, token);
  assert.equal(h.sidebar.getChildren(group).length, 1);
  h.sidebar.handleDrag([agents[1]], transfer, token);
  await h.sidebar.handleDrop(h.sidebar.getChildren(group)[0], transfer, token);
  assert.equal(h.sidebar.getChildren(group).length, 2);
  const restored = harness(h.storage);
  await restored.sidebar.refresh();
  assert.equal(restored.sidebar.getChildren(restored.sidebar.getChildren()[0]).length, 2);
  restored.sidebar.dispose();
  h.sidebar.handleDrag(h.sidebar.getChildren(group), transfer, token);
  await h.sidebar.handleDrop(undefined, transfer, token);
  assert.equal(h.sidebar.getChildren(group).length, 0);
  assert.equal(h.sidebar.getChildren().filter(node => node.kind === "agent").length, 2);
  h.sidebar.dispose();
});

test("agent targets insert before the row and multi-selection keeps displayed order", async () => {
  const h = harness(new Map(), { agents: [agent("a"), agent("b"), agent("c"), agent("d")] });
  await h.sidebar.refresh();
  const token = { isCancellationRequested: false };
  const transfer = new Map();
  let nodes = h.sidebar.getChildren();
  h.sidebar.handleDrag([nodes[3]], transfer, token);
  await h.sidebar.handleDrop(nodes[1], transfer, token);
  assert.deepEqual(agentIds(h.sidebar.getChildren()), ["a", "d", "b", "c"], "a later row can move upward");

  nodes = h.sidebar.getChildren();
  h.sidebar.handleDrag([nodes[0]], transfer, token);
  await h.sidebar.handleDrop(nodes[3], transfer, token);
  assert.deepEqual(agentIds(h.sidebar.getChildren()), ["d", "b", "a", "c"], "an earlier row can move downward before its target");

  nodes = h.sidebar.getChildren();
  h.sidebar.handleDrag([nodes[2], nodes[0]], transfer, token);
  await h.sidebar.handleDrop(nodes[1], transfer, token);
  assert.deepEqual(agentIds(h.sidebar.getChildren()), ["d", "a", "b", "c"], "payload order does not replace displayed order");
  h.sidebar.handleDrag(h.sidebar.getChildren().slice(0, 2), transfer, token);
  await h.sidebar.handleDrop(h.sidebar.getChildren()[1], transfer, token);
  assert.deepEqual(agentIds(h.sidebar.getChildren()), ["d", "a", "b", "c"], "a selected target is a no-op");

  h.sidebar.handleDrag([h.sidebar.getChildren()[0]], transfer, token);
  await h.sidebar.handleDrop(undefined, transfer, token);
  assert.deepEqual(agentIds(h.sidebar.getChildren()), ["a", "b", "c", "d"], "empty space appends to the root list");
  h.sidebar.dispose();
});

test("group drops and menu moves append while deleting a group moves its block to root end", async () => {
  const h = harness(new Map(), { agents: [agent("a"), agent("b"), agent("c"), agent("d")] });
  await h.sidebar.refresh();
  h.inputs.push("Group");
  await h.run("newGroup");
  const group = h.sidebar.getChildren()[0];
  const token = { isCancellationRequested: false }, transfer = new Map();
  let roots = h.sidebar.getChildren().filter(node => node.kind === "agent");
  h.sidebar.handleDrag([roots[1], roots[0]], transfer, token);
  await h.sidebar.handleDrop(group, transfer, token);
  assert.deepEqual(agentIds(h.sidebar.getChildren(group)), ["a", "b"]);
  roots = h.sidebar.getChildren().filter(node => node.kind === "agent");
  h.sidebar.handleDrag([roots[0]], transfer, token);
  await h.sidebar.handleDrop(group, transfer, token);
  assert.deepEqual(agentIds(h.sidebar.getChildren(group)), ["a", "b", "c"], "dropping on a group appends");

  h.picks.push(1);
  await h.run("move", h.sidebar.getChildren(group)[0]);
  assert.deepEqual(agentIds(h.sidebar.getChildren(group)), ["b", "c", "a"], "menu moves use the same destination-last rule");
  await h.run("deleteGroup", group);
  assert.deepEqual(agentIds(h.sidebar.getChildren()), ["d", "b", "c", "a"]);
  h.sidebar.dispose();
});

test("legacy layouts adopt catalog order, retain unknown entries and put new sessions first", async () => {
  const storage = new Map([["agentFactory.sidebar.groups", {
    groups: [], assignments: {}
  }]]);
  const h = harness(storage, { agents: [agent("a"), agent("b")] });
  await h.sidebar.refresh();
  assert.deepEqual(storage.get("agentFactory.sidebar.groups").order, ["a", "b"]);
  h.agents.unshift(agent("new"));
  await h.sidebar.refresh();
  assert.deepEqual(agentIds(h.sidebar.getChildren()), ["new", "a", "b"]);
  h.sidebar.dispose();

  const saved = storage.get("agentFactory.sidebar.groups");
  saved.order.splice(1, 0, "temporarily-missing");
  storage.set("agentFactory.sidebar.groups", saved);
  const restored = harness(storage, { agents: [agent("a"), agent("b"), agent("new"), agent("later")] });
  await restored.sidebar.refresh();
  assert.deepEqual(agentIds(restored.sidebar.getChildren()), ["later", "new", "a", "b"]);
  assert.deepEqual(storage.get("agentFactory.sidebar.groups").order, ["later", "new", "temporarily-missing", "a", "b"]);
  restored.sidebar.dispose();
});

test("drag and drop ignores cancellation, foreign payloads and stale targets", async () => {
  const h = harness(), other = harness();
  await h.sidebar.refresh();
  await other.sidebar.refresh();
  h.inputs.push("Target");
  await h.run("newGroup");
  const group = h.sidebar.getChildren()[0], agent = h.sidebar.getChildren()[1];
  const transfer = new Map(), token = { isCancellationRequested: false };
  h.sidebar.handleDrag([group], transfer, token);
  assert.equal(transfer.size, 1);
  await h.sidebar.handleDrop(group, transfer, token);
  assert.equal(h.sidebar.getChildren()[0].group.id, group.group.id);
  transfer.clear();
  other.sidebar.handleDrag(other.sidebar.getChildren(), transfer, token);
  await h.sidebar.handleDrop(group, transfer, token);
  assert.equal(h.sidebar.getChildren(group).length, 0);
  h.sidebar.handleDrag([agent], transfer, token);
  await h.sidebar.handleDrop(group, transfer, { isCancellationRequested: true });
  assert.equal(h.sidebar.getChildren(group).length, 0);
  h.sidebar.handleDrag([agent], transfer, token);
  const [removed] = h.agents.splice(h.agents.findIndex(entry => entry.state.panelId === agent.agent.state.panelId), 1);
  await h.sidebar.refresh();
  await h.sidebar.handleDrop(group, transfer, token);
  assert.equal(h.sidebar.getChildren(group).length, 0);
  h.agents.push(removed);
  await h.sidebar.refresh();
  await h.run("deleteGroup", group);
  await h.sidebar.handleDrop(group, transfer, token);
  assert.equal(h.sidebar.getChildren().length, 2);
  h.sidebar.dispose();
  other.sidebar.dispose();
});

test("dragging directories reorders them, preserves members, and persists the order", async () => {
  const h = harness();
  await h.sidebar.refresh();
  for (const name of ["One", "Two", "Three"]) {
    h.inputs.push(name);
    await h.run("newGroup");
  }
  const [one, , three] = h.sidebar.getChildren();
  const transfer = new Map(), token = { isCancellationRequested: false };
  h.sidebar.handleDrag([h.sidebar.getChildren()[3]], transfer, token);
  await h.sidebar.handleDrop(one, transfer, token);
  h.sidebar.handleDrag([three], transfer, token);
  await h.sidebar.handleDrop(one, transfer, token);
  assert.deepEqual(Array.from(h.sidebar.getChildren().filter(node => node.kind === "group"), node => node.group.name),
    ["Three", "One", "Two"]);
  assert.equal(h.sidebar.getChildren(one).length, 1);
  const restored = harness(h.storage);
  await restored.sidebar.refresh();
  assert.deepEqual(Array.from(restored.sidebar.getChildren().filter(node => node.kind === "group"), node => node.group.name),
    ["Three", "One", "Two"]);
  assert.equal(restored.sidebar.getChildren(restored.sidebar.getChildren()[1]).length, 1);
  restored.sidebar.dispose();
  h.sidebar.handleDrag([three], transfer, token);
  await h.sidebar.handleDrop(undefined, transfer, token);
  assert.deepEqual(Array.from(h.sidebar.getChildren().filter(node => node.kind === "group"), node => node.group.name),
    ["One", "Two", "Three"]);
  h.sidebar.dispose();
});

test("only shown chats are listed: titled by name or first question, with their state, kind icon and rank", async () => {
  const minutesAgo = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
  const h = harness(new Map(), { conductor: "conductor", agents: [
    { state: { panelId: "named", agentId: "main-named", title: "릴리스 정리", model: "gpt-x" }, running: false, lastActivity: minutesAgo(5) },
    { state: { panelId: "plain", agentId: "main-plain", title: "단독자" }, running: false, firstQuestion: "사이드바 고쳐 줘\n둘째 줄", lastActivity: minutesAgo(90) },
    { state: { panelId: "conductor", agentId: "main-conductor", title: "지휘자" }, running: true, workingHelpers: 2 },
    { state: { panelId: "asks", agentId: "main-asks", title: "main-asks" }, running: false, waiting: true, firstQuestion: "결정해 주세요" },
    { state: { panelId: "owner", agentId: "main-owner", title: "단독자" }, running: false, joinedChat: "main-conductor", firstQuestion: "담당 일" },
    { state: { panelId: "hidden", agentId: "main-hidden", title: "main-hidden" }, running: false, hidden: true, runCount: 2 }] });
  await h.sidebar.refresh();
  // Waiting first, then working, then the rest in their order; a hidden chat is not listed nor kept in the order.
  assert.deepEqual(agentIds(h.sidebar.getChildren()), ["asks", "conductor", "named", "plain", "owner"]);
  assert.equal(h.storage.get("agentFactory.sidebar.groups").order.includes("hidden"), false);
  const item = id => h.sidebar.getTreeItem(row(h, id));
  assert.deepEqual([item("named").label, item("named").description, item("named").tooltip], ["릴리스 정리", "5 min ago", "릴리스 정리\nmain-named\ngpt-x"]);
  assert.deepEqual([item("plain").label, item("plain").description, item("plain").iconPath.id], ["사이드바 고쳐 줘", "1 h ago", "comment-discussion"]);
  assert.deepEqual([item("asks").label, item("asks").description, item("asks").iconPath.id, item("asks").iconPath.color.id],
    ["결정해 주세요", "Needs reply", "question", "notificationsWarningIcon.foreground"]);
  assert.deepEqual([item("conductor").description, item("conductor").iconPath.id], ["Working · 2 helpers", "loading~spin"]);
  assert.equal(item("owner").iconPath.id, "person");
  h.agents.find(agent => agent.state.panelId === "conductor").running = false;
  await h.sidebar.refresh();
  assert.equal(item("conductor").iconPath.id, "organization");
  h.sidebar.dispose();
});

test("the restore list finds hidden sessions by first question and keeps the opened one as a chat", async () => {
  const storage = new Map([["agentFactory.sidebar.archived", [{ panelId: "archived", title: "Archived" }]]]);
  const h = harness(storage, { agents: [agent("kept"),
    { state: { panelId: "old", agentId: "main-old", title: "main-old" }, running: false, hidden: true, runCount: 4,
      firstQuestion: "예전 질문\n자세한 내용", lastActivity: "2026-11-01T00:00:00Z" },
    { state: { panelId: "recent", agentId: "main-recent", title: "단독자" }, running: false, hidden: true, runCount: 1,
      firstQuestion: "최근 질문", lastActivity: new Date().toISOString() },
    { state: { panelId: "empty", agentId: "main-empty", title: "main-empty" }, running: false, hidden: true, runCount: 0 }] });
  await h.sidebar.refresh();
  assert.deepEqual(agentIds(h.sidebar.getChildren()), ["kept"]);
  h.picks.push(2);
  await h.run("restore");
  assert.deepEqual(h.opened.map(state => [state.panelId, state.title]), [["old", "단독자"]],
    "a session titled by its ID opens with the default title");
  const shown = h.quickPicks.at(-1);
  assert.deepEqual(Array.from(shown, item => [item.label, item.description]), [["Archived", undefined], ["최근 질문", "just now"],
    ["예전 질문", shown[2].description]]);
  assert.match(shown[2].description, /d ago$/);
  h.picks.push(1);
  await h.run("restore");
  assert.deepEqual(h.opened.at(-1).title, "단독자");
  h.sidebar.dispose();
});

test("existing archives remain preserved across reload and can still be restored", async () => {
  const storage = new Map([["agentFactory.sidebar.archived", [{ panelId: "draft-one", title: "First" }]]]);
  const h = harness(storage);
  await h.sidebar.refresh();
  assert.deepEqual(agentIds(h.sidebar.getChildren()), ["second"]);
  assert.equal(h.agents.length, 2);
  h.sidebar.dispose();
  const restored = harness(storage);
  await restored.sidebar.refresh();
  restored.picks.push(0);
  await restored.run("restore");
  assert.equal(restored.sidebar.getChildren().length, 2);
  assert.equal(storage.get("agentFactory.sidebar.archived").length, 0);
  restored.sidebar.dispose();
});

test("delete calls the Host only after confirmation and prunes saved layout", async () => {
  const h = harness();
  await h.sidebar.refresh();
  const first = row(h, "draft-one");
  h.inputs.push("Preserved group");
  await h.run("newGroup");
  h.picks.push(1);
  await h.run("move", first);
  await h.run("delete", first);
  assert.equal(h.deleted.length, 0);
  h.confirmations.push(true);
  await h.run("delete", first);
  assert.deepEqual(h.deleted, ["draft-one"]);
  assert.equal(h.sidebar.getChildren(h.sidebar.getChildren()[0]).length, 0);
  assert.equal(h.storage.get("agentFactory.sidebar.groups").assignments["draft-one"], undefined);
  assert.deepEqual(h.storage.get("agentFactory.sidebar.groups").order, ["second"]);
  assert.equal(h.storage.has("agentFactory.sidebar.archived"), false);
  h.sidebar.dispose();
});

test("delete failures remain visible and are surfaced in a modal dialog", async () => {
  const h = harness(new Map(), { deleteError: "Finish the active run before deleting this agent" });
  await h.sidebar.refresh();
  const running = h.sidebar.getChildren()[1];
  h.confirmations.push(true);
  await h.run("delete", running);
  assert.equal(h.errors.length, 1);
  assert.equal(h.errors[0].options.modal, true);
  assert.match(h.errors[0].options.detail, /Finish the active run before deleting this agent/);
  assert.equal(h.sidebar.getChildren().length, 2);
  assert.equal(h.agents[1].running, true);
  assert.equal(h.storage.has("agentFactory.sidebar.archived"), false);
  h.sidebar.dispose();
});

test("known runtime refusal codes are shown in the user's language", async () => {
  const h = harness(new Map(), { deleteError: "Another agent or child task still references this agent", deleteCode: "agent_delete_shared" });
  await h.sidebar.refresh();
  h.confirmations.push(true);
  await h.run("delete", h.sidebar.getChildren()[1]);
  assert.equal(h.errors[0].options.modal, true);
  assert.doesNotMatch(h.errors[0].options.detail, /still references this agent/);
  assert.notEqual(h.errors[0].options.detail, "ui.sidebar.delete.refused.shared");
  h.sidebar.dispose();
});

test("delete previews dispatched tasks, names them in the confirmation and deletes them together", async () => {
  const h = harness(new Map(), { preview: async () => 3 });
  await h.sidebar.refresh();
  h.confirmations.push(true);
  await h.run("delete", h.sidebar.getChildren()[1]);
  assert.match(h.warnings[0], /3/);
  assert.equal(JSON.stringify(h.deleteOptionsSeen), JSON.stringify([{ withTasks: true }]));
  h.sidebar.dispose();
});

test("a preview refusal is shown before confirmation and deletes nothing", async () => {
  const h = harness(new Map(), { preview: async () => { throw Object.assign(new Error("task active"), { code: "agent_delete_active" }); } });
  await h.sidebar.refresh();
  h.confirmations.push(true);
  await h.run("delete", h.sidebar.getChildren()[1]);
  assert.equal(h.warnings.length, 0);
  assert.equal(h.errors[0].options.modal, true);
  assert.equal(h.deleted.length, 0);
  h.sidebar.dispose();
});

test("layout writes are serialized and preserve the newest snapshot", async () => {
  let active = 0, maximum = 0;
  const snapshots = [];
  const h = harness(new Map(), { update: async (key, value, storage) => {
    if (key !== "agentFactory.sidebar.groups") {
      storage.set(key, value);
      return;
    }
    active += 1;
    maximum = Math.max(maximum, active);
    await new Promise(resolve => setImmediate(resolve));
    snapshots.push(value);
    storage.set(key, value);
    active -= 1;
  } });
  await h.sidebar.refresh();
  snapshots.length = 0;
  h.inputs.push("One", "Two");
  await Promise.all([h.run("newGroup"), h.run("newGroup")]);
  assert.equal(maximum, 1);
  assert.deepEqual(snapshots.map(snapshot => snapshot.groups.map(group => group.name)), [["One"], ["One", "Two"]]);
  assert.deepEqual(h.storage.get("agentFactory.sidebar.groups").groups.map(group => group.name), ["One", "Two"]);
  h.sidebar.dispose();
});

test("layout storage failures keep the in-memory order and a later mutation retries it", async () => {
  let fail = false;
  const h = harness(new Map(), { agents: [agent("a"), agent("b"), agent("c")], update: async (key, value, storage) => {
    if (key === "agentFactory.sidebar.groups" && fail) {
      fail = false;
      throw new Error("layout unavailable");
    }
    storage.set(key, value);
  } });
  await h.sidebar.refresh();
  const transfer = new Map(), token = { isCancellationRequested: false };
  fail = true;
  h.sidebar.handleDrag([h.sidebar.getChildren()[2]], transfer, token);
  await assert.rejects(h.sidebar.handleDrop(h.sidebar.getChildren()[0], transfer, token), /layout unavailable/);
  assert.deepEqual(agentIds(h.sidebar.getChildren()), ["c", "a", "b"], "failed persistence does not roll back the screen");

  h.sidebar.handleDrag([h.sidebar.getChildren()[1]], transfer, token);
  await h.sidebar.handleDrop(undefined, transfer, token);
  assert.deepEqual(agentIds(h.sidebar.getChildren()), ["c", "b", "a"]);
  assert.deepEqual(h.storage.get("agentFactory.sidebar.groups").order, ["c", "b", "a"]);
  h.sidebar.dispose();
});
