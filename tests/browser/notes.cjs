const { artifactDirectory } = require('../support/artifact-output.cjs');
const { openControlView } = require('./control-view.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
// The notes panel shows no save notice; a save has settled once the host's record holds the edited body and no error shows.
const noteSettledInPage = () => {
  const body = document.querySelector('#notes-body').value;
  // Fixtures without a host record store settle once the edited body has been sent for saving.
  const records = window.noteRecords ? [...Object.values(window.noteRecords.global || {}), ...Object.values(window.noteRecords.workspace || {})]
    : window.sentMessages.filter(message => message.type === 'notes.save').map(message => message.note);
  return document.querySelector('#notes-status').textContent === '' && records.some(note => note.body === body);
};
const waitNoteSaved = page => page.waitForFunction(noteSettledInPage);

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
  await openControlView(page, 'notes');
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
  await openControlView(page, 'notes');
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
  // The list's skeleton (not a status text) marks the scope load in progress.
  await page.waitForFunction(() => !document.querySelector('#notes-list .af-skeleton') && document.querySelector('#notes-status').textContent === '');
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

async function writeClipboard(page, variant) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
  await page.evaluate(async variant => {
    const canvas = document.createElement('canvas'); canvas.width = 240; canvas.height = 120;
    const drawing = canvas.getContext('2d'); drawing.fillStyle = '#e6eef5'; drawing.fillRect(0, 0, 240, 120);
    drawing.fillStyle = '#2b4a63'; drawing.font = '20px sans-serif'; drawing.fillText('Screenshot', 20, 64);
    const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const text = value => new Blob([value], { type: 'text/plain' });
    const entries = variant === 'image' ? { 'image/png': image }
      : variant === 'office' ? { 'text/plain': text('셀 값'), 'text/html': new Blob(['<table><tr><td>셀 값</td></tr></table>'], { type: 'text/html' }), 'image/png': image }
      : { 'text/plain': text('붙여넣은 문장') };
    await navigator.clipboard.write([new ClipboardItem(entries)]);
  }, variant);
}
async function dragFiles(page, selector, files, data = {}, events = ['dragenter', 'dragover', 'drop']) {
  return page.evaluate(({ selector, files, data, events }) => {
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(new File([file.text ?? 'x'.repeat(file.size || 1)], file.name, { type: file.type || '' }));
    for (const [type, value] of Object.entries(data)) transfer.setData(type, value);
    const target = document.querySelector(selector);
    let prevented = false;
    for (const type of events) {
      const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer });
      target.dispatchEvent(event);
      if (type === 'drop') prevented = event.defaultPrevented;
    }
    return prevented;
  }, { selector, files, data, events });
}
async function checkAttachmentInputs(page, artifactDir, before) {
  const attach = page.locator('#notes-attach'), body = page.locator('#notes-body');
  const list = page.locator('#notes-attachments'), tiles = page.locator('#notes-attachments .notes-attachment');
  const note = () => page.evaluate(() => Object.values(window.noteRecords.global)[0]);
  // Waits until the list holds `count` saved files with no copy pending and the note is saved.
  const settle = count => page.waitForFunction(count => !document.querySelector('#notes-attachments [data-upload-key]')
    && (count === undefined || document.querySelectorAll('#notes-attachments [data-attachment-id]').length === count)
    && document.querySelector('#notes-status').textContent === ''
    && (count === undefined || (Object.values(window.noteRecords.global)[0].attachments || []).length === count), count);
  const imports = () => page.evaluate(() => (window.importedMessages || []).length);
  assert.equal(await list.isVisible(), false, 'An empty attachment list takes no space.');
  const revision = (await note()).revision;
  await page.evaluate(() => { window.cancelNoteAttachment = true; });
  await attach.click();
  await page.waitForFunction(() => !document.querySelector('#notes-attach').disabled);
  assert.equal((await note()).revision, revision, 'A cancelled picker changes nothing.');
  await page.evaluate(() => { window.holdNoteAttachment = true; });
  await attach.click();
  await page.waitForFunction(() => Boolean(window.pendingNoteAttachment));
  assert.equal(await page.locator('#notes-tab-workspace').isDisabled(), true);
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { ...window.pendingNoteAttachment.result, requestId: 'stale-pick' } })));
  assert.equal(await attach.isDisabled(), true, 'An unrelated reply cannot unlock an open picker.');
  await page.evaluate(() => {
    window.holdNoteAttachment = false;
    window.dispatchEvent(new MessageEvent('message', { data: window.pendingNoteAttachment.result }));
    window.pendingNoteAttachment = null;
  });
  await page.waitForFunction(() => !document.querySelector('#notes-attach').disabled);

  // File picker: several files join the list below the body and are saved with the note.
  await attach.click();
  await settle(2);
  assert.equal(await tiles.count(), 2);
  await page.waitForFunction(() => { const img = document.querySelector('.notes-attachment-thumb img'); return img && !img.hidden && img.naturalWidth > 0; });
  assert.deepEqual(await page.locator('.notes-attachment-name').allTextContents(), ['회의 이미지.png', '<project> plan.pdf']);
  assert.deepEqual(await page.locator('.notes-attachment-meta').allTextContents(), ['68 B', '1 KB']);
  assert.deepEqual((await note()).attachments.map(item => item.name), ['회의 이미지.png', '<project> plan.pdf']);
  assert.equal(await body.inputValue(), before);
  const order = await page.evaluate(() => ['.notes-editor-tools', '#notes-body', '#notes-attachments'].map(selector => document.querySelector(selector).getBoundingClientRect().top));
  assert.ok(order[0] < order[1] && order[1] < order[2], 'The toolbar precedes the body and its attachments: ' + order);

  // Typing continues while a dropped file is still being copied.
  await page.evaluate(() => { window.holdImport = true; });
  await dragFiles(page, '#notes-body', [{ name: 'during-edit.txt', text: 'draft' }]);
  await page.locator('[data-upload-key][aria-busy="true"]').waitFor();
  assert.equal(await body.isDisabled(), false, 'The body stays editable during a copy.');
  assert.match(await page.locator('[data-upload-key] .notes-attachment-meta').textContent(), /Processing/);
  assert.equal(await page.locator('#notes-insert').isDisabled(), true, 'Insert waits for pending files.');
  assert.equal(await page.locator('#notes-back').isDisabled(), true, 'The note stays open while its files are copied.');
  await list.screenshot({ path: path.join(artifactDir, 'attachments-processing.png') });
  await page.evaluate(() => {
    window.holdImport = false;
    for (const { message, result } of window.pendingImports.splice(0)) window.dispatchEvent(new MessageEvent('message', { data: { ...result,
      attachment: { id: '00000000-0000-4000-8000-0000000000aa', name: message.name, size: message.size, mediaType: 'application/octet-stream' } } }));
  });
  await settle(3);
  assert.equal(await tiles.count(), 3);

  // Ctrl+V: a screenshot becomes an attachment; text, including Office text with a picture, pastes at the cursor.
  await writeClipboard(page, 'image');
  await body.focus();
  await page.keyboard.press('Control+V');
  await settle(4);
  assert.equal(await tiles.count(), 4);
  const pasted = (await note()).attachments.at(-1);
  assert.match(pasted.name, /^image-\d{8}-\d{6}\.png$/, 'A clipboard screenshot gets a distinct name: ' + pasted.name);
  assert.equal(pasted.mediaType, 'image/png');
  assert.equal(await body.inputValue(), before, 'An image paste leaves the text unchanged.');
  for (const [variant, text] of [['office', '셀 값'], ['text', '붙여넣은 문장']]) {
    const count = await imports();
    await writeClipboard(page, variant);
    await body.evaluate(element => { element.focus(); element.setSelectionRange(2, 2); });
    await page.keyboard.press('Control+V');
    await page.waitForFunction(text => document.querySelector('#notes-body').value.includes(text), text);
    assert.equal(await body.inputValue(), before.slice(0, 2) + text + before.slice(2), variant + ' text is inserted at the cursor.');
    assert.equal(await imports(), count, variant + ' text paste creates no attachment.');
    await body.fill(before);
    await settle();
  }

  // Drop: the whole editor is a target with a visible guide; several files are added at once.
  await dragFiles(page, '#notes-title', [{ name: 'diagram.png', type: 'image/png' }], {}, ['dragenter', 'dragover']);
  assert.equal(await page.locator('.notes-drop-overlay').isVisible(), true, 'Dragging files over the editor shows the drop target.');
  await page.locator('#notes-editor').screenshot({ path: path.join(artifactDir, 'attachments-drop-target.png') });
  const longName = '2026-10-19 분기 운영 회의록 - 모델 설정 변경 사항과 첨부 미리보기 통합에 대한 상세 검토 의견 최종본.txt';
  assert.equal(await dragFiles(page, '#notes-attachments', [{ name: 'diagram.png', type: 'image/png', size: 2048 }, { name: longName, text: '긴 이름' }]), true);
  assert.equal(await page.locator('.notes-drop-overlay').isVisible(), false);
  await settle(6);
  assert.equal(await tiles.count(), 6);
  const longTile = page.locator('.notes-attachment-main').filter({ hasText: '분기 운영' });
  assert.equal(await longTile.getAttribute('title'), longName, 'The full name of a long file is available.');
  assert.match(await longTile.getAttribute('aria-label'), new RegExp(longName.slice(0, 20)));
  // VS Code Explorer drops arrive as URIs; dropped web links stay ordinary text drops.
  assert.equal(await dragFiles(page, '#notes-body', [], { 'application/vnd.code.uri-list': 'file:///workspace/src/main.ts\nfile:///workspace/README.md' }), true);
  await settle(8);
  assert.equal(await tiles.count(), 8);
  const uriImports = await page.evaluate(() => window.importedMessages.slice(-2).map(message => message.uri));
  assert.deepEqual(uriImports, ['file:///workspace/src/main.ts', 'file:///workspace/README.md']);
  const beforeLink = await imports();
  assert.equal(await dragFiles(page, '#notes-body', [], { 'text/uri-list': 'https://example.com/page' }), false, 'A web link drop keeps its default.');
  assert.equal(await imports(), beforeLink);

  // A failed copy stays visible with its reason and can be retried.
  await page.evaluate(() => { window.rejectImport = true; });
  await dragFiles(page, '#notes-body', [{ name: 'report.csv', text: 'a,b' }]);
  const failed = page.locator('[data-upload-key]');
  await page.locator('.notes-attachment-retry').waitFor();
  assert.match(await failed.textContent(), /Failed[\s\S]*Disk full/);
  assert.equal(await page.locator('#notes-back').isDisabled(), false, 'A failed copy does not lock the note.');
  await list.screenshot({ path: path.join(artifactDir, 'attachments-failed.png') });
  await page.locator('.notes-attachment-retry').click();
  await settle(9);
  assert.equal(await tiles.count(), 9);
  assert.equal((await note()).attachments.at(-1).name, 'report.csv');

  // Images open in a larger view; ordinary files open in the editor.
  await page.locator('[data-attachment-action="preview"]').first().click();
  const dialog = page.getByRole('dialog', { name: '회의 이미지.png' });
  await dialog.waitFor();
  await page.waitForFunction(() => document.querySelector('.notes-preview-frame img')?.naturalWidth > 0);
  assert.match(await dialog.textContent(), /회의 이미지\.png[\s\S]*68 B/);
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'attachment-zoom.png') });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await page.locator('#notes-panel').isVisible(), true, 'Escape closes only the larger view.');
  assert.equal(await page.locator('[data-attachment-action="preview"]').first().evaluate(el => el === document.activeElement), true);
  const pdf = page.locator('.notes-attachment').filter({ hasText: '<project> plan.pdf' });
  await pdf.locator('[data-attachment-action="open"]').click();
  await pdf.locator('[data-attachment-action="download"]').click();
  const actions = await page.evaluate(() => window.sentMessages.filter(m => /^notes\.attachment\.(open|download)$/.test(m.type)).slice(-2));
  assert.deepEqual(actions.map(m => [m.type, m.scope, m.attachmentId]), [['notes.attachment.open', 'global', '00000000-0000-4000-8000-000000000002'], ['notes.attachment.download', 'global', '00000000-0000-4000-8000-000000000002']]);
  await page.evaluate(() => { window.rejectNoteAttachment = true; });
  await pdf.locator('[data-attachment-action="open"]').click();
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent.includes('File unavailable'));
  assert.match(await pdf.locator('.notes-attachment-error').textContent(), /File unavailable/);
  assert.equal(await body.inputValue(), before);

  // Reopening the note restores the body and every saved copy.
  const saved = (await note()).attachments;
  await page.locator('#notes-back').click();
  await page.locator('#notes-list [data-note-id]').click();
  assert.equal(await body.inputValue(), before);
  assert.equal(await tiles.count(), saved.length, 'Attachments return when reopening a note.');
  await page.waitForFunction(() => document.querySelector('.notes-attachment-thumb img')?.naturalWidth > 0);
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'attachments-reopened.png') });

  await pdf.locator('[data-attachment-action="remove"]').click();
  await settle(saved.length - 1);
  assert.equal(await tiles.count(), saved.length - 1);
  assert.equal((await note()).attachments.some(item => item.name === '<project> plan.pdf'), false, 'Removing detaches only that file.');

  // Copy copies the body text; Insert carries the body and every attachment without sending.
  await page.locator('#notes-more').click();
  await page.locator('#notes-copy').click();
  const copy = await page.evaluate(() => window.sentMessages.findLast(m => m.type === 'message.copy'));
  assert.equal(copy.text, before);
  assert.equal(await page.locator('#notes-status').textContent(), '', 'Copying shows no notice');
  await page.locator('#notes-insert').click();
  await page.waitForFunction(() => window.insertedMessage && !document.querySelector('#notes-insert').disabled);
  const inserted = await page.evaluate(() => window.insertedMessage);
  assert.equal(inserted.text, before);
  assert.equal(inserted.scope, 'global');
  assert.deepEqual(inserted.attachmentIds, (await note()).attachments.map(item => item.id));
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
  await checkAttachmentInputs(page, artifactDir, before);
  for (const viewport of [{ width: 465, height: 556 }, { width: 721, height: 402 }]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(50);
    const layout = await page.locator('#notes-panel').evaluate(panel => {
      const content = document.querySelector('#notes-content'), body = document.querySelector('#notes-body');
      const actions = document.querySelector('.notes-editor-tools').getBoundingClientRect(), bounds = panel.getBoundingClientRect();
      const list = document.querySelector('#notes-attachments');
      const buttons = [...document.querySelectorAll('.notes-editor-tools button:not([hidden])')].map(button => button.getBoundingClientRect());
      const tile = list.querySelector('.notes-attachment')?.getBoundingClientRect(), visible = list.getBoundingClientRect();
      return { overflow: content.scrollWidth - content.clientWidth, body: body.getBoundingClientRect().height, actionsFit: actions.bottom <= bounds.bottom + 1,
        buttonsVisible: buttons.every(button => button.top >= bounds.top - 1 && button.bottom <= bounds.bottom + 1),
        tileVisible: !tile || (tile.bottom <= visible.bottom + 1 && tile.top >= visible.top - 1), attachmentsScroll: list.scrollHeight > list.clientHeight, listHeight: list.clientHeight, tileHeight: tile?.height };
    });
    assert.ok(layout.overflow <= 1 && layout.body >= 60 && layout.actionsFit && layout.buttonsVisible && layout.tileVisible && layout.attachmentsScroll,
      'A small editor preserves its body, every action button and one whole attachment row: ' + JSON.stringify({ viewport, ...layout }));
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
      controls: ['strong', '#notes-tab-global', '#notes-tab-workspace', '#notes-search'].map(selector => ({ selector, ...header.querySelector(selector).getBoundingClientRect().toJSON() })),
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
    assert.equal(await page.locator('.maestro-views').count(), 0, 'Feature tabs are removed.');
    assert.equal(await page.locator('.maestro-header').isVisible(), false, 'Notes have their own editor header.');
    const center = await page.locator('#maestro-center').boundingBox();
    const panel = await page.locator('#notes-panel').boundingBox();
    assert.ok(Math.abs(panel.x - center.x) <= 1 && Math.abs(panel.width - center.width) <= 1, 'Notes use the full editor width.');
    assert.ok(Math.abs(panel.y - center.y) <= 1 && Math.abs(panel.height - center.height) <= 1, 'Notes fill the editor height.');
    assert.equal(await page.locator('#domain-center:visible, #dashboard-panel-logs:visible, #control-dashboard:visible').count(), 0, 'Notes have no underlying feature screen.');
  }
  assert.equal(await page.locator('#notes-panel').count(), 0, 'Notes remain in Control Center.');
  assert.equal(await page.locator('#notes-toggle').count(), 0, 'The chat notes button is removed.');
  const legacy = { scope: 'workspace', id: 'legacy-draft', title: 'Recovered', body: 'Keep unsaved text', revision: 0, folder: '' };
  await page.evaluate(draft => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ noteDraft: draft })), legacy);
  await page.reload();
  assert.equal(await page.locator('#notes-toggle').count(), 0);
  await page.locator('#prompt').fill('Existing draft');
  const chip = (id, name, kind = 'file') => ({ id, name, kind, uri: 'file:///storage/' + id + '-' + name });
  await page.evaluate(attachment => window.dispatchEvent(new MessageEvent('message', { data: { type: 'attachments.add', attachments: [attachment] } })), chip('existing-chip', 'draft.log'));
  const sentBefore = await page.evaluate(() => window.sentMessages.length);
  // The Host delivers "Insert into input" as the note text followed by the note's staged files.
  await page.evaluate(files => {
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'composer.reference', text: 'From notes' } }));
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'attachments.add', attachments: files } }));
  }, [chip('note-file', '<project> plan.pdf'), chip('note-image', '회의 이미지.png', 'image')]);
  assert.equal(await page.locator('#prompt').inputValue(), 'Existing draft\n\nFrom notes');
  assert.deepEqual(await page.locator('#attachment-list .attachment-chip-name').allTextContents(), ['draft.log', '<project> plan.pdf', '회의 이미지.png'], 'Note files join the existing attachments.');
  const sentAfter = await page.evaluate(count => window.sentMessages.slice(count).map(message => message.type), sentBefore);
  assert.ok(!sentAfter.some(type => /^(chat\.send|chat\.submit|composer\.submit)/.test(type)), 'Inserting a note never sends: ' + sentAfter);
  await page.locator('.composer-region').screenshot({ path: path.join(artifactDir, 'composer-note-insert.png') });
  await page.evaluate(() => { for (const button of document.querySelectorAll('#attachment-list .attachment-remove')) button.click(); });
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
        window.insertedNote = message.text; window.insertedMessage = message;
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
          emit({ ...result, uris: ['file:///home/user/%ED%9A%8C%EC%9D%98%20%EC%9D%B4%EB%AF%B8%EC%A7%80.png', 'file:///home/user/%3Cproject%3E%20plan.pdf'] });
        } else if (message.type === 'notes.attachment.import') {
          window.importedMessages = [...(window.importedMessages || []), message];
          if (window.holdImport) { window.pendingImports = [...(window.pendingImports || []), { message, result }]; return; }
          if (window.rejectImport) { window.rejectImport = false; emit({ ...result, error: 'Disk full' }); return; }
          const name = message.uri ? decodeURIComponent(message.uri.split('/').at(-1)) : message.name;
          const counter = window.importCounter = (window.importCounter || 0) + 1;
          const attachment = { id: '00000000-0000-4000-8000-' + String(counter).padStart(12, '0'), name,
            size: message.uri ? (/\.png$/.test(name) ? 68 : 1024) : message.size, mediaType: /\.png$/i.test(name) ? 'image/png' : 'application/octet-stream' };
          setTimeout(() => emit({ ...result, attachment }), window.importDelay || 0);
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
  await page.locator('#control-flow .flow-viewport').evaluate(node => { node.scrollTop = 120; });
  const domainState = () => page.evaluate(() => ({
    box: document.querySelector('#control-flow').getBoundingClientRect().toJSON(),
    scroll: document.querySelector('#control-flow .flow-viewport').scrollTop
  }));
  const beforeNotes = await domainState();
  await openControlView(page, 'notes');
  assert.equal(await page.locator('#control-flow').isVisible(), false);
  assert.equal(await page.locator('#notes-panel').evaluate(el => getComputedStyle(el).position), 'static');
  assert.equal(await page.locator('#notes-close').count(), 0, 'The editor tab owns closing.');
  await openControlView(page, 'performers');
  assert.deepEqual(await domainState(), beforeNotes, 'Returning to performers preserves its list.');
  await openControlView(page, 'notes');
  await checkHeaderLayout(true);
  await page.locator('.notes-header').screenshot({ path: path.join(artifactDir, 'header-wide.png') });
  await page.locator('#notes-tab-global').click();
  await page.locator('#notes-new').click();
  assert.equal(await page.locator('#notes-folder-add').isVisible(), true, 'Explorer controls remain available while editing a note.');
  await page.locator('#notes-title').fill('Reusable prompt');
  await page.locator('#notes-body').fill('My note\n두 번째 줄');
  await waitNoteSaved(page);
  const share = page.locator('#notes-share');
  assert.equal(await share.getAttribute('aria-pressed'), 'false', 'New notes default to private.');
  await share.click();
  await page.waitForFunction(() => document.querySelector('#notes-share').getAttribute('aria-pressed') === 'true' && !document.querySelector('#notes-share').disabled);
  assert.equal(await share.textContent(), 'Stop sharing');
  await page.locator('#notes-back').click();
  await page.locator('#notes-list button').click();
  assert.equal(await share.getAttribute('aria-pressed'), 'true', 'Sharing persists when reopening a note.');
  await share.click();
  await page.waitForFunction(() => document.querySelector('#notes-share').getAttribute('aria-pressed') === 'false' && !document.querySelector('#notes-share').disabled);
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'note-sharing.png') });
  await checkExplorerAndAttachments(page, artifactDir);
  await page.locator('#notes-back').click();
  assert.equal(await page.locator('#notes-folder-add').isVisible(), true);
  await page.locator('#notes-list button').click();
  assert.equal(await page.locator('#notes-body').inputValue(), 'My note\n두 번째 줄');
  await page.locator('#notes-insert').click();
  await page.waitForFunction(() => window.insertedNote === 'My note\n두 번째 줄');
  assert.equal(await share.getAttribute('aria-pressed'), 'false', 'Explicit insertion does not share the note.');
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
  await waitNoteSaved(page);
  assert.equal(await page.evaluate(() => Object.values(window.noteRecords.global)[0].body), 'My note\n두 번째 줄');
  await page.evaluate(() => { window.noteReject = true; });
  await page.locator('#notes-body').fill('Preserve conflicting edits');
  await page.waitForFunction(() => !document.querySelector('#notes-save-copy').hidden);
  assert.equal(await page.locator('#notes-new').isDisabled(), true);
  assert.equal(await page.locator('#notes-body').inputValue(), 'Preserve conflicting edits');
  await page.locator('#notes-more').click();
  await page.locator('#notes-save-copy').click();
  await waitNoteSaved(page);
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
  await waitNoteSaved(page);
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
  await waitNoteSaved(page);
  assert.equal(await page.evaluate(() => Object.values(window.noteRecords.workspace).find(note => note.title === 'Nested note').folder), 'Nested');
  await page.locator('summary[data-folder="Nested"]').dragTo(page.locator('summary[data-folder="Projects"]'));
  await page.locator('summary[data-folder="Projects/Nested"]').waitFor();
  await page.locator('#notes-body').fill('Nested content');
  await waitNoteSaved(page);
  await page.locator('#notes-back').click();
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'folders.png') });
  await checkNotesSearch(page, artifactDir);
  await checkFolderCreation(page, artifactDir);
  await checkFolderDragging(page);

  await openControlView(page, 'performers');
  assert.equal(await page.locator('#notes-panel').isVisible(), false);
  await openControlView(page, 'notes');
  assert.equal(await page.locator('#notes-panel').isVisible(), true);
  await openControlView(page, 'logs');
  assert.equal(await page.locator('#notes-panel').isVisible(), false);
  await openControlView(page, 'notes');
  assert.equal(await page.locator('#dashboard-panel-logs').isVisible(), false, 'Notes have their own screen.');
  assert.equal(await page.locator('body').getAttribute('data-control-view'), 'notes');
  await openControlView(page, 'dashboard');
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'usage.report', requestId: window.sentMessages.filter(m => m.type === 'usage.request').at(-1).requestId, runs: [], issues: [] } })));
  assert.equal(await page.locator('#notes-panel').isVisible(), false);
  assert.equal(await page.locator('#control-dashboard').isVisible(), true);
  await page.locator('[data-dashboard-tab="tokens"]').click();
  await page.locator('[data-token-scope="project"]').click();
  await page.locator('[data-dashboard-field="period"]').selectOption('week');
  await openControlView(page, 'notes');
  assert.equal(await page.locator('#control-dashboard').isVisible(), false, 'Notes have their own screen.');
  assert.equal(await page.locator('body').getAttribute('data-control-view'), 'notes');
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
  await page.locator('#maestro-center').screenshot({ path: path.join(artifactDir, 'control-launcher-ko.png') });
  await openControlView(page, 'notes');
  await checkHeaderLayout(true);
  assert.equal(await page.getByRole('searchbox', { name: '폴더명·노트 제목 검색' }).isVisible(), true);
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'notes.list.result', scope: 'workspace', notes: [], folders: [] } })));
  assert.equal(await page.getByText('전체 노트', { exact: true }).count(), 0);
  await page.locator('#maestro-center').screenshot({ path: path.join(artifactDir, 'control-center-notes-ko.png') });
  await page.locator('#maestro-center').screenshot({ path: path.join(artifactDir, 'notes-editor-ko.png') });
  await page.setViewportSize({ width: 360, height: 720 });
  await checkHeaderLayout();
  if (await page.locator('#notes-explorer-toggle').getAttribute('aria-expanded') !== 'true') await page.locator('#notes-explorer-toggle').click();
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
  await page.locator('[data-dashboard-tab="tokens"]').click();
  await page.locator('[data-token-scope="project"]').click();
  await page.locator('[data-dashboard-field="period"]').selectOption('week');
  await openControlView(page, 'notes');
  assert.equal(await page.locator('#notes-body').inputValue(), 'Keep latest unsaved edits', 'Closing and reopening preserves an unsaved draft.');
  await page.locator('#notes-explorer-toggle').click();
  assert.equal(await page.locator('#notes-list-view').isVisible(), false);
  const savedExplorerWidth = await page.evaluate(() => window.saved.notesExplorerWidth);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  assert.equal(await page.locator('#notes-panel').isVisible(), true);
  assert.equal(await page.locator('#control-dashboard').isVisible(), false, 'Reload restores the independent Notes screen.');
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
  // Korean screen with the body text of a real note: attachments below the body, one failed copy with its reason.
  await page.evaluate(() => {
    const original = window.sentMessages.push.bind(window.sentMessages);
    const emit = data => setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data })), 0);
    let counter = 0;
    window.sentMessages.push = function (message) {
      original(message);
      if (message.type === 'notes.save') emit({ type: 'notes.save.result', scope: message.scope, id: message.note.id, note: { ...message.note, revision: message.note.revision + 1, updatedAt: new Date().toISOString() } });
      if (message.type === 'notes.attachment.import') {
        const result = { type: 'notes.attachment.result', scope: message.scope, id: message.id, requestId: message.requestId };
        if (/검토/.test(message.name)) { emit({ ...result, error: '디스크 공간이 부족합니다.' }); return; }
        emit({ ...result, attachment: { id: '00000000-0000-4000-8000-00000000ko' + String(++counter).padStart(2, '0'), name: message.name, size: message.size, mediaType: /\.png$/.test(message.name) ? 'image/png' : 'application/octet-stream' } });
      }
      if (message.type === 'notes.attachment.preview') {
        const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180;
        const drawing = canvas.getContext('2d'); drawing.fillStyle = '#1f2a33'; drawing.fillRect(0, 0, 320, 180);
        drawing.fillStyle = '#3d8bd9'; drawing.fillRect(0, 0, 320, 28); drawing.fillStyle = '#c9d4dd'; drawing.fillRect(20, 52, 220, 10); drawing.fillRect(20, 76, 180, 10);
        emit({ type: 'notes.attachment.result', scope: message.scope, id: message.id, requestId: message.requestId, preview: canvas.toDataURL('image/png') });
      }
    };
  });
  // The save posted before this responder existed still waits for its reply.
  await page.evaluate(() => {
    const pending = window.sentMessages.findLast(message => message.type === 'notes.save');
    if (pending) window.dispatchEvent(new MessageEvent('message', { data: { type: 'notes.save.result', scope: pending.scope, id: pending.note.id, note: { ...pending.note, revision: pending.note.revision + 1, updatedAt: new Date().toISOString() } } }));
  });
  await page.setViewportSize({ width: 795, height: 900 });
  await page.locator('#notes-body').fill('지금 문서를 보면 docs 에 있는걸 코덱스 스킬 문서로 전파 하고 있잖아?');
  await dragFiles(page, '#notes-body', [{ name: '화면 캡처 2026-10-19 222801.png', type: 'image/png', size: 182400 }, { name: 'agent-settings-store.ts', text: 'export {}' },
    { name: '모델 설정 변경 검토 의견.pdf', size: 52000 }]);
  await page.locator('.notes-attachment-retry').waitFor();
  await page.waitForFunction(() => document.querySelector('.notes-attachment-thumb img')?.naturalWidth > 0);
  assert.deepEqual(await page.locator('.notes-attachment-meta').allTextContents(), ['178 KB', '9 B', '실패']);
  assert.match(await page.locator('[data-upload-key]').textContent(), /디스크 공간이 부족합니다/);
  assert.equal(await page.locator('.notes-attachment-retry').textContent(), '다시 시도');
  assert.equal(await page.locator('#notes-copy').textContent(), '본문 복사');
  await waitNoteSaved(page);
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'attachments-ko.png') });
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
  console.log('Control center notes: folder subtree DnD, collision/cycle rejection, hover expansion, edge scrolling, failure/retry, pending state and expansion preservation; DnD onto folder contents/space, nested folders and root rows; cancellation, move failure/retry and marker cleanup; independent Notes editor, view/draft preservation, responsive layout, chat shortcut, folder/title search and existing note flows passed.');
}
async function checkNoteToolbar(page, artifactDir) {
  const originalViewport = page.viewportSize();
  const controls = ['notes-share', 'notes-attach', 'notes-insert', 'notes-more', 'notes-back'];
  for (const size of [{ width: 1000, height: 820 }, { width: 721, height: 402 }, { width: 465, height: 556 }]) {
    await page.setViewportSize(size);
    for (const collapsed of [false, true]) {
      if ((await page.locator('#notes-explorer-toggle').getAttribute('aria-expanded') === 'false') !== collapsed) {
        await page.locator('#notes-explorer-toggle').click();
      }
      const geometry = await page.evaluate(ids => {
        const panel = document.querySelector('#notes-panel');
        const editor = document.querySelector('#notes-editor');
        return {
          overflow: panel.scrollWidth - panel.clientWidth,
          editorOverflow: editor.scrollWidth - editor.clientWidth,
          editor: editor.getBoundingClientRect().toJSON(),
          body: document.querySelector('#notes-body').getBoundingClientRect().toJSON(),
          buttons: [...ids, 'notes-explorer-toggle', 'notes-new', 'notes-folder-add'].map(id => ({ id, ...document.getElementById(id).getBoundingClientRect().toJSON() }))
        };
      }, controls);
      assert.ok(geometry.overflow <= 1 && geometry.editorOverflow <= 1, 'The toolbar fits without horizontal scrolling.');
      for (const button of geometry.buttons) {
        assert.ok(button.width > 0 && button.height > 0 && button.x >= 0 && button.y >= 0 && button.right <= size.width && button.bottom <= size.height, button.id + ' stays visible.');
        if (controls.includes(button.id)) {
          assert.ok(button.bottom < geometry.body.top, button.id + ' is above the body.');
          assert.ok(button.left >= geometry.editor.left && button.right <= geometry.editor.right, button.id + ' stays inside the editor.');
        }
      }
      for (const [index, button] of geometry.buttons.entries()) for (const other of geometry.buttons.slice(index + 1)) {
        assert.ok(button.right <= other.left + 1 || other.right <= button.left + 1 || button.bottom <= other.top + 1 || other.bottom <= button.top + 1, button.id + ' does not overlap ' + other.id);
      }
      await page.locator('#notes-more').focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.activeElement.id === 'notes-copy');
      const menu = await page.locator('#notes-more-menu').boundingBox();
      assert.ok(menu.x >= 0 && menu.y >= 0 && menu.x + menu.width <= size.width && menu.y + menu.height <= size.height, 'Open menu remains inside the viewport.');
      if (!collapsed && size.width === 465) await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'menu-narrow.png') });
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#notes-more').evaluate(el => el === document.activeElement), true, 'Escape restores focus to More.');
    }
  }
  await page.locator('#notes-more').click();
  await page.locator('#notes-copy').click();
  assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'message.copy').at(-1).text), '참고 자료입니다.');
  assert.equal(await page.locator('#notes-more-menu').isVisible(), false);
  await page.locator('#notes-more').click();
  await page.locator('#notes-body').click();
  assert.equal(await page.locator('#notes-more-menu').isVisible(), false, 'Outside click dismisses More.');
  await page.locator('#notes-more').click();
  assert.equal(await page.locator('#notes-more-menu').evaluate(el => getComputedStyle(el, '::backdrop').backgroundColor), 'rgba(0, 0, 0, 0)', 'More does not dim the editor.');
  await openControlView(page, 'performers');
  await page.waitForFunction(() => !document.querySelector('#notes-more-menu').matches(':popover-open'));
  await openControlView(page, 'notes');
  await page.locator('#notes-attach').click();
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'notes.attachment.add'));
  await page.evaluate(() => {
    const request = window.sentMessages.filter(message => message.type === 'notes.attachment.add').at(-1);
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'notes.attachment.result', scope: request.scope, id: request.id, requestId: request.requestId, cancelled: true } }));
  });
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'toolbar-narrow.png') });
  await page.locator('#notes-explorer-toggle').click();
  await page.setViewportSize(originalViewport);
}

