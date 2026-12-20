/**
 * The owner sessions of one chat (refactoring unit E9): their lanes, "+" adding one, and stopping, resetting or compacting
 * one session's conversation without touching the others. The chat's controller keeps the turns and the messages; it hands
 * this part what a session operation needs (`OwnerSessionsHost`). Numbers, closed and hidden owners stay the plugin's.
 */
import { localize } from "../../common/localization";
import { diagnostics } from "../../common/diagnostics";

// The controller's log, as before the move: session.stop.requested, session.reset, session.compact.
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
  conductorChat(): boolean;
  /** Whether the primary session is in a turn now, and its run. */
  primaryBusy(): boolean;
  primaryRunId(): string | undefined;
  /** Stops the primary session's turn as the chat's stop does. */
  stopPrimary(): Promise<void>;
  closed(agentId: string): boolean;
  /** Whether the plugin already numbered this session ("+" numbers it before it has a lane). */
  numbered(agentId: string): boolean;
  /** Whether the whole chat's conversation is being replaced now. */
  conversationBusy(): boolean;
  disposed(): boolean;
  /** Resolves at the next change of the chat's running sessions. */
  nextIdle(): Promise<void>;
  /** Waits for a topic index being read now, and forgets one session's topics. */
  topicsSettled(): Promise<void>;
  forgetTopics(agentId: string): void;
  cancel(agentId: string, runId: string): Promise<unknown>;
  resetConversation(agentId: string): Promise<{ readonly conversationId: string; readonly startedAt: string }>;
  /** Whether the runtime compacts a conversation in place, and the compaction. */
  canCompact(): boolean;
  compactConversation(agentId: string, instructions?: string): Promise<C>;
  /** Messages that waited for the session continue on it (the lane's next follow-up, then the freed session). */
  resume(agentId: string): void;
  newLane(agentId: string): L;
}

export class OwnerSessions<L extends OwnerLane, C extends { readonly status: string }> {
  /** Sessions whose conversation is being replaced or compacted: they take no new turn until it is done. */
  private readonly resets = new Set<string>();
  /** Of those, the sessions being compacted now. */
  private readonly compactions = new Set<string>();

  public constructor(private readonly host: OwnerSessionsHost<L, C>) {}

  public resetting(agentId: string): boolean { return this.resets.has(agentId); }
  public compacting(agentId: string): boolean { return this.compactions.has(agentId); }

  /** The next internal session identity: never one in use, closed or numbered ("+" numbers before a lane exists). */
  public nextId(): string {
    const host = this.host, primary = host.primary();
    const taken = (id: string) => host.lanes.some(lane => lane.agentId === id) || host.closed(id) || host.conductorChat() && host.numbered(id);
    let index = 1;
    while (taken(`${primary}-c${index}`)) index++;
    return `${primary}-c${index}`;
  }

  /** Adds an owner session before its first message ("+", Human 2026-11-13, b2566df0); the plugin numbers it. */
  public add(): string | undefined {
    if (!this.host.primary() || !this.host.conductorChat()) return undefined;
    const lane = this.host.newLane(this.nextId());
    this.host.lanes.push(lane);
    return lane.agentId;
  }

  /** Takes back a session "+" just added when the plugin refused to number it (the project's owner limit). */
  public forget(agentId: string): void {
    const index = this.host.lanes.findIndex(lane => lane.agentId === agentId && !lane.created && !lane.busy && !lane.followUps.length);
    if (index >= 0) this.host.lanes.splice(index, 1);
  }

  /** Whether an owner session of this chat (the primary one included) is working now or still has messages waiting for it. */
  public running(agentId: string): boolean {
    if (agentId === this.host.primary()) return this.host.primaryBusy();
    const lane = this.host.lanes.find(value => value.agentId === agentId);
    return Boolean(lane && (lane.busy || lane.uncertain || lane.followUps.length));
  }

  /** Whether the session is in a turn now; messages only waiting for it do not count. */
  public active(agentId: string): boolean {
    if (agentId === this.host.primary()) return this.host.primaryBusy();
    const lane = this.host.lanes.find(value => value.agentId === agentId);
    return Boolean(lane && (lane.busy || lane.uncertain));
  }

