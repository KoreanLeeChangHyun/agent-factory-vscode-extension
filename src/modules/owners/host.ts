/**
 * Owners talking to each other on the host (사용자님 2026-12-20, messages 435c57af, 480306c6 and e613610a): an owner
 * chat's one-to-one conversations with other owners, and the Human's `@S003` mention that sends one message from this
 * owner's composer to the owner with that number (사용자님 2026-12-22). Who talks to whom, where it is kept and the mentioned owner's queue are the
 * plugin's (`messages.py dms|dm|mention`); the chat manager hands this part its panels and runtime connection
 * (`OwnerRoomHostPort`).
 */
import { randomBytes } from "node:crypto";
import { diagnostics } from "../../common/diagnostics";
import { localize } from "../../common/localization";

const log = diagnostics("host.chat");

/** The chat's requests this part answers (protocol ClientMessage members). */
export type OwnerRequest =
  | { readonly type: "direct.request"; readonly with?: string }
  | { readonly type: "owners.list.request" }
  | { readonly type: "owner.mention"; readonly to: string; readonly text: string; readonly messageId?: string };
const HANDLED: ReadonlySet<string> = new Set<OwnerRequest["type"]>(["direct.request", "owners.list.request", "owner.mention"]);

/** One of an owner chat's one-to-one conversations, as the plugin lists it (`messages.py dms`). */
export interface DirectSummary {
  readonly with: string; readonly entries: number; readonly lastAt?: string; readonly lastFrom?: string; readonly lastText?: string;
}

/** A room entry as the plugin answers it. */
export interface OwnerRoomPost {
  readonly id?: string;
  readonly kind?: string;
  readonly createdAt?: string;
  readonly text?: string;
  readonly from: { readonly agentId?: string; readonly actor?: string };
}

/** Another owner the composer's `@` lists: its number and its first question. */
export interface OwnerListing { readonly number: string; readonly question: string }

/** An owner of the project by its number; `open` while its chat has a tab (the `@` list shows those first). */
export interface NumberedOwner { readonly agentId: string; readonly number: string; readonly open: boolean }

/** What this part posts to the chat (protocol HostMessage members, written here without importing the protocol). */
export type OwnerHostMessage<E> =
  | { readonly type: "direct.result"; readonly self: string; readonly with?: string; readonly names: Readonly<Record<string, string>>;
      readonly conversations?: readonly DirectSummary[]; readonly entries?: readonly E[]; readonly error?: string }
  | { readonly type: "owners.list"; readonly owners: readonly OwnerListing[] }
  | { readonly type: "owner.mention.result"; readonly messageId?: string; readonly to: string; readonly text: string; readonly error?: string };

/** One chat as far as owners need it (the chat manager's panel). */
export interface OwnerChatPanel {
  readonly disposed?: boolean;
  readonly state: { readonly panelId: string; readonly projectRoot?: string; readonly agentId?: string; readonly role?: string };
}

/** The plugin's team commands owners use; one missing means it is not available. */
export interface OwnerTeamClient<E extends OwnerRoomPost> {
  teamDirects?(agentId: string): Promise<{ readonly conversations: readonly DirectSummary[] }>;
  teamDirect?(agentId: string, other: string): Promise<{ readonly entries: readonly E[] }>;
  teamMention?(agentId: string, to: string, text: string, messageId: string): Promise<unknown>;
}

export interface OwnerRoomHostPort<P extends OwnerChatPanel, E extends OwnerRoomPost> {
  /** Whether the chat is an owner chat that may talk to other owners (an open owner chat with a session). */
  owner(panel: P): boolean;
  /** What the chat's project calls its owners, by agent id: the number, else the chat's name. */
  chatNames(panel: P): Readonly<Record<string, string>>;
  /** The owners of the chat's project that have a number, in number order; a removed or archived chat is not one. */
  owners(panel: P): readonly NumberedOwner[];
  /** The first question of each of those owners' chats, by agent id. */
  questions(panel: P): Promise<Readonly<Record<string, string>>>;
  /** The chat's runtime team commands; undefined when the runtime cannot be reached. */
  team(panel: P): Promise<OwnerTeamClient<E> | undefined>;
  post(panel: P, message: OwnerHostMessage<E>): Promise<unknown>;
  /** The mentioned owner's chat takes the message the plugin queued for it now; a closed one is opened behind the shown tab. */
  delivered(projectRoot: string, agentId: string): Promise<void>;
}

export class OwnerRoomHost<P extends OwnerChatPanel, E extends OwnerRoomPost> {
  public constructor(private readonly host: OwnerRoomHostPort<P, E>) {}

