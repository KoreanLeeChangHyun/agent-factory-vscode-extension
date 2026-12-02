/**
 * Timeline host (refactoring unit E4): restores a chat panel's conversation history, a page at a time, across the
 * chat's Main sessions and their earlier conversations. Moved from the panel manager without changing behaviour; the
 * runtime client reads the pages from the plugin's `history` screen snapshot (`history/snapshot.ts`).
 */
import type { ConversationHistory, HistoryClient, HistoryRequest, TimelinePanel, TimelinePorts } from "./ports";

type SessionConversations = TimelinePanel["state"]["sessionConversations"];

/** Messages keep the session they came from, so the chat's session tabs can show it (Human 2026-11-08). */
export function withSession(history: ConversationHistory, agentId: string): ConversationHistory {
  // Messages inherited from a forked conversation keep the agent that holds them.
  return { ...history, messages: history.messages.map(message => ({ ...message, agentId: message.agentId ?? agentId })) };
}

export class TimelineHost<Panel extends TimelinePanel> {
  public constructor(private readonly ports: TimelinePorts<Panel>) {}

  public handles(message: { readonly type: string }): message is HistoryRequest { return message.type === "history.request"; }

  /** An earlier page, or a session tab's page, that the webview asks for. */
  public async handle(panel: Panel, message: HistoryRequest): Promise<void> {
    switch (message.type) {
      case "history.request": {
        const connection = await this.ports.connect(panel);
        if (connection.available) await this.restore(panel, connection.client, message.before, message.session);
        return;
      }
    }
  }

  public async restore(panel: Panel, client: HistoryClient, before?: string, session?: string): Promise<void> {
    const agentId = panel.state.agentId;
    if (!agentId || !client.history) return;
    try {
      // A session tab pages through exactly one Main session of this chat (Human 2026-11-08, "지휘자 세션 탭").
      if (session && !(await client.chatSessionIds?.(agentId).catch(() => [agentId]) ?? [agentId]).includes(session)) return;
      const history = session ? await this.sessionHistory(client, session, before, panel.state.conversationId, panel.state.sessionConversations?.[session])
        : await this.chatHistory(client, agentId, before, panel.state.sessionConversations);
      if (panel.disposed || panel.state.agentId !== agentId ||
          history.conversationId !== panel.state.conversationId) return;
      await this.ports.post(panel, { type: "conversation.history", agentId, history, ...(session ? { session } : {}) });
    } catch (error) {
      if (panel.disposed || panel.state.agentId !== agentId) return;
      await this.ports.post(panel, { type: "host.notice", level: "error",
        text: `Unable to restore conversation history: ${error instanceof Error ? error.message : String(error)}` });
    }
  }

  /**
   * One page of the chat's finished runs across its primary and internal sessions, in run order. Internal sessions
   * answer the same chat, so a chat reopened without its cached view still shows their answers (observed 2026-10-18:
   * after a restart only the primary session's turns came back).
   */
  public async chatHistory(client: HistoryClient, agentId: string, before?: string, earlier?: SessionConversations): Promise<ConversationHistory> {
    const limit = 50, page = { limit, ...(before ? { before } : {}) };
    // Each message keeps the session it came from, so the chat's session tabs can show it (Human 2026-11-08).
    const primary = withSession(await client.history!(agentId, page), agentId);
    const sessionIds = await client.chatSessionIds?.(agentId).catch(() => [agentId]) ?? [agentId];
    // A session reset alone started a new conversation; the chat's timeline still shows what it said before.
    const archived = (id: string) => (earlier?.[id] ?? []).map(conversationId =>
      client.history!(id, { ...page, conversationId }).then(part => withSession(part, id)).catch(() => undefined));
    if (sessionIds.length < 2 && !earlier?.[agentId]?.length) return primary;
    const internal = await Promise.all([...archived(agentId), ...sessionIds.filter(id => id !== agentId).flatMap(id =>
      [client.history!(id, page).then(part => withSession(part, id)).catch(() => undefined), ...archived(id)])]);
    const parts = [primary, ...internal.filter((part): part is ConversationHistory => Boolean(part))];
    // Run identities sort by creation time across sessions.
    const runs = [...new Set(parts.flatMap(part => part.messages.map(message => message.runId)))].sort();
    const kept = new Set(runs.slice(-limit));
    const more = runs.length > kept.size || parts.some(part => part.nextBefore);
    const messages = parts.flatMap(part => part.messages).filter(message => kept.has(message.runId))
      .sort((left, right) => left.runId.localeCompare(right.runId));
    const nextBefore = more ? [...kept][0] : undefined;
    return { ...(primary.conversationId ? { conversationId: primary.conversationId } : {}), messages, ...(nextBefore ? { nextBefore } : {}) };
  }

  /** One page of a single Main session of this chat, under the chat's conversation, for that session's tab. */
  public async sessionHistory(client: HistoryClient, session: string, before: string | undefined, conversationId: string | undefined, earlier: readonly string[] = []): Promise<ConversationHistory> {
    const limit = 50, page = { limit, ...(before ? { before } : {}) };
    const part = withSession(await client.history!(session, page), session);
    if (!earlier.length) return { ...(conversationId ? { conversationId } : {}), messages: part.messages, ...(part.nextBefore ? { nextBefore: part.nextBefore } : {}) };
    // The session's conversations before its own resets, newest page across all of them.
    const parts = [part, ...(await Promise.all(earlier.map(id => client.history!(session, { ...page, conversationId: id }).then(value => withSession(value, session)).catch(() => undefined))))
      .filter((value): value is ConversationHistory => Boolean(value))];
    const runs = [...new Set(parts.flatMap(value => value.messages.map(message => message.runId)))].sort();
    const kept = new Set(runs.slice(-limit));
    const more = runs.length > kept.size || parts.some(value => value.nextBefore);
    const messages = parts.flatMap(value => value.messages).filter(message => kept.has(message.runId)).sort((left, right) => left.runId.localeCompare(right.runId));
    const nextBefore = more ? [...kept][0] : undefined;
    return { ...(conversationId ? { conversationId } : {}), messages, ...(nextBefore ? { nextBefore } : {}) };
  }
}
