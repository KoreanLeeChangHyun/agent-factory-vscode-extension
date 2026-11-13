const assert = require('node:assert/strict');
exports.checkContracts = async page => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const emit = async data => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
    await page.evaluate(() => new Promise(requestAnimationFrame));
  };
  await emit({type:'host.initialize', panelId:'contracts', agentId:'main-test', role:'main', runtimeAvailable:true, capabilities:{submit:{},send:{}}});
  const retired = '#task-history, #contract-list, #contract-list-list, #workflow-history';
  assert.equal(await page.locator(retired).count(), 0, 'The retired task-history disclosure is not restored');
  await page.locator('#prompt').fill('Keep the current draft');
  const transcript = await page.locator('#timeline').textContent();
  // A reply initiated by an older client can still arrive after its disclosure was removed.
  for (const response of [
    {contracts:[{id:'WC-1',version:'1',title:'<img src=x onerror=alert(1)>',href:'file:///tmp/contract-v1.md'}]},
    {contracts:[]}, {contracts:[],error:'fixture failure'}
  ]) {
    await emit({type:'contracts.list', ...response});
    assert.equal(await page.locator(retired).count(), 0);
    assert.equal(await page.locator('#prompt').inputValue(), 'Keep the current draft');
    assert.equal(await page.locator('#timeline').textContent(), transcript);
  }
  assert.equal(await page.evaluate(() => window.sentMessages.some(message => message.type === 'contracts.request' || message.type === 'chat.send')), false);
  assert.deepEqual(errors, [], 'Late contract replies cannot crash the current chat');
};
