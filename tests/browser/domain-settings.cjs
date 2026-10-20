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
  const fit = () => panel.evaluate(node => {
    const bounds = node.getBoundingClientRect(), buttons = [...node.querySelectorAll('.domain-setting button')];
    return { overflowY: node.scrollHeight - node.clientHeight, overflowX: node.scrollWidth - node.clientWidth, rows: buttons.length,
      clipped: buttons.filter(button => { const box = button.getBoundingClientRect(); return box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1 || box.right > bounds.right + 1; }).length,
      windowHeight: node.parentElement.getBoundingClientRect().height };
  });
  // The attached screen: nine real domains in a ~564x640 viewport show every row and its save button without scrolling,
  // switching tabs keeps that, a save still goes to the host, and the close button closes and reopens the window.
  const attached = ['작업 조율', '확장 UI', '플러그인 런타임', '문서 관리', '테스트 도구', '외부 도구 연동', 'Python 웹 프레임워크', 'JavaScript 런타임', '프런트엔드 빌드 도구'];
  await emit({ type: 'project.domains', domains: { revision: 6, domains: attached.map((name, index) => ({ id: 'a' + index, name, maxSessions: 5 })), assignments: {} } });
  await page.setViewportSize({ width: 564, height: 640 });
  const attachedFit = await fit();
  assert.deepEqual([attachedFit.rows, attachedFit.clipped, attachedFit.overflowX], [9, 0, 0], JSON.stringify(attachedFit));
  assert.ok(attachedFit.overflowY <= 1, 'Nine domains show without scrolling: ' + JSON.stringify(attachedFit));
  if (process.env.DOMAIN_RESOLVER_ARTIFACT_DIR) { fs.mkdirSync(process.env.DOMAIN_RESOLVER_ARTIFACT_DIR, { recursive: true }); await page.locator('#status-settings').screenshot({ path: path.join(process.env.DOMAIN_RESOLVER_ARTIFACT_DIR, 'settings-domains-564x640-nine.png') }); }
  const lastSave = panel.locator('.domain-setting').last().locator('button');
  assert.equal(await lastSave.isVisible(), true);
  await lastSave.click();
  assert.deepEqual((await sent('domain.capacity')).at(-1), { type: 'domain.capacity', domainId: 'a8', maxSessions: 5, revision: 6 });
  await page.locator('#settings-tab-bot').click();
  assert.equal(await page.locator('#settings-panel-domains').isHidden(), true);
  assert.equal(await page.locator('#settings-panel-bot').isVisible(), true);
  await page.locator('#settings-tab-domains').click();
  assert.equal(await panel.isVisible(), true);
  assert.ok((await fit()).overflowY <= 1, 'Returning to the tab keeps the list unscrolled');
  await page.locator('#status-settings-close').click();
  assert.equal(await page.locator('#status-settings').isHidden(), true, 'the close button hides the settings window');
  assert.equal(await page.locator('#status-settings-button').getAttribute('aria-expanded'), 'false');
  await page.locator('#status-settings-button').click();
  assert.equal(await page.locator('#status-settings').isVisible(), true, 'the settings window reopens');
  await page.locator('#settings-tab-domains').click();
  // Many domains: the settings window keeps its fixed size for every tab, so a long list scrolls inside the panel and
  // every row and its save button stay reachable.
  const names = ['작업 조율', '확장 UI', '플러그인 런타임', '문서 관리', '테스트 도구', '외부 도구 연동', 'Python 웹 프레임워크', 'JavaScript 런타임', '프런트엔드 빌드 도구', '배포 도구', '보안 점검', '성능 측정'];
  await emit({ type: 'project.domains', domains: { revision: 5, domains: [...names, ...names.map(name => name + ' 2')].map((name, index) => ({ id: 'd' + index, name, maxSessions: 5 })), assignments: {} } });
  await page.setViewportSize({ width: 622, height: 1400 });
  const tall = await fit();
  assert.deepEqual([tall.rows, tall.overflowX], [names.length * 2, 0], JSON.stringify(tall));
  assert.ok(Math.abs(tall.windowHeight - 600) <= 1, 'The window keeps its fixed height for a long list: ' + JSON.stringify(tall));
  assert.ok(tall.overflowY > 0 && await panel.evaluate(node => /auto|scroll/.test(getComputedStyle(node).overflowY)), 'A long list scrolls in the panel: ' + JSON.stringify(tall));
  if (process.env.DOMAIN_RESOLVER_ARTIFACT_DIR) { fs.mkdirSync(process.env.DOMAIN_RESOLVER_ARTIFACT_DIR, { recursive: true }); await page.locator('#status-settings').screenshot({ path: path.join(process.env.DOMAIN_RESOLVER_ARTIFACT_DIR, 'settings-domains-tall.png') }); }
  await page.setViewportSize({ width: 622, height: 420 });
  const short = await fit();
  assert.equal(short.overflowX, 0, JSON.stringify(short));
  assert.ok(short.overflowY > 0 && await panel.evaluate(node => /auto|scroll/.test(getComputedStyle(node).overflowY)), 'A viewport too short for the list scrolls it: ' + JSON.stringify(short));
  await panel.locator('.domain-setting').last().scrollIntoViewIfNeeded();
  assert.ok(await panel.locator('.domain-setting').last().locator('button').evaluate((button, host) => {
    const box = button.getBoundingClientRect(), bounds = host.getBoundingClientRect(); return box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1;
  }, await panel.elementHandle()), 'the last row and its save button are reachable by scrolling');
  await page.setViewportSize({ width: 800, height: 700 });
  const artifact = process.env.DOMAIN_RESOLVER_ARTIFACT_DIR;
  if (artifact) { fs.mkdirSync(artifact, { recursive: true }); await page.locator('#status-settings').screenshot({ path: path.join(artifact, 'settings-domains-800.png') }); }
}
module.exports = { checkDomainSettings };
