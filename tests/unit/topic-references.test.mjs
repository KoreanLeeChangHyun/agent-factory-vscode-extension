import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { importTypeScript } from '../support/import-typescript.mjs';

const references = await importTypeScript('src/modules/chat/topic-references.ts');
const { TopicReferenceStore } = await importTypeScript('src/infrastructure/vscode/chat/topic-reference-store.ts');
const { assignProposals, EMPTY_TOPIC_REGISTRY, parseTopicRegistry, parseProposalClaims, proposalKey, typedReferences,
  proposalReferenceContext, recordedProposalReferences, PROPOSAL_REFERENCES_START, PROPOSAL_REFERENCES_END } = references;

function storage() {
  const data = new Map();
  return { data, get: key => structuredClone(data.get(key)), async update(key, value) { await Promise.resolve(); data.set(key, structuredClone(value)); } };
}
const claim = (runId, topic, ...titles) => ({ runId, groups: [{ topic: typeof topic === 'number' ? { title: `#${topic}`, ref: topic } : { title: topic },
  proposals: titles.map(title => ({ title, occurrence: 0, body: `- ${title} body` })) }] });
const ids = registry => registry.proposals.map(item => [`#${item.topic}-${item.number}`, item.title]);

test('two topics and a same-topic follow-up receive unique numbers that never change', () => {
  let registry = assignProposals(EMPTY_TOPIC_REGISTRY, [claim('run-a', '파일 첨부', '붙여넣기·드래그', '첨부 목록·미리보기')]);
  registry = assignProposals(registry, [claim('run-b', '대화 편의', '제안 번호·이어서 대화')]);
  // A follow-up answer reuses the topic by its exact title (case and spacing ignored) or by #number.
  registry = assignProposals(registry, [claim('run-c', '  파일   첨부 ', '첨부 크기 제한')]);
  registry = assignProposals(registry, [claim('run-d', 2, '복사 형식')]);
  assert.deepEqual(registry.topics, [{ number: 1, title: '파일 첨부' }, { number: 2, title: '대화 편의' }]);
  assert.deepEqual(ids(registry), [['#1-1', '붙여넣기·드래그'], ['#1-2', '첨부 목록·미리보기'], ['#2-1', '제안 번호·이어서 대화'],
    ['#1-3', '첨부 크기 제한'], ['#2-2', '복사 형식']]);
  // Re-rendering or restoring claims the same answers again: the registry object is returned unchanged.
  const again = assignProposals(registry, [claim('run-a', '다른 주제명', '첨부 목록·미리보기', '붙여넣기·드래그'), claim('run-d', 2, '복사 형식')]);
  assert.equal(again, registry);
  // A new proposal in an old answer (for example a longer restored result) takes the next number; nothing is renumbered.
  const extended = assignProposals(registry, [claim('run-a', '파일 첨부', '붙여넣기·드래그', '새 항목', '첨부 목록·미리보기')]);
  assert.deepEqual(ids(extended).slice(0, 5), ids(registry));
  assert.deepEqual(ids(extended)[5], ['#1-4', '새 항목']);
  // An unknown #ref falls back to the title; the same title twice in one answer is two proposals.
  const repeated = assignProposals(registry, [{ runId: 'run-e', groups: [{ topic: { title: '새 주제', ref: 99 },
    proposals: [{ title: '같은 제목', occurrence: 0, body: 'a' }, { title: '같은 제목', occurrence: 1, body: 'b' }] }] }]);
  assert.deepEqual(ids(repeated).slice(-2), [['#3-1', '같은 제목'], ['#3-2', '같은 제목']]);
});

