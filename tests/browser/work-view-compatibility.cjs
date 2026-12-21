const assert = require('node:assert/strict');
const { ownerChats } = require('../support/owner-chats.cjs');

// Saved performer/domain editors now open the query view. Old host snapshots must neither
// restore removed controls nor lose the current queries, and opening a query only navigates.
async function checkWorkViewCompatibility(page) {
  await page.goto(new URL('/center?lang=ko&view=performers', page.url()).href);
  const emit = async data => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const chats = [{ chatId: 'compat-chat', title: '보존할 대화', sessionRole: 'conductor', sessionNumbers: { 'owner-a': 'A01' },
    routes: [{ messageId: 'query-a', producer: 'host', revision: 1, request: '원문 <img src=x> 보존', agentId: 'owner-a', status: 'completed' }],
    outputs: [{ id: 'out-a', producer: 'host', revision: 1, runs: [{ agentId: 'owner-a', runId: 'run-a', messageIds: ['query-a'],
      request: '원문 <img src=x> 보존', status: 'running', taskMode: 'direct', model: 'gpt-6-astra' }] }] }];
  const tasks = { type: 'project.tasks', entries: [], domains: { revision: 1, domains: [{ id: 'old', name: '이전 분류' }], assignments: {} },
    team: { status: 'ok', workers: [{ agentId: 'old-helper', role: 'work', availability: 'idle', current: [], queued: [], failed: [], holds: [] }] } };
  for (const view of ['performers', 'flow']) {
    await emit({ type: 'control.center.project', view });
    await emit({ type: 'control.flow.snapshot', chats: ownerChats(chats) });
    await emit(tasks);
    assert.equal(await page.locator('body').getAttribute('data-control-view'), 'flow');
    assert.equal(await page.locator('.work-query-title').textContent(), '원문 <img src=x> 보존');
    assert.equal(await page.locator('.work-query-title img').count(), 0);
    assert.equal(await page.locator('#domain-center:visible, #maestro-tasks:visible, .work-label-editor:visible, [data-kind="helper"]:visible, .work-row-more:visible').count(), 0);
    for (const [width, zoom] of [[1200, 1], [465, 1], [320, 1], [1200, 1.25]]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(zoom => { document.documentElement.style.zoom = String(zoom); }, zoom);
      const geometry = await page.locator('.work-query-title').evaluate(node => ({
        width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height,
        overflow: document.documentElement.scrollWidth > innerWidth + 1
      }));
      assert.ok(geometry.width > 0 && geometry.height > 0 && !geometry.overflow, JSON.stringify({ width, zoom, geometry }));
    }
    await page.evaluate(() => { document.documentElement.style.zoom = ''; });
    await page.locator('.work-query-title').click();
    const message = await page.evaluate(() => window.sentMessages.filter(item => item.type === 'requests.reveal').at(-1));
    assert.equal(message.chatId, 'compat-chat');
    assert.equal(message.messageId, 'query-a');
    await emit(tasks);
    assert.equal(await page.locator('.work-query-title').textContent(), '원문 <img src=x> 보존');
  }
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(item =>
    ['role.pool.control', 'conductor.control', 'project.task.stop', 'project.task.rework'].includes(item.type))), []);
}
module.exports = { checkWorkViewCompatibility };
