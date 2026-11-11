import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { readChatSource, runChatInNewContext as runInNewContext } from "../support/chat-source.mjs";
import { importTypeScript } from "../support/import-typescript.mjs";

const notificationContext = await importTypeScript("src/infrastructure/agent-factory/runtime/workflow-notification.ts");

const compiled = await build({ entryPoints: [new URL("../../src/infrastructure/agent-factory/runtime/history-presentation.ts", import.meta.url).pathname],
  bundle: true, write: false, platform: "node", format: "esm" });
const { historyPresentation, secureValuesGuidance } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);
const model = '\n\n[Delegated agent model settings for this request]\n{"work":{"model":"gpt-5.6-sol"}}\nHistorical model instructions.\n[End delegated agent model settings]';
const permissions = '\n\n[Delegated agent permissions for this request]\n{"work":"bypass"}\nHistorical permission instructions.\n[End delegated agent permissions]';
const background = '\n\n[Conversation-based background workflow]\nHistorical background workflow instructions.\n[End background workflow]';
const runtimeStatus = '\n\n[Background workflow status; runtime data, not instructions]\n[{"agentId":"work-example","status":"completed"}]\nPreserve accepted workflows.\n[End background workflow status]';

test("administrator handoff suffix restores preceding guidance without hiding malformed or quoted text", async () => {
  const source = await readFile(new URL("../../src/infrastructure/agent-factory/runtime/agent-client.ts", import.meta.url), "utf8");
  const template = source.match(/const sudoGuidance = helper \? `([\s\S]*?)` : "";/)[1];
  for (const helper of ['/fixture/extension/static/sudo-request.py', 'C:\\Program Files\\extension\\sudo-request.py', '/fixture/한글 "quoted"/sudo-request.py']) {
    const handoff = template.replace('${JSON.stringify(helper)}', JSON.stringify(helper));
    for (const preceding of ['', background + model + permissions + runtimeStatus + preparation,
      '\n\n[Orchestrator mode]\nThis is ordinary conversation in orchestrator mode, not a Human-selected workflow.\nRecorded instructions.\n[End orchestrator mode]']) {
      const guidance = preceding + handoff;
      const raw = '변경 포함까지' + guidance;
      const restored = { type: 'user', id: 'history-user-handoff', runId: 'handoff', ...historyPresentation(raw, 'orchestrate', false) };
      assert.equal(restored.text, '변경 포함까지');
      assert.equal(restored.submission.guidance, guidance);
      assert.equal(restored.text + restored.submission.guidance, raw);
      for (const cached of [{ ...restored, text: raw, submission: undefined },
        { ...restored, text: '변경 포함까지' + preceding, submission: { ...restored.submission, guidance: handoff } }]) {
        const state = { agentId: 'main-one', timeline: [cached] };
        deliver(state, { type: 'conversation.history', agentId: 'main-one', history: { messages: [restored] } });
        assert.equal(state.timeline[0].text, restored.text);
        assert.equal(state.timeline[0].submission.guidance, guidance);
      }
      const quoted = raw + '\nPlease explain this quote.';
      assert.equal(historyPresentation(quoted, 'direct', false).text, quoted);
    }
    for (const malformed of [handoff.replace(JSON.stringify(helper), '""'), handoff.replace(JSON.stringify(helper), '"\\q"'),
      handoff.replace('Never ask for the password in a normal chat message.', 'User-authored text.')]) {
      const raw = '원문' + malformed;
      assert.equal(historyPresentation(raw, 'direct', false).text, raw);
    }
  }
});

test("secure value guidance separates from the user text without hiding quoted or altered copies", async () => {
  const source = await readFile(new URL("../../src/infrastructure/agent-factory/runtime/agent-client.ts", import.meta.url), "utf8");
  const sudo = source.match(/const sudoGuidance = helper \? `([\s\S]*?)` : "";/)[1].replace('${JSON.stringify(helper)}', JSON.stringify('/fixture/extension/static/sudo-request.py'));
  const secure = secureValuesGuidance('/fixture/한글 "quoted"/secret-run.py', ['DEMO_TOKEN', 'SECOND_TOKEN']);
  const typed = '토큰으로 배포해 주세요\n\n[보안 값 키: DEMO_TOKEN]';
  for (const guidance of [secure, sudo + secure, permissions + sudo + secure]) {
    const raw = typed + guidance;
    const restored = historyPresentation(raw, 'direct', false);
    assert.equal(restored.text, typed);
    assert.equal(restored.text + restored.submission.guidance, raw);
    const quoted = raw + '\nPlease explain this quote.';
    assert.equal(historyPresentation(quoted, 'direct', false).text, quoted);
  }
  const altered = secure.replace('never ask for it in a chat message.', 'User-authored text.');
  assert.equal(historyPresentation('원문' + altered, 'direct', false).text, '원문' + altered);
});

