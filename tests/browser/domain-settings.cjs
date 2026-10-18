const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Settings → Domains lists each domain's maximum operating sessions and saves it through the host.
async function checkDomainSettings(page) {
  const emit = message => page.evaluate(message => new Promise(resolve => { window.postMessage(message, '*'); requestAnimationFrame(() => requestAnimationFrame(resolve)); }), message);
  const sent = type => page.evaluate(type => (window.sentMessages || []).filter(m => m.type === type), type);
  await page.locator('#status-settings-button').click();
  await page.locator('#settings-tab-domains').click();
  const panel = page.locator('#settings-panel-domains');
  assert.equal(await panel.isVisible(), true);
  assert.equal((await sent('domains.request')).length, 1, 'opening the tab asks for the domains');
  assert.match(await panel.innerText(), /(Loading domains|도메인을 불러오는 중)/);
  const domains = { revision: 3, domains: [{ id: 'docs', name: '문서 관리', maxSessions: 5 }, { id: 'ui', name: '확장 UI', maxSessions: 2 }, { id: 'old', name: '', provisional: true }], assignments: {} };
  await emit({ type: 'project.domains', domains });
  assert.equal(await panel.locator('.domain-setting').count(), 2, 'provisional domains are not listed');
  const docs = panel.locator('.domain-setting[data-domain-id="docs"]');
  assert.equal(await docs.locator('input').inputValue(), '5');
  await docs.locator('input').fill('3');
  await emit({ type: 'project.domains', domains });
  assert.equal(await docs.locator('input').inputValue(), '3', 'a refresh keeps an unsaved edit');
  await docs.locator('button').click();
  assert.deepEqual((await sent('domain.capacity')).at(-1), { type: 'domain.capacity', domainId: 'docs', maxSessions: 3, revision: 3 });
  assert.equal(await docs.locator('button').isDisabled(), true, 'one save at a time');
  await emit({ type: 'project.domains', domainId: 'docs', error: 'revision conflict' });
  assert.match(await docs.getByRole('alert').innerText(), /revision conflict/);
  await docs.locator('button').click();
  await emit({ type: 'project.domains', domainId: 'docs', domains: { ...domains, revision: 4, domains: [{ ...domains.domains[0], maxSessions: 3 }, domains.domains[1]] } });
  assert.equal(await docs.getByRole('alert').count(), 0);
  assert.equal(await docs.locator('input').inputValue(), '3');
  assert.equal(await docs.locator('button').isDisabled(), false);
  for (const width of [360, 800]) {
    await page.setViewportSize({ width, height: 700 });
    assert.ok(await panel.evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'domain settings fit ' + width);
  }
  const artifact = process.env.DOMAIN_RESOLVER_ARTIFACT_DIR;
  if (artifact) { fs.mkdirSync(artifact, { recursive: true }); await page.locator('#status-settings').screenshot({ path: path.join(artifact, 'settings-domains-800.png') }); }
}
module.exports = { checkDomainSettings };