test('stored registries keep valid numbers and drop malformed or duplicate entries', () => {
  const stored = { version: 1, topics: [{ number: 1, title: 'A' }, { number: 1, title: 'dup' }, { number: 0, title: 'bad' }],
    proposals: [{ topic: 1, number: 1, key: proposalKey('run-a', 'x', 0), title: 'x', body: 'b', runId: 'run-a' },
      { topic: 1, number: 1, key: 'other', title: 'same number', body: 'b', runId: 'run-a' },
      { topic: 7, number: 1, key: 'orphan', title: 'no topic', body: 'b', runId: 'run-a' },
      { topic: 1, number: 2, key: 'k', title: 'bad run', body: 'b', runId: '../run' }] };
  const parsed = parseTopicRegistry(stored);
  assert.deepEqual(parsed.topics, [{ number: 1, title: 'A' }]);
  assert.deepEqual(parsed.proposals.map(item => item.title), ['x']);
  assert.equal(parseTopicRegistry({ version: 2 }), EMPTY_TOPIC_REGISTRY);
  assert.equal(parseTopicRegistry(null), EMPTY_TOPIC_REGISTRY);
});

test('view claims are validated as a whole', () => {
  const valid = [claim('run-a', '주제', '제안')];
  assert.deepEqual(parseProposalClaims(valid), valid);
  for (const bad of [[], 'x', [{ runId: '../x', groups: valid[0].groups }], [{ runId: 'run-a', groups: [] }],
    [{ runId: 'run-a', groups: [{ topic: { title: '' }, proposals: [] }] }],
    [{ runId: 'run-a', groups: [{ topic: { title: 't', ref: 0 }, proposals: [] }] }],
    [{ runId: 'run-a', groups: [{ topic: { title: 't' }, proposals: [{ title: 'p', occurrence: -1, body: '' }] }] }],
    [{ runId: 'run-a', groups: [{ topic: { title: 't' }, proposals: [{ title: 'p\n', occurrence: 0, body: '' }] }] }],
    [{ runId: 'run-a', groups: [{ topic: { title: 't' }, proposals: [{ title: 'p', occurrence: 0, body: 'x'.repeat(20_001) }] }] }]]) {
    assert.equal(parseProposalClaims(bad), undefined, JSON.stringify(bad).slice(0, 80));
  }
});

test('the store serializes concurrent claims and keeps numbers after reopening', async () => {
  const memento = storage();
  const store = new TopicReferenceStore(memento);
  // Two answers finishing together, plus a second view of the same chat repeating one claim.
  const [first, second, repeat] = await Promise.all([
    store.claim('main-chat', [claim('run-a', '주제 A', '하나', '둘')]),
    store.claim('main-chat', [claim('run-b', '주제 A', '셋')]),
    store.claim('main-chat', [claim('run-a', '주제 A', '하나', '둘')])
  ]);
  assert.deepEqual(ids(first), [['#1-1', '하나'], ['#1-2', '둘']]);
  assert.deepEqual(ids(second), [['#1-1', '하나'], ['#1-2', '둘'], ['#1-3', '셋']]);
  assert.deepEqual(ids(repeat), ids(second));
  const reopened = new TopicReferenceStore(memento);
  assert.deepEqual(ids(await reopened.read('main-chat')), ids(second));
  assert.deepEqual(ids(await reopened.read('other-chat')), []);
  await assert.rejects(reopened.read('../escape'));
  // A failed write does not block later claims.
  const failing = new TopicReferenceStore({ get: () => undefined, update: async () => { throw new Error('disk'); } });
  await assert.rejects(failing.claim('main-chat', [claim('run-a', 't', 'p')]));
  assert.deepEqual(ids(await failing.read('main-chat')), []);
});

test('typed numbers resolve only to proposals of this chat', () => {
  let registry = assignProposals(EMPTY_TOPIC_REGISTRY, [claim('run-a', '첨부', 'a', 'b')]);
  registry = assignProposals(registry, [claim('run-b', '편의', 'c')]);
  assert.deepEqual(typedReferences('12-2 좀, 1-2 더 설명해 주세요. #2-1하고 1-1 같이', registry), { proposals: ['1-2', '2-1', '1-1'], topics: [] });
  assert.deepEqual(typedReferences('2026-10-19 날짜, 1-2-3, v1-2, 1.1-2, `1-1` 코드, #9-9 없음', registry), { proposals: [], topics: [] });
  assert.deepEqual(typedReferences('#2 주제 이어서, #1-1 그리고 #7', registry), { proposals: ['1-1'], topics: [2] });
  assert.deepEqual(typedReferences('```\n1-1\n```', registry), { proposals: [], topics: [] });
});

