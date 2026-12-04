/**
 * The owner sets of the projects one window shows (refactoring unit E9; plugin unit P13, K16, K18). For each project it
 * keeps the plugin's owner set as last read, hands the window's earlier records to the plugin once, asks the plugin to
 * number the sessions a conductor chat recorded, and answers what the window and routing show: numbers, closed owners,
 * hidden owners, the display and whether "+" may add an owner. It decides none of these; the plugin does.
 */
import { DEFAULT_OWNER_LIMIT, ShownOwnerSet, type OwnerDisplay, type OwnerSetOwner, type OwnerSetPort, type OwnerTarget } from "./owner-set";
import { forgetProjectEntries, type OldKeyStore } from "../../common/old-keys";
import { detachedSession, internalSessionPrimary, joinedPrimary, recordMovedSessions } from "../conductor/index";

/** The owner count per project the window saved before the plugin kept one (VS Code global state). */
export const OLD_OWNER_COUNT_KEY = "agentFactory.controlCenter.flowSessionLimit";

/** What the window recorded of one chat (the flow store's record), as far as owners need it. */
export interface OwnerChatRecord {
  readonly chatId: string;
  readonly sessionRole?: string;
  readonly sessionNumbers?: Readonly<Record<string, string>>;
  readonly sessionLabels?: Readonly<Record<string, string>>;
  readonly closedSessions?: Readonly<Record<string, string>>;
  readonly routes: readonly { readonly agentId?: string; readonly observedAt?: string }[];
  readonly outputs: readonly { readonly runs: readonly { readonly agentId?: string }[]; readonly observedAt?: string }[];
}

export interface OwnerSession { readonly agentId: string; readonly number?: string; readonly role?: string; readonly closed?: true }

export interface ProjectOwnersHost {
  /** The chats the window recorded for the project. */
  chats(root: string): readonly OwnerChatRecord[];
  /** The store holding the owner count the window saved before the plugin kept one (`OLD_OWNER_COUNT_KEY`). */
  kept(): OldKeyStore | undefined;
  /** The project's owner set changed. */
  changed(root: string): void;
  /** The error a change reports when the plugin cannot be reached. */
  unavailable(): Error;
  warn(event: string, fields: Record<string, unknown>): void;
}

/** The chat's primary Main session: every session of a chat is it, `<it>-cN` or a session that joined it. */
export function chatPrimary(chat: OwnerChatRecord): string | undefined {
  const sessions = [...Object.keys(chat.sessionNumbers ?? {}), ...Object.keys(chat.sessionLabels ?? {}), ...chat.routes.map(route => route.agentId),
    ...chat.outputs.flatMap(output => output.runs.map(run => run.agentId))];
  // A conductor chat's records may still name an owner it detached; that session is a single of its own now.
  const first = sessions.find((agentId): agentId is string => typeof agentId === "string" && agentId.length > 0
    && !(chat.sessionRole === "conductor" && detachedSession(agentId)));
  // A session that moved between single and owner belongs to the chat the plugin records now (`internalSessionPrimary`).
  return first && (internalSessionPrimary(first) ?? first);
}

const OWNER_REFUSALS = /^owner_(primary|closed|not_closed|unknown)$/;
const conductorChat = (chat: OwnerChatRecord | undefined): chat is OwnerChatRecord => chat?.sessionRole === "conductor";

export class ProjectOwners {
  private readonly sets = new Map<string, ShownOwnerSet>();
  /** The one hand-over of each project's earlier owner records; reads wait for it. */
  private readonly adoptions = new Map<string, Promise<void>>();
  private port?: (root: string) => Promise<OwnerSetPort | undefined>;

  public constructor(private readonly host: ProjectOwnersHost) {}

  public setPort(port: (root: string) => Promise<OwnerSetPort | undefined>): void { this.port = port; }

