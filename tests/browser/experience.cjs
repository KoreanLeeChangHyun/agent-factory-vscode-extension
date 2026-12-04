const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// The plugin's sync status carries each host's `lastSyncedAt` itself (unit P16, K29); the host passes it on unchanged.
const withSyncTimes = (_root, data) => data;

// Actual plugin storage and CLI, real browser DOM. VS Code transport/chooser is a fixture.
exports.checkExperience = async function (page) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'af-experience-'));
  const plugin = path.resolve(__dirname, '../../../plugin');
  const environment = { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: path.join(plugin, 'runtime') + ':' + path.join(plugin, 'scripts') };
  delete environment.AGENT_FACTORY_CODEX_POOL;
  const evidence = require('../support/artifact-output.cjs').artifactDirectory('experience', process.env.AF_BROWSER_EVIDENCE_DIR);
  try {
    const binding = JSON.parse(execFileSync('python3', ['-c', `
import json,sys
from pathlib import Path
from storage import paths
from storage.files import run_directory,atomic_write
import lessons
base=Path(sys.argv[1]); root=base/'project'; root.mkdir()
binding=paths.resolve(root,create=True,home=base/'runtime')
for i in range(31):
 folder=run_directory(root,'main-fixture','run-'+str(i),create=True)
 atomic_write(folder/'state.json',json.dumps({'agentId':'main-fixture','runId':'run-'+str(i),'status':'completed','documentContext':{'coverage':'prepared','evidenceReads':[]}}).encode())
 atomic_write(folder/'result.md',('과거 근거 '+str(i)+' <img src=x onerror=window.unsafe=1>\\n'+ '상세 원문\\n'*2000).encode())
lessons.operate(root,'record',dict(id='fixture',category='error',title='재발 방지 사례',language='ko',occurrenceId='case-1',source='agent:main-fixture/run:run-0',scope='editor',symptom='중복 실행',cause='미확인',solution='미해결',verification='미검증'))
candidate=lessons.operate(root,'candidate',dict(id='fixture',ruleName='rule-fixture',ruleText='# Rule\\n\\n- Check context.',trigger='same error',exceptions='none',scope='editor',authority='isolated browser test'))
lessons.operate(root,'evaluate',dict(id='fixture',candidateHash=candidate['candidateHash'],kind='original',caseId='original-case',passed=False,evidence='isolated fixture: recurrence'))
print(json.dumps({**binding,'projectRoot':str(root)}))
`, scratch], { env: environment, encoding: 'utf8' }));
    const invoke = (action, input) => {
      const args = [path.join(plugin, 'scripts/experience.py'), action, '--project-root', binding.projectRoot,
        '--runtime-home', binding.home, '--project-id', binding.projectId, '--input-json', JSON.stringify(input)];
      try { return JSON.parse(execFileSync('python3', args, { env: environment, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })); }
      catch (error) { return { failure: JSON.parse(error.stdout.toString()) }; }
    };
    const send = message => page.evaluate(item => window.dispatchEvent(new MessageEvent('message', { data: item })), message);
    const last = type => page.evaluate(kind => window.sentMessages.filter(item => item.type === kind).at(-1), type);
    const answer = async () => {
      const message = await last('experience.request');
      const result = invoke(message.action === 'use' ? 'select' : message.action, message.input);
      await send({ type: 'experience.result', requestId: message.requestId, action: message.action,
        ...(result.failure ? { error: JSON.stringify(result.failure) } : { data: message.action === 'use' ? { staged: true } : result }) });
      return result;
    };
    const answerStatus = async () => {
      const message = await page.evaluate(() => window.sentMessages.filter(item => item.type === 'experience.request' && item.action === 'sync-status').at(-1));
      const data = withSyncTimes(binding.projectRoot, invoke('sync-status', {}));
      await send({ type: 'experience.result', requestId: message.requestId, action: 'sync-status', data });
      return { message, data };
    };
    // Answers status reads until the chip stops checking (closing the details reloads the documents and the status).
    const settleStatus = async () => {
      for (let round = 0; round < 5 && await page.locator('[data-sync-status]').getAttribute('data-state') === 'checking'; round++) await answerStatus();
    };
    await page.goto(new URL('/center?lang=ko', page.url()).href);
    await send({ type: 'control.center.project', view: 'docs' });
    await answerStatus();
    await page.setViewportSize({ width: 1000, height: 850 });
    await page.locator('[data-experience-mode]').selectOption('runs');
    await answer();
    assert.equal(await page.locator('.experience-entry').count(), 30);
    await page.locator('.docs-list').getByRole('button', { name: '다음', exact: true }).click(); await answer();
    assert.equal(await page.locator('.experience-entry').count(), 1);
    await page.locator('.docs-toolbar input').fill('과거 근거');
    await page.locator('.docs-toolbar input').press('Enter'); await answer();
    await page.locator('.experience-entry').first().click(); await answer();
    assert.equal(await page.locator('.experience-original img').count(), 0);
    assert.match(await page.locator('.experience-original').innerText(), /onerror=window.unsafe/);
    await page.locator('.docs-view').getByRole('button', { name: '다음', exact: true }).click(); const second = await answer();
    assert.equal(second.offset, 8000);
    await page.screenshot({ path: path.join(evidence, 'experience-runs.png') });
    await page.locator('[data-evidence-use]').click(); const selection = await answer();
    assert.equal(await page.locator('[data-evidence-use]').innerText(), '작성기에 추가됨');
    // A source changed after discovery must not be silently reused.
    const source = selection.source;
    fs.appendFileSync(path.join(binding.agentsRoot, source.agentId, 'runs', source.runId, 'result.md'), '\nchanged');
    await page.locator('.experience-entry').first().click(); await answer();
    assert.match(await page.locator('.docs-error').innerText(), /source changed/);
    await page.getByRole('button', { name: '현재 버전 다시 읽기', exact: true }).click(); await answer();
    await page.locator('.docs-toolbar input').fill('');
    await page.locator('[data-experience-mode]').selectOption('lessons'); await answer();
    await page.locator('.experience-entry').click(); await answer();
    assert.match(await page.locator('.experience-lifecycle').innerText(), /후보와 평가 \(1\)/);
    assert.match(await page.locator('.experience-lifecycle').innerText(), /게시 버전 \(0\)/);
    assert.match(await page.locator('.experience-lifecycle').innerText(), /적용 결과 \(0\)/);
    const candidate = page.locator('.experience-lifecycle section').filter({ has: page.getByRole('heading', { name: '후보와 평가 (1)', exact: true }) });
    await candidate.locator('summary').first().click();
    assert.match(await candidate.innerText(), /original-case/);
    assert.match(await candidate.innerText(), /원사례 · original-case · 실패/);
    await page.screenshot({ path: path.join(evidence, 'experience-lessons.png') });
    await page.setViewportSize({ width: 420, height: 850 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'narrow view has no horizontal page overflow');
    await page.screenshot({ path: path.join(evidence, 'experience-narrow.png') });
    // Read-only sync view backed by the real CLI in the same disposable project.
    const skill = path.join(binding.projectRoot, 'docs/skills/info-sync/SKILL.md');
    fs.mkdirSync(path.dirname(skill), { recursive: true }); fs.writeFileSync(skill, '# Base\n');
    const synchronize = (...args) => JSON.parse(execFileSync('python3', [path.join(plugin, 'scripts/sync_documents.py'),
      '--project-root', binding.projectRoot, '--host', 'codex', ...args], { env: environment, encoding: 'utf8' }));
    synchronize();
    fs.mkdirSync(path.join(binding.projectRoot, '.claude'));
    const copy = path.join(binding.projectRoot, '.codex/skills/info-sync/SKILL.md');
    fs.writeFileSync(copy, '# Local <img src=x onerror=window.unsafe=1>\n');
    const manifest = path.join(binding.projectRoot, '.codex/.document-sync/manifest.json');
    const before = fs.readFileSync(manifest, 'utf8');
    await page.locator('.docs-toolbar button[aria-label="새로고침"]').click();
    const staleStatus = await answerStatus();
    // The toolbar chip is the entry point: icon, state and chevron, named for what it opens.
    const chip = page.locator('[data-sync-status]');
    assert.equal(await chip.innerText(), '충돌');
    assert.equal(await chip.getAttribute('aria-label'), '동기화 상세 보기');
    assert.equal(await chip.getAttribute('title'), '동기화 상세 보기');
    assert.equal(await chip.locator('svg').count(), 2, 'state icon and chevron');
    const chipStyle = await chip.evaluate(element => ({ border: getComputedStyle(element).borderTopWidth,
      icon: getComputedStyle(element.querySelector('.docs-sync-icon')).color, text: getComputedStyle(element).color }));
    assert.equal(chipStyle.border, '0px', 'no state-coloured border');
    assert.notEqual(chipStyle.icon, chipStyle.text, 'conflict shows in the icon colour');
    await page.setViewportSize({ width: 1000, height: 850 });
    await page.locator('[data-experience-mode]').selectOption('documents'); await settleStatus();
    await page.locator('.docs-toolbar').screenshot({ path: path.join(evidence, 'skill-sync-entry.png') });
    await chip.click();
    assert.equal(await chip.getAttribute('aria-expanded'), 'true');
    assert.match(await page.locator('.sync-head h2').innerText(), /^스킬 · /, 'the summary line heads the details');
    assert.equal(await page.locator('[data-sync-back]').innerText(), '← 메모리로');
    await page.locator('[data-sync-back]').click(); await settleStatus();
    assert.equal(await chip.getAttribute('aria-expanded'), 'false', 'back closes the details');
    assert.equal(await page.locator('.sync-head').count(), 0);
    await chip.click(); await chip.click(); await settleStatus();
    assert.equal(await chip.getAttribute('aria-expanded'), 'false', 'the chip toggles the details closed');
    await chip.click();
    // Summary first: one line naming the tools that need attention; no full revision on the default screen.
    assert.equal(await page.locator('[data-sync-summary]').innerText(), '스킬 · codex 변경 검토 필요 · claude 업데이트 필요');
    const screenText = await page.locator('.control-docs').innerText();
    assert.doesNotMatch(screenText, /[0-9a-f]{64}/, 'no 64-character revision on the default screen');
    assert.doesNotMatch(screenText, /정본 버전:|확인되지 않음|세션이 읽은 버전/);
    // The tools are a single-select list with a state icon; the selection is visible and follows the keyboard.
    const tools = page.locator('.docs-list [role="listbox"] [role="option"]');
    assert.deepEqual(await tools.evaluateAll(items => items.map(item => [item.dataset.syncHost, item.dataset.tone,
      item.getAttribute('aria-selected'), item.tabIndex, item.querySelectorAll('svg.sync-state-icon').length])),
    [['codex', 'warn', 'true', 0, 1], ['claude', 'warn', 'false', -1, 1]]);
    const toolStyle = await tools.evaluateAll(items => items.map(item => ({ background: getComputedStyle(item).backgroundColor,
      border: getComputedStyle(item).borderTopWidth, accent: getComputedStyle(item, '::before').content })));
    assert.notEqual(toolStyle[0].background, toolStyle[1].background, 'the selected tool has the selection background');
    assert.notEqual(toolStyle[0].accent, 'none', 'the selected tool has an accent bar');
    assert.ok(toolStyle.every(style => style.border === '0px'), 'no state-coloured border');
    await tools.first().focus(); await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.syncHost), 'claude');
    assert.deepEqual(await tools.evaluateAll(items => items.map(item => item.getAttribute('aria-selected'))), ['false', 'true']);
    assert.match(await page.locator('.sync-host-title').innerText(), /^claude · 업데이트 필요$/);
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.syncHost), 'claude', 'the last tool stays selected');
    await page.keyboard.press('Home');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.syncHost), 'codex');
    assert.match(await page.locator('.sync-host-title').innerText(), /^codex · 변경 검토 필요$/);
    assert.equal(await page.locator('.sync-sentence').innerText(), '이 사본에 정본과 다른 변경이 있습니다.');
    // Revisions live in one closed "Details": first 8 characters, the full value as the tooltip; no unread session row.
    await page.screenshot({ path: path.join(evidence, 'skill-sync-conflict-summary.png') });
    const more = page.locator('[data-sync-more]');
    assert.equal(await more.evaluate(element => element.open), false);
    await more.locator('summary').click();
    const shown = invoke('sync-status', {}), shownCodex = shown.hosts.find(row => row.host === 'codex');
    for (const [key, full] of [['source', shown.sourceRevision], ['disk', shownCodex.revision], ['last', shownCodex.lastSyncedRevision], ['plan', shown.planId]]) {
      const code = more.locator(`[data-sync-fact="${key}"] code`);
      assert.equal(await code.innerText(), full.slice(0, 8), key);
      assert.equal(await code.getAttribute('title'), full, key);
    }
    assert.equal(await more.locator('[data-sync-fact="session"]').count(), 0, 'no session revision until a session reports one');
    assert.doesNotMatch(await more.innerText(), /확인되지 않음/);
    await page.screenshot({ path: path.join(evidence, 'skill-sync-details-open.png') });
    await more.locator('summary').click();
    await page.setViewportSize({ width: 420, height: 850 });
    assert.match(await page.locator('.docs-view').innerText(), /변경 검토 필요/);
    assert.equal(await page.locator('[data-sync-reconcile]').innerText(), '백업하고 정본으로 맞추기');
    // What the action does is a ? tip beside it (Human 2026-12-03, message d9579d68).
    assert.doesNotMatch(await page.locator('[data-sync-resolve]').innerText(), /사본 쪽 변경을 백업/);
    assert.equal(await page.locator('[data-sync-resolve] .af-help-tip-bubble').textContent(), '사본 쪽 변경을 백업한 뒤 docs/skills 기준으로 다시 만듭니다. 정본은 바뀌지 않습니다.');
    await page.locator('.sync-file summary').click();
    assert.match(await page.locator('.sync-file').innerText(), /사본 독립 변경/);
    assert.equal(await page.locator('.sync-file img').count(), 0);
    assert.equal(fs.readFileSync(manifest, 'utf8'), before, 'viewing status never writes ownership');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: path.join(evidence, 'document-sync-conflict-narrow.png') });
    // The host runs the real CLI exactly as agent-client does: --reconcile only when the request asks for it.
    const answerSync = async () => {
      const message = await last('docs.sync.request');
      let error, output;
      try { output = synchronize(...(message.reconcile ? ['--reconcile'] : []), '--expect-plan', message.planId); }
      catch (failure) { error = JSON.parse(failure.stderr.toString()).error; }
      const backups = (output?.changes || []).filter(change => change.action === 'backup').map(change => change.path);
      const data = { ...withSyncTimes(binding.projectRoot, invoke('sync-status', {})), ...(message.reconcile && !error ? { reconciled: { hosts: backups.length ? ['codex'] : [], backups } } : {}) };
      await send({ type: 'docs.sync.result', requestId: message.requestId, data, ...(error ? { error } : {}) });
      return error;
    };
    await page.locator('[data-sync-run]').evaluate(button => { button.click(); button.click(); });
    assert.equal(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'docs.sync.request').length), 1);
    assert.equal(await page.locator('[data-sync-run]').isDisabled(), true);
    assert.equal(await page.locator('[data-sync-status]').innerText(), '동기화 중…');
    assert.match(await answerSync(), /Independent destination change/);
    assert.equal(fs.readFileSync(copy, 'utf8'), '# Local <img src=x onerror=window.unsafe=1>\n');
    assert.equal(await page.locator('[data-sync-run]').isDisabled(), false);
    assert.match(await page.locator('.docs-error').innerText(), /Independent destination change/);
    assert.equal(await chip.getAttribute('aria-expanded'), 'true', 'a failed sync keeps the details open');
    // Resolve inside the details: the first press only asks, the second sends one reconcile for the shown plan.
    await page.setViewportSize({ width: 1000, height: 850 });
    await page.screenshot({ path: path.join(evidence, 'skill-sync-conflict.png') });
    const sentBefore = await page.evaluate(() => window.sentMessages.filter(item => item.type === 'docs.sync.request').length);
    await page.locator('[data-sync-reconcile]').click();
    assert.equal(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'docs.sync.request').length), sentBefore, 'the first press only asks');
    assert.equal(await page.locator('[data-sync-reconcile-confirm]').innerText(), '백업하고 맞추기 확인');
    await page.locator('.sync-resolve').getByRole('button', { name: '취소', exact: true }).click();
    assert.equal(await page.locator('[data-sync-reconcile-confirm]').count(), 0);
    await page.locator('[data-sync-reconcile]').click();
    await page.screenshot({ path: path.join(evidence, 'skill-sync-confirm.png') });
    const shownPlan = synchronize('--status').planId;
    await page.locator('[data-sync-reconcile-confirm]').evaluate(button => { button.click(); button.click(); });
    const reconcileRequests = await page.evaluate(() => window.sentMessages.filter(item => item.type === 'docs.sync.request' && item.reconcile === true));
    assert.equal(reconcileRequests.length, 1, 'one reconcile request');
    assert.equal(reconcileRequests[0].planId, shownPlan, 'the reconcile carries the shown plan');
    assert.match(await page.locator('[data-sync-resolve]').innerText(), /백업하고 맞추는 중/);
    assert.equal(await answerSync(), undefined);
    assert.equal(fs.readFileSync(copy, 'utf8'), fs.readFileSync(skill, 'utf8'), 'the copy is rebuilt from docs/skills');
    const outcome = await page.locator('[data-sync-outcome]').innerText();
    assert.match(outcome, /정본으로 맞췄습니다/);
    assert.match(outcome, /맞춘 호스트\s+codex/);
    const backupPath = await page.locator('.sync-backup-path').innerText();
    assert.match(backupPath, /^\.codex\/\.document-sync\/backups\/reconcile-/);
    assert.equal(fs.readFileSync(path.join(binding.projectRoot, backupPath, 'skills/info-sync/SKILL.md'), 'utf8'), '# Local <img src=x onerror=window.unsafe=1>\n');
    assert.match(outcome, /새 상태\s+codex · 최신/);
    assert.equal(await page.locator('[data-sync-reconcile]').count(), 0, 'nothing left to resolve');
    await page.screenshot({ path: path.join(evidence, 'skill-sync-reconciled.png') });
    // A rejected reconcile shows its reason in the same place.
    await chip.click(); await chip.click(); await settleStatus();
    fs.writeFileSync(copy, '# Local again\n');
    await page.locator('.docs-toolbar button[aria-label="새로고침"]').click(); await settleStatus();
    fs.writeFileSync(copy, '# Changed after planning\n');
    await page.locator('[data-sync-reconcile]').click(); await page.locator('[data-sync-reconcile-confirm]').click();
    assert.match(await answerSync(), /plan/i);
    assert.match(await page.locator('[data-sync-outcome]').innerText(), /맞추지 못했습니다: .*plan/i);
    assert.equal(fs.readFileSync(copy, 'utf8'), '# Changed after planning\n', 'a stale plan changes nothing');
    const recovered = synchronize('--reconcile', '--expect-plan', synchronize('--status').planId);
    assert.ok(recovered.changes.some(change => change.action === 'backup'));
    await page.locator('.docs-toolbar button[aria-label="새로고침"]').click(); await answerStatus();
    assert.match(await page.locator('.sync-host-title').innerText(), /최신/);
    assert.equal(await page.locator('.sync-file').count(), 0);
    assert.deepEqual(await tools.evaluateAll(items => items.map(item => item.dataset.tone)), ['ok', 'warn']);
    const iconColours = await page.locator('.sync-tool .sync-state-icon').evaluateAll(icons => icons.map(icon => getComputedStyle(icon).color));
    assert.notEqual(iconColours[0], iconColours[1], 'up to date and update needed differ in icon colour');
    assert.equal(await page.locator('[data-sync-summary]').innerText(), '스킬 · claude 업데이트 필요');
    assert.equal(fs.readFileSync(copy, 'utf8'), fs.readFileSync(skill, 'utf8'));
    await page.setViewportSize({ width: 1000, height: 850 });
    await page.screenshot({ path: path.join(evidence, 'document-sync-recovered.png') });
    await page.locator('[data-sync-status]').click();
    await answerStatus();
    await send({ type: 'control.docs.open', source: 'project', path: 'docs/skills/info-sync/SKILL.md' });
    const read = await last('docs.read.request');
    await send({ type: 'docs.read', requestId: read.requestId, source: read.source, path: read.path, text: '# Base\n\n' + '읽던 문서 내용\n\n'.repeat(100) });
    fs.writeFileSync(skill, '# Updated\n');
    await send({ type: 'docs.changed' }); await answerStatus();
    assert.equal(await page.locator('[data-sync-status]').innerText(), '업데이트 필요');
    // An update alone needs only the toolbar's Sync button; the details offer no reconcile.
    await chip.click(); assert.equal(await page.locator('.sync-head').count(), 1);
    assert.equal(await page.locator('[data-sync-reconcile]').count(), 0);
    assert.equal(await page.locator('[data-sync-resolve]').count(), 0);
    assert.equal(await page.locator('[data-sync-detail-run]').innerText(), '동기화', 'the details offer the update itself');
    assert.equal(await page.locator('[data-sync-detail-run]').isEnabled(), true);
    await page.locator('[data-sync-back]').click(); await settleStatus();
    await send({ type: 'control.docs.open', source: 'project', path: 'docs/skills/info-sync/SKILL.md' });
    const reread = await last('docs.read.request');
    await send({ type: 'docs.read', requestId: reread.requestId, source: reread.source, path: reread.path, text: '# Base\n\n' + '읽던 문서 내용\n\n'.repeat(100) });
    await page.locator('.docs-view').evaluate(view => { view.scrollTop = view.scrollHeight; });
    assert.equal(await page.locator('[data-sync-run]').isVisible(), true, 'header remains visible while reading');
    await page.locator('[data-sync-run]').click();
    assert.equal(await answerSync(), undefined);
    assert.equal(fs.readFileSync(copy, 'utf8'), '# Updated\n');
    assert.equal(await page.locator('[data-sync-status]').innerText(), '최신');
    assert.equal(await page.locator('[data-experience-mode]').inputValue(), 'documents');
    await send({ type: 'experience.result', requestId: staleStatus.message.requestId, action: 'sync-status', data: staleStatus.data });
    assert.equal(await page.locator('[data-sync-status]').innerText(), '최신', 'old status cannot replace the completed sync');
    await page.screenshot({ path: path.join(evidence, 'document-sync-header-reading.png') });
    await page.setViewportSize({ width: 420, height: 850 });
    assert.equal(await page.locator('[data-sync-run]').isVisible(), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: path.join(evidence, 'document-sync-header-narrow.png') });
    // With every tool up to date the summary is one line with the last sync time.
    fs.rmSync(path.join(binding.projectRoot, '.claude'), { recursive: true });
    await page.setViewportSize({ width: 1000, height: 850 });
    await page.locator('.docs-toolbar button[aria-label="새로고침"]').click(); await settleStatus();
    await chip.click();
    assert.match(await page.locator('[data-sync-summary]').innerText(), /^스킬 · codex 최신 · 마지막 동기화 \d{2}\/\d{2} \d{2}:\d{2}$/);
    assert.equal(await page.locator('.sync-sentence').innerText(), '정본 스킬과 같습니다.');
    assert.equal(await page.locator('[data-sync-detail-run]').count(), 0);
    await page.screenshot({ path: path.join(evidence, 'skill-sync-current.png') });
    await page.locator('[data-sync-back]').click(); await settleStatus();
    // Opening a canonical document from elsewhere leaves the experience mode coherently.
    await send({ type: 'control.docs.open', source: 'project', path: 'docs/refined/example/SKILL.md' });
    assert.equal(await page.locator('[data-experience-mode]').inputValue(), 'documents');
    // Same actual chat module as production; no execution is sent by staging alone.
    await page.goto(new URL('/?lang=ko', page.url()).href);
    await page.setViewportSize({ width: 900, height: 850 });
    const capability = { model: true, reasoning: true, fast: true, goal: true, documentContext: true, taskModes: ['direct'] };
    await send({ type: 'host.initialize', panelId: 'evidence-fixture', role: 'main', runtimeAvailable: true,
      botsEnabled: false, capabilities: { submit: capability, send: capability } });
    await send({ type: 'composer.evidence', title: selection.title, documentContext: selection.documentContext });
    assert.equal(await last('chat.send'), undefined);
    await page.locator('#prompt').fill('선택한 근거를 참고해 주세요');
    await page.screenshot({ path: path.join(evidence, 'experience-composer.png') });
    await page.locator('#send-button').click();
    const submitted = await last('chat.send');
    assert.deepEqual(submitted.execution.documentContext, selection.documentContext);
    assert.equal(await page.locator('.composer-evidence-entry').count(), 0);
    await send({ type: 'chat.removed', id: submitted.id, removed: true, restore: true });
    assert.equal(await page.locator('.composer-evidence-entry').count(), 1);
    await page.locator('.composer-evidence-entry button').click();
    await page.locator('#send-button').click();
    assert.equal((await last('chat.send')).execution.documentContext, undefined, 'restored selection can be removed');
    await page.locator('#prompt').fill('새 메시지'); await page.locator('#send-button').click();
    assert.equal((await last('chat.send')).execution.documentContext, undefined, 'selection does not leak to another message');
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
};

