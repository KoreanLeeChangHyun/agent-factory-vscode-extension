const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// A question's checkpoint (Human 2026-12-08 interview answer 5): each sent question has a rewind action beside its copy
// and edit actions. The view only asks the host, which previews and confirms with the Human; the view changes nothing
// until the host reports the rewind, then puts the question back in the empty composer and drops the undone turns. An
// undo restores the conversation, whose turns come back through the ordinary history page.
const emitter = page => data => page.evaluate(data => {
  window.dispatchEvent(new MessageEvent('message', { data }));
  return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}, data);

const box = locator => locator.boundingBox();
const overlaps = (left, right) => left.x < right.x + right.width && right.x < left.x + left.width && left.y < right.y + right.height && right.y < left.y + left.height;

async function checkRewind(page) {
  const emit = emitter(page);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [] })));
  await page.reload();
  await emit({ type: 'host.initialize', panelId: 'rewind-check', agentId: 'main-rewind', role: 'main', runtimeAvailable: true, conversationId: 'conversation-1', running: false });
  await emit({ type: 'conversation.history', agentId: 'main-rewind', history: { conversationId: 'conversation-1', messages: [
    { id: 'q-1', type: 'user', runId: 'run-1', text: 'APPLE 질문' }, { id: 'a-1', type: 'assistant', runId: 'run-1', phase: 'final', text: 'APPLE 답변' },
    { id: 'q-2', type: 'user', runId: 'run-2', text: 'BANANA 질문은 길게 써서 버튼과 겹치지 않는지 봅니다. '.repeat(4).trim() },
    { id: 'a-2', type: 'assistant', runId: 'run-2', phase: 'final', text: 'BANANA 답변' }] } });
  const question = page.locator('#timeline article.message-user').nth(1);
  const rewind = question.locator('.message-rewind');
  assert.equal(await page.locator('#timeline .message-rewind').count(), 2, 'every sent question has its checkpoint');
  assert.equal(await rewind.getAttribute('aria-label'), 'Rewind to before this question');
  assert.equal(await rewind.locator('svg.af-icon').count(), 1, 'the glyph comes from the shared action set');
  await question.hover();
  await page.screenshot({ path: path.join(artifactDirectory('rewind'), 'question-actions.png') });
  const [own, copy, edit] = await Promise.all([box(rewind), box(question.locator('.message-copy')), box(question.locator('.message-edit'))]);
  // The question's text runs around its actions: no line of it lies under one of them.
  const lines = await question.locator('.message-content').evaluate(content => {
    const range = document.createRange(); range.selectNodeContents(content);
    return [...range.getClientRects()].map(({ x, y, width, height }) => ({ x, y, width, height }));
  });
  for (const [name, other] of [['copy', copy], ['edit', edit], ...lines.map(line => ['text', line])]) {
    assert.ok(!overlaps(own, other) && !overlaps(edit, name === 'edit' ? copy : other), `the question's actions cover no ${name}: ${JSON.stringify([own, edit, other])}`);
  }
  for (const action of [own, edit]) assert.ok(Math.abs(action.y - copy.y) <= 1 && action.width === copy.width && action.height === copy.height, 'one row of equal icon buttons');
  await rewind.click();
  const sent = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.rewind'));
  assert.deepEqual(sent, [{ type: 'chat.rewind', runId: 'run-2' }]);
  assert.ok(await page.locator('#timeline').getByText('BANANA 답변').count(), 'nothing changes before the host confirms with the Human');
  // The host reports the confirmed rewind: the question returns to the empty composer, its turns leave the timeline.
  await emit({ type: 'conversation.edited', agentId: 'main-rewind', conversationId: 'conversation-2', undoneRuns: ['run-2'], questionRunId: 'run-2' });
  assert.match(await page.locator('#prompt').inputValue(), /^BANANA 질문/);
  assert.equal(await page.locator('#timeline').getByText('BANANA 답변').count(), 0);
  assert.ok(await page.locator('#timeline').getByText('APPLE 답변').count(), 'earlier turns stay');
  // A draft in the composer is never replaced by a later rewind.
  await page.locator('#prompt').fill('내 초안');
  await emit({ type: 'conversation.edited', agentId: 'main-rewind', conversationId: 'conversation-3', undoneRuns: [], questionRunId: 'run-1' });
  assert.equal(await page.locator('#prompt').inputValue(), '내 초안');
  // Undo: the earlier conversation is bound again and its page brings the turns back.
  await emit({ type: 'conversation.rebound', agentId: 'main-rewind', conversationId: 'conversation-1' });
  await emit({ type: 'conversation.history', agentId: 'main-rewind', history: { conversationId: 'conversation-1', messages: [
    { id: 'q-1', type: 'user', runId: 'run-1', text: 'APPLE 질문' }, { id: 'a-1', type: 'assistant', runId: 'run-1', phase: 'final', text: 'APPLE 답변' },
    { id: 'q-2', type: 'user', runId: 'run-2', text: 'BANANA 질문' }, { id: 'a-2', type: 'assistant', runId: 'run-2', phase: 'final', text: 'BANANA 답변' }] } });
  await page.waitForFunction(() => document.querySelector('#timeline')?.textContent.includes('BANANA 답변'));
  // A conductor's performer chat or a secure question has no checkpoint action.
  await emit({ type: 'chat.started', id: 'secure', text: '', secureInput: true, attachments: [], submission: { taskMode: 'direct', runId: 'run-9' } });
  assert.equal(await page.locator('#timeline article.message-user').last().locator('.message-rewind').count(), 0);
}

