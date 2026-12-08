import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, stat, writeFile, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createTypeScriptBuilder } from "../support/import-typescript.mjs";

const require = createRequire(import.meta.url);
const extensionRoot = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const vscodeUri = { file: value => ({ fsPath: value }), joinPath: (base, ...parts) => ({ fsPath: [base.fsPath, ...parts].join("/") }) };

// Share immutable bundle text only; each load keeps a fresh VM and mock state.
const prepare = createTypeScriptBuilder({ format: "cjs", external: ["vscode"] });
async function load(entry, vscode) {
  const source = await prepare(`src/infrastructure/vscode/chat/panels/${entry}`);
  const module = { exports: {} };
  runInNewContext(source, {
    module, exports: module.exports, Buffer, console, process, URL, setTimeout, clearTimeout, global: { Date },
    require: name => name === "vscode" ? vscode : require(name)
  });
  return module.exports;
}

const { storedTabIconName } = await load("tab-icons.ts", { Uri: vscodeUri });
// The stored name of a bundled icon as the extension ships it.
const stored = name => storedTabIconName(name, readFileSync(join(extensionRoot, "static/images", name)));

async function temporary(t, beforeRemove = async () => {}) {
  const directory = await mkdtemp(join(tmpdir(), "af-tab-icons-"));
  t.after(async () => {
    await beforeRemove();
    await rm(directory, { recursive: true, force: true });
  });
  return directory;
}

test("tab icons are copied to version-independent storage under content-hashed names", async t => {
  const { prepareTabIcons, TAB_ICON_FILES, resolveTabIcon, idleTabIcon } = await load("tab-icons.ts", { Uri: vscodeUri });
  const root = await temporary(t);
  const bundle = join(root, "agent-factory-main-chat-1.0.24");
  await cp(join(extensionRoot, "static/images"), join(bundle, "static/images"), { recursive: true, filter: source => !source.includes("companion") });
  const storage = join(root, "globalStorage");

  const icons = await prepareTabIcons({ fsPath: bundle }, { fsPath: storage });
  assert.equal(icons.root.fsPath, join(storage, "tab-icons"));
  assert.deepEqual([...TAB_ICON_FILES], ["agent-factory.png", "tab-conductor.svg", "tab-soloist.svg", "tab-soloist-light.svg", "control-flow-light.svg", "control-flow-dark.svg",
    ...["conductor", "soloist"].flatMap(role => ["asking", "unseen"].flatMap(attention => ["light", "dark"].map(theme => `tab-${role}-${attention}-${theme}.svg`))),
    ...[0, 1, 2, 3, 4, 5].map(frame => `loading-squares-${frame}.svg`)]);
  for (const name of TAB_ICON_FILES) {
    assert.equal(icons.files[name], stored(name));
    assert.match(icons.files[name], /\.[0-9a-f]{12}\.(svg|png)$/);
    assert.deepEqual(await readFile(join(icons.root.fsPath, icons.files[name])), await readFile(join(bundle, "static/images", name)));
  }

  for (const [role, light, dark] of [
    ["conductor", "control-flow-light.svg", "control-flow-dark.svg"],
    ["performer", "tab-soloist-light.svg", "tab-soloist.svg"]
  ]) {
    const icon = resolveTabIcon(icons, idleTabIcon("main", role));
    assert.equal(icon.light.fsPath, join(icons.root.fsPath, stored(light)));
    assert.equal(icon.dark.fsPath, join(icons.root.fsPath, stored(dark)));
  }
  assert.equal(resolveTabIcon(icons, "loading-squares-0.svg").fsPath, join(icons.root.fsPath, stored("loading-squares-0.svg")));

  const png = join(icons.root.fsPath, stored("agent-factory.png"));
  const before = (await stat(png)).mtimeMs;
  await new Promise(resolve => setTimeout(resolve, 20));
  await prepareTabIcons({ fsPath: bundle }, { fsPath: storage });
  assert.equal((await stat(png)).mtimeMs, before);

  // A changed icon gets a new URI so the workbench cannot show its cached image; the previous file stays for restored tabs.
  const previous = icons.files["tab-soloist.svg"];
  await writeFile(join(bundle, "static/images/tab-soloist.svg"), "<svg/>");
  const changed = await prepareTabIcons({ fsPath: bundle }, { fsPath: storage });
  assert.notEqual(changed.files["tab-soloist.svg"], previous);
  assert.equal(await readFile(join(changed.root.fsPath, changed.files["tab-soloist.svg"]), "utf8"), "<svg/>");
  assert.deepEqual(await readFile(join(changed.root.fsPath, previous)), readFileSync(join(extensionRoot, "static/images/tab-soloist.svg")));

  // Another build sharing the storage, such as the installed release beside the development host, keeps its own files.
  await writeFile(join(changed.root.fsPath, "tab-soloist.svg"), "<svg id=\"other-build\"/>");
  assert.equal((await readdir(changed.root.fsPath)).filter(name => name.endsWith(".tmp")).length, 0);
  assert.equal(await readFile(join(changed.root.fsPath, changed.files["tab-soloist.svg"]), "utf8"), "<svg/>");
});

