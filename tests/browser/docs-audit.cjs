const assert = require('node:assert/strict');

// The plugin's request text in both languages (experience.py docs-audit, unit P16, K26); the chat sends its own language's.
const AUDIT_REQUESTS = { en: '[Periodic documents check] Report only. Change no files.', ko: '[정기 문서 점검] 결과만 보고해 주세요. 파일은 바꾸지 말고 목록으로 정리해 주세요.' };

exports.checkDocsAudit = async function (page) {
  await page.goto(new URL('/center?view=home&lang=ko', page.url()).href);
  await page.locator('[data-setting="docs-audit"]').selectOption('weekly');
  const auditSetting = () => page.evaluate(() => window.sentMessages.filter(m => m.type === 'docsAudit.set').at(-1));
  assert.deepEqual(await auditSetting(), { type: 'docsAudit.set', interval: 'weekly', time: '09:00', weekday: 1 });
  await page.locator('[data-setting="docs-audit-time"]').fill('14:45');
  await page.locator('[data-setting="docs-audit-time"]').dispatchEvent('change');
  await page.locator('[data-setting="docs-audit-weekday"]').selectOption('5');
  assert.deepEqual(await auditSetting(), { type: 'docsAudit.set', interval: 'weekly', time: '14:45', weekday: 5 });
  const evidence = require('../support/artifact-output.cjs').artifactDirectory('docs-audit-settings');
  for (const width of [360, 795]) {
    await page.setViewportSize({ width, height: 640 });
    assert.equal(await page.locator('#settings-panel-general').evaluate(e => e.scrollWidth > e.clientWidth), false);
    await page.locator('#settings-panel-general').screenshot({ path: require('node:path').join(evidence, `weekly-${width}.png`) });
  }
  await page.locator('[data-setting="docs-audit"]').selectOption('custom');
  await page.locator('[data-setting="docs-audit-hours"]').fill('6');
  await page.locator('[data-setting="docs-audit-hours"]').dispatchEvent('change');
  assert.deepEqual(await auditSetting(), { type: 'docsAudit.set', interval: 'custom', hours: 6 });
  await page.locator('[data-setting="docs-audit-hours"]').fill('0');
  await page.locator('[data-setting="docs-audit-hours"]').dispatchEvent('change');
  assert.deepEqual(await auditSetting(), { type: 'docsAudit.set', interval: 'custom', hours: 6 }, 'invalid values never leave the view');
  await page.locator('[data-setting="docs-audit"]').selectOption('daily');
  assert.equal(await page.locator('[data-setting="docs-audit-weekday"]').count(), 0);
  assert.equal(await page.locator('[data-setting="docs-audit-time"]').count(), 1);
  await page.evaluate(() => window.postMessage({ type: 'docsAudit.updated', interval: 'weekly', time: '07:15', weekday: 2 }, '*'));
  await page.waitForFunction(() => document.querySelector('[data-setting="docs-audit-time"]')?.value === '07:15');
  assert.equal(await page.locator('[data-setting="docs-audit-weekday"]').inputValue(), '2');
  await page.locator('[data-setting="docs-audit"]').selectOption('off');
  assert.equal(await page.locator('.docs-audit-controls').isHidden(), true);

  await page.goto(new URL('/?lang=ko', page.url()).href);
  const post = message => page.evaluate(value => window.postMessage(value, '*'), message);
  const sends = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send'));
  const capabilities = { submit: { taskModes: ['direct', 'orchestrate'] }, send: { taskModes: ['direct', 'orchestrate'] } };
  await post({ type: 'runtime.updated', runtimeAvailable: true, capabilities });
  await post({ type: 'docsAudit.updated', interval: 'daily', time: '09:00' });
  await post({ type: 'run.state', running: true });
  await post({ type: 'docsAudit.due', requests: AUDIT_REQUESTS });
  assert.equal((await sends()).length, 0, 'A due check waits while the chat is busy');
  await page.locator('#prompt').fill('사용자 초안');
  await post({ type: 'run.state', running: false });
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'docsAudit.started'));
  const sent = (await sends()).at(-1);
  assert.equal(sent.execution.docsAudit, true);
  assert.equal(sent.execution.taskMode, 'orchestrate');
  assert.equal(sent.execution.businessMode, 'normal');
  assert.equal(sent.conductorTarget, undefined);
  assert.match(sent.text, /파일은 바꾸지 말고/);
  const started = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'docsAudit.started').at(-1));
  assert.equal(started.messageId, sent.id, 'History tracks this request rather than whichever run happens to be current');
  assert.equal(await page.locator('#prompt').inputValue(), '사용자 초안');
  await post({ type: 'run.state', running: true });
  await post({ type: 'docsAudit.due', requests: AUDIT_REQUESTS });
  // The host broadcasts the global settings editor's saved change to this chat.
  await post({ type: 'docsAudit.updated', interval: 'off' });
  await post({ type: 'run.state', running: false });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal((await sends()).length, 1, 'Turning checks off withdraws a pending automatic request');
};
