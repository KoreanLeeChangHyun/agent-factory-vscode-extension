import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

// Characterization of the panel, helper and composer-settings migration units (refactoring phase 1, 2026-12-01) at
// their pure entry points. The conductor and its owner set were removed on 2026-12-20 (사용자님, message 435c57af).
const chatState = await importTypeScript("src/modules/chat/chat-state.ts");
const { helperNumbersOf } = await importTypeScript("src/modules/helpers/index.ts");
const { pluginHelperNumbers } = await import("../support/plugin-reports.mjs");

test("E6 panels: a new chat is a direct owner chat with a fresh panel ID; its saved state restores unchanged", () => {
  const draft = chatState.createDraftChatState({ model: "gpt-test" });
  assert.match(draft.panelId, /^[0-9a-f-]{36}$/);
  assert.equal(draft.title, chatState.PERFORMER_CHAT_TITLE);
  assert.equal(draft.title, "담당자");
  assert.deepEqual([draft.taskMode, draft.businessMode, draft.maestroMode, draft.goalMode, draft.workLoopMode],
    ["direct", "normal", false, false, false]);
  assert.equal(draft.model, "gpt-test");
  const restored = chatState.restoreChatState(JSON.parse(JSON.stringify(draft)));
  assert.equal(restored.panelId, draft.panelId);
  assert.equal(restored.title, draft.title);
  assert.equal(restored.taskMode, "direct");
  assert.notEqual(chatState.createDraftChatState().panelId, draft.panelId);
  assert.match(chatState.restoreChatState(undefined).panelId, /^[0-9a-f-]{36}$/, "unreadable state starts a new chat");
});

test("E7 helpers: an owner's helpers are numbered by first dispatch and never reuse a number", () => {
  // The plugin numbers them (unit P12, project snapshot `helpers`); the extension shows what it publishes.
  const numbers = helperNumbersOf(pluginHelperNumbers([
    { owner: "main-a", helper: "work-2", at: "2026-12-01T00:02:00Z" },
    { owner: "main-a", helper: "work-1", at: "2026-12-01T00:01:00Z" },
    { owner: "main-a", helper: "verify-1", at: "2026-12-01T00:01:00Z", rank: 1 },
    { owner: "main-a", helper: "work-1", at: "2026-12-01T00:05:00Z" },
    { owner: "main-b", helper: "work-9" }
  ]));
  assert.deepEqual(JSON.parse(JSON.stringify(numbers)), { "main-a": { "work-1": 1, "verify-1": 2, "work-2": 3 }, "main-b": { "work-9": 1 } });
});

test("E5 composer settings: the composer takes used-up providers and fallbacks from the plugin's catalog snapshot", async () => {
  // A fake catalog snapshot (the plugin's fixed screen example): codex's weekly window is at 97%. The plugin judges it
  // used up (95%) and names each role's fallback; the composer looks them up and holds no switch rule of its own.
  const { readFile } = await import("node:fs/promises");
  const { readSettingsView, switchedRoles, quotaHandoffModel } = await importTypeScript("src/modules/composer-settings/index.ts");
  const snapshot = JSON.parse(await readFile(new URL("../../../plugin/tests/contracts/screen_examples/catalog.json", import.meta.url), "utf8"));
  const view = readSettingsView(snapshot);
  assert.equal(view.providerSwitch.quotaExhaustedPercent, 95);
  assert.deepEqual(view.providerSwitch.exhaustedProviders, ["codex"]);
  assert.equal(view.accountUsage.codex.weeklyUsedPercent, 97);
  const { models, switches } = switchedRoles({ main: { model: "gpt-6-astra", reasoningEffort: "medium" }, work: { model: "claude-opus-5-5" } }, view.providerSwitch);
  assert.deepEqual([models.main.model, models.work.model], ["claude-opus-5-5", "claude-opus-5-5"]);
  assert.deepEqual(switches.map(item => `${item.role}:${item.from}->${item.to}`), ["main:gpt-6-astra->claude-opus-5-5"]);
  assert.equal(quotaHandoffModel(view.providerSwitch, "verification", "codex", 0), "claude-opus-5-5");
});
