const assert = require('node:assert/strict');
const fs = require('node:fs');

// Claude Code permission modes, approval cards and plan review in the single chat (design-main-chat 26). Each provider's
// support comes from capability `permissions`; what it lacks is disabled with a ? reason, never hidden.
const FULL = { modes: ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'], prompts: true, alwaysAllow: true, planReview: true, reasons: {} };
const PRINT_ONLY = { modes: ['acceptEdits', 'plan', 'auto', 'bypassPermissions'], prompts: false, alwaysAllow: false, planReview: true,
  reasons: { default: 'Antigravity print mode cannot return a tool approval.' } };

async function checkPermissionModes(page) {
  const emit = async value => {
    await page.evaluate(value => window.postMessage(value, '*'), value);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ uiLanguage: 'ko', botVisible: false })));
  await page.reload();
  const capability = { model: true, reasoning: false, fast: false, goal: false, taskModes: ['direct'] };
  await page.setViewportSize({ width: 760, height: 820 });
  await emit({ type: 'host.initialize', panelId: 'perm', agentId: 'main-perm', conversationId: 'perm', role: 'main', runtimeAvailable: true,
    capabilities: { submit: capability, send: capability, permissions: FULL } });
  await emit({ type: 'session.bound', agentId: 'main-perm', conversationId: 'perm', reset: true });
  await emit({ type: 'permission.updated', mode: 'default' });

  // The mode sits in the composer; Shift+Tab in the prompt cycles it in Claude Code's order.
  const control = page.locator('#permission-mode-control');
  await control.waitFor({ state: 'visible' });
  const label = page.locator('#permission-mode-label');
  assert.equal(await label.textContent(), '매번 묻기');
  const prompt = page.locator('#prompt');
  await prompt.focus();
  const order = [];
  for (let index = 0; index < 5; index++) {
    await prompt.press('Shift+Tab');
    order.push(await label.textContent());
  }
  assert.deepEqual(order, ['편집 자동 허용', '계획', '전체 허용', '자동', '매번 묻기']);
  assert.deepEqual((await sent('permission.mode.select')).map(message => message.mode), ['acceptEdits', 'plan', 'bypassPermissions', 'auto', 'default']);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'prompt', 'Shift+Tab switches the mode instead of moving focus');

  // The menu lists every mode with a ? tip; the chosen one is checked.
  await page.locator('#permission-mode-button').click();
  const menu = page.locator('#permission-mode-menu');
  await menu.waitFor({ state: 'visible' });
  assert.equal(await menu.locator('[role="menuitemradio"]').count(), 5);
  assert.equal(await menu.locator('[role="menuitemradio"]:disabled').count(), 0);
  assert.equal(await menu.locator('.af-help-tip').count(), 5);
  await menu.locator('[data-mode="plan"]').click();
  assert.equal(await menu.isHidden(), true);
  assert.equal(await label.textContent(), '계획');

  // A message carries the mode it was sent in.
  await prompt.fill('리팩토링 계획을 세워 주세요');
  await prompt.press('Enter');
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'chat.send'));
  assert.equal((await sent('chat.send')).at(-1).execution.permissionMode, 'plan');

  // A tool approval card: allow / deny / always; a decision locks the card and stays in the chat.
  const request = (id, extra) => ({ id, kind: 'tool', category: 'command', tool: 'Bash', command: 'npm test', choices: ['allow', 'deny', 'always'],
    disabled: {}, agentId: 'main-perm', runId: 'run-perm', provider: 'claude', ...extra });
  await emit({ type: 'permission.event', runId: 'run-perm', event: { kind: 'request', request: request('perm-tool1') } });
  const card = page.locator('.permission-card').last();
  await card.waitFor();
  assert.equal(await card.locator('.permission-card-title strong').textContent(), '이 명령을 실행할까요?');
  assert.equal(await card.locator('.permission-card-target').textContent(), 'npm test');
  assert.deepEqual(await card.locator('.permission-card-actions button').allTextContents(), ['허용', '거부', '이번 세션 동안 항상 허용']);
  await card.getByRole('button', { name: '거부' }).click();
  const answer = (await sent('permission.respond')).at(-1);
  assert.deepEqual(answer, { type: 'permission.respond', agentId: 'main-perm', runId: 'run-perm', requestId: 'perm-tool1', decision: 'deny' });
  assert.equal(await card.locator('.permission-card-actions button:disabled').count(), 3, 'buttons lock while the decision is on its way');
  await emit({ type: 'permission.event', runId: 'run-perm', event: { kind: 'resolved', id: 'perm-tool1', decision: 'deny', source: 'user' } });
  assert.equal(await card.locator('.permission-card-actions').count(), 0);
  assert.match(await card.locator('.permission-card-decision').textContent(), /결정:\s*거부함/);

  // An edit with its diff; "always" is answered once.
  await emit({ type: 'permission.event', runId: 'run-perm', event: { kind: 'request', request: request('perm-edit1', { category: 'edit', tool: 'Edit', command: undefined,
    path: 'src/app.ts', diff: '- const a = 1;\n+ const a = 2;' }) } });
  const edit = page.locator('.permission-card').last();
  assert.equal(await edit.locator('.permission-card-title strong').textContent(), '파일 편집을 허용할까요?');
  assert.match(await edit.locator('.permission-card-diff').textContent(), /\+ const a = 2;/);
  await edit.getByRole('button', { name: '이번 세션 동안 항상 허용' }).click();
  await edit.getByRole('button', { name: '허용', exact: true }).click({ force: true }).catch(() => {});
  assert.deepEqual((await sent('permission.respond')).filter(message => message.requestId === 'perm-edit1').map(message => message.decision), ['always']);
  await emit({ type: 'permission.event', runId: 'run-perm', event: { kind: 'mode', mode: 'acceptEdits' } });
  assert.equal(await label.textContent(), '편집 자동 허용', 'the provider switched the mode with the session rule');

  // The plan card renders the plan as Markdown and offers Claude Code's three choices; feedback goes with Keep planning.
  const plan = { id: 'perm-plan1', kind: 'plan', category: 'plan', tool: 'ExitPlanMode', plan: '## 계획\n\n1. 모듈 분리\n2. 검사 추가',
    choices: ['acceptEdits', 'default', 'keepPlanning'], disabled: {}, agentId: 'main-perm', runId: 'run-perm', provider: 'claude' };
  await emit({ type: 'permission.event', runId: 'run-perm', event: { kind: 'request', request: plan } });
  const planCard = page.locator('.permission-card[data-kind="plan"]').last();
  await planCard.waitFor();
  assert.equal(await planCard.locator('.permission-card-plan h2').textContent(), '계획');
  assert.deepEqual(await planCard.locator('.permission-card-actions button').allTextContents(), ['편집 자동 허용으로 진행', '하나씩 승인하며 진행', '계속 계획']);
  if (process.env.AF_PERMISSION_SHOT) await page.screenshot({ path: process.env.AF_PERMISSION_SHOT });
  await planCard.locator('.permission-card-feedback').fill('검사를 먼저 추가해 주세요');
  await planCard.getByRole('button', { name: '계속 계획' }).click();
  assert.deepEqual((await sent('permission.respond')).at(-1), { type: 'permission.respond', agentId: 'main-perm', runId: 'run-perm', requestId: 'perm-plan1',
    decision: 'keepPlanning', message: '검사를 먼저 추가해 주세요' });
  await emit({ type: 'permission.event', runId: 'run-perm', event: { kind: 'resolved', id: 'perm-plan1', decision: 'keepPlanning', source: 'user', message: '검사를 먼저 추가해 주세요' } });
  assert.match(await planCard.locator('.permission-card-decision').textContent(), /계속 계획함 — 검사를 먼저 추가해 주세요/);
  assert.equal(await planCard.locator('.permission-card-plan h2').count(), 1, 'the plan stays in the chat after the decision');

  // A run that ends while a card is open closes it instead of leaving dead buttons.
  await emit({ type: 'permission.event', runId: 'run-perm', event: { kind: 'request', request: request('perm-open1', { command: 'make deploy' }) } });
  await emit({ type: 'run.state', running: false });
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)));
  const orphan = page.locator('.permission-card', { hasText: 'make deploy' });
  assert.equal(await orphan.locator('.permission-card-actions').count(), 0);
  assert.match(await orphan.locator('.permission-card-decision').textContent(), /닫힘/);

  // A helper's request arrives with its run in the agent list and is answered to the helper's run.
  await emit({ type: 'agents.list', agents: [{ agentId: 'work-helper-1', role: 'work', status: 'running', runId: 'run-helper', title: '보조자 1',
    pendingPermissions: [request('perm-help1', { agentId: 'work-helper-1', runId: 'run-helper', command: 'git status' })] }] });
  const helperCard = page.locator('.permission-card', { hasText: 'git status' });
  await helperCard.waitFor();
  assert.equal(await helperCard.locator('.permission-card-agent').textContent(), '보조자 1');
  await helperCard.getByRole('button', { name: '허용', exact: true }).click();
  assert.deepEqual((await sent('permission.respond')).at(-1), { type: 'permission.respond', agentId: 'work-helper-1', runId: 'run-helper', requestId: 'perm-help1', decision: 'allow' });
  await emit({ type: 'agents.list', agents: [{ agentId: 'work-helper-1', role: 'work', status: 'running', runId: 'run-helper', title: '보조자 1', pendingPermissions: [] }] });
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)));
  assert.match(await helperCard.locator('.permission-card-decision').textContent(), /허용함/);

  // A provider without per-tool prompts: "ask" is disabled with its reason, skipped by Shift+Tab, and "always" is disabled.
  await emit({ type: 'capabilities.updated', capabilities: { submit: capability, send: capability, permissions: PRINT_ONLY } });
  await emit({ type: 'permission.updated', mode: 'default' });
  assert.equal(await label.textContent(), '편집 자동 허용', 'an unsupported mode falls back to the first supported one');
  await page.locator('#permission-mode-button').click();
  const ask = menu.locator('[data-mode="default"]');
  assert.equal(await ask.isDisabled(), true);
  const reason = await ask.locator('xpath=..').locator('.af-help-tip-bubble').textContent();
  assert.match(reason, /도구 승인을 채팅으로 돌려받을 수 없어/);
  await page.keyboard.press('Escape');
  await prompt.focus();
  const cycled = [];
  for (let index = 0; index < 4; index++) { await prompt.press('Shift+Tab'); cycled.push(await label.textContent()); }
  assert.deepEqual(cycled, ['계획', '전체 허용', '자동', '편집 자동 허용']);
  await emit({ type: 'permission.event', runId: 'run-perm', event: { kind: 'request', request: { ...plan, id: 'perm-plan2', provider: 'antigravity',
    disabled: { default: 'Antigravity print mode cannot ask per edit.' } } } });
  const agyPlan = page.locator('.permission-card[data-kind="plan"]').last();
  assert.equal(await agyPlan.getByRole('button', { name: '하나씩 승인하며 진행' }).isDisabled(), true);
  assert.equal(await agyPlan.locator('.permission-card-actions .af-help-tip').count(), 1);

  // Performer windows and older runtimes without the capability show no mode control.
  await emit({ type: 'capabilities.updated', capabilities: { submit: capability, send: capability } });
  assert.equal(await control.isHidden(), true);
  if (process.env.AF_PERMISSION_STATE) fs.writeFileSync(process.env.AF_PERMISSION_STATE, JSON.stringify(await sent('permission.respond')));
}

module.exports = { checkPermissionModes };
