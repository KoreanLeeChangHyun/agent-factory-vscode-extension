import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pluginDesignation, recordedConductors, type ConductorDesignation, type ConductorFlow, type DemotedConductor, type DesignationChange, type DesignationPort } from "./designation";
import type { LedgerCommand } from "../chat-queue/index";
import { forgetProjectEntries, type OldKeyStore } from "../../common/old-keys";

/** The designation this workspace kept before unit E8 (VS Code workspace state). Read to import; removed once the plugin holds a record (unit 30). */
export const CONDUCTOR_CHATS_KEY = "agentFactory.mainChat.conductorChats";
export const CONDUCTOR_ENABLED_KEY = "agentFactory.mainChat.conductorEnabled";

export interface DesignationHost {
  /** The plugin's `conductor_queue.py` of the project's runtime; undefined while the runtime cannot be reached. */
  command(projectRoot: string): Promise<LedgerCommand | undefined>;
  /** The owner window's flow records of the project (`agentFactory.controlCenter.messageFlows`). */
  flows(projectRoot: string): readonly ConductorFlow[];
  /** Workspace state, holding the designation kept before unit E8 until the plugin has a record. */
  kept(): OldKeyStore | undefined;
  /** The chat's Main session when the chat list or an open tab knows it. */
  agentOf(chatId: string): string | undefined;
  /** Whether the chat is open or in the chat list and was not deleted. */
  listed(chatId: string, projectRoot: string): boolean;
  /** Whether the Human deleted the chat. */
  removed(chatId: string, projectRoot: string): boolean;
  /** The chats the Human deleted from the chat list: the plugin never keeps or chooses them. */
  deleted(): readonly string[];
  /** Shows the chats the plugin demoted: their flow records, names and tab roles (records are kept). */
  demote(projectRoot: string, keptChatId: string | null, demoted: readonly DemotedConductor[]): Promise<void>;
}

/** Writes the flow records to a private temporary file for one plugin command and removes it afterwards. */
async function withFlowsFile<T>(flows: readonly unknown[], use: (path: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), "af-conductor-flows-"));
  try {
    const path = join(directory, "flows.json");
    await writeFile(path, JSON.stringify(flows), { mode: 0o600 });
    return await use(path);
  } finally { await rm(directory, { recursive: true, force: true }); }
}

/**
 * The project's one conductor chat as the plugin records it (refactoring unit E8, K15: `conductor_queue.py designation`,
 * `conductor-on|off|recover`, runtime `conductor.json`). The extension shows it: which chat is the conductor and whether
 * it is ON are read here, synchronously, as last answered; every change is the plugin's. Commands run one at a time.
 *
 * Import: a project the plugin has no record for, whose workspace kept a designation before unit E8
 * (`agentFactory.mainChat.conductorChats`, `conductorEnabled`), gets it recorded once, ON or OFF as it was; the flow
 * records' conductor chats (`recordedConductors`) go with it, so an earlier recorded conductor still wins. The old
 * workspace keys are read until the plugin answers; once the plugin holds a record for the project (imported now or
 * before), the project's entries are removed (unit 30, 사용자님 2026-12-03, message 8a5f46ba). Without a record they stay.
 * While the runtime cannot be reached, ON opens the earliest recorded conductor for display only and the request is
 * recorded by the next `repair`.
 */
export class ConductorDesignations {
  private readonly shown = new Map<string, ConductorDesignation | null>();
  private readonly reads = new Map<string, Promise<ConductorDesignation | null | undefined>>();
  /** ON or OFF asked while the runtime could not be reached, recorded by the next repair. */
  private readonly pending = new Map<string, { readonly enabled: boolean; readonly chatId?: string }>();
  private queue: Promise<unknown> = Promise.resolve();
  /** The chat sessions `bind` offered the plugin in this window (project, chat, session). */
  private readonly offered = new Set<string>();

  public constructor(private readonly host: DesignationHost) {}

  /** The designated chat as last read; before the plugin answered, the one this workspace kept. */
  public chatId(projectRoot: string): string | undefined {
    const asked = this.pending.get(projectRoot);
    if (asked) return asked.chatId ?? this.shown.get(projectRoot)?.chatId ?? undefined;
    if (this.shown.has(projectRoot)) return this.shown.get(projectRoot)?.chatId ?? undefined;
    const kept = this.host.kept()?.get<Record<string, string>>(CONDUCTOR_CHATS_KEY)?.[projectRoot];
    return typeof kept === "string" ? kept : undefined;
  }

  /** The designated chat's first session as last read; undefined before it started or before the plugin answered. */
  public agentId(projectRoot: string): string | undefined {
    return this.pending.has(projectRoot) ? undefined : this.shown.get(projectRoot)?.agentId ?? undefined;
  }

  /** ON or OFF as last read; before the plugin answered, as this workspace kept it (undefined when it never said). */
  public enabled(projectRoot: string): boolean | undefined {
    const asked = this.pending.get(projectRoot);
    if (asked) return asked.enabled;
    if (this.shown.has(projectRoot)) return this.shown.get(projectRoot)?.enabled ?? false;
    return this.host.kept()?.get<Record<string, boolean>>(CONDUCTOR_ENABLED_KEY)?.[projectRoot];
  }

