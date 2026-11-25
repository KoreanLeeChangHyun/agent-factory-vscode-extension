import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createContext, runInContext } from "node:vm";
import test from "node:test";
import { createTypeScriptBuilder, importTypeScript } from "../support/import-typescript.mjs";

// The Variables window (formerly the secure key window; Human 2026-11-15, message c06d8830) manages prompt shortcuts with
// the same store as every chat: a change on either side reaches the other at once, and a chat's "/" or "$" menu opens
// its own tab while the settings tile and the command palette reopen the tab last viewed.
const require = createRequire(import.meta.url);
const prepare = createTypeScriptBuilder({ format: "cjs", external: ["vscode"] });
const { PromptShortcutStore } = await importTypeScript("src/infrastructure/vscode/settings/prompt-shortcut-store.ts");
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");

function memory() { const values = new Map(); return { get: key => structuredClone(values.get(key)), update: async (key, value) => { values.set(key, structuredClone(value)); } }; }

async function loadWindow() {
  const created = [];
  const vscode = {
    ViewColumn: { Active: -1 },
    env: { language: "ko" },
    Uri: { joinPath: (base, ...parts) => ({ fsPath: [base.fsPath, ...parts].join("/"), toString() { return this.fsPath; } }) },
    window: {
      createWebviewPanel() {
        const disposeListeners = [], receivers = [];
        const panel = { visible: true, posted: [], revealed: 0, webview: {
          cspSource: "vscode-resource:", asWebviewUri: uri => uri, html: "",
          onDidReceiveMessage(listener) { receivers.push(listener); return { dispose() {} }; },
          async postMessage(message) { panel.posted.push(message); return true; } },
          receive: async message => { for (const listener of receivers) await listener(message); },
          onDidDispose(listener) { disposeListeners.push(listener); return { dispose() {} }; },
          reveal() { panel.revealed++; }, dispose() { for (const listener of disposeListeners) listener(); } };
        created.push(panel);
        return panel;
      }
    },
    workspace: { fs: { readFile: async () => Buffer.from("<html><head></head><body></body></html>") } }
  };
  // The window and the store run in one realm, as in the extension host, so their errors are recognised as errors.
  const context = createContext({ Buffer, console, process, URL, setTimeout, clearTimeout, require: name => name === "vscode" ? vscode : require(name) });
  const run = async path => {
    const module = { exports: {} };
    context.module = module; context.exports = module.exports;
    runInContext(await prepare(path), context);
    return module.exports;
  };
  const { SecretManagerWindow } = await run("src/infrastructure/vscode/windows/secret-manager.ts");
  const { PromptShortcutStore: Store } = await run("src/infrastructure/vscode/settings/prompt-shortcut-store.ts");
  return { SecretManagerWindow, created, newStore: () => new Store(memory()) };
}
const broker = { onDidChange: () => ({ dispose() {} }), entries: () => [] };
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test("the store reports every successful save and delete to every subscriber, and nothing for a rejected one", async () => {
  const store = new PromptShortcutStore(memory());
  const seen = [], other = [];
  store.onDidChange(list => seen.push(list.map(item => item.name)));
  const subscription = store.onDidChange(list => other.push(list.length));
  await store.save({ id: "b", name: "회의 요약", body: "요약", revision: 0 });
  await store.save({ id: "a", name: "검토", body: "검토", revision: 0 });
  await assert.rejects(store.save({ id: "c", name: "회의 요약", body: "x", revision: 0 }), error => error.code === "name_taken");
  subscription.dispose();
  await store.delete("b", 1);
  assert.deepEqual(seen, [["회의 요약"], ["검토", "회의 요약"], ["검토"]], "sorted lists after each change");
  assert.deepEqual(other, [1, 2], "a disposed subscriber hears nothing more");
});