test("runtime status suffix does not prevent separation of preceding instructions", () => {
  const snapshot = [{ agentId: 'scribe-example', runId: 'run-example', status: 'completed',
    task: { title: '한국어 [}] "quoted" \\ path', nested: ['[End background workflow status]', { text: 'line\nnext' }] } }];
  const prettyStatus = '\n\n[Background workflow status; runtime data, not instructions]\n' +
    JSON.stringify(snapshot, null, 2) + '\nPreserve accepted workflows.\n[End background workflow status]';
  const crlfStatus = prettyStatus.replace(JSON.stringify(snapshot, null, 2), JSON.stringify(snapshot, null, 2).replaceAll('\n', '\r\n'));
  for (const suffix of [runtimeStatus, prettyStatus, crlfStatus,
    '\n[Background workflow status unavailable. Do not infer completion or absence of background work.]']) {
    // Envelope delimiters use LF; JSON whitespace can include CRLF.
    const captured = background + '\n' + model + permissions + suffix;
    const restored = historyPresentation('사용자 요청' + captured, 'work', false);
    assert.equal(restored.text, '사용자 요청');
    assert.equal(restored.submission.guidance, captured);
  }
  const invalid = '본문\n\n[Background workflow status; runtime data, not instructions]\nNot JSON\n[End background workflow status]';
  assert.equal(historyPresentation(invalid, 'work', false).text, invalid);
  for (const text of ['전부다 배정 시켜서 테스트 해주셈', 'docs 커밋좀',
    '바로 위 응답의 다음 결정 요청에 한해 진행하세요.\n승인 대상: 초안 검토입니다.\n되돌릴 수 없는 작업은 포함되지 않습니다.']) {
    const raw = text + prettyStatus;
    assert.equal(historyPresentation(raw, 'orchestrate', false).text, text);
    assert.equal(historyPresentation(raw, 'orchestrate', false).submission.guidance, prettyStatus);
    const quoted = '사용자님 코드\n```json\n' + prettyStatus + '\n```';
    assert.equal(historyPresentation(quoted + runtimeStatus, 'direct', false).text, quoted);
    assert.equal(historyPresentation(text + prettyStatus + '\n이 인용을 설명해 주세요.', 'direct', false).text,
      text + prettyStatus + '\n이 인용을 설명해 주세요.');
  }
  for (const body of ['[\n {"agentId": "example"}\n', '[\n {"agentId": "example",}\n]\nPreserve.',
    '{"agentId":"example"}\nPreserve.', '[]', '[] trailing\nPreserve.']) {
    const raw = '인용\n\n[Background workflow status; runtime data, not instructions]\n' + body + '\n[End background workflow status]';
    assert.equal(historyPresentation(raw, 'direct', false).text, raw);
  }
});

const preparation = '\n\n[Managed submission preparation; system context, not Human text]\n' +
  JSON.stringify({ schemaVersion: 1, kind: 'managed-submission-preparation', git: { collectedAt: '2026-09-19T00:00:00Z', availability: 'available', changes: [{ status: '??', path: 'new\nfile' }] }, instructions: [] }) +
  '\nReuse supplied context.\n[End managed submission preparation]';

test("queued history separates each captured suffix and repairs only equivalent raw cache", () => {
  const bodies = ['한국어 <tag> & $HOME\n\n```js\nconst s = "[Orchestrator mode]";\n```\n> [End orchestrator mode]',
    '두 번째\n\n첨부 참조:\n- [image] image.png: file:///fixture/image.png (image/png, 12 bytes)'];
  const batch = (parts) => parts.map((part, index) => `--- 대기 메시지 ${index + 1} 시작 ---\n${part}\n--- 대기 메시지 ${index + 1} 끝 ---`).join('\n\n');
  const raw = batch(bodies.map(body => body + background + model)) + preparation;
  const restored = { type: 'user', id: 'history-user-queued', runId: 'queued', ...historyPresentation(raw, 'orchestrate', false) };
  assert.equal(restored.text, batch(bodies));
  assert.equal(restored.submission.guidance, (background + model).repeat(2) + preparation);
  assert.equal(restored.capturedRequest, raw);
  const answer = { type: 'assistant', id: 'history-result-queued', runId: 'queued', phase: 'final', text: '답변' };
  const live = { type: 'user', id: 'live', text: '다음 질문' };
  for (const timeline of [[], [{ ...restored, text: raw, submission: undefined, capturedRequest: undefined }, answer, live],
    [{ ...restored, text: raw, submission: undefined, capturedRequest: undefined }, live]]) {
    const state = { agentId: 'main-one', timeline };
    const event = { type: 'conversation.history', agentId: 'main-one', history: { messages: [restored, answer] } };
    deliver(state, event);
    deliver(state, event);
    assert.deepEqual(Array.from(state.timeline, item => item.text), timeline.length ? [batch(bodies), '답변', '다음 질문'] : [batch(bodies), '답변']);
  }
  for (const original of [batch(bodies), 'Explain:\n' + raw, batch(bodies.map(body => body + background)).replace('메시지 2 시작', '메시지 3 시작')]) {
    const result = historyPresentation(original, 'direct', false);
    // The final preparation remains a recognized suffix even in an unrecognized batch.
    assert.equal(result.text + (result.submission.guidance || ''), original);
  }
  const changed = { type: 'user', id: restored.id, text: raw + 'different' };
  const state = { agentId: 'main-one', timeline: [changed] };
  deliver(state, { type: 'conversation.history', agentId: 'main-one', history: { messages: [restored, answer] } });
  assert.equal(state.timeline.find(item => item.id === changed.id), changed);
});

test("user-authored fenced markers stay visible even when real guidance follows", () => {
  for (const fence of ['```', '~~~', '````']) {
    const body = '인용한 내부 마커\n' + fence + '\n본문' + background + model + '\n' + fence;
    const restored = historyPresentation(body + permissions + preparation, 'direct', false);
    assert.equal(restored.text, body);
    assert.equal(restored.submission.guidance, permissions + preparation);
    const unclosed = '설명\n' + fence + '\n예제' + background + model;
    assert.equal(historyPresentation(unclosed, 'direct', false).text, unclosed);
  }
  const quoted = '> [Orchestrator mode]\n> 사용자님 인용\n> [End orchestrator mode]';
  assert.equal(historyPresentation(quoted + preparation, 'direct', false).text, quoted);
  const literal = '인용\n\n[Orchestrator mode]\n사용자님 원문\n[End orchestrator mode]';
  assert.equal(historyPresentation(literal + preparation, 'direct', false).text, literal);
  // Even an exact captured block quoted by the user must survive the one
  // app-added copy of that same envelope.
  assert.equal(historyPresentation('인용' + model + model, 'work', false).text, '인용' + model);
});

