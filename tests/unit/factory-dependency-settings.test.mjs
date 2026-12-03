import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const output = await build({
  stdin: { contents: `export { ProviderHub } from './src/infrastructure/vscode/chat/provider-hub';
    export { AgentFactoryClient } from './src/infrastructure/agent-factory/runtime/client/agent-client';
    export { configureFactorySoftware, defaultPythonCommand } from './src/infrastructure/agent-factory/providers/setup/process-environment';`,
    resolveDir: new URL("../../", import.meta.url).pathname, loader: "ts" },
  bundle: true, write: false, platform: "node", format: "cjs", target: "node18", external: ["vscode"]
});

function fixture() {
  const settings = new Map([["pythonPath", "/old/python"]]);
  const messages = [], probes = [], writes = [];
  let selected;
  const module = { exports: {} };
  const vscode = {
    ConfigurationTarget: { Global: 1 },
    workspace: { getConfiguration: () => ({
      get: key => settings.get(key),
      async update(key, value, scope) { writes.push({ key, value, scope }); if (value === undefined) settings.delete(key); else settings.set(key, value); }
    }) },
    window: { async showOpenDialog() { return selected === undefined ? undefined : [{ fsPath: selected }]; } }
  };
  const subprocess = { ...require("node:child_process"), execFile(file, args, options, callback) {
    probes.push([file, args]);
    if (file.includes("missing")) return callback(new Error("ENOENT"), "", "");
    const text = file.includes("git") ? "git version 2.43.0" : file.includes("node") ? "v24.1.0" : file.includes("npm") ? "11.0.0" : args[0] === "-c" ? "6.0.2" : "Python 3.12.3";
    callback(null, text, "");
  } };
  runInNewContext(output.outputFiles[0].text, {
    module, exports: module.exports, process, Buffer, console, setTimeout, clearTimeout,
    require: id => id === "vscode" ? vscode : id === "node:child_process" ? subprocess : require(id)
  });
  const hub = new module.exports.ProviderHub({
    context: {}, panels: () => [],
    post: async (_panel, message) => messages.push(message), broadcast: async message => messages.push(message)
  });
  return { settings, messages, probes, writes, api: module.exports, choose: path => { selected = path; },
    send: message => hub.handleMessage({ panel: {} }, message) };
}

test("manual dependency settings validate before saving and PyYAML uses the saved Python", async () => {
  const f = fixture();
  await f.send({ type: "providers.dependencies.configure", dependency: "python", path: "/tools with spaces/python3" });
  assert.deepEqual(f.writes, [{ key: "pythonPath", value: "/tools with spaces/python3", scope: 1 }]);
  assert.ok(f.probes.some(([file, args]) => file === "/tools with spaces/python3" && args[0] === "-c"));
  assert.equal(f.messages.at(-1).dependencies.find(item => item.id === "pyyaml").version, "6.0.2");
  for (const path of ["relative/python", "/missing/python", "/usr/bin/git"]) {
    await f.send({ type: "providers.dependencies.configure", dependency: "python", path });
    assert.equal(f.settings.get("pythonPath"), "/tools with spaces/python3");
    assert.match(f.messages.at(-1).dependencyErrors.python, /Could not verify/);
  }
  await f.send({ type: "providers.dependencies.configure", dependency: "python", path: "" });
  assert.equal(f.settings.has("pythonPath"), false);
  assert.equal(f.messages.at(-1).dependencyErrors.python, undefined);
  assert.equal(f.messages.at(-1).dependencies.find(item => item.id === "python").configuredPath, undefined);
});

test("an already connected runtime follows Python selection and automatic reset without rebinding its project", async t => {
  const { api } = fixture();
  const root = await mkdtemp(join(tmpdir(), "af-python-selection-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "conductor_queue.py"), "");
  const client = new api.AgentFactoryClient(join(root, "exec.py"), "/bound/project", "/old/python");
  client.location = async () => ({ home: "/runtime-home", projectId: "bound-project" });
  const before = await client.conductorQueueCommand();
  api.configureFactorySoftware({ python: "/new/environment/python" });
  const after = await client.conductorQueueCommand();
  assert.equal(before.executable, "/old/python");
  assert.equal(after.executable, "/new/environment/python");
  assert.equal(JSON.stringify(before.args), JSON.stringify(after.args));
  api.configureFactorySoftware({ python: "" });
  assert.equal((await client.conductorQueueCommand()).executable, api.defaultPythonCommand());
});

test("host file selection, cancellation and dependency-only rescan preserve settings correctly", async () => {
  const f = fixture();
  f.choose("/manual/git");
  await f.send({ type: "providers.dependencies.pick", dependency: "git" });
  assert.equal(f.settings.get("gitPath"), "/manual/git");
  f.choose(undefined);
  await f.send({ type: "providers.dependencies.pick", dependency: "git" });
  assert.equal(f.settings.get("gitPath"), "/manual/git");
  const count = f.writes.length;
  await f.send({ type: "providers.dependencies.detect" });
  assert.equal(f.writes.length, count);
  assert.equal(f.messages.at(-1).type, "providers.setup.state");
  const python = f.messages.at(-1).dependencies.find(item => item.id === "python");
  assert.equal(python.configuredPath, "/old/python");
  assert.ok(f.messages.at(-1).dependencies.some(item => item.id === "git" && item.configuredPath === "/manual/git"));
  assert.ok(f.probes.every(([, args]) => args[0] === "--version" || args[0] === "-c"));
});
