const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');
const { revealSetting, settleSettings } = require('./settings-fit.cjs');

// Settings → Domains exposes actions directly; editing stays in the selected row.
async function checkDomainSettings(page) {
  const emit = message => page.evaluate(message => new Promise(resolve => { window.postMessage(message, '*'); requestAnimationFrame(() => requestAnimationFrame(resolve)); }), message);
  const sent = type => page.evaluate(type => (window.sentMessages || []).filter(m => m.type === type), type);
  await page.goto(new URL('/center?view=home&lang=ko', page.url()).href);
  await page.locator('#settings-tab-domains').click();
  const panel = page.locator('#settings-panel-domains');
  assert.equal(await panel.isVisible(), true);
  assert.equal((await sent('domains.request')).length, 1, 'opening the tab asks for the domains');
  assert.match(await panel.innerText(), /(Loading domains|도메인을 불러오는 중)/);
  // Review actions: a domain Main proposed is accepted, merged into another, archived, restored or deleted when empty.
  const managed = { revision: 5, domains: [{ id: 'domain-aaaaaaaaaaaa', name: '통제 화면', proposed: true, maxSessions: 5, aliases: [] },
    { id: 'domain-bbbbbbbbbbbb', name: '확장 UI', maxSessions: 5, aliases: ['UI'] }, { id: 'domain-cccccccccccc', name: '분류', maxSessions: 5, aliases: [] },
    { id: 'domain-dddddddddddd', name: '옛 영역', maxSessions: 5, aliases: [], archived: { actor: 'human', at: '', source: 'control-center' } },
    { id: 'provisional', name: '', provisional: true }],
    assignments: { 'work-a': { domainId: 'domain-aaaaaaaaaaaa' }, 'work-b': { domainId: 'domain-bbbbbbbbbbbb' }, 'work-c': { domainId: 'domain-dddddddddddd' } } };
  await emit({ type: 'project.domains', domains: managed });
  assert.equal(await panel.locator('.domain-setting').count(), 4, 'provisional domains stay hidden');
  const control = panel.locator('.domain-setting[data-domain-id="domain-aaaaaaaaaaaa"]');
  assert.match(await control.innerText(), /제안/);
  assert.match(await control.innerText(), /수행자 1/);
  assert.equal(await control.getByRole('button', { name: '이름 변경', exact: true }).count(), 1, 'rename is available without Manage');
  assert.equal(await panel.getByRole('button', { name: '관리', exact: true }).count(), 0);
  const actions = control;
  await actions.getByRole('button', { name: '이름 변경', exact: true }).click();
  const rename = control.getByRole('textbox', { name: '통제 화면 · 도메인 이름' });
  assert.equal(await rename.evaluate(n => n === document.activeElement), true);
  await rename.fill('새 통제 화면');
  await emit({ type: 'project.domains', domains: managed });
  assert.equal(await rename.inputValue(), '새 통제 화면', 'refresh keeps unsaved rename');
  assert.equal(await rename.evaluate(n => n === document.activeElement), true, 'refresh keeps typing focus');
  await rename.press('Enter');
  assert.deepEqual((await sent('domain.rename')).at(-1), { type: 'domain.rename', domainId: 'domain-aaaaaaaaaaaa', name: '새 통제 화면', revision: 5 });
  assert.equal(await actions.getByRole('button', { name: '승인', exact: true }).isDisabled(), true, 'one mutation at a time');
  await emit({ type: 'project.domains', domainId: 'domain-aaaaaaaaaaaa', error: 'revision conflict' });
  assert.match(await control.getByRole('alert').innerText(), /revision conflict/);
  assert.equal(await rename.inputValue(), '새 통제 화면', 'failure preserves the edit');
  await rename.press('Escape');
  assert.equal(await control.getByRole('textbox').count(), 0);
  assert.equal(await actions.getByRole('button', { name: '이름 변경', exact: true }).evaluate(n => n === document.activeElement), true);
  await actions.getByRole('button', { name: '이름 변경', exact: true }).click();
  await rename.fill('새 통제 화면');
  await control.getByRole('button', { name: '저장', exact: true }).click();
  await emit({ type: 'project.domains', domainId: 'domain-aaaaaaaaaaaa', domains: { ...managed, domains: managed.domains.map(domain => domain.id === 'domain-aaaaaaaaaaaa' ? { ...domain, name: '새 통제 화면' } : domain) } });
  assert.equal(await control.getByRole('textbox').count(), 0, 'successful rename closes the editor');
  assert.match(await control.innerText(), /새 통제 화면/);
  await emit({ type: 'project.domains', domains: managed });
  await actions.getByRole('button', { name: '승인', exact: true }).click();
  assert.deepEqual((await sent('domain.accept')).at(-1), { type: 'domain.accept', domainId: 'domain-aaaaaaaaaaaa', revision: 5 });
  await emit({ type: 'project.domains', domainId: 'domain-aaaaaaaaaaaa', domains: managed });
  await actions.getByRole('button', { name: '병합', exact: true }).click();
  const editor = control.locator('.domain-setting-editor');
  const merge = editor.getByRole('button', { name: '병합', exact: true });
  assert.equal(await merge.isDisabled(), true, 'merge needs a target');
  assert.deepEqual(await editor.locator('option').evaluateAll(nodes => nodes.map(n => n.value)), ['', 'domain-bbbbbbbbbbbb', 'domain-cccccccccccc'], 'self and archived domains are excluded');
  await editor.locator('select').selectOption('domain-bbbbbbbbbbbb');
  await emit({ type: 'project.domains', domains: managed });
  assert.equal(await editor.locator('select').inputValue(), 'domain-bbbbbbbbbbbb', 'refresh keeps the merge target');
  await merge.click();
  assert.deepEqual((await sent('domain.merge')).at(-1), { type: 'domain.merge', domainId: 'domain-aaaaaaaaaaaa', targetId: 'domain-bbbbbbbbbbbb', revision: 5 });
  await emit({ type: 'project.domains', domainId: 'domain-aaaaaaaaaaaa', domains: managed });
  assert.equal(await actions.getByRole('button', { name: '삭제', exact: true }).isDisabled(), true, 'a domain with performers is not deleted');
  const spare = panel.locator('.domain-setting[data-domain-id="domain-cccccccccccc"]');
  await spare.getByRole('button', { name: '삭제', exact: true }).click();
  assert.deepEqual((await sent('domain.delete')).at(-1), { type: 'domain.delete', domainId: 'domain-cccccccccccc', revision: 5 });
  await emit({ type: 'project.domains', domainId: 'domain-cccccccccccc', domains: managed });
  await spare.getByRole('button', { name: '보관', exact: true }).click();
  assert.deepEqual((await sent('domain.archive')).at(-1), { type: 'domain.archive', domainId: 'domain-cccccccccccc', restore: false, revision: 5 });
  await emit({ type: 'project.domains', domainId: 'domain-cccccccccccc', domains: managed });
  const archived = panel.locator('.domain-setting.is-archived[data-domain-id="domain-dddddddddddd"]');
  assert.match(await panel.innerText(), /보관된 도메인/);
  assert.equal(await archived.getByRole('button', { name: '삭제', exact: true }).isDisabled(), true);
  await archived.getByRole('button', { name: '복원', exact: true }).click();
  assert.deepEqual((await sent('domain.archive')).at(-1), { type: 'domain.archive', domainId: 'domain-dddddddddddd', restore: true, revision: 5 });
  await emit({ type: 'project.domains', domainId: 'domain-dddddddddddd', domains: managed });
  await panel.getByLabel('새 도메인 이름').fill('릴리스');
  await panel.getByRole('button', { name: '추가', exact: true }).click();
  assert.deepEqual((await sent('domain.create')).at(-1), { type: 'domain.create', name: '릴리스', revision: 5 });
  await emit({ type: 'project.domains', domainId: 'new', error: 'domain_name_taken' });
  assert.match(await panel.locator('.domain-create').getByRole('alert').innerText(), /domain_name_taken/);
  await emit({ type: 'project.domains', domainId: 'new', domains: managed });
  const out = artifactDirectory('domain-settings');
  for (const width of [360, 800]) {
    await page.setViewportSize({ width, height: 700 });
    await settleSettings(page);
    assert.ok(await panel.evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'domain settings fit ' + width);
    await panel.screenshot({ path: path.join(out, `domain-settings-${width}.png`) });
    await control.getByRole('button', { name: '병합', exact: true }).click();
    assert.ok(await panel.evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'merge editor fits ' + width);
    await panel.screenshot({ path: path.join(out, `domain-settings-merge-${width}.png`) });
    await control.locator('select').press('Escape');
    await control.getByRole('button', { name: '이름 변경', exact: true }).click();
    assert.ok(await panel.evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'rename editor fits ' + width);
    await control.getByRole('textbox').fill('   ');
    assert.equal(await control.getByRole('button', { name: '저장', exact: true }).isDisabled(), true);
    await panel.screenshot({ path: path.join(out, `domain-settings-rename-${width}.png`) });
    await control.getByRole('textbox').press('Escape');
  }
  for (const input of await panel.locator('input').all()) { await revealSetting(page, input); assert.equal(await input.isVisible(), true); }
  // The common domain stays in every project: renamed or archived, never merged away or deleted.
  const common = { id: 'domain-000000000000', name: '공통', common: true, aliases: [] };
  await emit({ type: 'project.domains', domains: { ...managed, domains: [common, ...managed.domains] } });
  const commonRow = panel.locator('.domain-setting[data-domain-id="domain-000000000000"]');
  assert.equal(await commonRow.getByRole('button', { name: '이름 변경', exact: true }).count(), 1);
  assert.equal(await commonRow.getByRole('button', { name: '보관', exact: true }).count(), 1);
  assert.equal(await commonRow.getByRole('button', { name: '병합', exact: true }).count(), 0, 'the common domain is never merged away');
  assert.equal(await commonRow.getByRole('button', { name: '삭제', exact: true }).count(), 0, 'the common domain is never deleted');
  await emit({ type: 'project.domains', domains: { ...managed, domains: [{ ...common, archived: { actor: 'human', at: '', source: 'control-center' } }, ...managed.domains] } });
  assert.equal(await commonRow.getByRole('button', { name: '복원', exact: true }).count(), 1);
  assert.equal(await commonRow.getByRole('button', { name: '삭제', exact: true }).count(), 0, 'an archived common domain is restored, not deleted');
}

