import type { ChatOutput, MessageRoute } from "./output-presenter";

/** UI observations only. Cached observations never resume or complete an execution. */
export interface ConversationFlow {
  readonly chatId: string;
  readonly title: string;
  readonly routes: readonly (MessageRoute & { readonly restored?: boolean })[];
  readonly outputs: readonly (ChatOutput & { readonly restored?: boolean })[];
}

export class MessageFlowStore {
  private readonly chats = new Map<string, ConversationFlow>();

  public constructor(saved: readonly ConversationFlow[] = []) {
    for (const chat of saved) {
      if (!chat || typeof chat.chatId !== "string" || !Array.isArray(chat.routes) || !Array.isArray(chat.outputs)) continue;
      this.chats.set(chat.chatId, { ...chat, routes: chat.routes.map(route => ({ ...route, restored: true })),
        outputs: chat.outputs.map(output => ({ ...output, restored: true })) });
    }
  }

  public record(chatId: string, title: string, event: { route: MessageRoute } | { output: ChatOutput }): void {
    const old = this.chats.get(chatId) ?? { chatId, title, routes: [], outputs: [] };
    if ("route" in event) {
      const route = event.route;
      const previous = old.routes.find(item => item.messageId === route.messageId);
      if (previous?.producer === route.producer && previous.revision >= route.revision && !previous.restored) return;
      this.chats.set(chatId, { ...old, title, routes: previous
        ? old.routes.map(item => item.messageId === route.messageId ? route : item) : [...old.routes, route] });
    } else {
      const output = event.output;
      const previous = old.outputs.find(item => item.id === output.id);
      if (previous?.producer === output.producer && previous.revision >= output.revision && !previous.restored) return;
      const ids = new Set(output.runs.map(run => run.runId));
      this.chats.set(chatId, { ...old, title, outputs: [...old.outputs.filter(item => item.id !== output.id &&
        !item.runs.some(run => ids.has(run.runId))), output] });
    }
  }

  public snapshot(): readonly ConversationFlow[] { return [...this.chats.values()]; }
}
