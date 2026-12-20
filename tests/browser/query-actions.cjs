const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// Real request controllers and chat renderer; only the VS Code window/storage transport is in memory.
async function checkQueryActions(page) {
  const evidence = artifactDirectory('query-actions'), root = '/projects/query-actions', notices = [], messages = [];
  const { createTypeScriptBuilder } = await import('../support/import-typescript.mjs');
  const prepare = createTypeScriptBuilder({ format: 'cjs', external: ['vscode'] });
  const vscode = { window: { showInformationMessage(text) { notices.push(text); return Promise.resolve(); } } };
  async function load(file) {
    const module = { exports: {} };
    runInNewContext(await prepare(file), { module, exports: module.exports, Buffer, process, console, URL, global: { Date }, setTimeout, clearTimeout, setInterval, clearInterval,
      require: name => name === 'vscode' ? vscode : require(name) });
    return module.exports;
  }
  const { ControlCenterWindows } = await load('src/infrastructure/vscode/windows/control-center-window.ts');
  const { pluginOwnerSet } = await load('src/modules/owners/index.ts');
  const { pluginOwnerCommands } = await import('../support/plugin-owners.mjs');
  const owners = pluginOwnerCommands();
  const { ChatPanelManager } = await load('src/infrastructure/vscode/chat/panels/chat-panel-manager.ts');
  const data = new Map(), store = { get: key => data.get(key), async update(key, value) { data.set(key, value); } };
  const controller = new ControlCenterWindows({}, async () => [], async () => {}, undefined, store);
  controller.setOwnerSetPort(async project => project === root ? pluginOwnerSet(owners.command) : undefined);
  const { ChatPanelsHost } = await load('src/modules/chat-panels/index.ts');
  const manager = Object.create(ChatPanelManager.prototype);
  const chatPanels = new ChatPanelsHost({ store: () => store, workspaceRoots: () => [], panels: () => manager.panels.values() });
  Object.assign(manager, { context: { workspaceState: store }, panels: new Map(), chatPanels, deletedPanels: chatPanels.chats.deletedPanels, deletingPanels: chatPanels.chats.deletingPanels,
    controlCenterWindows: () => controller });
  // Request tracking between a chat and the owner window lives in the chats' control-center part (refactoring unit 30).
  const { ChatCenters } = await load('src/infrastructure/vscode/chat/panels/control-center.ts');
  const centers = new ChatCenters(manager);
  const emit = (target, data) => target.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, data);
  const chat = await page.context().browser().newPage();
  await chat.addInitScript(() => {
    window.saved = { timeline: [] }; window.sentMessages = [];
    window.acquireVsCodeApi = () => ({ getState: () => window.saved, setState: value => { window.saved = value; },
      postMessage(message) { window.sentMessages.push(message); if (message.type === 'requests.reveal.result') void window.queryReply(message); if (message.type === 'history.request') void window.queryHistory(message); } });
  });
  const managed = { state: { panelId: 'chat-actions', agentId: 'main-actions', projectRoot: root, role: 'main' }, composerReady: true,
    panel: { reveal() {} } };
  manager.panels.set('chat-actions', managed);
  manager.post = (_panel, message) => emit(chat, message);
  await chat.exposeFunction('queryReply', message => centers.requestTracking(managed, message));
  const center = { ready: true, closed: false, panel: { webview: { postMessage: message => emit(page, message) }, dispose() {} } };
  controller.centers.set(root + '\0flow', center);
  controller.setRequestBridge({ publish() {}, reveal: (project, message) => centers.revealTrackedRequest(project, message) });
  await page.exposeFunction('queryHost', async message => {
    if (!['requests.acknowledge', 'requests.reveal'].includes(message.type)) return;
    messages.push(message); await controller.requestTracking(root, center, message);
  });
  try {
    await page.setViewportSize({ width: 920, height: 650 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
    await page.evaluate(() => {
      const push = window.sentMessages.push;
      window.sentMessages.push = function (...items) { const count = push.apply(this, items); for (const message of items) void window.queryHost(message); return count; };
    });
    await chat.goto(new URL('/?lang=ko', page.url()).href);
    await emit(chat, { type: 'session.bound', agentId: 'main-actions', conversationId: 'original', reset: true });
    const timeline = Array.from({ length: 240 }, (_, index) => ({ id: 'q' + index, type: index % 2 ? 'assistant' : 'user', phase: 'final', text: '질의 확인 테스트 ' + index, runId: 'run-' + index }));
    await chat.exposeFunction('queryHistory', async message => {
      assert.equal(message.before, 'run-40');
      await emit(chat, { type: 'conversation.history', agentId: 'main-actions', history: { conversationId: 'original', messages: timeline.slice(0, 40) } });
    });
    await emit(chat, { type: 'conversation.history', agentId: 'main-actions', history: { conversationId: 'original', messages: timeline.slice(40), nextBefore: 'run-40' } });
    controller.recordFlow(root, 'chat-actions', '지휘자', { route: { messageId: 'q0', request: '질의 확인 테스트 0', producer: 'host', revision: 1, agentId: 'main-actions', status: 'completed' } }, 'conductor');
    controller.recordFlow(root, 'chat-actions', '지휘자', { output: { id: 'answer', producer: 'host', revision: 1, runs: [{ agentId: 'main-actions', runId: 'run-0', messageIds: ['q0'], request: '질의 확인 테스트 0', status: 'completed', final: true, text: '답변' }] } }, 'conductor');
    await controller.flowHost.deliverFlows(root, center);
    const row = page.locator('.work-list [data-kind="request"]'), confirm = row.getByRole('button', { name: '확인 완료', exact: true });
    assert.equal(await confirm.count(), 0, 'Completed requests no longer expose a manual review button');
    await row.locator('.work-query-title').waitFor();
    await page.setViewportSize({ width: 360, height: 650 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.locator('.work-list').screenshot({ path: path.join(evidence, 'request-narrow.png') });
    await page.setViewportSize({ width: 920, height: 650 });
    await row.locator('.work-query-title').click();
    await chat.locator('[data-id="q0"].request-revealed').waitFor();
    assert.equal(await chat.locator('[data-id="q0"]').evaluate(el => el === document.activeElement), true, 'A title click navigates to the exact original message, including an older transcript page');
    assert.ok(await chat.evaluate(() => window.sentMessages.some(message => message.type === 'history.request' && message.before === 'run-40')), 'Older stored history is loaded before declaring a conversation unavailable');
    assert.equal(notices.length, 0);
    await chat.locator('#timeline').screenshot({ path: path.join(evidence, 'original-query-revealed.png') });
    await emit(chat, { type: 'session.bound', agentId: 'main-actions', conversationId: 'cleared', reset: true });
    await emit(chat, { type: 'conversation.history', agentId: 'main-actions', history: { conversationId: 'cleared', messages: [] } });
    await row.locator('.work-query-title').click();
    await chat.waitForFunction(() => window.sentMessages.some(message => message.type === 'requests.reveal.result' && message.found === false));
    assert.equal(notices.length, 1, 'A cleared original produces a native toast through the actual host handler');
    manager.panels.delete('chat-actions');
    await row.locator('.work-query-title').click();
    await page.waitForFunction(() => window.sentMessages.filter(message => message.type === 'requests.reveal').length === 3);
    // Await the same bridge operation instead of fabricating a successful UI acknowledgement.
    await page.waitForTimeout(50);
    assert.equal(notices.length, 2, 'A deleted conversation produces one short native toast');
    // Retained host API still accepts an acknowledgement from older clients.
    assert.equal(controller.acknowledgeRequest(root, 'chat-actions', 'q0'), true);
    await controller.flowHost.saveFlows();
    assert.equal(controller.trackedRequests(root)[0].stage, 'completed');
    assert.ok(data.get('agentFactory.controlCenter.messageFlows')[root][0].acknowledged.q0);
    assert.equal(messages.filter(message => message.type === 'requests.acknowledge').length, 0, 'The current UI never sends the retired action');
    await page.locator('.work-list').screenshot({ path: path.join(evidence, 'confirmed.png') });
    fs.writeFileSync(path.join(evidence, 'outcomes.json'), JSON.stringify({ environment: 'Browser with production host controllers; VS Code adapters mocked', messages, notices, persisted: data.get('agentFactory.controlCenter.messageFlows') }, null, 2));
  } finally { controller.centers.clear(); controller.dispose(); owners.dispose(); await chat.close(); }
}

module.exports = { checkQueryActions };
