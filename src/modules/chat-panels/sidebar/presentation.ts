/**
 * How the Agent sidebar shows one chat (사용자님 2026-12-06): its title (the name the person gave it, else the first line
 * of its first question), its state (waiting for the person, working, else how long ago it was last active) and its
 * place (waiting chats first, then working ones, then the person's order).
 */
import { localize } from "../../../common/localization";
import { LEGACY_CHAT_TITLES, PERFORMER_CHAT_TITLE } from "../restore/state";
import type { SidebarAgent } from "../ports";

/** Titles a chat gets without the person naming it: the current default and the earlier ones. */
const DEFAULT_TITLES: ReadonlySet<string> = new Set([PERFORMER_CHAT_TITLE, ...LEGACY_CHAT_TITLES]);
/** Characters of a first question's first line a title keeps. */
const TITLE_LENGTH = 60;

/** The first non-empty line of a question, shortened to a title. */
export function questionTitle(question: string | undefined): string | undefined {
  const line = question?.split(/\r?\n/).map(value => value.trim()).find(Boolean);
  if (!line) return undefined;
  const characters = [...line];
  return characters.length > TITLE_LENGTH ? characters.slice(0, TITLE_LENGTH - 1).join("").trimEnd() + "…" : line;
}

/** Whether the person named the chat (its title is neither a default nor its session ID). */
export function namedChat(agent: Pick<SidebarAgent, "state">): boolean {
  const title = agent.state.title?.trim();
  return Boolean(title) && !DEFAULT_TITLES.has(title) && title !== agent.state.agentId;
}

export function sidebarTitle(agent: Pick<SidebarAgent, "state" | "firstQuestion">): string {
  if (namedChat(agent)) return agent.state.title.trim();
  return questionTitle(agent.firstQuestion) ?? localize("ui.new.chat");
}

/** "just now", "N minutes ago", "N hours ago" or "N days ago"; undefined without a valid time. */
export function relativeTime(value: string | undefined, now: number): string | undefined {
  const at = value ? Date.parse(value) : NaN;
  if (!Number.isFinite(at)) return undefined;
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return localize("ui.sidebar.time.now");
  if (minutes < 60) return localize("ui.sidebar.time.minutes", minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return localize("ui.sidebar.time.hours", hours);
  return localize("ui.sidebar.time.days", Math.floor(hours / 24));
}

/** The chat's state line: waiting for the person, working, else its last activity; with its working helpers. */
export function sidebarStatus(agent: SidebarAgent, now: number): string | undefined {
  const state = agent.waiting ? localize("ui.sidebar.state.waiting") : agent.running ? localize("ui.sidebar.state.working")
    : relativeTime(agent.lastActivity, now);
  const helpers = agent.workingHelpers ? localize("ui.sidebar.helpers", agent.workingHelpers) : undefined;
  return [state, helpers].filter(Boolean).join(" · ") || undefined;
}

/** 0: waits for the person, 1: working, 2: the rest (kept in the person's order). */
export function sidebarRank(agent: Pick<SidebarAgent, "waiting" | "running">): number {
  return agent.waiting ? 0 : agent.running ? 1 : 2;
}

/** Waiting chats first, then working ones; each rank keeps the given order. */
export function sidebarOrder<T extends Pick<SidebarAgent, "waiting" | "running">>(agents: readonly T[]): T[] {
  return agents.map((agent, index) => ({ agent, index }))
    .sort((left, right) => sidebarRank(left.agent) - sidebarRank(right.agent) || left.index - right.index)
    .map(({ agent }) => agent);
}
