const assert = require('node:assert/strict');

// Prompt shortcuts in the real chat page: "/" lists, the Human adds/edits/deletes (name and body only), and choosing
// one inserts its full text into the composer without sending; unmatched "/words" still send as typed.
async function checkPromptShortcuts(page) {
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work'] };
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  const sent = type => page.evaluate(kind => window.sentMessages.filter(message => message.type === kind), type);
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
  assert.match(await menu.innerText(), /저장된 단축어가 없습니다|No saved shortcuts/);
  await menu.getByRole('button', { name: /단축어 추가|Add shortcut/ }).click();
  await menu.getByRole('button', { name: /^(저장|Save)$/ }).click();
  assert.match(await menu.locator('[role="alert"]').innerText(), /이름|name/i);
  assert.equal((await sent('promptShortcuts.save')).length, 0, 'an empty name is explained, not saved');
  const body = '회의 내용을 요약하세요.\n- 결정 사항\n- 남은 일\n' + '긴 문단 😀 '.repeat(800);
  await menu.getByLabel(/^(이름|Name)$/).fill('회의 요약');
  await menu.getByLabel(/^(프롬프트|Prompt)$/).fill(body);
  await menu.getByRole('button', { name: /^(저장|Save)$/ }).click();
  const save = (await sent('promptShortcuts.save')).at(-1);
  assert.equal(save.shortcut.body, body, 'the whole body is sent for storage');
  assert.equal(save.shortcut.name, '회의 요약');
  store = [{ ...save.shortcut, revision: 1, updatedAt: 'now' }];
  await answer({ action: 'save', id: save.shortcut.id });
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
  // An unmatched "/word" closes nothing and still sends as typed.
  await prompt.fill('');
  await prompt.click();
  await page.keyboard.type('/goal');
  assert.match(await menu.innerText(), /일치하는 단축어가 없습니다|No shortcut matches/);
  await page.keyboard.press('Enter');
  assert.equal((await sent('chat.send')).at(-1).text, '/goal');
  // Escape closes the list without touching the draft.
  await prompt.fill('');
  await page.keyboard.type('메모 /');
  await page.keyboard.press('Escape');
  assert.equal(await menu.isHidden(), true);
  assert.equal(await prompt.inputValue(), '메모 /');
  // Edit and delete from the list; both name the stored revision.
  await page.keyboard.press('Backspace'); await page.keyboard.type('/');
  await menu.getByRole('button', { name: /회의 요약/ }).click();
  await menu.getByLabel(/^(프롬프트|Prompt)$/).fill('바뀐 본문');
  await menu.getByRole('button', { name: /^(저장|Save)$/ }).click();
  const update = (await sent('promptShortcuts.save')).at(-1);
  assert.deepEqual([update.shortcut.id, update.shortcut.revision, update.shortcut.body], [save.shortcut.id, 1, '바뀐 본문']);
  // A conflicting save keeps the editor and its text with the error.
  await answer({ action: 'save', id: save.shortcut.id, error: 'A shortcut with this name already exists', code: 'name_taken' });
  assert.equal(await menu.getByLabel(/^(프롬프트|Prompt)$/).inputValue(), '바뀐 본문');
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
  assert.match(await menu.innerText(), /저장된 단축어가 없습니다|No saved shortcuts/);
  // Narrow panel: the list fits without horizontal overflow.
  await page.setViewportSize({ width: 320, height: 700 });
  assert.ok(await menu.evaluate(n => n.scrollWidth - n.clientWidth) <= 0);
}
module.exports = { checkPromptShortcuts };
