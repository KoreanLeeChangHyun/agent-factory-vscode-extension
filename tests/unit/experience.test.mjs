import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { readFile, stat, mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { importTypeScript, createTypeScriptBuilder } from "../support/import-typescript.mjs";

const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
const { parseDocumentContext, parseEvidenceSource } = await importTypeScript("src/common/types/document-context.ts");
const { executionArguments } = await importTypeScript("src/infrastructure/agent-factory/runtime/runtime-process.ts");

test("sync status protocol accepts read-only requests only", () => {
  const message = { type: "experience.request", requestId: 31, action: "sync-status", input: {} };
  assert.deepEqual(parseClientMessage(message), message);
  for (const input of [{ reconcile: true }, { hosts: ["codex"] }, { path: "../outside" }]) {
    assert.equal(parseClientMessage({ ...message, input }), undefined);
  }
  const apply = { type: "docs.sync.request", requestId: 32, planId: "a".repeat(64) };
  assert.deepEqual(parseClientMessage(apply), apply);
  for (const extra of [{ reconcile: true }, { hosts: ["claude"] }, { projectRoot: "/outside" }, { planId: "stale" }]) {
    assert.equal(parseClientMessage({ ...apply, ...extra }), undefined);
  }
});

test("document sync client reaches the real CLI, guards revisions and preserves independent edits", async t => {
  const { AgentFactoryClient } = await importTypeScript("src/infrastructure/agent-factory/runtime/agent-client.ts");
  const folder = await mkdtemp(join(tmpdir(), "af-sync-client-")); t.after(() => rm(folder, { recursive: true, force: true }));
  const root = join(folder, "project"), home = join(folder, "runtime");
  const plugin = fileURLToPath(new URL("../../../plugin/", import.meta.url));
  const file = join(root, "docs/skills/info-example/SKILL.md");
  await mkdir(dirname(file), { recursive: true }); await writeFile(file, "# Base\n");
  const environment = { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: join(plugin, "runtime") };
  delete environment.AGENT_FACTORY_CODEX_POOL;
  const binding = JSON.parse(execFileSync("python3", ["-c", "from storage import paths; from pathlib import Path; import sys,json; print(json.dumps(paths.resolve(Path(sys.argv[1]),create=True,home=Path(sys.argv[2]))))", root, home], { env: environment, encoding: "utf8" }));
  execFileSync("python3", [join(plugin, "scripts/sync_documents.py"), "--project-root", root, "--host", "codex"], { env: environment });
  await mkdir(join(root, ".claude"));
  const client = new AgentFactoryClient(join(plugin, "scripts/exec.py"), root, "python3");
  client.location = async () => binding;
  let data = await client.experience("sync-status", {});
  assert.deepEqual(data.syncHosts, ["codex"], "an unrelated host folder is not a write target");
  await writeFile(file, "# New\n");
  await assert.rejects(client.syncDocuments(data.syncPlanId), /plan|계획/i);
  data = await client.experience("sync-status", {});
  const result = await client.syncDocuments(data.syncPlanId);
  const target = join(root, ".codex/skills/info-example/SKILL.md");
  assert.equal(await readFile(target, "utf8"), "# New\n");
  assert.equal(result.hosts.find(row => row.host === "codex").state, "current");
  await assert.rejects(stat(join(root, ".claude/skills")), { code: "ENOENT" });
  await writeFile(target, "independent edit");
  data = await client.experience("sync-status", {});
  await assert.rejects(client.syncDocuments(data.syncPlanId), /Independent destination change/);
  assert.equal(await readFile(target, "utf8"), "independent edit");
});
const { mergePendingSends } = await importTypeScript("src/modules/chat/pending-sends.ts");
const revision = "a".repeat(64);
const source = { kind: "run", agentId: "main-a", runId: "run-before", document: "result", revision };
const context = { evidenceSelections: [source] };

test("evidence protocol rejects cross-project paths, forged actions and unpinned historical input", () => {
  const request = { type: "experience.request", requestId: 1, action: "read", input: { source } };
  assert.deepEqual(parseClientMessage(request), request);
  for (const action of ["publish", "write", "__proto__"]) assert.equal(parseClientMessage({ ...request, action }), undefined);
  for (const input of [{ source: { ...source, agentId: "../outside" } }, { source: { ...source, runId: "run-before\n" } },
    { source, projectRoot: "/outside" }, { source, offset: -1 }, { source, length: 0 }]) {
    assert.equal(parseClientMessage({ ...request, input }), undefined);
  }
  assert.equal(parseEvidenceSource({ kind: "document", path: "docs/../outside" }), undefined);
  assert.equal(parseDocumentContext({ evidenceSelections: [{ ...source, revision: undefined }] }), undefined);
  assert.equal(parseDocumentContext({ selections: [{ path: "docs/refined/a/SKILL.md", kind: "run" }] }), undefined);
  assert.deepEqual(parseDocumentContext(context), context);
});

test("composer execution preserves the exact evidence through parsing and CLI arguments", () => {
  const message = { type: "chat.send", id: "message-evidence", text: "이 근거로 수정해 주세요", attachments: [],
    execution: { taskMode: "direct", fast: false, goal: false, documentContext: context } };
  const parsed = parseClientMessage(message);
  assert.deepEqual(parsed.execution.documentContext, context);
  const args = executionArguments(parsed.execution);
  assert.deepEqual(JSON.parse(args[args.indexOf("--document-context-json") + 1]), context);
  assert.equal(parseClientMessage({ ...message, execution: { ...message.execution, documentContext: { evidenceSelections: [{ ...source, revision: "old" }] } } }), undefined);
});

test("queued messages cannot silently inherit a different evidence selection", () => {
  const first = { text: "first", attachments: [], execution: { taskMode: "direct", documentContext: context } };
  const second = { text: "second", attachments: [], execution: { taskMode: "direct" } };
  assert.throws(() => mergePendingSends([first, second]), /different evidence/);
  const merged = mergePendingSends([first, { ...first, text: "same context" }]);
  assert.deepEqual(merged.execution.documentContext, context);
});

test("large context selections use private temporary files and are cleaned after submission", async () => {
  const { AgentFactoryClient } = await importTypeScript("src/infrastructure/agent-factory/runtime/agent-client.ts");
  const client = new AgentFactoryClient("/unused/exec.py", "/unused/project");
  const original = ["send", "--document-context-json", JSON.stringify({ evidenceSelections: Array.from({ length: 2000 }, () => source) })];
  let file;
  client.command = async args => {
    assert.equal(args.includes("--document-context-json"), false);
    file = args[args.indexOf("--document-context-file") + 1];
    assert.equal(await readFile(file, "utf8"), original[2]);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal(await readFile(args[args.indexOf("--request-file") + 1], "utf8"), "exact request");
    return { accepted: true };
  };
  assert.deepEqual(await client.rawInputCommand(original, "exact request", []), { accepted: true });
  assert.equal(original[1], "--document-context-json", "input snapshot is unchanged");
  await assert.rejects(stat(file), { code: "ENOENT" });
});

test("control center binds searches and selections to its own project and only stages input", async () => {
  const require = createRequire(import.meta.url), module = { exports: {} };
  const code = await createTypeScriptBuilder({ format: "cjs", external: ["vscode"] })("src/infrastructure/vscode/windows/control-center-window.ts");
  runInNewContext(code, { module, exports: module.exports, require: name => name === "vscode" ? {} : require(name),
    console, process, Buffer, Error, setTimeout, clearTimeout, structuredClone });
  const calls = [], staged = [], replies = [];
  const access = {
    library: {},
    experience: async (...args) => { calls.push(args); return { title: "기존 해결 근거", documentContext: context }; },
    stageEvidence: async (...args) => { staged.push(args); return true; }
  };
  const windows = new module.exports.ControlCenterWindows({}, async () => [], async () => {}, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, access);
  const center = { closed: false, panel: { webview: { postMessage: async reply => replies.push(reply) } } };
  await windows.experience("/project", center, { type: "experience.request", requestId: 1, action: "runs", input: { query: "근거" } });
  assert.deepEqual(calls[0], ["/project", "runs", { query: "근거" }]);
  assert.equal(staged.length, 0);
  await windows.experience("/project", center, { type: "experience.request", requestId: 2, action: "use", input: { source } });
  assert.equal(calls[1][1], "select"); assert.equal(staged[0][0], "/project");
  assert.equal(JSON.stringify(staged[0][2]), JSON.stringify(context));
  assert.equal(replies.at(-1).data.staged, true);
  access.stageEvidence = async () => false;
  await windows.experience("/project", center, { type: "experience.request", requestId: 3, action: "use", input: { source } });
  assert.equal(replies.at(-1).data.staged, false, "cancelled chat choice is not success");
  access.experience = async () => { throw new Error("source changed"); };
  await windows.experience("/project", center, { type: "experience.request", requestId: 4, action: "use", input: { source } });
  assert.equal(replies.at(-1).error, "source changed"); assert.equal(staged.length, 1);
  let release, executions = 0;
  access.sync = async () => { executions++; return new Promise(resolve => { release = resolve; }); };
  const first = windows.syncDocuments("/project", center, { type: "docs.sync.request", requestId: 5, planId: "a".repeat(64) });
  const duplicate = windows.syncDocuments("/project", center, { type: "docs.sync.request", requestId: 6, planId: "a".repeat(64) });
  assert.equal(executions, 1, "duplicate messages share the running project sync");
  release({ hosts: [{ host: "codex", state: "current" }] });
  await Promise.all([first, duplicate]);
  assert.deepEqual(replies.slice(-2).map(reply => reply.requestId), [5, 6]);
  access.sync = async () => { throw new Error("conflict preserved"); };
  access.experience = async () => ({ hosts: [{ host: "codex", state: "conflict" }] });
  await windows.syncDocuments("/project", center, { type: "docs.sync.request", requestId: 7, planId: "b".repeat(64) });
  assert.equal(replies.at(-1).error, "conflict preserved");
  assert.equal(replies.at(-1).data.hosts[0].state, "conflict");
});
