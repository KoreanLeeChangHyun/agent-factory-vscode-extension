import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function load(file) {
  const result = await build({ entryPoints: [new URL(`../../src/${file}`, import.meta.url).pathname],
    bundle: true, platform: "node", format: "esm", write: false,
    plugins: [{ name: "mocks", setup(b) {
      b.onResolve({ filter: /^vscode$/ }, () => ({ path: "vscode", namespace: "mock" }));
      b.onResolve({ filter: /^node:child_process$/ }, () => ({ path: "child_process", namespace: "mock" }));
      b.onLoad({ filter: /^vscode$/, namespace: "mock" }, () => ({ contents: `
        const mock = () => globalThis.desktopBotMock;
        export const env = new Proxy({}, { get: (_target, key) => mock().env[key] });
        export const workspace = new Proxy({}, { get: (_target, key) => mock().workspace[key] });
        export const window = { showInformationMessage: (...args) => mock().info(...args) };
        export const commands = { executeCommand: (...args) => mock().commands.push(args) };
        export const UIKind = { Desktop: 1, Web: 2 };
        export const Uri = {
          parse: value => { const url = new URL(value); const make = (query) => ({ scheme: url.protocol.slice(0, -1), authority: url.host, path: url.pathname, query,
            with: change => make(change.query ?? query), toString: () => url.protocol + "//" + url.host + url.pathname + (query ? "?" + query : "") }); return make(""); },
          joinPath: (base, ...parts) => ({ fsPath: [base.fsPath, ...parts].join("/") })
        };
      ` }));
      b.onLoad({ filter: /^child_process$/, namespace: "mock" }, () => ({ contents: `
        export function spawn(...args) { return globalThis.desktopBotMock.spawn(...args); }
      ` }));
    } }] });
  return import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].text).toString("base64"));
}

const policy = await load("modules/chat/desktop-bot.ts");
const { DesktopBotHost } = await load("infrastructure/vscode/chat/desktop-bot-host.ts");

test("only an Extension Host on the user's own desktop may start the bot app", function () {
  const base = { uiKind: "desktop", appDir: "/ext/desktop-bot", electron: "/ext/desktop-bot/node_modules/electron/dist/electron" };
  assert.deepEqual(policy.planDesktopBotLaunch({ ...base, remoteName: undefined }), { kind: "spawn", executable: base.electron, appDir: base.appDir });
  for (const remoteName of ["ssh-remote", "wsl", "dev-container", "codespaces", "tunnel"])
    assert.deepEqual(policy.planDesktopBotLaunch({ ...base, remoteName }), { kind: "guide", reason: "remote" }, remoteName);
  assert.deepEqual(policy.planDesktopBotLaunch({ ...base, remoteName: undefined, uiKind: "web" }), { kind: "guide", reason: "web" });
  assert.deepEqual(policy.planDesktopBotLaunch({ ...base, remoteName: undefined, electron: undefined }), { kind: "guide", reason: "not-installed" });
  assert.equal(policy.desktopBotCallbackClient("/desktop-bot/open", "client=chat-abcdefgh&windowId=2"), "chat-abcdefgh");
  assert.equal(policy.desktopBotCallbackClient("/desktop-bot/open", "client=../../x"), undefined);
  assert.equal(policy.desktopBotCallbackClient("/other", "client=chat-abcdefgh"), undefined);
});

function fixture({ remoteName, uiKind = 1, extensionPath = "/missing" } = {}) {
  const mock = { env: { remoteName, uiKind, uriScheme: "vscode", language: "ko", asExternalUri: async uri => uri.with({ query: uri.query + "&windowId=4" }) },
    workspace: { name: "agent-factory", workspaceFolders: [] }, spawned: [], messages: [], commands: [], posted: [], revealed: [],
    info: async (...args) => { mock.messages.push(args); return undefined; },
    spawn: (...args) => { mock.spawned.push(args); return { once() {}, unref() {} }; } };
  globalThis.desktopBotMock = mock;
  const panel = name => ({ title: name, viewColumn: 1, reveal: (...args) => mock.revealed.push([name, ...args]) });
  const panels = [{ panel: panel("Main") }, { panel: panel("Docs") }];
  const context = { extension: { id: "agent-factory.agent-factory-main-chat" }, extensionPath, extensionUri: { fsPath: extensionPath } };
  const host = new DesktopBotHost(context, () => panels, async (target, message) => { mock.posted.push([target.title, message]); });
  return { mock, panels, host };
}

