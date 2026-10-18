const fs = require('node:fs');
const path = require('node:path');
/* global window, document */

// Check evidence is auxiliary: neither a clean exit nor saved images establish
// actual-host E2E success or direct visual review.
function createCheckEvidence(filename, scope, environment) {
  const descriptor = fs.openSync(filename, 'wx', 0o600);
  const started = Date.now();
  let closed = false;
  function record(event, data = {}) {
    if (!closed) fs.writeSync(descriptor, JSON.stringify({ at: new Date().toISOString(), scope, event, data }) + '\n');
  }
  record('check.started', { environment, functionalStatus: 'unverified', visualReview: 'not-performed' });
  return {
    record,
    finish(outcome, data = {}) {
      if (closed) return;
      record('check.finished', { ...data, outcome, durationMs: Date.now() - started,
        functionalStatus: 'unverified', visualReview: 'not-performed' });
      closed = true;
      fs.closeSync(descriptor);
    }
  };
}

async function observeBrowser(browser, evidence, directory) {
  const contexts = new WeakSet();
  const pages = new Map();
  const pending = [];
  const address = raw => {
    const url = new URL(raw);
    return /^https?:$/.test(url.protocol) ? url.origin + url.pathname : url.protocol;
  };
  async function observeContext(context) {
    if (contexts.has(context)) return;
    contexts.add(context);
    const observePage = page => {
      if (pages.has(page)) return;
      const id = `page-${pages.size + 1}`;
      pages.set(page, id);
      evidence.record('page.created', { id });
      page.on('pageerror', error => evidence.record('page.error', { id, message: error.message, stack: error.stack }));
      page.on('console', message => evidence.record('page.console', { id, type: message.type(), text: message.text() }));
      page.on('requestfailed', request => evidence.record('request.failed', { id,
        method: request.method(), url: address(request.url()), error: request.failure()?.errorText }));
      page.on('response', response => {
        if (response.status() >= 400) evidence.record('response.error', { id, status: response.status(), url: address(response.url()) });
      });
      page.on('framenavigated', frame => {
        if (frame === page.mainFrame()) evidence.record('page.navigated', { id, url: address(frame.url()) });
      });
      page.on('close', () => evidence.record('page.closed', { id }));
    };
    context.on('page', observePage);
    context.pages().forEach(observePage);
    await context.exposeBinding('__recordCheckAction', ({ page }, data) => {
      evidence.record('page.action', { page: pages.get(page), ...data });
    });
    await context.addInitScript(() => {
      const record = data => { void window.__recordCheckAction(data).catch(() => {}); };
      // Store action identity, never field contents or message bodies.
      for (const type of ['click', 'change', 'submit', 'keydown']) document.addEventListener(type, event => {
        const element = event.target;
        record({ type, target: element?.id || element?.tagName,
          ...(type === 'keydown' && ['Enter', 'Escape', 'Tab', ' '].includes(event.key) ? { key: event.key } : {}) });
      }, true);
      window.addEventListener('message', event => {
        if (event.data && typeof event.data.type === 'string') record({ type: 'host.message', messageType: event.data.type });
      });
    });
  }
  // Scenario modules create their own contexts as well as pages. Observe the one
  // browser boundary instead of duplicating instrumentation in every domain.
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const context = await newContext(...args);
    await observeContext(context);
    return context;
  };
  await Promise.all(browser.contexts().map(observeContext));
  return async () => {
    const captures = [];
    for (const [page, id] of pages) {
      if (page.isClosed()) continue;
      const filename = path.join(directory, `${id}.png`);
      pending.push(page.screenshot({ path: filename }).then(() => {
        const capture = { id, path: filename, viewport: page.viewportSize(), url: address(page.url()), visualReview: 'required' };
        captures.push(capture);
        evidence.record('screen.captured', capture);
      }));
    }
    await Promise.all(pending);
    return captures;
  };
}

module.exports = { createCheckEvidence, observeBrowser };
