const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Composer alignment at the attached width (795px) and narrow panels, in the attached state: a run in progress
// with one queued message, Orchestrator on, Isolation off, Scroll on.
async function measure(page) {
  return page.evaluate(() => {
    const box = selector => { const n = document.querySelector(selector); if (!n || n.offsetParent === null) return null; const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, cy: (r.top + r.bottom) / 2, h: r.height, w: r.width }; };
    const ink = selector => { const n = document.querySelector(selector); if (!n || n.offsetParent === null) return null; const r = n.getBoundingClientRect(); return { cy: (r.top + r.bottom) / 2, left: r.left, h: r.height }; };
    const textStart = selector => { const n = document.querySelector(selector); if (!n || n.offsetParent === null) return null; const range = document.createRange(); range.selectNodeContents(n); const r = range.getBoundingClientRect(); return { left: r.left, cy: (r.top + r.bottom) / 2 }; };
    const prompt = document.getElementById('prompt');
    const style = getComputedStyle(prompt);
    const composer = box('.composer');
    return {
      composer, region: box('.composer-region'),
      promptTextLeft: prompt.getBoundingClientRect().left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth),
      queuePadEnd: getComputedStyle(document.getElementById('pending-queue-toggle')).paddingRight,
      statusText: textStart('#run-status-label'), statusDot: ink('.run-status-pulse'), queue: box('#pending-queue-toggle'), queueText: textStart('#pending-queue-label'),
      model: box('#model-button'), modelText: textStart('#model-label'), orchestrate: box('#orchestrate-mode-button'), isolation: box('#work-isolation-button'),
      scroll: box('#auto-scroll-button'), clear: box('#conversation-clear-button'), question: box('#question-button'),
      submission: box('#submission-button'), send: box('#send-button'), actions: box('.composer-actions'),
      // SVG elements have no offsetParent; client rects tell whether they render.
      toggles: [...document.querySelectorAll('.composer-actions-start .toggle-icon')].filter(n => n.getClientRects().length).map(n => { const r = n.getBoundingClientRect(), b = n.closest('button').getBoundingClientRect(); return (r.top + r.bottom) / 2 - (b.top + b.bottom) / 2; }),
      // Visible ink of each toolbar control: text runs and drawn glyph extents (minus each glyph's documented blank).
      ink: ['model-button', 'orchestrate-mode-button', 'work-isolation-button', 'auto-scroll-button'].map(id => {
        const n = document.getElementById(id); if (!n || !n.getClientRects().length) return null;
        const parts = [];
        const blank = { 'chevron-icon': 14 * 3.25 / 16, 'scroll-state-icon': 16 * 6 / 24, 'toggle-icon': 1 };
        for (const c of n.querySelectorAll('span, svg')) {
          if (!c.getClientRects().length || c.closest('svg') !== (c.tagName.toLowerCase() === 'svg' ? c : null) && c.tagName.toLowerCase() !== 'span') continue;
          const r = c.getBoundingClientRect(), b = blank[c.getAttribute('class')] || 0;
          parts.push({ l: r.left + b, r: r.right - b, cls: c.getAttribute('class') || c.tagName });
        }
        return { id, l: Math.min(...parts.map(p => p.l)), r: Math.max(...parts.map(p => p.r)), parts };
      }),
      labels: [...document.querySelectorAll('.composer-actions-start .toggle-control > span')].filter(n => n.offsetParent).map(n => { const r = n.getBoundingClientRect(); return (r.top + r.bottom) / 2; }),
      overflow: document.querySelector('.composer-region').scrollWidth - document.querySelector('.composer-region').clientWidth
    };
  });
}

