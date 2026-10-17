import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
const { restoreChatState } = await importTypeScript('src/modules/chat/chat-state.ts');
const settings = { work: { model: 'worker-model', reasoningEffort: 'high', fast: true }, verification: { model: 'review-model', reasoningEffort: 'medium', fast: false } };
test('role settings survive protocol and restoration independently of Main', () => {
  const modelFastModes = {'main-model': false, 'worker-model': true};
  const message = { type: 'composer.settings', model: 'main-model', reasoning: 'low', agentModels: settings, modelFastModes, fastMode: false, goalMode: false };
  assert.deepEqual(parseClientMessage(message).agentModels, settings);
  assert.deepEqual(parseClientMessage(message).modelFastModes, modelFastModes);
  assert.deepEqual(restoreChatState(message).agentModels, settings);
  assert.deepEqual(restoreChatState(message).modelFastModes, modelFastModes);
  const send = { type: 'chat.send', id: 'one', text: 'task', attachments: [], execution: { model: 'main-model', agentModels: settings, fast: false, goal: false } };
  assert.deepEqual(parseClientMessage(send).execution.agentModels, settings);
  assert.equal(parseClientMessage(send).execution.model, 'main-model');
  for (const bad of [{ other: {} }, { work: { model: 'bad\n--argument' } }, { verification: { reasoningEffort: 'invalid' } }, { work: { extra: true } }, { work: { reasoningEffort: ['high'] } }, { work: { fast: 'yes' } }]) {
    assert.equal(parseClientMessage({ ...send, execution: { ...send.execution, agentModels: bad } }), undefined);
  }
  for (const bad of [{'bad\nmodel': true}, {'main-model': 'yes'}, []]) {
    assert.equal(parseClientMessage({...message, modelFastModes: bad}), undefined);
  }
});


test('router and editor preserve independent settings from protocol to actual inference and exclude delegation', async () => {
  const { selectSession } = await importTypeScript('src/modules/chat/semantic-dialogue.ts');
  const { ChatOutputPresenter } = await importTypeScript('src/modules/chat/output-presenter.ts');
  const { delegatedModelGuidance } = await importTypeScript('src/modules/chat/delegation-guidance.ts');
  const { semanticProfileModels } = await importTypeScript('src/core/config/agent-settings.ts');
  const roles = {
    router: { model: 'gpt-router', reasoningEffort: 'low', fast: false },
    editor: { model: 'claude-editor', reasoningEffort: 'high' },
    work: settings.work
  };
  const send = parseClientMessage({ type: 'chat.send', id: 'semantic', text: 'continue', attachments: [],
    execution: { model: 'gpt-main', reasoningEffort: 'max', fast: true, goal: false, agentModels: roles } });
  assert.deepEqual(send.execution.agentModels, roles);
  const saved = restoreChatState({ agentModels: roles, agentFastModes: { router: { 'gpt-router': false }, editor: { 'gpt-editor': true } } });
  assert.deepEqual(saved.agentModels, roles);
  assert.equal(saved.agentFastModes.editor['gpt-editor'], true);
  const calls = [];
  const infer = async (prompt, schema, execution, signal, role) => {
    calls.push({ execution, role });
    return role === 'router' ? { agentId: 'main', question: '' } : { reply: 'Combined [1][2]', sources: ['a', 'b'] };
  };
  await selectSession(infer, 'continue', [{ agentId: 'main', messages: [], busy: true }], [], send.execution, new AbortController().signal);
  assert.deepEqual(calls[0], { role: 'router', execution: { ...send.execution, ...roles.router } });
  const output = new ChatOutputPresenter(() => {}, infer);
  output.start('main', 'a', 'A', [], send.execution);
  output.relate('mb', ['output-a']);
  output.start('main-c1', 'b', 'B', ['mb']);
  output.finish('a', 'completed', 'First'); output.finish('b', 'completed', 'Second');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.at(-1).role, 'editor');
  assert.equal(calls.at(-1).execution.model, 'claude-editor');
  assert.equal(calls.at(-1).execution.reasoningEffort, 'high');
  assert.equal(calls.at(-1).execution.fast, undefined);
  assert.doesNotMatch(delegatedModelGuidance(roles), /gpt-router|claude-editor|"router"|"editor"/);
  assert.match(delegatedModelGuidance(roles), /worker-model/);
  const defaults = { main: { model: 'gpt-main', reasoningEffort: 'medium', fast: true },
    editor: { model: 'gpt-editor', reasoningEffort: 'high', fast: true },
    fastByRoleModel: { editor: { 'gpt-editor': false } } };
  const copied = semanticProfileModels(defaults);
  assert.deepEqual(copied.router, defaults.main);
  assert.deepEqual(copied.editor, { model: 'gpt-editor', reasoningEffort: 'high', fast: false });
  defaults.main.model = 'changed';
  assert.equal(copied.router.model, 'gpt-main');
  output.clear();
});
