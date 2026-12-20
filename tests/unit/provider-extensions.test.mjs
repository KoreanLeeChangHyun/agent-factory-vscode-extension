import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

// `/skills`, `/mcp` and `/hooks` on the host (design-main-chat 30): the webview's messages are validated, the plugin's
// document reaches the webview unchanged with the server a toggle was about, and a provider's hook run becomes an
// activity row titled "Hook · <event>".
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
const { progressUpdates } = await importTypeScript("src/infrastructure/agent-factory/runtime/runs/events.ts");
const { handleProviderExtensions } = await importTypeScript("src/infrastructure/vscode/settings/skills-mcp-hooks.ts");

test("extensions messages accept a request, a toggle and a reconnect of a named server", () => {
  assert.deepEqual(parseClientMessage({ type: "extensions.request" }), { type: "extensions.request" });
  assert.deepEqual(parseClientMessage({ type: "extensions.request", check: true }), { type: "extensions.request", check: true });
  assert.deepEqual(parseClientMessage({ type: "extensions.mcp.toggle", server: "github", enabled: false }), { type: "extensions.mcp.toggle", server: "github", enabled: false });
  assert.deepEqual(parseClientMessage({ type: "extensions.mcp.reconnect", server: "claude.ai Gmail" }), { type: "extensions.mcp.reconnect", server: "claude.ai Gmail" });
  for (const server of ["", "-x", "a\0b", "x".repeat(200), 3]) {
    assert.equal(parseClientMessage({ type: "extensions.mcp.reconnect", server }), undefined, String(server));
  }
  assert.equal(parseClientMessage({ type: "extensions.mcp.toggle", server: "github", enabled: "off" }), undefined);
});

function host(result) {
  const posted = [], calls = [];
  const client = { providerExtensions: async (binding, options) => { calls.push([binding, options]); if (result instanceof Error) throw result; return result; } };
  return { posted, calls, value: { post: async (_panel, message) => { posted.push(message); }, connectPanelRuntime: async () => ({ available: true, client }) } };
}
const managed = { panel: {}, state: { agentId: "main-1", model: "claude-opus-5-5" } };

test("a toggle is passed to the plugin and answered with the provider's document and the server", async () => {
  const document = { kind: "provider-extensions", provider: "claude", mcp: { servers: [] } };
  const fake = host(document);
  await handleProviderExtensions(fake.value, managed, { type: "extensions.mcp.toggle", server: "github", enabled: false });
  assert.deepEqual(fake.calls, [[{ agentId: "main-1", model: "claude-opus-5-5" }, { server: "github", enabled: false }]]);
  assert.deepEqual(fake.posted, [{ type: "extensions.result", document, server: "github" }]);
  await handleProviderExtensions(fake.value, managed, { type: "extensions.mcp.reconnect", server: "github" });
  assert.deepEqual(fake.calls[1][1], { server: "github", check: true });
  await handleProviderExtensions(fake.value, managed, { type: "extensions.request", check: true });
  assert.deepEqual(fake.calls[2][1], { check: true });
});

test("a refused toggle reaches the webview as its reason", async () => {
  const fake = host(new Error("Agent Factory needs this server"));
  await handleProviderExtensions(fake.value, managed, { type: "extensions.mcp.toggle", server: "agent-factory", enabled: false });
  assert.deepEqual(fake.posted, [{ type: "extensions.result", error: "Agent Factory needs this server", server: "agent-factory" }]);
  const unknown = host({ kind: "other" });
  await handleProviderExtensions(unknown.value, managed, { type: "extensions.request" });
  assert.equal(typeof unknown.posted[0].error, "string");
  assert.equal(unknown.posted[0].document, undefined);
});

test("a hook run becomes an activity row with its event, outcome and output", async () => {
  const line = event => JSON.stringify({ type: "item.completed", item: event });
  const [blocked] = await progressUpdates(line({ id: "hook-1", type: "hook_run", event: "PreToolUse", outcome: "blocked", output: "no rm", name: "guard", exitCode: 2, durationMs: 12 }), "/p", "/r");
  assert.equal(blocked.kind, "activity");
  assert.equal(blocked.title, "Hook · PreToolUse");
  assert.equal(blocked.phase, "failed");
  assert.equal(blocked.output, "no rm");
  assert.equal(blocked.exitCode, 2);
  assert.equal(blocked.durationMs, 12);
  assert.match(blocked.text, /guard$/);
  const [ran] = await progressUpdates(line({ id: "hook-2", type: "hook_run", event: "SessionStart", outcome: "success" }), "/p", "/r");
  assert.equal(ran.phase, "completed");
  assert.equal(ran.exitCode, undefined);
  assert.deepEqual(await progressUpdates(line({ type: "hook_run", event: "Stop" }), "/p", "/r"), []);
});
