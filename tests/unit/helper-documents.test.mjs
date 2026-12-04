import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { createTypeScriptBuilder, importTypeScript } from "../support/import-typescript.mjs";
import { usePluginRuns } from "../support/plugin-runs.mjs";

// The owner window shows a helper's request and report together in a modal (Human 2026-11-18, message 993f673e; before,
// 2026-11-16, message 83787851, each opened in an editor). The webview sends only the helper and run IDs; the host takes
// the paths from the runtime store's record of that run, refuses any other path and answers with the files' text.
const require = createRequire(import.meta.url);
const prepare = createTypeScriptBuilder({ format: "cjs", external: ["vscode"] });
const bundle = await prepare("src/infrastructure/vscode/windows/control-center-window.ts");
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
const settle = async () => { for (let index = 0; index < 12; index++) await new Promise(resolve => setTimeout(resolve, 0)); };

function fixture(runDocument) {
  const commands = [], opened = [], panels = [], reads = [];
  const vscode = {
    ViewColumn: { Active: -1, Beside: -2 },
    Uri: { file: path => ({ fsPath: path, scheme: "file" }) },
    commands: { async executeCommand(command, uri) { commands.push([command, uri?.fsPath]); } },
    window: {
      tabGroups: { all: [], activeTabGroup: undefined, async close() { return true; } },
      async showTextDocument(document, options) { opened.push([document.fsPath, options?.preview]); },
      createWebviewPanel(viewType, title) {
        let receive;
        const panel = { viewType, title, messages: [], viewColumn: 1, visible: true, active: true,
          webview: { onDidReceiveMessage(listener) { receive = listener; return { dispose() {} }; }, async postMessage(message) { panel.messages.push(message); return true; } },
          onDidDispose() { return { dispose() {} }; }, onDidChangeViewState() { return { dispose() {} }; }, reveal() {}, dispose() {},
          send(message) { receive?.(message); } };
        panels.push(panel); return panel;
      }
    },
    workspace: { workspaceFolders: [{ uri: { fsPath: "/projects/A" } }], async openTextDocument(uri) { return uri; } }
  };
  const module = { exports: {} };
  runInNewContext(bundle, { module, exports: module.exports, Buffer, console, process, setTimeout, clearTimeout,
    setInterval() { return { unref() {} }; }, clearInterval() {}, require: name => name === "vscode" ? vscode : require(name) });
  const team = { async roster() { return { status: "ok", workers: [] }; }, async history() { return { status: "ok", tasks: [] }; },
    async runDocument(root, agentId, runId, document) { reads.push([agentId, runId, document]); return runDocument(agentId, runId, document); } };
  const windows = new module.exports.ControlCenterWindows({ localResourceRoots: [], async render() { return "<html></html>"; } }, async () => [], async () => {}, undefined, undefined, team);
  return { windows, commands, opened, panels, reads };
}
// Messages come from the bundle's own context; JSON gives plain objects to compare.
const answers = panel => JSON.parse(JSON.stringify(panel.messages.filter(message => message.type === "work.helper.report.result")));

// A store laid out as the runtime keeps it: <agents>/<agent>/runs/<run>/{request,result}.md.
async function recordStore(t) {
  const home = await mkdtemp(join(tmpdir(), "af-helper-report-")); t.after(() => rm(home, { recursive: true, force: true }));
  const store = join(home, "agents");
  const write = async (agentId, runId, files) => { const run = join(store, agentId, "runs", runId); await mkdir(run, { recursive: true });
    for (const [name, text] of Object.entries(files)) await writeFile(join(run, name + ".md"), text); };
  await write("helper-1", "run-1", { request: "Title: 화면 고치기\n\n## Goal\n\n| 항목 | 값 |\n|---|---|\n| 줄 | 1 |\n", result: "# 결과\n\n- 끝났습니다\n" });
  await write("helper-1", "run-working", { request: "Title: 아직 일하는 중\n" });
  const recorded = (agentId, runId, document) => { const path = join(store, agentId, "runs", runId, document + ".md");
    return ({ "helper-1/run-1/request": 1, "helper-1/run-1/result": 1, "helper-1/run-working/request": 1 })[[agentId, runId, document].join("/")] ? path : undefined; };
  return { home, store, recorded };
}

test("the validator takes the helper report message by helper and run IDs and rejects anything else", () => {
  assert.deepEqual(parseClientMessage({ type: "work.helper.report", agentId: "work-a04-helper-docs-20261116", runId: "run-20261115T161231115697Z-a4ef10af" }),
    { type: "work.helper.report", agentId: "work-a04-helper-docs-20261116", runId: "run-20261115T161231115697Z-a4ef10af" });
  const extra = parseClientMessage({ type: "work.helper.report", agentId: "helper-1", runId: "run-1", path: "/etc/passwd", document: "receipt" });
  assert.deepEqual(extra, { type: "work.helper.report", agentId: "helper-1", runId: "run-1" }, "A path or document the webview adds is dropped");
  for (const bad of [
    { agentId: "../helper", runId: "run-1" },
    { agentId: "helper-1", runId: "runs/../../x" },
    { agentId: "helper-1", runId: ".." },
    { agentId: "helper-1", runId: "" },
    { agentId: "helper/1", runId: "run-1" },
    { agentId: "helper-1" },
    { agentId: 1, runId: "run-1" }
  ]) assert.equal(parseClientMessage({ type: "work.helper.report", ...bad }), undefined, JSON.stringify(bad));
  assert.equal(parseClientMessage({ type: "work.helper.document", agentId: "helper-1", runId: "run-1", document: "request" }), undefined,
    "The editor-tab message is gone; nothing else used it");
});