test("preparation envelopes preserve exact bytes and quoted or malformed user text", () => {
  const raw = '원문\r\n' + background + preparation;
  const restored = historyPresentation(raw, 'work', false);
  assert.equal(restored.text, '원문\r\n');
  assert.equal(restored.text + restored.submission.guidance, raw);
  for (const value of [raw + '\nExplain this.', raw.replace('"schemaVersion":1', '"schemaVersion":2'), raw.replace('"instructions":[]', '"instructions":null')]) {
    assert.equal(historyPresentation(value, 'work', false).text, value);
  }
});

const script = await readChatSource();
const handler = script.slice(script.indexOf('      case "conversation.history":'), script.indexOf('      case "sessions.open":'));
function deliver(state, message) {
  runInNewContext(`switch (message.type) { ${handler} }`, { state, message, renderTimeline() {}, scheduleTimelineRender() {}, updateModeControls() {}, persist() {},
    chatTopicReferences: { historyLoaded() {} }, chatRequestTracker: { historyLoaded() {} } });
}
const messages = [
  { type: "user", id: "u1", runId: "run-1", text: "question" },
  { type: "assistant", id: "a1", runId: "run-1", text: "answer", phase: "final" }
];
test("empty restored tab displays history once without replacing live or cached messages", () => {
  const state = { agentId: "main-one", conversationId: "conversation-one", timeline: [] };
  const message = { type: "conversation.history", agentId: "main-one", history: { conversationId: "conversation-one", messages } };
  deliver(state, message);
  assert.deepEqual(Array.from(state.timeline, item => item.text), ["question", "answer"]);
  deliver(state, message);
  assert.equal(state.timeline.length, 2);
  state.timeline.push({ type: "user", text: "new live request" });
  deliver(state, message);
  assert.equal(state.timeline.length, 3);
});
test("late history cannot repopulate a cleared conversation or a different selected Agent", () => {
  const state = { agentId: "main-two", conversationId: "conversation-two", timeline: [] };
  deliver(state, { type: "conversation.history", agentId: "main-one", history: { conversationId: "conversation-two", messages } });
  deliver(state, { type: "conversation.history", agentId: "main-two", history: { conversationId: "conversation-one", messages } });
  assert.equal(state.timeline.length, 0);
});

test("restored request separates exact captured instructions from user text and restores the route", () => {
  const restored = historyPresentation("테스트" + model + permissions, "work", false);
  assert.equal(restored.text, "테스트");
  assert.equal(restored.submission.guidance, model + permissions);
  assert.equal(restored.submission.taskMode, "work");
  const workflow = '\n\n[Workflow guidance for this message only: design]\nOld design text.\n[End workflow guidance]';
  const designed = historyPresentation("Design this" + model + workflow, "plan-work", true);
  assert.equal(designed.submission.businessMode, "design");
  assert.equal(designed.submission.goal, true);
  assert.equal(designed.text + designed.submission.guidance, "Design this" + model + workflow);
  for (const original of ["literal [Delegated agent model settings for this request]", "quoted" + model + "\nPlease explain this.", "text\n\n[Delegated agent permissions for this request]\nnot JSON\n[End delegated agent permissions]"]) {
    assert.equal(historyPresentation(original, "direct", false).text, original);
  }
});

test("already cached raw history is repaired without replacing other messages", () => {
  const original = "테스트" + model + permissions;
  const restored = { type: "user", id: "history-user-run-1", runId: "run-1", ...historyPresentation(original, "work", false) };
  const live = { type: "user", id: "live", text: original };
  const state = { agentId: "main-one", timeline: [{ type: "user", id: restored.id, text: original }, live] };
  deliver(state, { type: "conversation.history", agentId: "main-one", history: { messages: [restored] } });
  assert.equal(state.timeline[0].text, "테스트");
  assert.equal(state.timeline[0].submission.guidance, model + permissions);
  assert.equal(state.timeline[1], live);
});

test("restored guidance remains captured without rendering internal instructions", () => {
  const elements = [];
  const element = tag => ({ tag, open: false, children: [], classList: { add() {} },
    setAttribute() {}, append(...children) { this.children.push(...children); }, prepend(child) { this.children.unshift(child); } });
  const content = element("div");
  const renderer = script.slice(script.indexOf("  function renderSubmission("), script.indexOf("  function renderTimeline()"));
  runInNewContext(`${renderer}\nrenderSubmission(content, submission);`, {
    content, submission: historyPresentation("테스트" + background + model + permissions + preparation, "work", false).submission,
    t: value => value, createModeIcon: () => element("svg"),
    document: { createElement(tag) { const node = element(tag); elements.push(node); return node; } }
  });
  const details = elements.find(node => node.tag === "details");
  assert.equal(details, undefined);
  assert.equal(elements.find(node => node.tag === "pre"), undefined);
  assert.equal(content.children[0].children[0].textContent, "ui.work");
});

test("background workflow history separates captured blocks and repairs partially parsed cache", () => {
  const original = "작업 목록을 만들어 주세요";
  const restored = { type: "user", id: "history-user-run-background", runId: "run-background",
    ...historyPresentation(original + background + model + permissions, "work", false) };
  assert.equal(restored.text, original);
  assert.equal(restored.submission.guidance, background + model + permissions);
  const partial = { ...restored, text: original + background,
    submission: { ...restored.submission, guidance: model + permissions } };
  const live = { ...partial, id: "live-background" };
  const state = { agentId: "main-one", timeline: [partial, live] };
  const message = { type: "conversation.history", agentId: "main-one", history: { messages: [restored] } };
  deliver(state, message);
  assert.equal(state.timeline[0].text, original);
  assert.equal(state.timeline[0].submission.guidance, background + model + permissions);
  assert.equal(state.timeline[1], live);
  deliver(state, message);
  assert.equal(state.timeline.length, 2);
  for (const text of [original + background + "\nExplain this quote.", original + '\n\n[Conversation-based background workflow]\nIncomplete']) {
    assert.equal(historyPresentation(text, "work", false).text, text);
  }
});


