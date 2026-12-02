const assert = require('node:assert/strict');
const { settleTransitions } = require('../support/settle-transitions.cjs');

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
        <span class="af-spinner" id="theme-motion"></span>
        <input id="theme-input" aria-label="Field"><select id="theme-select" aria-label="Choice"><option>One</option></select>
        <input type="checkbox" id="theme-check" aria-label="Check"><a href="#component-fixture" id="theme-link">Link</a>`;
      document.body.append(fixture);
      // VS Code prepends this platform-coloured rule to every Webview; pointer focus does not match :focus-visible.
      const host = document.createElement('style'); host.id = '_defaultStyles';
      host.textContent = 'a:focus, input:focus, select:focus, textarea:focus { outline: 1px solid -webkit-focus-ring-color; outline-offset: -1px; }';
      document.head.prepend(host);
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
      await settleTransitions(page);
      for (const selector of ['#theme-tab', '#component-fixture .maestro-views button']) {
        assert.equal(await page.locator(selector).evaluate(n => getComputedStyle(n).borderBottomColor), 'rgb(239, 18, 69)', route);
      }
      assert.equal(await page.locator('#theme-card').evaluate(n => getComputedStyle(n).backgroundColor), mode === 'dark' ? 'rgb(34, 51, 68)' : 'rgb(221, 238, 255)');
      assert.equal(await page.locator('#component-fixture .managed-agent-card').evaluate(n => getComputedStyle(n).borderRadius), '9px');
      assert.equal(await page.locator('#theme-icon svg').evaluate(n => getComputedStyle(n).strokeWidth), '2.5px');
      await page.locator('#theme-icon').hover();
      await page.waitForFunction(() => getComputedStyle(document.getElementById('theme-icon')).backgroundColor === 'rgb(51, 68, 85)');
      // A focus right after a navigation key is keyboard focus; a scripted focus alone is not (message ba3d65e0).
      await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))); await page.locator('#theme-button').focus();
      assert.equal(await page.locator('#theme-button').evaluate(n => getComputedStyle(n).outlineColor), 'rgb(17, 187, 204)');
      assert.equal(await page.locator('#theme-button').evaluate(n => getComputedStyle(n).outlineStyle), 'solid');
      for (const selector of ['#theme-input', '#theme-select', '#theme-check', '#theme-link']) {
        if (selector === '#theme-link') await page.locator(selector).focus(); // focus after a pointer action stays non-visible
        else await page.locator(selector).click();
        if (selector === '#theme-select') await page.locator(selector).click();
        assert.equal(await page.locator(selector).evaluate(n => document.activeElement === n), true, selector);
        // A click draws no ring (Human 2026-11-14, message e8495cfb). A text field matches :focus-visible even when clicked,
        // so only the views that load focus-modality.js (chat, control center) can drop its ring; elsewhere it keeps the theme ring.
        const tracked = await page.evaluate(() => Boolean(document.documentElement.dataset.afFocus));
        const style = await page.locator(selector).evaluate(n => ({ style: getComputedStyle(n).outlineStyle, color: getComputedStyle(n).outlineColor }));
        if (selector === '#theme-input' && !tracked) assert.equal(style.color, 'rgb(17, 187, 204)', `${route} ${selector} keeps the theme colour`);
        else assert.equal(style.style, 'none', `${route} ${selector} pointer focus draws no ring: ${JSON.stringify(style)}`);
      }
      if (['/', '/center'].includes(route)) {
        await page.keyboard.press('Shift+Tab');
        const ring = await page.locator('#theme-check').evaluate(n => document.activeElement === n && getComputedStyle(n).outlineStyle);
        assert.equal(ring, 'solid', route + ' keyboard focus keeps its ring');
      }
      await page.keyboard.press('Shift'); // restore keyboard modality for the next mode's :focus-visible check
    }
    // A focus right after a navigation key is keyboard focus; a scripted focus alone is not (message ba3d65e0).
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))); await page.locator('#theme-tab').focus(); await page.keyboard.press('Enter');
    await settleTransitions(page);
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
    // The common spinner (base/components/spinner.css) turns once a second, scaled by the motion setting.
    const duration = () => page.locator('#theme-motion').evaluate(n => getComputedStyle(n).animationDuration);
    assert.equal(await duration(), '1s');
    await page.evaluate(() => document.documentElement.style.setProperty('--af-motion-scale', '2'));
    assert.equal(await duration(), '2s');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.locator('#theme-motion').evaluate(n => getComputedStyle(n).animationName), 'none');
    assert.equal(await page.locator('#theme-icon').evaluate(n => getComputedStyle(n).transitionDuration), '0s');
    await page.emulateMedia({ reducedMotion: 'no-preference', forcedColors: 'active' });
    // A focus right after a navigation key is keyboard focus; a scripted focus alone is not (message ba3d65e0).
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))); await page.locator('#theme-tab').focus();
    await settleTransitions(page);
    assert.equal(await page.locator('#theme-tab').evaluate(n => getComputedStyle(n).outlineStyle), 'solid');
    assert.notEqual(await page.locator('#theme-tab').evaluate(n => getComputedStyle(n).borderBottomColor), 'rgba(0, 0, 0, 0)');
    await page.emulateMedia({ forcedColors: 'none' });
  }
  console.log('Shared components: five Webviews, tab selection, hover, keyboard focus ring and no ring on pointer focus, disabled controls, card/icon token updates, motion scaling and reduced/forced modes passed');
};
