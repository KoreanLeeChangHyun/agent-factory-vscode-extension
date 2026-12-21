/**
 * The sessions of one owner chat (its primary session and internal `-cN` sessions): their next identity, whether one is
 * in a turn, and compacting one session's conversation without touching the others. The chat's controller keeps the
 * turns and the messages; it hands this part what a session operation needs (`OwnerSessionsHost`).
 */
import { localize } from "../../common/localization";
import { diagnostics } from "../../common/diagnostics";

// The controller's log, as before the move: session.compact.
const log = diagnostics("controller");
const INTERNAL_SESSION = /^(.+)-c(\d+)$/;

/** One additional session of the chat, as far as these operations need it. */
export interface OwnerLane {
  readonly agentId: string;
  created: boolean;
  busy: boolean;
  runId?: string;
  cancelRequested: boolean;
  uncertain?: boolean;
  readonly followUps: unknown[];
}

export interface OwnerSessionsHost<L extends OwnerLane, C> {
  /** The chat's additional sessions (the controller's own list). */
  readonly lanes: L[];
  /** The chat's primary session; undefined before it exists. */
  primary(): string | undefined;
  /** Whether the primary session is in a turn now. */
  primaryBusy(): boolean;
  /** Whether the whole chat's conversation is being replaced now. */
  conversationBusy(): boolean;
  disposed(): boolean;
  /** Whether the runtime compacts a conversation in place, and the compaction. */
  canCompact(): boolean;
  compactConversation(agentId: string, instructions?: string): Promise<C>;
  /** Messages that waited for the session continue on it (the lane's next follow-up). */
  resume(agentId: string): void;
}

export class OwnerSessions<L extends OwnerLane, C extends { readonly status: string }> {
  /** Sessions whose conversation is being compacted: they take no new turn until it is done. */
  private readonly compactions = new Set<string>();

  public constructor(private readonly host: OwnerSessionsHost<L, C>) {}

  public resetting(agentId: string): boolean { return this.compactions.has(agentId); }
  public compacting(agentId: string): boolean { return this.compactions.has(agentId); }

  /** The next internal session identity: never one in use. */
  public nextId(): string {
    const host = this.host, primary = host.primary();
    let index = 1;
    while (host.lanes.some(lane => lane.agentId === `${primary}-c${index}`)) index++;
    return `${primary}-c${index}`;
  }

  /** Whether the session is in a turn now; messages only waiting for it do not count. */
  public active(agentId: string): boolean {
    if (agentId === this.host.primary()) return this.host.primaryBusy();
    const lane = this.host.lanes.find(value => value.agentId === agentId);
    return Boolean(lane && (lane.busy || lane.uncertain));
  }

  /**
   * Compacts one session's conversation now (Human 2026-11-16, message cc65f550): it keeps its provider session and the
   * gist of its conversation; only its context shrinks. A working session is not compacted (the Human compacts it after
   * the turn ends; nothing is stopped for it). Messages for the session wait meanwhile and start on the compacted
   * conversation; the other sessions are not touched.
   */
  public async compact(agentId: string, unsupported: () => C, noConversation: () => C, instructions?: string): Promise<C> {
    const lane = this.owned(agentId);
    if (this.compactions.has(agentId) || this.host.conversationBusy()) throw new Error(localize("sessionTabs.compact.busy"));
    if (this.active(agentId)) throw new Error(localize("sessionTabs.compact.running"));
    if (lane && !lane.created) return noConversation();
    if (!this.host.canCompact()) return unsupported();
    this.compactions.add(agentId);
    try {
      const result = await this.host.compactConversation(agentId, instructions);
      const usage = result as { readonly before?: { readonly usedTokens?: number }; readonly after?: { readonly usedTokens?: number } };
      log.info("session.compact", { agentId, status: result.status, before: usage.before?.usedTokens, after: usage.after?.usedTokens });
      return result;
    } finally {
      this.compactions.delete(agentId);
      if (!this.host.disposed()) this.host.resume(agentId);
    }
  }

  /** Throws unless `agentId` is one of this chat's sessions; returns its lane, if any. */
  private owned(agentId: string): L | undefined {
    const lane = this.host.lanes.find(value => value.agentId === agentId), primary = this.host.primary();
    if (!primary || (agentId !== primary && !lane && INTERNAL_SESSION.exec(agentId)?.[1] !== primary)) throw new Error(localize("sessionTabs.compact.unavailable"));
    return lane;
  }
}