async function setup(page) {
  const capability = { model: true, reasoning: true, fast: true, goal: true, workIsolation: true, taskModes: ['direct', 'orchestrate', 'work'] };
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  await post({ type: 'host.initialize', panelId: 'alignment', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, executionMode: 'workspace-write', capabilities: { submit: capability, send: capability }, model: 'gpt-6-astra', reasoning: 'high' });
  await page.locator('#prompt').fill('running');
  await page.locator('#send-button').click();
  const [running] = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send'));
  await post({ ...running, type: 'chat.started' });
  await post({ type: 'run.state', running: true });
  await page.locator('#prompt').fill('queued');
  await page.locator('#send-button').click();
  const queued = (await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send'))).at(-1);
  await post({ type: 'chat.pending', id: queued.id });
  await page.locator('#prompt').fill('');
  await page.evaluate(() => document.activeElement?.blur());
}

async function checkComposerAlignment(page) {
  await setup(page);
  const artifact = process.env.AF_ALIGNMENT_ARTIFACT_DIR;
  const results = {};
  for (const width of [795, 767, 600, 465, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await page.waitForTimeout(150);
    const m = await measure(page);
    results[width] = m;
    if (artifact) { fs.mkdirSync(artifact, { recursive: true }); await page.locator('.composer-region').screenshot({ path: path.join(artifact, 'composer-' + width + '.png') }); }
    if (process.env.AF_ALIGNMENT_PRINT) { console.log(width, JSON.stringify(await require(process.env.AF_ALIGNMENT_PRINT)(page))); continue; }
    const tol = 1;
    // One toolbar row: every control in a row shares one vertical centre.
    const first = [m.model, m.orchestrate, m.isolation, m.scroll, m.clear, m.question].filter(Boolean);
    const firstRow = first.filter(c => Math.abs(c.cy - m.model.cy) < 8);
    for (const c of firstRow) assert.ok(Math.abs(c.cy - m.model.cy) <= tol, width + 'px: toolbar centres differ ' + c.cy + ' vs ' + m.model.cy);
    for (const offset of m.toggles) assert.ok(Math.abs(offset) <= tol, width + 'px: switch is ' + offset + 'px off its chip centre');
    // The send group shares the centre of the toolbar's last row (the only row when nothing wraps).
    const lastRow = Math.max(...[m.model, m.orchestrate, m.isolation, m.scroll, m.clear, m.question].filter(Boolean).map(c => c.cy));
    assert.ok(Math.abs(m.send.cy - lastRow) <= tol, width + 'px: send centre ' + m.send.cy + ' vs last toolbar row ' + lastRow);
    assert.ok(Math.abs(m.submission.cy - m.send.cy) <= tol);
    // Shared left edge: prompt text and model label text start on one line. With a message queued, the status dot
    // starts on the composer's outer border instead (the queue header spans the border).
    assert.ok(Math.abs(m.statusDot.left - m.composer.left) <= tol + 1, width + 'px: status dot ' + m.statusDot.left + ' vs composer border ' + m.composer.left);
    assert.ok(Math.abs(m.modelText.left - m.promptTextLeft) <= tol + 0.5, width + 'px: model text ' + m.modelText.left + ' vs prompt ' + m.promptTextLeft);
    // Visible gaps: between neighbouring chips on one row, and inside each chip between its parts.
    const chips = m.ink.filter(Boolean);
    const gaps = [];
    for (let i = 1; i < chips.length; i++) if (Math.abs(chips[i].l - chips[i - 1].r) < 60 && chips[i].l > chips[i - 1].r) {
      gaps.push(chips[i].l - chips[i - 1].r);
    }
    if (gaps.length > 1) assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 1.5, width + 'px: chip gaps ' + gaps.map(g => g.toFixed(1)));
    const inner = [];
    // The mode pill is one drawn track with no label-to-switch gap.
    for (const chip of chips) for (let i = 1; i < chip.parts.length; i++) if (!['model-button', 'orchestrate-mode-button'].includes(chip.id)) inner.push(chip.parts[i].l - chip.parts[i - 1].r);
    assert.ok(Math.max(...inner) - Math.min(...inner) <= 1.5, width + 'px: gaps inside chips ' + inner.map(g => g.toFixed(1)));
    // Margins: the send circle ends as far inside the right border as the text starts inside the left border.
    const leftInset = m.promptTextLeft - m.composer.left, rightInset = m.composer.right - m.send.right;
    assert.ok(Math.abs(leftInset - rightInset) <= 1.5, width + 'px: left text inset ' + leftInset + ' vs right inset ' + rightInset);
    const bottomInset = m.composer.bottom - m.send.bottom;
    // Eight pixels of bottom padding plus the border, independent of the horizontal text inset.
    assert.ok(Math.abs(bottomInset - 9) <= 1, width + 'px: bottom inset ' + bottomInset + ' vs compact inset 9');
    // Right edge: the queue chevron's ink ends on the composer's outer border.
    const queueInk = m.queue.right - (parseFloat(m.queuePadEnd) || 0) - 14 * 3.25 / 16;
    assert.ok(Math.abs(m.composer.right - queueInk) <= 1.5, width + 'px: queue chevron ' + queueInk + ' vs composer border ' + m.composer.right);
    assert.ok(m.overflow <= 0, width + 'px: composer overflows by ' + m.overflow);
  }
  await checkComposerTheme(page, artifact);
  return results;
}

async function checkComposerTheme(page, artifact) {
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const initialize = (model, reasoning) => page.evaluate(({ model, reasoning }) => {
    const capability = { model: true, reasoning: true, workIsolation: true, taskModes: ['direct', 'orchestrate', 'work'] };
    window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'host.initialize', panelId: 'composer-theme', role: 'main', runtimeAvailable: true,
      model, reasoning, capabilities: { submit: capability, send: capability }
    } }));
  }, { model, reasoning });
  // Reproduce the selected reference's non-Astra model and disabled orchestration before exercising both states.
  await initialize('gpt-5.6-terra', 'medium');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 741, height: 700 });
  if (await page.locator('#orchestrate-mode-button').getAttribute('data-mode') === 'conductor') await page.locator('#orchestrate-mode-button').click();
  await page.mouse.move(0, 0);
  await page.locator('#prompt').focus();
  if (artifact) await page.locator('.composer').screenshot({ path: path.join(artifact, 'reference-layout.png') });
  await initialize('gpt-6-astra', 'high');
  if (await page.locator('#orchestrate-mode-button').getAttribute('data-mode') !== 'conductor') await page.locator('#orchestrate-mode-button').click();
  if (await page.locator('#auto-scroll-button').getAttribute('aria-pressed') !== 'true') await page.locator('#auto-scroll-button').click();
  for (const theme of ['dark', 'light']) {
    await page.evaluate(theme => {
      document.body.className = 'vscode-' + theme;
      const dark = theme === 'dark';
      const tokens = {
        '--vscode-foreground': dark ? '#e4ddd0' : '#24352d',
        '--vscode-editor-background': dark ? '#201c24' : '#ffffff',
        '--vscode-editorWidget-background': dark ? '#302935' : '#e8eee5',
        '--vscode-input-background': dark ? '#24212a' : '#f2f7ef',
        '--vscode-input-foreground': dark ? '#f4e8d6' : '#203525',
        '--vscode-input-placeholderForeground': dark ? '#baa889' : '#50644f',
        '--vscode-input-border': dark ? '#6b5c4a' : '#8da38b',
        '--vscode-descriptionForeground': dark ? '#b0a58f' : '#526851',
        '--vscode-panel-border': dark ? '#514b55' : '#c5cec2',
        '--vscode-focusBorder': dark ? '#e5a84b' : '#277344',
        '--vscode-button-background': dark ? '#8c4e16' : '#236b44',
        '--vscode-button-foreground': dark ? '#fff7ee' : '#f7fff4',
        '--vscode-button-hoverBackground': dark ? '#a96324' : '#1b5536',
        // Reproduce the reported mismatch: neutral input options alongside a coloured primary action.
        '--vscode-inputOption-activeBackground': dark ? '#3a3a3a' : '#dddddd',
        '--vscode-inputOption-activeForeground': dark ? '#cccccc' : '#333333',
        '--vscode-inputOption-activeBorder': dark ? '#555555' : '#999999',
        '--vscode-progressBar-background': dark ? '#ba862c' : '#458258',
        '--vscode-errorForeground': dark ? '#ffb1a3' : '#a32639'
      };
      for (const [key, value] of Object.entries(tokens)) document.documentElement.style.setProperty(key, value);
    }, theme);
    for (const width of [741, 360]) {
      await page.setViewportSize({ width, height: 700 });
      await page.mouse.move(0, 0);
      await page.locator('#prompt').fill('');
      await page.evaluate(() => document.activeElement?.blur());
      const border = await page.locator('.composer').evaluate(node => getComputedStyle(node).borderTopColor);
      await page.locator('#prompt').focus();
      const styles = await page.evaluate(() => {
        const input = document.getElementById('prompt'), composer = document.querySelector('.composer');
        const inputStyle = getComputedStyle(input), frame = getComputedStyle(composer);
        const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
        const luminance = color => {
          ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
          const rgb = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
          return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
        };
        const background = luminance(frame.backgroundColor);
        const contrast = color => { const value = luminance(color); return (Math.max(value, background) + .05) / (Math.min(value, background) + .05); };
        const controls = ['model-button', 'orchestrate-mode-button', 'work-isolation-button', 'auto-scroll-button', 'question-button', 'submission-button', 'send-button'].map(id => getComputedStyle(document.getElementById(id)));
        const tokenColor = (token, parent = composer) => {
          const probe = document.createElement('i'); probe.style.color = `var(${token})`; parent.append(probe);
          const value = getComputedStyle(probe).color; probe.remove(); return value;
        };
        // A pressed switch: the mode button names its mode instead of switching on and off.
        const selected = document.querySelector('#auto-scroll-button');
        const scrollIndicator = document.getElementById('auto-scroll-state');
        const progress = document.getElementById('agent-progress');
        const previousFeedback = progress.getAttribute('data-feedback');
        progress.dataset.feedback = 'rejected';
        const tokenPairs = {
          surface: [frame.backgroundColor, tokenColor('--vscode-input-background')],
          border: [frame.borderTopColor, tokenColor('--vscode-focusBorder')],
          input: [inputStyle.color, tokenColor('--vscode-input-foreground')],
          placeholder: [getComputedStyle(input, '::placeholder').color, tokenColor('--vscode-input-placeholderForeground')],
          secondary: [controls[5].backgroundColor, tokenColor('--af-button-background')],
          secondaryText: [controls[5].color, tokenColor('--af-button-foreground')],
          send: [controls.at(-1).backgroundColor, tokenColor('--vscode-button-background')],
          sendText: [controls.at(-1).color, tokenColor('--vscode-button-foreground')],
          toggle: [getComputedStyle(selected.querySelector('rect')).fill, controls.at(-1).backgroundColor],
          toggleBorder: [getComputedStyle(selected.querySelector('rect')).stroke, controls.at(-1).backgroundColor],
          toggleThumb: [getComputedStyle(selected.querySelector('.toggle-thumb')).fill, controls.at(-1).color],
          scrollTrack: [getComputedStyle(document.querySelector('#auto-scroll-button rect')).fill, controls.at(-1).backgroundColor],
          scrollIndicator: [getComputedStyle(scrollIndicator).color, scrollIndicator.dataset.state === 'following' ? controls.at(-1).backgroundColor : tokenColor('--af-muted')],
          stars: [getComputedStyle(document.querySelector('.astra-stars')).color, tokenColor('--vscode-descriptionForeground')],
          rejected: [getComputedStyle(progress).color, tokenColor('--vscode-errorForeground')],
          running: [tokenColor('--run-status-active-color', progress), tokenColor('--vscode-progressBar-background')]
        };
        if (previousFeedback === null) progress.removeAttribute('data-feedback');
        else progress.dataset.feedback = previousFeedback;
        return { border: frame.borderTopColor, outline: inputStyle.outlineStyle, inputBorder: inputStyle.borderTopWidth, inputShadow: inputStyle.boxShadow,
          frameRadius: frame.borderRadius, frameWidth: frame.borderTopWidth, focusContrast: contrast(frame.borderTopColor),
          contrast: contrast(getComputedStyle(input, '::placeholder').color), modelContrast: contrast(controls[0].color),
          radii: controls.map(style => style.borderRadius), overflow: composer.scrollWidth - composer.clientWidth, tokenPairs };
      });
      for (const [part, [actual, expected]] of Object.entries(styles.tokenPairs)) assert.equal(actual, expected, `${theme}/${width}: ${part} follows the host theme exactly`);
      assert.notEqual(styles.border, border, 'The outer frame identifies input focus');
      assert.equal(styles.outline, 'none', 'No second focus ring inside the composer');
      assert.equal(styles.inputBorder, '0px');
      assert.equal(styles.inputShadow, 'none');
      assert.equal(styles.frameRadius, '2px', 'Preserve the reference outer shape');
      assert.equal(styles.frameWidth, '1px', 'Preserve the thin reference outline');
      assert.ok(styles.focusContrast >= 3, 'The single focus frame remains visible against the input surface');
      assert.ok(styles.contrast >= 4.5 && styles.modelContrast >= 4.5, `${theme}: readable placeholder and model ${JSON.stringify(styles)}`);
      for (const radius of styles.radii.slice(4)) assert.equal(radius, '50%', 'Icon actions retain the reference circular shape');
      assert.ok(styles.overflow <= 1, `${theme}/${width}: no horizontal overflow`);
      if (artifact) await page.locator('.composer').screenshot({ path: path.join(artifact, `theme-${theme}-${width}.png`) });
      await page.locator('#prompt').fill('입력 내용과 설정을 확인합니다.');
      await page.keyboard.press('Tab');
      assert.equal(await page.locator('#model-button').evaluate(node => document.activeElement === node && getComputedStyle(node).outlineStyle === 'solid'), true, 'Tab reaches a visible model control focus ring');
      assert.equal(await page.locator('.composer').evaluate(node => getComputedStyle(node).borderTopColor), border);
    }
  }
  await page.emulateMedia({ forcedColors: 'active' });
  await page.locator('#prompt').focus();
  assert.equal(await page.locator('#prompt').evaluate(node => getComputedStyle(node).outlineStyle), 'none');
  const focusedBorder = await page.locator('.composer').evaluate(node => getComputedStyle(node).borderTopColor);
  const toggle = page.locator('#orchestrate-mode-button');
  await toggle.focus();
  assert.notEqual(await page.locator('.composer').evaluate(node => getComputedStyle(node).borderTopColor), focusedBorder, 'Forced colours also move focus from the frame to the button');
  const pressed = await toggle.getAttribute('data-mode');
  await page.keyboard.press('Space');
  assert.notEqual(await toggle.getAttribute('data-mode'), pressed, 'Keyboard switching still works in forced colours');
  assert.equal(await toggle.evaluate(node => getComputedStyle(node).outlineStyle), 'solid');
  if (artifact) await page.locator('.composer').screenshot({ path: path.join(artifact, 'theme-forced-colors.png') });
  await page.emulateMedia({ forcedColors: 'none' });
  await page.locator('#model-button').click();
  assert.equal(await page.locator('#model-menu').isVisible(), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#model-menu').isVisible(), false);
  const prompt = page.locator('#prompt');
  await prompt.fill('첫 줄');
  const oneLine = await prompt.evaluate(node => node.getBoundingClientRect().height);
  const draft = '첫 줄\n둘째 줄\n셋째 줄';
  await prompt.fill(draft);
  await page.waitForFunction(height => document.getElementById('prompt').getBoundingClientRect().height > height, oneLine);
  const sends = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send').length);
  await prompt.press('Enter');
  assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send').length), sends + 1);
  assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send').at(-1).text), draft);
  assert.equal(await prompt.inputValue(), '', 'Keyboard submission clears the delivered draft');
}
module.exports = { checkComposerAlignment, measure, setup };