test("tab icons fall back to the bundled folder when storage is unavailable", async t => {
  const { prepareTabIcons, resolveTabIcon } = await load("tab-icons.ts", { Uri: vscodeUri });
  const root = await temporary(t);
  assert.equal((await prepareTabIcons({ fsPath: extensionRoot }, undefined)).root.fsPath, join(extensionRoot, "static/images"));
  await writeFile(join(root, "file"), "");
  const fallback = await prepareTabIcons({ fsPath: extensionRoot }, { fsPath: join(root, "file") });
  assert.equal(fallback.root.fsPath, join(extensionRoot, "static/images"));
  assert.equal(resolveTabIcon(fallback, "loading-squares-0.svg").fsPath, join(extensionRoot, "static/images/loading-squares-0.svg"));
});

test("tab loading combines the Main run with every durable active child run", async () => {
  const { shouldShowTabLoading } = await load("running-title.ts", {});
  assert.equal(shouldShowTabLoading(true, []), true, "a standalone Main run loads");
  assert.equal(shouldShowTabLoading(false, [{ status: "running" }]), true, "running Work loads while Main is idle");
  assert.equal(shouldShowTabLoading(false, [{ status: "verifying" }]), true, "verifying child loads while Main is idle");
  assert.equal(shouldShowTabLoading(false, [{ status: "running" }, { status: "completed" }]), true,
    "one terminal child cannot clear another active child");
  for (const status of ["completed", "failed", "cancelled", "needs-human-decision"]) {
    assert.equal(shouldShowTabLoading(false, [{ status }]), false, `${status} is not loading`);
  }
  assert.equal(shouldShowTabLoading(false, [{ status: "completed" }, { status: "failed" }, { status: "cancelled" }]), false,
    "the final terminal child clears loading");
});

