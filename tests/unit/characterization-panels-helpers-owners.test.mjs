import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

// Characterization of the panel, helper, conductor and owner migration units (refactoring phase 1, 2026-12-01) at
// their pure entry points. The conductor's one-chat-per-project rule is pinned with the panel manager in
// conductor-recovery.test.mjs; this file holds the rules that need no panel fixture.
const chatState = await importTypeScript("src/modules/chat/chat-state.ts");
const { helperNumbers } = await importTypeScript("src/modules/chat/helper-numbers.ts");
const { ownerSessionDisplay } = await importTypeScript("src/modules/chat/owner-display.ts");
const { addressedSessionNumber } = await importTypeScript("src/modules/chat/session-address.ts");
const conductor = await importTypeScript("src/modules/chat/conductor-chat.ts");

test("E6 panels: a new chat is a direct soloist with a fresh panel ID; its saved state restores unchanged", () => {
  const draft = chatState.createDraftChatState({ model: "gpt-test" });
  assert.match(draft.panelId, /^[0-9a-f-]{36}$/);
  assert.equal(draft.title, chatState.PERFORMER_CHAT_TITLE);
  assert.equal(draft.title, "단독자");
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
  const numbers = helperNumbers([
    { owner: "main-a", helper: "work-2", at: "2026-12-01T00:02:00Z" },
    { owner: "main-a", helper: "work-1", at: "2026-12-01T00:01:00Z" },
    { owner: "main-a", helper: "verify-1", at: "2026-12-01T00:01:00Z", rank: 1 },
    { owner: "main-a", helper: "work-1", at: "2026-12-01T00:05:00Z" },
    { owner: "main-b", helper: "work-9" }
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(numbers)), { "main-a": { "work-1": 1, "verify-1": 2, "work-2": 3 }, "main-b": { "work-9": 1 } });
});

test("E8 conductor: the conductor chat's names and rename refusals are fixed", () => {
  assert.equal(conductor.CONDUCTOR_CHAT_TITLE, "지휘자");
  assert.equal(conductor.DEMOTED_CONDUCTOR_TITLE, "지휘자 (정리됨)");
  assert.equal(conductor.conductorRenameRefusal(true, "anything"), "fixed");
  assert.equal(conductor.conductorRenameRefusal(false, "지휘자"), "reserved");
  assert.equal(conductor.conductorRenameRefusal(false, "my chat"), undefined);
});

test("E8 conductor: recorded conductors are ordered by lowest owner number, then first message; deleted ones drop out", () => {
  const flow = (chatId, numbers, observedAt) => ({ chatId, sessionRole: "conductor", sessionNumbers: numbers,
    routes: observedAt ? [{ observedAt }] : [] });
  const flows = [flow("late", { "main-l": "A07" }, "2026-11-24T00:00:00Z"), flow("early", { "main-e": "A01", "main-e-c1": "A02" }, "2026-11-19T00:00:00Z"),
    { chatId: "single", sessionRole: "single", sessionNumbers: {} }, flow("gone", { "main-g": "A03" })];
  assert.deepEqual(JSON.parse(JSON.stringify(conductor.recordedConductors(flows, agentId => agentId !== "main-g"))),
    [{ chatId: "early", agentId: "main-e" }, { chatId: "late", agentId: "main-l" }]);
});

test("E9 owners: the window shows the first open owners by number up to the count; the rest are hidden", () => {
  const display = ownerSessionDisplay([
    { agentId: "a3", number: "A03" }, { agentId: "a1", number: "A01" }, { agentId: "a2", number: "A02", closed: true },
    { agentId: "a4", number: "A04" }, { agentId: "a1", number: "A01" }], 2);
  assert.deepEqual(JSON.parse(JSON.stringify(display)), { count: 2, agentIds: ["a1", "a3"], open: 3, hidden: ["a4"] });
});

test("E9 owners: a message addresses one owner only by number with a particle or a mention", () => {
  for (const [text, expected] of [["4번에 보내", "A04"], ["A04로 넘겨", "A04"], ["a4한테 물어봐", "A04"], ["@4 확인", "A04"],
    ["@A12 확인", "A12"], ["4번 문항", undefined], ["4번에서 본 것", undefined], ["4번에게 그리고 5번에게", undefined], ["@0 확인", undefined]]) {
    assert.equal(addressedSessionNumber(text), expected, text);
  }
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
