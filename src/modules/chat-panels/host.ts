/**
 * Chat panels host (refactoring unit E6): answers the chat's session and conversation list requests and joins the
 * sub-features: the saved chats (`sidebar/saved-chats.ts`), the sidebar list (`sidebar/listing.ts`), deletion
 * (`sidebar/deletion.ts`) and project binding (`restore/project-binding.ts`). Moved from the panel manager without
 * changing behaviour or the workspaceState keys.
 */
import { ProjectBinding } from "./restore/project-binding";
import { SavedChats } from "./sidebar/saved-chats";
import { sidebarAgents } from "./sidebar/listing";
import { deleteChat, previewDeletion } from "./sidebar/deletion";
import type { ChatPanelState } from "./restore/state";
import type { ChatPanelsPorts, PanelRecord, PanelRequest, SidebarAgent } from "./ports";

const HANDLED: ReadonlySet<string> = new Set<PanelRequest["type"]>(["sessions.request", "conversations.request", "conversation.read"]);

export class ChatPanelsHost<TPanel extends PanelRecord> {
  /** The sidebar's saved chats and the chats deleted in this window. */
  public readonly chats: SavedChats;
  /** Each panel's project. */
  public readonly binding: ProjectBinding;

  public constructor(private readonly ports: ChatPanelsPorts<TPanel>) {
    this.chats = new SavedChats(ports);
    this.binding = new ProjectBinding({ store: () => ports.store(), workspaceRoots: () => ports.workspaceRoots(),
      connect: projectRoot => ports.connect(projectRoot), saved: () => this.chats.savedAgents() });
  }

  public handles(message: { readonly type: string }): message is PanelRequest { return HANDLED.has(message.type); }

  /** The chat's session menu and its saved conversations: lists and pages read from the panel's own runtime. */
  public async handle(panel: TPanel, message: PanelRequest): Promise<void> {
    switch (message.type) {
      case "sessions.request":
        await this.sendSessionList(panel);
        return;
      case "conversations.request":
      case "conversation.read": {
        const agentId = panel.state.agentId;
        try {
          if (!agentId) {
            if (message.type === "conversations.request") await this.ports.post(panel, { type: "conversations.list", conversations: [] });
            return;
          }
          const connection = await this.ports.connectPanel(panel);
          if (!connection.available) throw new Error(connection.diagnostic);
          if (message.type === "conversations.request") {
            if (!connection.client.conversations) throw new Error("Conversation history is unavailable.");
            const conversations = await connection.client.conversations(agentId);
            if (panel.state.agentId === agentId) await this.ports.post(panel, { type: "conversations.list", conversations });
          } else {
            if (!connection.client.history) throw new Error("Conversation history is unavailable.");
            const history = await connection.client.history(agentId, { limit: 50, conversationId: message.conversationId, before: message.before });
            if (panel.state.agentId === agentId) await this.ports.post(panel, { type: "conversation.read.result", requestId: message.requestId, history });
          }
        } catch (error) {
          if (panel.state.agentId !== agentId) return;
          const detail = error instanceof Error ? error.message : String(error);
          await this.ports.post(panel, message.type === "conversations.request"
            ? { type: "conversations.list", conversations: [], error: detail }
            : { type: "conversation.read.result", requestId: message.requestId, error: detail });
        }
        return;
      }
    }
  }

  /** The project's Main sessions for the chat's session menu, without internal and deleted ones. */
  public async sendSessionList(panel: TPanel): Promise<void> {
    const connection = await this.ports.connectPanel(panel);
    if (!connection.available) {
      await this.ports.post(panel, { type: "sessions.list", sessions: [] });
      await this.ports.post(panel, { type: "host.notice", level: "error", text: connection.diagnostic });
      return;
    }
    try {
      const listed = await connection.client.listSessions();
      const known = new Set(listed.map(session => session.agentId));
      const sessions = listed.filter(session => !this.ports.internalSession(session.agentId, known) &&
        !this.chats.removedChat({ ...panel.state, agentId: session.agentId }));
      await this.ports.post(panel, { type: "sessions.list", sessions });
    } catch (error) {
      await this.ports.post(panel, { type: "sessions.list", sessions: [] });
      await this.ports.post(panel, {
        type: "host.notice",
        level: "error",
        text: error instanceof Error ? error.message : String(error)
      });
    }
  }

  public sidebarAgents(): Promise<SidebarAgent[]> {
    return sidebarAgents(this.chats, this.ports);
  }

  public previewDeletion(state: ChatPanelState): Promise<number | undefined> {
    return previewDeletion(this.chats, this.ports, state);
  }

  public delete(state: ChatPanelState, options: { readonly withTasks?: boolean } = {}): Promise<readonly string[]> {
    return deleteChat(this.chats, this.ports, state, options);
  }
}
