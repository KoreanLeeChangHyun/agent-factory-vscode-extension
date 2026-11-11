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
  // A chat saved before the direct row existed starts it from a copy of its Conductor settings (Human request 2026-10-19).
  assert.deepEqual(restoreChatState(message).agentModels, { ...settings, direct: { model: 'main-model', reasoningEffort: 'low', fast: false } });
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


test('router preserves independent inference settings while output layout never invokes an editor', async () => {
  const { selectSession } = await importTypeScript('src/modules/chat/semantic-dialogue.ts');
  const { ChatOutputPresenter } = await importTypeScript('src/modules/chat/output-presenter.ts');
  const { delegatedModelGuidance } = await importTypeScript('src/modules/chat/delegation-guidance.ts');
  const { semanticProfileModels } = await importTypeScript('src/core/config/agent-settings.ts');
  const roles = {
    router: { model: 'gpt-router', reasoningEffort: 'low', fast: false },
    editor: { model: 'claude-editor', reasoningEffort: 'high' },
    work: settings.work
  };
  // The Output (editor) role was removed on 2026-11-09: a saved or queued value is read without it, never rejected.
  const { editor: retired, ...current } = roles;
  const send = parseClientMessage({ type: 'chat.send', id: 'semantic', text: 'continue', attachments: [],
    execution: { model: 'gpt-main', reasoningEffort: 'max', fast: true, goal: false, agentModels: roles } });
  assert.deepEqual(send.execution.agentModels, current);
  const saved = restoreChatState({ agentModels: roles, agentFastModes: { router: { 'gpt-router': false }, editor: { 'gpt-editor': true } } });
  assert.deepEqual(saved.agentModels, current);
  assert.equal(saved.agentFastModes.editor, undefined);
  assert.equal(saved.agentFastModes.router['gpt-router'], false);
  assert.ok(retired);
  const calls = [];
  const infer = async (prompt, schema, execution, signal, role) => {
    calls.push({ execution, role });
    return role === 'router' ? { agentId: 'main', question: '' } : { reply: 'Combined [1][2]', sources: ['a', 'b'] };
  };
  await selectSession(infer, 'continue', [{ agentId: 'main', messages: [], busy: true }], [], send.execution, new AbortController().signal);
  assert.deepEqual(calls[0], { role: 'router', execution: { ...send.execution, ...roles.router } });
  const snapshots = [];
  const output = new ChatOutputPresenter(value => snapshots.push(value));
  output.start('main', 'a', 'A', [], send.execution);
  output.relate('mb', ['output-a']);
  output.start('main-c1', 'b', 'B', ['mb']);
  output.finish('a', 'completed', 'First'); output.finish('b', 'completed', 'Second');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1, 'Only routing invokes a model');
  assert.equal(snapshots.at(-1).runs[0].text, 'Second');
  assert.equal(snapshots.at(-1).editor.reason, 'layout-only');
  assert.doesNotMatch(delegatedModelGuidance(roles), /gpt-router|claude-editor|"router"|"editor"/);
  assert.match(delegatedModelGuidance(roles), /worker-model/);
  const defaults = { main: { model: 'gpt-main', reasoningEffort: 'medium', fast: true } };
  const copied = semanticProfileModels(defaults);
  assert.deepEqual(Object.keys(copied), ['router'], 'the Router is the only inference role');
  const chosen = semanticProfileModels({ ...defaults, router: { model: 'gpt-chosen', reasoningEffort: 'high', fast: true }, fastByRoleModel: { router: { 'gpt-chosen': false } } });
  assert.deepEqual(chosen.router, { model: 'gpt-chosen', reasoningEffort: 'high', fast: false }, 'a selected model always wins');
  // An unset Router uses the provider's fast, affordable model, not the main model, with Luna's Fast tier
  // (cost and speed decisions 2026-10-17).
  assert.deepEqual(copied.router, { model: 'gpt-6-luna', reasoningEffort: 'low', fast: true });
  defaults.main.model = 'changed';
  assert.equal(copied.router.model, 'gpt-6-luna');
  assert.deepEqual(semanticProfileModels({ main: { model: 'claude-opus-5-5', reasoningEffort: 'high' } }).router, { model: 'claude-haiku-5-5', fast: false });
  assert.deepEqual(semanticProfileModels({ main: { model: 'gemini-3.8-flash', reasoningEffort: 'low' } }).router, { model: 'gemini-3.8-flash', reasoningEffort: 'low', fast: false },
    'providers without a semantic transport keep the main model');
  assert.deepEqual(semanticProfileModels({ main: { model: 'gpt-main' }, router: { reasoningEffort: 'medium' } }).router, { model: 'gpt-6-luna', reasoningEffort: 'medium', fast: true },
    'an own effort applies to the default model');
  assert.equal(semanticProfileModels({ main: { model: 'gpt-main' }, fastByRoleModel: { main: { 'gpt-main': true }, router: { 'gpt-6-luna': true } } }).router.fast, true);
  assert.equal(semanticProfileModels({ main: { model: 'gpt-main', fast: false }, fastByRoleModel: { main: { 'gpt-main': false } } }).router.fast, true, "the main model's Fast choice does not carry to another model");
  assert.equal(semanticProfileModels({ main: { model: 'gpt-main' }, fastByRoleModel: { router: { 'gpt-6-luna': false } } }).router.fast, false, 'the Human can turn the default Fast tier off');
  output.clear();
});

