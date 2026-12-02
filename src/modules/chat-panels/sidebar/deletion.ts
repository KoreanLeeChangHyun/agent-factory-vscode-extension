/** Deleting a chat from the Agent sidebar: its runtime session and records first, then its panels and saved entries. */
import { localize } from "../../../common/localization";
import type { ChatPanelState } from "../restore/state";
import type { ChatPanelsPorts, PanelRecord } from "../ports";
import type { SavedChats } from "./saved-chats";

/**
 * Counts the ended tasks deleted with this chat, or undefined when the
 * runtime predates the preview. A refusal is thrown before confirmation.
 */
export async function previewDeletion<TPanel extends PanelRecord>(chats: SavedChats, ports: ChatPanelsPorts<TPanel>,
  state: ChatPanelState): Promise<number | undefined> {
  const owner = [...ports.panels()].find(panel => panel.state.panelId === state.panelId);
  const selected = owner?.state ?? chats.savedAgents().find(entry => entry.panelId === state.panelId) ?? state;
  if (!selected.agentId) return 0;
  const connection = owner ? await ports.connectPanel(owner) : await ports.connect(selected.projectRoot);
  if (!connection.available || !connection.client.previewAgentDeletion) return undefined;
  try { return (await connection.client.previewAgentDeletion(selected.agentId)).tasks; }
  catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "invalid_arguments") return undefined;
    throw error;
  }
}

/** Returns the panel IDs of the deleted chat. */
export async function deleteChat<TPanel extends PanelRecord>(chats: SavedChats, ports: ChatPanelsPorts<TPanel>,
  state: ChatPanelState, options: { readonly withTasks?: boolean } = {}): Promise<readonly string[]> {
  const panels = () => [...ports.panels()];
  const matches = panels().filter(panel => chats.sameProject(panel.state, state) && (panel.state.panelId === state.panelId ||
    Boolean(state.agentId && panel.state.agentId === state.agentId)));
  const selected = matches.find(panel => panel.state.panelId === state.panelId)?.state ??
    chats.savedAgents().find(entry => entry.panelId === state.panelId) ?? state;
  const ids = new Set([selected.panelId, ...matches.map(panel => panel.state.panelId),
    ...chats.savedAgents().filter(entry => chats.sameProject(entry, selected) && selected.agentId && entry.agentId === selected.agentId).map(entry => entry.panelId)]);
  if ([...ids].some(id => chats.deletingPanels.has(id))) throw new Error(localize("ui.sidebar.delete.pending"));
  if (matches.some(panel => ports.busy(panel))) throw new Error(localize("ui.sidebar.delete.busy"));
  for (const id of ids) chats.deletingPanels.add(id);
  try {
    if (selected.agentId) {
      const owner = matches.find(panel => panel.state.panelId === selected.panelId);
      const connection = owner ? await ports.connectPanel(owner) : await ports.connect(selected.projectRoot);
      if (!connection.available || !connection.client.deleteAgent) throw new Error(localize("ui.sidebar.delete.unavailable"));
      await connection.client.deleteAgent(selected.agentId, { withTasks: options.withTasks });
      chats.deletedAgentIds.add(chats.agentIdentity(selected));
      ports.agentDeleted(connection.client, selected);
    }
    // UI markers prevent stale serialized drafts from reviving. The runtime
    // records have already been physically deleted before this point.
    for (const id of ids) chats.deletedPanels.add(id);
    for (const panel of panels()) {
      if (ids.has(panel.state.panelId) || (chats.sameProject(panel.state, selected) && selected.agentId && (panel.state.agentId === selected.agentId ||
          panel.state.capturedRun?.agentId === selected.agentId))) panel.panel.dispose();
    }
    await chats.forgetChat(selected, ids);
    chats.notifyAgents();
    if (selected.agentId) await ports.projectTasksChanged(selected);
    return [...ids];
  } finally { for (const id of ids) chats.deletingPanels.delete(id); }
}
