const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// The Variables window (formerly the secure key window; Human 2026-11-15, message c06d8830): prompt shortcuts ("/") and
// secure keys ("$") in two tabs. Shortcuts are added, edited and deleted with the chat's rules and texts; lists pushed by
// the host (a save in a chat) appear at once; a chat's menu picks the tab and otherwise the tab last viewed comes back.
const DARK = {
  '--vscode-font-family': '"Segoe UI", system-ui, "Noto Sans CJK KR", sans-serif', '--vscode-font-size': '13px',
  '--vscode-editor-font-family': '"Cascadia Code", Menlo, "Noto Sans Mono CJK KR", monospace',
  '--vscode-foreground': '#cccccc', '--vscode-descriptionForeground': '#9d9d9d', '--vscode-editor-background': '#1f1f1f',
  '--vscode-panel-border': '#2b2b2b', '--vscode-input-background': '#313131', '--vscode-input-foreground': '#cccccc',
  '--vscode-input-border': '#3c3c3c', '--vscode-focusBorder': '#0078d4', '--vscode-button-background': '#0078d4',
  '--vscode-button-foreground': '#ffffff', '--vscode-button-hoverBackground': '#026ec1', '--vscode-button-secondaryBackground': '#313131',
  '--vscode-button-secondaryForeground': '#cccccc', '--vscode-badge-background': '#616161', '--vscode-badge-foreground': '#f8f8f8',
  '--vscode-list-hoverBackground': '#2a2d2e', '--vscode-errorForeground': '#f85149', '--vscode-textLink-foreground': '#4daafc',
  '--vscode-toolbar-hoverBackground': '#5a5d5e50'
};
const SHORTCUTS = [
  { id: 's1', name: '회의-요약', body: '오늘 회의 내용을 결정 사항, 담당자, 마감일 순서로 요약해 주세요.\n- 결정 사항\n- 남은 일', revision: 3, updatedAt: '2026-11-14T09:12:00Z' },
  { id: 's2', name: '코드-리뷰', description: '위험한 변경부터 확인', body: '현재 브랜치의 변경 사항을 검토하고 버그 가능성이 큰 부분부터 알려 주세요.', revision: 1, updatedAt: '2026-11-12T05:40:00Z' },
  { id: 's3', name: '릴리스-노트', body: '최근 커밋을 사용자 관점의 릴리스 노트로 정리하고 영어와 한국어를 함께 적어 주세요.', revision: 2, updatedAt: '2026-11-10T02:05:00Z' },
  { id: 's4', name: '테스트-보강', body: '\n방금 바꾼 코드에 대한 단위 검사를 추가하고 실패 사례부터 작성해 주세요.', revision: 1, updatedAt: '2026-11-15T01:30:00Z' }
];
const now = Date.parse('2026-11-15T08:00:00Z');
const KEYS = [
  { name: 'GITHUB_TOKEN', storedAt: now - 9 * 86400000, usedAt: now - 3600000 },
  { name: 'NPM_TOKEN', storedAt: now - 30 * 86400000 },
  { name: 'SLACK_WEBHOOK_URL', storedAt: now - 2 * 86400000, usedAt: now - 2 * 86400000 + 600000 }
];

