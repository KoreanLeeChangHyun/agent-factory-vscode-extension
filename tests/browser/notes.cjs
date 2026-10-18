const { artifactDirectory } = require('../support/artifact-output.cjs');
const { openControlView } = require('./control-view.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
async function notesBackgroundPosition(page) {
  const bounds = await page.locator('#notes-list-view').boundingBox();
  return { x: 4, y: bounds.height - 4 };
}
async function clearFolderSelection(page) {
  await page.locator('#notes-list-view').click({ position: await notesBackgroundPosition(page) });
  assert.equal(await page.locator('summary[data-folder][aria-current="true"]').count(), 0);
}
async function createFolder(page, name) {
  await page.locator('#notes-folder-add').click();
  const input = page.getByRole('textbox', { name: 'Folder name', exact: true });
  await input.waitFor();
  const folder = await input.evaluate(el => el.parentElement.dataset.folder);
  const scope = await page.locator('#notes-scope [aria-selected="true"]').getAttribute('data-notes-scope');
  assert.ok(await page.evaluate(({ scope, folder }) => window.noteFolders[scope].includes(folder), { scope, folder }), 'The default folder is persisted before editing.');
  assert.equal(await input.evaluate(el => document.activeElement === el && el.selectionStart === 0 && el.selectionEnd === el.value.length), true);
  await input.fill(name);
  await input.press('Enter');
  await input.waitFor({ state: 'hidden' });
  const renamed = [...folder.split('/').slice(0, -1), name].join('/');
  await page.locator('summary').filter({ hasText: name }).first().waitFor();
  assert.ok(await page.evaluate(({ scope, folder }) => window.noteFolders[scope].includes(folder), { scope, folder: renamed }));
  return renamed;
}
async function checkFolderCreation(page, artifactDir) {
  const add = page.locator('#notes-folder-add');
  const input = page.getByRole('textbox', { name: 'Folder name', exact: true });
  const notesBefore = await page.evaluate(() => JSON.stringify(window.noteRecords));
  await clearFolderSelection(page);
  await page.locator('#notes-search').fill('hide all current folders');
  await page.evaluate(() => {
    const add = document.querySelector('#notes-folder-add');
    add.click(); add.click();
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'notes.list.result', scope: 'workspace', requestId: 'stale-request', folder: 'Wrong', notes: [], folders: ['Wrong'] } }));
  });
  await input.waitFor();
  assert.equal(await input.inputValue(), 'New folder');
  assert.equal(await input.evaluate(el => document.activeElement === el && el.selectionStart === 0 && el.selectionEnd === el.value.length), true);
  assert.equal(await page.locator('#notes-search').inputValue(), '');
  assert.equal(await page.evaluate(() => window.noteFolders.workspace.filter(folder => folder === 'New folder').length), 1);
  assert.equal(await add.isDisabled(), true);
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'folder-edit.png') });
  await input.press('Escape');
  assert.equal(await page.locator('#notes-panel').isVisible(), true);
  assert.ok(await page.evaluate(() => window.noteFolders.workspace.includes('New folder')));
  await clearFolderSelection(page);
  await add.click();
  await input.waitFor();
  assert.equal(await input.inputValue(), 'New folder (2)');
  await input.fill('Projects');
  await input.press('Enter');
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent.includes('already exists'));
  assert.equal(await input.inputValue(), 'Projects');
  assert.ok(await page.evaluate(() => window.noteFolders.workspace.includes('New folder (2)')));
  await input.fill('Fixed folder');
  await input.press('Enter');
  await input.waitFor({ state: 'hidden' });
  assert.ok(await page.evaluate(() => window.noteFolders.workspace.includes('Fixed folder')));
  await clearFolderSelection(page);
  await add.click();
  await input.fill('Blur name');
  await page.locator('.notes-header > strong').click();
  await input.waitFor({ state: 'hidden' });
  assert.ok(await page.evaluate(() => window.noteFolders.workspace.includes('Blur name')));
  await clearFolderSelection(page);
  const foldersBefore = await page.evaluate(() => [...window.noteFolders.workspace]);
  await page.evaluate(() => { window.folderReject = true; });
  await add.click();
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent.includes('Folder write failed'));
  assert.equal(await input.count(), 0);
  assert.equal(await add.isDisabled(), false);
  assert.deepEqual(await page.evaluate(() => window.noteFolders.workspace), foldersBefore);
  await add.click();
  await input.fill('Retry folder');
  await page.evaluate(() => { window.folderReject = true; });
  await input.press('Enter');
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent.includes('Folder write failed'));
  assert.equal(await input.inputValue(), 'Retry folder');
  await input.fill('회의 폴더');
  const writesBefore = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'notes.folder.rename').length);
  await input.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })));
  assert.equal(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'notes.folder.rename').length), writesBefore);
  await input.press('Enter');
  await input.waitFor({ state: 'hidden' });
  assert.ok(await page.evaluate(() => window.noteFolders.workspace.includes('회의 폴더')));
  await clearFolderSelection(page);
  await add.click();
  await input.fill('../bad');
  await input.press('Enter');
  assert.equal(await input.getAttribute('aria-invalid'), 'true');
  await input.press('Escape');
  await openControlView(page, 'performers');
  await page.locator('#control-notes-view').click();
  await page.locator('[data-folder="New folder (2)"]').waitFor();
  assert.equal(await input.count(), 0);
  assert.equal(await page.locator('#notes-folder-name, #notes-folder-form').count(), 0);
  assert.equal(await page.evaluate(() => JSON.stringify(window.noteRecords)), notesBefore);
}
async function checkNotesSearch(page, artifactDir) {
  const search = page.getByRole('searchbox', { name: 'Search folders and note titles' });
  await clearFolderSelection(page);
  await createFolder(page, '빈 폴더');
  await page.locator('[data-folder="빈 폴더"]').waitFor();
  await page.evaluate(() => {
    window.noteRecords.workspace.korean = { id: 'korean', title: '회의 기록', body: 'Body-only keyword', folder: '자료', revision: 1 };
  });
  await openControlView(page, 'performers');
  await page.locator('#control-notes-view').click();
  assert.equal(await page.getByText('All notes', { exact: true }).count(), 0);
  assert.equal(await page.locator('#notes-breadcrumb').count(), 0);
  await page.locator('[data-note-id="korean"]').waitFor({ state: 'attached' });
  const projects = page.locator('.notes-branch').filter({ has: page.locator('summary[data-folder="Projects"]') });
  assert.equal(await projects.evaluate(el => el.open), true);
  const before = await page.evaluate(() => ({ records: JSON.stringify(window.noteRecords), writes: window.sentMessages.filter(m => m.type === 'notes.save' || m.type.startsWith('notes.folder.')).length }));
  await page.evaluate(() => {
    document.querySelector('summary[data-folder="Projects"]').click();
    const search = document.querySelector('#notes-search');
    search.value = '  NESTED NOTE  ';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  assert.deepEqual(await page.locator('[data-note-id]:visible').allTextContents(), ['Nested note']);
  assert.equal(await projects.evaluate(el => el.open), true, 'Search reveals notes in collapsed ancestors.');
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'search-title.png') });
  await page.getByRole('button', { name: 'Nested note', exact: true }).click();
  assert.equal(await search.isVisible(), true, 'Explorer search remains available with a note open.');
  assert.equal(await page.locator('#notes-body').inputValue(), 'Nested content');
  await page.locator('#notes-back').click();
  await page.getByRole('button', { name: 'Nested note', exact: true }).waitFor();
  assert.equal(await search.inputValue(), '  NESTED NOTE  ');
  await search.fill('proJECTs');
  assert.deepEqual(await page.locator('[data-note-id]:visible').allTextContents(), ['Nested note'], 'Matching folders include their descendant notes.');
  await search.fill('빈 폴더'.normalize('NFD'));
  assert.equal(await page.locator('[data-folder="빈 폴더"]').isVisible(), true);
  assert.equal(await page.locator('[data-note-id]').count(), 0);
  await search.fill('회의'.normalize('NFD'));
  assert.deepEqual(await page.locator('[data-note-id]:visible').allTextContents(), ['회의 기록']);
  assert.equal(await page.locator('[data-folder="자료"]').isVisible(), true);
  await search.fill('Body-only keyword');
  assert.equal(await page.locator('#notes-list').textContent(), 'No matching folders or notes.', 'Search only matches names and titles.');
  await search.fill('   ');
  assert.equal(await page.locator('[data-note-id]').count(), 4);
  assert.equal(await projects.evaluate(el => el.open), false, 'Clearing search restores the original collapsed state.');
  await search.fill('Untitled');
  assert.equal(await page.locator('[data-note-id]:visible').count(), 2);
  await page.evaluate(() => { window.holdNotesList = true; });
  await page.locator('#notes-tab-global').click();
  await search.fill('Nested note');
  assert.equal(await page.locator('#notes-list').textContent(), '', 'Typing while loading another scope cannot reveal previous-scope records.');
  await page.evaluate(() => {
    window.holdNotesList = false;
    window.dispatchEvent(new MessageEvent('message', { data: window.pendingNotesList }));
  });
  assert.equal(await page.locator('#notes-list').textContent(), 'No matching folders or notes.');
  await search.fill('reusable');
  assert.deepEqual(await page.locator('[data-note-id]:visible').allTextContents(), ['Reusable prompt']);
  await page.locator('#notes-tab-workspace').click();
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent === '');
  assert.equal(await page.locator('#notes-list').textContent(), 'No matching folders or notes.');
  await search.fill('');
  assert.equal(await page.locator('[data-note-id]').count(), 4);
  const after = await page.evaluate(() => ({ records: JSON.stringify(window.noteRecords), writes: window.sentMessages.filter(m => m.type === 'notes.save' || m.type.startsWith('notes.folder.')).length }));
  assert.deepEqual(after, before, 'Searching and opening results do not mutate note data.');
}
async function checkFolderDragging(page) {
  const saved = await page.evaluate(() => ({ records: JSON.parse(JSON.stringify(window.noteRecords.workspace)), folders: [...window.noteFolders.workspace] }));
  await page.locator('#notes-search').fill('');
  await page.evaluate(() => {
    window.noteFolders.workspace = ['Drag', 'Drag/Child', 'Drag/Child/Empty', 'Destination', 'Destination/Inside', 'Collision', 'Collision/Drag'];
    window.noteRecords.workspace = {
      'drag-child': { id: 'drag-child', title: 'Child content', body: 'Keep all text', folder: 'Drag/Child', revision: 1 },
      'drag-root': { id: 'drag-root', title: 'Root drop target', body: 'Root', folder: '', revision: 1 }
    };
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'notes.list.result', scope: 'workspace', notes: Object.values(window.noteRecords.workspace), folders: window.noteFolders.workspace } }));
  });
  const folder = name => page.locator('summary[data-folder="' + name + '"]');
  const rootNote = page.locator('[data-note-id="drag-root"]');
  const writes = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'notes.folder.move').length);
  async function hoverDrag(source, target) {
    await source.hover();
    const box = await target.boundingBox();
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2);
  }
  await folder('Drag').click();
  await folder('Drag/Child').click();
  const original = await page.evaluate(() => JSON.stringify(window.noteRecords));
  const beforeInvalid = await writes();
  for (const target of [folder('Drag/Child'), folder('Collision'), rootNote]) {
    await folder('Drag').dragTo(target);
  }
  await folder('Drag').dragTo(folder('Drag'), { sourcePosition: { x: 30, y: 12 }, targetPosition: { x: 110, y: 12 } });
  assert.equal(await writes(), beforeInvalid, 'Self, descendant, collision and same-parent drops do not send writes or fall through to root.');
  assert.equal(await page.evaluate(() => JSON.stringify(window.noteRecords)), original);

  await hoverDrag(folder('Drag'), folder('Destination'));
  await page.waitForFunction(() => document.querySelector('[data-folder="Destination"]').parentElement.open);
  assert.equal(await folder('Destination/Inside').isVisible(), true, 'Hovering a collapsed folder reveals nested destinations.');
  await page.keyboard.press('Escape'); await page.mouse.up();
  assert.equal(await writes(), beforeInvalid);
  assert.equal(await page.locator('.notes-drop-target, .notes-drag-source').count(), 0);

  await page.evaluate(() => { window.folderReject = true; });
  await folder('Drag').dragTo(folder('Destination/Inside'));
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent.includes('Folder write failed'));
  assert.equal(await page.evaluate(() => JSON.stringify(window.noteRecords)), original);
  assert.equal(await folder('Drag/Child/Empty').isVisible(), true, 'A rejected move preserves the expanded source tree.');

  await page.evaluate(() => { window.holdFolderMove = true; });
  await folder('Drag').dragTo(folder('Destination/Inside'));
  await page.waitForFunction(() => Boolean(window.pendingFolderMove));
  assert.equal(await page.locator('#notes-new').isDisabled(), true);
  assert.equal(await page.locator('#notes-tab-global').isDisabled(), true);
  assert.equal(await folder('Drag').isVisible(), true, 'The source remains visible while its move is awaiting confirmation.');
  await page.evaluate(() => {
    window.holdFolderMove = false;
    window.dispatchEvent(new MessageEvent('message', { data: window.pendingFolderMove }));
  });
  await folder('Destination/Inside/Drag').waitFor();
  assert.equal(await folder('Destination/Inside/Drag/Child/Empty').isVisible(), true, 'Expanded descendants follow their moved folder.');
  assert.equal(await folder('Drag').count(), 0);
  assert.equal(await page.evaluate(() => window.noteRecords.workspace['drag-child'].folder), 'Destination/Inside/Drag/Child');
  assert.equal(await page.evaluate(() => window.noteRecords.workspace['drag-child'].body), 'Keep all text');
  assert.equal(await page.locator('#notes-new').isDisabled(), false);
  await folder('Destination/Inside/Drag').dragTo(rootNote);
  await folder('Drag/Child/Empty').waitFor();
  assert.equal(await page.evaluate(() => window.noteRecords.workspace['drag-child'].folder), 'Drag/Child');

  await folder('Drag/Child').dragTo(folder('Destination'));
  await folder('Destination/Child/Empty').waitFor();
  assert.equal(await folder('Drag').isVisible(), true, 'Moving a child does not move its parent.');
  await folder('Destination/Child').dragTo(folder('Drag'));
  await folder('Drag/Child/Empty').waitFor();
  await folder('Drag/Child/Empty').dragTo(folder('Destination'));
  await folder('Destination/Empty').waitFor();
  await folder('Destination/Empty').dragTo(folder('Drag/Child'));
  await folder('Drag/Child/Empty').waitFor();

  // A long list exercises native drag edge scrolling without moving the header.
  await page.evaluate(() => {
    window.noteFolders.workspace.push(...Array.from({ length: 70 }, (_, index) => 'Scroll ' + String(index).padStart(2, '0')));
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'notes.list.result', scope: 'workspace', notes: Object.values(window.noteRecords.workspace), folders: window.noteFolders.workspace } }));
  });
  await page.locator('#notes-list-view').evaluate(element => { element.scrollTop = 0; });
  await folder('Drag').hover();
  const headerBefore = await page.locator('.notes-header').boundingBox();
  const list = await page.locator('#notes-list-view').boundingBox();
  await page.mouse.down();
  await page.mouse.move(list.x + list.width / 2, list.y + list.height - 8, { steps: 12 });
  await page.mouse.move(list.x + list.width / 2 + 1, list.y + list.height - 8);
  await page.waitForFunction(() => document.querySelector('#notes-list-view').scrollTop > 180);
  assert.deepEqual(await page.locator('.notes-header').boundingBox(), headerBefore, 'Only the list scrolls during dragging.');
  const down = await page.locator('#notes-list-view').evaluate(element => element.scrollTop);
  await page.mouse.move(list.x + list.width / 2, list.y + 8, { steps: 5 });
  await page.mouse.move(list.x + list.width / 2 + 1, list.y + 8);
  await page.waitForFunction(previous => document.querySelector('#notes-list-view').scrollTop < previous - 50, down, { timeout: 5000 });
  await page.keyboard.press('Escape'); await page.mouse.up();
  await page.locator('.notes-drag-source').waitFor({ state: 'hidden' });
  const stopped = await page.locator('#notes-list-view').evaluate(element => element.scrollTop);
  await page.waitForTimeout(150);
  assert.equal(await page.locator('#notes-list-view').evaluate(element => element.scrollTop), stopped, 'Escape stops edge scrolling.');
  assert.equal(await page.locator('.notes-drop-target, .notes-drag-source').count(), 0);

  await page.evaluate(saved => {
    window.noteRecords.workspace = saved.records; window.noteFolders.workspace = saved.folders;
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'notes.list.result', scope: 'workspace', notes: Object.values(saved.records), folders: saved.folders } }));
  }, saved);
  await page.locator('#notes-list-view').evaluate(element => { element.scrollTop = 0; });
}

