const assert = require('node:assert/strict');
const path = require('node:path');

// Component gallery (refactoring unit E12): every common component drawn on one screen with the chat's own stylesheets,
// measured against the tokens in static/css/base/theme.css, then the single chat's converted displays measured the same way.
async function checkComponentGallery(page) {
  await page.goto(new URL('/?lang=ko', page.url()).href);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const measured = await page.evaluate(() => {
    const c = window.AgentFactoryComponents;
    const gallery = document.createElement('section');
    gallery.id = 'component-gallery';
    gallery.style.cssText = 'position:fixed;inset:0;z-index:99999;padding:16px;display:grid;gap:12px;align-content:start;background:var(--af-chat-background);overflow:auto';
    const row = (name, ...items) => { const line = document.createElement('div'); line.dataset.row = name; line.style.cssText = 'display:flex;gap:12px;align-items:center;flex-wrap:wrap'; line.append(...items); gallery.append(line); return line; };
    const tones = ['neutral', 'active', 'success', 'attention', 'error'];
    row('dots', ...tones.map(tone => c.statusDot({ tone })));
    row('spinners', c.spinner(), c.spinner({ size: 'large' }));
    row('lines', c.statusLine({ icon: c.spinner(), label: '상태 확인 중', meta: '0초' }), c.statusLine({ icon: c.statusDot({ status: 'running' }), label: '실행 중' }),
      c.statusLine({ icon: null, label: '아이콘 없음' }));
    row('buttons', c.button({ label: '기본' }), c.button({ label: '주요', variant: 'primary' }), c.button({ label: '조용한', variant: 'ghost', size: 'small' }),
      c.button({ label: '작은', size: 'small' }), c.iconButton({ icon: '×', ariaLabel: '닫기' }));
    row('badges', c.badge('질문 1/3'), ...tones.map(tone => c.badge(tone, { tone })));
    row('states', window.AgentFactoryLoading.indicator('불러오는 중'), c.emptyState('아직 기록이 없습니다'), window.AgentFactoryLoading.skeleton('목록', 2));
    document.body.append(gallery);
    const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const box = element => element.getBoundingClientRect();
    const lineGap = line => box(line.querySelector('.af-status-line-label')).left - box(line.querySelector('.af-status-line-icon')).right;
    const lines = [...gallery.querySelectorAll('[data-row="lines"] .af-status-line')];
    const dots = [...gallery.querySelectorAll('[data-row="dots"] .af-status-dot')];
    const [spinner, large] = gallery.querySelectorAll('[data-row="spinners"] .af-spinner');
    const buttons = [...gallery.querySelectorAll('[data-row="buttons"] button')];
    const loading = gallery.querySelector('.af-loading');
    return {
      tokens: { icon: css('--af-status-icon-size'), gap: css('--af-status-gap'), dot: css('--af-status-dot-size'), large: css('--af-spinner-size-large'),
        small: css('--af-button-height-small'), iconButton: css('--af-icon-button-size'), badge: css('--af-badge-height') },
      // Layout sizes: the pulse scales the dot with a transform, which a bounding box would include.
      dots: dots.map(dot => ({ width: dot.offsetWidth, color: getComputedStyle(dot).backgroundColor, animation: getComputedStyle(dot).animationName })),
      spinner: { width: spinner.offsetWidth, height: spinner.offsetHeight, animation: getComputedStyle(spinner).animationName, duration: getComputedStyle(spinner).animationDuration },
      large: large.offsetWidth,
      lineGaps: lines.slice(0, 2).map(lineGap), iconBoxes: lines.slice(0, 2).map(line => box(line.querySelector('.af-status-line-icon')).width),
      hiddenIconLabelLeft: box(lines[2].querySelector('.af-status-line-label')).left - box(lines[2]).left,
      metaGap: box(lines[0].querySelector('.af-status-line-meta')).left - box(lines[0].querySelector('.af-status-line-label')).right,
      buttons: buttons.map(button => ({ text: button.textContent, height: box(button).height, width: box(button).width, background: getComputedStyle(button).backgroundColor })),
      badges: [...gallery.querySelectorAll('.af-badge')].map(badge => box(badge).height),
      loading: { dot: loading.querySelector('.af-status-dot')?.dataset.tone, gap: loading.querySelector('.af-loading-text').offsetLeft - loading.querySelector('.af-status-dot').offsetLeft - loading.querySelector('.af-status-dot').offsetWidth },
      empty: getComputedStyle(gallery.querySelector('.af-empty')).color
    };
  });
  const px = value => Number.parseFloat(value);
  const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 0.5, `${label}: ${actual} vs ${expected} ${JSON.stringify(measured)}`);
  assert.deepEqual(measured.tokens, { icon: '12px', gap: '8px', dot: '6px', large: '24px', small: '24px', iconButton: '24px', badge: '18px' });
  for (const dot of measured.dots) close(dot.width, px(measured.tokens.dot), 'status dot size');
  assert.equal(new Set(measured.dots.map(dot => dot.color)).size, 5, 'each tone has its own colour');
  assert.deepEqual(measured.dots.map(dot => dot.animation), ['none', 'af-status-pulse', 'none', 'none', 'none'], 'only the active dot pulses');
  close(measured.spinner.width, px(measured.tokens.icon), 'spinner width');
  close(measured.spinner.height, px(measured.tokens.icon), 'spinner height');
  assert.equal(measured.spinner.animation, 'af-spin');
  assert.equal(measured.spinner.duration, '1s');
  close(measured.large, px(measured.tokens.large), 'large spinner');
  for (const gap of measured.lineGaps) close(gap, px(measured.tokens.gap), 'icon to label gap');
  for (const width of measured.iconBoxes) close(width, px(measured.tokens.icon), 'status icon box');
  close(measured.hiddenIconLabelLeft, 0, 'an empty icon box takes no room');
  close(measured.metaGap, 4, 'label to meta gap');
  for (const button of measured.buttons.filter(button => ['조용한', '작은'].includes(button.text))) close(button.height, px(measured.tokens.small), `${button.text} button height`);
  const icon = measured.buttons.at(-1);
  close(icon.width, px(measured.tokens.iconButton), 'icon button width');
  close(icon.height, px(measured.tokens.iconButton), 'icon button height');
  assert.equal(measured.buttons.find(button => button.text === '조용한').background, 'rgba(0, 0, 0, 0)', 'a ghost button has no surface');
  assert.notEqual(measured.buttons.find(button => button.text === '주요').background, measured.buttons.find(button => button.text === '기본').background);
  for (const height of measured.badges) close(height, px(measured.tokens.badge), 'badge height');
  assert.equal(measured.loading.dot, 'active', 'the loading indicator uses the status dot');
  close(measured.loading.gap, px(measured.tokens.gap), 'loading dot to text gap');
  if (process.env.AF_BROWSER_EVIDENCE_DIR) await page.locator('#component-gallery').screenshot({ path: path.join(process.env.AF_BROWSER_EVIDENCE_DIR, 'component-gallery.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const stilled = await page.evaluate(() => [...document.querySelectorAll('#component-gallery :is(.af-spinner, .af-status-dot[data-pulse])')]
    .map(element => getComputedStyle(element).animationName));
  assert.ok(stilled.length >= 4 && stilled.every(name => name === 'none'), 'reduced motion stops spinners and pulses ' + JSON.stringify(stilled));
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // The single chat's converted displays: a waiting message's state line and actions, a running activity row,
  // context compaction and the composer's status line use the components and the same gap.
  const pendingRequests = [{ id: 'gallery-0', text: '남은 리팩토링 진행하세요', attachments: [], execution: { taskMode: 'direct', businessMode: 'normal', model: 'test-model', fast: false } }];
  await page.evaluate(fixture => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(fixture)), { timeline: [], pendingRequests });
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  const capability = { model: true, reasoning: true, fast: true, workIsolation: true, taskModes: ['direct'] };
  await post({ type: 'host.initialize', panelId: 'gallery', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, capabilities: { submit: capability, send: capability } });
  await post({ type: 'run.state', running: true });
  await post({ type: 'run.observed', status: 'running' });
  await post({ type: 'run.activity', id: 'gallery-read', category: 'command', phase: 'started', text: 'sed -n 1,200p tests/unit/characterization-single-chat.test.mjs' });
  await post({ type: 'run.activity', id: 'gallery-compaction', category: 'tool', phase: 'started', title: '컨텍스트 압축', text: '컨텍스트 압축 중' });
  await page.waitForSelector('.message-pending .pending-request-feedback .af-spinner');
  // The host holds it: it can be edited, sent now (2026-12-08 interview answer 3) or withdrawn with the small common buttons.
  await post({ type: 'chat.pending', id: 'gallery-0' });
  await page.waitForSelector('.message-pending .pending-queue-actions button');
  await page.waitForSelector('[data-id="gallery-read"] .act-mark .af-spinner');
  const chat = await page.evaluate(() => {
    const box = element => element.getBoundingClientRect();
    const pending = document.querySelector('.message-pending .pending-request-feedback');
    const spinner = pending.querySelector('.af-spinner');
    const actions = [...document.querySelectorAll('.message-pending .pending-queue-actions button')];
    const mark = document.querySelector('[data-id="gallery-read"] .act-mark .af-spinner');
    const compaction = document.querySelector('[data-id="gallery-compaction"] .compaction-indicator .af-spinner');
    const icon = document.querySelector('#agent-progress .run-status-pulse'), label = document.querySelector('#run-status-label');
        // Layout boxes: a turning spinner's bounding box grows with its rotation.
    return { pendingGap: box(pending.querySelector('.af-status-line-label')).left - box(pending.querySelector('.af-status-line-icon')).right, pendingSpinner: spinner.offsetWidth,
      actions: actions.map(button => ({ classes: button.className, height: box(button).height })),
      mark: { width: mark.offsetWidth, animation: getComputedStyle(mark).animationName },
      compaction: compaction ? compaction.offsetWidth : null,
      composerGap: box(label).left - box(icon).right, composerIcon: box(icon).width };
  });
  close(chat.pendingGap, 8, 'waiting message spinner to label');
  close(chat.pendingSpinner, 12, 'waiting message spinner');
  assert.equal(chat.actions.length, 3, 'edit, send now and withdraw');
  for (const action of chat.actions) {
    assert.equal(action.classes, 'af-button af-button--small');
    close(action.height, 24, 'waiting message action height');
  }
  close(chat.mark.width, 12, 'running activity spinner');
  assert.equal(chat.mark.animation, 'af-spin');
  close(chat.compaction, 12, 'compaction spinner');
  close(chat.composerGap, 8, 'composer status icon to label');
  close(chat.composerIcon, 12, 'composer single glyph box');
  console.log('Component gallery: ' + JSON.stringify({ tokens: measured.tokens, chat }));
}

module.exports = { checkComponentGallery };