test("each chat describes itself with its host kind and a callback routed back to its own window", async function () {
  const { mock, panels, host } = fixture({ remoteName: "ssh-remote" });
  const main = await host.config(panels[0]);
  const docs = await host.config(panels[1]);
  assert.equal(main.host, "ssh-remote");
  assert.equal(main.port, 47631);
  assert.equal(main.enabled, true);
  assert.notEqual(main.clientId, docs.clientId);
  assert.equal((await host.config(panels[0])).clientId, main.clientId, "the id is stable for a panel");
  assert.equal(main.callbackUri, `vscode://agent-factory.agent-factory-main-chat/desktop-bot/open?client=${main.clientId}&windowId=4`);
  const uri = { path: "/desktop-bot/open", query: `client=${docs.clientId}&windowId=4` };
  assert.equal(host.handleUri(uri), true);
  assert.deepEqual(mock.revealed, [["Docs", 1, false]]);
  host.handleMessage(panels[0], { type: "desktopBot.reveal" });
  assert.deepEqual(mock.revealed.at(-1), ["Main", 1, false]);
  assert.equal(host.handleUri({ path: "/elsewhere", query: "" }), false);
  globalThis.desktopBotMock.env.uiKind = 2;
  assert.equal((await host.config(panels[0])).enabled, false, "VS Code for the Web does not link");
});

test("a remote Extension Host never starts the display app and guides a local start instead", async function () {
  const root = await mkdtemp(join(tmpdir(), "af-desktop-bot-host-"));
  try {
    await mkdir(join(root, "desktop-bot", "node_modules", "electron", "dist"), { recursive: true });
    await writeFile(join(root, "desktop-bot", "node_modules", "electron", "path.txt"), "electron");
    await writeFile(join(root, "desktop-bot", "node_modules", "electron", "dist", "electron"), "");
    const remote = fixture({ remoteName: "ssh-remote", extensionPath: root });
    await remote.host.command("show");
    assert.equal(remote.mock.spawned.length, 0);
    assert.match(remote.mock.messages[0][0], /원격 작업 공간에서는 데스크톱 봇을 서버에서 실행하지 않습니다/);

    const local = fixture({ extensionPath: root });
    process.env.ELECTRON_RUN_AS_NODE = "1";
    await local.host.command("show");
    assert.equal(local.mock.spawned.length, 1);
    const [executable, args, options] = local.mock.spawned[0];
    assert.equal(executable, join(root, "desktop-bot", "node_modules", "electron", "dist", "electron"));
    assert.deepEqual(args, [join(root, "desktop-bot")]);
    assert.equal(options.shell, undefined);
    assert.equal(options.env.ELECTRON_RUN_AS_NODE, undefined, "the app starts as Electron, not Node");

    // Once a chat is linked, show/hide go to the running bot instead of starting anything.
    local.host.handleMessage(local.panels[1], { type: "desktopBot.status", connected: true, visible: false });
    await local.host.command("show");
    await local.host.command("hide");
    assert.equal(local.mock.spawned.length, 1);
    assert.deepEqual(local.mock.posted, [["Docs", { type: "desktopBot.command", action: "show" }], ["Docs", { type: "desktopBot.command", action: "hide" }]]);
  } finally {
    delete process.env.ELECTRON_RUN_AS_NODE;
    await rm(root, { recursive: true, force: true });
  }
});
