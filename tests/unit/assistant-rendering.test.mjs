import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";
import { readFileSync } from "node:fs";

// The chat and the control center's performer results share this helper from the Markdown module.
const script = readFileSync(new URL("../../static/js/chat/timeline/markdown.js", import.meta.url), "utf8");
const helper = script.slice(script.indexOf("  function stripProposalMarks("), script.indexOf("  /** An answer's body"));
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

// Proposal numbers were removed (Human 2026-11-19, message f95610ed): a [[proposal: ...]] or [[topic: ...]] mark in a new
// or stored answer shows as plain text, never as a number badge or the raw mark.
test("proposal and topic marks render as plain text without numbers", () => {
  const answer = "[[topic: #12 캐시 정리]]\n\n1. [[proposal: x]] 캐시를 지웁니다.\n2. [[proposal: 재시작]] **재시작** 후 확인합니다.\n" +
    "- [[proposal:  ]] 빈 제목\n\n```md\n[[proposal: 코드 예제]]\n```";
  const shown = context.assistantDisplayText(answer);
  assert.equal(shown, "캐시 정리\n\n1. x 캐시를 지웁니다.\n2. **재시작** 후 확인합니다.\n- 빈 제목\n\n```md\n[[proposal: 코드 예제]]\n```");
  assert.doesNotMatch(shown.replace(/```[\s\S]*```/, ""), /\[\[|#12|#\d+-\d+/);
  assert.equal(context.assistantDisplayText("### [[proposal: 단독 제안]]"), "### 단독 제안");
  assert.equal(context.assistantDisplayText("[[topic: #3]]\n본문"), "\n본문");
  const envelope = JSON.stringify({ decisionKind: null, resultPath: "/tmp/result.md", resultText: "- [[proposal: 선택지]] 설명", status: "completed" });
  assert.equal(context.assistantDisplayText(envelope), "- 선택지 설명");
  assert.equal(context.assistantDisplayText("plain [x] text"), "plain [x] text");
});

const documents = {};
vm.runInNewContext(readFileSync(new URL("../../static/vendor/markdown-it.min.js", import.meta.url), "utf8"), documents);
vm.runInNewContext(readFileSync(new URL("../../static/js/work-documents.js", import.meta.url), "utf8"), documents);
const markdown = documents.markdownit();
const reportBody = "## Summary\n\n완료했습니다.\n\n## Results\n\n| 기준 | 상태 |\n|---|---|\n| 결과물 생성 | 완료 |\n\n## Evidence\n\n[파일](/workspace/result.txt)\n\n## Follow-up\n\n없음";
const reportText = "Title: 결과물 생성\n\n" + reportBody;
const parseReport = text => documents.AgentFactoryWorkDocuments.report(text, markdown);

test("a relayed report retains its introduction separately from the complete report body", () => {
  for (const introduction of ["", "작업을 완료했습니다. 아래는 [수행자 결과 원문](/workspace/report.md)입니다.\n\n", "## 진행 결과\n\n작업을 완료했습니다.\n\n"]) {
    const report = parseReport(introduction + reportText);
    assert.ok(report, 'A standalone report can follow relay prose');
    assert.equal(report.title, "결과물 생성");
    assert.equal(report.before || "", introduction);
    assert.equal(report.body, reportBody);
  }
});

test("report examples and incomplete section sets remain ordinary Markdown", () => {
  for (const text of [
    "예시입니다.\n\n```markdown\n" + reportText + "\n```",
    reportText.split("\n").map(line => "> " + line).join("\n"),
    "Title: 일반 답변\n\n## Summary\n\n요약만 있습니다.",
    "Title: 예시\n\n```markdown\n" + reportBody + "\n```",
    reportText + "\n\n## Other\n\n별도 본문"
  ]) assert.equal(parseReport(text), undefined);
});

test("report headings follow the display language without rewriting source or examples", () => {
  vm.runInNewContext(readFileSync(new URL("../../static/js/localization.js", import.meta.url), "utf8"), documents);
  const source = reportText.replace("완료했습니다.", "Summary stays in prose.\n\n### Evidence\n\n```markdown\n## Results\n```\n\n> ## Follow-up");
  const render = (text, language) => documents.AgentFactoryWorkDocuments.report(text, markdown, {},
    key => documents.AgentFactoryI18n.format(key, language));
  const korean = render(source, "ko");
  assert.equal(korean.body, source.slice(source.indexOf("## Summary")));
  const headings = markdown.parse(korean.displayBody, {}).filter(token => token.type === "inline" &&
    ["요약", "결과", "근거", "후속 조치"].includes(token.content)).map(token => token.content);
  assert.deepEqual(Array.from(headings), ["요약", "결과", "근거", "후속 조치"]);
  assert.match(korean.displayBody, /Summary stays in prose/);
  assert.match(korean.displayBody, /### Evidence/);
  assert.match(korean.displayBody, /```markdown\n## Results\n```/);
  assert.match(korean.displayBody, /> ## Follow-up/);
  assert.equal(render(source, "en").displayBody, korean.body);
  assert.equal(render("Title: 결과물 생성\n\n" + korean.displayBody, "en").displayBody, korean.body);
  for (const newline of ["\n", "\r\n"]) {
    const setext = reportText.replaceAll(/## (Summary|Results|Evidence|Follow-up)/g, "$1\n-------").replaceAll("\n", newline);
    const report = render(setext, "ko");
    assert.ok(report);
    assert.match(report.displayBody, /요약\r?\n-------/);
    assert.equal(report.body, setext.slice(setext.indexOf("Summary")));
  }
});
