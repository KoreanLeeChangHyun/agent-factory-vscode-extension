import assert from "node:assert/strict";
import test from "node:test";
import { createTypeScriptImporter, importTypeScript } from "../support/import-typescript.mjs";

// A question's checkpoint (Human 2026-12-08 interview answer 5): the host previews, asks the Human in a modal dialog
// every time, and only then rewinds; the rewind offers its undo, which is confirmed the same way.
const load = createTypeScriptImporter({ plugins: [{ name: "vscode", setup(build) {
  build.onResolve({ filter: /^vscode$/ }, () => ({ path: "vscode", namespace: "mock" }));
  build.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: `
    const dialogs = () => globalThis.rewindDialogs;
    export const window = {
      showWarningMessage: async (text, options, ...choices) => { dialogs().shown.push({ kind: "warning", text, options, choices }); return dialogs().answers.shift(); },
      showInformationMessage: async (text, ...choices) => { dialogs().shown.push({ kind: "information", text, choices }); return dialogs().answers.shift(); },
      showErrorMessage: async text => { dialogs().shown.push({ kind: "error", text }); return undefined; }
    };
  ` }));
} }] });
const { rewindQuestion, rewindDialog, undoDialog } = await load("src/infrastructure/vscode/windows/question-rewind.ts");
const settle = async () => { for (let round = 0; round < 20; round++) await new Promise(resolve => setImmediate(resolve)); };

function fixture({ preview, applied, undoPreview, undoApplied, blocked, answers }) {
  const calls = [], posts = [], restored = [], changed = [];
  globalThis.rewindDialogs = { shown: [], answers: [...answers] };
  const client = {
    chatSessionIds: async owner => [owner, "main-other"],
    rewindCheckpoint: async (agent, run, scope, apply) => { calls.push(["checkpoint", agent, run, scope, apply]); return apply ? applied : preview; },
    undoRewind: async (agent, id, apply) => { calls.push(["undo", agent, id, apply]); return apply ? undoApplied : undoPreview; }
  };
  const managed = { panel: {}, state: { agentId: "main-a", role: "main", conversationId: "conversation-1" },
    controller: { conversationChangeBlocked: () => blocked, conversationChanged: () => changed.push(true) } };
  const host = { connectPanelRuntime: async () => ({ available: true, client }), post: async (_panel, message) => { posts.push(message); },
    rememberAgent: async state => { restored.push(["remember", state.conversationId]); },
    restoreConversationHistory: async () => { restored.push(["history"]); } };
  return { host, managed, calls, posts, restored, changed, dialogs: globalThis.rewindDialogs };
}

const preview = { applied: false, files: { files: [{ path: "src/a.ts", change: "M" }, { path: "src/new.ts", change: "A" }], conflicts: [{ path: "README.md", change: "M" }] },
  conversation: { undoneRuns: ["run-2", "run-3"] } };

test("nothing is rewound unless the Human confirms the dialog", async () => {
  const t = fixture({ preview, answers: [undefined] });
  await rewindQuestion(t.host, t.managed, "run-2");
  assert.deepEqual(t.calls, [["checkpoint", "main-a", "run-2", "both", false]], "only the preview ran");
  const dialog = t.dialogs.shown[0];
  assert.equal(dialog.options.modal, true);
  assert.deepEqual(dialog.choices, ["Rewind files and conversation", "Rewind conversation only", "Rewind files only"]);
  for (const text of ["src/a.ts — earlier content", "src/new.ts — added file removed", "README.md", "2 turns", "Undo rewind"]) assert.ok(dialog.options.detail.includes(text), text);
  assert.deepEqual(t.posts, []);
});

test("a confirmed rewind changes the chosen parts, tells the view and offers an undo that is confirmed again", async () => {
  const t = fixture({ preview, answers: ["Rewind files and conversation", "Undo rewind", "Restore"],
    applied: { applied: true, rewindId: "rewind-1", files: { files: preview.files.files, conflicts: [] }, conversation: { undoneRuns: ["run-2", "run-3"], conversationId: "conversation-2" } },
    undoPreview: { applied: false, files: { files: [{ path: "src/a.ts", change: "M" }], conflicts: [] }, conversation: { restorable: true, conversationId: "conversation-1" } },
    undoApplied: { applied: true, files: { files: [{ path: "src/a.ts", change: "M" }], conflicts: [] }, conversation: { restorable: true, conversationId: "conversation-1", restored: true } } });
  await rewindQuestion(t.host, t.managed, "run-2");
  await settle();
  assert.deepEqual(t.calls, [["checkpoint", "main-a", "run-2", "both", false], ["checkpoint", "main-a", "run-2", "both", true],
    ["undo", "main-a", "rewind-1", false], ["undo", "main-a", "rewind-1", true]]);
  assert.deepEqual(t.posts.map(message => message.type), ["conversation.edited", "conversation.rebound"]);
  assert.deepEqual(t.posts[0], { type: "conversation.edited", agentId: "main-a", conversationId: "conversation-2", undoneRuns: ["run-2", "run-3"], questionRunId: "run-2" });
  assert.equal(t.posts[1].conversationId, "conversation-1");
  assert.deepEqual(t.restored, [["remember", "conversation-2"], ["remember", "conversation-1"], ["history"]]);
  assert.equal(t.changed.length, 2, "the controller forgets the observed conversation each time");
  const confirmations = t.dialogs.shown.filter(dialog => dialog.kind === "warning");
  assert.equal(confirmations.length, 2, "the rewind and its undo are each confirmed");
  assert.ok(confirmations[1].options.modal && confirmations[1].options.detail.includes("continues from before the rewind"));
  assert.deepEqual(confirmations[1].choices, ["Restore"]);
});

