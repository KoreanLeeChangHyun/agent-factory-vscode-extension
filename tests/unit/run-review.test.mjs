import assert from "node:assert/strict";
import test from "node:test";
import { createTypeScriptImporter, importTypeScript } from "../support/import-typescript.mjs";

// Provider questions, task lists and run change review on the host (design-main-chat 29, references/questions-todos-changes.md):
// the webview's messages are validated, the plugin's records are read defensively, a run's diff opens in VS Code from
// the run's checkpoints, and a run that is not this chat's is refused.
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
const { readTodoItems, readChangedFiles } = await importTypeScript("src/protocol/features/run-review.ts");
const { readPermissionRequest, readPermissionEvent, readPermissionCapability } = await importTypeScript("src/common/permission-modes.ts");

const commands = [], providers = [];
const load = createTypeScriptImporter({ plugins: [{ name: "vscode", setup(build) {
  build.onResolve({ filter: /^vscode$/ }, () => ({ path: "vscode", namespace: "mock" }));
  build.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: `
    const uri = (fields) => ({ ...fields, toString() { return fields.scheme + ":" + fields.path + "?" + fields.query; } });
    export const Uri = { file: path => uri({ scheme: "file", path, query: "" }), from: fields => uri({ query: "", ...fields }) };
    export const commands = { executeCommand: async (...args) => { globalThis.runReviewCommands.push(args); } };
    export const workspace = { registerTextDocumentContentProvider: (scheme, provider) => { globalThis.runReviewProviders.push([scheme, provider]); return { dispose() {} }; } };
  ` }));
} }] });
globalThis.runReviewCommands = commands;
globalThis.runReviewProviders = providers;
const { requestRunChanges, openRunChange, CHANGE_SCHEME } = await load("src/infrastructure/vscode/chat/helper-changes.ts");

test("changes messages accept a run and a relative path only", () => {
  assert.deepEqual(parseClientMessage({ type: "changes.request", agentId: "main-1", runId: "run-1" }), { type: "changes.request", agentId: "main-1", runId: "run-1" });
  assert.deepEqual(parseClientMessage({ type: "changes.open", agentId: "main-1", runId: "run-1", path: "src/a.ts" }),
    { type: "changes.open", agentId: "main-1", runId: "run-1", path: "src/a.ts" });
  for (const path of ["/etc/passwd", "../outside.ts", "src/../../x", "C:\\x", "", "a\0b"]) {
    assert.equal(parseClientMessage({ type: "changes.open", agentId: "main-1", runId: "run-1", path }), undefined, path);
  }
  assert.equal(parseClientMessage({ type: "changes.request", agentId: "bad id", runId: "run-1" }), undefined);
});

test("question answers travel with permission.respond", () => {
  assert.deepEqual(parseClientMessage({ type: "permission.respond", agentId: "main-1", runId: "run-1", requestId: "perm-abc", decision: "answer",
    answers: { 1: ["설정"], 2: ["단위", "린트", ""] } }),
  { type: "permission.respond", agentId: "main-1", runId: "run-1", requestId: "perm-abc", decision: "answer", answers: { 1: ["설정"], 2: ["단위", "린트"] } });
  assert.equal(parseClientMessage({ type: "permission.respond", agentId: "main-1", runId: "run-1", requestId: "perm-abc", decision: "decline" }).decision, "decline");
});

test("a question request needs well-formed questions", () => {
  const request = { id: "perm-q1", kind: "question", choices: ["answer", "decline"], agentId: "main-1", runId: "run-1",
    questions: [{ id: "1", header: "범위", text: "어디부터?", options: [{ label: "설정", description: "자주 씀" }, { label: "기록" }], multiSelect: true }] };
  assert.deepEqual(readPermissionRequest(request).questions, [{ id: "1", header: "범위", text: "어디부터?",
    options: [{ label: "설정", description: "자주 씀" }, { label: "기록" }], multiSelect: true, secret: false }]);
  assert.equal(readPermissionRequest({ ...request, questions: [{ id: "1", text: "", options: [] }] }), undefined);
  assert.equal(readPermissionRequest({ ...request, questions: [] }), undefined);
  assert.deepEqual(readPermissionEvent({ type: "permissionResolved", id: "perm-q1", decision: "answer", answers: { 1: ["설정"] } }),
    { kind: "resolved", id: "perm-q1", decision: "answer", source: "user", answers: { 1: ["설정"] } });
  assert.equal(readPermissionCapability({ modes: [], questions: false }).questions, false);
  assert.equal(readPermissionCapability({ modes: ["default"], questions: true }).questions, true);
});