  /** The project's owner set; undefined before the window has a plugin port. */
  public set(root: string): ShownOwnerSet | undefined {
    const resolve = this.port;
    if (!resolve) return undefined;
    let set = this.sets.get(root);
    if (set) return set;
    const port = async (): Promise<OwnerSetPort> => {
      const found = await resolve(root);
      if (!found) throw this.host.unavailable();
      return found;
    };
    set = new ShownOwnerSet({
      read: async () => (await port()).read(),
      add: async (room, agentId) => (await port()).add(room, agentId),
      close: async (room, agentId, closed) => (await port()).close(room, agentId, closed),
      label: async (room, agentId, label) => (await port()).label(room, agentId, label),
      limit: async count => (await port()).limit(count),
      numbers: async (room, numbers) => (await port()).numbers(room, numbers)
    }, view => {
      // Which chat each moved session belongs to now (single ↔ owner), for every part that asks (`modules/conductor`).
      recordMovedSessions(root, view?.chats ?? []);
      this.host.changed(root);
    });
    this.sets.set(root, set);
    this.adoptions.set(root, this.adopt(root, set));
    return set;
  }

  /** Reads the project's owner set again (after another window or an owner command changed it). */
  public async refresh(root: string): Promise<void> {
    const set = this.set(root);
    await this.adoptions.get(root);
    await set?.refresh().catch(error => this.host.warn("owners.read.failed", { error }));
  }

  /** The window's earlier owner records, handed to the plugin once per project and host session. */
  private async adopt(root: string, set: ShownOwnerSet): Promise<void> {
    const chats = this.host.chats(root).filter(conductorChat).flatMap(chat => {
      const primary = chatPrimary(chat);
      return primary ? [{ primary, numbers: chat.sessionNumbers ?? {}, closed: Object.keys(chat.closedSessions ?? {}), labels: chat.sessionLabels ?? {} }] : [];
    });
    const saved = this.host.kept()?.get<Record<string, number>>(OLD_OWNER_COUNT_KEY)?.[root];
    try {
      await set.adopt({ ...(Number.isSafeInteger(saved) && saved! > 0 ? { count: saved } : {}), chats });
      // The plugin's limit answers from now on (사용자님 2026-12-03, message 8a5f46ba): the old count goes. Without a
      // recorded limit it stays for the next start.
      if (saved !== undefined && set.current()?.limit.recorded) await forgetProjectEntries(this.host.kept(), [OLD_OWNER_COUNT_KEY], root).catch(error => this.host.warn("owners.count.forget.failed", { error }));
      await this.numberRecorded(root);
    } catch (error) {
      this.host.warn("owners.adopt.failed", { error });
    }
  }

  /** The plugin's owners of a conductor chat, or undefined when the plugin has no record of that chat yet. */
  public recorded(root: string, chat: OwnerChatRecord): readonly OwnerSetOwner[] | undefined {
    const primary = chatPrimary(chat);
    return primary ? this.set(root)?.chat(primary)?.owners : undefined;
  }

  /**
   * Numbers each session a conductor chat recorded that the plugin has not numbered yet (`owner-add`). The window gives
   * no number of its own; it asks the plugin, which gives the project's next one.
   */
  public async numberRecorded(root: string, chatId?: string): Promise<void> {
    const set = this.set(root);
    if (!set?.current()) return;
    for (const chat of this.host.chats(root)) {
      if (!conductorChat(chat) || (chatId && chat.chatId !== chatId)) continue;
      const primary = chatPrimary(chat);
      if (!primary) continue;
      const known = new Set(set.chat(primary)?.owners.filter(owner => owner.number).map(owner => owner.agentId));
      // A session the chat detached as a single is no longer its owner, though the chat's records still name it.
      const sessions = [...new Set([primary, ...chat.routes.map(route => route.agentId), ...chat.outputs.flatMap(output => output.runs.map(run => run.agentId))])]
        .filter((agentId): agentId is string => typeof agentId === "string" && (agentId === primary || agentId.startsWith(primary + "-c")) && !detachedSession(agentId));
      for (const agentId of sessions) {
        if (known.has(agentId)) continue;
        await set.number(primary, agentId).catch(error => this.host.warn("owners.number.failed", { agentId, error }));
      }
    }
  }

  /**
   * Numbers one owner session of a conductor chat now (the plugin's next number), before its first message is
   * delivered, so the session is told its number with it. Undefined when the plugin cannot be reached.
   */
  public async numberOne(root: string, chatId: string, agentId: string): Promise<string | undefined> {
    const set = this.set(root), primary = this.primaryFor(root, chatId, agentId);
    if (!primary || !set) return undefined;
    if (!set.current()) await set.refresh().catch(() => undefined);
    return set.number(primary, agentId).catch(error => { this.host.warn("owners.number.failed", { agentId, error }); return undefined; });
  }

