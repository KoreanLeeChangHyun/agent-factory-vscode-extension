import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { importTypeScript } from "../support/import-typescript.mjs";

const source = await readFile(new URL("../../static/js/chat/helpers/task-flow.js", import.meta.url), "utf8");
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));

test("workflow answer compatibility still validates exact decision identity without an inline card form", async () => {
  const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
  const answer = { type: "workflow.answer", workAgentId: "work-1", loopId: "loop-1",
    decisionId: "decision-1", questionHash: "a".repeat(64), answer: "Use the existing target." };
  assert.deepEqual(parseClientMessage(answer), answer);
  for (const invalid of [{ questionHash: "bad" }, { answer: " " }, { decisionId: "../other" }]) {
    assert.equal(parseClientMessage({ ...answer, ...invalid }), undefined);
  }
});

test("preserved or partial integration never uses the overall completed label", () => {
  const context = { t: key => key };
  runInNewContext(section("  function finishedLabel(", "  function createTaskRow("), context);
  const work = { id: "task-1", sessionRole: "work" }, done = { kind: "done", selected: work };
  for (const integration of ["preserved", "partial", "checking"]) {
    assert.equal(context.finishedLabel({ integrationTaskId: "task-1", completion: { integration } }, work, done).text, "flow.integration." + integration);
  }
  assert.equal(context.finishedLabel({ integrationTaskId: "task-1", completion: { integration: "completed" } }, work, done), undefined);
  assert.equal(context.finishedLabel({ integrationTaskId: "task-1", completion: { integration: "partial" } }, work, { kind: "working", selected: work }), undefined,
    "a task at work is not named by its integration");
  assert.equal(context.finishedLabel({ integrationTaskId: "task-1", completion: { integration: "partial" } }, work,
    { kind: "done", selected: { id: "task-1", sessionRole: "verification" } }), undefined, "a Verification stage is not the integration");
});
