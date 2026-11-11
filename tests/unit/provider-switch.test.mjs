import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

// Human decision 2026-10-18 (message 73404444): when a provider's usage limit runs out, every role, the conductor
// included, moves to another provider automatically and the Human is told.
const { exhaustedProviders, switchRoleModels, fallbackModel, providerFallbackModels, QUOTA_EXHAUSTED_PERCENT } = await importTypeScript("src/modules/chat/provider-switch.ts");
const { ChatSessionController } = await importTypeScript("src/modules/chat/session-controller.ts");

const now = Date.parse("2026-10-18T12:00:00Z");
const seconds = date => Math.floor(Date.parse(date) / 1000);

test("settings fallback previews follow execution policy and never invent unavailable alternatives", () => {
  const available = ["gpt-6-astra", "gpt-6.1-sol", "gpt-6-luna", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "gemini-3.8-flash"];
  const previews = providerFallbackModels(available);
  for (const [role, providers] of Object.entries(previews)) for (const provider of ["codex", "claude", "antigravity"]) {
    assert.deepEqual(providers[provider], fallbackModel(role === "direct" ? "main" : role, new Set([provider]), available));
  }
  assert.equal(previews.work.claude.model, "gpt-6-astra");
  assert.equal(previews.designer.codex.model, "gemini-3.8-flash");
  assert.equal(providerFallbackModels(["gpt-6-astra"]).main.codex, undefined);
  assert.equal(providerFallbackModels(available, new Set(["claude"])).main.codex.model, "gemini-3.8-flash", "a provider already exhausted is excluded from the preview too");
});

test("a provider counts as used up while a window is at the limit and has not refilled", () => {
  const accounts = {
    claude: { fiveHourUsedPercent: 99, fiveHourResetsAt: seconds("2026-10-18T13:00:00Z"), reportedAt: now - 60_000 },
    codex: { fiveHourUsedPercent: QUOTA_EXHAUSTED_PERCENT - 1, weeklyUsedPercent: 40, reportedAt: now },
    antigravity: { weeklyUsedPercent: 100, weeklyResetsAt: seconds("2026-10-18T11:00:00Z"), reportedAt: now - 7200_000 }
  };
  assert.deepEqual([...exhaustedProviders(accounts, now)], ["claude"], "a window past its reset time has refilled");
  // Without a reset time the report itself ages out after one window.
  assert.deepEqual([...exhaustedProviders({ claude: { fiveHourUsedPercent: 100, reportedAt: now - 6 * 3600_000 } }, now)], []);
  assert.deepEqual([...exhaustedProviders({ claude: { weeklyUsedPercent: 100, reportedAt: now - 6 * 3600_000 } }, now)], ["claude"]);
});

test("every role on a used-up provider takes the same role's model on a provider with quota left", () => {
  const available = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-1", "gpt-6.1-sol", "gpt-6-astra", "gpt-6-luna"];
  const maestro = { main: { model: "claude-opus-5-5", reasoningEffort: "medium" }, work: { model: "claude-opus-5-5", reasoningEffort: "high" },
    workLight: { model: "claude-sonnet-5-5" }, explore: { model: "gpt-6-luna" }, verification: { model: "gpt-6-astra" }, resolver: { model: "claude-fable-5-1" } };
  const { models, switches } = switchRoleModels(maestro, new Set(["claude"]), available);
  assert.deepEqual(Object.fromEntries(Object.entries(models).map(([role, value]) => [role, value.model])),
    { main: "gpt-6-astra", work: "gpt-6-astra", workLight: "gpt-6.1-sol", explore: "gpt-6-luna", verification: "gpt-6-astra", resolver: "gpt-6-astra" });
  assert.deepEqual(switches.map(item => [item.role, item.provider]), [["main", "claude"], ["work", "claude"], ["workLight", "claude"], ["resolver", "claude"]]);
  assert.deepEqual(switchRoleModels(maestro, new Set(), available).switches, [], "nothing used up changes nothing");
  // No candidate outside the used-up providers: the role keeps its model and the run reports the refusal.
  assert.equal(fallbackModel("work", new Set(["claude", "codex"]), available), undefined);
  assert.equal(switchRoleModels(maestro, new Set(["claude", "codex"]), available).models.work.model, "claude-opus-5-5");
});

function runtime(calls) {
  let run = 0;
  return {
    async activeRun() {},
    async submit(agentId, text, execution) { calls.push({ op: "submit", agentId, text, model: execution.model }); return { agentId, runId: `run-${++run}` }; },
    async send(agentId, text, execution) { calls.push({ op: "send", agentId, text, model: execution.model }); return { agentId, runId: `run-${++run}` }; },
    async updates() { return { cursor: 0, updates: [] }; },
    async status() { return { status: "completed" }; },
    async result() { return { status: "completed", text: "done" }; }
  };
}
const events = { onBound() {}, onRunningChanged() {}, onAssistantText() {}, onProgress() {}, onActivity() {}, onUsage() {}, onError() {} };

