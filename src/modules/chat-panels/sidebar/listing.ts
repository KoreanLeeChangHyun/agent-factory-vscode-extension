/** The Agent sidebar's chat list: saved chats, the projects' Main sessions without a saved chat, and the live chats. */
import type { ChatPanelState } from "../restore/state";
import type { ChatPanelsPorts, PanelRecord, SidebarAgent } from "../ports";
import type { SavedChats } from "./saved-chats";

export async function sidebarAgents<TPanel extends PanelRecord>(chats: SavedChats, ports: ChatPanelsPorts<TPanel>): Promise<SidebarAgent[]> {
  await chats.settled();
  let states = chats.savedAgents().filter(state => !chats.removedChat(state));
  const fallback = ports.workspaceRoots()[0];
  const live = () => [...ports.panels()];
  const roots = new Set([fallback, ...states.map(state => state.projectRoot ?? fallback),
    ...live().filter(panel => !panel.disposed).map(panel => panel.state.projectRoot ?? fallback)]);
  for (const projectRoot of roots) {
    const project = { projectRoot } as ChatPanelState;
    const connection = await ports.connect(projectRoot);
    if (!connection.available) continue;
    const listed = await connection.client.listSessions();
    const existing = new Set(listed.map(session => session.agentId));
    // Internal sessions a chat creates for concurrent answers have no window of their own; only chats are listed.
    const sessions = listed.filter(session => !ports.internalSession(session.agentId, existing));
    states = states.filter(state => !chats.sameProject(state, project) || !state.agentId ||
      (existing.has(state.agentId) && !ports.internalSession(state.agentId, existing)));
    for (const session of sessions) {
      const state = { projectRoot, agentId: session.agentId } as ChatPanelState;
      if (chats.deletedAgentIds.has(chats.agentIdentity(state))) continue;
      if (!states.some(state => chats.sameProject(state, project) && state.agentId === session.agentId)) {
        states.push({ panelId: chats.agentIdentity(state), title: session.agentId, role: "main", projectRoot, agentId: session.agentId, model: session.model });
      }
    }
  }
  for (const managed of live()) {
    if (managed.disposed || chats.removedChat(managed.state)) continue;
    if ((managed.state.role ?? "main") !== "main") continue;
    const index = states.findIndex(state => state.panelId === managed.state.panelId ||
      (chats.sameProject(state, managed.state) && state.agentId && state.agentId === managed.state.agentId));
    if (index >= 0) states[index] = managed.state;
    else states.push(managed.state);
  }
  return states.filter(state => ports.listed(state)).map(state => ({ state, running: live().some(panel =>
    (panel.state.panelId === state.panelId || (chats.sameProject(panel.state, state) && state.agentId && panel.state.agentId === state.agentId)) && ports.running(panel)) }));
}
