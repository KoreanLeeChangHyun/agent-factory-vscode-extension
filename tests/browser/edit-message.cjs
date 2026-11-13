const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

async function checkEditMessage(page) {
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [] })));
  await page.reload();
  await emit({ type: 'host.initialize', panelId: 'edit-check', agentId: 'main-edit', role: 'main', runtimeAvailable: true, conversationId: 'conversation-1', running: false });
  await emit({ type: 'chat.started', id: 'edit-original', text: 'BANANA', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'run-2' } });
  await emit({ type: 'run.state', running: false });
  const edit = page.locator('.message-edit').first();
  await edit.click();
  await page.locator('.message-editor textarea').fill('CANCELLED');
  await page.locator('.message-editor-actions button').nth(1).click();
  assert.equal(await page.locator('.message-editor').count(), 0);
  assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send').length), 0);
  await edit.click();
  await page.locator('.message-editor textarea').fill('DATE');
  await page.screenshot({ path: path.join(artifactDirectory('edit-message'), 'editor.png') });
  await page.locator('.message-editor-actions button').first().click();
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'chat.send'));
  const sent = await page.evaluate(() => window.sentMessages.find(message => message.type === 'chat.send'));
  assert.equal(sent.text, 'DATE');
  assert.equal(sent.execution.editRunId, 'run-2');
  assert.equal(sent.execution.sessionTarget, 'main-edit');
  assert.ok(await page.getByText('BANANA', { exact: true }).count(), 'Original remains until the runtime acknowledges the rewind');
  await emit({ type: 'conversation.edited', agentId: 'main-edit', conversationId: 'conversation-2', undoneRuns: ['run-2'] });
  await emit({ type: 'chat.started', id: sent.id, text: sent.text, attachments: [], submission: { runId: 'run-3', taskMode: 'direct' } });
  await page.waitForFunction(() => !document.querySelector('#timeline')?.textContent.includes('BANANA'));
  assert.ok(await page.getByText('DATE', { exact: true }).count());
  await page.screenshot({ path: path.join(artifactDirectory('edit-message'), 'resent.png') });
}

module.exports = { checkEditMessage };