// Performer (direct) mode keeps its own settings, apart from the Conductor's and every delegated profile (Human
// request 2026-10-19, message 82b9a0a9): copied once from the chat's Conductor settings, then saved independently.
test('performer (direct) settings start from one Conductor copy and stay independent', async () => {
  const { directProfileModel } = await importTypeScript('src/core/config/agent-settings.ts');
  const { delegatedModelGuidance } = await importTypeScript('src/modules/chat/delegation-guidance.ts');
  const { createDraftChatState } = await importTypeScript('src/modules/chat/chat-state.ts');
  assert.deepEqual(restoreChatState({ model: 'gpt-6-astra', reasoning: 'low', fastMode: true }).agentModels,
    { direct: { model: 'gpt-6-astra', reasoningEffort: 'low', fast: true } }, 'an older chat copies its Conductor settings once');
  const own = { direct: { model: 'gpt-6.1-sol', reasoningEffort: 'high', fast: false } };
  const restored = restoreChatState({ agentSettingsVersion: 1, model: 'gpt-6-luna', reasoning: 'medium', fastMode: true, agentModels: own });
  assert.deepEqual(restored.agentModels, own, 'a saved direct row never follows later Conductor changes');
  assert.deepEqual([restored.model, restored.reasoning, restored.fastMode], ['gpt-6-luna', 'medium', true], 'the Conductor keeps its own settings');
  assert.equal(restoreChatState({ role: 'work', model: 'gpt-6-astra' }).agentModels, undefined, 'a performer chat has no direct row');
  assert.equal(restoreChatState({}).agentModels, undefined, 'nothing to copy before a Conductor model exists');
  assert.deepEqual(createDraftChatState({ model: 'claude-opus-5-5', reasoning: 'high', fastMode: false }).agentModels, { direct: { model: 'claude-opus-5-5', reasoningEffort: 'high', fast: false } });
  const composer = { type: 'composer.settings', model: 'gpt-6-astra', agentModels: own, agentFastModes: { direct: { 'gpt-6.1-sol': true } }, fastMode: false, goalMode: false };
  assert.deepEqual([parseClientMessage(composer).agentModels, parseClientMessage(composer).agentFastModes], [own, { direct: { 'gpt-6.1-sol': true } }]);
  // A set without a direct row hands each new chat a copy of its Conductor, with the Conductor's Fast choice for that model.
  assert.deepEqual(directProfileModel({ main: { model: 'gpt-6-astra', reasoningEffort: 'low' }, fastByRoleModel: { main: { 'gpt-6-astra': true } } }),
    { model: 'gpt-6-astra', reasoningEffort: 'low', fast: true });
  assert.deepEqual(directProfileModel({ main: { model: 'gpt-6-astra' }, direct: { model: 'gpt-6.1-sol', reasoningEffort: 'high' },
    fastByRoleModel: { main: { 'gpt-6.1-sol': false }, direct: { 'gpt-6.1-sol': true } } }), { model: 'gpt-6.1-sol', reasoningEffort: 'high', fast: true });
  // The direct row is the chat's own setting, never a delegated performer profile.
  const guidance = delegatedModelGuidance({ direct: { model: 'direct-only-model' }, work: { model: 'expert-model' } });
  assert.match(guidance, /expert-model/);
  assert.doesNotMatch(guidance, /direct-only-model/);
});

test('an automatic provider switch is told to Main as a quota switch, not a Human setting change', async () => {
  // Observed 2026-11-07 (provider-switch): Main saw only the new Worker model and asked whether to keep the old session.
  const { delegatedModelGuidance } = await importTypeScript('src/modules/chat/delegation-guidance.ts');
  const { mergePendingSends } = await importTypeScript('src/modules/chat/pending-sends.ts');
  const switched = [{ role: 'workLight', from: 'claude-sonnet-5-5', to: 'gpt-6.1-sol', provider: 'claude' }];
  const guidance = delegatedModelGuidance({ workLight: { model: 'gpt-6.1-sol' } }, false, false, switched);
  assert.match(guidance, /switched workLight claude-sonnet-5-5 → gpt-6\.1-sol automatically because claude ran out of usage/);
  assert.match(guidance, /A correction or addition for a session on claude starts a new brief on the switched model/);
  assert.doesNotMatch(delegatedModelGuidance({ workLight: { model: 'gpt-6.1-sol' } }), /ran out of usage/);
  const merged = mergePendingSends([{ text: 'add a line', attachments: [], execution: { taskMode: 'orchestrate', agentModels: { workLight: { model: 'gpt-6.1-sol' } }, providerSwitch: switched } }]);
  assert.match(merged.text, /because claude ran out of usage/);
});