async function checkExplorerAndAttachments(page, artifactDir) {
  const editor = page.locator('#notes-editor'), explorer = page.locator('#notes-list-view');
  const handle = page.locator('#notes-explorer-resize'), toggle = page.locator('#notes-explorer-toggle');
  const before = await page.locator('#notes-body').inputValue();
  assert.equal(await explorer.isVisible(), true, 'The tree stays visible alongside an open note.');
  assert.equal(await editor.isVisible(), true);
  assert.ok((await explorer.boundingBox()).x < (await editor.boundingBox()).x);
  await handle.focus();
  await page.keyboard.press('ArrowRight');
  const keyboardWidth = Number(await handle.getAttribute('aria-valuenow'));
  assert.equal(await page.evaluate(() => window.saved.notesExplorerWidth), keyboardWidth);
  const separator = await handle.boundingBox();
  await page.mouse.move(separator.x + separator.width / 2, separator.y + 24);
  await page.mouse.down();
  await page.mouse.move(separator.x + 43, separator.y + 24);
  await page.mouse.up();
  assert.ok(Number(await handle.getAttribute('aria-valuenow')) > keyboardWidth + 30, 'Dragging the separator changes the tree width.');
  const resized = Number(await handle.getAttribute('aria-valuenow'));
  await toggle.click();
  assert.equal(await explorer.isVisible(), false);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => window.saved.notesExplorerHidden), true);
  assert.equal(await page.locator('#notes-body').inputValue(), before);
  await toggle.click();
  assert.equal(Number(await handle.getAttribute('aria-valuenow')), resized);
  const attach = page.locator('#notes-attach');
  const revision = await page.evaluate(() => Object.values(window.noteRecords.global)[0].revision);
  await page.evaluate(() => { window.cancelNoteAttachment = true; });
  await attach.click();
  await page.waitForFunction(() => !document.querySelector('#notes-attach').disabled);
  assert.equal(await page.evaluate(() => Object.values(window.noteRecords.global)[0].revision), revision);
  await page.evaluate(() => { window.holdNoteAttachment = true; });
  await attach.click();
  await page.waitForFunction(() => Boolean(window.pendingNoteAttachment));
  assert.equal(await page.locator('#notes-body').isDisabled(), true);
  assert.equal(await page.locator('#notes-tab-workspace').isDisabled(), true);
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { ...window.pendingNoteAttachment.result, requestId: 'stale-pick' } })));
  assert.equal(await attach.isDisabled(), true, 'An unrelated reply cannot unlock an in-flight import.');
  await page.evaluate(() => {
    window.holdNoteAttachment = false;
    window.dispatchEvent(new MessageEvent('message', { data: window.pendingNoteAttachment.result }));
    window.pendingNoteAttachment = null;
  });
  await page.waitForFunction(() => !document.querySelector('#notes-attach').disabled);
  await attach.click();
  await page.waitForFunction(() => document.querySelectorAll('.notes-attachment').length === 2 && !document.querySelector('#notes-attach').disabled);
  await page.waitForFunction(() => { const img = document.querySelector('.notes-attachment img'); return img && !img.hidden && img.complete && img.naturalWidth > 0; });
  assert.equal(await page.locator('.notes-attachment-name').nth(1).textContent(), '<project> plan.pdf (1,024 B)');
  assert.equal(await page.locator('#notes-body').inputValue(), before);
  await page.locator('#notes-back').click();
  await page.locator('#notes-list [data-note-id]').click();
  assert.equal(await page.locator('.notes-attachment').count(), 2, 'Attachments return when reopening a note.');
  await page.waitForFunction(() => document.querySelector('.notes-attachment img')?.naturalWidth > 0);
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'explorer-attachments.png') });
  for (const action of ['open', 'download']) {
    await page.locator('[data-attachment-action="' + action + '"]').nth(1).click();
    const message = await page.evaluate(action => window.sentMessages.findLast(m => m.type === 'notes.attachment.' + action), action);
    assert.equal(message.scope, 'global');
    assert.equal(message.attachmentId, '22222222-2222-4222-8222-222222222222');
  }
  await page.evaluate(() => { window.rejectNoteAttachment = true; });
  await page.locator('[data-attachment-action="open"]').first().click();
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent.includes('File unavailable'));
  assert.equal(await page.locator('#notes-body').inputValue(), before);
  assert.equal(await attach.isEnabled(), true);
  await page.locator('[data-attachment-action="remove"]').nth(1).click();
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent === 'Saved');
  assert.equal(await page.locator('.notes-attachment').count(), 1);
  assert.equal(await page.evaluate(() => Object.values(window.noteRecords.global)[0].attachments.length), 1);
  for (const viewport of [{ width: 465, height: 556 }, { width: 721, height: 402 }]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(50);
    const layout = await page.locator('#notes-panel').evaluate(panel => {
      const content = document.querySelector('#notes-content'), body = document.querySelector('#notes-body');
      const actions = document.querySelector('.notes-actions').getBoundingClientRect(), bounds = panel.getBoundingClientRect();
      return { overflow: content.scrollWidth - content.clientWidth, body: body.getBoundingClientRect().height, actionsFit: actions.bottom <= bounds.bottom + 1 };
    });
    assert.ok(layout.overflow <= 1 && layout.body >= 60 && layout.actionsFit, 'A small editor preserves its body and action buttons: ' + JSON.stringify({ viewport, ...layout }));
    await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'explorer-' + viewport.width + '.png') });
  }
  await page.setViewportSize({ width: 1200, height: 900 });
}

