import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { createTypeScriptBuilder, importTypeScript } from "../support/import-typescript.mjs";
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
const require = createRequire(import.meta.url);
const prepare = createTypeScriptBuilder({ format: "cjs", external: ["vscode"] });

test('session label edits validate exact identities and accept empty text as removal', () => {
  const edit = { type: 'work.session.label', chatId: 'chat-a', agentId: 'main-a-c1', label: '  화면 "<UI>"  ' };
  assert.deepEqual(parseClientMessage(edit), { ...edit, label: '화면 "<UI>"' });
  assert.deepEqual(parseClientMessage({ ...edit, label: '' }), { ...edit, label: '' });
  for (const change of [{ agentId: '../main-a' }, { chatId: '' }, { label: null }, { label: ['UI'] }, { label: 'UI\ncode' }, { label: 'UI\0' }])
    assert.equal(parseClientMessage({ ...edit, ...change }), undefined);
});

test("pending actions validate one exact source message and a fixed recovery action", () => {
  const action = { type: "work.pending.action", chatId: "chat-a", messageId: "message-a", action: "retry" };
  assert.deepEqual(parseClientMessage(action), action);
  assert.deepEqual(parseClientMessage({ ...action, action: "remove", execution: { taskMode: "work" } }), { ...action, action: "remove" });
  for (const extra of [{ chatId: "../elsewhere" }, { messageId: "" }, { messageId: "../elsewhere" }, { action: "send-all" }]) {
    assert.equal(parseClientMessage({ ...action, ...extra }), undefined);
  }
});

test("inline navigation validates exact identities and nested messages remain separately parsed", () => {
  const open = { type: "work.chat.open", requestId: "select-a", agentId: "worker-a", runId: "attempt-1", writable: false };
  assert.deepEqual(parseClientMessage(open), open);
  for (const extra of [{ agentId: "../outside" }, { runId: "../outside" }, { writable: "true" }, { requestId: "" }, { chatId: "../outside" }])
    assert.equal(parseClientMessage({ ...open, ...extra }), undefined);
  assert.equal(parseClientMessage({ type: "work.chat.open", requestId: "none" }), undefined);
  assert.equal(parseClientMessage({ type: "work.chat.message", chatId: "../outside", message: {} }), undefined);
});

test("inline HTML reuses the parent's CSP nonce and preserves source drafts as inert JSON", async () => {
  const module = { exports: {} }, root = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
  const uri = fsPath => ({ fsPath, toString: () => fsPath });
  const vscode = { Uri: { joinPath: (base, ...parts) => uri([base.fsPath, ...parts].join("/")) },
    workspace: { fs: { readFile: value => readFile(value.fsPath) } }, env: { language: "ko" } };
  runInNewContext(await prepare("src/infrastructure/vscode/chat/panels/chat-template-renderer.ts"), { module, exports: module.exports, Buffer,
    require: name => name === "vscode" ? vscode : require(name) });
  const renderer = new module.exports.ChatTemplateRenderer(uri(root));
  const draft = '</script><script>alert(1)</script> {{nonce}} & "보존"';
  const html = await renderer.render({ asWebviewUri: value => value, cspSource: "vscode-webview:" }, "chat.html", {
    nonce: "parent-nonce", embedded: { chatId: "session-a", writable: false, state: { draft } }
  });
  assert.ok(html.includes("script-src 'nonce-parent-nonce'"));
  assert.ok(html.includes('src="' + root + '/static/js/work-chat-api.js"'));
  const bootstrap = html.match(/id="work-chat-bootstrap"[^>]*>(.*?)<\/script>/s)[1];
  assert.equal(JSON.parse(bootstrap).state.draft, draft);
  assert.ok(!bootstrap.includes("</script>"));
});
