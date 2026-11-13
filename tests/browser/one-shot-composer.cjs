const assert = require('node:assert/strict');
async function checkOneShotComposer(page) {
  const actions = ['work', 'work-verification'];
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', ...actions] };
  await page.evaluate(capability => window.postMessage({ type: 'host.initialize', panelId: 'one-shot', role: 'main', runtimeAvailable: true, fastMode: true, capabilities: { submit: capability, send: capability } }, '*'), capability);
  await page.waitForFunction(() => document.querySelector('#fast-mode-button').getAttribute('aria-pressed') === 'true');
  assert.equal(await page.locator('#submission-button, #submission-menu').count(), 0, 'request phrases are built-in prompt shortcuts, not a send menu');
  const last = () => page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  const count = () => page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').length);
  await page.locator('#prompt').fill('   ');
  const before = await count();
  await page.locator('#send-button').click();
  assert.equal(await count(), before);
  assert.match(await page.locator('#input-feedback').innerText(), /target and desired result/);
  assert.equal(await page.locator('#prompt').inputValue(), '   ');
  await page.locator('#model-button').click();
  // One model picker per role: Main, expert, worker and verifier.
  assert.deepEqual(await page.locator('#model-menu button[data-field="model"]').evaluateAll(els => els.map(el => el.dataset.role)), ['router', 'main', 'explore', 'workLight', 'work', 'scribe', 'designer', 'verification']);
  await page.keyboard.press('Escape');
  // Each former menu request is a built-in shortcut: choosing it only fills the draft, and the explicit send keeps
  // the ordinary route with no workflow, Goal or route change of its own.
  const choose = async key => {
    await page.locator('#prompt').focus();
    await page.keyboard.type(' /');
    await page.locator(`#prompt-shortcut-menu [data-builtin="${key}"]`).click();
  };
  const body = key => page.evaluate(k => globalThis.AgentFactoryI18n.format(`shortcuts.builtin.${k}.body`, globalThis.AgentFactoryI18n.locale(window.saved?.uiLanguage || 'auto', document.documentElement.dataset.hostLanguage || navigator.language)), key);
  for (const key of ['interview', 'migration', 'lessons', 'contract', 'work', 'workVerification', 'pipeline', 'goal']) {
    await page.locator('#prompt').fill('Current draft');
    const n = await count();
    await choose(key);
    assert.equal(await count(), n, `${key}: choosing sends nothing`);
    assert.equal(await page.locator('#prompt').inputValue(), 'Current draft ' + await body(key));
    await page.locator('#prompt').press('Enter');
    assert.equal(await count(), n + 1);
    assert.equal((await last()).text, 'Current draft ' + await body(key));
    assert.equal((await last()).execution.taskMode, 'direct');
    assert.equal((await last()).execution.businessMode, 'normal');
    assert.equal((await last()).execution.goal, false);
    assert.equal(await page.locator('#prompt').inputValue(), '');
  }
  assert.equal(await page.locator('#goal-mode-button').count(), 0);
  await page.locator('#prompt').fill('Next ordinary input');
  await page.locator('#prompt').press('Enter');
  assert.equal((await last()).execution.taskMode, 'direct');
  assert.equal((await last()).execution.businessMode, 'normal');
  assert.equal((await last()).execution.goal, false);
  await page.evaluate(() => {
    window.postMessage({ type: 'run.state', running: false }, '*');
    window.postMessage({ type: 'agents.list', agents: [{ agentId: 'work-background', runId: 'run-background', role: 'work', status: 'running', taskBinding: {
      workflowId: 'background-flow', workflowTitle: 'Background workflow',
      taskId: 'background-task', title: 'Background task', description: 'Continue the accepted task'
    } }] }, '*');
  });
  assert.equal(await page.locator('#run-status').count(), 0, 'Background work has no legacy task strip in the composer');
  await page.locator('#prompt').fill('A question while work continues');
  await page.locator('#prompt').press('Enter');
  assert.equal((await last()).execution.taskMode, 'direct');
  // Built-in shortcuts are text, so they stay available when the runtime offers no Goal or Work routes.
  await page.evaluate(capability => window.postMessage({ type: 'capabilities.updated', capabilities: { submit: {...capability, goal:false,taskModes:['direct','work']},send:capability } }, '*'), capability);
  await page.locator('#prompt').fill('/');
  assert.ok(await page.locator('#prompt-shortcut-menu [data-builtin]').count() > 0, 'Built-in shortcuts remain offered without route capabilities');
  await page.keyboard.press('Escape');
  await page.screenshot({path:'/tmp/af-unified-composer.png'});
}
async function checkDocumentSubmissions(page) {
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct'] };
  await page.evaluate(capability => window.postMessage({ type: 'host.initialize', panelId: 'documents', role: 'main', runtimeAvailable: true, fastMode: true, capabilities: { submit: capability, send: capability } }, '*'), capability);
  await page.waitForFunction(() => document.querySelector('#fast-mode-button').getAttribute('aria-pressed') === 'true');
  const messages = () => page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send'));
  const body = key => page.evaluate(k => globalThis.AgentFactoryI18n.format(`shortcuts.builtin.${k}.body`, globalThis.AgentFactoryI18n.locale(window.saved?.uiLanguage || 'auto', document.documentElement.dataset.hostLanguage || navigator.language)), key);
  await page.locator('#prompt').fill('/');
  assert.deepEqual(await page.locator('#prompt-shortcut-menu [data-builtin]').evaluateAll(items => items.slice(0, 4).map(item => item.dataset.builtin)), ['planning', 'interview', 'migration', 'lessons']);
  await page.keyboard.press('Escape');
  for (const workflow of ['planning', 'interview', 'migration', 'lessons']) {
    // An empty draft becomes exactly the request phrase; typed text around it stays.
    for (const draft of ['', 'Use only the selected document']) {
      await page.locator('#prompt').fill(draft ? draft + ' /' : '/');
      const before = (await messages()).length;
      await page.locator(`#prompt-shortcut-menu [data-builtin="${workflow}"]`).click();
      assert.equal((await messages()).length, before, 'choosing a document shortcut does not send');
      await page.locator('#prompt').press('Enter');
      const sent = await messages();
      assert.equal(sent.length, before + 1);
      assert.equal(sent.at(-1).text, (draft ? draft + ' ' : '') + await body(workflow));
      assert.equal(sent.at(-1).execution.businessMode, 'normal');
      assert.equal(sent.at(-1).execution.taskMode, 'direct');
      assert.equal(sent.at(-1).execution.goal, false);
      assert.equal(await page.locator('#input-feedback').isVisible(), false);
    }
    const attachment = { id: `document-${workflow}`, name: 'notes.txt', kind: 'file', uri: 'file:///test/notes.txt' };
    await page.evaluate(attachment => window.postMessage({ type: 'attachments.add', attachments: [attachment] }, '*'), attachment);
    await page.waitForFunction(id => window.saved.attachments.some(a => a.id === id), attachment.id);
    await page.locator('#prompt').fill('/');
    await page.locator(`#prompt-shortcut-menu [data-builtin="${workflow}"]`).click();
    assert.equal(await page.evaluate(id => window.saved.attachments.some(a => a.id === id), attachment.id), true, 'choosing keeps the attachment');
    await page.locator('#prompt').press('Enter');
    assert.equal((await messages()).at(-1).attachments[0].uri, attachment.uri);
    assert.equal((await messages()).at(-1).text, await body(workflow));
  }
  const before = (await messages()).length;
  await page.locator('#prompt').press('Enter');
  assert.equal((await messages()).length, before, 'Ordinary empty submission remains blocked');
  await page.locator('#prompt').fill('Next ordinary request');
  await page.locator('#prompt').press('Enter');
  assert.equal((await messages()).at(-1).execution.businessMode, 'normal');
}
module.exports = { checkOneShotComposer, checkDocumentSubmissions };