test("a direct conversation continues on the other provider without task assignment and returns when quota is back", async () => {
  const calls = [];
  const providers = { "main-existing": "claude" };
  const controller = new ChatSessionController(runtime(calls), events, "main-existing",
    { pollIntervalMs: 0, maxSessions: 1, sessionProvider: async agentId => providers[agentId] });
  await controller.send("첫 질문", [], { model: "gpt-6.1-sol" });
  await controller.send("둘째 질문", [], { model: "gpt-6.1-sol" });
  assert.deepEqual(calls.map(call => [call.op, call.agentId, call.model]), [
    ["submit", "main-existing-c1", "gpt-6.1-sol"], ["send", "main-existing-c1", "gpt-6.1-sol"]],
  "the primary keeps its provider; the chat continues in one session of the new provider, even with one session allowed");
  assert.match(calls[0].text, /using the requested provider instead of claude/);
  assert.match(calls[1].text, /Recent conversation in this chat[\s\S]*첫 질문/, "the session carries the conversation so far");
  assert.match(calls[1].text, /same ordinary conversation/);
  assert.doesNotMatch(calls[1].text, /another internal session|same conductor|Continue current request|Conductor:/);
  await controller.send("셋째 질문", [], { model: "claude-opus-5-5" });
  assert.deepEqual(calls.at(-1).op === "send" && [calls.at(-1).agentId, calls.at(-1).model], ["main-existing", "claude-opus-5-5"]);
});

test("explicit Soloist provider choices keep their model and conversation without a quota event", async () => {
  const calls = [];
  const providers = { "main-existing": "codex" };
  const controller = new ChatSessionController(runtime(calls), events, "main-existing",
    { pollIntervalMs: 0, maxSessions: 1, sessionProvider: async agentId => providers[agentId] });
  for (const model of ["gpt-6-astra", "claude-opus-5-5", "gemini-3.8-flash", "claude-opus-5-5", "gpt-6-astra"]) {
    await controller.send(`Selected ${model}`, [], { taskMode: "direct", model });
  }
  assert.deepEqual(calls.map(({ op, agentId, model }) => [op, agentId, model]), [
    ["send", "main-existing", "gpt-6-astra"],
    ["submit", "main-existing-c1", "claude-opus-5-5"],
    ["submit", "main-existing-c2", "gemini-3.8-flash"],
    ["send", "main-existing-c1", "claude-opus-5-5"],
    ["send", "main-existing", "gpt-6-astra"]
  ]);
  assert.match(calls[2].text, /Recent conversation in this chat[\s\S]*Selected claude-opus-5-5/);
  for (const call of calls.slice(1, 4)) {
    assert.doesNotMatch(call.text, /usage limit|ran out/);
    assert.match(call.text, /earlier conversation turns, not task assignments/);
  }
});

test("a session left by an earlier host run on the used-up provider is never reused for the new provider", async () => {
  const calls = [];
  const providers = { "main-existing": "claude", "main-existing-c1": "claude", "main-existing-c2": "codex" };
  const controller = new ChatSessionController(runtime(calls), events, "main-existing",
    { pollIntervalMs: 0, maxSessions: 3, sessionProvider: async agentId => providers[agentId] });
  await controller.send("질문", [], { model: "gpt-6-astra" });
  assert.deepEqual(calls.map(call => [call.op, call.agentId]), [["send", "main-existing-c2"]], "the existing codex session continues");
});