async function checkNotes(page) {
  const artifactDir = artifactDirectory('notes-header');
  fs.mkdirSync(artifactDir, { recursive: true });
  async function checkHeaderLayout(singleRow = false) {
    const layout = await page.locator('.notes-header').evaluate(header => ({
      header: header.getBoundingClientRect().toJSON(),
      controls: ['strong', '#notes-tab-global', '#notes-tab-workspace', '#notes-search', '#notes-folder-add', '#notes-explorer-toggle', '#notes-new', '#notes-close'].map(selector => ({ selector, ...header.querySelector(selector).getBoundingClientRect().toJSON() })),
      overflow: header.parentElement.scrollWidth - header.parentElement.clientWidth
    }));
    assert.ok(layout.overflow <= 1, 'The notes panel has no horizontal overflow.');
    for (const [index, control] of layout.controls.entries()) {
      assert.ok(control.width > 0 && control.height > 0, control.selector + ' is visible in the header.');
      assert.ok(control.left >= layout.header.left - 1 && control.right <= layout.header.right + 1 && control.top >= layout.header.top - 1 && control.bottom <= layout.header.bottom + 1, control.selector + ' fits inside the header.');
      if (singleRow) assert.ok(Math.abs(control.y + control.height / 2 - layout.controls[0].y - layout.controls[0].height / 2) <= 1, 'Wide headers use a single row.');
      for (const other of layout.controls.slice(index + 1)) {
        assert.ok(control.right <= other.left + 1 || other.right <= control.left + 1 || control.bottom <= other.top + 1 || other.bottom <= control.top + 1, control.selector + ' does not overlap ' + other.selector);
      }
    }
    const tabsFit = await page.locator('#notes-scope button').evaluateAll(tabs => tabs.every(tab => {
      const text = document.createRange();
      text.selectNodeContents(tab);
      const label = text.getBoundingClientRect();
      const box = tab.getBoundingClientRect();
      const style = getComputedStyle(tab);
      return label.left >= box.left + parseFloat(style.paddingLeft) - 1 && label.right <= box.right - parseFloat(style.paddingRight) + 1;
    }));
    assert.ok(tabsFit, 'Scope labels retain their padding without overlapping adjacent controls.');
    // Notes are the last tab in the header's tab bar; the panel floats over the current screen below it.
    assert.equal(await page.locator('.maestro-header .maestro-views > #control-notes-view').count(), 1, 'The Notes toggle sits in the top tab bar.');
    assert.equal(await page.locator('.maestro-views > button').last().getAttribute('id'), 'control-notes-view');
    assert.equal(await page.locator('.maestro-footer').count(), 0, 'There is no footer bar or separator.');
    const center = await page.locator('#maestro-center').boundingBox();
    const panel = await page.locator('#notes-panel').boundingBox();
    const header = await page.locator('.maestro-header').boundingBox();
    assert.ok(panel.y >= header.y + header.height + 8, 'The underlying navigation remains exposed above the floating panel.');
    assert.ok(panel.x > center.x && panel.x + panel.width < center.x + center.width, 'The panel has space on both sides instead of replacing the view.');
    assert.ok(panel.width >= center.width - 26, 'Notes retain the full available default width.');
    assert.ok(Math.abs(panel.y + panel.height - center.y - center.height + 12) <= 1, 'The panel uses the bottom space the floating button used to hold.');
    const underlay = await page.locator('#domain-center:visible, #control-logs:visible, #control-dashboard:visible').boundingBox();
    assert.ok(Math.abs(underlay.y + underlay.height - center.y - center.height) <= 1, 'The underlying view fills the bottom area without a reserved footer.');
  }
  assert.equal(await page.locator('#notes-panel').count(), 0, 'Notes remain in Control Center.');
  assert.equal(await page.locator('#notes-toggle').count(), 0, 'The chat notes button is removed.');
  const legacy = { scope: 'workspace', id: 'legacy-draft', title: 'Recovered', body: 'Keep unsaved text', revision: 0, folder: '' };
  await page.evaluate(draft => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ noteDraft: draft })), legacy);
  await page.reload();
  assert.equal(await page.locator('#notes-toggle').count(), 0);
  await page.locator('#prompt').fill('Existing draft');
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'composer.reference', text: 'From notes' } })));
  assert.equal(await page.locator('#prompt').inputValue(), 'Existing draft\n\nFrom notes');
  assert.equal(await page.evaluate(() => window.saved.noteDraft.body), legacy.body);
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'notes.draft.accepted', scope: 'workspace', id: 'wrong-draft' } })));
  assert.equal(await page.evaluate(() => window.saved.noteDraft.body), legacy.body);
  await page.evaluate(draft => window.dispatchEvent(new MessageEvent('message', { data: { type: 'notes.draft.accepted', scope: draft.scope, id: draft.id } })), legacy);
  await page.waitForFunction(() => window.saved.noteDraft === null);
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
  await page.goto(new URL('/center', page.url()).href);
  await page.evaluate(() => {
    const records = { global: {}, workspace: {} };
    const folders = { global: [], workspace: [] };
    const original = window.sentMessages.push.bind(window.sentMessages);
    window.sentMessages.push = function (message) {
      original(message);
      const emit = data => setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data })), 0);
      if (message.type === 'notes.insert') {
        window.insertedNote = message.text;
        emit({ type: 'notes.insert.result', requestId: message.requestId });
      }
      if (message.type === 'notes.list') {
        const result = { type: 'notes.list.result', scope: message.scope, notes: Object.values(records[message.scope]), folders: folders[message.scope] };
        if (window.holdNotesList) window.pendingNotesList = result;
        else emit(result);
      }
      if (['notes.folder.create', 'notes.folder.rename', 'notes.folder.move'].includes(message.type)) {
        const result = { type: 'notes.list.result', requestId: message.requestId, scope: message.scope, notes: Object.values(records[message.scope]) };
        if (window.folderReject) { window.folderReject = false; emit({ ...result, error: 'Folder write failed' }); return; }
        let folder;
        if (message.type === 'notes.folder.create') {
          const base = [message.parent, message.name].filter(Boolean).join('/');
          folder = base;
          for (let i = 2; folders[message.scope].includes(folder); i++) folder = base + ' (' + i + ')';
          folders[message.scope].push(folder);
        } else if (message.type === 'notes.folder.move') {
          folder = [message.parent, message.folder.split('/').at(-1)].filter(Boolean).join('/');
          const contains = path => path === message.folder || path.startsWith(message.folder + '/');
          folders[message.scope] = folders[message.scope].map(path => contains(path) ? folder + path.slice(message.folder.length) : path);
          for (const note of Object.values(records[message.scope])) if (contains(note.folder || '')) {
            records[message.scope][note.id] = { ...note, folder: folder + note.folder.slice(message.folder.length), revision: note.revision + 1 };
          }
          result.notes = Object.values(records[message.scope]);
        } else {
          folder = [...message.folder.split('/').slice(0, -1), message.name].join('/');
          if (folders[message.scope].includes(folder)) { emit({ ...result, error: 'Folder already exists' }); return; }
          folders[message.scope] = folders[message.scope].map(value => value === message.folder ? folder : value);
        }
        const response = { ...result, folder, folders: folders[message.scope] };
        if (message.type === 'notes.folder.move' && window.holdFolderMove) window.pendingFolderMove = response;
        else emit(response);
      }
      if (message.type === 'notes.save') {
        if (window.noteReject) { window.noteReject = false; emit({ type: 'notes.save.result', scope: message.scope, id: message.note.id, error: 'Conflict' }); return; }
        const note = { ...message.note, revision: message.note.revision + 1, updatedAt: new Date().toISOString() };
        records[message.scope][note.id] = note;
        emit({ type: 'notes.save.result', scope: message.scope, id: note.id, note });
      }
      if (message.type.startsWith('notes.attachment.')) {
        const result = { type: 'notes.attachment.result', scope: message.scope, id: message.id, requestId: message.requestId };
        if (window.holdNoteAttachment) { window.pendingNoteAttachment = { message, result }; return; }
        if (window.rejectNoteAttachment) { window.rejectNoteAttachment = false; emit({ ...result, error: 'File unavailable' }); return; }
        if (message.type === 'notes.attachment.add') {
          if (window.cancelNoteAttachment) { window.cancelNoteAttachment = false; emit(result); return; }
          const current = records[message.scope][message.id];
          const note = { ...current, revision: current.revision + 1, attachments: [
            { id: '11111111-1111-4111-8111-111111111111', name: '회의 이미지.png', size: 68, mediaType: 'image/png' },
            { id: '22222222-2222-4222-8222-222222222222', name: '<project> plan.pdf', size: 1024, mediaType: 'application/octet-stream' }
          ] };
          records[message.scope][note.id] = note; emit({ ...result, note });
        } else if (message.type === 'notes.attachment.preview') {
          const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 160;
          const drawing = canvas.getContext('2d'); drawing.fillStyle = '#dce8f0'; drawing.fillRect(0, 0, 320, 160);
          drawing.fillStyle = '#233747'; drawing.font = '24px sans-serif'; drawing.fillText('Meeting notes', 24, 48);
          drawing.fillStyle = '#63879e'; drawing.fillRect(24, 76, 190, 10); drawing.fillRect(24, 100, 250, 10); drawing.fillRect(24, 124, 150, 10);
          emit({ ...result, preview: canvas.toDataURL('image/png') });
        }
        else emit(result);
      }
    };
    window.noteRecords = records;
    window.noteFolders = folders;
  });
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: {
    type: 'project.tasks', entries: [],
    domains: { revision: 1, domains: Array.from({ length: 24 }, (_, index) => ({ id: 'notes-background-' + index, name: 'Background domain ' + index })), assignments: {} },
    team: { status: 'ok', workers: [], domains: [], unplaced: [] }
  } })));
  await page.locator('.domain-list').evaluate(node => { node.scrollTop = 120; });
  const domainState = () => page.evaluate(() => ({
    box: document.querySelector('#domain-center').getBoundingClientRect().toJSON(),
    scroll: document.querySelector('.domain-list').scrollTop
  }));
  const beforeNotes = await domainState();
  await page.locator('#control-notes-view').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#control-notes-view').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#domain-center').isVisible(), true);
  assert.equal(await page.locator('#domain-center-view').getAttribute('aria-current'), 'page');
  assert.equal(await page.locator('#notes-panel').evaluate(el => getComputedStyle(el).position), 'absolute');
  assert.deepEqual(await domainState(), beforeNotes, 'Opening notes preserves the performer list scroll and layout underneath.');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#notes-panel').isVisible(), false);
  assert.equal(await page.locator('#control-notes-view').evaluate(el => el === document.activeElement), true);
  await page.locator('#control-notes-view').click();
  await page.locator('#notes-close').click();
  assert.deepEqual(await domainState(), beforeNotes, 'Closing notes restores the same view without rebuilding it.');
  assert.equal(await page.locator('#control-notes-view').getAttribute('aria-expanded'), 'false');
  await page.locator('#control-notes-view').click();
  await page.locator('#control-notes-view').click();
  assert.equal(await page.locator('#notes-panel').isVisible(), false, 'The floating button also closes notes.');
  await page.locator('#control-notes-view').click();
  await checkHeaderLayout(true);
  await page.locator('.notes-header').screenshot({ path: path.join(artifactDir, 'header-wide.png') });
  await page.locator('#notes-tab-global').click();
  await page.locator('#notes-new').click();
  assert.equal(await page.locator('#notes-folder-add').isVisible(), true, 'Explorer controls remain available while editing a note.');
  await page.locator('#notes-title').fill('Reusable prompt');
  await page.locator('#notes-body').fill('My note\n두 번째 줄');
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent === 'Saved');
  await checkExplorerAndAttachments(page, artifactDir);
  await page.locator('#notes-back').click();
  assert.equal(await page.locator('#notes-folder-add').isVisible(), true);
  await page.locator('#notes-list button').click();
  assert.equal(await page.locator('#notes-body').inputValue(), 'My note\n두 번째 줄');
  await page.locator('#notes-insert').click();
  await page.waitForFunction(() => window.insertedNote === 'My note\n두 번째 줄');
  assert.equal(await page.locator('#notes-body').inputValue(), 'My note\n두 번째 줄');
  await page.locator('#notes-back').click();
  await page.getByRole('tab', { name: 'Workspace', exact: true }).click();
  assert.equal(await page.locator('#notes-tab-workspace').getAttribute('aria-selected'), 'true');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.locator('#notes-tab-global').getAttribute('aria-selected'), 'true');
  await page.keyboard.press('End');
  assert.equal(await page.locator('#notes-tab-workspace').getAttribute('aria-selected'), 'true');
  await page.waitForFunction(() => document.querySelector('#notes-list').textContent === 'No notes yet.');
  await page.locator('#notes-new').click();
  await page.locator('#notes-body').fill('Workspace note');
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent === 'Saved');
  assert.equal(await page.evaluate(() => Object.values(window.noteRecords.global)[0].body), 'My note\n두 번째 줄');
  await page.evaluate(() => { window.noteReject = true; });
  await page.locator('#notes-body').fill('Preserve conflicting edits');
  await page.waitForFunction(() => !document.querySelector('#notes-save-copy').hidden);
  assert.equal(await page.locator('#notes-new').isDisabled(), true);
  assert.equal(await page.locator('#notes-body').inputValue(), 'Preserve conflicting edits');
  await page.locator('#notes-save-copy').click();
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent === 'Saved');
  assert.equal(await page.evaluate(() => Object.values(window.noteRecords.workspace).length), 2);
  await page.locator('#notes-back').click();
  await createFolder(page, 'Projects');
  await page.waitForSelector('[data-folder="Projects"]');
  const note = page.locator('[data-note-id]').first();
  const id = await note.getAttribute('data-note-id');
  await note.dragTo(page.locator('[data-folder="Projects"]'));
  await page.waitForFunction(id => window.noteRecords.workspace[id].folder === 'Projects', id);
  await page.locator('[data-folder="Projects"]').click();
  assert.equal(await page.locator('[data-note-id]:visible').count(), 2);
  const projects = page.locator('.notes-branch').filter({ has: page.locator('summary[data-folder="Projects"]') });
  assert.equal(await projects.locator('[data-note-id]').count(), 1);
  assert.equal(await page.locator('#notes-list select').count(), 0);
  const otherId = await page.locator('#notes-list > .notes-entry [data-note-id]').getAttribute('data-note-id');
  const movedNote = page.locator('[data-note-id="' + id + '"]');
  const otherNote = page.locator('[data-note-id="' + otherId + '"]');
  await otherNote.dragTo(movedNote);
  await page.waitForFunction(id => window.noteRecords.workspace[id].folder === 'Projects', otherId);
  await projects.locator('[data-note-id="' + otherId + '"]').waitFor({ state: 'visible' });
  assert.equal(await page.locator('.notes-drop-target').count(), 0, 'Drop indicators clear after a move.');
  await otherNote.dragTo(page.locator('#notes-list-view'), { targetPosition: await notesBackgroundPosition(page) });
  await page.waitForFunction(id => window.noteRecords.workspace[id].folder === '', otherId);
  const folderBox = await projects.boundingBox();
  await otherNote.dragTo(projects, { targetPosition: { x: 4, y: folderBox.height - 4 } });
  await page.waitForFunction(id => window.noteRecords.workspace[id].folder === 'Projects', otherId);
  await projects.locator('[data-note-id="' + otherId + '"]').waitFor({ state: 'visible' });
  await otherNote.dragTo(page.locator('#notes-list-view'), { targetPosition: await notesBackgroundPosition(page) });
  await page.waitForFunction(id => window.noteRecords.workspace[id].folder === '', otherId);
  await movedNote.dragTo(otherNote);
  await page.waitForFunction(id => window.noteRecords.workspace[id].folder === '', id);
  assert.equal(await projects.locator('[data-note-id]').count(), 0, 'Dropping on a root note moves to the root, not the previously selected folder.');
  const beforeCancelledDrag = await page.evaluate(() => JSON.stringify(window.noteRecords));
  const sourceBox = await movedNote.boundingBox();
  const targetBox = await page.locator('summary[data-folder="Projects"]').boundingBox();
  await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 10 });
  await page.mouse.move(targetBox.x + targetBox.width / 2 + 1, targetBox.y + targetBox.height / 2);
  await page.locator('summary.notes-drop-target').waitFor();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await page.locator('.notes-drop-target').count(), 0, 'Cancelling a drag removes its indicator.');
  assert.equal(await page.evaluate(() => JSON.stringify(window.noteRecords)), beforeCancelledDrag, 'Cancelling a drag does not change note data.');
  await page.evaluate(() => { window.noteReject = true; });
  await movedNote.dragTo(page.locator('summary[data-folder="Projects"]'));
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent.includes('Conflict'));
  assert.equal(await page.evaluate(() => JSON.stringify(window.noteRecords)), beforeCancelledDrag, 'A rejected move preserves note contents and folders.');
  await movedNote.dragTo(page.locator('summary[data-folder="Projects"]'));
  await page.waitForFunction(id => window.noteRecords.workspace[id].folder === 'Projects', id);
  await movedNote.dragTo(otherNote);
  await page.waitForFunction(id => window.noteRecords.workspace[id].folder === '', id);
  await clearFolderSelection(page);
  assert.equal(await page.locator('[data-note-id]').count(), 2);
  await page.locator('[data-folder="Projects"]').click();
  await createFolder(page, 'Nested');
  await page.waitForSelector('[data-folder="Projects/Nested"]', { state: 'attached' });
  if (!(await page.locator('[data-folder="Projects/Nested"]').isVisible())) await page.locator('[data-folder="Projects"]').click();
  await page.locator('[data-folder="Projects/Nested"]').click();
  await page.locator('#notes-new').click();
  await page.locator('#notes-title').fill('Nested note');
  await page.locator('#notes-body').fill('Nested content');
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent === 'Saved');
  await page.locator('#notes-back').click();
  const nestedNote = page.getByRole('button', { name: 'Nested note', exact: true });
  await nestedNote.waitFor({ state: 'visible' });
  await movedNote.dragTo(nestedNote);
  await page.waitForFunction(id => window.noteRecords.workspace[id].folder === 'Projects/Nested', id);
  assert.equal(await page.locator('.notes-drop-target').count(), 0);
  await movedNote.dragTo(otherNote);
  await page.waitForFunction(id => window.noteRecords.workspace[id].folder === '', id);
  await page.locator('[data-folder="Projects"]').focus();
  await page.keyboard.press('Enter');
  assert.equal(await nestedNote.isVisible(), false);
  assert.equal(await page.locator('[data-note-id]:visible').count(), 2);
  await page.keyboard.press('Enter');
  assert.equal(await nestedNote.isVisible(), true);
  await nestedNote.click();
  await page.evaluate(() => { window.holdFolderMove = true; window.pendingFolderMove = null; });
  await page.locator('summary[data-folder="Projects/Nested"]').dragTo(otherNote);
  await page.waitForFunction(() => Boolean(window.pendingFolderMove));
  assert.equal(await page.locator('#notes-body').isDisabled(), true, 'The current note cannot race a folder move with an old revision.');
  await page.evaluate(() => {
    window.holdFolderMove = false;
    window.dispatchEvent(new MessageEvent('message', { data: window.pendingFolderMove }));
    window.pendingFolderMove = null;
  });
  await page.waitForFunction(() => !document.querySelector('#notes-body').disabled);
  assert.equal(await page.locator('#notes-body').inputValue(), 'Nested content');
  await page.locator('#notes-body').fill('Edited after moving its folder');
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent === 'Saved');
  assert.equal(await page.evaluate(() => Object.values(window.noteRecords.workspace).find(note => note.title === 'Nested note').folder), 'Nested');
  await page.locator('summary[data-folder="Nested"]').dragTo(page.locator('summary[data-folder="Projects"]'));
  await page.locator('summary[data-folder="Projects/Nested"]').waitFor();
  await page.locator('#notes-body').fill('Nested content');
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent === 'Saved');
  await page.locator('#notes-back').click();
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'folders.png') });
  await checkNotesSearch(page, artifactDir);
  await checkFolderCreation(page, artifactDir);
  await checkFolderDragging(page);

  await openControlView(page, 'performers');
  assert.equal(await page.locator('#notes-panel').isVisible(), false);
  await page.locator('#control-notes-view').click();
  assert.equal(await page.locator('#notes-panel').isVisible(), true);
  await openControlView(page, 'logs');
  assert.equal(await page.locator('#notes-panel').isVisible(), false);
  await page.locator('#control-notes-view').click();
  assert.equal(await page.locator('#control-logs').isVisible(), true, 'Logs remain visible behind notes.');
  assert.equal(await page.locator('#control-logs-view').getAttribute('aria-current'), 'page');
  await openControlView(page, 'dashboard');
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'usage.report', requestId: window.sentMessages.filter(m => m.type === 'usage.request').at(-1).requestId, runs: [], issues: [] } })));
  assert.equal(await page.locator('#notes-panel').isVisible(), false);
  assert.equal(await page.locator('#control-dashboard').isVisible(), true);
  await page.locator('[data-dashboard-field="period"]').selectOption('week');
  await page.locator('#control-notes-view').click();
  assert.equal(await page.locator('#control-dashboard').isVisible(), true, 'Dashboard remains visible behind notes.');
  assert.equal(await page.locator('#control-dashboard-view').getAttribute('aria-current'), 'page');
  assert.equal(await page.locator('[data-dashboard-field="period"]').inputValue(), 'week');
  assert.equal(await page.locator('#notes-panel').isVisible(), true);
  for (const width of [360, 700, 560, 480, 1200]) {
    await page.setViewportSize({ width, height: 900 });
    await checkHeaderLayout(width === 1200);
  }
  for (const viewport of [{ width: 465, height: 556 }, { width: 721, height: 402 }]) {
    await page.setViewportSize(viewport);
    await checkHeaderLayout();
  }
  assert.equal(await page.evaluate(() => window.sentMessages.some(m => m.type === 'chat.send' || m.type === 'run.cancel')), false);
  await page.setViewportSize({ width: 795, height: 900 });
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await page.locator('#maestro-center').screenshot({ path: path.join(artifactDir, 'notes-floating-button-ko.png') });
  await page.locator('#control-notes-view').click();
  await checkHeaderLayout(true);
  assert.equal(await page.getByRole('searchbox', { name: '폴더명·노트 제목 검색' }).isVisible(), true);
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'notes.list.result', scope: 'workspace', notes: [], folders: [] } })));
  assert.equal(await page.getByText('전체 노트', { exact: true }).count(), 0);
  await page.locator('#maestro-center').screenshot({ path: path.join(artifactDir, 'control-center-notes-ko.png') });
  await page.locator('#maestro-center').screenshot({ path: path.join(artifactDir, 'notes-floating-panel-ko.png') });
  await page.setViewportSize({ width: 360, height: 720 });
  await checkHeaderLayout();
  await page.locator('#notes-folder-add').click();
  const create = await page.evaluate(() => window.sentMessages.findLast(m => m.type === 'notes.folder.create'));
  assert.equal(create.name, '새 폴더');
  await page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: { type: 'notes.list.result', scope: message.scope, requestId: message.requestId, folder: message.name, notes: [], folders: [message.name] } })), create);
  const koreanInput = page.getByRole('textbox', { name: '폴더 이름', exact: true });
  assert.equal(await koreanInput.inputValue(), '새 폴더');
  assert.equal(await koreanInput.evaluate(el => document.activeElement === el && el.selectionStart === 0 && el.selectionEnd === el.value.length), true);
  assert.ok(await page.locator('#notes-panel').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'folder-edit-ko.png') });
  await page.evaluate(draft => window.dispatchEvent(new MessageEvent('message', { data: { type: 'control.notes.open', draft } })), legacy);
  assert.equal(await koreanInput.inputValue(), '새 폴더');
  assert.equal(await page.evaluate(() => window.sentMessages.some(message => message.type === 'notes.draft.accepted')), false);
  await koreanInput.press('Escape');
  await page.evaluate(draft => window.dispatchEvent(new MessageEvent('message', { data: { type: 'control.notes.open', draft, chatTitle: 'Original chat' } })), legacy);
  assert.equal(await page.locator('#notes-body').inputValue(), legacy.body);
  assert.equal(await page.evaluate(() => window.saved.noteDraft.body), legacy.body);
  assert.ok(await page.evaluate(() => window.sentMessages.some(message => message.type === 'notes.draft.accepted' && message.id === 'legacy-draft')));
  assert.ok((await page.locator('#notes-insert').getAttribute('title')).includes('Original chat'));
  await page.locator('#notes-body').fill('Keep latest unsaved edits');
  await page.evaluate(draft => window.dispatchEvent(new MessageEvent('message', { data: { type: 'control.notes.open', draft: { ...draft, id: 'second-draft', body: 'Other draft' } } })), legacy);
  assert.equal(await page.locator('#notes-body').inputValue(), 'Keep latest unsaved edits');
  assert.equal(await page.evaluate(() => window.sentMessages.some(message => message.type === 'notes.draft.accepted' && message.id === 'second-draft')), false);
  await openControlView(page, 'dashboard');
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'usage.report', requestId: window.sentMessages.filter(m => m.type === 'usage.request').at(-1).requestId, runs: [], issues: [] } })));
  await page.locator('[data-dashboard-field="period"]').selectOption('week');
  await page.locator('#control-notes-view').click();
  assert.equal(await page.locator('#notes-body').inputValue(), 'Keep latest unsaved edits', 'Closing and reopening preserves an unsaved draft.');
  await page.locator('#notes-explorer-toggle').click();
  assert.equal(await page.locator('#notes-list-view').isVisible(), false);
  const savedExplorerWidth = await page.evaluate(() => window.saved.notesExplorerWidth);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  assert.equal(await page.locator('#notes-panel').isVisible(), true);
  assert.equal(await page.locator('#control-dashboard').isVisible(), true, 'Reload restores the underlying view independently from notes.');
  assert.equal(await page.locator('[data-dashboard-field="period"]').inputValue(), 'week');
  assert.equal(await page.locator('#notes-body').inputValue(), 'Keep latest unsaved edits');
  assert.equal(await page.locator('#notes-list-view').isVisible(), false, 'Explorer visibility survives a Webview reload.');
  assert.equal(await page.evaluate(() => window.saved.notesExplorerWidth), savedExplorerWidth);
  await page.locator('#notes-explorer-toggle').click();
  assert.equal(await page.locator('#notes-list-view').isVisible(), true);
  await page.locator('#notes-insert').click();
  const insertion = await page.evaluate(() => window.sentMessages.findLast(message => message.type === 'notes.insert'));
  await page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: { type: 'notes.insert.result', requestId: message.requestId, error: 'Chat closed' } })), insertion);
  assert.equal(await page.locator('#notes-insert').isEnabled(), true);
  assert.ok((await page.locator('#notes-status').textContent()).includes('Chat closed'));
  assert.equal(await page.locator('#notes-body').inputValue(), 'Keep latest unsaved edits');
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
  console.log('Control center notes: folder subtree DnD, collision/cycle rejection, hover expansion, edge scrolling, failure/retry, pending state and expansion preservation; DnD onto folder contents/space, nested folders and root rows; cancellation, move failure/retry and marker cleanup; floating panel, view/draft preservation, responsive layout, chat shortcut, folder/title search and existing note flows passed.');
}
module.exports = { checkNotes };
