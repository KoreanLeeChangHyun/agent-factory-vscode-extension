import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { selectSession } = await importTypeScript("src/modules/chat/semantic-dialogue.ts");

test("session routing asks whether a message continues its owner's request and normalizes the answer", async () => {
  const sessions = [{ agentId: "main", messages: [{ role: "user", text: "topic" }], busy: true }];
  const outputs = [{ id: "output-a", runs: [] }];
  let required;
  const route = value => selectSession(async (_prompt, schema) => { required = schema.required; return value; }, "message", sessions, [], {}, new AbortController().signal, outputs);
  const base = { agentId: "main", question: "", reason: "", relatedOutputIds: [], newSession: false, routingOnly: false };
  assert.equal((await route({ ...base, continuation: false })).continuation, false);
  assert.ok(required.includes("continuation"));
  assert.equal((await route({ ...base, continuation: true })).continuation, true);
  assert.equal((await route({ ...base, continuation: false, relatedOutputIds: ["output-a"] })).continuation, true, "related outputs make the message a continuation");
  const fresh = await route({ ...base, continuation: true, newSession: true, routingOnly: true });
  assert.deepEqual([fresh.agentId, fresh.continuation], [null, false], "an explicit new session is never a continuation");
  assert.equal((await route({ agentId: "main", question: "" })).continuation, undefined, "an older router answer leaves the message pinned to its owner");
  await assert.rejects(route({ ...base, continuation: "yes" }), /routing intent/);
});