test("revived chat tabs and running frames use stable icons that survive extension updates", async t => {
  let manager;
  const storage = await temporary(t, async () => {
    manager?.dispose();
    await manager?.tabIconPreparation;
  });
  const listeners = () => ({ dispose() {} });
  const panels = [];
  const panel = () => {
    const created = {
      active: false, visible: false, iconPath: undefined, title: "",
      webview: { onDidReceiveMessage: listeners, async postMessage() { return true; } },
      onDidDispose: listeners, onDidChangeViewState: listeners, dispose() {}, reveal() {}
    };
    panels.push(created);
    return created;
  };
  const vscode = {
    Disposable: class { constructor(fn) { this.fn = fn; } dispose() { this.fn?.(); } },
    RelativePattern: class { constructor(base, pattern) { this.baseUri = base; this.pattern = pattern; } },
    Uri: vscodeUri, ViewColumn: { Active: 1 },
    window: { createWebviewPanel: panel },
    workspace: {
      getConfiguration: () => ({ get: (_key, fallback) => fallback }), name: "Icon test", workspaceFolders: [],
      createFileSystemWatcher: () => ({ onDidChange: listeners, onDidCreate: listeners, onDidDelete: listeners, dispose() {} })
    }
  };
  const { ChatPanelManager } = await load("chat-panel-manager.ts", vscode);
  manager = new ChatPanelManager(
    { extensionUri: { fsPath: extensionRoot }, globalStorageUri: { fsPath: storage }, workspaceState: { get: (_key, fallback) => fallback, async update() {} }, globalState: { get: (_key, fallback) => fallback, async update() {} }, subscriptions: [] },
    { localResourceRoots: [], render: async () => "<html></html>" }, () => [],
    async () => ({ available: false, diagnostic: "Runtime unavailable in fixture" })
  );
  const stable = join(storage, "tab-icons");

  const restored = panel();
  await manager.revive(restored, { panelId: "restored", title: "깃", role: "main" });
  await manager.tabIconPreparation;
  assert.equal(restored.iconPath.dark.fsPath, join(stable, stored("tab-soloist.svg")), "an undesignated Main chat starts as a soloist");
  assert.equal(manager.panels.get("restored").state.title, "깃", "the custom chat title is kept");

  const soloRestored = panel();
  await manager.revive(soloRestored, { panelId: "restored-solo", title: "수행자테스트", role: "main", orchestrateMode: false });
  assert.equal(soloRestored.iconPath.dark.fsPath, join(stable, stored("tab-soloist.svg")), "a Main chat saved in performer mode restores as a soloist");
  const performer = panel();
  await manager.revive(performer, { panelId: "restored-work", title: "Work", role: "work", agentId: "work-one" });
  assert.equal(performer.iconPath.dark.fsPath, join(stable, stored("tab-soloist.svg")), "a performer chat is a soloist");

  await manager.openDraft();
  const created = panels.at(-1);
  assert.equal(created.iconPath.dark.fsPath, join(stable, stored("tab-soloist.svg")), "+ creates a soloist");
  const managed = [...manager.panels.values()].find(candidate => candidate.panel === created);
  // The project's chat identity owns the icon; a stale view cannot promote a soloist.
  await manager.handleMessage(managed, { type: "chat.role", role: "performer" });
  assert.equal(created.iconPath.dark.fsPath, join(stable, stored("tab-soloist.svg")));
  managed.controller = { running: true, dispose() {} };
  managed.runningTitle.refresh();
  assert.equal(created.iconPath.fsPath, join(stable, stored("loading-squares-0.svg")));
  await manager.handleMessage(managed, { type: "chat.role", role: "conductor" });
  assert.equal(created.iconPath.fsPath, join(stable, stored("loading-squares-0.svg")), "a running tab keeps its loading frames");
  managed.controller = undefined;
  managed.runningTitle.setRunning(false);
  assert.equal(created.iconPath.dark.fsPath, join(stable, stored("tab-soloist.svg")), "the run end restores the soloist icon");
  await manager.handleMessage(managed, { type: "chat.role", role: "soloist" });
  assert.equal(created.iconPath.dark.fsPath, join(stable, stored("tab-soloist.svg")), "an unknown role is rejected");
  for (const name of ["agent-factory.png", "tab-conductor.svg", "tab-soloist.svg", "loading-squares-0.svg"]) await stat(join(stable, stored(name)));
});

