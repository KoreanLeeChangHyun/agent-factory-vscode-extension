const assert = require('node:assert/strict');

async function checkQueueConfirmation(page) {
  const { importTypeScript } = await import('../support/import-typescript.mjs');
  const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
  const validateRecoveryMessages = async () => {
    const messages = await page.evaluate(() => window.sentMessages.filter(message => ['chat.send', 'chat.status', 'client.ready'].includes(message.type)));
    for (const message of messages) {
      assert.ok(parseClientMessage(message), `The real host parser rejected browser ${message.type}: ${JSON.stringify(message)}`);
    }
  };
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work'] };
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  await post({ type: 'host.initialize', panelId: 'queue-test', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, executionMode: 'workspace-write', capabilities: { submit: capability, send: capability } });
  const sends = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send'));
  await page.locator('#prompt').fill('holding');
  await page.locator('#send-button').click();
  await post({ type: 'run.state', running: true });
  await page.locator('#prompt').fill('queued first');
  await page.locator('#send-button').click();
  await page.locator('#prompt').fill('queued second');
  await page.locator('#send-button').click();
  const requests = await sends();
  assert.equal(requests.length, 3);
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'chat.status' && message.ids.length === 3));
  await validateRecoveryMessages();
  assert.equal((await sends()).length, 3, 'confirmation queries cannot resubmit');
  // The run may finish before any acknowledgement arrives.
  await post({ type: 'run.state', running: false });
  for (const request of requests) {
    await post({ ...request, type: 'chat.started' });
    await post({ ...request, type: 'chat.started' });
  }
  await page.waitForFunction(() => window.saved.pendingRequests.length === 0);
  for (const request of requests) {
    assert.equal(await page.evaluate(id => window.saved.timeline.filter(event => event.type === 'user' && event.id === id).length, request.id), 1);
  }
  await post({ type: 'attachments.add', attachments: [{ id: 'file-one', kind: 'file', name: 'notes.md', uri: 'file:///fixture/notes.md' }] });
  // A request phrase chosen from the built-in shortcuts is ordinary text sent on the current route.
  await page.locator('#prompt').fill('recover with original action /');
  await page.locator('#prompt-shortcut-menu [data-builtin="work"]').click();
  await page.locator('#send-button').click();
  const original = (await sends()).at(-1);
  assert.equal(original.execution.taskMode, 'direct');
  assert.equal(original.execution.goal, false);
  await post({ type: 'chat.rejected', id: original.id });
  if (await page.locator('#pending-queue-toggle').getAttribute('aria-expanded') !== 'true') await page.locator('#pending-queue-toggle').click();
  assert.equal(await page.locator('[data-queue-recover]').count(), 0);
  await page.locator('#prompt').fill('keep this draft');
  await page.locator('[data-queue-check]').click();
  assert.equal(await page.locator('#prompt').inputValue(), 'keep this draft');
  const checked = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.status').at(-1));
  assert.equal(checked.retry, undefined, 'unknown delivery is checked before any retry');
  assert.deepEqual(checked.pendingRequests[0].execution, original.execution);
  assert.equal((await sends()).length, 4, 'checking must not emit another chat.send');
  await post({ type: 'chat.rejected', id: original.id, retryable: true });
  await page.locator('[data-queue-check]').click();
  const recovered = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.status' && message.retry).at(-1));
  assert.deepEqual(recovered.ids, [original.id]);
  assert.deepEqual(recovered.pendingRequests[0].execution, original.execution);
  assert.deepEqual(recovered.pendingRequests[0].attachments, original.attachments);
  await validateRecoveryMessages();
  await page.locator('#prompt').fill('');
  // A stale initialize snapshot must not reject an in-flight request.
  await post({ type: 'host.initialize', panelId: 'queue-test', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, executionMode: 'workspace-write', pendingMessageIds: [original.id], capabilities: { submit: capability, send: capability } });
  await post({ type: 'chat.pending', id: original.id });
  await page.waitForFunction(() => window.saved.pendingRequests[0]?.rejected === false);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'client.ready' && message.pendingMessageIds.length === 1));
  await validateRecoveryMessages();
  assert.equal((await sends()).length, 0, 'reload requests confirmation, not execution');
  await post({ type: 'host.initialize', panelId: 'queue-test', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, executionMode: 'workspace-write', pendingMessageIds: [original.id], capabilities: { submit: capability, send: capability } });
  await post({ ...original, type: 'chat.started' });
  await page.waitForFunction(() => window.saved.pendingRequests.length === 0);
  assert.equal(await page.evaluate(id => window.saved.timeline.filter(event => event.type === 'user' && event.id === id).length, original.id), 1);
  for (const key of ['planning', 'goal']) {
    await page.locator('#prompt').fill('retain one-shot execution ' + key + ' /');
    await page.locator(`#prompt-shortcut-menu [data-builtin="${key}"]`).click();
    await page.locator('#send-button').click();
    const request = (await sends()).at(-1);
    assert.equal(request.execution.goal, false, 'a request phrase never turns on Goal');
    await post({ type: 'chat.rejected', id: request.id, retryable: true });
    if (await page.locator('#pending-queue-toggle').getAttribute('aria-expanded') !== 'true') await page.locator('#pending-queue-toggle').click();
    await page.locator('[data-queue-check]').click();
    const retry = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.status' && message.retry).at(-1));
    assert.deepEqual(retry.ids, [request.id]);
    assert.deepEqual(retry.pendingRequests[0].execution, request.execution);
    await post({ ...request, type: 'chat.started' });
    await page.waitForFunction(() => window.saved.pendingRequests.length === 0);
  }
  // Host-owned recovery also works when the Webview has no saved pending snapshot.
  const restored = ['restore-one', 'restore-two'].map(id => ({ ...original, id, text: '보관된 메시지 ' + id }));
  await post({ type: 'chat.restored', requests: restored });
  await post({ type: 'chat.restored', requests: restored });
  for (const request of restored) await post({ type: 'chat.rejected', id: request.id, retryable: true });
  if (await page.locator('#pending-queue-toggle').getAttribute('aria-expanded') !== 'true') await page.locator('#pending-queue-toggle').click();
  assert.equal(await page.locator('[data-queue-check]').count(), 1, 'one recovery action for all failed items');
  assert.equal(await page.locator('#pending-message-queue .pending-queue-item').count(), 2);
  assert.equal(await page.locator('#pending-message-queue .message-flow').count(), 0);
  assert.equal(await page.locator('[data-queue-recover]').count(), 0);
  await page.waitForFunction(() => window.saved.pendingRequests.length === 2);
  assert.equal(await page.evaluate(() => new Set(window.saved.pendingRequests.map(item => item.id)).size), 2, 'host recovery is idempotent');
  await page.evaluate(() => {
    const language = document.getElementById('ui-language');
    language.value = 'ko'; language.dispatchEvent(new Event('change'));
  });
  assert.match(await page.locator('#pending-queue-label').textContent(), /보내지 못한 메시지 2건/);
  const priorErrors = await page.evaluate(() => window.saved.timeline.filter(item => item.type === 'notice').length);
  await page.locator('[data-queue-check]').click();
  for (let index = 0; index < 5; index++) await post({ type: 'chat.status.failed' });
  await page.waitForFunction(() => window.saved.pendingRequests.every(item => item.rejected && !item.retryable && !item.confirming));
  const checks = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.status').length);
  await page.waitForTimeout(2200);
  assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.status').length), checks, 'failed status queries stop automatic polling');
  assert.equal(await page.locator('.pending-queue-description').count(), 1);
  assert.equal(await page.locator('[data-queue-check]').count(), 1);
  assert.equal(await page.evaluate(() => window.saved.timeline.filter(item => item.type === 'notice').length), priorErrors, 'repeated recovery errors do not enter the transcript');
  assert.match(await page.locator('[data-queue-check]').textContent(), /다시 확인/);
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 465, height: 556 });
  assert.equal(await page.locator('[data-queue-check]').isVisible(), true);
  assert.equal(await page.locator('.pending-queue-description').count(), 1);
  if (process.env.QUEUE_SCREENSHOT) await page.screenshot({ path: process.env.QUEUE_SCREENSHOT });
  await page.setViewportSize(viewport);
  await page.locator('[data-queue-check]').click();
  assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.status').at(-1).retry), undefined);
  for (const request of restored) await post({ ...request, type: 'chat.started' });
  await page.waitForFunction(() => window.saved.pendingRequests.length === 0);
  await validateRecoveryMessages();
  await checkHostRecovery(page, original, capability);
}

