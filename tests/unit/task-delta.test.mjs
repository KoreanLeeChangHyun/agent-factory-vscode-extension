import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { ProjectTaskTracker } = await importTypeScript("src/modules/control-center/task-delta.ts");
const brief = (id, status = "active", runUpdatedAt = "2026-12-08T00:00:00Z") => ({ id, title: id, status, tasks: [{ id: "t-" + id, runs: [{ runId: "r-" + id, status, updatedAt: runUpdatedAt }] }] });
const fields = { helperNumbers: {}, team: { status: "ok", workers: [] } };
// Fresh objects on every read, as the host's reader returns them.
const read = list => structuredClone(list);

test("the first post is whole; later posts carry only changed briefs, the order when it changed, and changed fields", () => {
  const tracker = new ProjectTaskTracker();
  const first = tracker.next(read([brief("a"), brief("b")]), fields);
  assert.equal(first.type, "project.tasks");
  assert.deepEqual(first.entries.map(entry => entry.id), ["a", "b"]);
  assert.deepEqual(first.team, fields.team);
  assert.equal(tracker.hasPosted, true);
  assert.deepEqual(tracker.next(read([brief("a"), brief("b")]), fields), { type: "project.tasks.unchanged" });
  // A nested change (a run's updatedAt) is a change of that brief only.
  const nested = tracker.next(read([brief("a"), brief("b", "active", "2026-12-08T00:00:05Z")]), fields);
  assert.equal(nested.type, "project.tasks.delta");
  assert.equal(nested.base, first.version);
  assert.deepEqual(nested.changed.map(entry => entry.id), ["b"]);
  assert.equal(nested.order, undefined);
  assert.equal(nested.set, undefined);
  // Addition, reorder and removal send the order; a removed brief needs nothing else.
  const moved = tracker.next(read([brief("c"), brief("b", "active", "2026-12-08T00:00:05Z")]), fields);
  assert.equal(moved.base, nested.version);
  assert.deepEqual(moved.changed.map(entry => entry.id), ["c"]);
  assert.deepEqual(moved.order, ["c", "b"]);
  // Fields beside the list: a changed value is set, a dropped one is cleared.
  const roster = tracker.next(read([brief("c"), brief("b", "active", "2026-12-08T00:00:05Z")]), { helperNumbers: { c: { w: 1 } } });
  assert.deepEqual(roster.changed, []);
  assert.deepEqual(roster.set, { helperNumbers: { c: { w: 1 } } });
  assert.deepEqual(roster.cleared, ["team"]);
});

test("the basis changes exactly when the list content changes, independent of posting", () => {
  const tracker = new ProjectTaskTracker();
  const basis = tracker.observe(read([brief("a")]));
  assert.equal(tracker.observe(read([brief("a")])), basis, "an identical read keeps the basis");
  const changed = tracker.observe(read([brief("a", "completed")]));
  assert.notEqual(changed, basis);
  assert.equal(tracker.observe(read([brief("a", "completed")])), changed);
  assert.notEqual(tracker.observe(read([brief("a", "completed"), brief("b")])), changed, "an addition changes the basis");
});

test("a reset (reload, resync, error, failed post) makes the next post whole; unkeyed lists are always whole", () => {
  const tracker = new ProjectTaskTracker();
  tracker.next(read([brief("a")]), fields);
  tracker.reset();
  assert.equal(tracker.hasPosted, false);
  const again = tracker.next(read([brief("a")]), fields);
  assert.equal(again.type, "project.tasks");
  assert.deepEqual(again.entries.map(entry => entry.id), ["a"]);
  const duplicate = new ProjectTaskTracker();
  assert.equal(duplicate.next([brief("a"), brief("a")], fields).type, "project.tasks");
  assert.equal(duplicate.next([brief("a"), brief("a")], fields).type, "project.tasks", "duplicate IDs cannot be keyed and post whole");
});

test("a reader that keeps unchanged brief objects is compared without serializing them again", () => {
  const tracker = new ProjectTaskTracker();
  const a = brief("a"), b = brief("b");
  tracker.next([a, b], fields);
  const original = JSON.stringify;
  let calls = 0;
  JSON.stringify = (...args) => { calls++; return original(...args); };
  try {
    const delta = tracker.next([a, brief("b", "completed")], fields);
    assert.deepEqual(delta.changed.map(entry => entry.id), ["b"]);
  } finally { JSON.stringify = original; }
  // One serialization for the new brief plus one per field beside the list; the kept brief is not serialized.
  assert.equal(calls, 1 + Object.keys(fields).length);
});