test("a files-only rewind leaves the conversation and the view alone; a busy chat is refused before any preview", async () => {
  const files = fixture({ preview, answers: ["Rewind files only", undefined], applied: { applied: true, rewindId: "rewind-2", files: preview.files, conversation: undefined } });
  await rewindQuestion(files.host, files.managed, "run-2", "main-other");
  await settle();
  assert.deepEqual(files.calls.at(-1), ["checkpoint", "main-other", "run-2", "files", true]);
  assert.deepEqual(files.posts, []);
  const busy = fixture({ preview, blocked: "Finish or cancel the current run first.", answers: [] });
  await rewindQuestion(busy.host, busy.managed, "run-2");
  assert.deepEqual(busy.calls, []);
  assert.match(busy.dialogs.shown[0].text, /current run/);
  const stranger = fixture({ preview, answers: [] });
  await rewindQuestion(stranger.host, stranger.managed, "run-2", "main-elsewhere");
  assert.deepEqual(stranger.calls, [], "a session outside this chat is never rewound");
});

test("the dialog explains what cannot be rewound and offers only what can", () => {
  const noFiles = rewindDialog({ applied: false, files: { files: [], conflicts: [], error: { code: "rewind_checkpoint_missing", message: "x" } },
    conversation: { undoneRuns: [], error: { code: "edit_target_stale", message: "y" } } });
  assert.deepEqual(noFiles.choices, []);
  assert.match(noFiles.detail, /no file checkpoint/);
  assert.match(noFiles.detail, /no longer in the current conversation/);
  const native = rewindDialog({ applied: false, files: { files: [{ path: "a.txt" }], conflicts: [], limitation: "Claude restores only…" }, conversation: { undoneRuns: ["run-1"] } });
  assert.match(native.detail, /shell commands stay/);
  assert.equal(undoDialog({ applied: false, files: { files: [], conflicts: [{ path: "a.txt", change: "M" }] }, conversation: { restorable: false, reason: "sent_since" } }), undefined,
    "an undo with nothing to put back asks nothing");
  const many = rewindDialog({ applied: false, files: { files: Array.from({ length: 15 }, (_, index) => ({ path: `f${index}.txt`, change: "M" })), conflicts: [] } });
  assert.match(many.detail, /and 3 more/);
});

test("the runtime client sends the checkpoint and undo commands and keeps the plugin's error code", async () => {
  const { rewindCheckpoint, undoRewind, RewindError } = await importTypeScript("src/infrastructure/agent-factory/runtime/client/conversations.ts");
  const runs = [];
  let reply;
  const client = { projectRoot: "/project", location: async () => ({ home: "/home/.agent-factory", projectId: "project-1" }),
    scriptProcess: async (script, args) => { runs.push([script, ...args]); return reply; },
    state: { invalidateCapabilities() {}, clearRunViews() {} } };
  reply = { exitCode: 0, stderr: "", stdout: JSON.stringify({ kind: "rewind-checkpoint-result", applied: true, rewindId: "rewind-20261208T1-ab",
    files: { files: [{ path: "a.txt", change: "M" }], conflicts: [] }, conversation: { undoneRuns: ["run-2", "../bad"], conversationId: "conversation-9" } }) };
  const result = await rewindCheckpoint(client, "main-a", "run-2", "both", true);
  assert.deepEqual(runs[0], ["rewind.py", "checkpoint", "--project-root", "/project", "--runtime-home", "/home/.agent-factory", "--project-id", "project-1",
    "--agent", "main-a", "--to-run", "run-2", "--scope", "both", "--apply"]);
  assert.deepEqual(result.conversation, { undoneRuns: ["run-2"], conversationId: "conversation-9" });
  reply = { exitCode: 1, stderr: "", stdout: JSON.stringify({ kind: "error", error: { code: "rewind_agent_busy", message: "Wait" } }) };
  await assert.rejects(undoRewind(client, "main-a", "rewind-1", false), error => error instanceof RewindError && error.code === "rewind_agent_busy");
  await assert.rejects(rewindCheckpoint(client, "main-a", "../run", "both", false), /Invalid rewind point/);
});

test("the view's rewind request names a run and, at most, a session", async () => {
  const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
  assert.deepEqual(parseClientMessage({ type: "chat.rewind", runId: "run-2", agentId: "main-a", extra: true }), { type: "chat.rewind", runId: "run-2", agentId: "main-a" });
  for (const bad of [{ runId: "../run" }, { runId: "run-2", agentId: "a/b" }, {}]) assert.equal(parseClientMessage({ type: "chat.rewind", ...bad }), undefined);
});
