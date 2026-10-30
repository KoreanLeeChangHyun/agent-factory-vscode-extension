const assert = require('node:assert/strict');

async function checkGeneratedImages(page) {
  const src = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#456b91'; ctx.fillRect(0, 0, 320, 180);
    ctx.fillStyle = '#ffffff'; ctx.font = '22px sans-serif'; ctx.fillText('Generated image fixture', 25, 95);
    return canvas.toDataURL('image/png');
  });
  const run = { runId: 'run-image-display', agentId: 'main-image-display', request: 'Draw an image', status: 'completed',
    messageIds: [], final: true, conflicts: [], taskMode: 'direct', text: 'Image generated.', imageDelivery: 'pending',
    images: [{ id: 'generated-one', phase: 'ready', src, digest: 'a'.repeat(64), delivery: 'pending' }] };
  const emit = output => page.evaluate(output => window.dispatchEvent(new MessageEvent('message', { data: { type: 'chat.output', output } })), output);
  const output = { id: 'output-image-display', producer: 'fixture', revision: 1, runs: [run], delivery: 'pending' };
  await emit(output);
  const figure = page.locator('[data-image-id="generated-one"]');
  await figure.locator('img').waitFor();
  await page.waitForFunction(() => window.sentMessages.some(m => m.type === 'image.displayed' && m.imageId === 'generated-one' && m.displayed));
  assert.equal(await figure.getAttribute('data-delivery'), 'displayed');
  assert.equal(await figure.locator('img').evaluate(img => img.naturalWidth), 320);
  assert.equal(await figure.locator('button').isVisible(), false);
  // Host acknowledgement does not duplicate the artifact.
  await emit({ ...output, revision: 2, delivery: 'ready', runs: [{ ...run, imageDelivery: 'displayed', images: [{ ...run.images[0], delivery: 'displayed' }] }] });
  assert.equal(await figure.count(), 1);
  await page.evaluate(output => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({
    timeline: [{ type: 'assistant', id: output.id, text: 'Image generated.', presentation: output }]
  })), { ...output, revision: 2, delivery: 'ready', runs: [{ ...run, imageDelivery: 'displayed' }] });
  await page.reload();
  await page.waitForFunction(() => window.sentMessages.some(m => m.type === 'image.displayed' && m.imageId === 'generated-one' && m.displayed));
  assert.equal(await figure.count(), 1, 'a restored page decodes and acknowledges the image again');
  // A valid signature without decodable image data must not be called displayed.
  const broken = { ...run, runId: 'run-broken-image', images: [{ id: 'broken-image', phase: 'ready', src: 'data:image/png;base64,iVBORw0KGgo=', digest: 'b'.repeat(64) }] };
  await emit({ ...output, id: 'output-broken-image', runs: [broken] });
  await page.waitForFunction(() => window.sentMessages.some(m => m.type === 'image.displayed' && m.imageId === 'broken-image' && !m.displayed));
  const failed = page.locator('[data-image-id="broken-image"]');
  assert.equal(await failed.getAttribute('data-delivery'), 'failed');
  const before = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'image.displayed' && m.imageId === 'broken-image').length);
  await failed.locator('button').click();
  await page.waitForFunction(before => window.sentMessages.filter(m => m.type === 'image.displayed' && m.imageId === 'broken-image').length > before, before);
  // Generation failure produces a visible error even if the assistant claims success.
  await emit({ ...output, id: 'output-no-image', runs: [{ ...run, runId: 'run-no-image', images: [{ id: 'missing-image', phase: 'failed' }], imageDelivery: 'failed' }] });
  assert.equal(await page.locator('[data-image-id="missing-image"]').getAttribute('data-delivery'), 'failed');
  assert.equal(await page.locator('[data-image-id="missing-image"] img').count(), 0);
  // Historical results also carry their image bytes and get a fresh decode.
  await page.evaluate(image => {
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'session.bound', agentId: 'main-image-display' } }));
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'conversation.history', agentId: 'main-image-display', history: { messages: [{
      type: 'assistant', id: 'history-assistant-image-fixture', runId: 'run-history-image', phase: 'final', text: 'Restored image', images: [image]
    }] } } }));
  }, { ...run.images[0], id: 'history-image' });
  await page.waitForFunction(() => document.querySelector('[data-image-id="history-image"]')?.dataset.delivery === 'displayed');
}

module.exports = { checkGeneratedImages };
