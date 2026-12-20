const assert = require('node:assert/strict');

// Prompt shortcuts in the real chat page: "/" lists saved prompts and the built-in request phrases that replaced the
// submission menu, the Human adds/edits/deletes personal prompts, and choosing one inserts its full text into the
// composer without sending or changing settings; unmatched "/words" still send as typed.
const BUILT_INS = ['planning', 'interview', 'migration', 'lessons', 'contract', 'work', 'workVerification', 'pipeline', 'goal', 'testing'];

async function checkPromptShortcuts(page) {
  // Korean UI first; English is checked by switching the language control.
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ uiLanguage: 'ko', botVisible: false })));
  await page.reload();
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work', 'work-verification', 'orchestrate'] };
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  const sent = type => page.evaluate(kind => window.sentMessages.filter(message => message.type === kind), type);
  const text = (key, language = 'ko') => page.evaluate(([k, l]) => globalThis.AgentFactoryI18n.format(k, l), [key, language]);
  const builtInRows = () => menu.locator('[role="option"][data-builtin]');
  await post({ type: 'host.initialize', panelId: 'shortcuts', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, executionMode: 'workspace-write', capabilities: { submit: capability, send: capability } });
  // Host stand-in: an in-memory list answered after each request, like PromptShortcutStore.
  let store = [];
  async function answer(extra = {}) { await post({ type: 'promptShortcuts.result', shortcuts: store, ...extra }); }
  const menu = page.locator('#prompt-shortcut-menu');
  const prompt = page.locator('#prompt');
  await prompt.click();
  await page.keyboard.type('/');
  await page.waitForFunction(() => window.sentMessages.some(m => m.type === 'promptShortcuts.list'));
  await answer();
  // No saved shortcuts yet: only the built-in section, in the former menu order, without edit controls.
  assert.deepEqual(await builtInRows().evaluateAll(rows => rows.map(row => row.dataset.builtin)), BUILT_INS);
  assert.equal(await menu.locator('[role="option"]:not([data-builtin]):not([data-command])').count(), 0);
  // The single's app commands (design-main-chat 27.1) lead the menu in their own section.
  assert.deepEqual(await menu.locator('[data-command]').evaluateAll(rows => rows.map(row => row.dataset.command)), ['clear', 'compact', 'context', 'rewind', 'model', 'effort', 'fast', 'plan', 'branch', 'mcp', 'hooks', 'skills', 'output-style', 'btw', 'recap', 'usage']);
  assert.equal(await menu.locator('.prompt-shortcut-section').allInnerTexts().then(list => list.join('|')), [await text('composer.commands.group'), await text('shortcuts.prompt.builtin.group')].join('|'));
  assert.equal(await menu.locator('[data-builtin] button').count(), 0, 'built-in shortcuts cannot be edited or deleted');
  for (const key of BUILT_INS) {
    const row = menu.locator(`[data-builtin="${key}"]`);
    assert.equal(await row.locator('strong').innerText(), '/' + await text(`shortcuts.builtin.${key}.name`));
    assert.equal(await row.locator('.prompt-shortcut-preview').innerText(), await text(`shortcuts.builtin.${key}.description`));
  }
  if (process.env.AF_SHORTCUT_ARTIFACT_DIR) await menu.screenshot({ path: require('node:path').join(process.env.AF_SHORTCUT_ARTIFACT_DIR, 'prompt-shortcuts-builtin-ko.png') });
  await menu.getByRole('button', { name: /단축어 추가|Add shortcut/ }).click();
  await menu.getByRole('button', { name: /^(저장|Save)$/ }).click();
  assert.match(await menu.locator('[role="alert"]').innerText(), /이름|name/i);
  assert.equal((await sent('promptShortcuts.save')).length, 0, 'an empty name is explained, not saved');
  const body = '회의 내용을 요약하세요.\n- 결정 사항\n- 남은 일\n' + '긴 문단 😀 '.repeat(800);
  await menu.getByLabel(/^(이름|Name)$/).fill('회의 요약');
  assert.equal(await menu.getByLabel(/^(설명|Description)$/).count(), 0, 'no description input');
  await menu.getByLabel(/^(프롬프트|Prompt)$/).fill(body);
  await menu.getByRole('button', { name: /^(저장|Save)$/ }).click();
  const save = (await sent('promptShortcuts.save')).at(-1);
  assert.equal(save.shortcut.body, body, 'the whole body is sent for storage');
  assert.equal(save.shortcut.name, '회의 요약');
  assert.equal(save.shortcut.description, undefined);
  store = [{ ...save.shortcut, revision: 1, updatedAt: 'now' }];
  await answer({ action: 'save', id: save.shortcut.id });
  assert.match(await menu.innerText(), /회의 요약/);
  assert.deepEqual(await menu.locator('.prompt-shortcut-section').allInnerTexts(), [await text('composer.commands.group'), await text('shortcuts.prompt.saved.group'), await text('shortcuts.prompt.builtin.group')]);
  assert.equal(await menu.getByRole('checkbox').count(), 0, 'personal shortcuts have no publishing control');
  await prompt.fill('/회의');
  assert.equal(await menu.getByRole('option').count(), 1, 'names are searchable');
  await prompt.fill('/별도');
  assert.deepEqual(await builtInRows().evaluateAll(rows => rows.map(row => row.dataset.builtin)), ['workVerification'], 'built-in descriptions are searchable');
  await prompt.fill('/회의');
  await page.keyboard.press('Tab');
  assert.equal(await prompt.inputValue(), body);
  assert.equal((await sent('chat.send')).length, 0);
  // Use: the draft before "/" and the attachment stay; only "/회의" is replaced; nothing is sent.
  await post({ type: 'attachments.add', attachments: [{ id: 'file-one', kind: 'file', name: 'notes.md', uri: 'file:///fixture/notes.md' }] });
  await prompt.fill('');
  await prompt.click();
  await page.keyboard.type('앞 문장 /회의');
  await page.waitForFunction(() => document.querySelector('#prompt-shortcut-menu [role="option"][aria-selected="true"]'));
  assert.equal(await prompt.getAttribute('aria-activedescendant'), 'prompt-shortcut-option-' + save.shortcut.id);
  if (process.env.AF_SHORTCUT_ARTIFACT_DIR) {
    const top = (await menu.boundingBox()).y - 8, region = await page.locator('.composer-region').boundingBox();
    await page.screenshot({ path: require('node:path').join(process.env.AF_SHORTCUT_ARTIFACT_DIR, 'prompt-shortcuts-795.png'), clip: { x: 0, y: top, width: region.width, height: region.y + region.height - top } });
  }
  const sendsBefore = (await sent('chat.send')).length;
  // Enter while a Hangul composition is open does not choose or send.
  await page.evaluate(() => {
    const p = document.getElementById('prompt');
    p.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    p.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '의' }));
  });
  assert.equal(await prompt.inputValue(), '앞 문장 /회의');
  await page.waitForTimeout(20);
  await page.keyboard.press('Enter');
  assert.equal(await prompt.inputValue(), '앞 문장 ' + body, 'the body replaces only the "/query"');
  assert.equal(await menu.isHidden(), true);
  assert.equal((await sent('chat.send')).length, sendsBefore, 'choosing a shortcut never sends');
  assert.equal(await page.evaluate(() => window.saved.attachments?.length ?? document.querySelectorAll('#attachment-list > *').length), 1, 'attachments are kept');
  assert.equal(await page.evaluate(() => window.saved.draft), '앞 문장 ' + body, 'the inserted draft is saved');
  // The Human edits it and sends explicitly.
  await page.keyboard.type(' 추가');
  await page.keyboard.press('Enter');
  const message = (await sent('chat.send')).at(-1);
  assert.equal(message.text, '앞 문장 ' + body + ' 추가');
  assert.equal(message.attachments.length, 1);
  const plain = message.execution;
  // Built-in and saved shortcuts chain in one draft with ordinary text and an attachment. Choosing them sends nothing,
  // posts nothing to the host and changes no setting; the request phrases reach the conductor only in the sent text.
  await post({ type: 'attachments.add', attachments: [{ id: 'file-two', kind: 'file', name: 'spec.md', uri: 'file:///fixture/spec.md' }] });
  await prompt.fill('');
  await prompt.click();
  const settingsBefore = await page.evaluate(() => { const { draft, timeline, pendingRequests, ...rest } = window.saved; return JSON.stringify(rest); });
  const postedBefore = await page.evaluate(() => window.sentMessages.length);
  await page.keyboard.type('로그인 오류를 고쳐 주세요. /작업-검');
  await page.waitForFunction(() => document.querySelector('#prompt-shortcut-menu [role="option"][aria-selected="true"]'));
  assert.equal(await prompt.getAttribute('aria-activedescendant'), 'prompt-shortcut-builtin-workVerification');
  await page.keyboard.press('Enter');
  const verification = await text('shortcuts.builtin.workVerification.body');
  assert.equal(await prompt.inputValue(), '로그인 오류를 고쳐 주세요. ' + verification);
  await page.keyboard.type(' /회의');
  await page.waitForFunction(() => document.querySelector('#prompt-shortcut-menu [role="option"][aria-selected="true"]'));
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('/목');
  await menu.locator('[data-builtin="goal"]').click();
  const goalBody = await text('shortcuts.builtin.goal.body');
  const chained = '로그인 오류를 고쳐 주세요. ' + verification + ' ' + body + '\n' + goalBody;
  assert.equal(await prompt.inputValue(), chained, 'each choice replaces only its own "/query"');
  assert.equal(await page.evaluate(() => window.saved.draft), chained, 'the chained draft is saved');
  assert.equal(await page.evaluate(() => window.saved.attachments?.length ?? document.querySelectorAll('#attachment-list > *').length), 1, 'the attachment is kept');
  // Delivery-status polling of the earlier send may run meanwhile; it is not caused by choosing.
  assert.deepEqual(await page.evaluate(n => window.sentMessages.slice(n).filter(m => m.type !== 'chat.status'), postedBefore), [], 'choosing shortcuts posts nothing to the host');
  assert.equal(await page.evaluate(() => { const { draft, timeline, pendingRequests, ...rest } = window.saved; return JSON.stringify(rest); }), settingsBefore, 'choosing shortcuts changes no mode, Goal or permission');
  if (process.env.AF_SHORTCUT_ARTIFACT_DIR) await page.locator('.composer-region').screenshot({ path: require('node:path').join(process.env.AF_SHORTCUT_ARTIFACT_DIR, 'prompt-shortcuts-chained-draft.png') });
  await page.keyboard.press('Enter');
  const chainedMessage = (await sent('chat.send')).at(-1);
  assert.equal(chainedMessage.text, chained, 'the request phrases are sent as typed text');
  assert.equal(chainedMessage.attachments.length, 1);
  for (const field of ['taskMode', 'businessMode', 'goal', 'agentPermissions', 'model', 'reasoningEffort', 'fast'])
    assert.deepEqual(chainedMessage.execution[field], plain[field], `the send keeps the current ${field}`);
  assert.equal(chainedMessage.execution.businessMode, 'normal');
  assert.equal(chainedMessage.execution.goal, false);
  // A saved shortcut with a built-in name is kept and listed separately; neither replaces the other.
  store = [...store, { id: 'same-name', name: '기획', body: '내 기획 본문', revision: 3 }];
  await answer();
  await prompt.fill('');
  await prompt.click();
  await page.keyboard.type('/기획');
  assert.deepEqual(await menu.getByRole('option').evaluateAll(rows => rows.map(row => [row.dataset.builtin || 'saved', row.querySelector('strong').textContent])),
    [['saved', '/기획'], ['planning', '/기획']]);
  if (process.env.AF_SHORTCUT_ARTIFACT_DIR) await menu.screenshot({ path: require('node:path').join(process.env.AF_SHORTCUT_ARTIFACT_DIR, 'prompt-shortcuts-name-collision.png') });
  // Filters: all is the initial view; built-in and custom narrow it, and the search still applies inside each.
  const rows = () => menu.getByRole('option').evaluateAll(list => list.map(row => row.dataset.builtin ? 'builtin' : 'custom'));
  const filter = name => menu.locator(`.prompt-shortcut-filter[data-filter="${name}"]`);
  assert.equal(await filter('all').getAttribute('aria-pressed'), 'true', 'the list opens unfiltered');
  assert.deepEqual(await rows(), ['custom', 'builtin']);
  await filter('custom').click();
  assert.deepEqual(await rows(), ['custom']);
  assert.equal(await filter('custom').getAttribute('aria-pressed'), 'true');
  await filter('builtin').click();
  assert.deepEqual([...new Set(await rows())], ['builtin']);
  assert.equal((await rows()).length, 1, 'the query /기획 is still applied under a filter');
  await filter('all').click();
  assert.deepEqual(await rows(), ['custom', 'builtin']);
  assert.equal(await prompt.evaluate(n => n === document.activeElement), true, 'the draft keeps focus when a filter is chosen');
  // Each row names its source even in the combined list, and the selected row has no left accent line.
  assert.deepEqual(await menu.locator('.prompt-shortcut-source').allInnerTexts(), [await text('shortcuts.prompt.saved.group'), await text('shortcuts.prompt.builtin.group')]);
  const selectedStyle = await menu.locator('[aria-selected="true"]').evaluate(n => { const c = getComputedStyle(n); return { shadow: c.boxShadow, border: c.borderLeftWidth + c.borderRightWidth, background: c.backgroundColor }; });
  assert.equal(selectedStyle.shadow, 'none');
  assert.equal(selectedStyle.border, '0px0px');
  assert.notEqual(selectedStyle.background, 'rgba(0, 0, 0, 0)', 'selection is shown by its background');
  // One outer height and position for every result count, filter and search; many rows scroll inside the list.
  store = [...store, ...Array.from({ length: 12 }, (_, i) => ({ id: 'many-' + i, name: '다수' + i, body: '본문' + i, revision: 1 }))];
  await answer();
  const frame = async (label, text, view) => {
    await prompt.fill(text);
    if (view) await filter(view).click();
    const box = await menu.boundingBox();
    if (process.env.AF_SHORTCUT_ARTIFACT_DIR) await menu.screenshot({ path: require('node:path').join(process.env.AF_SHORTCUT_ARTIFACT_DIR, `prompt-shortcuts-height-${label}.png`) });
    return { label, rows: await menu.getByRole('option').count(), height: box.height, bottom: box.y + box.height };
  };
  const frames = [await frame('many', '/', 'all'), await frame('few', '/기획', 'all'), await frame('none', '/없는검색어', 'all'),
    await frame('custom-many', '/', 'custom'), await frame('builtin', '/', 'builtin'), await frame('custom-none', '/zzz', 'custom')];
  assert.deepEqual(frames.map(f => f.rows).slice(0, 3).map(n => n > 0), [true, true, false]);
  for (const f of frames) assert.ok(Math.abs(f.height - frames[0].height) <= 0.5 && Math.abs(f.bottom - frames[0].bottom) <= 0.5, 'the popup keeps its outer frame: ' + JSON.stringify(frames));
  await filter('all').click();
  await prompt.fill('/');
  const list = menu.locator('.prompt-shortcut-list');
  assert.ok(await list.evaluate(n => n.scrollHeight > n.clientHeight), 'many rows scroll inside the list');
  assert.equal(await menu.evaluate(n => n.scrollHeight - n.clientHeight), 0, 'the popup itself does not scroll');
  await menu.locator('[data-builtin="goal"]').scrollIntoViewIfNeeded();
  assert.equal(await menu.locator('[data-builtin="goal"]').isVisible(), true, 'the last row is reachable');
  // Small viewports: the popup stays inside the window and its rows stay reachable.
  const original = page.viewportSize();
  for (const viewport of [{ width: 465, height: 556 }, { width: 721, height: 402 }]) {
    await page.setViewportSize(viewport);
    await prompt.fill('');
    await prompt.fill('/');
    const small = await menu.boundingBox();
    assert.ok(small.y >= 0 && small.y + small.height <= viewport.height, `the popup fits ${viewport.width}x${viewport.height}: ${JSON.stringify(small)}`);
    assert.ok(await menu.locator('.prompt-shortcut-filters').isVisible() && await menu.locator('.prompt-shortcut-add').isVisible());
    await menu.locator('[data-builtin="goal"]').scrollIntoViewIfNeeded();
    assert.equal(await menu.locator('[data-builtin="goal"]').isVisible(), true);
    assert.equal(await menu.evaluate(n => n.scrollHeight - n.clientHeight), 0);
    for (const text of ['/기획', '/없는검색어']) { await prompt.fill(text); assert.ok(Math.abs((await menu.boundingBox()).height - small.height) <= 0.5, 'height stays fixed at ' + viewport.width); }
    if (process.env.AF_SHORTCUT_ARTIFACT_DIR) await page.screenshot({ path: require('node:path').join(process.env.AF_SHORTCUT_ARTIFACT_DIR, `prompt-shortcuts-height-${viewport.width}.png`) });
  }
  await page.setViewportSize(original);
  store = store.filter(item => !item.id.startsWith('many-'));
  await answer();
  await prompt.fill('/기획');
  if (process.env.AF_SHORTCUT_ARTIFACT_DIR) await menu.screenshot({ path: require('node:path').join(process.env.AF_SHORTCUT_ARTIFACT_DIR, 'prompt-shortcuts-filter-all.png') });
  await filter('custom').click();
  if (process.env.AF_SHORTCUT_ARTIFACT_DIR) await menu.screenshot({ path: require('node:path').join(process.env.AF_SHORTCUT_ARTIFACT_DIR, 'prompt-shortcuts-filter-custom.png') });
  await filter('all').click();
  await prompt.fill('/없는검색어');
  await filter('custom').click();
  assert.match(await menu.innerText(), /일치하는 단축어가 없습니다/);
  await filter('all').click();
  await prompt.fill('/기획');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await prompt.inputValue(), await text('shortcuts.builtin.planning.body'));
  await prompt.fill('/기획');
  await page.keyboard.press('Enter');
  assert.equal(await prompt.inputValue(), '내 기획 본문');
  assert.equal((await sent('promptShortcuts.save')).filter(m => m.shortcut.id === 'same-name').length + (await sent('promptShortcuts.delete')).filter(m => m.id === 'same-name').length, 0, 'the saved shortcut is not rewritten');
  store = store.filter(item => item.id !== 'same-name');
  await answer();
  // The UI language selects built-in names, descriptions and phrases; English names are also found from Korean UI.
  await prompt.fill('/goal');
  assert.deepEqual(await builtInRows().evaluateAll(rows => rows.map(row => row.dataset.builtin)), ['goal']);
  await page.evaluate(() => { const control = document.getElementById('ui-language'); control.value = 'en'; control.dispatchEvent(new Event('change')); });
  await prompt.fill('');
  await prompt.fill('/');
  for (const key of BUILT_INS) assert.equal(await menu.locator(`[data-builtin="${key}"] strong`).innerText(), '/' + await text(`shortcuts.builtin.${key}.name`, 'en'));
  if (process.env.AF_SHORTCUT_ARTIFACT_DIR) await menu.screenshot({ path: require('node:path').join(process.env.AF_SHORTCUT_ARTIFACT_DIR, 'prompt-shortcuts-builtin-en.png') });
  await prompt.fill('/work-verification');
  await page.keyboard.press('Enter');
  assert.equal(await prompt.inputValue(), await text('shortcuts.builtin.workVerification.body', 'en'));
  await page.evaluate(() => { const control = document.getElementById('ui-language'); control.value = 'ko'; control.dispatchEvent(new Event('change')); });
  // An unmatched "/word" closes nothing and still sends as typed.
  await prompt.fill('');
  await prompt.click();
  await page.keyboard.type('/없는단어');
  assert.match(await menu.innerText(), /일치하는 단축어가 없습니다|No shortcut matches/);
  await page.keyboard.press('Enter');
  assert.equal((await sent('chat.send')).at(-1).text, '/없는단어');
  // Escape closes the list without touching the draft.
  await prompt.fill('');
  await page.keyboard.type('메모 /');
  await page.keyboard.press('Escape');
  assert.equal(await menu.isHidden(), true);
  assert.equal(await prompt.inputValue(), '메모 /');
  // Edit and delete from the list; both name the stored revision.
  await page.keyboard.press('Backspace'); await page.keyboard.type('/');
  await menu.getByRole('button', { name: /회의 요약/ }).click();
  assert.equal(await menu.getByLabel(/^(이름|Name)$/).inputValue(), '회의 요약');
  await menu.getByLabel(/^(이름|Name)$/).focus();
  await answer();
  assert.equal(await menu.getByLabel(/^(이름|Name)$/).evaluate(n => n === document.activeElement), true, 'another chat updating the list preserves editor focus');
  await menu.getByLabel(/^(프롬프트|Prompt)$/).fill('바뀐 본문');
  await menu.getByRole('button', { name: /^(저장|Save)$/ }).click();
  assert.equal(await menu.getByLabel(/^(프롬프트|Prompt)$/).isDisabled(), true, 'the submitted edit cannot change before storage replies');
  const update = (await sent('promptShortcuts.save')).at(-1);
  assert.deepEqual([update.shortcut.id, update.shortcut.revision, update.shortcut.body], [save.shortcut.id, 1, '바뀐 본문']);
  // A conflicting save keeps the editor and its text with the error.
  await answer({ action: 'save', id: save.shortcut.id, error: 'A shortcut with this name already exists', code: 'name_taken' });
  assert.equal(await menu.getByLabel(/^(프롬프트|Prompt)$/).inputValue(), '바뀐 본문');
  assert.equal(await menu.getByRole('button', { name: /^(저장|Save)$/ }).isEnabled(), true, 'a failed save releases the pending action');
  assert.match(await menu.locator('[role="alert"]').innerText(), /already exists/);
  store = [{ ...update.shortcut, revision: 2, updatedAt: 'now' }];
  await menu.getByRole('button', { name: /^(저장|Save)$/ }).click();
  await answer({ action: 'save', id: save.shortcut.id });
  await menu.getByRole('button', { name: /회의 요약/ }).click();
  await menu.getByRole('button', { name: /^(삭제|Delete)$/ }).click();
  assert.equal((await sent('promptShortcuts.delete')).length, 0, 'deleting needs a second click');
  await menu.getByRole('button', { name: /삭제 확인|Confirm delete/ }).click();
  assert.deepEqual((await sent('promptShortcuts.delete')).at(-1), { type: 'promptShortcuts.delete', id: save.shortcut.id, revision: 2 });
  store = [];
  await answer({ action: 'delete', id: save.shortcut.id });
  assert.equal(await menu.locator('[role="option"]:not([data-builtin]):not([data-command])').count(), 0);
  assert.equal(await builtInRows().count(), BUILT_INS.length, 'deleting a saved shortcut leaves the built-ins');
  await menu.locator('.prompt-shortcut-filter[data-filter="custom"]').click();
  assert.equal(await menu.getByRole('option').count(), 0);
  assert.match(await menu.innerText(), /커스텀 단축어가 없습니다/);
  assert.equal(await menu.getByRole('button', { name: /단축어 추가|Add shortcut/ }).isVisible(), true, 'adding stays available with no custom shortcuts');
  // Narrow panel: the list fits without horizontal overflow.
  await page.setViewportSize({ width: 320, height: 700 });
  const overflow = await menu.evaluate(n => ({ extra: n.scrollWidth - n.clientWidth, wide: [...n.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > n.getBoundingClientRect().left + n.clientLeft + n.clientWidth - 8 + 0.5).map(e => [e.className || e.tagName, Math.round(e.getBoundingClientRect().right - n.getBoundingClientRect().left)]).slice(0, 6), client: n.clientWidth, scrollH: n.scrollHeight, clientH: n.clientHeight }));
  assert.ok(overflow.extra <= 0, `the list fits the narrow panel: ${JSON.stringify(overflow)}`);
  // Legacy shortcuts still show their first prompt line; keyboard navigation chooses the active row.
  store = [{ id: 'legacy', name: 'a-legacy', body: '기존 본문\n둘째 줄', revision: 1 },
    { id: 'newer', name: 'b-newer', description: '설명', body: '다음 본문', revision: 1 }];
  await answer();
  assert.match(await menu.innerText(), /기존 본문/);
  await prompt.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await prompt.inputValue(), '메모 다음 본문');
  // Absolute paths and URLs are ordinary drafts, and a dismissed pending save does not reopen the editor.
  for (const text of ['https://example.com/', '/home/deus/']) {
    await prompt.fill(text);
    assert.equal(await menu.isHidden(), true);
  }
  await prompt.fill('/');
  await menu.getByRole('button', { name: /단축어 추가|Add shortcut/ }).click();
  await menu.getByLabel(/^(이름|Name)$/).fill('later');
  await menu.getByLabel(/^(프롬프트|Prompt)$/).fill('late reply');
  await menu.getByRole('button', { name: /^(저장|Save)$/ }).click();
  const late = (await sent('promptShortcuts.save')).at(-1);
  await menu.getByLabel(/^(프롬프트|Prompt)$/).press('Escape');
  store.push({ ...late.shortcut, revision: 1 });
  await answer({ action: 'save', id: late.shortcut.id });
  assert.equal(await menu.isHidden(), true);
  await prompt.fill(''); await prompt.fill('/');
  for (const viewport of [{ width: 465, height: 556 }, { width: 721, height: 402 }]) {
    await page.setViewportSize(viewport);
    await menu.getByRole('button', { name: /단축어 추가|Add shortcut/ }).click();
    const actions = await menu.locator('.prompt-shortcut-actions').boundingBox();
    assert.ok(actions.y >= 0 && actions.y + actions.height <= viewport.height, 'editor actions stay in the viewport');
    const bodyBounds = await menu.getByLabel(/^(프롬프트|Prompt)$/).boundingBox();
    assert.ok(bodyBounds.height >= 42 && bodyBounds.y + bodyBounds.height <= actions.y + 1, 'the prompt field remains usable above the actions');
    const menuSize = await menu.evaluate(n => ({ scroll: n.scrollHeight, client: n.clientHeight }));
    assert.ok(menuSize.scroll <= menuSize.client + 1, `all editor fields fit without scrolling: ${JSON.stringify(menuSize)}`);
    assert.ok(await menu.evaluate(n => n.scrollWidth - n.clientWidth) <= 0);
    if (process.env.AF_SHORTCUT_ARTIFACT_DIR) await page.screenshot({ path: require('node:path').join(process.env.AF_SHORTCUT_ARTIFACT_DIR, `prompt-shortcut-editor-${viewport.width}.png`) });
    await menu.getByRole('button', { name: /^(취소|Cancel)$/ }).click();
    assert.equal(await prompt.evaluate(n => n === document.activeElement), true);
  }
  // "관리" next to adding opens the Variables window on its prompt shortcut tab (Human 2026-11-15, message c06d8830).
  await prompt.fill(''); await prompt.fill('/');
  const heading = menu.locator('.prompt-shortcut-heading');
  assert.deepEqual(await heading.locator('button').allInnerTexts(), [await text('shortcuts.prompt.add'), await text('secureKeys.manage')]);
  const opens = (await sent('control.view.open')).length;
  await heading.getByRole('button', { name: await text('secureKeys.manage') }).click();
  await page.waitForFunction(count => window.sentMessages.filter(m => m.type === 'control.view.open').length > count, opens);
  assert.deepEqual((await sent('control.view.open')).at(-1), { type: 'control.view.open', view: 'secrets', section: 'shortcuts' });
  assert.equal(await menu.isHidden(), true, 'the menu closes when the window opens');
}
module.exports = { checkPromptShortcuts };
