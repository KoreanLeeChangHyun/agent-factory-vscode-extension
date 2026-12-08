import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
const { HelpersHost } = await importTypeScript('src/modules/helpers/index.ts');

// Performance J (2026-12-09): each chat's helper list refresh told the Agent sidebar to read every project's sessions
// again (`screen.py sessions`), so three running chats refreshing every 2 s read them 26 times in 30 s. A chat whose working
// state changed still tells the sidebar at once; otherwise one read per working chat's refresh interval serves them all.
function fixture() {
  let changed = 0;
  const running = { agentId: 'work-x', role: 'work', status: 'running' };
  const children = new Map();
  // Each chat's own run goes on; its tab loads while it runs or a helper of it does (`shouldShowTabLoading`).
  const panels = ['main-a', 'main-b', 'main-c'].map(agentId => ({ ownRun: true, activeChildRuns: [running],
    state: { panelId: agentId, agentId, role: 'main', projectRoot: '/p' } }));
  const client = { async listChildSessions(agentId) { return children.get(agentId) ?? [running]; } };
  const helpers = new HelpersHost({
    panels: () => panels, post: async () => {}, internalSession: () => false,
    sendList: panel => helpers.sendAgentList(panel), scheduleList: () => {},
    connect: async () => ({ available: true, client }), connectProject: async () => ({ available: true, client }),
    sameProject: () => true, historyRevision: () => 0, invalidateHistory: () => {}, identity: state => state.agentId,
    visible: () => true, refreshLoading: () => {},
    loading: panel => panel.ownRun || (panel.activeChildRuns ?? []).some(child => child.status === 'running'),
    changed: () => { changed += 1; }, quotaHandoff: async () => {}, providerSwitch: async () => undefined, reservationStarts: () => []
  });
  return { helpers, panels, children, changed: () => changed };
}

test('helper list refreshes of several chats tell the sidebar once per working chat refresh interval', async t => {
  let now = 1_000_000;
  t.mock.method(Date, 'now', () => now);
  const f = fixture();
  for (const panel of f.panels) await f.helpers.sendAgentList(panel);
  assert.equal(f.changed(), 1, 'three chats read in the same moment tell the sidebar once');
  now += 1_999;
  for (const panel of f.panels) await f.helpers.sendAgentList(panel);
  assert.equal(f.changed(), 1);
  now += 1;
  await f.helpers.sendAgentList(f.panels[1]);
  assert.equal(f.changed(), 2, 'the next refresh after the interval tells it again');
});

test('a chat whose working state changed tells the sidebar at once', async t => {
  let now = 1_000_000;
  t.mock.method(Date, 'now', () => now);
  const f = fixture();
  await f.helpers.sendAgentList(f.panels[0]);
  assert.equal(f.changed(), 1);
  now += 100;
  // Its own run had ended and its last helper ends: its tab stops loading, and the sidebar shows that at once.
  const panel = f.panels[2];
  panel.ownRun = false;
  f.children.set(panel.state.agentId, [{ ...panel.activeChildRuns[0], status: 'completed' }]);
  await f.helpers.sendAgentList(panel);
  assert.equal(f.changed(), 2);
});
