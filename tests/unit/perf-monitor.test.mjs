import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { importTypeScript } from "../support/import-typescript.mjs";

const source = await readFile(new URL("../../static/js/perf-monitor.js", import.meta.url), "utf8");
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
const { createDiagnostics } = await importTypeScript("src/common/diagnostics.ts");

function fixture() {
  const observers = new Map(), timers = new Map(), listeners = new Map(), sent = [], stored = [];
  let now = 0, id = 0;
  const log = createDiagnostics(event => stored.push(event), "webview");
  class Observer {
    static supportedEntryTypes = ["long-animation-frame", "event"];
    constructor(callback) { this.callback = callback; }
    observe({ type }) { observers.set(type, this.callback); }
  }
  const context = {
    PerformanceObserver: Observer,
    setTimeout(callback, ms) { timers.set(++id, { callback, at: now + ms }); return id; },
    clearTimeout(key) { timers.delete(key); },
    addEventListener(type, callback) { listeners.set(type, callback); },
    document: { visibilityState: "visible", addEventListener(type, callback) { listeners.set(type, callback); } }
  };
  runInNewContext(source, context);
  const monitor = context.AgentFactoryPerfMonitor(message => {
    sent.push(message);
    const parsed = parseClientMessage(message);
    assert.ok(parsed);
    log.warn(parsed.event, { detail: parsed.detail });
  }, () => "chat:main");
  return {
    sent, stored, monitor, timers, listeners, context,
    frame(ms = 150) { observers.get("long-animation-frame")({ getEntries: () => [{ startTime: now, duration: ms, scripts: [] }] }); },
    input(target) { observers.get("event")({ getEntries: () => [{ duration: 250, interactionId: 1, startTime: now, processingStart: now + 1, processingEnd: now + 2, name: "click", target: { tagName: "BUTTON", id: target } }] }); },
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > until) break;
        now = next[1].at; timers.delete(next[0]); next[1].callback();
      }
      now = until;
    }
  };
}

function decoded(stored) {
  const complete = [], groups = new Map();
  for (const event of stored) {
    const value = JSON.parse(event.data.detail);
    if (value.format !== "json-fragment") { complete.push(value); continue; }
    const parts = groups.get(value.id) || [];
    assert.equal(parts.length, value.part);
    parts.push(value.fragment);
    groups.set(value.id, parts);
    if (parts.length === value.total) { complete.push(JSON.parse(parts.join(""))); groups.delete(value.id); }
  }
  assert.equal(groups.size, 0, "No fragment is missing after host validation and diagnostics sanitization");
  return complete.flatMap(value => value.entries);
}

test("continuous slow frames flush periodically instead of waiting forever for silence", () => {
  const f = fixture();
  for (let i = 0; i < 10; i++) { f.frame(); f.advance(1000); }
  assert.equal(decoded(f.stored).length, 10);
  assert.equal(f.stored.length, 5);
  assert.equal(f.timers.size, 0);
});

test("long Unicode metadata and multiple batches survive the complete host logging boundary", () => {
  const f = fixture(), target = '한글😀\\"\n'.repeat(2000);
  f.input(target); f.frame(); f.input(target + "끝"); f.monitor.flush();
  assert.ok(f.sent.length > 2);
  assert.ok(f.sent.every(message => message.detail.length <= 2000));
  const entries = decoded(f.stored);
  assert.deepEqual(entries.map(entry => entry.kind), ["input", "frame", "input"]);
  assert.equal(entries[0].target, "button#" + target);
  assert.equal(entries[2].target, "button#" + target + "끝");
  assert.equal(f.timers.size, 0, "Manual flush cancels its outstanding timer");
});

test("page hide flushes the final burst without waiting for a throttled timer", () => {
  const f = fixture(); f.frame();
  f.listeners.get("pagehide")();
  assert.equal(decoded(f.stored).length, 1);
  assert.equal(f.timers.size, 0);
});

test("hiding the document flushes the pending input record", () => {
  const f = fixture(); f.input("prompt");
  f.context.document.visibilityState = "hidden";
  f.listeners.get("visibilitychange")();
  assert.equal(decoded(f.stored)[0].target, "button#prompt");
});
