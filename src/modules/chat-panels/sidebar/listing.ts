/**
 * The Agent sidebar's chats: saved chats, the projects' Main sessions without a saved chat, and the live chats, each with
 * the plugin's session summary (`screen.py sessions`, one call per project and refresh).
 *
 * Every known chat is returned so lookups by session (the control center) still find it; `hidden` marks the ones the
 * sidebar does not list (사용자님 2026-12-06, answer "1"): it lists saved and open chats and the sessions that run; other
 * runtime sessions, including ones that wait for the person without a saved or open chat (사용자님 2026-12-06, second
 * answer "1"), are found through the restore list, and an empty session (no run) is never listed unless its chat is open.
 */
import type { ChatPanelState } from "../restore/state";
import type { ChatPanelsPorts, PanelRecord, PanelSessionSummary, SidebarAgent } from "../ports";
import type { SavedChats } from "./saved-chats";

type Summaries = ReadonlyMap<string, PanelSessionSummary>;

/** A chat's summary with the activity of its internal concurrent sessions (`<agentId>-cN`) folded in. */
function chatSummary(agentId: string, summaries: Summaries, internal: (agentId: string) => boolean): PanelSessionSummary | undefined {
  const own = summaries.get(agentId);
  const members = [...summaries.values()].filter(summary => summary.agentId !== agentId && internal(summary.agentId) &&
    summary.agentId.startsWith(agentId + "-c"));
  if (!own || !members.length) return own;
  const latest = [own.lastActivity, ...members.map(member => member.lastActivity)].filter((value): value is string => Boolean(value)).sort().at(-1);
  // A former conductor chat's own session ran nothing; its internal sessions' runs keep it listed (conductor removed 2026-12-20).
  return { ...own, runCount: own.runCount + members.reduce((total, member) => total + member.runCount, 0),
    active: own.active || members.some(member => member.active), waiting: own.waiting || members.some(member => member.waiting),
    workingHelpers: own.workingHelpers + members.reduce((total, member) => total + member.workingHelpers, 0), ...(latest ? { lastActivity: latest } : {}) };
}

export async function sidebarAgents<TPanel extends PanelRecord>(chats: SavedChats, ports: ChatPanelsPorts<TPanel>): Promise<SidebarAgent[]> {
  await chats.settled();
  const saved = chats.savedAgents().filter(state => !chats.removedChat(state));
  let states = saved.slice();
  const fallback = ports.workspaceRoots()[0];
  const live = () => [...ports.panels()];
  const roots = new Set([fallback, ...states.map(state => state.projectRoot ?? fallback),
    ...live().filter(panel => !panel.disposed).map(panel => panel.state.projectRoot ?? fallback)]);
  // Per project: its sessions' summaries; absent when the runtime or the plugin's session list is unavailable.
  const summaries = new Map<string | undefined, Map<string, PanelSessionSummary>>();
  const internals = new Map<string | undefined, (agentId: string) => boolean>();
  for (const projectRoot of roots) {
    const project = { projectRoot } as ChatPanelState;
    const connection = await ports.connect(projectRoot);
    if (!connection.available) continue;
    const listed = await connection.client.listSessions();
    const existing = new Set(listed.map(session => session.agentId));
    const internal = (agentId: string) => ports.internalSession(agentId, existing);
    internals.set(projectRoot, internal);
    const summarized = connection.client.sessionSummaries ? await connection.client.sessionSummaries().catch(() => undefined) : undefined;
    if (summarized) summaries.set(projectRoot, new Map(summarized.map(summary => [summary.agentId, summary])));
    // Internal sessions a chat creates for concurrent answers have no window of their own; only chats are listed.
    const sessions = listed.filter(session => !internal(session.agentId));
    states = states.filter(state => !chats.sameProject(state, project) || !state.agentId ||
      (existing.has(state.agentId) && !internal(state.agentId)));
    for (const session of sessions) {
      const state = { projectRoot, agentId: session.agentId } as ChatPanelState;
      if (chats.deletedAgentIds.has(chats.agentIdentity(state))) continue;
      if (!states.some(state => chats.sameProject(state, project) && state.agentId === session.agentId)) {
        states.push({ panelId: chats.agentIdentity(state), title: session.agentId, role: "main", projectRoot, agentId: session.agentId, model: session.model });
      }
    }
  }
  const open = new Set<string>();
  for (const managed of live()) {
    if (managed.disposed || chats.removedChat(managed.state)) continue;
    if ((managed.state.role ?? "main") !== "main") continue;
    open.add(managed.state.panelId);
    const index = states.findIndex(state => state.panelId === managed.state.panelId ||
      (chats.sameProject(state, managed.state) && state.agentId && state.agentId === managed.state.agentId));
    if (index >= 0) states[index] = managed.state;
    else states.push(managed.state);
  }
  const savedIds = new Set(saved.map(state => state.panelId));
  return states.map(state => {
    const running = live().some(panel => (panel.state.panelId === state.panelId ||
      (chats.sameProject(panel.state, state) && state.agentId && panel.state.agentId === state.agentId)) && ports.running(panel));
    const projectRoot = state.projectRoot ?? fallback;
    const known = summaries.get(projectRoot);
    const summary = state.agentId && known ? chatSummary(state.agentId, known, internals.get(projectRoot) ?? (() => false)) : undefined;
    const busy = running || Boolean(summary?.active), waiting = Boolean(summary?.waiting);
    const opened = open.has(state.panelId);
    const kept = savedIds.has(state.panelId) || saved.some(entry => chats.sameProject(entry, state) && state.agentId && entry.agentId === state.agentId);
    // Without the plugin's summary, a chat's runs are unknown: saved and open chats stay listed, runtime-only ones do not.
    const empty = Boolean(state.agentId && known && (summary?.runCount ?? 0) === 0);
    const hidden = !opened && (empty || (!kept && !busy));
    return { state, running: busy, ...(hidden ? { hidden } : {}), ...(waiting ? { waiting } : {}),
      ...(summary ? { runCount: summary.runCount, workingHelpers: summary.workingHelpers } : {}),
      ...(summary?.lastActivity ? { lastActivity: summary.lastActivity } : {}),
      ...(summary?.firstQuestion ? { firstQuestion: summary.firstQuestion } : {}) };
  });
}