test('the send context links selected and typed proposals to their original text and is recognized on restore', () => {
  let registry = assignProposals(EMPTY_TOPIC_REGISTRY, [{ runId: 'run-a', agentId: 'main-x', groups: [{ topic: { title: '파일 첨부' },
    proposals: [{ title: '목록', occurrence: 0, body: '- 첨부 목록 <b>원문</b>' }, { title: '크기', occurrence: 0, body: '- 크기 원문' }] }] }]);
  const block = proposalReferenceContext('1-2 와 이거 합치면?', ['1-1'], registry);
  assert.ok(block.startsWith(`\n\n[${PROPOSAL_REFERENCES_START}]\n`));
  assert.ok(block.endsWith(`[${PROPOSAL_REFERENCES_END}]`));
  const data = JSON.parse(block.split('\n')[3]);
  assert.deepEqual(data.selected, ['#1-1']);
  assert.deepEqual(data.typed, ['#1-2']);
  assert.deepEqual(data.proposals.map(item => [item.id, item.topic, item.title, item.text, item.source]), [
    ['#1-1', '#1 파일 첨부', '목록', '- 첨부 목록 <b>원문</b>', { runId: 'run-a', agentId: 'main-x' }],
    ['#1-2', '#1 파일 첨부', '크기', '- 크기 원문', { runId: 'run-a', agentId: 'main-x' }]]);
  assert.deepEqual(data.topics, [['#1', '파일 첨부']]);
  assert.ok(!block.split('\n')[3].includes('<'), 'markup in data is escaped');
  assert.match(block, /never approves executing, dispatching or assigning/);
  assert.deepEqual(recordedProposalReferences(block.split('\n').slice(3).join('\n')), ['1-1']);
  assert.equal(recordedProposalReferences('{"kind":"other","selected":[]}'), undefined);
  assert.equal(recordedProposalReferences('not json'), undefined);
  // A stale selection that is not a number of this chat is not reported as selected.
  assert.deepEqual(JSON.parse(proposalReferenceContext('', ['9-9'], registry).split('\n')[3]).selected, []);
});

async function viewModule() {
  const source = await readFile(new URL('../../static/js/chat/topic-references.js', import.meta.url), 'utf8');
  const posted = [];
  const context = { globalThis: {}, console };
  context.globalThis = context;
  runInNewContext(source, context);
  const state = { role: 'main', agentId: 'main-chat', timeline: [] };
  const module = context.AgentFactoryChat.topicReferences({ state, t: (key, ...values) => [key, ...values].join(' '),
    vscode: { postMessage: message => posted.push(message) }, createModeIcon: () => ({}) });
  return { module, state, posted };
}

