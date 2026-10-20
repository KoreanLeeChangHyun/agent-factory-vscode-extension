import { assignProposals, parseTopicRegistry, type ProposalClaim, type TopicRegistry } from "../../../modules/chat/topic-references";

interface Storage {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}

const PREFIX = "agentFactory.topicReferences.v1.";
const CHAT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

/**
 * Proposal numbers are chat UI data kept beside the chat, not runtime session state. Every claim runs in one queue, so
 * two answers finishing together or two open views of the same chat never receive the same number.
 */
export class TopicReferenceStore {
  private pending: Promise<unknown> = Promise.resolve();
  public constructor(private readonly storage: Storage) {}

  public read(chatId: string): Promise<TopicRegistry> {
    return this.enqueue(async () => this.current(chatId));
  }

  public claim(chatId: string, claims: readonly ProposalClaim[]): Promise<TopicRegistry> {
    return this.enqueue(async () => {
      const current = this.current(chatId);
      const next = assignProposals(current, claims);
      if (next !== current) await this.storage.update(PREFIX + chatId, next);
      return next;
    });
  }

  private current(chatId: string): TopicRegistry {
    if (!CHAT_ID.test(chatId)) throw new Error("Invalid chat identity for proposal references");
    return parseTopicRegistry(this.storage.get(PREFIX + chatId));
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation, operation);
    this.pending = result.catch(() => undefined);
    return result;
  }
}
