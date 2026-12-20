import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// E2 handed this to unit E3: a question no open decision holds is answered by the next message, so its choices open when
// nothing runs or waits. Whether a run still goes is the plugin's: the status of the followed run read from the agent
// snapshot (`run.observed`), not the host's own run state alone.
test('next-message choices follow the plugin-observed run status', () => {
  function node(tag) {
    return { tag, children: [], dataset: {}, classList: { add() {}, toggle() {} }, before() {}, append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; }, setAttribute() {}, addEventListener() {} };
  }
  const event = { id: 'question-one', type: 'interview', question: { id: 'q1', question: 'Which?', options: [{ label: 'A' }, { label: 'B' }] } };
  const state = { timeline: [event], runtimeAvailable: true, running: true, pendingRequests: [] };
  const context = vm.createContext({ document: { createElement: node, getElementById: () => null } });
  context.globalThis = context;
  for (const file of ['rules/run-status.js', 'shared/components/button.js', 'chat/decisions/interview-owners.js', 'chat/decisions/interview.js']) {
    vm.runInContext(readFileSync(new URL(`../../static/js/${file}`, import.meta.url), 'utf8'), context);
  }
  const api = context.AgentFactoryChat.interview({ state, dock: node('section'), indexedTimeline: () => ({ positions: new Map([[event.id, 0]]) }),
    submit: () => true, renderAll() {}, persist() {} });
  assert.equal(api.canAnswerInterview(event), false, 'a run the plugin has not reported yet counts as running');
  state.runExecutionStatus = 'running';
  assert.equal(api.canAnswerInterview(event), false);
  // The plugin reports the run ended while the host still reads its answer: the next message answers the question.
  state.runExecutionStatus = 'completed';
  assert.equal(api.canAnswerInterview(event), true);
  state.pendingRequests = [{ id: 'waiting' }];
  assert.equal(api.canAnswerInterview(event), false, 'a message already waiting is the next one');
  state.pendingRequests = [];
  state.running = false; state.runExecutionStatus = undefined;
  assert.equal(api.canAnswerInterview(event), true);
});