// Exercise browser wire data through the production validator, panel recovery, durable
// outbox and session controller. Only VS Code services and the provider runtime are fixtures.
async function checkHostRecovery(page, original, capability) {
  const { build } = require('esbuild');
  const { runInNewContext } = require('node:vm');
  const path = require('node:path');
  const output = await build({ stdin: { contents: `export { ChatPanelManager } from './src/infrastructure/vscode/chat/panels/chat-panel-manager';
    export { ChatSessionController } from './src/modules/chat/session-controller';`, resolveDir: path.resolve(__dirname, '../..') },
    bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node18', external: ['vscode'] });
  const storage = new Map(), messages = [], calls = [], diagnostics = [];
  const memento = { get: (key, fallback) => structuredClone(storage.get(key) ?? fallback),
    async update(key, value) { storage.set(key, structuredClone(value)); } };
  const vscode = { env: { language: 'ko' }, workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }) } };
  const module = { exports: {} };
  runInNewContext(output.outputFiles[0].text, { module, exports: module.exports, Buffer, URL, structuredClone,
    console: { ...console, warn: (...args) => diagnostics.push(args), error: (...args) => diagnostics.push(args) },
    process, setTimeout, clearTimeout, global: { Date }, require: name => name === 'vscode' ? vscode : require(name) });
  const { ChatPanelManager, ChatSessionController } = module.exports;
  let lostReply = true;
  const acceptanceQueries = [];
  const runtime = {
    async activeRun() {}, async listChildSessions() { return []; },
    // Identity lookup across every Main session's run records: one input was accepted by another Main session, and the
    // input accepted before the restart left the host outbox (unit E11), so only the run records answer for it.
    async messageAcceptances(ids, scope) {
      acceptanceQueries.push({ ids: [...ids], scope });
      const known = { 'durable-0': { agentId: 'main-fixture', runId: 'run-before-restart' }, 'legacy-5': { agentId: 'main-other', runId: 'run-other-main' } };
      return Object.fromEntries(ids.filter(id => known[id]).map(id => [id, known[id]]));
    },
    async send(agentId, text, execution, attachments) {
      calls.push({ agentId, text, execution: structuredClone(execution), attachments: structuredClone(attachments) });
      if (lostReply) { lostReply = false; throw new Error('accepted but reply lost'); }
      return { agentId, runId: `run-${calls.length}` };
    },
    async dispatchAcceptance(agentId) { return { agentId, runId: 'run-1' }; },
    async updates() { return { cursor: 0, updates: [] }; },
    async status() { return { status: 'completed' }; },
    async result() { return { status: 'completed', text: 'fixture result' }; }
  };
  const manager = new ChatPanelManager({ subscriptions: [], workspaceState: memento, globalState: memento }, {}, () => [], async () => ({ available: true, client: runtime }));
  const managed = { state: { panelId: 'restored-host', role: 'main', agentId: 'main-fixture', projectRoot: '/fixture-project' },
    imageAttachments: new Map(), panel: { webview: { async postMessage(message) {
      messages.push(structuredClone(message));
      await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message); return true;
    } } } };
  const outbox = manager.chatQueue.outbox(managed);
  const requests = Array.from({ length: 5 }, (_, index) => ({ ...original, id: `durable-${index}`, text: `original ${index}`,
    execution: { ...original.execution, taskMode: 'direct', conversationTarget: 'current', agentPermissions: { main: 'workspace-write' } } }));
  for (const request of requests) await outbox.enqueue(request, 'workspace-write', true);
  await outbox.started({ ...requests[0], type: 'chat.started', submission: { runId: 'run-before-restart' } }, 'main-fixture');
  await assert.rejects(outbox.wrap(runtime).send('main-fixture', requests[1].text,
    { ...requests[1].execution, messageId: requests[1].id }, requests[1].attachments), /reply lost/);
  // Input only the old Webview kept (never stored by the host), input an earlier host stored as failed
  // without a reason or dispatch, and input that failed with a recorded dispatch error.
  const legacy = ['legacy-5', 'legacy-6'].map(id => ({ ...requests[4], id, text: `webview only ${id}` }));
  const stale = { ...requests[4], id: 'stale-7', text: 'stored failed without reason' };
  const broken = { ...requests[4], id: 'broken-8', text: 'stored failed with dispatch error' };
  await outbox.enqueue(stale, 'workspace-write', true);
  await outbox.fail('stale-7');
  await outbox.enqueue(broken, 'workspace-write', true);
  await outbox.fail('broken-8', { kind: 'dispatch', message: 'runtime refused', at: '2026-10-16T20:00:00.000Z' });
  manager.workUnits.refresh = manager.workUnits.warnDirectBranch = manager.ensureSudoBroker = async () => {};
  manager.ensureController = async () => {
    if (managed.controller) return;
    managed.controller = new ChatSessionController(outbox.wrap(runtime), {
      onBound() {}, onRunningChanged() {}, onAssistantText() {}, onProgress() {}, onActivity() {}, onUsage() {}, onError(error) { diagnostics.push(error); }
    }, 'main-fixture', { pollIntervalMs: 0 });
  };
  manager.reconnectController = async () => {};
  manager.views.initialize = async (panel, ids, snapshots) => {
    await panel.panel.webview.postMessage({ type: 'host.initialize', panelId: 'restored-host', role: 'main', runtimeAvailable: true,
      botsEnabled: false, botsAvailable: false, companionAvailable: false, executionMode: 'workspace-write', capabilities: { submit: capability, send: capability } });
    // Same host-owned restoration as the production ready path: stored input the Webview no longer has.
    const restored = Object.values(outbox.entries()).filter(entry => !['accepted', 'removed'].includes(entry.phase));
    if (restored.length) await panel.panel.webview.postMessage({ type: 'chat.restored', requests: restored.map(entry => entry.request) });
    await manager.chatQueue.reconcile(panel, [...new Set([...ids, ...restored.map(entry => entry.request.id)])], false, snapshots);
  };
  const webviewRows = [...requests, ...legacy, broken];
  await page.evaluate(rows => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({
    timeline: [], draft: 'unsent draft stays here', pendingRequests: rows.map(({ type, ...row }) => row)
  })), webviewRows);
  await page.reload();
  await page.waitForFunction(count => window.sentMessages.some(message => message.type === 'client.ready' && message.pendingMessageIds.length === count), webviewRows.length);
  const ready = await page.evaluate(() => window.sentMessages.find(message => message.type === 'client.ready'));
  await manager.handleMessage(managed, ready);
  // Everything the runtime never accepted runs automatically; only the recorded dispatch error waits for the Human.
  await page.waitForFunction(() => window.saved.pendingRequests.length === 1 && window.saved.pendingRequests[0].id === 'broken-8' && window.saved.pendingRequests[0].retryable === true);
  assert.deepEqual(acceptanceQueries, [{ ids: ['durable-0', 'legacy-5', 'legacy-6', 'stale-7'], scope: undefined }], 'unstored and unclassified identities are verified once across all Main sessions');
  const count = calls.length;
  await manager.handleMessage(managed, ready);
  // A chat.send for a recorded failure is an explicit resubmission, so the replay covers every other identity.
  for (const request of webviewRows.filter(row => row.id !== 'broken-8')) await manager.handleMessage(managed, request);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(calls.length, count, 'reload and repeated send retain existing acceptance identities');
  const dispatched = () => calls.flatMap(call => call.execution.composerMessageIds || [call.execution.messageId]);
  assert.deepEqual(dispatched(), [...requests.slice(1).map(request => request.id), 'legacy-6', 'stale-7'], 'only unsent inputs dispatch after recovery, in their original order');
  assert.ok(calls.every(call => call.execution.agentPermissions.main === 'workspace-write'));
  const settled = [...requests, ...legacy, stale];
  for (const request of settled) {
    assert.equal(await page.evaluate(id => window.saved.timeline.filter(event => event.type === 'user' && event.id === id).length, request.id), 1);
    const accepted = messages.find(message => message.type === 'chat.started' && message.id === request.id);
    assert.deepEqual(accepted.attachments, request.attachments);
    assert.equal(accepted.text, request.text);
  }
  assert.equal(messages.find(message => message.type === 'chat.started' && message.id === 'legacy-5').submission.runId, 'run-other-main', 'input accepted by another Main session links to that run');
  assert.equal(outbox.get('broken-8').phase, 'failed');
  assert.equal(acceptanceQueries.length, 1);
  // The Human's explicit retry resends the recorded failure under its own identity and settings.
  if (await page.locator('#pending-queue-toggle').getAttribute('aria-expanded') !== 'true') await page.locator('#pending-queue-toggle').click();
  assert.match(await page.locator('[data-queue-check]').textContent(), /다시 보내기|Retry unsent messages/);
  await page.locator('[data-queue-check]').click();
  const retry = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.status' && message.retry).at(-1));
  assert.deepEqual(retry.ids, ['broken-8']);
  await manager.handleMessage(managed, retry);
  await page.waitForFunction(() => window.saved.pendingRequests.length === 0);
  assert.deepEqual(dispatched().at(-1), 'broken-8');
  assert.equal(await page.evaluate(() => window.saved.timeline.filter(event => event.type === 'user' && event.id === 'broken-8').length), 1);
  assert.equal(await page.locator('#prompt').inputValue(), 'unsent draft stays here');
  assert.equal(messages.filter(message => ['host.notice', 'chat.status.failed'].includes(message.type)).length, 0);
  assert.deepEqual(diagnostics, []);
  managed.disposed = true;
  managed.controller?.dispose();
}
module.exports = { checkQueueConfirmation };
