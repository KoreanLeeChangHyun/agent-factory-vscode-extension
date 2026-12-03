import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { allowed, compare, inspectLayout, knownPlace, zoneOf } from "../../scripts/check-boundaries.mjs";
import { readChatSourceSync } from "../support/chat-source.mjs";

// Characterization of the contracts every migration unit must keep (refactoring phase 1, 2026-12-01): webview↔host
// message names, persisted keys and fields, and the webview script load order. Each is read from where it is spelled,
// wherever a unit moves it, and compared with the snapshot recorded before the move. Record again only for a
// deliberate, reviewed contract change: AF_RECORD_CHARACTERIZATION=1 node --test tests/unit/characterization-contracts.test.mjs
const extension = new URL("../../", import.meta.url);
const snapshotUrl = new URL("../support/characterization-snapshot.json", import.meta.url);
const read = path => readFileSync(new URL(path, extension), "utf8");
const list = (directory, suffix) => readdirSync(new URL(directory, extension), { recursive: true })
  .filter(name => name.endsWith(suffix)).sort().map(name => `${directory}/${name}`);

/** Message type names spelled in src/protocol (unions, validator allow-list and parsers). */
function protocolMessageTypes() {
  const names = new Set();
  for (const file of list("src/protocol", ".ts")) {
    for (const match of read(file).matchAll(/["']([a-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9-]*)+)["']/g)) names.add(match[1]);
  }
  return [...names].sort();
}

/** Keys the host persists or exposes: Memento keys, setContext keys, settings, commands and views (agentFactory.*). */
function hostKeys() {
  const names = new Set();
  for (const file of list("src", ".ts")) {
    for (const match of read(file).matchAll(/["'`](agentFactory\.[A-Za-z0-9_.:-]*)/g)) names.add(match[1]);
  }
  return [...names].sort();
}

/** Top-level fields of the webview's persisted state object (the argument of persistenceSnapshot in persistNow). */
function webviewPersistedFields() {
  const source = readChatSourceSync();
  const start = source.indexOf("{", source.indexOf("const next = persistenceSnapshot("));
  assert.ok(start > 0, "persistNow's persistenceSnapshot call was not found");
  const fields = [];
  let depth = 0, quote = null, expectKey = true;
  for (let index = start; index < source.length; index++) {
    const char = source[index];
    if (quote) { if (char === "\\") index++; else if (char === quote) quote = null; continue; }
    if (char === '"' || char === "'" || char === "`") { quote = char; continue; }
    if ("({[".includes(char)) { depth++; if (depth === 1) expectKey = true; continue; }
    if (")}]".includes(char)) { depth--; if (depth === 0) break; continue; }
    if (depth === 1 && char === ",") { expectKey = true; continue; }
    if (depth === 1 && expectKey && /[A-Za-z_$]/.test(char)) {
      const key = /^[A-Za-z_$][\w$]*(?=\s*:)/.exec(source.slice(index))?.[0];
      if (key) { fields.push(key); index += key.length - 1; }
      expectKey = false;
    }
  }
  return fields.sort();
}

/** Script load order of every webview template: modules register on a global in this order. */
function templateScripts() {
  return Object.fromEntries(list("templates", ".html").map(file =>
    [file, [...read(file).matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map(match => match[1])]));
}

const observed = () => ({ protocolMessageTypes: protocolMessageTypes(), hostKeys: hostKeys(),
  webviewPersistedFields: webviewPersistedFields(), templateScripts: templateScripts() });

if (process.env.AF_RECORD_CHARACTERIZATION === "1") writeFileSync(snapshotUrl, JSON.stringify(observed(), null, 1) + "\n");
const snapshot = JSON.parse(readFileSync(snapshotUrl, "utf8"));
const current = observed();

for (const name of Object.keys(snapshot)) {
  test(`contract unchanged: ${name}`, () => {
    assert.deepEqual(current[name], snapshot[name]);
  });
}

test("boundary rules: features meet at their public entry; vscode stays in adapters; protocol depends on common only", () => {
  assert.equal(zoneOf("src/modules/chat/session-controller.ts"), "module:chat");
  assert.equal(zoneOf("src/infrastructure/vscode/chat/panels/chat-panel-manager.ts"), "infrastructure");
  assert.equal(allowed("src/modules/chat-queue/queue.ts", "src/modules/decisions/index.ts"), true);
  assert.equal(allowed("src/modules/chat-queue/queue.ts", "src/modules/decisions/gate.ts"), false);
  assert.equal(allowed("src/modules/chat-queue/queue.ts", "vscode"), false);
  assert.equal(allowed("src/infrastructure/vscode/chat/panel.ts", "vscode"), true);
  assert.equal(allowed("src/infrastructure/vscode/chat/panel.ts", "src/modules/chat-queue/queue.ts"), false);
  assert.equal(allowed("src/protocol/messages.ts", "src/common/types/attachment.ts"), true);
  assert.equal(allowed("src/protocol/messages.ts", "src/modules/chat/chat-state.ts"), false);
  assert.equal(allowed("src/common/run-status.ts", "static/js/rules/run-status.js"), true);
  assert.equal(allowed("src/core/container.ts", "src/infrastructure/vscode/chat/panels/chat-panel-manager.ts"), true);
});

test("boundary ratchet: new violations and grown files fail; fixed entries must be removed", () => {
  const empty = { imports: [], cycles: [], statusSets: [], crossScripts: [], sizes: {} };
  assert.deepEqual(compare({ ...empty, imports: ["a -> b"] }, { ...empty }).errors, ["new imports violation: a -> b"]);
  assert.deepEqual(compare({ ...empty }, { ...empty, imports: ["a -> b"] }).errors, ["fixed imports entry still recorded (run --update): a -> b"]);
  assert.deepEqual(compare({ ...empty, sizes: { f: 900 } }, { ...empty, sizes: { f: 850 } }).errors, ["oversized file grew: f has 900 lines (recorded ceiling 850)"]);
  assert.deepEqual(compare({ ...empty, sizes: { f: 820 } }, { ...empty, sizes: { f: 850 } }).errors, []);
});

test("layout rules: known roots and depths, prefixed-sibling groups, crowded directories, feature entries", () => {
  assert.equal(knownPlace("src/modules/chat-panels/tabs/order.ts"), true);
  assert.equal(knownPlace("src/modules/chat-panels/tabs/deep/order.ts"), false);
  assert.equal(knownPlace("src/modules/ChatPanels/host.ts"), false);
  assert.equal(knownPlace("src/helpers/x.ts"), false);
  assert.equal(knownPlace("src/infrastructure/vscode/chat/panels/tabs.ts"), true);
  assert.equal(knownPlace("static/js/chat/panels/session-tabs.js"), true);
  assert.equal(knownPlace("static/js/chat/panels/tabs/x.js"), false);
  assert.equal(knownPlace("static/js/control/docs/list.js"), true);
  assert.equal(knownPlace("static/js/viewers/archify/viewer.js"), true);
  assert.equal(knownPlace("static/js/shared/localization.js"), true);
  assert.equal(knownPlace("static/js/misc/a.js"), false);
  assert.equal(knownPlace("static/css/base/theme.css"), true);
  assert.equal(knownPlace("tests/unit/chat-panels/a.test.mjs"), false);
  const many = Array.from({ length: 13 }, (_, i) => `src/modules/big/f${i}.ts`);
  const found = inspectLayout(["src/modules/chat-queue/index.ts", "src/modules/chat-queue/queue-a.ts", "src/modules/chat-queue/queue-b.ts",
    "src/modules/chat-queue/queue-c.ts", "src/modules/bare/host.ts", "tests/unit/queue-a.test.mjs", "tests/unit/queue-b.test.mjs",
    "tests/unit/queue-c.test.mjs", "src/stray.ts", ...many]);
  assert.deepEqual(found.strayFiles, ["src/stray.ts"]);
  assert.deepEqual(found.missingEntries, ["src/modules/bare", "src/modules/big"]);
  assert.deepEqual(found.prefixGroups, { "src/modules/chat-queue/queue-*": 3 });
  assert.deepEqual(found.crowdedDirs, { "src/modules/big": 13 });
  const empty = { imports: [], cycles: [], statusSets: [], crossScripts: [], sizes: {} };
  assert.deepEqual(compare({ ...empty, prefixGroups: { "d/q-*": 3 } }, { ...empty }).errors,
    ["new prefixed-sibling group (make it a folder): d/q-* has 3 files (groups start at 3)"]);
  assert.deepEqual(compare({ ...empty, crowdedDirs: { d: 14 } }, { ...empty, crowdedDirs: { d: 13 } }).errors,
    ["crowded directory (split into sub-feature folders) grew: d has 14 code files (recorded ceiling 13)"]);
  assert.deepEqual(compare({ ...empty }, { ...empty, crowdedDirs: { d: 13 } }).errors,
    ["crowdedDirs entry is within the limit or gone; remove its ceiling (run --update): d"]);
});
