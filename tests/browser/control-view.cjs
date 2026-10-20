// The fixture plays a feature editor receiving the same project/view binding as a real panel.
// Launcher button -> host navigation is checked separately by control-launcher.cjs.
async function openControlView(page, view) {
  await page.evaluate(next => window.dispatchEvent(new MessageEvent('message', { data: { type: 'control.center.project', view: next } })), view);
}
module.exports = { openControlView };
