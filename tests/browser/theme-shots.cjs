const { THEMES } = require('./real-helpers.cjs');

/** Applies a theme the way VS Code does: its body class and its colour variables (real-helpers.cjs THEMES). */
async function applyTheme(page, theme) {
  await page.evaluate(({ theme, values }) => {
    document.body.classList.remove('vscode-dark', 'vscode-light', 'vscode-high-contrast');
    document.body.classList.add('vscode-' + theme);
    for (const [key, value] of Object.entries(values)) document.documentElement.style.setProperty(key, value);
  }, { theme, values: THEMES[theme] });
}

// Captures the page in each theme, for before/after reviews. shot is a PNG path; each capture gets the theme name before
// ".png". A locator limits the capture to that element.
async function themeShots(page, shot, themes = ['dark', 'light'], locator) {
  for (const theme of shot ? themes : []) {
    await applyTheme(page, theme);
    await (locator || page).screenshot({ path: shot.replace(/\.png$/, '-' + theme + '.png') });
  }
}

module.exports = { applyTheme, themeShots };