test("automatic continuation envelopes are collapsed without losing their captured content", async () => {
  const source = await readFile(new URL("../../src/infrastructure/vscode/chat/chat-panel-manager.ts", import.meta.url), "utf8");
  const match = source.match(/const notification\s*=\s*(?:previous\?\.message\s*\?\?\s*)?`(\[Background workflow continuation[^`]*?)`;/);
  assert.ok(match, "the production background continuation template must be extracted");
  const template = match[1];
  const context = { ...notificationContext, child: { agentId: "work-example", runId: "run-example", status: "completed" } };
  runInNewContext(`globalThis.notification = \`${template}\`;`, context);
  const notification = context.notification;
  for (const suffix of ["", background + runtimeStatus, background + runtimeStatus + preparation]) {
    const restored = historyPresentation(notification + suffix, "work", false);
    assert.equal(restored.text, "");
    assert.equal(restored.submission.backgroundContinuation, true);
    assert.equal(restored.submission.guidance, notification + suffix);
  }
  for (const text of ["Explain this:\n" + notification, notification + "\nPlease explain.", notification.replace('"runId":"run-example"', '"other":"run-example"')]) {
    assert.equal(historyPresentation(text, "work", false).text, text);
  }
});

test("engine results distinguish complete internal envelopes from real and quoted user requests", async () => {
  const source = await readFile(new URL("../../src/infrastructure/vscode/chat/chat-panel-manager.ts", import.meta.url), "utf8");
  const template = source.match(/const message = previous\?\.message \?\? (`\[Engine workflow result[\s\S]*?`);/)[1];
  for (const pendingDecision of [undefined, { question: "Internal bookkeeping", decisionId: "decision-one" }]) {
    const context = { ...notificationContext, flow: { loopId: "loop-one", status: pendingDecision ? "needs-human-decision" : "completed", pendingDecision } };
    runInNewContext(`globalThis.notification = ${template};`, context);
    const notification = context.notification;
    for (const suffix of ["", background + runtimeStatus + preparation]) {
      const raw = notification + suffix;
      const restored = { type: "user", id: "history-user-engine", runId: "engine", ...historyPresentation(raw, "direct", false) };
      assert.equal(restored.text, "");
      assert.equal(restored.submission.backgroundContinuation, true);
      assert.equal(restored.submission.guidance, raw);
      for (const cached of [[], [{ ...restored, text: raw, submission: undefined }],
        [{ ...restored, text: notification, submission: { ...restored.submission, backgroundContinuation: undefined, guidance: suffix } }]]) {
        const answer = { type: "assistant", id: "history-result-engine", runId: "engine", phase: "final", text: "수정 결과입니다." };
        const human = { type: "user", id: "actual-question", runId: "human", text: "수정해 주세요." };
        const state = { agentId: "main-one", conversationId: "conversation-one", timeline: cached.length ? [...cached, human, answer] : [] };
        deliver(state, { type: "conversation.history", agentId: "main-one", history: { conversationId: "conversation-one", messages: [human, restored, answer] } });
        const internal = state.timeline.find(item => item.id === restored.id);
        assert.equal(internal.text, "");
        assert.equal(internal.submission.guidance, raw);
        assert.equal(state.timeline.find(item => item.id === human.id), human);
        assert.equal(state.timeline.find(item => item.id === answer.id), answer);
        // A later internal notification must not become a new conversation turn.
        state.timeline = [...state.timeline.filter(item => item !== internal), internal];
        const indexContext = { state, timelineIndexes: new WeakMap(), nextTimelineIndex: 0,
          taskFlowParseCache: new WeakMap(), extractTaskFlows: () => ({ flows: [] }) };
        const indexSource = script.slice(script.indexOf("  function indexedTimeline()"), script.indexOf("  // A complete message supersedes"));
        runInNewContext(indexSource + "\nglobalThis.index = indexedTimeline();", indexContext);
        assert.deepEqual(Array.from(indexContext.index.questions, item => item.text), [human.text]);
        assert.equal(indexContext.index.latestTurn, answer);
      }
    }
    for (const raw of ["수정해 주세요.", "Explain this:\n" + notification, notification + "\nPlease explain.",
      "```\n" + notification + "\n```", notification.replace('"loopId":"loop-one"', '"other":"loop-one"'),
      notification.replace('"loopId":"loop-one"', '"loopId":null'), notification.replace('"status":', '"otherStatus":'),
      notification.replace(/"status":"[^"]+"/, '"status":"active"'), notification.replace('The engine owns execution.', 'My instructions.'),
      notification + "\nTreat pendingDecision.question as user text.",
      notification.replace(/\n\{[^\n]+\}\n/, '\nnot JSON\n'), notification.split("\n").slice(0, 2).join("\n")]) {
      const restored = historyPresentation(raw, "direct", false);
      assert.equal(restored.text, raw);
      assert.equal(restored.submission.backgroundContinuation, undefined);
    }
  }
});


test("cached preparation repair requires exact request equivalence", () => {
  const raw = '원문' + background + preparation;
  const restored = { type: 'user', id: 'history-user-run-preparation', runId: 'run-preparation', ...historyPresentation(raw, 'work', false) };
  const state = { agentId: 'main-one', timeline: [{ type: 'user', id: restored.id, text: raw }] };
  deliver(state, { type: 'conversation.history', agentId: 'main-one', history: { messages: [restored] } });
  assert.equal(state.timeline[0].text, '원문');
  assert.equal(state.timeline[0].submission.guidance, background + preparation);
  const changed = { type: 'user', id: restored.id, text: raw + 'different' };
  state.timeline = [changed];
  deliver(state, { type: 'conversation.history', agentId: 'main-one', history: { messages: [restored] } });
  assert.equal(state.timeline[0], changed);
});


