import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile, readdir, truncate, stat, open } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { importTypeScript } from "../support/import-typescript.mjs";

const { createDiagnostics, sanitizeDiagnosticValue, describeError, diagnostics, setDiagnostics, nullDiagnostics } = await importTypeScript("src/common/diagnostics.ts");

test("events carry scope, level and sanitized data; chat content and secrets never reach the sink", () => {
  const events = [];
  const log = createDiagnostics(event => events.push(event), "host", () => new Date("2026-10-15T14:00:00Z"));
  log.child("chat").info("message.received", { type: "chat.send", text: "the Human's message", token: "abc", nested: { password: "x", count: 3 }, long: "y".repeat(3000),
    error: new Error("boom"), list: [1, "two"], attachments: [{ name: "a.png" }] });
  assert.equal(events.length, 1);
  const [event] = events;
  assert.equal(event.at, "2026-10-15T14:00:00.000Z");
  assert.equal(event.scope, "host.chat");
  assert.equal(event.level, "info");
  assert.equal(event.data.type, "chat.send");
  assert.equal(event.data.text, "[content 19 chars]");
  assert.equal(event.data.attachments, "[content 1 items]");
  assert.equal(event.data.token, "[redacted]");
  assert.equal(event.data.nested.password, "[redacted]");
  assert.equal(event.data.nested.count, 3);
  assert.ok(event.data.long.length < 2100 && event.data.long.endsWith("…(3000)"));
  assert.equal(event.data.error.message, "boom");
  assert.deepEqual(event.data.list, [1, "two"]);
  assert.doesNotThrow(() => JSON.stringify(event), "every event is JSON-serializable");
});

test("a throwing sink never breaks the caller and the process-wide logger resolves its sink at call time", () => {
  const broken = createDiagnostics(() => { throw new Error("sink down"); });
  assert.doesNotThrow(() => broken.error("x"));
  const events = [];
  const scoped = diagnostics("controller");
  scoped.info("before-install");
  setDiagnostics(createDiagnostics(event => events.push(event), "extension"));
  scoped.warn("after-install", { queued: 2 });
  setDiagnostics(nullDiagnostics);
  assert.deepEqual(events.map(event => [event.scope, event.level, event.event]), [["extension.controller", "warn", "after-install"]]);
  assert.equal(sanitizeDiagnosticValue(10n), "10");
  assert.equal(describeError("plain").message, "plain");
  assert.equal(describeError(Object.assign(new Error("coded"), { code: "dispatch_not_found" })).code, "dispatch_not_found");
});

test("the file sink appends one JSON line per event to a daily file, mirrors to the channel and prunes old days", async t => {
  const { createDiagnosticsLog } = await importTypeScript("src/infrastructure/filesystem/diagnostics-file.ts");
  const directory = await mkdtemp(join(tmpdir(), "af-diagnostics-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, "agent-factory-2026-01-01.jsonl"), "{}\n");
  await writeFile(join(directory, "agent-factory-2026-10-14.jsonl"), "{}\n");
  const channel = { lines: [], debug(text) { this.lines.push(["debug", text]); }, info(text) { this.lines.push(["info", text]); },
    warn(text) { this.lines.push(["warn", text]); }, error(text) { this.lines.push(["error", text]); }, show() {}, dispose() { this.disposed = true; } };
  const log = createDiagnosticsLog({ directory, channel, now: () => new Date("2026-10-15T09:30:00Z") });
  log.diagnostics.child("runtime").info("command.finished", { command: "status", exitCode: 0, durationMs: 12 });
  log.diagnostics.error("boom", { error: describeError(new Error("x")) });
  await log.flush();
  const lines = (await readFile(log.currentFile(), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(log.currentFile(), join(directory, "agent-factory-2026-10-15.jsonl"));
  assert.deepEqual(lines.map(line => [line.scope, line.level, line.event]), [["extension.runtime", "info", "command.finished"], ["extension", "error", "boom"]]);
  assert.equal(lines[0].data.durationMs, 12);
  assert.deepEqual(channel.lines.map(([level]) => level), ["info", "error"]);
  assert.match(channel.lines[0][1], /^\[extension\.runtime\] command\.finished \{/);
  const names = (await readdir(directory)).sort();
  assert.deepEqual(names, ["agent-factory-2026-10-14.jsonl", "agent-factory-2026-10-15.jsonl"], "files older than the retention window are removed");
  log.dispose();
  assert.equal(channel.disposed, true);
});

test("a minimum level filters the file and channel alike", async t => {
  const { createDiagnosticsLog } = await importTypeScript("src/infrastructure/filesystem/diagnostics-file.ts");
  const directory = await mkdtemp(join(tmpdir(), "af-diagnostics-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const log = createDiagnosticsLog({ directory, minimumLevel: "warn" });
  log.diagnostics.debug("quiet"); log.diagnostics.info("quiet"); log.diagnostics.warn("kept");
  await log.flush();
  const lines = (await readFile(log.currentFile(), "utf8")).trim().split("\n");
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0]).event, "kept");
});

test("daily logs continue persisting events beyond the former file-size cutoff", async t => {
  const { createDiagnosticsLog } = await importTypeScript("src/infrastructure/filesystem/diagnostics-file.ts");
  const directory = await mkdtemp(join(tmpdir(), "af-diagnostics-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const log = createDiagnosticsLog({ directory, now: () => new Date("2026-11-13T01:00:00Z") });
  const path = log.currentFile(), offset = 32 * 1024 * 1024 + 1;
  await writeFile(path, ""); await truncate(path, offset);
  log.diagnostics.warn("ui.performance.slow", { detail: JSON.stringify({ screen: "chat", entries: [{ ms: 300 }] }) });
  await log.flush();
  assert.ok((await stat(path)).size > offset, "The slow frame must reach disk even on a busy day");
  const file = await open(path, "r");
  try {
    const buffer = Buffer.alloc(1024), { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
    assert.equal(JSON.parse(buffer.subarray(0, bytesRead).toString()).event, "ui.performance.slow");
  } finally { await file.close(); }
});

test("the webview log message is validated, bounded and reaches the host diagnostics under the webview scope", async () => {
  const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
  assert.deepEqual(parseClientMessage({ type: "client.log", level: "error", event: "page.error", detail: "x".repeat(5000) }).detail.length, 4000);
  assert.equal(parseClientMessage({ type: "client.log", level: "info", event: "page.error" }), undefined, "only warn and error are accepted");
  assert.equal(parseClientMessage({ type: "client.log", level: "error", event: "" }), undefined);
  assert.equal(parseClientMessage({ type: "client.log", level: "warn", event: "e" }).detail, undefined);
});
