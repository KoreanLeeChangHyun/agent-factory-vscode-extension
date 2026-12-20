/**
 * The owner set as the owner window shows it (refactoring unit E9; plugin unit P13, K16, K18). The owners' numbers,
 * labels, closed owners, the project's display limit, which open owners are hidden ("숨긴 담당자", Human 2026-11-25,
 * message c405bef5) and whether another owner may be added are one plugin record (`owners.json`), read through
 * `messages.py owners` and changed through `messages.py owner-add|owner-close|owner-open|owner-label|owner-limit`. The
 * window keeps no rule of its own: it shows the plugin's values and sends the user's changes.
 *
 * The records the window kept before this unit (the flow store's owner numbers, closed owners and labels, and the
 * saved owner count `agentFactory.controlCenter.flowSessionLimit`) are handed to the plugin once (`adopt`). The flow
 * store's fields stay (the window still shows them); the saved count is removed once the plugin records a limit (unit 30).
 */

/** The window's owner count before a project recorded one (the plugin's DEFAULT_LIMIT, the old window default). */
export const DEFAULT_OWNER_LIMIT = 5;

export interface ActionVerdict { readonly allowed: boolean; readonly reason?: string }

export interface OwnerSetOwner {
  readonly agentId: string;
  readonly number?: string;
  readonly label?: string;
  readonly closed: boolean;
  readonly closedAt?: string;
  readonly hidden: boolean;
  readonly started: boolean;
}

export interface OwnerSetChat {
  /** `owners-<primary>`. */
  readonly room: string;
  /** The chat's primary Main session. */
  readonly primary: string;
  readonly owners: readonly OwnerSetOwner[];
  /**
   * The chat's held target (`#N`, 사용자님 2026-12-05, messages 4d4c56fe and a37eb250): the owner its messages go to until
   * the Human sends `#0` or another `#N`. Absent: automatic assignment (`#0`).
   */
  readonly target?: OwnerTarget;
  /** Sessions of other chats (or singles) that joined this chat as owners (사용자님 2026-12-05, single ↔ owner). */
  readonly joined?: readonly string[];
  /** This chat's own `-c<N>` sessions that left it as singles. */
  readonly detached?: readonly string[];
}

/** An owner a conductor chat's messages are held to (`conductor_queue.py target`). */
export interface OwnerTarget { readonly agentId: string; readonly number: string }

/** Reads a held target as the plugin writes it (`{ agentId, number }` or null). */
export function readOwnerTarget(value: unknown): OwnerTarget | undefined {
  const found = record(value);
  return found && typeof found.agentId === "string" && typeof found.number === "string" ? { agentId: found.agentId, number: found.number } : undefined;
}

/** The plugin's owner set (`messages.py owners`, the project snapshot's `owners`). */
export interface OwnerSetView {
  readonly limit: { readonly count: number | null; readonly recorded: boolean };
  readonly open: number;
  readonly shown: readonly string[];
  readonly hidden: readonly string[];
  readonly canAddOwner: ActionVerdict;
  readonly chats: readonly OwnerSetChat[];
}