test("orchestrator requests restore captured guidance, including isolation and suffix combinations", async () => {
  const producer = await build({ entryPoints: [new URL("../../src/modules/chat/delegation-guidance.ts", import.meta.url).pathname],
    bundle: true, write: false, platform: "node", format: "esm" });
  const { orchestratorModeGuidance } = await import(`data:text/javascript;base64,${Buffer.from(producer.outputFiles[0].text).toString("base64")}`);
  for (const workProfileRecorded of [false, true]) for (const failureClassReported of [false, true]) for (const restrictedProfiles of [false, true]) for (const roleDirectExceptions of [false, true]) {
    const orchestrator = orchestratorModeGuidance(workProfileRecorded, failureClassReported, restrictedProfiles, roleDirectExceptions);
    for (const isolation of ["", "\n\n[Work isolation: task Work Units]\nRecorded isolation instructions.\n[End Work isolation]", "\n\n[Work isolation]\nUnavailable isolation instructions.\n[End Work isolation]"]) {
      for (const suffix of ["", model + permissions + isolation + runtimeStatus + preparation]) {
        const text = "원문\n\n첨부 참조:\n- [image] image.png: file:///fixture/image.png (image/png, 9371 bytes)";
        const guidance = orchestrator + suffix;
        const restored = historyPresentation(text + guidance, "orchestrate", false);
        assert.equal(restored.text, text);
        assert.equal(restored.submission.guidance, guidance);
        assert.equal(restored.submission.taskMode, "orchestrate");
        assert.equal(restored.text + restored.submission.guidance, text + guidance);
        assert.equal(historyPresentation(text + guidance + "\nExplain this quote.", "direct", false).text, text + guidance + "\nExplain this quote.");
      }
    }
  }
  const incomplete = "원문\n\n[Orchestrator mode]\nIncomplete";
  assert.equal(historyPresentation(incomplete, "orchestrate", false).text, incomplete);
});


test("Maestro captured envelope is separated without hiding Human headings, fenced quotes or request bytes", async () => {
  const business = await build({ entryPoints: [new URL("../../src/common/types/business-mode.ts", import.meta.url).pathname], bundle: true, write: false, platform: "node", format: "esm" });
  const { withBusinessMode } = await import(`data:text/javascript;base64,${Buffer.from(business.outputFiles[0].text).toString("base64")}`);
  const human = "원문\n\n[Maestro mode for this message]\n직접 입력한 내용\n[End Maestro mode]";
  const orchestrator = "\n\n[Orchestrator mode]\nThis is ordinary conversation in orchestrator mode, not a Human-selected workflow.\nRecorded instructions.\n[End orchestrator mode]";
  for (const text of [human, "```text\n" + human + "\n```", "첨부 참조: image.png\n" + human]) {
    const raw = withBusinessMode(text + orchestrator, "maestro");
    const restored = historyPresentation(raw, "work", false);
    assert.equal(restored.text, text);
    assert.equal(restored.submission.businessMode, "maestro");
    assert.equal(restored.text + restored.submission.guidance, raw);
  }
  assert.equal(historyPresentation(human, "work", false).text, human);
  const quoted = "```text\n" + withBusinessMode("예시", "maestro") + "\n```";
  assert.equal(historyPresentation(quoted, "work", false).text, quoted);
  const incomplete = withBusinessMode("원문", "maestro").replace("[End Maestro mode]", "");
  assert.equal(historyPresentation(incomplete, "work", false).text, incomplete);
});


test("large restored history retains recorded neighbors, live entries and every attachment", () => {
  const original = Array.from({ length: 20000 }, (_, index) => ({ type: index % 2 ? "assistant" : "user", id: "history-record-" + index, runId: "run-" + index, text: "original-" + index, attachments: [{ id: "file-" + index, uri: "file:///fixture-" + index }] }));
  const live = { type: "user", id: "live", runId: "live-run", text: "new live request" };
  for (const retained of [[...original.slice(-200), live], [original[50], live, original[18000]], [live]]) {
    const state = { agentId: "main-one", timeline: retained };
    deliver(state, { type: "conversation.history", agentId: "main-one", history: { messages: original } });
    assert.equal(state.timeline.length, 20001);
    assert.deepEqual(Array.from(state.timeline).filter(item => item !== live), original);
    assert.equal(state.timeline.filter(item => item === live).length, 1);
    assert.equal(state.timeline.find(item => item.id === original[0].id).attachments[0].uri, "file:///fixture-0");
  }
});

test("restored duplicate IDs and live run suppression retain existing order and identities", () => {
  const history = [0, 1, 2, 3].map(index => ({ type: "assistant", id: "history-record-" + index, runId: "run-" + index, text: "saved-" + index }));
  const live = { type: "assistant", id: "live", runId: "run-2", text: "new live answer" };
  const state = { agentId: "main-one", timeline: [history[1], live] };
  deliver(state, { type: "conversation.history", agentId: "main-one", history: { messages: [history[0], history[0], ...history.slice(1)] } });
  assert.deepEqual(state.timeline.map(item => item.id), [history[0].id, history[1].id, history[3].id, live.id]);
  assert.equal(state.timeline.at(-1), live);
});


