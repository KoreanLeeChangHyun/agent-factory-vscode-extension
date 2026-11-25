/** One owner session as the owner window lists it. */
export interface OwnerDisplaySession {
  readonly agentId: string;
  readonly number?: string;
  readonly closed?: true;
}

/** Which owners the owner window shows: the first open owners by number, up to the Human's owner count. */
export interface OwnerSessionDisplay {
  readonly count: number;
  /** Shown owners, in number order. */
  readonly agentIds: string[];
  /** Open (not closed) owners. */
  readonly open: number;
  /**
   * Open owners past the count: the window's "숨긴 담당자". They receive no new message until shown again
   * (Human 2026-11-25, message c405bef5).
   */
  readonly hidden: string[];
}

export function ownerSessionDisplay(sessions: readonly OwnerDisplaySession[], count: number): OwnerSessionDisplay {
  const order = (session: OwnerDisplaySession) => Number(session.number?.slice(1) || Infinity);
  const open = [...new Set(sessions.filter(session => !session.closed).sort((a, b) => order(a) - order(b)).map(session => session.agentId))];
  return { count, agentIds: open.slice(0, count), open: open.length, hidden: open.slice(count) };
}
