import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";
const { readProjectSessions } = await importTypeScript("src/infrastructure/agent-factory/runtime/project-sessions.ts");
const session = (agentId, extra = {}) => ({ agentId, role: "main", conversationId: "current", ...extra });
function fixture(records) {
  const reads = [];
  return { reads, reader: {
    runs: async agentId => Object.keys(records[agentId] || {}),
    state: async (agentId, runId) => { reads.push([agentId, runId]); return { agentId, runId, conversationId: "current", acceptedAt: runId, ...records[agentId][runId] }; }
  } };
}
test("closed project sessions retain every active execution, coalesce internal Main contexts and retire cleared conversations", async () => {
  const f = fixture({ main: { r1: { status: "running" }, r2: { status: "completed" }, r0: { status: "unknown", conversationId: "old" } },
    "main-c1": { r3: { status: "needs-human-decision", conversationId: "internal-current", acceptedAt: "2026-10-22" } }, "main-c2": { r4: { status: "running", conversationId: "old", acceptedAt: "2026-10-20" } },
    closed: { r5: { status: "running" } }, archived: { r6: { status: "running" } } });
  const rows = await readProjectSessions([session("main", { conversationStartedAt: "2026-10-21" }), session("main-c1", { conversationId: "internal-current" }), session("main-c2", { conversationId: "old" }), session("closed"), session("archived", { archived: true })], f.reader);
  assert.deepEqual(rows.map(r => [r.agentId, r.sessionId, r.runId, r.latest, r.active]).sort(), [
    ["closed", "closed", "r5", true, true], ["main", "main", "r1", false, true], ["main", "main", "r2", true, false], ["main-c1", "main", "r3", true, false]
  ]);
  assert.ok(!f.reads.some(([id]) => ["archived"].includes(id)));
});
test("metadata reader includes sessions beyond historical list limits and propagates unavailable current status", async () => {
  const agents = Array.from({ length: 1005 }, (_, i) => session("main-" + i));
  const reader = { runs: async () => ["run"], state: async agentId => ({ agentId, runId: "run", conversationId: "current", status: "running" }) };
  assert.equal((await readProjectSessions(agents, reader)).length, agents.length);
  await assert.rejects(readProjectSessions([session("main")], { ...reader, state: async () => { throw Error("read denied"); } }), /read denied/);
  await assert.rejects(readProjectSessions([session("main")], { ...reader, state: async () => ({ agentId: "main", runId: "run", conversationId: "current", status: "unknown" }) }), /unavailable/);
  await assert.rejects(readProjectSessions([session("../outside")], reader), /identity/);
});

test("accepted and queued runs remain active while a finished record never does", async () => {
  const f = fixture({ main: { r1: { status: "accepted" }, r2: { status: "queued" }, r3: { status: "running", finishedAt: "2026-10-21" } } });
  const rows = await readProjectSessions([session("main")], f.reader);
  assert.deepEqual(rows.filter(row => row.active).map(row => row.runId), ["r2", "r1"]);
  assert.equal(rows.find(row => row.runId === "r3").active, false);
});