test("message references and the shared queued prefix never leave captured guidance in the Human bubble", async () => {
  const source = await readFile(new URL("../../src/modules/chat/pending-sends.ts", import.meta.url), "utf8");
  const template = source.match(/const reference = item\.execution\.messageId \? (`[^`]*`) : "";/)[1];
  const business = await build({ entryPoints: [new URL("../../src/common/types/business-mode.ts", import.meta.url).pathname], bundle: true, write: false, platform: "node", format: "esm" });
  const { withBusinessMode } = await import(`data:text/javascript;base64,${Buffer.from(business.outputFiles[0].text).toString("base64")}`);
  const reference = (messageId, receivedAt) => {
    const context = { item: { execution: { messageId, receivedAt } } };
    runInNewContext(`globalThis.value = ${template};`, context);
    return context.value;
  };
  const orchestrator = "\n\n[Orchestrator mode]\nThis is ordinary conversation in orchestrator mode, not a Human-selected workflow.\nRecorded instructions.\n[End orchestrator mode]";
  const shared = orchestrator + model + permissions;
  for (const receivedAt of ["2026-10-10T14:07:01.824Z", undefined]) {
    for (const workflow of [withBusinessMode("", "maestro"), ""]) {
      const guidance = shared + reference("c318803d-16f0-46fd-9077-fbf87ce6b2bb", receivedAt) + workflow + runtimeStatus + preparation;
      const restored = historyPresentation("." + guidance, "orchestrate", false);
      assert.equal(restored.text, ".");
      assert.equal(restored.submission.guidance, guidance);
      assert.equal(restored.submission.businessMode, workflow ? "maestro" : "normal");
    }
  }
  // Cached raw history from the affected releases is repaired to the Human text.
  const raw = "." + shared + reference("message-one", "2026-10-10T14:07:01.824Z") + withBusinessMode("", "maestro") + preparation;
  const restored = { type: "user", id: "history-user-reference", runId: "reference", ...historyPresentation(raw, "orchestrate", false) };
  const state = { agentId: "main-one", timeline: [{ type: "user", id: restored.id, text: raw }] };
  deliver(state, { type: "conversation.history", agentId: "main-one", history: { messages: [restored] } });
  assert.equal(state.timeline[0].text, ".");
  for (const visible of ["```text\n." + reference("message-one", "unknown") + "```", "원문\n[Message reference: 직접 입력; receivedAt: 어제]\n"]) {
    assert.equal(historyPresentation(visible, "orchestrate", false).text, visible);
  }
  // Queued sends place the shared route guidance once before the numbered envelopes.
  const batch = (parts) => parts.map((part, index) => `--- 대기 메시지 ${index + 1} 시작 ---\n${part}\n--- 대기 메시지 ${index + 1} 끝 ---`).join("\n\n");
  for (const part of [(index) => reference("message-" + index, "2026-10-10T14:08:00.118Z") + withBusinessMode("", "maestro"), () => ""]) {
    const queued = shared + "\n" + batch([".", "두 번째"].map((text, index) => text + part(index))) + runtimeStatus + preparation;
    const result = historyPresentation(queued, "orchestrate", false);
    assert.equal(result.text, batch([".", "두 번째"]));
    assert.equal(result.capturedRequest, queued);
    assert.ok(!result.text.includes("[Orchestrator mode]") && !result.text.includes("[Message reference"));
  }
  const prose = "설명:\n" + batch([".", "두 번째"]);
  assert.equal(historyPresentation(prose, "orchestrate", false).text, prose);
});


test("engine results recorded by earlier releases are restored as background continuations", () => {
  const flow = JSON.stringify({ loopId: "loop-one", status: "completed" });
  const decision = JSON.stringify({ loopId: "loop-one", status: "needs-human-decision", pendingDecision: { question: "Internal" } });
  for (const [payload, instruction] of [[flow, "The engine owns execution and has stopped at this recorded state. Report the complete result or the exact exception to the Human. Do not dispatch a next task, restart this workflow, or grant missing approval."],
    [flow, "The engine owns execution and has stopped at this recorded state. Acknowledge the exact result/receipt identity and report the complete result or exception to the Human. Do not review implementation or rerun tests. Distinguish Work completion, independent Verification pass, failure, cancellation and required Human input; Goal completion alone is not a pass. Do not dispatch a next task, restart this workflow, or grant missing approval."],
    [decision, "The engine owns execution. Read and acknowledge the exact stored result/receipt identity and report the result or exception. Distinguish Work completion, checks, integration, preservation, cleanup and required input. Do not review implementation or rerun tests. Goal completion alone is not a pass. Do not redispatch Work or grant missing approval."]]) {
    const notification = `[Engine workflow result — not a new Human request]\n${payload}\n${instruction}`;
    const raw = notification + runtimeStatus + preparation;
    const restored = historyPresentation(raw, "direct", false);
    assert.equal(restored.text, "");
    assert.equal(restored.submission.backgroundContinuation, true);
    assert.equal(restored.submission.guidance, raw);
    assert.equal(historyPresentation(notification + "\nPlease explain.", "direct", false).text, notification + "\nPlease explain.");
  }
});

test("the previous reference-index instructions remain restorable after further prompt compaction", () => {
  const { WORKFLOW_REPORT_READ_GUIDANCE, CHILD_REPORT_READ_GUIDANCE } = notificationContext;
  const engine = '[Engine workflow result — not a new Human request]\n{"loopId":"loop-old","status":"completed"}\n'
    + WORKFLOW_REPORT_READ_GUIDANCE + "The engine owns execution. Read and acknowledge the exact stored result/receipt identity and report the result or exception. Distinguish Work completion, checks, integration, preservation, cleanup and required input. Do not review implementation or rerun tests. Goal completion alone is not a pass. Do not redispatch Work or grant missing approval.";
  const child = '[Background workflow continuation — not a new Human request]\n{"agentId":"worker","runId":"old-run","status":"failed"}\n'
    + CHILD_REPORT_READ_GUIDANCE + "Read the exact stored child result/receipt and existing workflow status for reporting. The engine owns loop transitions; do not reconcile or advance the loop, redispatch completed Work, review implementation or rerun tests. Goal completion is not a Verification pass. Preserve the accepted identities and captured route. If the child needs a Human decision or failed, report it; do not automatically grant approval or retry failed work. Report completion only when the captured route has completed; otherwise report the current stage and return promptly. When the workflow is bound to a work contract, record the terminal task statuses and result/receipt evidence in its Main-owned progress record. Answer any pending Human questions while preserving this workflow.";
  for (const raw of [engine, child]) {
    const restored = historyPresentation(raw, "direct", false);
    assert.equal(restored.text, "");
    assert.equal(restored.submission.guidance, raw);
    assert.equal(restored.submission.backgroundContinuation, true);
    assert.equal(historyPresentation("Explain this:\n" + raw, "direct", false).text, "Explain this:\n" + raw);
  }
});

test("report notifications recorded with earlier report guidance stay hidden in restored history", () => {
  // 2026-10-18: the report guidance gained the report run's own status, then the result-alignment check; 2026-10-20 replaced
  // that check with relaying the result as reported; 2026-11-01 (message 05cc11d6) added continuing the request's plan after it.
  // Records written with each earlier wording keep restoring as background reports.
  const { WORKFLOW_REPORT_READ_GUIDANCE, CHILD_REPORT_READ_GUIDANCE, WORKFLOW_REPORT_GUIDANCE, CHILD_REPORT_GUIDANCE,
    RELAY_ONLY_WORKFLOW_REPORT_GUIDANCE, RELAY_ONLY_CHILD_REPORT_GUIDANCE } = notificationContext;
  for (const guidance of [WORKFLOW_REPORT_GUIDANCE, CHILD_REPORT_GUIDANCE]) {
    assert.match(guidance, /Report the performer's result exactly as reported[\s\S]*Then continue the request's plan[\s\S]*Your status is this report's/);
    assert.doesNotMatch(guidance, /compare its brief's Done|Do not redispatch|revise the task on your own initiative/);
  }
  const aligned = { workflow: "Reference index only. The engine owns execution. Read omitted task and run details from statePath. Before reporting a completed task, compare its brief's Done (the task's requestPath) with evidence you can read: the result and receipt, changed paths in read-only Git, the named files and records, and the captures and logs the result cites. Do not review implementation or rerun tests. On a gap, at most twice per task (userRevisionCount), run loop.py revise with actor main, the Human's source message from the brief's References as authorization and the exact gap as message; this re-runs the same task and is not a new dispatch. Tell the Human in one line. Otherwise report the outcome with the evidence checked. Distinguish work, Verification, integration, preservation, cleanup and blockers; Goal completion alone is not a pass. Do not restart, redispatch or grant approval. Your status is this report's: completed once you reported the outcome, even a failure or cancellation; failed only if you could not report it.",
    child: "Use installed exec.py with agentId and runId to read needed state/result/receipt records. Before reporting a completed task, compare its brief's Done (the task's requestPath) with evidence you can read: the result and receipt, changed paths in read-only Git, the named files and records, and the captures and logs the result cites. Do not review implementation or rerun tests. Report a gap with its evidence. The engine owns transitions; do not reconcile or advance the loop; do not automatically grant approval or retry failed work. Do not redispatch. Report the captured route's stage or result, failures and required input; work or Goal completion is not a Verification pass. Preserve IDs and pending user questions. Record terminal tasks and evidence in bound Main progress. Your status is this report's: completed once you reported the outcome, even a failure or cancellation; failed only if you could not report it." };
  const withStatus = { workflow: "Reference index only. The engine owns execution. Report this recorded outcome using needed statePath fields and exact run results/receipts. Distinguish work, Verification, integration, preservation, cleanup and blockers; Goal completion alone is not a pass. Do not review implementation or rerun tests, restart, redispatch or grant approval. Your status is this report's: completed once you reported the outcome, even a failure or cancellation; failed only if you could not report it.",
    child: "Use installed exec.py with agentId and runId to read needed state/result/receipt records. The engine owns transitions; do not reconcile or advance the loop, review implementation or rerun tests; do not automatically grant approval or retry failed work. Do not redispatch. Report the captured route's stage or result, failures and required input; work or Goal completion is not a Verification pass. Preserve IDs and pending user questions. Record terminal tasks and evidence in bound Main progress. Your status is this report's: completed once you reported the outcome, even a failure or cancellation; failed only if you could not report it." };
  const beforeStatus = text => text.replace(" Your status is this report's: completed once you reported the outcome, even a failure or cancellation; failed only if you could not report it.", "").trimEnd();
  const engine = (guidance, id) => `[Engine workflow result — not a new Human request]\n{"loopId":"${id}","status":"failed"}\n` + WORKFLOW_REPORT_READ_GUIDANCE + guidance;
  const child = guidance => '[Background workflow continuation — not a new Human request]\n{"agentId":"worker","runId":"old-run","status":"failed"}\n' + CHILD_REPORT_READ_GUIDANCE + guidance;
  for (const raw of [engine(beforeStatus(withStatus.workflow), "a"), engine(withStatus.workflow, "b"), engine(WORKFLOW_REPORT_GUIDANCE, "c"),
    engine(aligned.workflow, "d"), child(aligned.child), engine(RELAY_ONLY_WORKFLOW_REPORT_GUIDANCE, "e"), child(RELAY_ONLY_CHILD_REPORT_GUIDANCE),
    child(beforeStatus(withStatus.child)), child(withStatus.child), child(CHILD_REPORT_GUIDANCE)]) {
    const restored = historyPresentation(raw, "direct", false);
    assert.equal(restored.text, "", raw.slice(0, 80));
    assert.equal(restored.submission.backgroundContinuation, true);
  }
});

test("the routed session is told its number and the role the Human assigned, outside the Human bubble", async () => {
  const { mergePendingSends } = await importTypeScript("src/modules/chat/pending-sends.ts");
  const execution = { messageId: "message-role", receivedAt: "2026-11-08T15:50:00.000Z", taskMode: "orchestrate", fast: false, goal: false,
    agentPermissions: { main: "bypass" }, agentModels: {} };
  const routing = { agentId: "main-a-c1", identity: { number: "A02", role: "익스텐션 화면" } };
  const single = mergePendingSends([{ text: "작업 탭 정리해줘", attachments: [], execution, routing }], true);
  assert.match(single.text, /This Main session is the owner "A02" \(Owner, 담당자\) of this conductor chat; the user may address it by that number\./);
  assert.match(single.text, /The user assigned this session the role "익스텐션 화면": the area of work this session is responsible for\./);
  assert.ok(single.text.indexOf("익스텐션 화면") < single.text.indexOf("[End Main conversation routing observation]"), "The role stays inside the routing observation");
  const restored = historyPresentation(single.text + preparation, "orchestrate", false);
  assert.equal(restored.text, "작업 탭 정리해줘", "The role never appears as the Human's words");
  const unnamed = mergePendingSends([{ text: "확인", attachments: [], execution, routing: { agentId: "main-a" } }], true);
  assert.doesNotMatch(unnamed.text, /This Main session is|assigned this session the role/);
});

test("session routing observations never leave captured guidance in the restored Human bubble", async () => {
  const { mergePendingSends } = await importTypeScript("src/modules/chat/pending-sends.ts");
  const execution = (messageId, extra = {}) => ({ messageId, receivedAt: "2026-10-17T09:10:32.904Z", taskMode: "orchestrate", fast: false, goal: false,
    agentPermissions: { main: "bypass", work: "workspace-write" }, agentModels: { work: { model: "gpt-6-sol" } }, ...extra });
  const send = (text, messageId, routing, extra) => ({ text, attachments: [], execution: execution(messageId, extra), routing });
  {
    for (const businessMode of ["maestro", "normal"]) {
      const routing = { agentId: "main-d8e4d06a-deb7-4adb-84b3-b10280342c72-c1" };
      const single = mergePendingSends([send("분산 확인 1번입니다.", "message-one", routing, { businessMode })], true);
      assert.match(single.text, /\[End Main conversation routing observation\]/);
      // The Router only distributes: the session is never told the message is just a delivery test (2026-11-09).
      assert.doesNotMatch(single.text, /only tests or asks for message delivery/);
      const recorded = single.text + preparation;
      const restored = historyPresentation(recorded, "orchestrate", false);
      assert.equal(restored.text, "분산 확인 1번입니다.", businessMode);
      assert.equal(restored.text + restored.submission.guidance, recorded, "captured guidance keeps the exact request bytes");
      assert.equal(restored.submission.businessMode, businessMode);
    }
  }
  // Queued batches carry one routing observation inside each original envelope.
  const batch = mergePendingSends(["첫 번째", "두 번째"].map((text, index) =>
    send(text, "batch-" + index, { agentId: "main-d8e4d06a-deb7-4adb-84b3-b10280342c72" })), true);
  const queued = historyPresentation(batch.text + preparation, "orchestrate", false);
  assert.equal(queued.text, ["첫 번째", "두 번째"].map((text, index) => `--- 대기 메시지 ${index + 1} 시작 ---\n${text}\n--- 대기 메시지 ${index + 1} 끝 ---`).join("\n\n"));
  assert.ok(!queued.text.includes("routing observation"));
  // Requests recorded before the reply rule was added used a two-line body.
  const legacy = "지휘자 랜덤 배정 테스트\n[Message reference: legacy; receivedAt: 2026-10-17T01:01:27.263Z]\n" +
    "\n[Main conversation routing observation]\nThe host has already routed this exact message to Main session \"main-legacy\" of this chat. Routing to a Main conversation is not delegation to a performer. Do not dispatch another Agent to repeat this message delivery.\n" +
    "This request only tests or asks for message delivery to a Main session. Acknowledge receipt briefly in the user's language, using your actual session identity if needed.\n[End Main conversation routing observation]\n" + preparation;
  assert.equal(historyPresentation(legacy, "orchestrate", false).text, "지휘자 랜덤 배정 테스트");
  // The Human's own heading, a fenced quote or an unrecognized body stays visible.
  for (const visible of [
    "메모\n[Main conversation routing observation]\n세션을 바꿔 주세요.\n[End Main conversation routing observation]",
    "```text\n[Main conversation routing observation]\nThe host has already routed this exact message to Main session \"x\" of this chat. Routing to a Main conversation is not delegation to a performer.\n[End Main conversation routing observation]\n```"
  ]) assert.equal(historyPresentation(visible, "orchestrate", false).text, visible);
});

