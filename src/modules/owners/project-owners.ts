/**
 * The owner sets of the projects one window shows (refactoring unit E9; plugin unit P13, K16, K18). For each project it
 * keeps the plugin's owner set as last read, hands the window's earlier records to the plugin once, asks the plugin to
 * number the sessions a conductor chat recorded, and answers what the window and routing show: numbers, closed owners,
 * hidden owners, the display and whether "+" may add an owner. It decides none of these; the plugin does.
 */
import { DEFAULT_OWNER_LIMIT, ShownOwnerSet, type OwnerDisplay, type OwnerSetOwner, type OwnerSetPort } from "./owner-set";
import { forgetProjectEntries, type OldKeyStore } from "../../common/old-keys";

/** The owner count per project the window saved before the plugin kept one (VS Code global state). */
export const OLD_OWNER_COUNT_KEY = "agentFactory.controlCenter.flowSessionLimit";

/** What the window recorded of one chat (the flow store's record), as far as owners need it. */
export interface OwnerChatRecord {
  readonly chatId: string;
  readonly sessionRole?: string;
  readonly sessionNumbers?: Readonly<Record<string, string>>;
  readonly sessionLabels?: Readonly<Record<string, string>>;
  readonly closedSessions?: Readonly<Record<string, string>>;
  readonly routes: readonly { readonly agentId?: string }[];
  readonly outputs: readonly { readonly runs: readonly { readonly agentId?: string }[] }[];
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

/** The chat's primary Main session: every session of a chat is it or `<it>-cN`. */
export function chatPrimary(chat: OwnerChatRecord): string | undefined {
  const sessions = [...Object.keys(chat.sessionNumbers ?? {}), ...Object.keys(chat.sessionLabels ?? {}), ...chat.routes.map(route => route.agentId),
    ...chat.outputs.flatMap(output => output.runs.map(run => run.agentId))];
  return sessions.find((agentId): agentId is string => typeof agentId === "string" && agentId.length > 0)?.replace(/-c\d+$/, "");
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
    }, () => this.host.changed(root));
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
      const sessions = [...new Set([primary, ...chat.routes.map(route => route.agentId), ...chat.outputs.flatMap(output => output.runs.map(run => run.agentId))])]
        .filter((agentId): agentId is string => typeof agentId === "string" && (agentId === primary || agentId.startsWith(primary + "-c")));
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
    return [...new Set(agents)]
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

  private primaryFor(root: string, chatId: string, agentId: string): string | undefined {
    const chat = this.host.chats(root).find(item => item.chatId === chatId);
    return conductorChat(chat) ? chatPrimary(chat) ?? agentId.replace(/-c\d+$/, "") : undefined;
  }
}