  /** Numbers a new owner session the Human added; the plugin refuses at the project's owner limit (`owner_limit_reached`). */
  public async add(root: string, chatId: string, agentId: string): Promise<string | undefined> {
    const set = this.set(root), primary = this.primaryFor(root, chatId, agentId);
    if (!primary || !set) return undefined;
    return set.number(primary, agentId);
  }

  /** A conductor chat session's number: the plugin's, or the window's own record for a chat the plugin does not know yet. */
  public number(root: string, chat: OwnerChatRecord | undefined, agentId: string): string | undefined {
    if (!conductorChat(chat)) return undefined;
    const recorded = this.recorded(root, chat);
    return recorded ? recorded.find(owner => owner.agentId === agentId)?.number : chat.sessionNumbers?.[agentId];
  }

  /** A conductor chat's held target (`#N`) as the plugin last recorded it; undefined for automatic assignment. */
  public target(root: string, chat: OwnerChatRecord | undefined): OwnerTarget | undefined {
    const primary = conductorChat(chat) ? chatPrimary(chat) : undefined;
    return primary ? this.set(root)?.chat(primary)?.target : undefined;
  }

  /** Whether a conductor chat's session is closed (undefined for another chat). */
  public closed(root: string, chat: OwnerChatRecord | undefined, agentId: string): boolean | undefined {
    if (!conductorChat(chat)) return undefined;
    const recorded = this.recorded(root, chat);
    return recorded ? recorded.some(owner => owner.agentId === agentId && owner.closed) : Boolean(chat.closedSessions && Object.hasOwn(chat.closedSessions, agentId));
  }

  /** Closes or reopens an owner session through the plugin; false when the plugin refuses it. */
  public async setClosed(root: string, chat: OwnerChatRecord | undefined, agentId: string, closed: boolean): Promise<boolean> {
    const primary = conductorChat(chat) ? chatPrimary(chat) : undefined, set = this.set(root);
    if (!primary || !set) return false;
    try { await set.close(primary, agentId, closed); }
    catch (error) {
      if (OWNER_REFUSALS.test(String((error as { code?: unknown }).code))) return false;
      throw error;
    }
    return true;
  }

  /** A conductor chat's numbered sessions with their roles, in number order, for that chat's session tabs. */
  public sessions(root: string, chat: OwnerChatRecord | undefined): readonly OwnerSession[] {
    if (!conductorChat(chat)) return [];
    const order = (value?: string) => Number(/^A(\d+)$/.exec(value ?? "")?.[1] ?? Infinity);
    const recorded = this.recorded(root, chat);
    const agents = recorded ? [...recorded.filter(owner => owner.number).map(owner => owner.agentId), ...Object.keys(chat.sessionLabels ?? {})]
      : [...Object.keys(chat.sessionNumbers ?? {}), ...Object.keys(chat.sessionLabels ?? {})];
    // A label the window kept for a session that left as a single names no owner of this chat.
    return [...new Set(agents)].filter(agentId => !detachedSession(agentId) || recorded?.some(owner => owner.agentId === agentId && owner.number))
      .map(agentId => {
        const number = this.number(root, chat, agentId), role = chat.sessionLabels?.[agentId] ?? recorded?.find(owner => owner.agentId === agentId)?.label;
        return { agentId, ...(number ? { number } : {}), ...(role ? { role } : {}), ...(this.closed(root, chat, agentId) ? { closed: true as const } : {}) };
      })
      .sort((a, b) => order(a.number) - order(b.number));
  }

  /** The owners the window shows; without a plugin record every open owner shows and "+" is not refused. */
  public display(root: string): OwnerDisplay {
    const open = () => this.host.chats(root).flatMap(chat => this.sessions(root, chat)).filter(session => !session.closed).map(session => session.agentId);
    const set = this.set(root);
    if (!set) return { count: DEFAULT_OWNER_LIMIT, agentIds: open(), open: open().length, hidden: [], canAdd: true };
    return set.display(open);
  }

  public hidden(root: string, agentId: string): boolean { return this.set(root)?.hidden(agentId) === true; }

  /** The project's one owner count, recorded by the plugin. */
  public async saveLimit(root: string, count: number): Promise<void> {
    const set = this.set(root);
    if (!set) throw this.host.unavailable();
    await set.limit(count);
  }