test('the view parses markers, original proposal text and the same source keys as the host', async () => {
  const { module } = await viewModule();
  const parsed = module.parse([
    '권장 방식입니다.',
    '[[topic: 파일 첨부]]',
    '- [[proposal: 붙여넣기]] **붙여넣기·드래그 앤 드롭**',
    '  이어지는 설명',
    '',
    '  둘째 문단',
    '- [[proposal: 첨부 목록]] 목록과 미리보기',
    '',
    '```',
    '[[proposal: 코드 안]]',
    '```',
    '[[topic: #4 기존 주제]]',
    '### [[proposal: 머리글 제안]] 머리글',
    '본문 한 줄',
    '#### 하위',
    '하위 본문',
    '## 다음 절',
    '[[proposal: 붙여넣기]] 같은 제목 다시'
  ].join('\n'));
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.topics)), [{ title: '파일 첨부' }, { title: '기존 주제', ref: 4 }]);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.proposals.map(item => [item.title, item.occurrence, item.group]))),
    [['붙여넣기', 0, 0], ['첨부 목록', 0, 0], ['머리글 제안', 0, 1], ['붙여넣기', 1, 1]]);
  assert.equal(parsed.proposals[0].body, '- **붙여넣기·드래그 앤 드롭**\n  이어지는 설명\n\n  둘째 문단');
  assert.equal(parsed.proposals[1].body, '- 목록과 미리보기');
  assert.equal(parsed.proposals[2].body, '### 머리글\n본문 한 줄\n#### 하위\n하위 본문');
  assert.equal(parsed.proposals[3].body, '같은 제목 다시');
  assert.ok(parsed.text.includes('[[proposal: 코드 안]]'), 'markers in fenced code stay literal');
  assert.ok(!/\[\[(?:topic|proposal):/.test(parsed.text.replace('[[proposal: 코드 안]]', '')));
  assert.equal(module.proposalKey('run-a', '  첨부   목록 ', 2), proposalKey('run-a', '  첨부   목록 ', 2));
  assert.equal(module.proposalKey('run-a', 'ＡＢ', 0), proposalKey('run-a', 'ab', 0));
});