/** What the owner window shows: the count, the shown owners in number order, the open owners and the hidden ones. */
export interface OwnerDisplay {
  readonly count: number;
  readonly agentIds: readonly string[];
  readonly open: number;
  readonly hidden: readonly string[];
  /** The plugin's "+" verdict. */
  readonly canAdd: boolean;
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const verdict = (value: unknown): ActionVerdict => {
  const found = record(value);
  return { allowed: found?.allowed !== false, ...(typeof found?.reason === "string" ? { reason: found.reason } : {}) };
};

/** Reads `messages.py owners` (`{ owners: view | null }`) or the view itself; undefined when no owner set is recorded. */
export function readOwnerSetView(value: unknown): OwnerSetView | undefined {
  const outer = record(value);
  const view = outer && "owners" in outer && !("chats" in outer) ? record(outer.owners) : outer;
  if (!view) return undefined;
  const limit = record(view.limit);
  const count = typeof limit?.count === "number" && Number.isSafeInteger(limit.count) && limit.count > 0 ? limit.count : null;
  const chats = (Array.isArray(view.chats) ? view.chats : []).flatMap((item): OwnerSetChat[] => {
    const chat = record(item);
    if (!chat || typeof chat.room !== "string" || typeof chat.primary !== "string") return [];
    const owners = (Array.isArray(chat.owners) ? chat.owners : []).flatMap((entry): OwnerSetOwner[] => {
      const owner = record(entry);
      if (!owner || typeof owner.agentId !== "string") return [];
      return [{ agentId: owner.agentId, ...(typeof owner.number === "string" ? { number: owner.number } : {}),
        ...(typeof owner.label === "string" ? { label: owner.label } : {}), closed: owner.closed === true,
        ...(typeof owner.closedAt === "string" ? { closedAt: owner.closedAt } : {}), hidden: owner.hidden === true, started: owner.started === true }];
    });
    const target = readOwnerTarget(chat.target), joined = strings(chat.joined), detached = strings(chat.detached);
    return [{ room: chat.room, primary: chat.primary, owners, ...(target ? { target } : {}), ...(joined.length ? { joined } : {}),
      ...(detached.length ? { detached } : {}) }];
  });
  return { limit: { count, recorded: limit?.recorded === true && count !== null }, open: typeof view.open === "number" ? view.open : 0,
    shown: strings(view.shown), hidden: strings(view.hidden), canAddOwner: verdict(record(view.actions)?.canAddOwner), chats };
}

/** The plugin's owner set commands. */
export interface OwnerSetPort {
  read(): Promise<OwnerSetView | undefined>;
  /** Numbers an owner session (the plugin gives the project's next number; a numbered owner keeps its own). */
  add(room: string, agentId: string): Promise<string>;
  close(room: string, agentId: string, closed: boolean): Promise<void>;
  label(room: string, agentId: string, label: string): Promise<void>;
  limit(count: number): Promise<void>;
  /** Replaces a room's numbers; used only to hand over numbers the window recorded before the plugin had any. */
  numbers(room: string, numbers: readonly string[]): Promise<void>;
}

/** The `messages.py` owner commands of a runtime client, as one port. */
export function pluginOwnerSet(command: (args: readonly string[]) => Promise<Record<string, unknown>>): OwnerSetPort {
  return {
    read: async () => readOwnerSetView(await command(["owners"])),
    add: async (room, agentId) => {
      const number = (await command(["owner-add", "--room", room, "--agent", agentId, "--actor", "human"])).number;
      if (typeof number !== "string") throw new Error("messages.py owner-add returned no number");
      return number;
    },
    close: async (room, agentId, closed) => { await command([closed ? "owner-close" : "owner-open", "--room", room, "--agent", agentId, "--actor", "human"]); },
    label: async (room, agentId, label) => { await command(["owner-label", "--room", room, "--agent", agentId, "--label", label, "--actor", "human"]); },
    limit: async count => { await command(["owner-limit", "--count", String(count), "--actor", "human"]); },
    numbers: async (room, numbers) => { await command(["numbers", "--room", room, "--actor", "human", "--set", ...numbers]); }
  };
}

export const ownersRoomOf = (primary: string): string => "owners-" + primary;

/**
 * The owner set of one project as the window last read it, with the display the window draws from it. Without a
 * readable plugin record nobody is hidden and "+" is not refused, as the plugin does before a limit is recorded.
 */
export class ShownOwnerSet {
  private view?: OwnerSetView;
  private reading?: Promise<OwnerSetView | undefined>;
  private queue: Promise<unknown> = Promise.resolve();

  public constructor(private readonly port: OwnerSetPort, private readonly changed: (view: OwnerSetView | undefined) => void = () => undefined) {}

  public current(): OwnerSetView | undefined { return this.view; }

  /** Reads the plugin record again; concurrent reads share one call. Tells `changed` when what it shows changed. */
  public refresh(): Promise<OwnerSetView | undefined> {
    this.reading ??= this.port.read().then(view => {
      const before = JSON.stringify(this.view ?? null);
      this.view = view;
      if (JSON.stringify(view ?? null) !== before) this.changed(view);
      return view;
    }).finally(() => { this.reading = undefined; });
    return this.reading;
  }

