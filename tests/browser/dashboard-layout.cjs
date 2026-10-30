const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openControlView } = require('./control-view.cjs');

exports.checkDashboardLayout = async function (page) {
  const directory = process.env.AF_BROWSER_EVIDENCE_DIR;
  assert.ok(directory, 'Layout audit needs an explicit evidence directory');
  const now = Date.now(), at = days => new Date(now - days * 86400000).toISOString();
  const runs = ['codex', 'claude', 'antigravity'].map((provider, index) => ({ agentId: 'layout-' + index, runId: 'run-' + index, role: 'main', title: 'Dashboard layout sample ' + index,
    at: at(index), status: 'completed', measurement: { provider, model: 'sample-' + index, tokens: { inputTokens: 123456 + index * 100, outputTokens: 1234, cachedInputTokens: 12000 }, partial: { inputTokens: false, outputTokens: false, cachedInputTokens: false } } }));
  const analysis = runs.map((run, index) => ({ agentId: run.agentId, runId: run.runId, resourceState: 'observed', questionState: 'observed',
    resources: [{ kind: 'skill', name: 'design-main-chat', action: 'read', count: 1 }, { kind: 'document', name: 'docs/design/dashboard.md', action: 'read', count: 1 }],
    question: { id: 'message-' + index, category: ['research', 'implementation', 'unclassified'][index] } }));
  const accounts = ['codex', 'claude', 'antigravity'].map(provider => ({ provider, status: 'ok', source: 'fixture', checkedAt: at(0),
    windows: (provider === 'antigravity' ? ['gemini', '3p', 'gemini-argon-wtu'] : [provider]).flatMap(group => [300, 10080].map(durationMinutes => ({ id: provider === 'claude' ? durationMinutes === 300 ? 'five_hour' : 'seven_day' : provider === 'codex' ? group + '/' + durationMinutes : group + (durationMinutes === 300 ? '-5h' : '-weekly'), label: group, durationMinutes, usedPercent: 20, resetsAt: now / 1000 + 7200 }))),
    history: { scope: provider === 'codex' ? 'account' : 'local', daily: [0, 1, 2].map(day => ({ date: at(day).slice(0, 10), tokens: 123456789 })) } }));
  const emit = value => page.evaluate(value => new Promise(resolve => { window.postMessage(value, '*'); requestAnimationFrame(() => requestAnimationFrame(resolve)); }), value);
  const latest = type => page.evaluate(type => window.sentMessages.filter(value => value.type === type).at(-1)?.requestId, type);
  const usage = async (extra = {}) => emit({ type: 'usage.report', requestId: await latest('usage.request'), runs, analysis, issues: [], ...extra });
  const quota = async (values = accounts, refreshing = false) => emit({ type: 'usage.account.report', requestId: await latest('usage.account.request'), accounts: values, refreshing });
  const ready = async () => { await usage(); await quota(); };
  const selectors = {
    overview: ['.dashboard-account-header', '.dashboard-account-table', '.dashboard-today'],
    project: ['.dashboard-filters', '.dashboard-stats', '.dashboard-composition', '.dashboard-chart', '.dashboard-breakdown'],
    providers: ['.dashboard-account-history .dashboard-section-header', '.dashboard-account-total', '.dashboard-history-scope'],
    resources: ['.dashboard-analysis-header', '.dashboard-analysis-metrics', '.dashboard-analysis-rankings', '.dashboard-analysis-trend'],
    questions: ['.dashboard-analysis-header', '.dashboard-analysis-metrics', '.dashboard-question-distribution']
  };
  const observations = [], shifts = [];
  async function capture(screen, state, width, baseline, compare = true) {
    const panel = '#dashboard-panel-' + (['project', 'providers'].includes(screen) ? 'tokens' : screen);
    await page.locator('.dashboard-content').evaluate(node => { node.scrollTop = 0; });
    const geometry = await page.evaluate(({ panel, selectors }) => {
      const box = node => { if (!node || !node.getClientRects().length) return null; const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
      return Object.fromEntries([['toolbar', box(document.querySelector('.dashboard-toolbar'))], ...selectors.map(selector => [selector, box(document.querySelector(panel).querySelector(selector))])]);
    }, { panel, selectors: selectors[screen] });
    const prefix = `${width}-${screen}-${state}`;
    await page.screenshot({ path: path.join(directory, prefix + '.png') });
    const scrolling = await page.locator('.dashboard-content').evaluate(node => ({ height: node.clientHeight, total: node.scrollHeight, overflowX: node.scrollWidth > node.clientWidth + 1 }));
    if (scrolling.total > scrolling.height + 1) {
      for (let offset = scrolling.height - 40, index = 1; offset < scrolling.total; offset += scrolling.height - 40, index++) {
        await page.locator('.dashboard-content').evaluate((node, offset) => { node.scrollTop = offset; }, offset);
        await page.screenshot({ path: path.join(directory, prefix + '-scroll-' + index + '.png') });
        if (offset + scrolling.height >= scrolling.total) break;
      }
      await page.locator('.dashboard-content').evaluate(node => { node.scrollTop = 0; });
    }
    if (scrolling.overflowX) shifts.push({ screen, state, width, selector: 'content', reason: 'horizontal overflow' });
    if (baseline && compare) for (const [selector, rect] of Object.entries(baseline)) {
      if (JSON.stringify(rect) !== JSON.stringify(geometry[selector])) shifts.push({ screen, state, width, selector, before: rect, after: geometry[selector] });
    }
    observations.push({ screen, state, width, geometry, scrolling, capture: prefix + '.png' });
    fs.writeFileSync(path.join(directory, 'layout-audit.json'), JSON.stringify({ observations, shifts }, null, 2));
    return geometry;
  }
  await page.clock.install();
  for (const width of [900, 360]) for (const screen of Object.keys(selectors)) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto(new URL('/center?lang=ko', page.url()).href);
    await page.evaluate(() => { sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ controlView: 'dashboard', dashboard: { period: 'month' } })); });
    await page.reload(); await openControlView(page, 'dashboard');
    await page.locator(`[data-dashboard-tab="${['project', 'providers'].includes(screen) ? 'tokens' : screen}"]`).click();
    if (['project', 'providers'].includes(screen)) await page.locator(`[data-token-scope="${screen}"]`).click();
    const initial = await capture(screen, 'initial-loading', width);
    await page.clock.fastForward(30001); await page.clock.resume();
    await capture(screen, 'initial-timeout', width, initial);
    await ready();
    const baseline = await capture(screen, 'ready', width);
    await page.locator('.dashboard-refresh').click();
    await usage(); await quota(accounts.map(({ history, ...value }) => ({ ...value, checkedAt: at(1) })), true);
    await capture(screen, 'refreshing', width, baseline);
    await ready(); await page.locator('.dashboard-refresh').click();
    await usage({ error: 'Temporary source failure' });
    await quota(accounts.map(value => ({ ...value, status: 'error', issue: 'fetch-failed', succeededAt: at(0) })));
    await capture(screen, 'error', width, baseline);
    await ready(); await usage({ issues: [{ source: 'events.jsonl', status: 'missing', agentId: runs[0].agentId, runId: runs[0].runId }] });
    await capture(screen, 'source-warning', width, baseline);
    await ready();
    await usage({ runs: runs.map(run => ({ ...run, measurement: { ...run.measurement, partial: { inputTokens: true, outputTokens: true, cachedInputTokens: true } } })), analysis: analysis.map(row => ({ ...row, resourceState: 'partial' })) });
    await quota(accounts.map(value => ({ ...value, history: { ...value.history, partial: true } })));
    await capture(screen, 'partial', width, baseline);
    await ready();
    await usage({ runs: runs.map(run => ({ ...run, measurement: { ...run.measurement, tokens: { inputTokens: null, outputTokens: null, cachedInputTokens: null } } })) });
    await quota(accounts.map(value => ({ ...value, history: { scope: value.history.scope, daily: [], issue: 'unavailable' } })));
    await capture(screen, 'missing-measurements', width, baseline);
    await ready(); await page.locator('.dashboard-refresh').click();
    await page.clock.fastForward(30001); await page.clock.resume();
    await capture(screen, 'timeout', width, baseline);
    await ready(); await capture(screen, 'recovered', width, baseline);
    await usage({ runs: [], analysis: [] }); await quota([]);
    await capture(screen, 'empty', width, baseline, false);
  }
  console.log(`Dashboard layout audit: ${observations.length} states captured; ${shifts.length} geometry differences`);
  if (process.env.AF_DASHBOARD_LAYOUT_AUDIT !== 'record') assert.deepEqual(shifts, [], 'Transient dashboard states must preserve existing section geometry; see layout-audit.json');
};