async function checkNoteSharing(page, language = 'en') {
  const artifactDir = artifactDirectory('note-toolbar-' + language);
  await page.goto(new URL('/center?lang=' + language, page.url()).href);
  await page.evaluate(() => {
    window.noteRecords = { global: {}, workspace: {} };
    const original = window.sentMessages.push.bind(window.sentMessages);
    window.sentMessages.push = message => {
      original(message);
      const emit = data => setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data })), 0);
      if (message.type === 'notes.list') emit({ type: 'notes.list.result', scope: message.scope, notes: Object.values(window.noteRecords[message.scope]), folders: [] });
      if (message.type === 'notes.save') {
        const result = { type: 'notes.save.result', scope: message.scope, id: message.note.id, requestId: message.requestId };
        if (window.rejectSharing) { window.rejectSharing = false; emit({ ...result, error: 'Save failed' }); return; }
        const note = { ...message.note, revision: message.note.revision + 1, updatedAt: new Date().toISOString() };
        window.noteRecords[message.scope][note.id] = note;
        emit({ ...result, note });
      }
      if (message.type === 'notes.insert') { window.insertedNote = message; emit({ type: 'notes.insert.result', requestId: message.requestId }); }
    };
  });
  await openControlView(page, 'notes');
  await page.locator('#notes-new').click();
  await page.locator('#notes-title').fill('Project background');
  await page.locator('#notes-body').fill('참고 자료입니다.');
  await waitNoteSaved(page);
  const share = page.locator('#notes-share');
  const settled = state => page.waitForFunction(expected => {
    const button = document.querySelector('#notes-share');
    return !button.disabled && button.getAttribute('aria-pressed') === expected;
  }, String(state));
  await settled(false);
  await checkNoteToolbar(page, artifactDir);
  await share.focus(); await page.keyboard.press('Space');
  await settled(true);
  assert.equal(await share.textContent(), language === 'ko' ? '공유 해제' : 'Stop sharing');
  await page.locator('#notes-back').click();
  await page.locator('[data-note-id]').click();
  await settled(true);
  await page.locator('#notes-body').fill('수정한 참고 자료입니다.');
  await waitNoteSaved(page); await settled(true);
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'shared.png') });
  await share.click(); await settled(false);
  await page.locator('#notes-insert').click();
  await page.waitForFunction(() => Boolean(window.insertedNote));
  assert.equal(await page.evaluate(() => window.insertedNote.text), '수정한 참고 자료입니다.');
  await settled(false);
  assert.equal(await page.evaluate(() => window.sentMessages.some(message => message.type === 'chat.send')), false);
  await page.setViewportSize({ width: 465, height: 556 });
  const bounds = await share.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 465 && bounds.y + bounds.height <= 556);
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDir, 'private-narrow.png') });
  await page.evaluate(() => { window.rejectSharing = true; });
  await share.click();
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent.includes('Save failed'));
  assert.equal(await share.getAttribute('aria-pressed'), 'false', 'A failed sharing save never claims that a note is shared.');
  assert.equal(await page.evaluate(() => Object.values(window.noteRecords.workspace).some(note => note.shared === true)), false);
  await page.locator('#notes-more').click();
  await page.locator('#notes-save-copy').click(); await settled(false);
  console.log('Notes: toolbar separation, three viewport sizes, expanded/collapsed explorer, menu keyboard focus/Escape/outside dismissal, copy, attachment action, private default, sharing persistence, revocation, explicit insertion and failed-save state passed.');
  if (language === 'en') await checkNoteSharing(page, 'ko');
}