  public display(openOwners: () => readonly string[] = () => []): OwnerDisplay {
    const view = this.view;
    if (!view) {
      const open = openOwners();
      return { count: DEFAULT_OWNER_LIMIT, agentIds: open, open: open.length, hidden: [], canAdd: true };
    }
    return { count: view.limit.count ?? DEFAULT_OWNER_LIMIT, agentIds: view.shown, open: view.open, hidden: view.hidden, canAdd: view.canAddOwner.allowed };
  }

  public hidden(agentId: string): boolean { return this.view?.hidden.includes(agentId) === true; }

  /** The chat whose primary session is `primary`, as the plugin records it. */
  public chat(primary: string): OwnerSetChat | undefined { return this.view?.chats.find(chat => chat.primary === primary); }

  public owner(agentId: string): OwnerSetOwner | undefined {
    for (const chat of this.view?.chats ?? []) {
      const found = chat.owners.find(owner => owner.agentId === agentId);
      if (found) return found;
    }
    return undefined;
  }

  /** Numbers the owner session (one change at a time), then reads the record again. */
  public number(primary: string, agentId: string): Promise<string> {
    const known = this.owner(agentId)?.number;
    if (known) return Promise.resolve(known);
    return this.change(() => this.port.add(ownersRoomOf(primary), agentId));
  }

  public close(primary: string, agentId: string, closed: boolean): Promise<void> {
    return this.change(() => this.port.close(ownersRoomOf(primary), agentId, closed));
  }

  public label(primary: string, agentId: string, label: string): Promise<void> {
    return this.change(() => this.port.label(ownersRoomOf(primary), agentId, label));
  }

  public limit(count: number): Promise<void> { return this.change(() => this.port.limit(count)); }

  /**
   * Hands the window's earlier records to the plugin once: the owner count when the project recorded none, the numbers
   * of a chat the plugin has none for, then the closed owners and the started owners' labels the plugin lacks.
   */
  public adopt(saved: { readonly count?: number; readonly chats: readonly AdoptedChat[] }): Promise<void> {
    return this.change(async () => {
      const view = await this.port.read();
      if (!view?.limit.recorded) await this.port.limit(saved.count && saved.count > 0 ? saved.count : DEFAULT_OWNER_LIMIT);
      for (const chat of saved.chats) {
        const room = ownersRoomOf(chat.primary), known = view?.chats.find(item => item.room === room);
        const numbered = Object.entries(chat.numbers).filter(([, number]) => /^A\d{2,3}$/.test(number));
        // A chat the plugin no longer counts (a deleted or demoted conductor's, absent from the view) may be refused
        // (`owner_number_unknown`: its sessions are gone); the other chats are still handed over.
        if (numbered.length && !known?.owners.some(owner => owner.number)) await this.port.numbers(room, numbered.map(([agentId, number]) => `${number}=${agentId}`)).catch(() => undefined);
        for (const agentId of chat.closed) {
          if (agentId === chat.primary || known?.owners.some(owner => owner.agentId === agentId && owner.closed)) continue;
          await this.port.close(room, agentId, true).catch(() => undefined);
        }
        for (const [agentId, label] of Object.entries(chat.labels)) {
          if (!label.trim() || known?.owners.some(owner => owner.agentId === agentId && owner.label)) continue;
          // The plugin keeps labels of started owners only; the window's own label stays where it is.
          await this.port.label(room, agentId, label).catch(() => undefined);
        }
      }
    });
  }

  private change<T>(apply: () => Promise<T>): Promise<T> {
    const run = this.queue.then(apply, apply);
    this.queue = run.then(() => this.refresh(), () => this.refresh()).catch(() => undefined);
    return run.then(async value => { await this.queue; return value; });
  }
}

/** What the window recorded of one conductor chat before the plugin kept the owner set. */
export interface AdoptedChat {
  readonly primary: string;
  /** agentId → number. */
  readonly numbers: Readonly<Record<string, string>>;
  readonly closed: readonly string[];
  /** agentId → label. */
  readonly labels: Readonly<Record<string, string>>;
}
