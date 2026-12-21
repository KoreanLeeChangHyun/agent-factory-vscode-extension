const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');

// The welcome art, its text and the tab icon name the chat's role: an owner or helper working on its own (Human request
// 2026-10-19, message b0887a51; the conductor's art was removed with the conductor, 사용자님 2026-12-20). Only the role
// icon is new: a turning galaxy behind the
// still figure, both in theme colours, with no backdrop; the welcome area keeps the theme (Human corrections
// 2026-10-19, messages 9cb46a27, 97a7945f and c0d9f435).
async function checkRoleArtwork(page) {
  const fs = require('node:fs'), path = require('node:path');
  const artifactDir = artifactDirectory('role-artwork', process.env.AF_MODE_ARTIFACT_DIR);
  fs.mkdirSync(artifactDir, { recursive: true });
  const emit = async data => { await page.evaluate(data => window.postMessage(data, '*'), data); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  const roles = () => page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.role').map(m => m.role));
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['orchestrate', 'work', 'work-verification'] };
  const initialize = (extra = {}) => emit({ type: 'host.initialize', panelId: 'role-artwork', role: 'main', locale: 'ko', runtimeAvailable: true, running: false,
    statusItems: [], queueCount: 0, model: 'gpt-6-astra', reasoning: 'medium', capabilities: { submit: capability, send: capability }, ...extra });
  const theme = (name, background, foreground, accent = "#007acc") => page.evaluate(({ name, background, foreground, accent }) => {
    document.body.className = name;
    for (const [key, value] of [['--vscode-editor-background', background], ['--vscode-foreground', foreground], ['--vscode-editor-foreground', foreground], ['--vscode-button-background', accent]]) document.documentElement.style.setProperty(key, value);
  }, { name, background, foreground, accent });
  const themes = [['dark', 'vscode-dark', '#1f1f1f', '#cccccc'], ['light', 'vscode-light', '#ffffff', '#333333']];
  // What the Human sees and what a screen reader names: the shown art, tagline, and flow or mode line.
  const shown = () => page.evaluate(() => {
    const visible = selector => [...document.querySelectorAll(selector)].filter(node => node.getClientRects().length);
    const art = visible('#empty-state .role-art');
    return { role: document.getElementById('empty-state').dataset.role, art: art.map(node => node.getAttribute('src').split('/').pop()),
      loaded: art.every(node => node.complete && node.naturalWidth > 0), artLabel: art.map(node => node.getAttribute('aria-label')),
      tagline: visible('#empty-state .hero-tagline').map(node => node.textContent), flow: visible('#empty-state .hero-flow').map(node => node.getAttribute('aria-label')),
      mode: visible('#empty-state .hero-mode').map(node => node.textContent),
      eyebrow: visible('#empty-state .hero-eyebrow').map(node => node.textContent), prop: visible('#empty-state .role-prop').length,
      shell: document.querySelector('.chat-shell').getAttribute('aria-label') };
  });
  // Only the galaxy and the role icons are new (Human correction 2026-10-19, message 97a7945f): the welcome area keeps
  // the theme background and text colours.
  // The icon has no backdrop of its own: the galaxy is a coloured mask and the role art a full-colour picture.
  const stage = () => page.evaluate(async () => {
    const empty = document.getElementById('empty-state'), style = getComputedStyle(empty);
    const mark = empty.querySelector('.hero-mark'), markBox = mark.getBoundingClientRect(), markStyle = getComputedStyle(mark);
    const galaxy = getComputedStyle(mark, '::before'), figure = getComputedStyle(mark, '::after');
    const file = value => value.match(/url\("?([^")]+)"?\)/)?.[1];
    const load = url => new Promise(resolve => { const image = new Image(); image.onload = () => resolve(image.naturalWidth > 0); image.onerror = () => resolve(false); image.src = url; });
    // The centre of the drawn icon's bounding box and its bottom, in the art's 400-unit box, where the galaxy centre is
    // (200, 200).
    const centre = url => new Promise(resolve => { const image = new Image(); image.onload = () => {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 400; const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0, 400, 400); const alpha = context.getImageData(0, 0, 400, 400).data; let left = 400, right = -1, top = 400, bottom = -1;
      for (let y = 0; y < 400; y++) for (let x = 0; x < 400; x++) if (alpha[(y * 400 + x) * 4 + 3] > 128) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
      resolve([(left + right) / 2, (top + bottom) / 2, bottom]); }; image.onerror = () => resolve(null); image.src = url; });
    const box = empty.getBoundingClientRect();
    const inside = node => { const r = node.getBoundingClientRect(); return r.top >= box.top - .5 && r.bottom <= box.bottom + .5 && r.left >= box.left - .5 && r.right <= box.right + .5; };
    const probe = document.createElement('span'); probe.style.color = 'var(--vscode-editor-foreground, var(--vscode-foreground))'; document.body.append(probe);
    const ink = getComputedStyle(probe).color; probe.style.color = 'var(--af-primary-background)'; const accent = getComputedStyle(probe).color; probe.remove();
    return { stageBackground: style.backgroundImage, stageBorder: style.borderTopWidth, eyebrow: empty.querySelectorAll('.hero-eyebrow').length,
      backdrop: [markStyle.backgroundImage, markStyle.backgroundColor, markStyle.borderTopWidth],
      galaxy: file(galaxy.webkitMaskImage || galaxy.maskImage)?.split('/').pop(), galaxyLoaded: await load(file(galaxy.webkitMaskImage || galaxy.maskImage)),
      figure: file(figure.webkitMaskImage || figure.maskImage)?.split('/').pop(), figureLoaded: await load(file(figure.webkitMaskImage || figure.maskImage)),
      figureCentre: await centre(file(figure.webkitMaskImage || figure.maskImage)), markTop: markBox.top, markHeight: markBox.height,
      titleTop: empty.querySelector('h1').getBoundingClientRect().top,
      figureSurface: figure.backgroundImage, textureBlend: getComputedStyle(empty.querySelector('.role-art')).mixBlendMode, galaxyBackground: galaxy.backgroundImage, ink, accent,
      size: [Math.round(markBox.width), Math.round(markBox.height)], inert: markStyle.pointerEvents === 'none',
      allInside: [...empty.querySelectorAll('.hero-mark, h1, .hero-tagline, .hero-flow, .hero-mode')].filter(node => node.getClientRects().length).every(inside),
      titleColor: getComputedStyle(empty.querySelector('h1')).color, bodyColor: getComputedStyle(document.body).color };
  });
  const sizes = [['normal', 795, 640], ['narrow', 380, 640], ['wide', 1280, 760]];
  const captureStage = async role => {
    for (const [size, width, height] of sizes) {
      await page.setViewportSize({ width, height });
      for (const [label, name, background, foreground] of themes) {
        await theme(name, background, foreground);
        const measured = await stage();
        assert.deepEqual([measured.stageBackground, measured.stageBorder, measured.eyebrow], ['none', '0px', 0], 'No full-screen background, stage frame or leftover role label markup');
        assert.deepEqual(measured.backdrop, ['none', 'rgba(0, 0, 0, 0)', '0px'], 'The icon has no fixed disc or backdrop');
        assert.deepEqual([measured.galaxy, measured.galaxyLoaded], ['welcome-galaxy.svg', true], 'The galaxy mask loads');
        // The spheres and orbital light use the same current theme accent.
        assert.deepEqual([measured.figure, measured.figureLoaded], ['role-soloist.svg', true], 'The role art loads');
        assert.equal(measured.textureBlend, 'soft-light', 'The neutral texture shades the theme surface');
        assert.ok(measured.figureSurface.includes(measured.accent), 'The sphere surface uses the current primary accent');
        assert.ok(measured.galaxyBackground.includes(measured.accent), 'The orbital light uses the same primary accent');
        // The role spheres are centred on the galaxy behind them (Human correction 2026-10-21, message 3b574fca).
        assert.ok(measured.figureCentre && measured.figureCentre.slice(0, 2).every(value => Math.abs(value - 200) <= 4), `The role art is centred on the galaxy (${measured.figureCentre})`);
        // The title sits just under the drawn icon, not under the empty part of the icon box (Human request 2026-10-21,
        // message 7a6e2823).
        const titleGap = measured.titleTop - (measured.markTop + measured.markHeight * measured.figureCentre[2] / 400);
        assert.ok(titleGap >= 2 && titleGap <= 16, `The title is close under the icon (${titleGap.toFixed(1)} px, ${role}, ${size})`);
        assert.ok(measured.galaxyBackground.startsWith('radial-gradient'), 'The galaxy keeps its own colours');
        assert.ok(measured.size[0] >= 150 && measured.size[0] <= 196 && measured.size[0] === measured.size[1], `The icon stays icon-sized (${measured.size})`);
        assert.equal(measured.inert, true, 'The icon takes no pointer input');
        assert.equal(measured.allInside, true, `Icon and text stay inside the welcome area (${role}, ${size}, ${label})`);
        assert.equal(measured.titleColor, measured.bodyColor, 'The title keeps the theme text colour');
        await page.screenshot({ path: path.join(artifactDir, `welcome-${role}-${size}-${label}.png`) });
      }
    }
    await page.setViewportSize({ width: 795, height: 640 });
  };

  await page.setViewportSize({ width: 795, height: 640 });
  // A new chat with no history shows the welcome; the host renders the page in the Human's language.
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [] })));
  await page.goto(new URL('/?lang=ko', page.url()).href);
  await initialize();
  await page.waitForFunction(() => [...document.querySelectorAll('#empty-state .role-art')].every(node => node.complete));
  assert.equal(await page.locator('#orchestrate-mode-button').count(), 0, 'The removed mode switch is not rendered');
  assert.deepEqual(await shown(), { role: 'performer', art: ['role-soloist.svg'], loaded: true, artLabel: ['은은하게 빛나는 궤도 중심의 원 하나'],
    tagline: ['한 에이전트가 이 대화에만 집중합니다.'], flow: ['요청 → 담당자 → 결과'], mode: [], eyebrow: [], prop: 0, shell: '담당자 채팅' });
  assert.deepEqual(await roles(), [], 'Every chat keeps one tab icon, so no chat mode is reported');
  // The galaxy is a separate layer centred on the stage that turns continuously; the role icon and text never turn
  // (Human correction 2026-10-19, message 9cb46a27). Rotation is read from the running animation and the layer's
  // computed transform at real times; the icon's position and transform are read at the same moments.
  const sample = () => page.evaluate(() => {
    const empty = document.getElementById('empty-state'), mark = empty.querySelector('.hero-mark'), box = mark.getBoundingClientRect();
    const spin = empty.getAnimations({ subtree: true }).find(animation => animation.animationName === 'af-galaxy-spin');
    const art = [...empty.querySelectorAll('.role-art')].find(node => node.getClientRects().length), rect = art.getBoundingClientRect();
    const before = getComputedStyle(mark, '::before'), figure = getComputedStyle(mark, '::after');
    return { at: performance.now(), name: before.animationName, state: spin?.playState, angle: spin ? (spin.currentTime % 90000) / 90000 * -360 : null,
      transform: before.transform, centre: [Math.round(parseFloat(before.left) - mark.clientWidth / 2), Math.round(parseFloat(before.top) - mark.clientHeight / 2)],
      iconBox: [Math.round(box.left), Math.round(box.top), Math.round(box.width)],
      icon: { transform: figure.transform, animation: figure.animationName, inset: [figure.top, figure.left, figure.width, figure.height], rect: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width)] } };
  });
  const samples = [];
  for (const wait of [0, 1500, 1500]) { await page.waitForTimeout(wait); samples.push(await sample()); }
  fs.writeFileSync(path.join(artifactDir, 'galaxy-rotation-samples.json'), JSON.stringify(samples, null, 2));
  assert.equal(samples[0].name, 'af-galaxy-spin'); assert.equal(samples[0].state, 'running');
  assert.ok(samples[0].centre.every(offset => Math.abs(offset) <= 1), `The galaxy is centred on the icon (${samples[0].centre})`);
  for (let index = 1; index < samples.length; index++) {
    const turned = samples[index - 1].angle - samples[index].angle;
    assert.ok(turned > 3 && turned < 10, `The galaxy keeps turning (${turned.toFixed(2)}° in ${(samples[index].at - samples[index - 1].at).toFixed(0)} ms)`);
    assert.notEqual(samples[index].transform, samples[index - 1].transform, 'The galaxy layer transform changes over time');
    assert.deepEqual([samples[index].icon, samples[index].iconBox], [samples[0].icon, samples[0].iconBox], 'The role figure and the icon box neither turn nor move');
  }
  assert.deepEqual([samples[0].icon.transform, samples[0].icon.animation], ['none', 'none']);
  // Time-lapse frames: the same stage with the running animation moved to 0 s, 22.5 s and 45 s (0°, 90°, 180°).
  for (const seconds of [0, 22.5, 45]) {
    await page.evaluate(seconds => { for (const animation of document.getElementById('empty-state').getAnimations({ subtree: true })) if (animation.animationName === 'af-galaxy-spin') { animation.pause(); animation.currentTime = seconds * 1000; } }, seconds);
    await page.screenshot({ path: path.join(artifactDir, `galaxy-timelapse-${String(seconds).replace('.', '_')}s.png`) });
  }
  await page.evaluate(() => { for (const animation of document.getElementById('empty-state').getAnimations({ subtree: true })) animation.play(); });
  // Hidden and shown again (a new message, then a cleared chat), the galaxy resumes; reduced motion stills it.
  await page.evaluate(() => { document.getElementById('empty-state').hidden = true; });
  assert.equal(await page.evaluate(() => document.getElementById('empty-state').getAnimations({ subtree: true }).length), 0, 'A hidden stage runs no animation');
  await page.evaluate(() => { document.getElementById('empty-state').hidden = false; });
  assert.equal((await sample()).state, 'running', 'The galaxy turns again when the stage returns');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal((await sample()).name, 'none', 'Reduced motion stops the galaxy');
  await captureStage('performer');
  // A live theme change must recolour both layers without reloading the page or replacing assets.
  await theme('vscode-dark', '#1f1f1f', '#cccccc', '#237b56');
  const green = await stage();
  assert.ok(green.figureSurface.includes(green.accent) && green.galaxyBackground.includes(green.accent), 'Green accent reaches both layers');
  await page.screenshot({ path: path.join(artifactDir, 'welcome-owner-green.png') });
  await theme('vscode-dark', '#1f1f1f', '#cccccc', '#a65b18');
  const amber = await stage();
  assert.notEqual(amber.figureSurface, green.figureSurface, 'The icon recolours when the theme changes');
  assert.notEqual(amber.galaxyBackground, green.galaxyBackground, 'The orbital light recolours when the theme changes');
  assert.ok(amber.figureSurface.includes(amber.accent) && amber.galaxyBackground.includes(amber.accent), 'Amber accent reaches both layers');
  await page.screenshot({ path: path.join(artifactDir, 'welcome-owner-amber.png') });
  await theme('vscode-dark', '#1f1f1f', '#cccccc');
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  assert.equal(await page.locator('.role-signals[data-role-only="conductor"]').isVisible(), false, 'An owner chat has no outgoing command signals');
  const count = (await roles()).length;
  await page.evaluate(() => window.postMessage({ type: 'run.state', running: false }, '*'));
  assert.equal((await roles()).length, count, 'An unchanged role is not told again');

  // The owner chat sends directly, and a role report never renames the chat.
  await page.locator('#prompt').fill('역할 아이콘 확인');
  await page.locator('#prompt').press('Enter');
  const sent = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  assert.equal(sent.text, '역할 아이콘 확인');
  assert.equal(sent.execution.taskMode, 'direct');
  assert.equal(await page.evaluate(() => window.sentMessages.some(m => /rename|title/i.test(m.type))), false, 'The custom chat title is untouched');

  // A performer chat is always a soloist; English names the same roles.
  await page.goto(new URL('/?lang=en', page.url()).href);
  await initialize({ panelId: 'role-artwork-work', role: 'work', agentId: 'work-one', locale: 'en' });
  const performer = await shown();
  assert.deepEqual([performer.role, performer.art, performer.artLabel, performer.flow], ['performer', ['role-soloist.svg'], ['A single circle framed by softly glowing orbits'], ['Request → Helper → Result']]);
  assert.deepEqual(await roles(), []);

  // The tab icons at the real 16 px tab size, beside a title, on dark and light tab strips.
  const icon = name => 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(__dirname, '../../static/images', name)).toString('base64');
  const strip = (background, foreground, active) => `<div style="display:flex;background:${background};font:13px system-ui">` +
    [['tab-soloist.svg', '담당자'], ['tab-soloist.svg', '보조자 · 탐색'], ['tab-soloist.svg', '디버그센터']].map(([name, title], index) =>
      `<span style="display:flex;align-items:center;gap:6px;height:35px;padding:0 12px;color:${foreground};${index === 0 ? 'background:' + active : ''}"><img src="${icon(name)}" width="16" height="16" alt="">${title}</span>`).join('') + '</div>';
  const tabs = await page.context().browser().newPage({ deviceScaleFactor: 2 });
  await tabs.setViewportSize({ width: 420, height: 70 });
  await tabs.setContent(`<body style="margin:0">${strip('#181818', '#cccccc', '#1f1f1f')}${strip('#f3f3f3', '#333333', '#ffffff')}</body>`);
  await tabs.waitForFunction(() => [...document.images].every(image => image.complete && image.naturalWidth > 0));
  await tabs.screenshot({ path: path.join(artifactDir, 'tab-icons-16px.png') });
  await tabs.close();
}

module.exports = { checkRoleArtwork };
