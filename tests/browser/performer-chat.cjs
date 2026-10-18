const assert = require('node:assert/strict');

// A performer (Work/Verification) chat is view-only: typed instructions are not sent; the conductor chat still sends.
async function checkPerformerChatViewOnly(page) {
  const init = role => page.evaluate(role => { window.postMessage({ type: 'host.initialize', panelId: 'view-only-' + role, role, runtimeAvailable: true,
    capabilities: { submit: { model: true }, send: { model: true } } }, '*'); return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }, role);
  const sends = () => page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').length);
  await init('work');
  const prompt = page.locator('#prompt');
  assert.equal(await prompt.evaluate(n => n.readOnly), true, 'the performer composer is read-only');
  assert.match(await prompt.getAttribute('placeholder'), /보기 전용|view-only/);
  const before = await sends();
  await prompt.evaluate(n => { n.value = '직접 지시'; n.dispatchEvent(new Event('input', { bubbles: true })); });
  await prompt.focus(); await page.keyboard.press('Enter');
  await page.locator('#send-button').click({ force: true });
  assert.equal(await sends(), before, 'no instruction is sent from a performer chat');
  await init('main');
  assert.equal(await prompt.evaluate(n => n.readOnly), false, 'the conductor chat accepts input again');
}
module.exports = { checkPerformerChatViewOnly };