test("revived Main tabs restore and poll aggregate child loading from durable status", async t => {
  let manager;
  const storage = await temporary(t, async () => {
    manager?.dispose();
    await manager?.tabIconPreparation;
  });
  const listeners = () => ({ dispose() {} });
  const created = {
    active: false, visible: false, iconPath: undefined, title: "",
    webview: { onDidReceiveMessage: listeners, async postMessage() { return true; } },
    onDidDispose: listeners, onDidChangeViewState: listeners, dispose() {}, reveal() {}
  };
  const vscode = {
    Disposable: class { constructor(fn) { this.fn = fn; } dispose() { this.fn?.(); } },
    RelativePattern: class { constructor(base, pattern) { this.baseUri = base; this.pattern = pattern; } },
    Uri: vscodeUri, ViewColumn: { Active: 1 },
    window: { createWebviewPanel: () => created },
    workspace: {
      getConfiguration: () => ({ get: (_key, fallback) => fallback }), name: "Child loading test", workspaceFolders: [],
      createFileSystemWatcher: () => ({ onDidChange: listeners, onDidCreate: listeners, onDidDelete: listeners, dispose() {} })
    }
  };
  let children = [
    { agentId: "work-one", runId: "run-one", role: "work", status: "running" },
    { agentId: "verify-two", runId: "run-two", role: "verification", status: "running" }
  ];
  const client = {
    async listSessions() { return [{ agentId: "main-parent" }]; },
    async listChildSessions() { return children; },
    async advanceWorkflows() { return undefined; }
  };
  const { ChatPanelManager } = await load("chat-panel-manager.ts", vscode);
  manager = new ChatPanelManager(
    { extensionUri: { fsPath: extensionRoot }, globalStorageUri: { fsPath: storage }, workspaceState: { get: (_key, fallback) => fallback, async update() {} }, globalState: { get: (_key, fallback) => fallback, async update() {} }, subscriptions: [] },
    { localResourceRoots: [], render: async () => "<html></html>" }, () => [], async () => ({ available: true, client })
  );
  await manager.revive(created, { panelId: "restored-child", title: "Main", role: "main", agentId: "main-parent" });
  const managed = manager.panels.get("restored-child");

  await manager.sendAgentList(managed);
  assert.match(created.iconPath.fsPath, /loading-squares-\d(\.[0-9a-f]{12})?\.svg$/, "restore reads active child state");

  children = [
    { ...children[0], status: "completed" },
    children[1]
  ];
  await manager.sendAgentList(managed);
  assert.match(created.iconPath.fsPath, /loading-squares-\d(\.[0-9a-f]{12})?\.svg$/, "one completion preserves the other active child");

  children = [
    { ...children[0], status: "completed" },
    { ...children[1], status: "failed" }
  ];
  await manager.sendAgentList(managed);
  // The tab is in the background, so the ended run leaves the unseen dot until the tab becomes active.
  assert.match(created.iconPath.dark.fsPath, /tab-soloist-unseen-dark(\.[0-9a-f]{12})?\.svg$/, "the last terminal child clears loading");
  manager.markTabSeen(managed);
  assert.match(created.iconPath.dark.fsPath, /tab-soloist(\.[0-9a-f]{12})?\.svg$/, "shown, the tab is idle again");

  children = [{ ...children[1], status: "needs-human-decision" }];
  await manager.sendAgentList(managed);
  assert.match(created.iconPath.dark.fsPath, /tab-soloist(\.[0-9a-f]{12})?\.svg$/, "input waiting stays idle");

  // The view reports an open interview question: the asking dot, until it is answered.
  manager.setTabAsking(managed, true);
  assert.match(created.iconPath.light.fsPath, /tab-soloist-asking-light(\.[0-9a-f]{12})?\.svg$/);
  manager.setTabAsking(managed, false);
  assert.match(created.iconPath.dark.fsPath, /tab-soloist(\.[0-9a-f]{12})?\.svg$/);
});

test("a tab that needs the Human shows the asking or unseen dot on its role icon, in both themes", async () => {
  const { resolveTabIcon, idleTabIcon, tabAttention } = await load("tab-icons.ts", { Uri: vscodeUri });
  const icons = { root: { fsPath: "/icons" }, files: {} };
  assert.equal(tabAttention({}), undefined);
  assert.equal(tabAttention({ tabUnseen: true }), "unseen");
  assert.equal(tabAttention({ tabAsking: true, tabUnseen: true }), "asking", "An open question comes first");
  assert.equal(idleTabIcon("main", "performer", "asking"), "tab-soloist-asking.svg");
  assert.equal(idleTabIcon("main", "conductor", "unseen"), "tab-conductor-unseen.svg");
  assert.equal(idleTabIcon("main", "performer"), "tab-soloist.svg");
  for (const role of ["conductor", "soloist"]) for (const attention of ["asking", "unseen"]) {
    const icon = resolveTabIcon(icons, `tab-${role}-${attention}.svg`);
    for (const theme of ["light", "dark"]) {
      assert.equal(icon[theme].fsPath, `/icons/tab-${role}-${attention}-${theme}.svg`);
      const svg = readFileSync(join(extensionRoot, "static/images", `tab-${role}-${attention}-${theme}.svg`), "utf8");
      // A small filled dot in a chart colour, never a border or outline.
      assert.match(svg, /<circle cx="19.5" cy="19.5" r="3.5" fill="#[0-9a-f]{6}"\/>/);
      assert.doesNotMatch(svg, /<circle[^>]*stroke/);
    }
  }
});

test("the view's tab attention report is a boolean asking flag", async () => {
  const { importTypeScript } = await import("../support/import-typescript.mjs");
  const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
  assert.deepEqual(parseClientMessage({ type: "tab.attention", asking: true }), { type: "tab.attention", asking: true });
  assert.deepEqual(parseClientMessage({ type: "tab.attention", asking: false, extra: 1 }), { type: "tab.attention", asking: false });
  assert.equal(parseClientMessage({ type: "tab.attention", asking: "yes" }), undefined);
});
