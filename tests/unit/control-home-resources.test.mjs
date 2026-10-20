import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { ControlHomeResources } = await importTypeScript("src/infrastructure/vscode/windows/control-home-resources.ts");
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");

test("home preferences serialize writes across projects, survive reload and retain all visits", async () => {
  const state = {};
  const store = { get: key => state[key], update: async (key, value) => { await new Promise(resolve => setImmediate(resolve)); state[key] = structuredClone(value); } };
  let home = new ControlHomeResources(store);
  const doc = { kind: "document", source: "project", path: "docs/design.md", title: "Design", detail: "docs/design.md" };
  const note = { kind: "note", scope: "workspace", id: "note", title: "Note", detail: "Workspace" };
  await Promise.all([home.pin("/A", doc, true), home.visit("/A", note), home.pin("/B", note, true)]);
  home = new ControlHomeResources(store);
  assert.deepEqual((await home.snapshot("/A", [{ ...doc, title: "Renamed" }])).pinned, [{ ...doc, title: "Renamed" }]);
  assert.deepEqual((await home.snapshot("/B")).recent, []);
  assert.deepEqual((await home.snapshot("/B")).pinned, [note]);
  for (let index = 0; index < 75; index++) await home.visit("/A", { ...note, id: String(index) });
  await home.visit("/A", note);
  assert.equal((await home.snapshot("/A")).recent.length, 76);
  assert.equal((await home.snapshot("/A")).recent[0].id, "note");
  await home.pin("/A", doc, false);
  assert.deepEqual((await home.snapshot("/A")).pinned, []);
  assert.equal((await home.snapshot("/B")).pinned.length, 1);
});

test("home protocol validates actions and explicit successful document visits", () => {
  for (const input of [
    { type: "control.home.pin", key: "doc", pinned: "true" },
    { type: "control.home.open", key: "" },
    { type: "control.home.settings", section: "unknown" },
    { type: "control.home.visit", scope: "other", id: "note" },
    { type: "docs.read.request", source: "project", path: "docs/a.md", requestId: 1, recordRecent: "true" }
  ]) assert.equal(parseClientMessage(input), undefined);
  const visit = { type: "docs.read.request", source: "project", path: "docs/a.md", requestId: 1, recordRecent: true };
  assert.deepEqual(parseClientMessage(visit), visit);
  assert.deepEqual(parseClientMessage({ type: "control.home.settings", section: "providers" }), { type: "control.home.settings", section: "providers" });
});
