import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";
import { readFileSync } from "node:fs";

// The chat and the control center's performer results share this helper from the Markdown module.
const script = readFileSync(new URL("../../static/js/chat/markdown.js", import.meta.url), "utf8");
const helper = script.slice(script.indexOf("  function assistantDisplayText("), script.indexOf("  /** An answer's body"));
const context = {};
vm.runInNewContext(helper, context);

test("managed result envelopes render only resultText", () => {
  const envelope = JSON.stringify({
    decisionKind: null,
    resultPath: "/runtime/projects/example/agents/main/runs/run/result.md",
    resultText: "진행 상황만 표시",
    status: "completed"
  });
  assert.equal(context.assistantDisplayText(envelope), "진행 상황만 표시");
  assert.equal(context.assistantDisplayText("- " + envelope), "진행 상황만 표시");
  assert.equal(context.assistantDisplayText("• " + envelope), "진행 상황만 표시");
  for (const decisionScope of [null, "task-execution", "scope-expansion", "external-prerequisite"]) {
    assert.equal(context.assistantDisplayText(JSON.stringify({ ...JSON.parse(envelope), decisionScope })), "진행 상황만 표시");
  }
});

test("ordinary JSON and malformed envelopes remain source-faithful", () => {
  for (const value of [
    '{"answer":"visible JSON"}',
    '{"status":"completed","resultText":"missing path"}',
    '{"status":"completed","resultPath":"/tmp/result.md","resultText":"answer","extra":true}',
    '{"status":"completed","resultPath":"/tmp/result.md","resultText":"answer","decisionScope":"unknown"}',
    '- {"answer":"visible JSON list item"}',
    "{not json",
    "plain text"
  ]) assert.equal(context.assistantDisplayText(value), value);
});
