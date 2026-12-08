import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { build } from "esbuild";

// Performance J (2026-12-09): the runtime connection is checked again every 30 s. A new client each time dropped every read
// cache it held, so the project's shown runs and sessions (about 20 of each) were read again in full every 30 s. The check
// still runs; while the plugin is the same at the same path, the same client goes on.
const require = createRequire(import.meta.url);
const disposable = () => ({ dispose() {} });
const externals = new Set(["../infrastructure/vscode/chat/panels/chat-panel-manager", "../infrastructure/vscode/chat/panels/chat-template-renderer",
  "../infrastructure/agent-factory/plugin/plugin-locator", "../infrastructure/agent-factory/runtime/client/agent-client"]);
const output = await build({ entryPoints: [new URL("../../src/core/container.ts", import.meta.url).pathname],
  bundle: true, write: false, platform: "node", format: "cjs", external: ["vscode"],
  plugins: [{ name: "fixture-runtime", setup(builder) {
    builder.onResolve({ filter: /.*/ }, args => externals.has(args.path) ? { path: args.path, external: true } : undefined);
  } }] });

function fixture() {
  let now = 1_000_000, execPath = "/fixture/1/exec.py", available = true, created = 0, diagnosed = 0;
  const listeners = [];
  const vscode = { ExtensionMode: { Development: 2 }, Uri: { file(fsPath) { return { fsPath }; } },
    workspace: { workspaceFolders: [{ uri: { fsPath: "/projects/A" } }], getConfiguration() { return { get(_key, fallback) { return fallback; } }; },
      onDidChangeConfiguration(listener) { listeners.push(listener); return disposable(); } } };
  class FixtureDate extends Date { static now() { return now; } }
  const factoryModule = { exports: {} };
  runInNewContext(output.outputFiles[0].text, { module: factoryModule, exports: factoryModule.exports, console, process, Date: FixtureDate,
    Buffer, URL, setTimeout, clearTimeout, setInterval: () => ({ unref() {} }), clearInterval() {}, require(name) {
      if (name === "vscode") return vscode;
      if (name.endsWith("/chat-panel-manager")) return { ChatPanelManager: class { constructor(_context, _templates, _status, connect) { this.connect = connect; } ensureManagedSoftware() { return Promise.resolve(); } refreshFactoryDependencies() {} } };
      if (name.endsWith("/chat-template-renderer")) return { ChatTemplateRenderer: class {} };
      if (name.endsWith("/plugin-locator")) return { async locateAgentFactoryExec() { return { available: true, execPath }; } };
      if (name.endsWith("/agent-client")) return { AgentFactoryClient: class {
        constructor(exec) { this.exec = exec; created += 1; }
        async diagnose() { diagnosed += 1; return available ? { available: true } : { available: false, diagnostic: "unavailable" }; } } };
      return require(name);
    } });
  const { chatPanels } = factoryModule.exports.createContainer({ subscriptions: [], extensionUri: vscode.Uri.file("/extension"), extension: { packageJSON: { version: "1.0.28" } } });
  return { connect: root => chatPanels.connect(root), advance: ms => { now += ms; }, move: path => { execPath = path; }, fail: value => { available = !value; },
    counts: () => ({ created, diagnosed }) };
}

test("a connection checked again keeps its client while the plugin is the same at the same path", async () => {
  const f = fixture();
  const first = await f.connect("/projects/A");
  f.advance(10_000);
  assert.equal((await f.connect("/projects/A")).client, first.client);
  assert.deepEqual(f.counts(), { created: 1, diagnosed: 1 }, "within 30 s the connection is not checked again");
  f.advance(30_000);
  assert.equal((await f.connect("/projects/A")).client, first.client, "the same client goes on after the check");
  assert.deepEqual(f.counts(), { created: 1, diagnosed: 2 }, "the check itself still runs");
  f.move("/fixture/2/exec.py");
  f.advance(30_000);
  const moved = await f.connect("/projects/A");
  assert.notEqual(moved.client, first.client, "an updated or moved plugin gets a new client");
  assert.equal(moved.client.exec, "/fixture/2/exec.py");
});

test("a failed check drops the kept client, so the next working check starts a new one", async () => {
  const f = fixture();
  const first = await f.connect("/projects/A");
  f.fail(true);
  f.advance(30_000);
  assert.equal((await f.connect("/projects/A")).available, false);
  f.fail(false);
  const next = await f.connect("/projects/A");
  assert.equal(next.available, true);
  assert.notEqual(next.client, first.client);
  assert.deepEqual(f.counts(), { created: 2, diagnosed: 3 });
});