  /** Sends a label the Human gave an owner (the plugin keeps labels of started owners only). */
  public async label(root: string, chat: OwnerChatRecord | undefined, agentId: string, label: string): Promise<void> {
    const primary = conductorChat(chat) ? chatPrimary(chat) : undefined;
    if (primary) await this.set(root)?.label(primary, agentId, label).catch(error => this.host.warn("owners.label.skipped", { error }));
  }

  /**
   * A conductor chat's record as the window draws it: its owner numbers and closed owners are the plugin's; a chat the
   * plugin has no record of yet keeps what the window recorded.
   */
  public shown<T extends OwnerChatRecord>(root: string, chat: T): T {
    const recorded = conductorChat(chat) ? this.recorded(root, chat) : undefined;
    if (!recorded) return chat;
    const sessionNumbers = Object.fromEntries(recorded.filter(owner => owner.number).map(owner => [owner.agentId, owner.number!]));
    const closedSessions = Object.fromEntries(recorded.filter(owner => owner.closed).map(owner => [owner.agentId, owner.closedAt ?? ""]));
    const { closedSessions: _closed, ...rest } = chat;
    return { ...rest, sessionNumbers, ...(Object.keys(closedSessions).length ? { closedSessions } : {}) } as T;
  }

  /**
   * The chats' records as the owner window draws them after sessions moved between single and owner (사용자님 2026-12-05,
   * messages 54b69f92 and 27b4de82). Nothing is copied or rewritten in the store: each query and run of a moved session is
   * drawn under the chat it belongs to now, in time order. A joined session's earlier queries show under its conductor
   * chat; a detached owner's show under its single chat once the window recorded one, and no longer under the owners.
   */
  public regroup<T extends OwnerChatRecord & { readonly title?: string }>(chats: readonly T[]): T[] {
    const home = (agentId: string | undefined, chat: T): T | null | undefined => {
      if (!agentId) return undefined;
      const joined = joinedPrimary(agentId);
      if (joined) return joined === chatPrimary(chat) && conductorChat(chat) ? undefined : chats.find(other => conductorChat(other) && chatPrimary(other) === joined) ?? undefined;
      if (!detachedSession(agentId) || !conductorChat(chat)) return undefined;
      return chats.find(other => other.sessionRole !== "conductor" && other.sessionRole !== "performer" && chatPrimary(other) === agentId) ?? null;
    };
    const moved = new Map<T, { routes: T["routes"][number][]; outputs: T["outputs"][number][] }>();
    const into = (target: T) => moved.get(target) ?? moved.set(target, { routes: [], outputs: [] }).get(target)!;
    let changed = false;
    const kept = chats.map(chat => {
      const routes = chat.routes.filter(route => {
        const target = home(route.agentId, chat);
        if (target === undefined) return true;
        changed = true;
        if (target) into(target).routes.push(route);
        return false;
      });
      const outputs = chat.outputs.flatMap(output => {
        const stay = output.runs.filter(run => home(run.agentId, chat) === undefined);
        if (stay.length === output.runs.length) return [output];
        changed = true;
        for (const run of output.runs.filter(run => !stay.includes(run))) {
          const target = home(run.agentId, chat);
          if (target) into(target).outputs.push({ ...output, runs: [run] });
        }
        return stay.length ? [{ ...output, runs: stay }] : [];
      });
      return { chat, routes, outputs };
    });
    if (!changed) return [...chats];
    const time = (value?: string) => Date.parse(value ?? "") || 0;
    return kept.map(({ chat, routes, outputs }) => {
      const extra = moved.get(chat);
      if (!extra && routes.length === chat.routes.length && outputs.length === chat.outputs.length) return chat;
      return { ...chat,
        routes: [...routes, ...extra?.routes ?? []].sort((left, right) => time(left.observedAt) - time(right.observedAt)),
        outputs: [...outputs, ...extra?.outputs ?? []].sort((left, right) => time(left.observedAt) - time(right.observedAt)) };
    });
  }

  private primaryFor(root: string, chatId: string, agentId: string): string | undefined {
    const chat = this.host.chats(root).find(item => item.chatId === chatId);
    return conductorChat(chat) ? chatPrimary(chat) ?? internalSessionPrimary(agentId) ?? agentId : undefined;
  }
}