// Renders Settings → Domains from a real `domains.py list` result (AF_REAL_DOMAINS), with inline rename and merge editors.
async function renderRealDomainSettings(page) {
  const file = process.env.AF_REAL_DOMAINS;
  if (!file) throw new Error('Set AF_REAL_DOMAINS to a domains.py list JSON file');
  const listed = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = artifactDirectory('domain-settings', process.env.AF_REAL_ARTIFACT_DIR);
  fs.mkdirSync(out, { recursive: true });
  await page.goto(new URL('/center?view=home&lang=ko', page.url()).href);
  await page.setViewportSize({ width: 880, height: 900 });
  await page.locator('#settings-tab-domains').click();
  await page.evaluate(message => new Promise(resolve => { window.postMessage(message, '*'); requestAnimationFrame(() => requestAnimationFrame(resolve)); }), { type: 'project.domains', domains: listed.domains });
  const panel = page.locator('#settings-panel-domains');
  await settleSettings(page);
  await panel.screenshot({ path: path.join(out, 'domain-settings.png') });
  const focus = process.env.AF_REAL_FOCUS ? panel.locator(`.domain-setting[data-domain-id="${process.env.AF_REAL_FOCUS}"]`) : panel.locator('.domain-setting').first();
  await focus.getByRole('button', { name: '이름 변경', exact: true }).click();
  await settleSettings(page);
  await panel.screenshot({ path: path.join(out, 'domain-settings-rename.png') });
  await page.setViewportSize({ width: 360, height: 900 });
  await settleSettings(page);
  assert.ok(await panel.evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'real domain settings fit 360');
  await panel.screenshot({ path: path.join(out, 'domain-settings-narrow.png') });
  console.log('Rendered real domain settings to ' + out);
}
module.exports = { checkDomainSettings, renderRealDomainSettings };
