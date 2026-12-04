const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// Each owner's own model (Human 2026-11-18, messages fa92db87 and f5f79959): the owner header's model label opens a small
// menu with "기본값(세션 모델 유지)" first, then all detected providers' models and the reasoning efforts. Choosing
// sends that owner's model alone; the header shows the chosen model, and the default returns to the latest model.
// The same menu's "보조자" part (message 85bae0d8) sets the Development (work) and Fix (workLight) helper models of that
// owner, each with "기본값(전역 설정 따름)" first; the header shows the owner model only; the helper models are read on hover.
async function checkOwnerModelMenu(page) {
  await page.setViewportSize({ width: 900, height: 560 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const sent = type => page.evaluate(kind => window.sentMessages.filter(message => message.type === kind), type);
  await emit({ type: 'control.center.project', view: 'flow' });
  const at = minute => new Date(Date.UTC(2026, 10, 18, 3, minute)).toISOString();
  const owners = { 'main-chat': 'A01', 'main-chat-c1': 'A02', 'main-chat-c2': 'A03' };
  const runs = [
    ['main-chat', 'q1', '작업 트리 상태 색 고쳐 줘', 'completed', 'claude-opus-5-5', 'high'],
    ['main-chat-c1', 'q2', '담당자 모델을 바꿀 수 있게 해 줘', 'running', 'claude-sonnet-5-5', 'medium'],
    ['main-chat-c2', 'q3', '릴리스 노트 정리', 'completed', 'gpt-6-astra', 'high']];
  const chat = { chatId: 'chat-main', title: '지휘자', sessionRole: 'conductor', sessionNumbers: owners,
    routes: runs.map(([agentId, messageId, request], index) => ({ messageId, producer: 'host', revision: 1, request, agentId, status: 'completed', observedAt: at(index) })),
    outputs: [{ id: 'o1', producer: 'host', revision: 1, runs: runs.map(([agentId, messageId, request, status, model, reasoningEffort], index) => ({
      agentId, runId: 'r' + index, messageIds: [messageId], request, status, final: status === 'completed', text: '', startedAt: at(index), model, reasoningEffort,
      provider: model.startsWith('claude-') ? 'claude' : 'codex', ...(status === 'running' ? { executionStatus: 'running' } : {}) })) }] };
  await emit({ type: 'control.flow.snapshot', sessionDisplay: { count: 5, agentIds: Object.keys(owners), open: 3, canAdd: true }, chats: [chat] });
  await emit({ type: 'project.tasks', entries: [], modelAliases: { 'claude-opus-5-5': 'opus-5.5', 'claude-sonnet-5-5': 'sonnet-5.5', 'claude-haiku-5-5': 'haiku-5.5', 'gpt-6-astra': '6-astra' } });
  const models = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'gpt-6-astra', 'gpt-6-luna', 'antigravity/gemini-3-pro'];
  const marks = sessionModels => emit({ type: 'control.flow.owners', chats: [{ chatId: 'chat-main', primaryAgentId: 'main-chat', mentioned: [], reservations: [], models,
    ...(sessionModels ? { sessionModels } : {}) }] });
  await marks();
  const tree = page.locator('.work-tree.work-queries');
  const ownerArea = number => tree.locator('.work-owner', { has: page.locator('.work-session-name', { hasText: number }) });
  const modelButton = number => ownerArea(number).locator('.work-session-head > button.work-owner-model');
  await modelButton('A02').waitFor();
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity), null, { timeout: 15000 });
  assert.equal(await modelButton('A02').evaluate(el => el.firstChild.textContent), '모델 sonnet-5.5', 'An owner on the default shows its latest model as before');
  assert.equal(await modelButton('A02').getAttribute('aria-haspopup'), 'dialog');
  assert.equal(await modelButton('A02').getAttribute('aria-expanded'), 'false');

  // Opening: the composer's model rows (Human 2026-11-18, "기존 선택기와 포멧이 다른데"): the owner, then the Fix and the
  // Development helpers, each with its name, a model picker showing the default and the reasoning slider.
  await modelButton('A02').click();
  const menu = page.locator('.work-owner-model-menu[role="dialog"]');
  await menu.waitFor();
  assert.equal(await menu.getAttribute('aria-label'), 'A02 모델');
  assert.equal(await modelButton('A02').getAttribute('aria-expanded'), 'true');
  const row = role => menu.locator(`.agent-model-row[data-agent-role="${role}"]`);
  const picker = role => row(role).locator('.model-picker-button');
  const effort = role => row(role).locator('input[data-field="reasoningEffort"]');
  assert.deepEqual(await menu.locator('.agent-model-row').evaluateAll(rows => rows.map(item => [item.dataset.agentRole, item.querySelector('.agent-model-name').innerText.trim(),
    item.querySelector('.model-picker-button').textContent, item.querySelector('.agent-reasoning-value').textContent, item.querySelector('.agent-model-name svg.agent-role-icon') !== null])),
  [['owner', '담당자', '기본값(세션 모델 유지)', '기본', true], ['workLight', '보조자 · 수정', '기본값(전역 설정 따름)', '기본', true],
    ['work', '보조자 · 개발', '기본값(전역 설정 따름)', '기본', true]], 'The composer rows, in its order, with the role icons');
  // When a choice applies is a ? tip on the owner row (Human 2026-12-03, message d9579d68).
  assert.equal(await row('owner').locator('.agent-model-name .af-help-tip-bubble').textContent(), '다음 질의부터 적용됩니다');
  assert.equal(await menu.locator('.work-owner-model-note').count(), 0);
  assert.equal(await effort('owner').isDisabled(), false, 'An owner on the default can set an effort for its current model');
  assert.equal(await effort('work').isDisabled(), true, 'A helper on the default has no model to keep an effort for');
  assert.equal(await row('work').locator('.agent-reasoning-control').getAttribute('title'), '모델을 고르면 추론 강도를 정할 수 있습니다', 'The dimmed slider says why');
  assert.deepEqual(await row('owner').locator('.agent-reasoning-ticks > span').evaluateAll(ticks => ticks.map(tick => tick.title)), ['기본', '없음', '낮음', '보통', '높음', '매우 높음', 'ULTRA'], 'Default and six efforts');
  // Every row has one height and its name, picker and slider start at the same x (the reported misalignment).
  const geometry = await menu.locator('.agent-model-row').evaluateAll(rows => rows.map(item => {
    const box = element => element.getBoundingClientRect();
    const [own, name, button, value, range] = [item, item.querySelector('.agent-model-name'), item.querySelector('.model-picker-button'), item.querySelector('.agent-reasoning-value'), item.querySelector('input[type="range"]')].map(box);
    return { top: own.top, height: own.height, name: name.left, button: [button.left, button.width, button.top - own.top], value: value.left, range: [range.left, range.width, range.top - own.top] };
  }));
  for (const item of geometry.slice(1)) {
    assert.equal(item.height, geometry[0].height, 'Rows share one height: ' + JSON.stringify(geometry));
    for (const key of ['name', 'value']) assert.ok(Math.abs(item[key] - geometry[0][key]) < 0.5, key + ' starts at one x: ' + JSON.stringify(geometry));
    for (const key of ['button', 'range']) assert.ok(item[key].every((value, index) => Math.abs(value - geometry[0][key][index]) < 0.5), key + ' shares x, width and row offset: ' + JSON.stringify(geometry));
  }
  assert.ok(geometry.every((item, index) => !index || Math.abs(item.top - geometry[index - 1].top - geometry[0].height) < 1.5), 'Rows follow each other: ' + JSON.stringify(geometry));
  // A picker opens the composer's list: the vendor tabs, the default first, the selected entry marked.
  const listOf = async role => {
    await picker(role).click();
    const popup = row(role).locator('.model-picker-popup:not([hidden])'); await popup.waitFor();
    const result = { tabs: await popup.locator('.model-vendor-tab').evaluateAll(tabs => tabs.map(tab => [tab.textContent, tab.getAttribute('aria-selected'), tab.disabled])),
      options: await popup.locator('.model-picker-option').evaluateAll(items => items.map(item => [item.textContent, item.getAttribute('aria-selected')])) };
    return result;
  };
  assert.deepEqual(await listOf('owner'), { tabs: [['OpenAI', 'false', false], ['Anthropic', 'true', false], ['Google', 'false', false]],
    options: [['기본값(세션 모델 유지)', 'true'], ['claude-sonnet-5-5', 'false'], ['claude-opus-5-5', 'false'], ['claude-haiku-5-5', 'false']] }, 'A Claude owner starts on Anthropic but can select any detected provider');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), '기본값(세션 모델 유지)', 'Focus starts on the selected entry');
  await page.keyboard.press('Escape');
  assert.equal(await menu.count(), 1, 'Escape in a list closes only the list');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.role + ':' + document.activeElement?.dataset.field), 'owner:model');
  assert.deepEqual(await listOf('work'), { tabs: [['OpenAI', 'true', false], ['Anthropic', 'false', false], ['Google', 'false', false]],
    options: [['기본값(전역 설정 따름)', 'true'], ['gpt-6-luna', 'false'], ['gpt-6-astra', 'false']] }, 'A helper offers every detected model');
  await row('work').locator('.model-vendor-tab', { hasText: 'Google' }).click();
  assert.deepEqual(await row('work').locator('.model-picker-option').allTextContents(), ['기본값(전역 설정 따름)', 'gemini-3-pro · Antigravity']);
  await page.keyboard.press('Escape');
  const box = await menu.boundingBox(), anchor = await modelButton('A02').boundingBox();
  assert.ok(box.y >= anchor.y + anchor.height - 1 && Math.abs(box.x - anchor.x) < 2, 'The menu opens under the model label: ' + JSON.stringify({ box, anchor }));

  // Escape closes and returns focus; an outside click closes too.
  await page.keyboard.press('Escape');
  assert.equal(await menu.count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('work-owner-model')), true, 'Escape returns focus to the model label');
  await modelButton('A02').click(); await menu.waitFor();
  await page.mouse.click(5, 540);
  assert.equal(await menu.count(), 0, 'A click outside closes the menu');

  // The label is drawn in the model column, before the context meter, while Tab reaches ■ first and then the label.
  const [label, context] = await Promise.all([modelButton('A02').boundingBox(), ownerArea('A02').locator('.work-session-head > .work-context').boundingBox()]);
  assert.ok(label.x + label.width <= context.x, 'The model label sits before the context meter');
  await ownerArea('A02').locator('[data-kind="conductor"]').focus();
  const tabTo = async () => { await page.keyboard.press('Tab'); return page.evaluate(() => document.activeElement?.className); };
  assert.equal(await tabTo(), 'work-fold');
  assert.equal(await tabTo(), 'work-owner-stop', '■ stays the first Tab stop after the fold');
  assert.match(await tabTo(), /work-owner-model/, 'Tab then reaches the model label');

  // Keyboard: ArrowDown on the label opens the menu on the owner's picker, ArrowDown opens its list, arrows move, Enter
  // chooses; the menu stays open, as the composer's does, with the choice shown.
  await page.keyboard.press('ArrowDown'); await menu.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.role + ':' + document.activeElement?.dataset.field), 'owner:model');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'claude-sonnet-5-5');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'claude-opus-5-5');
  await page.keyboard.press('Enter');
  assert.deepEqual(await sent('work.session.model'), [{ type: 'work.session.model', chatId: 'chat-main', agentId: 'main-chat-c1', model: 'claude-opus-5-5' }],
    'Only A02 is changed');
  assert.equal(await menu.count(), 1, 'Choosing keeps the menu open');
  assert.equal(await picker('owner').textContent(), 'claude-opus-5-5');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.role + ':' + document.activeElement?.dataset.field), 'owner:model', 'Focus returns to the picker');
  await page.keyboard.press('Escape');
  assert.equal(await menu.count(), 0);

  // The host keeps the choice; the header shows it, the other owners keep theirs.
  await marks({ 'main-chat-c1': { model: 'claude-opus-5-5' } });
  await page.waitForFunction(() => [...document.querySelectorAll('.work-owner-model')].some(button => button.dataset.own === 'true'));
  assert.equal(await modelButton('A02').evaluate(el => el.firstChild.textContent), '모델 opus-5.5');
  assert.equal(await modelButton('A02').getAttribute('data-own'), 'true');
  assert.equal(await modelButton('A02').evaluate(button => getComputedStyle(button).textDecorationLine), 'underline', 'An own model is marked on the header');
  assert.equal(await modelButton('A01').evaluate(button => getComputedStyle(button).textDecorationLine), 'none');
  assert.match(await modelButton('A02').getAttribute('title'), /claude-opus-5-5\n추론 수준: 기본\nA02에 따로 고른 모델입니다\. 다음 질의부터 적용됩니다\./);
  assert.equal(await modelButton('A01').evaluate(el => el.firstChild.textContent), '모델 opus-5.5');
  assert.equal(await modelButton('A01').getAttribute('data-own'), null);
  assert.equal(await modelButton('A03').evaluate(el => el.firstChild.textContent), '모델 6-astra');

  // A reasoning effort for the chosen model, on the composer's slider.
  await modelButton('A02').click(); await menu.waitFor();
  assert.equal(await picker('owner').textContent(), 'claude-opus-5-5');
  await effort('owner').fill('4');
  assert.deepEqual((await sent('work.session.model')).at(-1), { type: 'work.session.model', chatId: 'chat-main', agentId: 'main-chat-c1', model: 'claude-opus-5-5', reasoningEffort: 'high' });
  assert.equal(await row('owner').locator('.agent-reasoning-value').textContent(), '높음');
  await page.keyboard.press('Escape');
  await marks({ 'main-chat-c1': { model: 'claude-opus-5-5', reasoningEffort: 'high' } });
  await page.waitForFunction(() => /높음/.test(document.querySelector('.work-owner-model[data-own="true"]')?.title || ''));

  // The helpers A02 starts: a Development helper model, then a Fix helper model, then the Development helper's effort.
  await modelButton('A02').click(); await menu.waitFor();
  await picker('work').click();
  await row('work').locator('.model-vendor-tab', { hasText: 'Anthropic' }).click();
  await row('work').locator('.model-picker-option', { hasText: 'claude-sonnet-5-5' }).click();
  assert.deepEqual((await sent('work.session.model')).at(-1), { type: 'work.session.model', chatId: 'chat-main', agentId: 'main-chat-c1', role: 'work', model: 'claude-sonnet-5-5' });
  assert.equal(await picker('work').textContent(), 'claude-sonnet-5-5');
  assert.equal(await effort('work').isDisabled(), false, 'A helper with its own model can take an effort');
  await page.keyboard.press('Escape');
  const owned = { model: 'claude-opus-5-5', reasoningEffort: 'high', helpers: { work: { model: 'claude-sonnet-5-5' } } };
  await marks({ 'main-chat-c1': owned });
  await page.waitForFunction(() => document.querySelector('.work-owner-model[data-helpers]'));
  assert.equal(await modelButton('A02').evaluate(el => el.firstChild.textContent), '모델 opus-5.5', 'The header names only the owner model (message 1e56f39c)');
  assert.match(await modelButton('A02').getAttribute('title'), /\n개발 보조자: claude-sonnet-5-5\n/, 'The helper model the owner chose is read on hover');
  // The chat's own helper models show on every owner, dimmed; an owner's own choice replaces its kind's and is not dimmed.
  await emit({ type: 'control.flow.owners', chats: [{ chatId: 'chat-main', primaryAgentId: 'main-chat', mentioned: [], reservations: [], models,
    sessionModels: { 'main-chat-c1': owned }, helperDefaults: { work: { model: 'claude-opus-5-5' }, workLight: { model: 'claude-haiku-5-5' } } }] });
  await page.waitForFunction(() => /수정 보조자: claude-haiku-5-5/.test(document.querySelector('.work-owner-model')?.title || ''));
  assert.equal(await modelButton('A02').evaluate(el => el.firstChild.textContent), '모델 opus-5.5');
  assert.match(await modelButton('A02').getAttribute('title'), /\n수정 보조자: claude-haiku-5-5\n개발 보조자: claude-sonnet-5-5\n/);
  assert.match(await modelButton('A01').getAttribute('title'), /\n수정 보조자: claude-haiku-5-5\n개발 보조자: claude-opus-5-5\n/, 'An owner without a choice shows the chat\'s helper models on hover');
  if (process.env.AF_OWNER_MODEL_SHOWN_SHOT) await tree.screenshot({ path: process.env.AF_OWNER_MODEL_SHOWN_SHOT });
  await marks({ 'main-chat-c1': owned });
  await page.waitForFunction(() => !/수정 보조자/.test(document.querySelector('.work-owner-model')?.title || ''));
  assert.match(await modelButton('A02').getAttribute('title'), /\n개발 보조자: claude-sonnet-5-5\n/);
  assert.equal(await modelButton('A01').evaluate(el => el.firstChild.textContent), '모델 opus-5.5', 'Other owners keep theirs');
  await modelButton('A02').click(); await menu.waitFor();
  assert.deepEqual((await listOf('work')).options.filter(([, selected]) => selected === 'true'), [['claude-sonnet-5-5', 'true']]);
  await page.keyboard.press('Escape');
  await picker('workLight').click();
  await row('workLight').locator('.model-picker-option', { hasText: 'gpt-6-luna' }).click();
  assert.deepEqual((await sent('work.session.model')).at(-1), { type: 'work.session.model', chatId: 'chat-main', agentId: 'main-chat-c1', role: 'workLight', model: 'gpt-6-luna' });
  await effort('work').fill('4');
  assert.deepEqual((await sent('work.session.model')).at(-1), { type: 'work.session.model', chatId: 'chat-main', agentId: 'main-chat-c1', role: 'work', model: 'claude-sonnet-5-5', reasoningEffort: 'high' });
  await page.keyboard.press('Escape');
  const both = { ...owned, helpers: { work: { model: 'claude-sonnet-5-5', reasoningEffort: 'high' }, workLight: { model: 'gpt-6-luna' } } };
  await marks({ 'main-chat-c1': both });
  await page.waitForFunction(() => /개발 보조자: claude-sonnet-5-5 · 높음/.test(document.querySelector('.work-owner-model[data-helpers]')?.title || '')
    && /수정 보조자/.test(document.querySelector('.work-owner-model[data-helpers]')?.title || ''));
  // The captures of the open menu: its rows, then the owner's list open, as in the Human's report.
  await modelButton('A02').click(); await menu.waitFor();
  assert.deepEqual(await menu.locator('.model-picker-button').allTextContents(), ['claude-opus-5-5', 'gpt-6-luna', 'claude-sonnet-5-5']);
  assert.deepEqual(await menu.locator('.agent-reasoning-value').allTextContents(), ['높음', '기본', '높음']);
  const settled = () => page.waitForFunction(() => getComputedStyle(document.querySelector('.work-owner-model-menu')).opacity === '1'
    && document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  await settled();
  await page.screenshot({ path: process.env.AF_OWNER_MODEL_MENU_SHOT || path.join(artifactDirectory('owner-model-menu'), 'owner-model-menu.png') });
  await picker('owner').click(); await settled();
  await page.screenshot({ path: process.env.AF_OWNER_MODEL_LIST_SHOT || path.join(artifactDirectory('owner-model-menu'), 'owner-model-list.png') });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(5, 540);
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity), null, { timeout: 15000 });
  await tree.screenshot({ path: process.env.AF_OWNER_MODEL_CHANGED_SHOT || path.join(artifactDirectory('owner-model-menu'), 'owner-model-changed.png') });

  // A helper back to the chat's settings sends only that helper kind.
  await modelButton('A02').click(); await menu.waitFor();
  await picker('work').click();
  await row('work').locator('.model-picker-option', { hasText: '기본값(전역 설정 따름)' }).click();
  assert.deepEqual((await sent('work.session.model')).at(-1), { type: 'work.session.model', chatId: 'chat-main', agentId: 'main-chat-c1', role: 'work' });
  assert.equal(await effort('work').isDisabled(), true);
  await page.keyboard.press('Escape');
  await marks({ 'main-chat-c1': { model: 'claude-opus-5-5', reasoningEffort: 'high', helpers: { workLight: { model: 'gpt-6-luna' } } } });
  await page.waitForFunction(() => /gpt-6-luna/.test(document.querySelector('.work-owner-model[data-helpers]')?.title || ''));
  assert.equal(await modelButton('A02').evaluate(el => el.firstChild.textContent), '모델 opus-5.5');

  // A Codex owner starts on OpenAI and can switch providers without changing another owner.
  await modelButton('A03').click(); await menu.waitFor();
  assert.deepEqual((await listOf('owner')).options.map(([text]) => text), ['기본값(세션 모델 유지)', 'gpt-6-luna', 'gpt-6-astra']);
  await row('owner').locator('.model-vendor-tab', { hasText: 'Anthropic' }).click();
  await row('owner').locator('.model-picker-option', { hasText: 'claude-sonnet-5-5' }).click();
  assert.deepEqual((await sent('work.session.model')).at(-1), { type: 'work.session.model', chatId: 'chat-main', agentId: 'main-chat-c2', model: 'claude-sonnet-5-5' });
  await picker('owner').click();
  await row('owner').locator('.model-vendor-tab', { hasText: 'Google' }).click();
  await row('owner').locator('.model-picker-option', { hasText: 'gemini-3-pro' }).click();
  assert.deepEqual((await sent('work.session.model')).at(-1), { type: 'work.session.model', chatId: 'chat-main', agentId: 'main-chat-c2', model: 'antigravity/gemini-3-pro' });
  await picker('owner').click();
  await row('owner').locator('.model-vendor-tab', { hasText: 'OpenAI' }).click();
  await row('owner').locator('.model-picker-option', { hasText: 'gpt-6-astra' }).click();
  assert.deepEqual((await sent('work.session.model')).at(-1), { type: 'work.session.model', chatId: 'chat-main', agentId: 'main-chat-c2', model: 'gpt-6-astra' });
  assert.equal(await modelButton('A02').evaluate(el => el.firstChild.textContent), '모델 opus-5.5', 'Another owner keeps its settings');
  await page.keyboard.press('Escape');

  // Back to the default.
  await modelButton('A02').click(); await menu.waitFor();
  await picker('owner').click();
  await row('owner').locator('.model-picker-option', { hasText: '기본값(세션 모델 유지)' }).click();
  assert.deepEqual((await sent('work.session.model')).at(-1), { type: 'work.session.model', chatId: 'chat-main', agentId: 'main-chat-c1' });
  await page.keyboard.press('Escape');
  await marks({ 'main-chat-c1': { helpers: { workLight: { model: 'gpt-6-luna' } } } });
  await page.waitForFunction(() => !document.querySelector('.work-owner-model[data-own="true"]'));
  assert.equal(await modelButton('A02').evaluate(el => el.firstChild.textContent), '모델 sonnet-5.5', 'The default shows the latest model again; the helper keeps its own');
  await marks({});
  await page.waitForFunction(() => !document.querySelector('.work-owner-model[data-helpers]'));
  assert.equal(await modelButton('A02').evaluate(el => el.firstChild.textContent), '모델 sonnet-5.5');
  // The Human's reported situation (docs/artifact/media/owner-model-menu-reported__v1.png): the models detected there, a
  // Claude owner on the default and its helpers on the chat's settings; the owner's list open, then the composer's.
  const reported = ['claude-opus-5-5', 'claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-1', 'claude-haiku-4-5-20251001', 'claude-sonnet-5',
    'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-6.10-sol', 'gpt-sol', 'custom-model',
    'claude-sonnet-5-10', 'antigravity/gemini-3-pro', 'antigravity/gemini-3.10-pro', 'antigravity/gemini-4-flash'];
  const expected = {
    OpenAI: ['gpt-6.1-terra', 'gpt-6.10-sol', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-sol', 'gpt-6-luna', 'gpt-6.2-astra', 'gpt-6-astra', 'custom-model'],
    Anthropic: ['claude-sonnet-5-10', 'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'claude-haiku-4-5-20251001', 'claude-fable-5-2', 'claude-fable-5-1'],
    Google: ['antigravity/gemini-3.10-pro', 'antigravity/gemini-3-pro', 'antigravity/gemini-4-flash']
  };
  await emit({ type: 'control.flow.owners', chats: [{ chatId: 'chat-main', primaryAgentId: 'main-chat', mentioned: [], reservations: [], models: reported }] });
  await modelButton('A02').click(); await menu.waitFor();
  await picker('owner').click();
  for (const [vendor, values] of Object.entries(expected)) {
    await row('owner').locator('.model-vendor-tab', { hasText: vendor, exact: true }).click();
    assert.deepEqual(await row('owner').locator('.model-picker-option').evaluateAll(items => items.map(item => item.dataset.value)), ['', ...values], vendor + ': owner family then numeric version; default first');
  }
  await row('owner').locator('.model-vendor-tab', { hasText: 'Anthropic' }).click();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.work-owner-model-menu')).opacity === '1'
    && document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  await page.screenshot({ path: process.env.AF_OWNER_MODEL_REPORTED_SHOT || path.join(artifactDirectory('owner-model-menu'), 'owner-model-reported.png') });
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await captureComposerModelMenu(page, reported, expected);
  console.log('Owner model menu: open, cross-provider selection, keyboard, choose, header, reasoning, helper models and default passed.');
}

// The composer's model selector at the same viewport, for a side-by-side comparison with the owner menu (Human 2026-11-18:
// "기존 선택기와 포멧이 다른데").
async function captureComposerModelMenu(page, models, expected) {
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const emit = async data => { await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  const capability = { model: true, reasoning: true, fast: true, taskModes: ['direct'] };
  await emit({ type: 'host.initialize', panelId: 'owner-model-compare', role: 'main', title: 'Main', model: 'claude-sonnet-5-5', reasoning: 'medium', runtimeAvailable: true,
    capabilities: { submit: capability, send: capability } });
  await emit({ type: 'models.list', models });
  await emit({ type: 'agent.defaults', settings: { global: {}, project: {}, projectAvailable: true } });
  await page.locator('#model-button').click();
  const menu = page.locator('#model-menu');
  await menu.waitFor();
  const composerPicker = menu.locator('button[data-role="main"][data-field="model"]');
  await composerPicker.click();
  await page.waitForFunction(() => document.querySelector('#model-menu .model-picker-popup:not([hidden])')
    && document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  const popup = menu.locator('.model-picker-popup:not([hidden])');
  for (const [vendor, values] of Object.entries(expected)) {
    await popup.locator('.model-vendor-tab', { hasText: vendor, exact: true }).click();
    assert.deepEqual(await popup.locator('.model-picker-option').evaluateAll(items => items.map(item => item.dataset.value)), values, vendor + ': composer matches owner ordering without changing IDs');
  }
  await popup.locator('.model-vendor-tab', { hasText: 'Anthropic' }).click();
  assert.deepEqual(await popup.locator('[aria-selected="true"].model-picker-option').evaluateAll(items => items.map(item => item.dataset.value)), ['claude-sonnet-5-5']);
  await popup.locator('.model-picker-option[data-value="claude-sonnet-5-10"]').click();
  assert.equal(await composerPicker.evaluate(button => button.value), 'claude-sonnet-5-10');
  assert.equal(await composerPicker.textContent(), 'claude-sonnet-5-10');
  await composerPicker.click();
  await page.screenshot({ path: process.env.AF_COMPOSER_MODEL_MENU_SHOT || path.join(artifactDirectory('owner-model-menu'), 'composer-model-menu.png') });
}

module.exports = { checkOwnerModelMenu };