test("the owner window answers with the run's own request and report, read whole, and opens no editor", async t => {
  const { recorded } = await recordStore(t);
  const f = fixture(recorded); t.after(() => f.windows.dispose());
  await f.windows.open("/projects/A", undefined, "flow");
  const panel = f.panels.at(-1);
  panel.send({ type: "work.helper.report", agentId: "helper-1", runId: "run-1" }); await settle();
  assert.deepEqual(answers(panel), [{ type: "work.helper.report.result", agentId: "helper-1", runId: "run-1",
    request: "Title: 화면 고치기\n\n## Goal\n\n| 항목 | 값 |\n|---|---|\n| 줄 | 1 |\n", result: "# 결과\n\n- 끝났습니다\n" }]);
  assert.deepEqual(f.reads, [["helper-1", "run-1", "request"], ["helper-1", "run-1", "result"]]);
  // A helper still at work has its request and no report yet.
  panel.send({ type: "work.helper.report", agentId: "helper-1", runId: "run-working" }); await settle();
  assert.deepEqual(answers(panel).at(-1), { type: "work.helper.report.result", agentId: "helper-1", runId: "run-working", request: "Title: 아직 일하는 중\n" });
  assert.deepEqual([f.commands, f.opened], [[], []], "Nothing opens in the editor");
  assert.equal(panel.messages.filter(message => message.type === "host.notice").length, 0);
});

test("a large report is sent whole, without a size limit", async t => {
  const { store } = await recordStore(t);
  const run = join(store, "helper-2", "runs", "run-big"); await mkdir(run, { recursive: true });
  const big = "# 큰 보고서\n\n" + "| a | b |\n|---|---|\n" + "| 줄 | 값 |\n".repeat(200000);
  await writeFile(join(run, "request.md"), "Title: 큰 요청\n"); await writeFile(join(run, "result.md"), big);
  const f = fixture((agentId, runId, document) => agentId === "helper-2" ? join(run, document + ".md") : undefined); t.after(() => f.windows.dispose());
  await f.windows.open("/projects/A", undefined, "flow");
  f.panels.at(-1).send({ type: "work.helper.report", agentId: "helper-2", runId: "run-big" }); await settle();
  assert.equal(answers(f.panels.at(-1)).at(-1).result, big);
});

test("an unknown run or a path outside the run's record is refused with an error and nothing is read", async t => {
  const { recorded, home } = await recordStore(t);
  const f = fixture(recorded); t.after(() => f.windows.dispose());
  await f.windows.open("/projects/A", undefined, "flow");
  const panel = f.panels.at(-1);
  panel.send({ type: "work.helper.report", agentId: "helper-1", runId: "run-missing" }); await settle();
  const missing = answers(panel).at(-1);
  assert.equal(missing.request, undefined); assert.equal(missing.result, undefined);
  assert.match(missing.error, /run-missing/);
  // An ID that could leave the run's folder never reaches the store.
  const reads = f.reads.length;
  panel.send({ type: "work.helper.report", agentId: "../helper-1", runId: "run-1" }); await settle();
  assert.equal(f.reads.length, reads, "Invalid messages are dropped before any lookup");
  // A secret beside the store, which a wrong resolution could name.
  await writeFile(join(home, "secret.md"), "secret");
  for (const wrong of [join(home, "secret.md"), join(home, "agents", "other", "runs", "run-1", "request.md"),
    join(home, "agents", "helper-1", "runs", "run-1", "..", "..", "..", "..", "secret.md"), "relative/helper-1/runs/run-1/request.md"]) {
    for (const document of ["request", "result"]) {
      const g = fixture((agentId, runId, asked) => asked === document ? wrong : recorded(agentId, runId, asked)); t.after(() => g.windows.dispose());
      await g.windows.open("/projects/A", undefined, "flow");
      const other = g.panels.at(-1);
      other.send({ type: "work.helper.report", agentId: "helper-1", runId: "run-1" }); await settle();
      const answer = answers(other).at(-1);
      assert.ok(answer?.error && answer.request === undefined && answer.result === undefined, wrong + " " + document + " " + JSON.stringify(answer));
      assert.ok(!JSON.stringify(other.messages).includes("secret\""), "The refused file's text is never sent");
    }
  }
});

test("the runtime reader resolves only an existing run file inside the managed records", async t => {
  const { AgentFactoryClient } = await importTypeScript("src/infrastructure/agent-factory/runtime/client/agent-client.ts");
  const root = await mkdtemp(join(tmpdir(), "af-helper-docs-")); t.after(() => rm(root, { recursive: true, force: true }));
  const agentsRoot = join(root, "agents"), run = join(agentsRoot, "helper-1", "runs", "run-1");
  await mkdir(run, { recursive: true });
  await writeFile(join(run, "request.md"), "# 요청서\n");
  const outside = join(root, "outside", "runs", "run-2"); await mkdir(outside, { recursive: true }); await writeFile(join(outside, "result.md"), "secret");
  await symlink(join(root, "outside"), join(agentsRoot, "linked"));
  const client = usePluginRuns(new AgentFactoryClient(join(root, "exec.py"), root, process.execPath));
  client.location = async () => ({ home: root, projectId: "project-test", agentsRoot });
  assert.equal(await client.teamRunDocument("helper-1", "run-1", "request"), join(run, "request.md"));
  assert.equal(await client.teamRunDocument("helper-1", "run-1", "result"), undefined, "A report not written yet is absent");
  assert.equal(await client.teamRunDocument("helper-1", "run-none", "request"), undefined, "An unknown run is absent");
  assert.equal(await client.teamRunDocument("../outside", "run-2", "result"), undefined, "A path step is never an ID");
  await assert.rejects(client.teamRunDocument("linked", "run-2", "result"), "A linked folder out of the records is refused");
});
