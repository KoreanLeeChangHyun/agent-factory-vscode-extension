/**
 * Which project a chat panel belongs to: the binding recorded per panel, the saved chat's root, or, for an old snapshot
 * without a root, the one workspace project whose runtime holds its Main session.
 */
import { isAbsolute } from "node:path";
import type { ChatPanelState } from "./state";
import type { PanelRuntime, PanelStore } from "../ports";

/** Per panel (workspaceState): the project root the chat belongs to. */
const PROJECT_BINDING_PREFIX = "agentFactory.panel.project.";

export interface ProjectBindingPorts {
  store(): PanelStore | undefined;
  workspaceRoots(): readonly string[];
  connect(projectRoot?: string): Promise<PanelRuntime>;
  /** The sidebar's saved chats. */
  saved(): readonly ChatPanelState[];
}

export class ProjectBinding {
  public constructor(private readonly ports: ProjectBindingPorts) {}

  public restore(state: ChatPanelState): ChatPanelState {
    const saved = this.ports.store()?.get<string>(PROJECT_BINDING_PREFIX + state.panelId);
    const known = typeof saved === "string" && isAbsolute(saved) && !saved.includes("\0") ? saved : undefined;
    const projectRoot = known ?? state.projectRoot ?? this.ports.saved().find(entry => entry.panelId === state.panelId)?.projectRoot;
    return projectRoot ? { ...state, projectRoot } : state;
  }

  public async remember(state: ChatPanelState): Promise<void> {
    if (state.projectRoot) await this.ports.store()?.update(PROJECT_BINDING_PREFIX + state.panelId, state.projectRoot);
  }

  public async recover(state: ChatPanelState): Promise<ChatPanelState> {
    state = this.restore(state);
    if (state.projectRoot) return state;
    const agentId = (state.role ?? "main") === "main" ? state.agentId : state.capturedRun?.parentAgentId;
    if (!agentId) return state;
    const roots = [...new Set([...this.ports.workspaceRoots(),
      ...this.ports.saved().map(entry => entry.projectRoot).filter((root): root is string => Boolean(root))])];
    if (roots.length < 2) return state;
    const matches: { root: string; conversationId?: string }[] = [];
    let unavailable = false;
    for (const root of roots) {
      try {
        const connection = await this.ports.connect(root);
        if (!connection.available) { unavailable = true; continue; }
        const session = (await connection.client.listSessions()).find(session => session.agentId === agentId);
        if (session) matches.push({ root, conversationId: session.conversationId });
      } catch { unavailable = true; }
    }
    // Old Webview snapshots have no root. Only recorded identity establishes
    // their owner; folder order and an unavailable lookup cannot establish it.
    const conversationMatches = (state.role ?? "main") === "main" && state.conversationId
      ? matches.filter(match => match.conversationId === state.conversationId) : [];
    const selected = conversationMatches.length === 1 ? conversationMatches[0] : matches.length === 1 ? matches[0] : undefined;
    if (unavailable) throw new Error("Stored panel project could not be confirmed because a runtime lookup is unavailable");
    if (selected) return { ...state, projectRoot: selected.root };
    if (matches.length > 1) throw new Error("Stored panel project is ambiguous; its recorded identities match multiple workspace projects");
    return state;
  }
}