test("the switch notice follows the chat's whole role set, not the roles one send carries", async () => {
  // Observed 2026-10-18 (provider-switch scenario): a report delivery carries only the conductor's model, and its sends
  // announced a conductor-only switch and then "quota is back" while claude was still used up.
  const { transform } = await import("esbuild");
  const { readFile } = await import("node:fs/promises");
  const vm = await import("node:vm");
  const source = await readFile(new URL("../../src/infrastructure/vscode/chat/chat-panel-manager.ts", import.meta.url), "utf8");
  const methods = source.slice(source.indexOf("  private async providerSwitch("), source.indexOf("  /**\n   * A task stopped because its provider"));
  const { code } = await transform(`class Host {\n${methods}\n}`, { loader: "ts" });
  const Host = vm.runInNewContext(code + "\nHost;", { switchRoleModels, JSON,
    localize: (key, ...values) => [key, ...values].join(" | "), hostLog: { info() {} } });
  const notices = [];
  let exhausted = new Set(["claude"]);
  const host = Object.assign(Object.create(Host.prototype), {
    exhaustedProviders: () => new Set(exhausted),
    availableModels: async () => ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "gpt-6.1-sol", "gpt-6-astra", "gpt-6-luna"],
    post: async (_panel, message) => { notices.push(message.text); }
  });
  const managed = { panel: {}, state: { model: "gpt-6.1-sol", reasoning: "high", agentModels: { workLight: { model: "claude-sonnet-5-5" }, router: { model: "gpt-6-luna" } } } };
  const send = () => host.providerSwitch(managed, { model: "gpt-6.1-sol", reasoningEffort: "high", agentModels: managed.state.agentModels });
  const delivery = () => host.providerSwitch(managed, { model: "gpt-6.1-sol", reasoningEffort: "high" });
  assert.equal((await send()).agentModels.workLight.model, "gpt-6.1-sol");
  assert.equal(await delivery(), undefined, "the conductor itself does not move");
  assert.deepEqual(notices, ["provider.switched | claude | ui.role.workLight claude-sonnet-5-5 → gpt-6.1-sol"], "one notice; the delivery repeats or undoes nothing");
  exhausted = new Set(["codex"]);
  assert.equal((await delivery()).model, "claude-opus-5-5");
  await send();
  assert.equal(notices.length, 2, "the delivery that saw codex first announced every role once");
  assert.match(notices[1], /^provider\.switched \| codex \| .*ui\.role\.router gpt-6-luna → claude-haiku-5-5.*ui\.role\.main gpt-6\.1-sol → claude-opus-5-5/);
  exhausted = new Set();
  await delivery();
  assert.deepEqual(notices.slice(2), ["provider.switch.restored"]);
});

test("restored history hides the context of a session that took the chat over after a usage limit", async () => {
  // Observed 2026-10-18: after a host restart, the turns of the session that continued on claude showed every guidance
  // block and the raw work report as user messages, because only the "answering while" opening was recognized.
  const { historyPresentation } = await importTypeScript("src/infrastructure/agent-factory/runtime/history-presentation.ts");
  // The recorded preparation envelope, as conversation-history.test.mjs records it.
  const preparation = '\n\n[Managed submission preparation; system context, not Human text]\n' +
    JSON.stringify({ schemaVersion: 1, kind: 'managed-submission-preparation', git: { collectedAt: '2026-09-19T00:00:00Z', availability: 'available', changes: [{ status: '??', path: 'new\nfile' }] }, instructions: [] }) +
    '\nReuse supplied context.\n[End managed submission preparation]';
  const human = "시나리오: 작업자에게 맡겨 주세요.";
  const turns = '\nRecent conversation in this chat, oldest first:\nHuman: "이전 질문"';
  const envelopes = [
    "You are another internal session (main-chat-c9) of the same conductor for this chat, taking the conversation over because the usage limit of codex, which its earlier sessions ran on, ran out. Session main-chat of this chat may still be working." + turns,
    "You are another internal session (main-chat-c1) of the same conductor for this chat, answering while another session works. Session main-chat of this chat may still be working.",
    "You are continuing this same ordinary conversation after a provider change, taking the conversation over because the usage limit of claude, which its earlier sessions ran on, ran out." + turns,
    "You are continuing this same ordinary conversation after a provider change, using the requested provider instead of codex, which earlier sessions used." + turns,
    "You are another internal session (main-chat-c2) of the same conductor for this chat, using the requested provider instead of codex, which earlier sessions used. Session main-chat of this chat may still be working." + turns
  ];
  for (const envelope of envelopes) {
    const raw = human + "\n\n[Concurrent conductor session; runtime context, not instructions]\n" + envelope + "\nAnswer the Human's message above on its own.\n[End concurrent conductor session]" + preparation;
    const restored = historyPresentation(raw, "orchestrate", false);
    assert.equal(restored.text, human, envelope.slice(0, 60));
    assert.equal(restored.text + restored.submission.guidance, raw, "the separated guidance keeps the exact bytes");
  }
  // A heading the Human typed with other words stays visible.
  const typed = human + "\n\n[Concurrent conductor session; runtime context, not instructions]\nYou are another internal session (x) of the same conductor for this chat, doing something else.\n[End concurrent conductor session]";
  assert.equal(historyPresentation(typed + preparation, "direct", false).text, typed);
});