test("task lists and changed files drop malformed rows", () => {
  assert.deepEqual(readTodoItems([{ text: "구조 확인", status: "completed" }, { text: "수정", status: "in_progress", activeForm: "수정 중" },
    { text: "", status: "pending" }, { text: "검사", status: "done" }, null]),
  [{ text: "구조 확인", status: "completed" }, { text: "수정", status: "in_progress", activeForm: "수정 중" }]);
  assert.equal(readTodoItems("x"), undefined);
  assert.deepEqual(readChangedFiles([{ path: "a.ts", status: "M", additions: 3, deletions: 1 }, { path: "b.png", status: "A", binary: true },
    { path: "" }, { path: "c.ts", additions: -1, deletions: 2 }]),
  [{ path: "a.ts", status: "M", additions: 3, deletions: 1 }, { path: "b.png", status: "A", binary: true }, { path: "c.ts", status: "M" }]);
});

function harness(runs, { parent } = {}) {
  const posted = [], calls = [];
  const client = {
    async runChanges(agentId, runId, file) { calls.push([agentId, runId, file]); return runs(file); },
    async latestRunInfo() { return parent ? { parentAgentId: parent } : {}; }
  };
  const host = { post: async (_panel, message) => { posted.push(message); }, connectPanelRuntime: async () => ({ available: true, client }) };
  const managed = { panel: {}, state: { agentId: "main-1" }, disposed: false };
  return { host, managed, posted, calls };
}

test("changes.request answers with the run's files or its reason code", async () => {
  const ok = harness(() => ({ available: true, files: [{ path: "src/a.ts", status: "M", additions: 2, deletions: 1 }] }));
  await requestRunChanges(ok.host, ok.managed, { type: "changes.request", agentId: "main-1", runId: "run-1" });
  assert.deepEqual(ok.posted, [{ type: "changes.result", agentId: "main-1", runId: "run-1", available: true, files: [{ path: "src/a.ts", status: "M", additions: 2, deletions: 1 }] }]);
  const missing = harness(() => ({ available: false, reason: "no checkpoint", code: "missing", files: [] }));
  await requestRunChanges(missing.host, missing.managed, { type: "changes.request", agentId: "main-1", runId: "run-1" });
  assert.deepEqual(missing.posted[0], { type: "changes.result", agentId: "main-1", runId: "run-1", available: false, reason: "no checkpoint", code: "missing", files: [] });
});

test("a helper's run opens; another chat's run is refused", async () => {
  const helper = harness(() => ({ available: true, files: [{ path: "a.ts", status: "M" }] }), { parent: "main-1" });
  await requestRunChanges(helper.host, helper.managed, { type: "changes.request", agentId: "work-helper", runId: "run-h" });
  assert.equal(helper.posted[0].available, true);
  const foreign = harness(() => ({ available: true, files: [] }), { parent: "main-other" });
  await requestRunChanges(foreign.host, foreign.managed, { type: "changes.request", agentId: "work-helper", runId: "run-h" });
  assert.equal(foreign.posted[0].available, false);
  assert.deepEqual(foreign.calls, [], "the runtime is never asked for a run that is not this chat's");
});

test("changes.open shows the run's before and after in a read-only diff", async () => {
  const sides = { before: { available: true, exists: true, content: "old\n" }, after: { available: true, exists: true, content: "new\n" } };
  const run = harness(file => sides[file.side]);
  commands.length = 0;
  await openRunChange(run.host, run.managed, { type: "changes.open", agentId: "main-1", runId: "run-1", path: "src/a.ts" });
  assert.equal(commands.length, 1);
  const [command, before, after, title] = commands[0];
  assert.equal(command, "vscode.diff");
  assert.equal(before.scheme, CHANGE_SCHEME);
  assert.match(title, /a\.ts/);
  const provider = providers.find(([scheme]) => scheme === CHANGE_SCHEME)[1];
  assert.equal(provider.provideTextDocumentContent(before), "old\n");
  assert.equal(provider.provideTextDocumentContent(after), "new\n");
  // A file the run created has an empty before side; a failure becomes a notice, not a thrown error.
  const created = harness(file => file.side === "before" ? { available: true, exists: false } : { available: true, exists: true, content: "x" });
  await openRunChange(created.host, created.managed, { type: "changes.open", agentId: "main-1", runId: "run-1", path: "src/new.ts" });
  assert.equal(provider.provideTextDocumentContent(commands.at(-1)[1]), "");
  const failed = harness(() => ({ available: false, reason: "no checkpoint" }));
  await openRunChange(failed.host, failed.managed, { type: "changes.open", agentId: "main-1", runId: "run-1", path: "src/a.ts" });
  assert.equal(failed.posted[0].type, "host.notice");
  assert.match(failed.posted[0].text, /no checkpoint/);
});