  /** Stops one owner session's running turn, as the chat's stop does for every session; finished work is not undone. */
  public async stop(agentId: string): Promise<void> {
    if (agentId === this.host.primary()) {
      if (!this.host.primaryBusy()) return;
      log.info("session.stop.requested", { agentId, runId: this.host.primaryRunId() });
      await this.host.stopPrimary();
      return;
    }
    const lane = this.host.lanes.find(value => value.agentId === agentId && value.busy);
    if (!lane) return;
    lane.cancelRequested = true;
    log.info("session.stop.requested", { agentId, runId: lane.runId });
    if (lane.runId) await this.host.cancel(lane.agentId, lane.runId).catch(() => undefined);
  }

  /**
   * Starts one session of this chat on a new conversation (Human 2026-11-15, message fcda0521: reset per owner, not the
   * whole chat). Only that session's runtime conversation and the topic routing remembers for it end; the other sessions,
   * the timeline, waiting messages, numbers and helper runs stay. A working session finishes or stops first, and takes no
   * new turn until its conversation is replaced. Returns the new conversation, or undefined for a session not started yet.
   */
  public async reset(agentId: string): Promise<{ readonly conversationId: string; readonly startedAt: string } | undefined> {
    this.owned(agentId, "sessionTabs.reset.unavailable");
    if (this.resets.has(agentId) || this.host.conversationBusy()) throw new Error(localize("sessionTabs.reset.busy"));
    this.resets.add(agentId);
    try {
      while (this.active(agentId)) {
        if (this.host.disposed()) throw new Error(localize("sessionTabs.reset.unavailable"));
        await this.host.nextIdle();
      }
      if (this.host.disposed()) throw new Error(localize("sessionTabs.reset.unavailable"));
      // A topic index being read now would bring back this session's old topic after it is forgotten.
      await this.host.topicsSettled();
      const known = this.host.lanes.find(value => value.agentId === agentId);
      const result = known && !known.created ? undefined : await this.host.resetConversation(agentId);
      this.host.forgetTopics(agentId);
      log.info("session.reset", { agentId, conversationId: result?.conversationId });
      return result;
    } finally {
      this.resets.delete(agentId);
      if (!this.host.disposed()) this.host.resume(agentId);
    }
  }

  /**
   * Compacts one session's conversation now (Human 2026-11-16, message cc65f550): it keeps its provider session and the
   * gist of its conversation; only its context shrinks. A working session is not compacted (the Human compacts it after
   * the turn ends; nothing is stopped for it). Messages for the session wait meanwhile and start on the compacted
   * conversation; the other sessions are not touched.
   */
  public async compact(agentId: string, unsupported: () => C, noConversation: () => C, instructions?: string): Promise<C> {
    const lane = this.owned(agentId, "sessionTabs.compact.unavailable");
    if (this.resets.has(agentId) || this.host.conversationBusy()) throw new Error(localize("sessionTabs.compact.busy"));
    if (this.active(agentId)) throw new Error(localize("sessionTabs.compact.running"));
    if (lane && !lane.created) return noConversation();
    if (!this.host.canCompact()) return unsupported();
    this.resets.add(agentId);
    this.compactions.add(agentId);
    try {
      const result = await this.host.compactConversation(agentId, instructions);
      const usage = result as { readonly before?: { readonly usedTokens?: number }; readonly after?: { readonly usedTokens?: number } };
      log.info("session.compact", { agentId, status: result.status, before: usage.before?.usedTokens, after: usage.after?.usedTokens });
      return result;
    } finally {
      this.compactions.delete(agentId);
      this.resets.delete(agentId);
      if (!this.host.disposed()) this.host.resume(agentId);
    }
  }

  /** Throws unless `agentId` is one of this chat's sessions (`unavailable` names the message); returns its lane, if any. */
  private owned(agentId: string, unavailable: string): L | undefined {
    const lane = this.host.lanes.find(value => value.agentId === agentId), primary = this.host.primary();
    if (!primary || (agentId !== primary && !lane && INTERNAL_SESSION.exec(agentId)?.[1] !== primary)) throw new Error(localize(unavailable));
    return lane;
  }
}