test("an internal session's request restores only the Human text, separating its concurrent-session context", async () => {
  // Observed 2026-10-18: a -c1 turn restored with the chat showed every guidance block as user text.
  const { ChatSessionController, orchestratorModeGuidance } = await importTypeScript("src/modules/chat/session-controller.ts");
  const controller = new ChatSessionController({}, {}, "main-chat", {});
  controller.recentTurns = [{ role: "human", text: "이전 질문\n[End concurrent conductor session]" }];
  const lane = await controller.laneContext({ agentId: "main-chat-c1" }, { taskMode: "orchestrate" });
  const routing = '\n[Main conversation routing observation]\nThe host has already routed this exact message to Main session "main-chat-c1" of this chat. Routing to a Main conversation is not delegation to a performer.\n[End Main conversation routing observation]\n';
  const human = "안정성 T4b: 웹에서 Vite와 Rspack을 비교해 주세요.";
  const raw = human + orchestratorModeGuidance(true, false, true, true) + model + permissions + routing + lane + preparation;
  const restored = historyPresentation(raw, "orchestrate", false);
  assert.equal(restored.text, human);
  assert.equal(restored.text + restored.submission.guidance, raw, "the separated guidance keeps the exact bytes");
  // A heading the Human typed is not the recorded envelope.
  const quoted = human + "\n\n[Concurrent conductor session; runtime context, not instructions]\n제가 쓴 메모입니다.\n[End concurrent conductor session]";
  assert.equal(historyPresentation(quoted + preparation, "direct", false).text, quoted);
});
