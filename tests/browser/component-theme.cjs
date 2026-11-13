const assert = require('node:assert/strict');

exports.checkComponentTheme = async function (page) {
  for (const route of ['/', '/center', '/gallery', '/archify', '/contracts']) {
    if (route === '/contracts') {
      const base = new URL('/', page.url()).href;
      await page.setContent(`<link rel="stylesheet" href="${base}static/css/contracts.css"><link rel="stylesheet" href="${base}theme.css"><body></body>`);
    } else await page.goto(new URL(route, page.url()).href);
    await page.evaluate(() => {
      const fixture = document.createElement('section'); fixture.id = 'component-fixture';
      fixture.style.cssText = 'position:fixed;inset:0;overflow:auto;z-index:2147483647;padding:20px;background:var(--vscode-editor-background)';
      fixture.innerHTML = `<div role="tablist" class="settings-tabs"><button role="tab" aria-selected="true" id="theme-tab">Selected</button><button role="tab" aria-selected="false">Other</button><button role="tab" disabled>Disabled</button></div>
        <div class="maestro-views"><button role="tab" aria-current="page">Current view</button></div>
        <button class="utility-button" id="theme-icon" aria-label="Action"><svg viewBox="0 0 24 24"><path d="M4 12h16"/></svg></button>
        <button class="af-button" id="theme-button">Default</button><button class="maestro-button is-primary">Primary</button>
        <button class="af-button" id="theme-disabled" disabled>Disabled</button><button class="utility-button" id="theme-disabled-icon" disabled aria-label="Disabled action"></button>
        <button class="af-card" id="theme-card">Interactive card</button><div class="managed-agent-card">Static card</div>
        <span class="act-mark is-running" id="theme-motion"></span>`;
      document.body.append(fixture);
      const tab = fixture.querySelector('#theme-tab');
      tab.addEventListener('click', () => tab.setAttribute('aria-selected', tab.getAttribute('aria-selected') === 'true' ? 'false' : 'true'));
      window.themeDisabledClicks = 0; fixture.querySelector('#theme-disabled').addEventListener('click', () => window.themeDisabledClicks++);
    });
    for (const mode of ['dark', 'light']) {
      await page.evaluate(mode => {
        document.body.className = 'vscode-' + mode;
        const values = { '--af-tab-indicator': '#ef1245', '--af-focus-color': '#11bbcc', '--af-hover-background': '#334455',
          '--af-card-background': mode === 'dark' ? '#223344' : '#ddeeff', '--af-card-radius': '9px', '--af-icon-stroke-width': '2.5', '--af-motion-scale': '1' };
        for (const [key, value] of Object.entries(values)) document.documentElement.style.setProperty(key, value);
      }, mode);
      for (const selector of ['#theme-tab', '#component-fixture .maestro-views button']) {
        assert.equal(await page.locator(selector).evaluate(n => getComputedStyle(n).borderBottomColor), 'rgb(239, 18, 69)', route);
      }
      assert.equal(await page.locator('#theme-card').evaluate(n => getComputedStyle(n).backgroundColor), mode === 'dark' ? 'rgb(34, 51, 68)' : 'rgb(221, 238, 255)');
      assert.equal(await page.locator('#component-fixture .managed-agent-card').evaluate(n => getComputedStyle(n).borderRadius), '9px');
      assert.equal(await page.locator('#theme-icon svg').evaluate(n => getComputedStyle(n).strokeWidth), '2.5px');
      await page.locator('#theme-icon').hover();
      await page.waitForFunction(() => getComputedStyle(document.getElementById('theme-icon')).backgroundColor === 'rgb(51, 68, 85)');
      await page.locator('#theme-button').focus();
      assert.equal(await page.locator('#theme-button').evaluate(n => getComputedStyle(n).outlineColor), 'rgb(17, 187, 204)');
      assert.equal(await page.locator('#theme-button').evaluate(n => getComputedStyle(n).outlineStyle), 'solid');
    }
    await page.locator('#theme-tab').focus(); await page.keyboard.press('Enter');
    assert.equal(await page.locator('#theme-tab').getAttribute('aria-selected'), 'false');
    assert.equal(await page.locator('#theme-tab').evaluate(n => getComputedStyle(n).borderBottomColor), 'rgba(0, 0, 0, 0)');
    await page.keyboard.press('Enter');
    await page.locator('#theme-disabled').evaluate(n => n.click());
    assert.equal(await page.evaluate(() => window.themeDisabledClicks), 0);
    assert.equal(await page.locator('#theme-disabled').evaluate(n => getComputedStyle(n).opacity), '0.5');
    await page.evaluate(() => document.documentElement.style.setProperty('--af-disabled-opacity', '.3'));
    for (const selector of ['#theme-disabled', '#theme-disabled-icon']) {
      assert.equal(await page.locator(selector).evaluate(n => getComputedStyle(n).opacity), '0.3');
    }
    assert.equal(await page.locator('#theme-tab').evaluate(n => getComputedStyle(n).outlineOffset), '-2px');
    const duration = () => page.locator('#theme-motion').evaluate(n => getComputedStyle(n, '::before').animationDuration);
    assert.equal(await duration(), '0.9s');
    await page.evaluate(() => document.documentElement.style.setProperty('--af-motion-scale', '2'));
    assert.equal(await duration(), '1.8s');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.locator('#theme-motion').evaluate(n => getComputedStyle(n, '::before').animationName), 'none');
    assert.equal(await page.locator('#theme-icon').evaluate(n => getComputedStyle(n).transitionDuration), '0s');
    await page.emulateMedia({ reducedMotion: 'no-preference', forcedColors: 'active' });
    await page.locator('#theme-tab').focus();
    assert.equal(await page.locator('#theme-tab').evaluate(n => getComputedStyle(n).outlineStyle), 'solid');
    assert.notEqual(await page.locator('#theme-tab').evaluate(n => getComputedStyle(n).borderBottomColor), 'rgba(0, 0, 0, 0)');
    await page.emulateMedia({ forcedColors: 'none' });
  }
  console.log('Shared components: five Webviews, tab selection, hover, keyboard focus, disabled controls, card/icon token updates, motion scaling and reduced/forced modes passed');
};
