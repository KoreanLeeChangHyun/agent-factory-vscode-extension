import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

// A delegated role may register several model candidates, each with its own effort and Fast (Human request 2026-10-19,
// message a21da853). Main chooses among them; a role without candidates behaves as before.
const { parseAgentModels } = await importTypeScript("src/common/types/agent-models.ts");
const { executionArguments } = await importTypeScript("src/infrastructure/agent-factory/runtime/runtime-process.ts");
const { delegatedModelGuidance } = await importTypeScript("src/modules/chat/delegation-guidance.ts");
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
const { restoreChatState } = await importTypeScript("src/modules/chat/chat-state.ts");

const work = { model: "gpt-6-astra", reasoningEffort: "high", fast: false, selection: "conductor", candidates: [
  { model: "gpt-6-astra", reasoningEffort: "high", fast: false },
  { model: "gpt-6.1-sol", reasoningEffort: "medium", fast: true }] };

test("candidates keep their own effort and Fast through validation, saving and restoration", () => {
  const models = { work, verification: { model: "claude-opus-5-5", reasoningEffort: "high" } };
  assert.deepEqual(parseAgentModels(models), models);
  const message = { type: "composer.settings", model: "gpt-6-luna", agentModels: models, fastMode: false, goalMode: false };
  assert.deepEqual(parseClientMessage(message).agentModels, models);
  assert.deepEqual(restoreChatState({ agentSettingsVersion: 1, model: "gpt-6-luna", agentModels: models }).agentModels.work, work);
  // A single model without candidates stays exactly as before.
  assert.deepEqual(parseAgentModels({ work: { model: "gpt-6-astra", reasoningEffort: "high" } }), { work: { model: "gpt-6-astra", reasoningEffort: "high" } });
  for (const invalid of [
    { work: { candidates: [{ reasoningEffort: "high" }] } },
    { work: { candidates: [{ model: "a" }, { model: "a" }] } },
    { work: { selection: "random" } },
    { work: { candidates: [{ model: "a", rank: 1 }] } },
    { router: { model: "gpt-6-luna", candidates: [{ model: "a" }] } },
    { direct: { model: "gpt-6-luna", selection: "conductor" } }]) {
    assert.equal(parseAgentModels(invalid), undefined, JSON.stringify(invalid));
  }
});

test("the runtime receives delegated role settings only where it captures them", () => {
  const execution = { taskMode: "orchestrate", agentModels: { work, router: { model: "gpt-6-luna" } } };
  assert.equal(executionArguments(execution).includes("--agent-models"), false, "an older runtime gets no new argument");
  const args = executionArguments(execution, true);
  const sent = JSON.parse(args[args.indexOf("--agent-models") + 1]);
  assert.deepEqual(sent, { work }, "chat inference rows are not delegated settings");
  assert.equal(executionArguments({ taskMode: "orchestrate" }, true).includes("--agent-models"), false);
});

test("Main is told which roles choose among candidates; fixed roles get no choice text", () => {
  const choosing = delegatedModelGuidance({ work, verification: { model: "claude-opus-5-5" } });
  assert.match(choosing, /Roles work list candidates/);
  assert.match(choosing, /--work-model-reason/);
  assert.match(choosing, /never assume a model has an image tool from its provider name/);
  assert.ok(choosing.includes(JSON.stringify(work)));
  const fixed = delegatedModelGuidance({ work: { ...work, selection: "fixed" } });
  assert.doesNotMatch(fixed, /list candidates/);
  assert.doesNotMatch(delegatedModelGuidance({ work: { model: "gpt-6-astra" } }), /list candidates/);
});
