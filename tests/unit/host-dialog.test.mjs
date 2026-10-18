import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { build } from "esbuild";
import { importTypeScript } from "../support/import-typescript.mjs";

const require = createRequire(import.meta.url);
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
const output = await build({ entryPoints: [new URL("../../src/infrastructure/vscode/windows/host-dialog.ts", import.meta.url).pathname],
  bundle: true, write: false, platform: "node", format: "cjs", external: ["vscode"] });

function load() {
  const native = [];
  const vscode = { window: {
    async showWarningMessage(message, options, action) { native.push({ kind: "confirm", message, options }); return native.answer ? action : undefined; },
    async showErrorMessage(message, options) { native.push({ kind: "alert", message, options }); }
  } };
  const module = { exports: {} };
  runInNewContext(output.outputFiles[0].text, { module, exports: module.exports, require: name => name === "vscode" ? vscode : require(name) });
  return { dialogs: new module.exports.HostDialogs(), native };
}

function panel({ visible = true, active = false, delivered = true } = {}) {
  const listeners = [], posted = [];
  return { visible, active, posted, revealed: 0,
    reveal() { this.revealed++; },
    webview: { async postMessage(message) { posted.push(message); return delivered; } },
    onDidDispose(listener) { listeners.push(listener); return { dispose() { listeners.splice(listeners.indexOf(listener), 1); } }; },
    dispose() { for (const listener of [...listeners]) listener(); } };
}

const request = { kind: "confirm", title: "Delete agent", message: "Delete ‘A’?", confirmLabel: "Delete", cancelLabel: "Cancel" };

test("a visible ready Webview shows the themed dialog and only its own confirmation resolves it", async () => {
  const { dialogs, native } = load();
  const hidden = panel({ visible: false }), shown = panel(), active = panel({ active: true });
  for (const target of [hidden, shown, active]) dialogs.register(target);
  const result = dialogs.show(request);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(active.posted.length, 1);
  assert.equal(shown.posted.length + hidden.posted.length, 0);
  assert.equal(active.posted[0].type, "host.dialog");
  dialogs.respond("00000000-0000-0000-0000-000000000000", false);
  dialogs.respond(active.posted[0].id, true);
  assert.equal(await result, true);
  assert.equal(native.length, 0);
});

test("closing the Webview cancels its dialog", async () => {
  const { dialogs } = load();
  const target = panel();
  dialogs.register(target);
  const result = dialogs.show(request);
  await new Promise(resolve => setImmediate(resolve));
  target.dispose();
  assert.equal(await result, false);
});

test("without a visible ready Webview the native modal is the fallback", async () => {
  const { dialogs, native } = load();
  dialogs.register(panel({ visible: false }));
  dialogs.register(panel({ delivered: false }));
  native.answer = true;
  assert.equal(await dialogs.show(request), true);
  assert.equal(await dialogs.show({ kind: "alert", title: "Delete agent", message: "Could not delete", detail: "busy", confirmLabel: "Close" }), false);
  assert.deepEqual(native.map(entry => [entry.kind, entry.options.modal, entry.options.detail]), [["confirm", true, undefined], ["alert", true, "busy"]]);
});

test("dialog results accept only an exact identifier and boolean", () => {
  const id = "123e4567-e89b-12d3-a456-426614174000";
  assert.deepEqual(parseClientMessage({ type: "host.dialog.result", id, confirmed: true }), { type: "host.dialog.result", id, confirmed: true });
  assert.equal(parseClientMessage({ type: "host.dialog.result", id, confirmed: "yes" }), undefined);
  assert.equal(parseClientMessage({ type: "host.dialog.result", id: "x", confirmed: true }), undefined);
});