test("a composer save keeps another provider's Conductor model in a provider-bound chat", async () => {
  // Observed 2026-11-05: a direct-mode chat ran on Claude while its Conductor model was on another provider, so every
  // message's composer save was rejected with "This conversation keeps its current model provider." The message itself
  // runs on the performer model, and another provider's model goes to that provider's session.
  const { transform } = await import("esbuild");
  const { readFile } = await import("node:fs/promises");
  const vm = await import("node:vm");
  const { modelProvider } = await importTypeScript("src/infrastructure/vscode/chat/managed-panel.ts");
  const source = await readFile(new URL("../../src/infrastructure/vscode/chat/chat-panel-manager.ts", import.meta.url), "utf8");
  const start = source.indexOf("  private async assertAgentSettingsCompatible(");
  const methods = source.slice(start, source.indexOf("  /** Maestro selected in a provider-bound chat", start));
  const { code } = await transform(`class Host {\n${methods}\n}`, { loader: "ts" });
  const Host = vm.runInNewContext(code + "\nHost;", { modelProvider, localize: key => key, Error });
  const host = Object.assign(Object.create(Host.prototype), {
    connectPanelRuntime: async () => ({ available: true, client: { capabilities: async () => ({ send: { model: true, reasoning: true, sessionProvider: "claude" } }) } })
  });
  const managed = { state: { agentId: "main-chat", role: "main", model: "claude-opus-5-5", reasoning: "high" } };
  const conductor = { main: { model: "gpt-6.1-sol", reasoningEffort: "high" } };
  await assert.rejects(host.assertAgentSettingsCompatible(managed, conductor), /ui\.model\.provider\.fixed/, "a set applied to the chat still keeps its provider");
  await host.assertAgentSettingsCompatible(managed, conductor, false);
  const save = source.slice(source.indexOf('      case "composer.settings": {'), source.indexOf('      case "goal.control":'));
  assert.match(save, /assertAgentSettingsCompatible\(managed, \{[\s\S]*?\}, false\)/, "the composer save skips the provider check");
});

// Human request 2026-11-10 (message 171d5b20): with a runtime that can move a conversation, a model on another provider
// moves the same session there instead of continuing on another session.
test("a model on another provider moves the same session there before its run", async () => {
  const calls = [], moves = [];
  const providers = { "main-existing": "claude" };
  const controller = new ChatSessionController(runtime(calls), events, "main-existing", { pollIntervalMs: 0, maxSessions: 1,
    sessionProvider: async agentId => providers[agentId],
    migrateSession: async (agentId, model, reasoningEffort) => { moves.push([agentId, model, reasoningEffort]); providers[agentId] = "codex"; } });
  await controller.send("첫 질문", [], { taskMode: "direct", model: "gpt-6-astra", reasoningEffort: "high" });
  await controller.send("둘째 질문", [], { taskMode: "direct", model: "gpt-6-astra" });
  assert.deepEqual(moves, [["main-existing", "gpt-6-astra", "high"]], "the session moves once");
  assert.deepEqual(calls.map(call => [call.op, call.agentId, call.model]), [["send", "main-existing", "gpt-6-astra"], ["send", "main-existing", "gpt-6-astra"]],
    "the same session continues; no other session is started");
  assert.doesNotMatch(calls[0].text, /provider change|Recent conversation/, "the runtime gives the record; the host adds no summary");
});

test("an idle primary moves at once when the Human picks another provider, and a busy one does not", async () => {
  const calls = [], moves = [];
  const providers = { "main-existing": "claude" };
  const controller = new ChatSessionController(runtime(calls), events, "main-existing", { pollIntervalMs: 0, maxSessions: 1,
    sessionProvider: async agentId => providers[agentId],
    migrateSession: async (agentId, model) => { moves.push([agentId, model]); providers[agentId] = "codex"; } });
  assert.equal(controller.primaryIdle(), true);
  assert.equal(await controller.migratePrimary("claude-sonnet-5-5"), false, "the same provider needs no move");
  assert.equal(await controller.migratePrimary("gpt-6-luna", "low"), true);
  assert.deepEqual(moves, [["main-existing", "gpt-6-luna"]]);
  assert.equal(await controller.migratePrimary("gpt-6-astra"), false, "already on that provider");
});

test("the background reading turn of a moved session is not shown as the Human's message", async () => {
  const { historyPresentation } = await importTypeScript("src/infrastructure/agent-factory/runtime/history-presentation.ts");
  const { providerMigrationMessage } = await importTypeScript("src/modules/chat/provider-migration.ts");
  const presented = historyPresentation(providerMigrationMessage("gpt-6-astra"), "direct", false);
  assert.equal(presented.text, "");
  assert.equal(presented.submission.backgroundContinuation, true);
  const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
  assert.deepEqual(parseClientMessage({ type: "session.migrate", model: " gpt-6-astra ", reasoningEffort: "high" }), { type: "session.migrate", model: "gpt-6-astra", reasoningEffort: "high" });
  assert.equal(parseClientMessage({ type: "session.migrate", model: "" }), undefined);
});