  public handles(message: { readonly type: string }): message is OwnerRequest { return HANDLED.has(message.type); }

  public async handle(panel: P, message: OwnerRequest): Promise<void> {
    switch (message.type) {
      case "direct.request": await this.postDirect(panel, message.with); return;
      case "owners.list.request": await this.postOwners(panel); return;
      case "owner.mention": await this.mention(panel, message); return;
    }
  }

  /** The project's other owners the composer's `@` lists, by their numbers: open chats first, then closed ones. */
  public async postOwners(panel: P): Promise<void> {
    const others = this.host.owners(panel).filter(owner => owner.agentId !== panel.state.agentId);
    const questions = others.length ? await this.host.questions(panel).catch((): Record<string, string> => ({})) : {};
    const owners = [...others.filter(owner => owner.open), ...others.filter(owner => !owner.open)].map(({ agentId, number }) => ({ number, question: questions[agentId] ?? "" }));
    await this.host.post(panel, { type: "owners.list", owners });
  }

  /** The owner a mention's number names, or why nothing is sent: no such number, or this chat's own. */
  private mentioned(panel: P, number: string): NumberedOwner | { readonly error: string } {
    const owner = this.host.owners(panel).find(item => item.number === number);
    if (!owner) return { error: localize("ownerMention.unknown", number) };
    if (owner.agentId === panel.state.agentId) return { error: localize("ownerMention.self", number) };
    return owner;
  }

  /**
   * An owner chat's one-to-one conversations (Human 2026-12-05, message 54b69f92): the list of them, or the conversation
   * with one session as both sides see it. Who talks to whom and where it is kept are the plugin's (`messages.py dms|dm`).
   */
  private async postDirect(panel: P, other: string | undefined): Promise<void> {
    const self = panel.state.agentId;
    if (!self || !panel.state.projectRoot || !this.host.owner(panel)) return;
    const reply = { type: "direct.result" as const, self, names: this.host.chatNames(panel), ...(other ? { with: other } : {}) };
    const client = await this.host.team(panel);
    if (!client?.teamDirects || !client.teamDirect) {
      await this.host.post(panel, { ...reply, error: localize("ownerRoom.unavailable") });
      return;
    }
    try {
      await this.host.post(panel, other ? { ...reply, entries: (await client.teamDirect(self, other)).entries }
        : { ...reply, conversations: (await client.teamDirects(self)).conversations });
    } catch (error) {
      await this.host.post(panel, { ...reply, error: String(error) });
    }
  }

  /**
   * The Human's `@S003` message from this owner's composer (사용자님 2026-12-20, answer "3"): the plugin records it in both
   * owners' one-to-one conversation and queues it for the mentioned owner (`messages.py mention`), whose open chat takes
   * it at once. The composer's message ID only pairs the answer with the sent text; the plugin's entry gets its own ID.
   */
  private async mention(panel: P, message: Extract<OwnerRequest, { type: "owner.mention" }>): Promise<void> {
    const self = panel.state.agentId, root = panel.state.projectRoot;
    const reply = { type: "owner.mention.result" as const, ...(message.messageId ? { messageId: message.messageId } : {}), to: message.to, text: message.text };
    const owner = this.mentioned(panel, message.to);
    if ("error" in owner) { await this.host.post(panel, { ...reply, error: owner.error }); return; }
    const client = self && root && this.host.owner(panel) ? await this.host.team(panel) : undefined;
    if (!client?.teamMention) {
      await this.host.post(panel, { ...reply, error: localize("ownerMention.unavailable") });
      return;
    }
    try {
      const entryId = pluginMessageId();
      await client.teamMention(self!, owner.agentId, message.text, entryId);
      log.info("owners.mention.sent", { panelId: panel.state.panelId, agentId: self, to: owner.agentId, number: owner.number, entryId });
    } catch (error) {
      log.warn("owners.mention.failed", { panelId: panel.state.panelId, to: owner.agentId, error: errorText(error) });
      await this.host.post(panel, { ...reply, error: errorText(error) });
      return;
    }
    await this.host.post(panel, reply);
    await this.host.delivered(root!, owner.agentId).catch(error => log.warn("owners.mention.delivery.deferred", { to: owner.agentId, error: errorText(error) }));
  }
}

/** A message ID of the plugin's form (`msg-20261220T010203000000Z-1a2b3c4d`), so a retried command records the entry once. */
export function pluginMessageId(now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.(\d{3})Z$/, "$1000Z");
  return `msg-${stamp}-${randomBytes(4).toString("hex")}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
