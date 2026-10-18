// Loads an already installed Playwright for the browser checks and the chat capture. The extension does not install
// Playwright itself (rule-extension-development §13.2), so after PLAYWRIGHT_MODULE and normal resolution (NODE_PATH)
// this looks in the sibling projects of the workspace, so the AI's own debugging needs no environment setup.
const fs = require('node:fs');
const path = require('node:path');

function loadPlaywright() {
  const tried = [];
  for (const id of [process.env.PLAYWRIGHT_MODULE, 'playwright'].filter(Boolean)) {
    try { return { playwright: require(id), source: require.resolve(id) }; } catch { tried.push(id); }
  }
  const workspace = path.resolve(__dirname, '..', '..', '..');
  let names = [];
  try { names = fs.readdirSync(workspace).sort(); } catch { /* no readable workspace */ }
  for (const name of names) {
    const candidate = path.join(workspace, name, 'node_modules', 'playwright');
    if (!fs.existsSync(path.join(candidate, 'package.json'))) continue;
    try { return { playwright: require(candidate), source: candidate }; } catch { tried.push(candidate); }
  }
  throw new Error(`No installed Playwright found (tried ${tried.join(', ') || 'nothing'} and ${workspace}/*/node_modules/playwright). ` +
    'Set PLAYWRIGHT_MODULE to an installed node_modules/playwright.');
}

module.exports = { loadPlaywright };