  /** Reads the plugin's record once per project (importing the old designation), so `chatId`/`enabled` show it. */
  public read(projectRoot: string): Promise<ConductorDesignation | null | undefined> {
    if (this.shown.has(projectRoot)) return Promise.resolve(this.shown.get(projectRoot));
    let reading = this.reads.get(projectRoot);
    if (!reading) {
      reading = this.serial(async () => {
        if (this.shown.has(projectRoot)) return this.shown.get(projectRoot);
        const port = await this.port(projectRoot);
        if (!port) return undefined;
        const current = await port.read() ?? await this.importKept(projectRoot, port);
        this.shown.set(projectRoot, current);
        // The plugin's record answers from now on; a failed removal leaves the keys for the next start.
        if (current) await forgetProjectEntries(this.host.kept(), [CONDUCTOR_CHATS_KEY, CONDUCTOR_ENABLED_KEY], projectRoot).catch(() => undefined);
        return current;
      }).finally(() => this.reads.delete(projectRoot));
      this.reads.set(projectRoot, reading);
    }
    return reading;
  }

  /**
   * ON: the plugin keeps the recorded conductor, else the earliest conductor chat of the flow records, else `requested`.
   * Returns the conductor chat, or the earliest recorded one for display while the runtime cannot be reached.
   */
  public async on(projectRoot: string, requested: string): Promise<string | undefined> {
    await this.read(projectRoot);
    return this.serial(async () => {
      const port = await this.port(projectRoot);
      if (!port) {
        // Without the runtime no recorded conductor is taken for deleted: the earliest one opens, and the plugin decides
        // (and demotes the others) at the next repair, so a wrong guess cannot demote the real one.
        const recorded = recordedConductors(this.host.flows(projectRoot), () => true).find(chat => !this.host.removed(chat.chatId, projectRoot))?.chatId;
        const current = this.chatId(projectRoot);
        const chatId = recorded ?? (current && !this.host.removed(current, projectRoot) ? current : undefined) ?? requested;
        if (chatId) this.pending.set(projectRoot, { enabled: true, chatId });
        return chatId;
      }
      return (await this.apply(projectRoot, port.on(requested, this.host.agentOf(requested), this.host.flows(projectRoot), this.host.deleted())))?.chatId ?? undefined;
    });
  }

  /** OFF: the record stays, so the next ON reopens the same chat. */
  public async off(projectRoot: string): Promise<void> {
    await this.read(projectRoot);
    await this.serial(async () => {
      const port = await this.port(projectRoot);
      if (!port) { this.pending.set(projectRoot, { enabled: false, ...(this.chatId(projectRoot) ? { chatId: this.chatId(projectRoot) } : {}) }); return; }
      await this.apply(projectRoot, port.off());
    });
  }

  /** Startup repair: one conductor among the flow records' conductor chats, then an ON or OFF asked meanwhile. */
  public async repair(projectRoot: string): Promise<{ readonly chatId?: string; readonly reachable: boolean }> {
    await this.read(projectRoot);
    return this.serial(async () => {
      const port = await this.port(projectRoot);
      if (!port) return { chatId: this.chatId(projectRoot), reachable: false };
      let current = await this.apply(projectRoot, port.recover(this.host.flows(projectRoot), this.host.deleted()));
      const asked = this.pending.get(projectRoot);
      this.pending.delete(projectRoot);
      if (asked?.enabled && asked.chatId) current = await this.apply(projectRoot, port.on(asked.chatId, this.host.agentOf(asked.chatId), this.host.flows(projectRoot), this.host.deleted()));
      else if (asked && !asked.enabled) current = await this.apply(projectRoot, port.off());
      return { chatId: current?.chatId ?? undefined, reachable: true };
    });
  }

  /**
   * Records the conductor chat's first session once it exists, so a deleted session is seen as a deleted conductor. A
   * chat released from its deleted session starts a new one (사용자님 2026-12-06, b74a0a48): the plugin then records the
   * new session, and keeps a recorded session that still exists. Each session is offered once per window.
   */
  public bind(projectRoot: string, chatId: string, agentId: string): void {
    const current = this.shown.get(projectRoot);
    const key = JSON.stringify([projectRoot, chatId, agentId]);
    if (!current?.enabled || current.chatId !== chatId || current.agentId === agentId || this.offered.has(key)) return;
    this.offered.add(key);
    void this.serial(async () => {
      const port = await this.port(projectRoot);
      if (!port) { this.offered.delete(key); return; }
      if (this.shown.get(projectRoot)?.agentId !== agentId) await this.apply(projectRoot, port.on(chatId, agentId, []));
    }).catch(() => { this.offered.delete(key); });
  }

  /** An ON or OFF asked while the runtime could not be reached waits for the next repair. */
  public waiting(projectRoot: string): boolean {
    return this.pending.has(projectRoot);
  }

  private async importKept(projectRoot: string, port: DesignationPort): Promise<ConductorDesignation | null> {
    const chatId = this.host.kept()?.get<Record<string, string>>(CONDUCTOR_CHATS_KEY)?.[projectRoot];
    if (typeof chatId !== "string" || !chatId) return null;
    const enabled = this.host.kept()?.get<Record<string, boolean>>(CONDUCTOR_ENABLED_KEY)?.[projectRoot] ?? this.host.listed(chatId, projectRoot);
    let current = await this.apply(projectRoot, port.on(chatId, this.host.agentOf(chatId), this.host.flows(projectRoot), this.host.deleted()));
    if (!enabled) current = await this.apply(projectRoot, port.off());
    return current;
  }

  private async apply(projectRoot: string, request: Promise<DesignationChange>): Promise<ConductorDesignation | null> {
    const change = await request;
    this.shown.set(projectRoot, change.conductor);
    const demoted = [...new Map([...change.conductor?.demoted ?? [], ...change.demoted].map(item => [item.chatId, item])).values()];
    if (demoted.length) await this.host.demote(projectRoot, change.conductor?.chatId ?? null, demoted);
    return change.conductor;
  }

  private async port(projectRoot: string): Promise<DesignationPort | undefined> {
    const command = await this.host.command(projectRoot).catch(() => undefined);
    return command ? pluginDesignation(command, withFlowsFile) : undefined;
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
