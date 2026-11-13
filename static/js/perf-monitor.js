// Real-use responsiveness log, shared by the chat and the control center. Frames that block the screen
// (long-animation-frame, or longtask where unavailable) and slow user interactions (event timing) are batched and
// sent to the host log as "ui.performance.slow", with the scripts the browser attributes the frame to.
// Nothing is dropped: a batch that would exceed the host's per-message detail size is sent as several messages.
globalThis.AgentFactoryPerfMonitor = function (post, screen) {
  "use strict";

  if (typeof PerformanceObserver !== "function") return undefined;
  const supported = PerformanceObserver.supportedEntryTypes || [];
  // Users notice a stall from about 100 ms; an interaction counts as slow from 200 ms (the INP "needs improvement" bound).
  const FRAME_MS = 100, INPUT_MS = 200;
  // Protocol validation keeps 4000 characters, then diagnostics keeps 2000. Fit both boundaries.
  const DETAIL_CHARACTERS = 1800;
  let pending = [], timer, sequence = 0;
  const round = value => Math.round(value);
  const source = url => String(url || "").replace(/^.*\/static\//, "static/").replace(/^vscode-webview:\/\/[^/]+\//, "");

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    const entries = pending;
    pending = [];
    let batch = [];
    const sendDetail = detail => post({ type: "client.log", level: "warn", event: "ui.performance.slow", detail });
    const send = () => {
      if (!batch.length) return;
      const detail = JSON.stringify({ screen: screen(), entries: batch });
      if (detail.length <= DETAIL_CHARACTERS) sendDetail(detail);
      else {
        // A single field can exceed the limit too. Concatenate fragment strings in part order and
        // JSON.parse once to recover the exact envelope, including Unicode and every script.
        const id = globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + sequence++;
        const chunk = 256, total = Math.ceil(detail.length / chunk);
        for (let part = 0; part < total; part++) {
          // At most six JSON-escaped characters per UTF-16 unit; envelope + 256 * 6 fits below 2000.
          sendDetail(JSON.stringify({ format: "json-fragment", id, part, total, fragment: detail.slice(part * chunk, (part + 1) * chunk) }));
        }
      }
      batch = [];
    };
    for (const entry of entries) {
      if (batch.length && JSON.stringify({ screen: screen(), entries: [...batch, entry] }).length > DETAIL_CHARACTERS) send();
      batch.push(entry);
    }
    send();
  }
  function record(entry) {
    pending.push(entry);
    // A continuous stream must not postpone the first pending record's delivery.
    if (timer === undefined) timer = setTimeout(flush, 2000);
  }
  function observe(type, options, handler) {
    if (!supported.includes(type)) return false;
    try {
      new PerformanceObserver(list => { for (const entry of list.getEntries()) handler(entry); }).observe({ type, buffered: false, ...options });
      return true;
    } catch {
      return false;
    }
  }

  const frames = observe("long-animation-frame", {}, entry => {
    if (entry.duration < FRAME_MS) return;
    record({ kind: "frame", at: round(entry.startTime), ms: round(entry.duration), blockingMs: round(entry.blockingDuration || 0),
      renderMs: round(entry.renderStart ? entry.startTime + entry.duration - entry.renderStart : 0),
      scripts: (entry.scripts || []).map(script => ({ ms: round(script.duration), invoker: source(script.invoker || script.invokerType),
        source: source(script.sourceURL) + (script.sourceCharPosition >= 0 ? ":" + script.sourceCharPosition : ""), fn: script.sourceFunctionName || "" })) });
  });
  if (!frames) observe("longtask", {}, entry => {
    if (entry.duration >= FRAME_MS) record({ kind: "task", at: round(entry.startTime), ms: round(entry.duration) });
  });
  observe("event", { durationThreshold: INPUT_MS }, entry => {
    if (entry.duration < INPUT_MS || !entry.interactionId) return;
    const target = entry.target;
    const name = target ? target.tagName.toLowerCase() + (target.id ? "#" + target.id : "") + (target.classList?.length ? "." + Array.from(target.classList).join(".") : "") : "";
    record({ kind: "input", at: round(entry.startTime), ms: round(entry.duration), event: entry.name,
      delayMs: round(entry.processingStart - entry.startTime), processingMs: round(entry.processingEnd - entry.processingStart), target: name });
  });
  globalThis.addEventListener?.("pagehide", flush);
  globalThis.document?.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
  return { flush };
};
