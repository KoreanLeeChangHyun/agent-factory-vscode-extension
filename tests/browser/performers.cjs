const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Real plugin `serve` + control center page: one performer per domain, its current task, sessions and Resolver state.
async function checkPerformers(page) {
  const plugin = path.resolve(__dirname, '../../../plugin');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'af-performer-home-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'af-performer-project-'));
  const env = { ...process.env, AGENT_FACTORY_HOME: home, PYTHONPATH: path.join(plugin, 'runtime') };
  delete env.AGENT_FACTORY_CODEX_POOL;
  let configured;
  try { configured = JSON.parse(execFileSync('python3', ['-c', `import sys,json
from pathlib import Path
from storage import paths
from conductor import domains
r=Path(paths.resolve(sys.argv[1],create=True)['runtimeRoot'])
d=domains.create(r,'에이전트 실행·조율','human','browser fixture')['domainId']
o=domains.create(r,'문서','human','browser fixture')['domainId']
print(json.dumps({'domainId':d,'otherId':o}))`, project], { env, encoding: 'utf8' })); } catch (error) { fs.rmSync(project, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true }); throw error; }
  const { importTypeScript } = await import('../support/import-typescript.mjs');
  const { ConductorQueueChannel } = await importTypeScript('src/infrastructure/agent-factory/projects/conductor-queue-client.ts');
  const channel = new ConductorQueueChannel(async () => ({ executable: 'python3', args: [path.join(plugin, 'scripts/conductor_queue.py'), 'serve', '--project-root', project, '--conductor-delay', '0.02'], env }));
  const policy = { executor: 'fake', conductor: 'fake', employment: true, approvalPolicy: 'bypass', sandbox: 'read-only', reference: 'browser fixture' };
  // Stands in for the host, which builds these from the Human's saved Resolver row and the detected catalog.
  const resolver = { model: 'resolver-fixture', provider: 'claude', reasoningEffort: 'high', sandbox: 'read-only', approvalPolicy: 'bypass' };
  const post = data => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
  let processed = 0;
  async function sync() { await post({ type: 'conductor.snapshot', snapshot: await channel.request('board') }); }
  async function controls() {
    const messages = await page.evaluate(() => window.sentMessages);
    for (const m of messages.slice(processed)) {
      processed++;
      if (m.type !== 'role.pool.control') continue;
      const { type, ...payload } = m;
      await channel.request('ingest', { chatId: m.chatId, class: 'control', payload: { ...payload, ...(m.action === 'configure-resolver' ? { settings: resolver } : {}) } });
      // The serve loop routes asynchronously: wait for this command's recorded outcome, not a fixed delay.
      for (let i = 0; i < 50 && !(await channel.request('board')).state.some(r => r.key === 'role-control:' + m.commandId); i++) await page.waitForTimeout(100);
    }
    await sync();
  }
  const row = id => page.locator(`.flow-node[data-kind="domain"][data-domain-id="${id}"]`);
  const detail = () => page.locator('#performers .performers-detail');
  try {
    await channel.request('ensure-chat', { chatId: 'performer-browser', policy });
    await page.setViewportSize({ width: 1400, height: 950 });
    await page.goto(new URL('/center?lang=ko', page.url()).href);
    await post({ type: 'conductor.state', enabled: true, role: 'leader' });
    assert.equal(await page.locator('#control-flow').isVisible(), true);
    await sync();
    await row(configured.domainId).click();
    assert.match(await detail().innerText(), /미고용 — 고용 합의 필요/);
    await detail().getByRole('button', { name: '고용 합의: 에이전트 실행·조율', exact: true }).click(); await controls();
    const board = await channel.request('board');
    const hired = board.performers.domains.find(d => d.domainId === configured.domainId);
    assert.equal(hired.status, 'hired');
    assert.match(await detail().innerText(), new RegExp('수행자: ' + hired.performer.name));
    assert.match(await detail().innerText(), /해결사: 모델 선택 필요/);
    await detail().getByRole('button', { name: '해결사 설정 적용: 에이전트 실행·조율', exact: true }).click(); await controls();
    assert.match(await detail().innerText(), /해결사: claude · resolver-fixture · high/);
    await channel.request('ingest', { chatId: 'performer-browser', class: 'control', payload: { commandId: 'performer-task', action: 'accept-area-task',
      area: { domainId: configured.domainId }, text: '작업 1개 0.3초', profile: 'work' } });
    for (let i = 0; i < 50 && !(await channel.request('board')).performers.domains.find(d => d.domainId === configured.domainId).recentResult; i++) await page.waitForTimeout(100);
    await sync();
    const text = await detail().innerText();
    assert.match(text, /최근 결과/);
    assert.match(text, /completed/);
    assert.ok(await detail().getByRole('button', { name: /관련 채팅 열기: .*\(최근 결과\)/ }).count() === 1, 'the result links to its exact chat');
    const view = (await channel.request('board')).performers;
    const current = view.domains.find(d => d.domainId === configured.domainId);
    assert.equal(view.domains.filter(d => d.domainId === configured.domainId).length, 1);
    assert.equal(current.sessions.length, 1);
    assert.equal(current.performer.id, hired.performer.id);
    assert.equal(await page.locator('.flow-node[data-kind="domain"]').count(), 3, 'Domains and their recorded subarea share the work list');
    assert.match(await detail().locator('details.performer-sessions > summary').innerText(), /내부 세션 1/);
    assert.equal(await detail().locator('details.performer-sessions').getAttribute('open'), null, 'diagnostics start collapsed');
    await row(configured.otherId).click(); assert.match(await detail().innerText(), /미고용/);
    await row(configured.domainId).focus(); await page.keyboard.press('End');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.domainId), await page.locator('.flow-node[data-kind="domain"]').last().getAttribute('data-domain-id'));
    const search = page.locator('#control-tools').getByRole('searchbox', { name: '검색', exact: true });
    await search.fill('존재하지 않는 작업');
    assert.equal(await page.locator('.flow-node[data-kind="domain"]').count(), 0);
    await search.fill(''); assert.equal(await page.locator('.flow-node[data-kind="domain"]').count(), 3);
    const artifact = artifactDirectory('integrated-architecture-20261013');
    fs.mkdirSync(artifact, { recursive: true });
    await row(configured.domainId).click();
    await detail().locator('details.performer-sessions > summary').click();
    await page.setViewportSize({ width: 1000, height: 900 });
    await page.locator('#performers').screenshot({ path: path.join(artifact, 'performers-wide.png') });
    // Narrow: the list and the detail alternate; Back returns to the list with the row focused.
    await page.setViewportSize({ width: 360, height: 780 });
    assert.equal(await page.locator('#control-flow').isVisible(), false, 'the selected detail replaces the list');
    await page.locator('#performers').screenshot({ path: path.join(artifact, 'performers-narrow-detail.png') });
    const overflow = await page.locator('#performers').evaluate(n => n.scrollWidth - n.clientWidth);
    assert.ok(overflow <= 1, 'the performer section fits a narrow window, overflow ' + overflow);
    await page.getByRole('button', { name: '목록으로', exact: true }).click();
    assert.equal(await page.locator('#control-flow').isVisible(), true);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.domainId), configured.domainId);
    await page.locator('#control-flow').screenshot({ path: path.join(artifact, 'performers-narrow.png') });
    await page.reload(); await sync();
    assert.equal((await channel.request('board')).performers.domains.find(d => d.domainId === configured.domainId).status, 'hired');
    console.log('Domain performer list/detail, hire, Resolver selection, current task/result, filters, keyboard and narrow UI passed.');
  } finally { await channel.request('stop').catch(() => undefined); channel.dispose(); fs.rmSync(project, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true }); }
}
module.exports = { checkPerformers };