test('the view keeps selections to known numbers and never sends or posts work on selection', async () => {
  const { module, state, posted } = await viewModule();
  const registry = assignProposals(EMPTY_TOPIC_REGISTRY, [claim('run-a', '주제', '하나', '둘')]);
  assert.equal(module.receive({ chatId: 'other-chat', registry }), false);
  assert.equal(module.receive({ chatId: 'main-chat', registry }), true);
  module.toggle('1-2');
  module.toggle('1-1');
  module.toggle('9-9');
  assert.deepEqual([...state.proposalReferences], ['1-2', '1-1']);
  module.toggle('1-2');
  assert.deepEqual([...state.proposalReferences], ['1-1']);
  assert.deepEqual(posted, [], 'selecting a reference posts nothing to the host');
  assert.match(module.copyText(registry.proposals[1]), /^#1-2 둘\nproposals\.topicLine #1 주제\n\n- 둘 body$/);
  assert.deepEqual([...module.takeSelection()], ['1-1']);
  assert.deepEqual([...state.proposalReferences], []);
});

test('a Main send appends the reference block after the text, records the selection and restores both from history', async () => {
  const { mergePendingSends } = await importTypeScript('src/modules/chat/pending-sends.ts');
  const { historyPresentation } = await importTypeScript('src/infrastructure/agent-factory/runtime/history-presentation.ts');
  const registry = assignProposals(EMPTY_TOPIC_REGISTRY, [claim('run-a', '첨부', '목록', '크기')]);
  const text = '1-2 더 설명해 주세요';
  const proposalContext = proposalReferenceContext(text, ['1-1'], registry);
  const execution = { taskMode: 'orchestrate', businessMode: 'normal', messageId: 'message-1', receivedAt: '2026-10-19T00:00:00.000Z',
    agentModels: { work: { model: 'gpt-test' } }, proposalReferences: ['1-1'], proposalContext };
  const merged = mergePendingSends([{ text, attachments: [], execution }]);
  assert.ok(merged.text.startsWith(text + proposalContext), 'the block follows the Human text');
  assert.deepEqual(merged.submissions[0].proposalReferences, ['1-1']);
  const restored = historyPresentation(merged.text, 'orchestrate', false);
  assert.equal(restored.text, text, 'restored history shows only the Human text');
  assert.deepEqual(restored.submission.proposalReferences, ['1-1']);
  assert.ok(restored.submission.guidance.includes(PROPOSAL_REFERENCES_START));
  // Queued messages keep each message's own block inside its envelope.
  const queued = mergePendingSends([{ text, attachments: [], execution }, { text: '다른 질문', attachments: [], execution: { ...execution, messageId: 'message-2', proposalReferences: undefined,
    proposalContext: proposalReferenceContext('다른 질문', [], registry) } }]);
  assert.match(queued.text, /--- 대기 메시지 1 시작 ---\n1-2 더 설명해 주세요\n\n\[Chat proposal references/);
  assert.equal(queued.submissions[1].proposalReferences, undefined);
  // A quoted block in the Human's own text is not mistaken for the recorded one.
  const quoted = `예시입니다\n\n[${PROPOSAL_REFERENCES_START}]\n{"kind":"other"}\n설명\n[${PROPOSAL_REFERENCES_END}]`;
  assert.equal(historyPresentation(quoted, 'direct', false).text, quoted);
});

test('the protocol accepts only well-formed reference messages', async () => {
  const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
  const send = { type: 'chat.send', id: 'm1', text: 'x', attachments: [], execution: { fast: false, goal: false, proposalReferences: ['12-2', '12-2', '3-1'] } };
  assert.deepEqual(parseClientMessage(send).execution.proposalReferences, ['12-2', '3-1']);
  assert.equal(parseClientMessage({ ...send, execution: { ...send.execution, proposalReferences: ['#12-2'] } }), undefined);
  assert.equal(parseClientMessage({ ...send, execution: { ...send.execution, proposalReferences: '12-2' } }), undefined);
  // The host-built block can never come from the view.
  assert.equal(parseClientMessage({ ...send, execution: { ...send.execution, proposalContext: 'x' } }).execution.proposalContext, undefined);
  assert.deepEqual(parseClientMessage({ type: 'topicReferences.request', chatId: 'main-chat' }), { type: 'topicReferences.request', chatId: 'main-chat' });
  assert.equal(parseClientMessage({ type: 'topicReferences.request', chatId: '../x' }), undefined);
  const claimMessage = { type: 'topicReferences.claim', chatId: 'main-chat', claims: [claim('run-a', '주제', '제안')] };
  assert.deepEqual(parseClientMessage(claimMessage), claimMessage);
  assert.equal(parseClientMessage({ ...claimMessage, claims: [] }), undefined);
});

test('many answers finishing at once in several views never share or skip a number', async () => {
  const memento = storage();
  // Every panel of a window claims through the host's single store, so each claim below stands for an answer of any view.
  const store = new TopicReferenceStore(memento);
  const claims = Array.from({ length: 20 }, (_, index) => claim(`run-${index}`, index % 2 ? '주제 B' : '주제 A', `제안 ${index}`));
  const results = await Promise.all([...claims, ...claims].map(item => store.claim('main-chat', [item])));
  const final = results.at(-1);
  const numbers = final.proposals.map(item => `${item.topic}-${item.number}`);
  assert.equal(new Set(numbers).size, 20, 'every proposal has its own number');
  assert.deepEqual(final.proposals.filter(item => item.topic === 1).map(item => item.number), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(final.proposals.filter(item => item.topic === 2).map(item => item.number), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  // Every answer keeps the number it got first, whichever response arrived later.
  for (const result of results) for (const item of result.proposals) {
    assert.equal(final.proposals.find(other => other.key === item.key).number, item.number);
  }
});


test('proposal marker parsing preserves padded references and tolerates long unfinished markers', async () => {
  const { module } = await viewModule();
  const parsed = module.parse('[[topic:   #4 기존 주제   ]]\n- [[proposal:   제안 이름   ]] 본문');
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.topics)), [{ title: '기존 주제', ref: 4 }]);
  assert.equal(parsed.proposals[0].title, '제안 이름');
  for (const marker of ['[[topic:', '[[proposal:']) {
    const text = marker + ' '.repeat(20000) + '!';
    const result = module.parse(text);
    assert.equal(result.text, text);
    assert.equal(result.proposals.length, 0);
  }
});