// The skill-sync details with this project's real status, read-only: the CLI only diagnoses and the host is a fixture.
exports.renderRealSkillSync = async function (page) {
  const project = path.resolve(__dirname, '../../..'), plugin = path.join(project, 'plugin');
  const evidence = require('../support/artifact-output.cjs').artifactDirectory('skill-sync-real', process.env.AF_BROWSER_EVIDENCE_DIR);
  const environment = { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: path.join(plugin, 'runtime') + ':' + path.join(plugin, 'scripts') };
  const data = withSyncTimes(project, JSON.parse(execFileSync('python3', [path.join(plugin, 'scripts/experience.py'), 'sync-status',
    '--project-root', project, '--input-json', '{}'], { env: environment, encoding: 'utf8' })));
  const send = message => page.evaluate(item => window.dispatchEvent(new MessageEvent('message', { data: item })), message);
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await page.setViewportSize({ width: 1000, height: 850 });
  await send({ type: 'control.center.project', view: 'docs' });
  const status = await page.evaluate(() => window.sentMessages.filter(item => item.type === 'experience.request' && item.action === 'sync-status').at(-1));
  // While the status is read, the chip shows the shared spinner (unit E10).
  await page.locator('.docs-sync-tools').screenshot({ path: path.join(evidence, 'skill-sync-real-checking.png') });
  await send({ type: 'experience.result', requestId: status.requestId, action: 'sync-status', data });
  await page.locator('.docs-sync-tools').screenshot({ path: path.join(evidence, 'skill-sync-real-tools.png') });
  await page.locator('[data-sync-status]').click();
  const summary = await page.locator('[data-sync-summary]').innerText();
  console.log('Real skill-sync summary: ' + summary);
  assert.match(summary, /^스킬 · /);
  assert.doesNotMatch(await page.locator('.control-docs').innerText(), /[0-9a-f]{64}/);
  assert.equal(await page.locator('.docs-list [role="option"]').count(), data.hosts.length);
  await page.screenshot({ path: path.join(evidence, 'skill-sync-real.png') });
  await page.locator('.docs-list [role="option"][aria-selected="true"]').focus();
  await page.keyboard.press('ArrowDown');
  await page.locator('[data-sync-more] summary').click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(evidence, 'skill-sync-real-details.png') });
};
