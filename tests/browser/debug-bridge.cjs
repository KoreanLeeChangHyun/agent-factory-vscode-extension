const assert = require('node:assert/strict');

// The development test bridge submits through the chat's own composer and reports the rendered chat.
async function checkDebugBridge(page) {
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work', 'orchestrate'] };
  await post({ type: 'host.initialize', panelId: 'debug-center', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false,
    companionAvailable: false, executionMode: 'workspace-write', capabilities: { submit: capability, send: capability } });
  const reports = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'debug.report'));
  const sends = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send'));
  await page.locator('#prompt').fill('keep my draft');
  await post({ type: 'debug.input', requestId: 'r1', text: '분산 확인 1번입니다.' });
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'debug.report'));
  const [sent] = await sends();
  assert.equal(sent.text, '분산 확인 1번입니다.', 'the composer sends the bridge text as typed');
  const [report] = await reports();
  assert.deepEqual([report.requestId, report.kind, report.payload.messageId], ['r1', 'input', sent.id]);
  assert.deepEqual(report.payload.execution, sent.execution, 'the report carries the composer settings actually sent');
  assert.equal(await page.locator('#prompt').inputValue(), 'keep my draft', 'a draft in progress survives the test input');
  await post({ type: 'chat.started', id: sent.id, text: sent.text, attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', goal: false, runId: 'run-1' } });
  await post({ type: 'debug.snapshot.request', requestId: 's1' });
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'debug.report' && message.kind === 'snapshot'));
  const snapshot = (await reports()).find(item => item.kind === 'snapshot');
  assert.equal(snapshot.requestId, 's1');
  assert.ok(snapshot.payload.timeline.some(item => item.type === 'user' && item.id === sent.id && item.text === sent.text));
  assert.equal(snapshot.payload.composer.draft, 'keep my draft');
  assert.ok(Array.isArray(snapshot.payload.articles));
  // Attachments in the composer are never sent along with a bridge message.
  await post({ type: 'attachments.add', attachments: [{ id: 'file-one', kind: 'file', name: 'notes.md', uri: 'file:///fixture/notes.md' }] });
  await post({ type: 'debug.input', requestId: 'r2', text: 'second' });
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'debug.report' && message.requestId === 'r2'));
  assert.match((await reports()).find(item => item.requestId === 'r2').payload.reason, /attachments/);
  assert.equal((await sends()).length, 1);
}
module.exports = { checkDebugBridge };
