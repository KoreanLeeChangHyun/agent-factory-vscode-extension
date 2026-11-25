const assert = require('node:assert/strict');
const { settleTransitions } = require('../support/settle-transitions.cjs');

exports.checkNativeElements = async function (page) {
  for (const route of ['/', '/center', '/gallery', '/archify', '/contracts']) {
    if (route === '/contracts') {
      const base = new URL('/', page.url()).href;
      await page.setContent(`<html><head><link rel="stylesheet" href="${base}static/css/contracts.css"><link rel="stylesheet" href="${base}theme.css"></head><body></body></html>`);
    } else await page.goto(new URL(route, page.url()).href);
    await page.evaluate(() => {
      const fixture = document.createElement('section'); fixture.id = 'native-fixture';
      fixture.style.cssText = 'position:fixed;inset:0 auto auto 0;width:min(520px,100%);max-height:95vh;overflow:auto;z-index:2147483647;padding:12px;background:var(--vscode-editor-background)';
      fixture.innerHTML = `<label>Text <input id="native-text" placeholder="Placeholder"></label>
        <label>Choice <select id="native-select"><option value="a">Alpha</option><option value="b">Beta</option></select></label>
        <select id="native-list" aria-label="Multiple" multiple size="3"><option>One</option><option>Two</option></select>
        <textarea aria-label="Notes">Text</textarea><input type="number" aria-label="Number" value="1">
        <input type="date" aria-label="Date"><input type="file" aria-label="File">
        <input type="checkbox" aria-label="Check"><input type="radio" aria-label="Radio">
        <input type="range" aria-label="Range"><button id="native-button">Button</button><button disabled id="native-disabled">Disabled</button>
        <progress value="2" max="3"></progress><meter value="2" max="3"></meter>
        <details><summary>Details</summary><p>Visible content</p></details><a href="#native-text">Link</a>
        <fieldset><legend>Group</legend><output>Value</output></fieldset>
        <table><caption>Table</caption><thead><tr><th>Column</th></tr></thead><tbody><tr><td>Cell</td></tr></tbody></table>
        <code>Code</code> <kbd>Enter</kbd><hr><dialog>Dialog</dialog><p hidden>Hidden</p>`;
      document.body.append(fixture);
    });
    for (const mode of ['dark', 'light']) {
      await page.evaluate(mode => {
        document.body.className = 'vscode-' + mode;
        document.documentElement.dataset.afTheme = 'auto';
        const values = { '--vscode-dropdown-background': mode === 'dark' ? '#243546' : '#e4edf6', '--vscode-dropdown-foreground': mode === 'dark' ? '#edf3fa' : '#152535',
          '--vscode-input-background': mode === 'dark' ? '#313131' : '#ffffff', '--vscode-input-foreground': mode === 'dark' ? '#dddddd' : '#222222',
          '--vscode-focusBorder': '#00aabb', '--vscode-input-border': '#789abc', '--vscode-dropdown-border': '#789abc' };
        for (const [key, value] of Object.entries(values)) document.documentElement.style.setProperty(key, value);
      }, mode);
      await settleTransitions(page);
      const observed = await page.evaluate(() => {
        const select = getComputedStyle(document.getElementById('native-select')), input = getComputedStyle(document.getElementById('native-text'));
        return { color: select.color, background: select.backgroundColor, border: select.borderTopColor, radius: select.borderRadius,
          input: input.backgroundColor, font: input.fontFamily, bodyFont: getComputedStyle(document.body).fontFamily,
          scheme: getComputedStyle(document.body).colorScheme, disabled: getComputedStyle(document.getElementById('native-disabled')).opacity,
          list: getComputedStyle(document.getElementById('native-list')).appearance,
          hidden: getComputedStyle(document.querySelector('#native-fixture [hidden]')).display };
      });
      assert.equal(observed.background, mode === 'dark' ? 'rgb(36, 53, 70)' : 'rgb(228, 237, 246)', route);
      assert.equal(observed.color, mode === 'dark' ? 'rgb(237, 243, 250)' : 'rgb(21, 37, 53)', route);
      assert.equal(observed.input, mode === 'dark' ? 'rgb(49, 49, 49)' : 'rgb(255, 255, 255)');
      assert.equal(observed.border, 'rgb(120, 154, 188)'); assert.equal(observed.radius, '6px');
      assert.equal(observed.font, observed.bodyFont); assert.equal(observed.scheme, mode);
      assert.equal(observed.disabled, '0.5'); assert.notEqual(observed.list, 'base-select'); assert.equal(observed.hidden, 'none');
    }
    await page.locator('#native-text').focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.locator('#native-select').evaluate(node => node === document.activeElement), true);
    assert.equal(await page.locator('#native-select').evaluate(node => getComputedStyle(node).outlineColor), 'rgb(0, 170, 187)');
    await page.keyboard.press('Space'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    assert.equal(await page.locator('#native-select').inputValue(), 'b', route + ': native keyboard selection');
    await page.locator('#native-fixture summary').focus(); await page.keyboard.press('Enter');
    assert.equal(await page.locator('#native-fixture details').evaluate(node => node.open), true);
    await page.emulateMedia({ forcedColors: 'active' });
    assert.equal(await page.locator('#native-select').evaluate(node => getComputedStyle(node).appearance), 'auto');
    assert.equal(await page.locator('#native-select').evaluate(node => getComputedStyle(node).backgroundImage), 'none');
    await page.locator('#native-select').selectOption('a');
    assert.equal(await page.locator('#native-select').inputValue(), 'a');
    await page.emulateMedia({ forcedColors: 'none' });
  }
  console.log('Native HTML theme: five Webview entry styles, live dark/light tokens, keyboard selection, focus, disabled/listbox states and forced-colors fallback passed');
};