// Renders the user's real chat history (screen.py history → historyPage, as real-helpers.cjs takes it) with a question's
// actions in view. Not a check: it writes a capture to look at.
//   AF_REAL_HELPERS (the history JSON), AF_REAL_THEME, AF_REAL_OUT, AF_REAL_WIDTH / AF_REAL_HEIGHT,
//   AF_REWIND_BEFORE=1 serves timeline.js and timeline.css without this change, for the before capture.
async function renderRealRewind(page) {
  const { THEMES } = require('./real-helpers.cjs');
  const data = JSON.parse(fs.readFileSync(process.env.AF_REAL_HELPERS, 'utf8'));
  const theme = process.env.AF_REAL_THEME || 'dark', before = process.env.AF_REWIND_BEFORE === '1';
  const out = process.env.AF_REAL_OUT || path.join(artifactDirectory('rewind'), `${before ? 'before' : 'after'}-${theme}.png`);
  await page.setViewportSize({ width: Number(process.env.AF_REAL_WIDTH) || 1000, height: Number(process.env.AF_REAL_HEIGHT) || 700 });
  if (before) {
    // This change undone and nothing else, so other sessions' uncommitted work shows the same in both captures.
    const root = path.resolve(__dirname, '../..');
    const undo = (file, steps) => steps.reduce((source, [pattern, replacement]) => {
      const next = source.replace(pattern, replacement);
      assert.notEqual(next, source, `${file}: ${pattern} is part of the change`);
      return next;
    }, fs.readFileSync(path.join(root, file), 'utf8'));
    const script = undo('static/js/chat/timeline/timeline.js', [
      [/ {12}\/\/ The question's checkpoint[\s\S]*?message\.append\(rewind\);\n/, ''],
      ['edit.className = "message-edit af-icon-button";', 'edit.className = "message-edit setting-button";']]);
    const css = undo('static/css/chat/timeline/timeline.css', [
      [/\.message-user > :is\(\.message-edit, \.message-rewind\)[^\n]*\n/g, ''],
      [/\/\* Editing keeps the original turn[\s\S]*?(?=\.message-editor \{)/,
        '/* Editing keeps the original turn visible until the runtime accepts the rewind. */\n.message-edit { position: absolute; top: 4px; right: 36px; }\n']]);
    await page.route('**/static/js/chat/timeline/timeline.js', route => route.fulfill({ contentType: 'text/javascript', body: script }));
    await page.route('**/static/css/chat/timeline/timeline.css', route => route.fulfill({ contentType: 'text/css', body: css }));
  }
  await page.evaluate(saved => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(saved)),
    { panelId: 'rewind-real', role: 'main', agentId: data.agentId, conversationId: data.history.conversationId, runtimeAvailable: true, botVisible: false, timeline: data.history.messages });
  await page.goto(new URL('/?lang=ko', page.url()).href);
  await page.evaluate(({ theme, values }) => {
    document.body.classList.remove('vscode-dark', 'vscode-light', 'vscode-high-contrast');
    document.body.classList.add('vscode-' + theme);
    for (const [key, value] of Object.entries(values)) document.documentElement.style.setProperty(key, value);
  }, { theme, values: THEMES[theme] });
  await emitter(page)({ type: 'host.initialize', panelId: 'rewind-real', role: 'main', conductorChat: false, runtimeAvailable: true, running: false, agentId: data.agentId,
    ...(data.history.conversationId ? { conversationId: data.history.conversationId } : {}) });
  await page.evaluate(() => document.fonts.ready);
  // The longest question in view, pointed at, so its actions show as they do under the pointer.
  const questions = page.locator('#timeline article.message-user');
  const count = await questions.count();
  let target = questions.first(), longest = -1;
  for (let index = 0; index < count; index++) {
    const length = (await questions.nth(index).locator('.message-content').innerText()).length;
    if (length > longest) { longest = length; target = questions.nth(index); }
  }
  await target.scrollIntoViewIfNeeded();
  await target.hover();
  await page.waitForTimeout(400);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await page.screenshot({ path: out });
  console.log(JSON.stringify({ theme, before, out, messages: data.history.messages.length, questions: count,
    rewindActions: await page.locator('#timeline .message-rewind').count(), editActions: await page.locator('#timeline .message-edit').count() }));
}

module.exports = { checkRewind, renderRealRewind };
