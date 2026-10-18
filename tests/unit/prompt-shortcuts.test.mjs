import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

// Personal prompts preserve their full text and support descriptions without breaking older saved shortcuts.
const { PromptShortcutStore } = await importTypeScript("src/infrastructure/vscode/settings/prompt-shortcut-store.ts");
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
function memory() { const values = new Map(); return { get: key => structuredClone(values.get(key)), update: async (key, value) => { values.set(key, structuredClone(value)); } }; }

test("shortcuts are stored whole, survive a new store and never silently overwrite", async () => {
  const storage = memory();
  const store = new PromptShortcutStore(storage);
  const body = "첫 줄\n" + "긴 본문 😀 ".repeat(40000) + "\n  끝 공백  ";
  const saved = await store.save({ id: "a1", name: "  회의 요약 ", body, revision: 0 });
  assert.equal(saved.body, body, "no length limit and no trimming");
  assert.equal(saved.name, "  회의 요약 ");
  const reopened = new PromptShortcutStore(storage);
  assert.deepEqual((await reopened.list()).map(item => [item.id, item.body.length]), [["a1", body.length]]);
  await assert.rejects(reopened.save({ id: "b2", name: "회의 요약", body: "x", revision: 0 }), error => error.code === "name_taken");
  await assert.rejects(reopened.save({ id: "a1", name: "회의 요약", body: "stale", revision: 0 }), error => error.code === "changed");
  await assert.rejects(reopened.save({ id: "c3", name: " ", body: "x", revision: 0 }), error => error.code === "name_required");
  await assert.rejects(reopened.save({ id: "c3", name: "n", body: "\n ", revision: 0 }), error => error.code === "body_required");
  const edited = await reopened.save({ id: "a1", name: "회의 요약", body: "새 본문", revision: 1 });
  assert.equal(edited.revision, 2);
  const described = await reopened.save({ ...edited, description: "  결정 사항과 후속 작업  " });
  assert.equal(described.description, "  결정 사항과 후속 작업  ");
  assert.equal((await new PromptShortcutStore(storage).list())[0].description, described.description);
  await assert.rejects(reopened.delete("a1", 1), error => error.code === "changed");
  await reopened.delete("a1", 3);
  assert.deepEqual(await new PromptShortcutStore(storage).list(), []);
});

test("shortcut messages are validated without limiting or changing the text", () => {
  const long = "본문".repeat(100000);
  assert.deepEqual(parseClientMessage({ type: "promptShortcuts.save", shortcut: { id: "a1", name: " 이름 ", body: long, revision: 0 } }),
    { type: "promptShortcuts.save", shortcut: { id: "a1", name: " 이름 ", body: long, revision: 0 } });
  assert.equal(parseClientMessage({ type: "promptShortcuts.save", shortcut: { id: "../x", name: "n", body: "b", revision: 0 } }), undefined);
  const described = { type: "promptShortcuts.save", shortcut: { id: "a1", name: " 이름 ", description: "  설명  ", body: long, revision: 0 } };
  assert.deepEqual(parseClientMessage(described), described);
  assert.equal(parseClientMessage({ ...described, shortcut: { ...described.shortcut, description: 123 } }), undefined);
  assert.deepEqual(parseClientMessage({ type: "promptShortcuts.delete", id: "a1", revision: 2 }), { type: "promptShortcuts.delete", id: "a1", revision: 2 });
  assert.deepEqual(parseClientMessage({ type: "promptShortcuts.list" }), { type: "promptShortcuts.list" });
});