async function checkVariablesManager(chat) {
  const directory = artifactDirectory('variables-manager');
  const page = chat;
  const base = new URL(page.url()).origin;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
  await page.setViewportSize({ width: 925, height: 640 });
  await page.goto(base + '/variables?lang=ko');
  // VS Code sets its theme as properties on the root; the page's CSP refuses inline style elements.
  const theme = () => page.evaluate(values => { for (const [key, value] of Object.entries(values)) document.documentElement.style.setProperty(key, value); }, DARK);
  await theme();
  const post = data => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
  const sent = type => page.evaluate(kind => window.sentMessages.filter(message => message.type === kind), type);
  const text = key => page.evaluate(k => globalThis.AgentFactoryI18n.format(k, 'ko'), key);
  const tab = section => page.locator(`#variables-tab-${section}`);
  const editor = page.locator('#shortcut-editor');
  const rows = page.locator('#shortcut-rows tr:not(.secret-detail)');
  const names = () => page.locator('#shortcut-rows .shortcut-name').allTextContents();

  // Name: "변수 관리" in the heading and the page title; two tabs in a tablist with their sigils and counts.
  assert.equal(await page.title(), '변수 관리');
  assert.equal(await page.locator('h1').innerText(), '변수 관리');
  assert.equal(await page.locator('[role="tablist"] [role="tab"]').count(), 2);
  assert.deepEqual(await page.locator('.variables-sigil').allTextContents(), ['/', '$']);
  assert.deepEqual((await sent('promptShortcuts.list')).length, 1);
  assert.deepEqual((await sent('secret.list')).length, 1);
  assert.equal(await tab('shortcuts').getAttribute('aria-selected'), 'true', 'without a saved tab, prompt shortcuts come first');
  assert.equal(await page.locator('#variables-panel-secrets').isHidden(), true);
  // Help text is a ? tip beside the Add button (Human 2026-12-03, message d9579d68), described to screen readers.
  const helpTip = panel => page.locator(`#variables-panel-${panel} .af-help-tip`);
  assert.equal(await page.locator('.variables-hint').count(), 0, 'no help sentence stays on screen');
  assert.equal(await helpTip('shortcuts').locator('.af-help-tip-bubble').textContent(), '채팅 입력창에서 /로 넣습니다.');
  assert.equal(await helpTip('shortcuts').locator('.af-help-tip-bubble').isVisible(), false, 'the tip is closed until asked');
  assert.equal(await helpTip('shortcuts').locator('button').getAttribute('aria-label'), '도움말');
  assert.equal(await helpTip('shortcuts').locator('button').getAttribute('aria-describedby'), 'shortcut-help');
  await helpTip('shortcuts').locator('button').hover();
  await helpTip('shortcuts').locator('.af-help-tip-bubble').waitFor();
  await page.mouse.move(0, 0);
  await helpTip('shortcuts').locator('.af-help-tip-bubble').waitFor({ state: 'hidden' });

  await post({ type: 'promptShortcuts.result', shortcuts: SHORTCUTS });
  await post({ type: 'secret.entries', entries: KEYS });
  assert.equal(await page.locator('#shortcut-count').innerText(), '4');
  assert.equal(await page.locator('#secret-count').innerText(), '3');
  // Columns: name, description (one shortcut has one), first line of the prompt, modified date, actions.
  assert.deepEqual(await page.locator('.shortcut-table thead th:not([hidden])').allInnerTexts().then(list => list.map(item => item.trim()).filter(Boolean)), ['이름', '설명', '프롬프트', '수정일', '작업'], 'the actions column is named for screen readers');
  assert.deepEqual(await names(), SHORTCUTS.map(item => '/' + item.name));
  assert.equal(await rows.nth(0).locator('.shortcut-preview').innerText(), '오늘 회의 내용을 결정 사항, 담당자, 마감일 순서로 요약해 주세요.');
  assert.equal(await rows.nth(3).locator('.shortcut-preview').innerText(), '방금 바꾼 코드에 대한 단위 검사를 추가하고 실패 사례부터 작성해 주세요.', 'the first line with text');
  assert.equal(await rows.nth(1).locator('.shortcut-description').innerText(), '위험한 변경부터 확인');
  assert.match(await rows.nth(0).locator('.secret-time').innerText(), /11\D+14/);
  assert.equal(await page.locator('.shortcut-table').evaluate(table => table.scrollWidth <= table.parentElement.clientWidth), true);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: path.join(directory, 'variables-manager-shortcuts__v1.png') });

  // Add: one editor above the table; empty fields are explained with the chat editor's texts and nothing is sent.
  await page.locator('#shortcut-add').click();
  assert.equal(await editor.isVisible(), true);
  assert.equal(await page.locator('#shortcut-editor-title').innerText(), await text('shortcuts.prompt.addTitle'));
  assert.equal(await page.locator('#shortcut-name').evaluate(node => node === document.activeElement), true);
  await page.locator('#shortcut-save').click();
  assert.equal(await page.locator('#shortcut-error').innerText(), await text('shortcuts.prompt.nameRequired'));
  await page.locator('#shortcut-name').fill('배포-점검');
  await page.locator('#shortcut-save').click();
  assert.equal(await page.locator('#shortcut-error').innerText(), await text('shortcuts.prompt.bodyRequired'));
  assert.equal((await sent('promptShortcuts.save')).length, 0);
  const body = '배포 전에 다음을 확인해 주세요.\n- 변경 이력\n- 롤백 방법\n  끝 공백  ';
  await page.locator('#shortcut-body').fill(body);
  await page.screenshot({ path: path.join(directory, 'variables-manager-editor.png') });
  await page.locator('#shortcut-save').click();
  const added = (await sent('promptShortcuts.save')).at(-1).shortcut;
  assert.equal(added.name, '배포-점검');
  assert.equal(added.body, body, 'the text is sent whole');
  assert.equal(added.revision, 0);
  assert.equal(added.description, undefined);
  assert.equal(await page.locator('#shortcut-save').isDisabled(), true, 'one save at a time');
  // The store's broadcast arrives before the window's own result; the editor stays until its own result.
  const afterAdd = [...SHORTCUTS, { ...added, revision: 1, updatedAt: '2026-11-15T08:01:00Z' }].sort((a, b) => a.name.localeCompare(b.name));
  await post({ type: 'promptShortcuts.result', shortcuts: afterAdd });
  assert.equal(await editor.isVisible(), true);
  await post({ type: 'promptShortcuts.result', shortcuts: afterAdd, action: 'save', id: added.id });
  assert.equal(await editor.isVisible(), false);
  assert.equal(await page.locator('#shortcut-count').innerText(), '5');
  assert.ok((await names()).includes('/배포-점검'));

  // A taken name: the host's error text is shown in the editor, which stays open for a correction.
  await page.locator('#shortcut-add').click();
  await page.locator('#shortcut-name').fill('회의-요약');
  await page.locator('#shortcut-body').fill('다른 내용');
  await page.locator('#shortcut-save').click();
  const duplicate = (await sent('promptShortcuts.save')).at(-1).shortcut;
  await post({ type: 'promptShortcuts.result', shortcuts: afterAdd, action: 'save', id: duplicate.id, error: 'A shortcut with this name already exists', code: 'name_taken' });
  assert.equal(await page.locator('#shortcut-error').innerText(), 'A shortcut with this name already exists');
  assert.equal(await page.locator('#shortcut-name').inputValue(), '회의-요약');
  await page.keyboard.press('Escape');
  assert.equal(await editor.isVisible(), false, 'Escape closes the editor');

  // Edit: the same editor, filled in; the revision and the description are sent back unchanged.
  await rows.filter({ hasText: '코드-리뷰' }).getByRole('button', { name: await page.evaluate(() => globalThis.AgentFactoryI18n.format('shortcuts.prompt.editNamed', 'ko', '코드-리뷰')) }).click();
  assert.equal(await page.locator('#shortcut-editor-title').innerText(), await text('shortcuts.prompt.editTitle'));
  assert.equal(await page.locator('#shortcut-name').inputValue(), '코드-리뷰');
  assert.equal(await page.locator('#shortcut-body').inputValue(), SHORTCUTS[1].body);
  await page.locator('#shortcut-body').fill('변경 사항을 검토해 주세요.');
  await page.locator('#shortcut-save').click();
  const edited = (await sent('promptShortcuts.save')).at(-1).shortcut;
  assert.deepEqual([edited.id, edited.revision, edited.description, edited.body], ['s2', 1, '위험한 변경부터 확인', '변경 사항을 검토해 주세요.']);
  // Changed elsewhere first: the host refuses with the chat editor's text.
  await post({ type: 'promptShortcuts.result', shortcuts: afterAdd, action: 'save', id: 's2', error: 'This shortcut changed in another chat; reopen it before saving', code: 'changed' });
  assert.equal(await page.locator('#shortcut-error').innerText(), 'This shortcut changed in another chat; reopen it before saving');
  await page.locator('#shortcut-cancel').click();
  assert.equal(await editor.isVisible(), false);

  // Delete asks once more, as for keys; nothing is sent before the confirmation.
  const deletes = (await sent('promptShortcuts.delete')).length;
  await rows.filter({ hasText: '릴리스-노트' }).getByRole('button', { name: await text('shortcuts.prompt.delete') }).click();
  const confirm = page.locator('tr.secret-detail button', { hasText: await text('shortcuts.prompt.deleteConfirm') });
  assert.equal(await confirm.isVisible(), true);
  assert.equal((await sent('promptShortcuts.delete')).length, deletes);
  await confirm.click();
  assert.deepEqual((await sent('promptShortcuts.delete')).at(-1), { type: 'promptShortcuts.delete', id: 's3', revision: 2 });
  const afterDelete = afterAdd.filter(item => item.id !== 's3');
  await post({ type: 'promptShortcuts.result', shortcuts: afterDelete, action: 'delete', id: 's3' });
  assert.equal((await names()).includes('/릴리스-노트'), false);
  assert.equal(await page.locator('tr.secret-detail').count(), 0);

  // Saved in a chat: the host pushes the new list and the window shows it without asking.
  await post({ type: 'promptShortcuts.result', shortcuts: [...afterDelete, { id: 'c1', name: '번역', body: '아래 글을 자연스러운 영어로 옮겨 주세요.', revision: 1, updatedAt: '2026-11-15T08:05:00Z' }] });
  assert.ok((await names()).includes('/번역'));
  assert.equal(await page.locator('#shortcut-count').innerText(), '5');

  // Tabs move with the keyboard (ring shown), clicks draw no ring, and the tab last viewed is kept in the webview state.
  await tab('shortcuts').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await tab('secrets').getAttribute('aria-selected'), 'true');
  assert.equal(await tab('secrets').evaluate(node => node === document.activeElement), true);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.afFocus), 'keyboard');
  assert.equal(await page.locator('#variables-panel-secrets').isVisible(), true);
  assert.equal(await page.locator('#variables-panel-shortcuts').isHidden(), true);
  assert.equal(await page.evaluate(() => window.saved.section), 'secrets');
  await page.keyboard.press('Home');
  assert.equal(await tab('shortcuts').getAttribute('aria-selected'), 'true');
  await page.keyboard.press('End');
  assert.equal(await tab('secrets').getAttribute('aria-selected'), 'true');
  await tab('shortcuts').click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.afFocus), 'pointer');
  assert.equal(await tab('shortcuts').evaluate(node => getComputedStyle(node).outlineStyle), 'none', 'no ring after a click');
  // A chat's "$" menu asks for the key tab; its "/" menu for the shortcut tab.
  await post({ type: 'variables.section', section: 'secrets' });
  assert.equal(await tab('secrets').getAttribute('aria-selected'), 'true');
  assert.equal(await helpTip('secrets').locator('.af-help-tip-bubble').textContent(), '채팅 입력창에서 $로 첨부합니다.');
  // Keyboard focus opens the tip; focus moved by script after a pointer does not, so arrive with Tab like a keyboard user.
  await helpTip('secrets').locator('button').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await helpTip('secrets').locator('.af-help-tip-bubble').waitFor();
  await page.keyboard.press('Escape');
  await helpTip('secrets').locator('.af-help-tip-bubble').waitFor({ state: 'hidden' });

  // The key tab keeps the former window: add form, table, value replacement, deletion and dragging.
  assert.deepEqual(await page.locator('#secret-rows .secret-name').allTextContents(), KEYS.map(key => key.name));
  assert.equal(await page.locator('#secret-rows .secret-name').first().getAttribute('draggable'), 'true');
  await page.mouse.move(0, 0);
  await page.screenshot({ path: path.join(directory, 'variables-manager-secrets__v1.png') });
  await page.locator('#secret-rows tr[data-name="NPM_TOKEN"]').getByRole('button', { name: await text('secretManager.replace') }).click();
  assert.equal(await page.locator('tr[data-detail-for="NPM_TOKEN"] input[type="password"]').isVisible(), true);
  await page.locator('tr[data-detail-for="NPM_TOKEN"]').getByRole('button', { name: await text('secretManager.cancel') }).click();
  await page.locator('#secret-rows tr[data-name="NPM_TOKEN"]').getByRole('button', { name: await text('secretManager.delete') }).click();
  await page.locator('tr[data-detail-for="NPM_TOKEN"]').getByRole('button', { name: await text('secretManager.confirmDelete') }).click();
  assert.deepEqual((await sent('secret.delete')).at(-1), { type: 'secret.delete', name: 'NPM_TOKEN' });

  // Reopened from the settings tile or the command palette (no section): the tab last viewed comes back.
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await theme();
  assert.equal(await tab('secrets').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#variables-panel-secrets').isVisible(), true);

  // Narrow editor: nothing widens the page.
  await page.setViewportSize({ width: 420, height: 640 });
  await post({ type: 'promptShortcuts.result', shortcuts: SHORTCUTS });
  await post({ type: 'secret.entries', entries: KEYS });
  for (const section of ['shortcuts', 'secrets']) {
    await tab(section).click();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, section + ' fits 420px');
  }
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
  assert.deepEqual(errors, []);
  console.log('Variables window: name, tablist with "/" and "$" counts, shortcut table columns, add/edit/delete with the chat rules and texts, host broadcasts, keyboard tabs with keyboard-only rings, menu-chosen and remembered tabs, key tab features and 420px fit passed. Captures: ' + directory);
}
module.exports = { checkVariablesManager };