// A host with dozens of notes in nested folders and long bodies; saves and lists answer on the next task like the extension host.
async function openLargeNotes(page) {
  await page.goto(new URL('/center', page.url()).href);
  await page.evaluate(() => {
    const paragraph = '회의에서 정한 작업 순서와 확인할 항목을 정리합니다. Each line keeps the decisions, owners and follow-up checks. ';
    const folders = ['Projects', 'Projects/Agent', 'Projects/Agent/Notes', 'Research', 'Research/Papers', 'Meetings', 'Meetings/2026', 'Archive'];
    const records = { global: {}, workspace: {} };
    for (let index = 0; index < 60; index++) {
      const id = '00000000-0000-4000-8000-' + String(index).padStart(12, '0');
      records.workspace[id] = { id, title: 'Note ' + String(index).padStart(2, '0') + ' 기록', body: paragraph.repeat(60), folder: index % 3 ? folders[index % folders.length] : '',
        revision: 1, shared: false, updatedAt: new Date(Date.UTC(2026, 10, 1, 0, index)).toISOString() };
    }
    window.noteRecords = records;
    window.noteFolders = { global: [], workspace: folders };
    window.measurePersistence = true;
    const original = window.sentMessages.push.bind(window.sentMessages);
    window.sentMessages.push = message => {
      original(message);
      const emit = data => setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data })), 0);
      if (message.type === 'notes.list') emit({ type: 'notes.list.result', scope: message.scope, ...(message.requestId ? { requestId: message.requestId } : {}),
        notes: Object.values(records[message.scope]), folders: window.noteFolders[message.scope] });
      if (message.type === 'notes.save') {
        const result = { type: 'notes.save.result', scope: message.scope, id: message.note.id, requestId: message.requestId };
        if (window.noteReject) { window.noteReject = false; emit({ ...result, error: 'This note changed in another chat. Save a copy to keep your edits.' }); return; }
        if (window.holdNoteSave) { window.heldNoteSave = { ...result, note: { ...message.note, revision: message.note.revision + 1, updatedAt: new Date().toISOString() } }; return; }
        const note = { ...message.note, revision: message.note.revision + 1, updatedAt: new Date().toISOString() };
        records[message.scope][note.id] = note;
        emit({ ...result, note });
      }
    };
  });
  await openControlView(page, 'notes');
  await page.locator('#notes-list > .notes-entry [data-note-id]').first().waitFor();
  for (const folder of ['Projects', 'Projects/Agent', 'Research', 'Meetings']) await page.locator('summary[data-folder="' + folder + '"]').click();
}
// Typing rhythm with short gaps and thinking pauses; the same keys and delays run before and after a change.
const TYPING_DELAYS = [90, 140, 110, 260, 120, 80, 300, 130, 100, 240];
async function measureNoteTyping(page, text) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.evaluate(() => {
    const metrics = window.noteTypingMetrics = { latencies: [], longTasks: 0, longTaskMs: 0, listNodes: 0, listRebuilds: 0, toggles: 0, statusChanges: 0, saveResults: 0 };
    window.persistenceCalls = 0;
    metrics.saves = window.sentMessages.filter(message => message.type === 'notes.save').length;
    new PerformanceObserver(list => { for (const entry of list.getEntries()) { metrics.longTasks++; metrics.longTaskMs += entry.duration; } }).observe({ type: 'longtask' });
    const list = document.querySelector('#notes-list');
    new MutationObserver(records => {
      for (const record of records) {
        if (record.target === list && record.removedNodes.length) metrics.listRebuilds++;
        for (const node of record.addedNodes) if (node.nodeType === 1) metrics.listNodes += 1 + node.querySelectorAll('*').length;
      }
    }).observe(list, { childList: true, subtree: true });
    new MutationObserver(records => { metrics.toggles += records.length; }).observe(document.querySelector('#notes-panel'), { attributes: true, subtree: true, attributeFilter: ['disabled'] });
    // Painted flicker: frames whose set of dimmed (disabled) note controls differs from the previous frame.
    metrics.dimFrames = 0;
    let dimmed = '';
    const sample = () => {
      if (!window.noteTypingMetrics.stopped) requestAnimationFrame(sample);
      const now = [...document.querySelectorAll('#notes-panel :disabled')].map(el => el.id || el.dataset.noteId || el.tagName).join();
      if (now !== dimmed) metrics.dimFrames++;
      dimmed = now;
    };
    dimmed = [...document.querySelectorAll('#notes-panel :disabled')].map(el => el.id || el.dataset.noteId || el.tagName).join();
    requestAnimationFrame(sample);
    new MutationObserver(() => { metrics.statusChanges++; }).observe(document.querySelector('#notes-status'), { childList: true, characterData: true, subtree: true });
    // Registered after the screen's listeners: event creation to here is the screen's handling of one save result.
    metrics.saveHandlerMs = [];
    window.addEventListener('message', event => { if (event.data?.type === 'notes.save.result') { metrics.saveResults++; metrics.saveHandlerMs.push(performance.now() - event.timeStamp); } });
    // Event creation to the task after the next frame: what a key waits for before its character can be painted.
    document.addEventListener('keydown', event => {
      const start = event.timeStamp;
      requestAnimationFrame(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => metrics.latencies.push(performance.now() - start);
        channel.port2.postMessage(0);
      });
    }, true);
  });
  const body = page.locator('#notes-body');
  await body.focus();
  await body.evaluate(el => { el.selectionStart = el.selectionEnd = el.value.length; });
  for (const [index, key] of [...text].entries()) {
    await page.keyboard.type(key);
    await page.waitForTimeout(TYPING_DELAYS[index % TYPING_DELAYS.length]);
  }
  await page.waitForFunction(expected => window.sentMessages.filter(message => message.type === 'notes.save').at(-1)?.note.body.endsWith(expected), text, { timeout: 10000 });
  await page.waitForTimeout(600);
  await page.evaluate(() => { window.noteTypingMetrics.stopped = true; });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await cdp.detach();
  return page.evaluate(count => {
    const metrics = window.noteTypingMetrics;
    const sorted = [...metrics.latencies].sort((a, b) => a - b);
    const at = ratio => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))] * 10) / 10;
    const saves = window.sentMessages.filter(message => message.type === 'notes.save').length - metrics.saves;
    return { keys: count, inputLatencyMs: { median: at(0.5), p95: at(0.95), max: Math.round(sorted.at(-1) * 10) / 10 },
      longTasks: metrics.longTasks, longTaskMs: Math.round(metrics.longTaskMs), setStateCalls: window.persistenceCalls, saveRequests: saves, saveResults: metrics.saveResults,
      listRebuilds: metrics.listRebuilds, listNodesCreated: metrics.listNodes, listNodesPerSave: metrics.saveResults ? Math.round(metrics.listNodes / metrics.saveResults) : 0,
      saveHandlerMs: { median: Math.round([...metrics.saveHandlerMs].sort((a, b) => a - b)[Math.floor(metrics.saveHandlerMs.length / 2)] * 10) / 10 || 0, max: Math.round(Math.max(0, ...metrics.saveHandlerMs) * 10) / 10 },
      disabledWrites: metrics.toggles, dimmedFrameChanges: metrics.dimFrames, statusChanges: metrics.statusChanges, listRows: document.querySelectorAll('#notes-list *').length };
  }, [...text].length);
}
async function checkNotePerformance(page) {
  await openLargeNotes(page);
  await page.locator('#notes-list > .notes-entry [data-note-id]').first().click();
  await page.waitForFunction(() => document.querySelector('#notes-body').value.length > 5000);
  const metrics = await measureNoteTyping(page, ' 입력 지연을 확인하는 문장입니다 and a few English words for typing speed 0123456789.');
  const label = process.env.AF_NOTE_PERF_LABEL || 'current';
  fs.writeFileSync(path.join(artifactDirectory('note-performance'), label + '.json'), JSON.stringify(metrics, null, 2) + '\n');
  console.log('Note typing (' + label + '): ' + JSON.stringify(metrics));
  // Typing writes the Webview state and the note once per pause, not once per key.
  assert.ok(metrics.setStateCalls <= Math.ceil(metrics.keys / 4), 'Screen state is written in batches: ' + metrics.setStateCalls);
  assert.ok(metrics.saveRequests <= Math.ceil(metrics.keys / 10), 'Notes are saved after typing pauses: ' + metrics.saveRequests);
  assert.equal(metrics.listRebuilds, 0, 'A content save keeps the drawn list.');
  assert.equal(metrics.listNodesCreated, 0, 'A content save creates no list nodes.');
  assert.equal(metrics.dimmedFrameChanges, 0, 'Saving does not dim and restore the note controls.');
  await checkNoteSaveFlows(page);
  return metrics;
}
async function checkNoteSaveFlows(page) {
  const list = page.locator('#notes-list-view');
  const lastSave = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'notes.save').at(-1));
  const saveCount = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'notes.save').length);
  // A title save rewrites only its row: other rows, folder expansion and the list scroll stay as drawn.
  await list.evaluate(el => { el.scrollTop = 80; });
  const before = await page.evaluate(() => {
    window.keptRows = [...document.querySelectorAll('#notes-list [data-note-id]')];
    return { scroll: document.querySelector('#notes-list-view').scrollTop, open: [...document.querySelectorAll('#notes-list details[open] > summary')].map(el => el.dataset.folder) };
  });
  const id = await page.locator('#notes-body').evaluate(() => document.querySelector('#notes-list [aria-current="true"]').dataset.noteId);
  await page.locator('#notes-title').fill('제목을 바꾼 노트');
  await page.waitForFunction(() => window.sentMessages.filter(message => message.type === 'notes.save').at(-1)?.note.title === '제목을 바꾼 노트');
  await page.waitForFunction(id => document.querySelector('[data-note-id="' + id + '"]').textContent === '제목을 바꾼 노트', id);
  assert.deepEqual(await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#notes-list [data-note-id]')];
    return { same: rows.length === window.keptRows.length && rows.every((row, index) => row === window.keptRows[index]),
      scroll: document.querySelector('#notes-list-view').scrollTop, open: [...document.querySelectorAll('#notes-list details[open] > summary')].map(el => el.dataset.folder) };
  }), { same: true, ...before }, 'Only the saved row changes.');
  assert.equal(await page.locator('#notes-title').evaluate(el => el === document.activeElement), true, 'Focus stays in the editor.');

  // A hidden editor tab writes the screen state and the note at once, before the typing pause ends.
  // The edit and the hide run in one task, so neither the state batch nor the typing pause has ended.
  const hidden = await page.evaluate(() => {
    const body = document.querySelector('#notes-body');
    const saves = () => window.sentMessages.filter(message => message.type === 'notes.save').length;
    const before = saves();
    body.value += ' 숨김 직전 입력';
    body.dispatchEvent(new Event('input', { bubbles: true }));
    const typed = { draft: window.saved.noteDraft?.body, saves: saves() - before };
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    return { typed, draft: window.saved.noteDraft?.body, saves: saves() - before };
  });
  assert.equal(hidden.typed.saves, 0, 'A key alone does not save the note.');
  assert.ok(!hidden.typed.draft?.endsWith(' 숨김 직전 입력'), 'A key alone does not write the screen state.');
  assert.ok(hidden.draft.endsWith(' 숨김 직전 입력'), 'Hiding the tab writes the unsaved draft.');
  assert.equal(hidden.saves, 1, 'Hiding the tab saves the note at once.');
  assert.ok((await lastSave()).note.body.endsWith(' 숨김 직전 입력'));
  await page.evaluate(() => { delete document.visibilityState; });
  await page.waitForFunction(noteSettledInPage);

  // Switching notes saves the open note at once and opens the other one after the acknowledgement.
  await page.locator('#notes-body').press('End');
  await page.keyboard.type(' 전환 직전 입력');
  await page.evaluate(() => { window.holdNoteSave = true; });
  const target = page.locator('#notes-list > .notes-entry [data-note-id]').nth(1);
  const targetId = await target.getAttribute('data-note-id');
  assert.equal(await target.isDisabled(), false, 'Rows stay enabled while typing.');
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDirectory('note-performance'), 'notes-while-typing.png') });
  const savesBeforeSwitch = await saveCount();
  await target.click();
  assert.equal(await saveCount(), savesBeforeSwitch + 1, 'Switching saves the open note at once.');
  assert.ok((await lastSave()).note.body.endsWith(' 전환 직전 입력'));
  assert.notEqual(await page.locator('#notes-list [aria-current="true"]').getAttribute('data-note-id'), targetId, 'The note stays open until its write is acknowledged.');
  await page.evaluate(() => {
    window.holdNoteSave = false;
    const result = window.heldNoteSave; window.heldNoteSave = undefined;
    window.noteRecords[result.scope][result.id] = result.note;
    window.dispatchEvent(new MessageEvent('message', { data: result }));
  });
  await page.waitForFunction(id => document.querySelector('#notes-list [aria-current="true"]')?.dataset.noteId === id, targetId);
  assert.ok(await page.evaluate(id => window.noteRecords.workspace[id].body.endsWith(' 전환 직전 입력'), id), 'The previous note keeps its last words.');

  // A rejected save keeps the edits, offers a copy and keeps the other notes closed until it is resolved.
  await page.evaluate(() => { window.noteReject = true; });
  await page.locator('#notes-body').press('End');
  await page.keyboard.type(' 충돌 편집');
  await page.waitForFunction(() => document.querySelector('#notes-status').textContent.includes('changed in another chat'));
  assert.equal(await page.locator('#notes-body').evaluate(el => el.value.endsWith(' 충돌 편집')), true);
  assert.equal(await page.locator('#notes-list > .notes-entry [data-note-id]').first().isDisabled(), true, 'A failed write blocks switching.');
  assert.equal(await page.locator('#notes-new').isDisabled(), true);
  await page.locator('#notes-more').click();
  await page.locator('#notes-save-copy').click();
  await page.waitForFunction(noteSettledInPage);
  assert.equal(await page.locator('#notes-new').isDisabled(), false);
  const copy = await lastSave();
  assert.equal(copy.note.revision, 0); assert.notEqual(copy.note.id, targetId); assert.ok(copy.note.body.endsWith(' 충돌 편집'));
  await page.locator('#notes-panel').screenshot({ path: path.join(artifactDirectory('note-performance'), 'notes-after-save.png') });
  console.log('Notes: batched screen state and saves, single-row update with scroll/expansion/focus kept, hidden-tab write, immediate save on switch, conflict copy passed.');
}

module.exports = { checkNotes, checkNoteSharing, checkNotePerformance };