test("the Variables window saves with the shared store and hears saves made in a chat", async () => {
  const { SecretManagerWindow, created, newStore } = await loadWindow();
  const store = newStore();
  await SecretManagerWindow.open({ fsPath: "/ext" }, broker, store);
  const panel = created[0];
  const results = () => panel.posted.filter(message => message.type === "promptShortcuts.result");

  await panel.receive({ type: "promptShortcuts.list" });
  // Messages come from the window's own realm, so they are compared as JSON.
  assert.deepEqual(JSON.parse(JSON.stringify(results().at(-1))), { type: "promptShortcuts.result", shortcuts: [] });
  assert.equal(panel.posted.some(message => message.type === "variables.section"), false, "no section asked: the page keeps the tab last viewed");

  // Saved in the window: its own result carries action and id; the store's change event also reached every listener.
  const chats = [];
  store.onDidChange(list => chats.push(list.map(item => item.name).join("|")));
  await panel.receive(parseClientMessage({ type: "promptShortcuts.save", shortcut: { id: "w1", name: "배포 점검", body: "배포 전 점검", revision: 0 } }));
  assert.deepEqual(chats, ["배포 점검"], "an open chat's \"/\" list is refreshed");
  const saved = results().at(-1);
  assert.equal(saved.action, "save");
  assert.equal(saved.id, "w1");
  assert.equal(saved.error, undefined);

  // The same rules and texts as the chat editor: a taken name and a stale revision are refused.
  await panel.receive(parseClientMessage({ type: "promptShortcuts.save", shortcut: { id: "w2", name: "배포 점검", body: "x", revision: 0 } }));
  assert.equal(results().at(-1).error, "A shortcut with this name already exists");
  await panel.receive(parseClientMessage({ type: "promptShortcuts.delete", id: "w1", revision: 0 }));
  assert.equal(results().at(-1).error, "This shortcut changed in another chat; reopen it before deleting");

  // Saved in a chat (same store): the open window is updated at once without asking.
  const before = results().length;
  await store.save({ id: "c1", name: "회의 요약", body: "회의 내용을 요약하세요.", revision: 0 });
  assert.equal(results().length, before + 1);
  assert.equal(results().at(-1).shortcuts.map(item => item.name).join("|"), "배포 점검|회의 요약");
  assert.equal(results().at(-1).action, undefined, "a broadcast never settles the window's own pending request");

  await panel.receive(parseClientMessage({ type: "promptShortcuts.delete", id: "c1", revision: 1 }));
  assert.equal(results().at(-1).action, "delete");
  assert.equal(results().at(-1).shortcuts.map(item => item.name).join("|"), "배포 점검");
  panel.dispose();
});

test("a chat's menu opens the window on its own tab; reopening without a section keeps the tab last viewed", async () => {
  const { SecretManagerWindow, created } = await loadWindow();
  const store = new PromptShortcutStore(memory());
  const sections = () => created[0].posted.filter(message => message.type === "variables.section").map(message => message.section);

  // A new window: the tab is sent once the page asks for its first data.
  await SecretManagerWindow.open({ fsPath: "/ext" }, broker, store, "shortcuts");
  const panel = created[0];
  assert.deepEqual(sections(), []);
  await panel.receive({ type: "promptShortcuts.list" });
  await panel.receive({ type: "secret.list" });
  assert.deepEqual(sections(), ["shortcuts"], "sent once, not again for the second list");

  // An open, visible window switches at once.
  await SecretManagerWindow.open({ fsPath: "/ext" }, broker, store, "secrets");
  await settle();
  assert.equal(created.length, 1, "the one window is reused");
  assert.deepEqual(sections(), ["shortcuts", "secrets"]);

  // The settings tile and the command palette give no section: nothing is sent and the page keeps its own state.
  await SecretManagerWindow.open({ fsPath: "/ext" }, broker, store);
  await panel.receive({ type: "secret.list" });
  assert.deepEqual(sections(), ["shortcuts", "secrets"]);

  // A hidden window reloads its page when revealed, so the tab waits for that page's first request.
  panel.visible = false;
  await SecretManagerWindow.open({ fsPath: "/ext" }, broker, store, "shortcuts");
  await settle();
  assert.deepEqual(sections(), ["shortcuts", "secrets"]);
  panel.visible = true;
  await panel.receive({ type: "secret.list" });
  assert.deepEqual(sections(), ["shortcuts", "secrets", "shortcuts"]);
  panel.dispose();
});

test("control.view.open takes an optional Variables tab and rejects any other", () => {
  assert.deepEqual(parseClientMessage({ type: "control.view.open", view: "secrets" }), { type: "control.view.open", view: "secrets" });
  assert.deepEqual(parseClientMessage({ type: "control.view.open", view: "secrets", section: "shortcuts" }), { type: "control.view.open", view: "secrets", section: "shortcuts" });
  assert.deepEqual(parseClientMessage({ type: "control.view.open", view: "secrets", section: "secrets" }), { type: "control.view.open", view: "secrets", section: "secrets" });
  assert.equal(parseClientMessage({ type: "control.view.open", view: "secrets", section: "notes" }), undefined);
  assert.equal(parseClientMessage({ type: "control.view.open", view: "docs", section: "shortcuts" }), undefined);
});
