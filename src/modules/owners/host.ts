/**
 * A conductor chat's owners' room on the host (refactoring unit E9): the room the chat shows, the user's posts in it,
 * the owners' pending reservations, a "@전체" copy an owner in a turn reads between its tool calls, and owners named in
 * the room starting within the limits of mentions.ts (OwnerMentionWaker). What the plugin decides stays the plugin's
 * (`messages.py room|post|send`, `background.py reservations`); the chat manager hands this part its panels, its
 * runtime connection and its posts (`OwnerRoomHostPort`).
 */
import { describeError, diagnostics } from "../../common/diagnostics";
import { localize } from "../../common/localization";
import { everyoneMentionMessage, OwnerMentionWaker, ownerMentionMessage, type OwnerReservation, type OwnerRoomEntry } from "./mentions";
import { ownersRoomOf } from "./owner-set";
import { pendingReservations, skippedReservations, startedOwners, type ReservationOutcome } from "./reservations";

// The chat manager's log, as before the move: owners.room, owners.mentions, owners.everyone and owners.reservation events.
const log = diagnostics("host.chat");

/** The chat's requests this part answers (protocol ClientMessage members). */
export type OwnerRequest =
  | { readonly type: "owners.room.request" }
  | { readonly type: "owners.reservation.cancel"; readonly id: string }
  | { readonly type: "owners.room.post"; readonly text: string }
  | { readonly type: "direct.request"; readonly with?: string };
const HANDLED: ReadonlySet<string> = new Set<OwnerRequest["type"]>(["owners.room.request", "owners.reservation.cancel", "owners.room.post", "direct.request"]);

/** One of a single chat's one-to-one conversations, as the plugin lists it (`messages.py dms`). */
export interface DirectSummary {
  readonly with: string; readonly entries: number; readonly lastAt?: string; readonly lastFrom?: string; readonly lastText?: string;
}

/** A room entry as the plugin answers it; the project room's claims and changes name the sessions they involve. */
export interface OwnerRoomPost extends OwnerRoomEntry { readonly sessions?: readonly string[] }

/** The user's "@전체" copy for one owner (the chat's send message, as far as its delivery needs it). */
export interface OwnerEveryoneCopy {
  readonly id: string;
  readonly text: string;
  readonly attachments: readonly unknown[];
  readonly secureInput?: unknown;
  readonly execution: { readonly sessionTarget?: string; readonly mentionGroup?: readonly string[] };
}

/** What the owners' room posts to the chat (protocol HostMessage members, written here without importing the protocol). */
export type OwnerHostMessage<E> =
  | { readonly type: "owners.room.show" }
  | { readonly type: "owners.room.result"; readonly room: string; readonly entries?: readonly E[]; readonly error?: string }
  | { readonly type: "direct.result"; readonly self: string; readonly with?: string; readonly names: Readonly<Record<string, string>>;
      readonly conversations?: readonly DirectSummary[]; readonly entries?: readonly E[]; readonly error?: string }
  | { readonly type: "chat.reservations"; readonly reservations: readonly OwnerReservation[] }
  | { readonly type: "host.notice"; readonly level: "info"; readonly text: string };

/** One chat as far as its owners' room needs it (the chat manager's panel). */
export interface OwnerChatPanel {
  readonly disposed?: boolean;
  readonly state: { readonly panelId: string; readonly projectRoot?: string; readonly agentId?: string; readonly role?: string };
  composerReady?: boolean;
  ownerWaker?: OwnerMentionWaker;
  reservationsSignature?: string;
  ownersFinished?: Set<string>;
  ownerScan?: ReturnType<typeof setTimeout>;
}

/** The plugin's team commands the room uses; one missing means the room is not available. */
export interface OwnerTeamClient<E extends OwnerRoomPost> {
  teamRoom?(room: string): Promise<{ readonly entries: readonly E[] }>;
  teamPost?(room: string, text: string): Promise<void>;
  teamDirects?(agentId: string): Promise<{ readonly conversations: readonly DirectSummary[] }>;
  teamDirect?(agentId: string, other: string): Promise<{ readonly entries: readonly E[] }>;
  teamSend?(agentId: string, text: string): Promise<void>;
  teamReservations?(room: string): Promise<readonly OwnerReservation[]>;
  teamReservationCancel?(room: string, id: string): Promise<void>;
}

/** The chat's session controller as far as owners need it. */
export interface OwnerChatController {
  sessionBusy(agentId: string): boolean;
  sessionInTurn(agentId: string): boolean;
  send(text: string, attachments: readonly never[], execution: { readonly taskMode: "direct"; readonly sessionTarget: string },
    onStarted?: undefined, onFailure?: (error: unknown) => void): Promise<void>;
}

export interface OwnerRoomHostPort<P extends OwnerChatPanel, M extends OwnerEveryoneCopy, E extends OwnerRoomPost> {
  panels(): Iterable<P>;
  /** Whether the chat is a conductor chat (only those have owners). */
  conductor(panel: P): boolean;
  /** Whether the chat is a single chat (a Main chat that is not the conductor's), whose session talks one to one. */
  single(panel: P): boolean;
  /** The chat names this window knows for the sessions of the chat's project, by agent id. */
  chatNames(panel: P): Readonly<Record<string, string>>;
  /** The chat's runtime team commands; undefined when the runtime cannot be reached. */
  team(panel: P): Promise<OwnerTeamClient<E> | undefined>;
  post(panel: P, message: OwnerHostMessage<E>): Promise<unknown>;
  controller(panel: P): OwnerChatController | undefined;
  ensureController(panel: P): Promise<void>;
  /** The chat's numbered sessions (the plugin's owner set). */
  identities(root: string, panelId: string): readonly { readonly agentId: string; readonly number?: string }[];
  /** One session's number in the chat, if it has one. */
  ownerNumber(root: string, panelId: string, agentId: string): string | undefined;
  sameProject(panel: P, projectRoot: string): boolean;
  /** The owner window's marks of this project changed; the chat's session tabs changed. */
  ownersChanged(root: string): void;
  postSessions(panel: P): void;
  /** Shows a message the chat already started as started again; false when it has not started. */
  repostStarted(panel: P, id: string): Promise<boolean>;
  /** Whether the message already waits in the chat's queue or outbox. */
  pendingMessage(panel: P, id: string): boolean;
  /** Records a delivered "@전체" copy as accepted, so a reload never sends it again, and shows it as started. */
  accepted(panel: P, message: M): Promise<void>;
}

export class OwnerRoomHost<P extends OwnerChatPanel, M extends OwnerEveryoneCopy, E extends OwnerRoomPost> {
  /** The reservations last shown in each conductor chat, for the owner window's clock marks. */
  private readonly shownReservations = new WeakMap<P, readonly OwnerReservation[]>();
  /** Chats the owner window asked to show their owners' room, until their composer is ready. */
  private readonly roomRequests = new WeakSet<P>();

  public constructor(private readonly host: OwnerRoomHostPort<P, M, E>) {}

  /** A conductor chat's owners' room: `owners-<primary session>` (plugin conductor/rooms.py, Human decision 2026-11-10). */
  public room(panel: P): string | undefined {
    return panel.state.projectRoot && panel.state.agentId && this.host.conductor(panel) ? ownersRoomOf(panel.state.agentId) : undefined;
  }

  public handles(message: { readonly type: string }): message is OwnerRequest { return HANDLED.has(message.type); }

  /** The owners' room the chat asks for, the user's post in it and a reservation cancelled from it. */
  public async handle(panel: P, message: OwnerRequest): Promise<void> {
    switch (message.type) {
      case "owners.room.request":
        await this.postRoom(panel);
        return;
      case "owners.reservation.cancel":
        await this.cancelReservation(panel, message.id);
        return;
      case "owners.room.post":
        await this.postToRoom(panel, message.text);
        return;
      case "direct.request":
        await this.postDirect(panel, message.with);
        return;
    }
  }

  /**
   * A single chat's one-to-one conversations (Human 2026-12-05, message 54b69f92): the list of them, or the conversation
   * with one session as both sides see it. Who talks to whom and where it is kept are the plugin's (`messages.py dms|dm`).
   */
  private async postDirect(panel: P, other: string | undefined): Promise<void> {
    const self = panel.state.agentId;
    if (!self || !panel.state.projectRoot || !this.host.single(panel)) return;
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

  public reservations(panel: P): readonly OwnerReservation[] { return this.shownReservations.get(panel) ?? []; }

  /** The owner window asked to show the chat's owners' room: now, or when its composer is ready. */
  public async requestRoom(panel: P): Promise<void> {
    if (panel.composerReady) await this.host.post(panel, { type: "owners.room.show" });
    else this.roomRequests.add(panel);
  }

  public async composerReady(panel: P): Promise<void> {
    if (this.roomRequests.delete(panel)) await this.host.post(panel, { type: "owners.room.show" });
  }

  /**
   * The owners' room as the chat shows it: its posts and direct messages, with the project room's claims, change notices
   * and conflicts that involve this chat's owners, oldest first.
   */
  private async postRoom(panel: P): Promise<void> {
    const room = this.room(panel);
    if (!room) return;
    const client = await this.host.team(panel);
    if (!client?.teamRoom) {
      await this.host.post(panel, { type: "owners.room.result", room, error: localize("ownerRoom.unavailable") });
      return;
    }
    const primary = panel.state.agentId!;
    const owner = (agentId?: string) => Boolean(agentId && (agentId === primary || agentId.startsWith(primary + "-c")));
    // A room nobody has written to yet does not exist; it reads as empty.
    const read = (name: string) => client.teamRoom!(name).then(value => value.entries, (error: unknown) =>
      /room_unknown|room_invalid|No conductor is working now/.test(String(error)) ? [] : Promise.reject(error));
    try {
      const [own, project] = await Promise.all([read(room), read("project")]);
      const shared = project.filter(entry => entry.kind !== "room-post" && entry.kind !== "room-direct"
        && (owner(entry.from.agentId) || (entry.sessions ?? []).some(owner)));
      const entries = [...own, ...shared].sort((first, second) => String(first.createdAt ?? "").localeCompare(String(second.createdAt ?? "")));
      await this.host.post(panel, { type: "owners.room.result", room, entries });
    } catch (error) {
      await this.host.post(panel, { type: "owners.room.result", room, error: String(error) });
    }
  }

  /** A message that mentions several owners is the user's own post in the owners' room, so the owners answer there. */
  private async postToRoom(panel: P, text: string): Promise<void> {
    const room = this.room(panel);
    const client = room ? await this.host.team(panel) : undefined;
    if (!room || !client?.teamPost) throw new Error(localize("ownerRoom.unavailable"));
    await client.teamPost(room, text);
    await this.postRoom(panel);
  }

  private async cancelReservation(panel: P, id: string): Promise<void> {
    const room = this.room(panel);
    const client = room ? await this.host.team(panel) : undefined;
    if (!room || !client?.teamReservationCancel) throw new Error(localize("ownerRoom.unavailable"));
    await client.teamReservationCancel(room, id);
    await this.refreshReservations(panel);
  }

  /**
   * Shows the owners' pending reservations in the chat and the owner window's clock marks. Which reservation is due and
   * whether it starts or is let go are the plugin's (`background.py reservations`, unit E9): the chat lists what the
   * plugin still holds.
   */
  public showReservations(panel: P, pending: readonly OwnerReservation[]): void {
    const signature = JSON.stringify(pending);
    if (panel.disposed || panel.reservationsSignature === signature) return;
    panel.reservationsSignature = signature;
    void this.host.post(panel, { type: "chat.reservations", reservations: pending });
    this.shownReservations.set(panel, pending);
    if (panel.state.projectRoot) this.host.ownersChanged(panel.state.projectRoot);
  }

  /** Reads the chat's pending reservations from the plugin (a reopened chat, a cancel); the timer's answer updates them too. */
  public async refreshReservations(panel: P): Promise<void> {
    const room = this.room(panel);
    if (panel.disposed || !room) return;
    const client = await this.host.team(panel);
    if (!client?.teamReservations) return;
    this.showReservations(panel, await client.teamReservations(room));
  }

  /** A reopened chat shows its pending reservations again. */
  public reopened(panel: P): void {
    panel.reservationsSignature = undefined;
    void this.refreshReservations(panel).catch(error => log.warn("owners.reservations.failed", { panelId: panel.state.panelId, error: String(error) }));
  }

  /**
   * The plugin's reservations job answered (unit E9, K19): it started each due reservation on its owner's ledger and let
   * the ones more than a day overdue go. Each chat shows its pending reservations and says once which were let go; the
   * owners started are returned, for their chats to take the start as they take a report.
   */
  public reservationOutcome(projectRoot: string, outcome: ReservationOutcome): readonly string[] {
    for (const panel of this.host.panels()) {
      const room = this.room(panel);
      if (panel.disposed || !room || !this.host.sameProject(panel, projectRoot)) continue;
      this.showReservations(panel, pendingReservations(outcome, room));
      const root = panel.state.projectRoot!;
      const number = (agentId: string) => this.host.ownerNumber(root, panel.state.panelId, agentId) ?? agentId;
      for (const skipped of skippedReservations(outcome, room)) {
        log.info("owners.reservation.skipped", { panelId: panel.state.panelId, agentId: skipped.owner, id: skipped.id });
        void this.host.post(panel, { type: "host.notice", level: "info", text: localize("ownerReservations.skipped", number(skipped.owner ?? ""), skipped.note ?? "") });
      }
    }
    const started = startedOwners(outcome);
    if (started.length) log.info("owners.reservation.fired", { agentIds: started });
    return started;
  }

  /**
   * One copy of a "@전체" mention (Human 2026-11-16) for an owner in a turn: it reads the message between its tool calls
   * through the team message a running agent already receives that way (issue #24), instead of waiting until the turn
   * ends. The copy is then recorded as accepted, so a reload never sends it again. An idle owner, a copy with
   * attachments, an already known message or a failed delivery returns false and takes the ordinary path once.
   */
  public async deliverEveryone(panel: P, message: M): Promise<boolean> {
    const target = message.execution.sessionTarget;
    if (!target || !panel.state.projectRoot || (panel.state.role ?? "main") !== "main" || !this.host.conductor(panel)
      || message.attachments.length || message.secureInput) return false;
    if (await this.host.repostStarted(panel, message.id)) return true;
    if (this.host.pendingMessage(panel, message.id)) return false;
    await this.host.ensureController(panel);
    if (!this.host.controller(panel)?.sessionInTurn(target)) return false;
    try {
      const client = await this.host.team(panel);
      if (!client?.teamSend) return false;
      await client.teamSend(target, everyoneMentionMessage(message.text, message.execution.mentionGroup ?? []));
    } catch (error) {
      log.warn("owners.everyone.deliver.failed", { panelId: panel.state.panelId, agentId: target, id: message.id, error: describeError(error) });
      return false;
    }
    await this.host.accepted(panel, message);
    return true;
  }

  /** A message from the user starts a new chain of owners starting owners. */
  public humanMessage(panel: P): void {
    if (this.room(panel)) (panel.ownerWaker ??= new OwnerMentionWaker(new Date().toISOString())).humanMessage();
  }

  /** Owners named in the owners' room are read after an owner's run ends (Human 2026-11-10, message 7ad508f1). */
  public output(panel: P, runs: readonly { readonly agentId?: string; readonly final?: boolean }[]): void {
    const waker = panel.ownerWaker;
    if (!waker) return;
    for (const run of runs) {
      if (!run.agentId) continue;
      // The room is read before an ended answer is forgotten, so a reply in it does not start its starter again.
      if (run.final) (panel.ownersFinished ??= new Set()).add(run.agentId);
      else if (waker.pending().has(run.agentId)) { waker.ran(run.agentId); this.host.postSessions(panel); }
    }
    if (runs.some(run => run.final)) this.scheduleScan(panel);
  }

  /**
   * Reads the owners' room after an owner's run ends and starts the idle owners another owner named there, once each,
   * within the limits of mentions.ts (Human 2026-11-10, message 7ad508f1).
   */
  private scheduleScan(panel: P): void {
    if (panel.ownerScan || !this.room(panel)) return;
    panel.ownerScan = setTimeout(() => { panel.ownerScan = undefined; void this.scan(panel).catch(error =>
      log.warn("owners.mentions.failed", { panelId: panel.state.panelId, error: String(error) })); }, 1500);
  }

  private async scan(panel: P): Promise<void> {
    const room = this.room(panel), controller = this.host.controller(panel), root = panel.state.projectRoot, waker = panel.ownerWaker;
    if (!room || !controller || !root || !waker) return;
    const client = await this.host.team(panel);
    if (!client?.teamRoom) return;
    const entries = await client.teamRoom(room).then(value => value.entries, () => []);
    const identities = this.host.identities(root, panel.state.panelId);
    const owners = new Set(identities.map(session => session.agentId));
    const number = (agentId: string) => identities.find(session => session.agentId === agentId)?.number;
    const finished = [...(panel.ownersFinished ?? [])];
    panel.ownersFinished?.clear();
    const { wakes, stopped } = waker.plan(entries, owners, agentId => controller.sessionBusy(agentId));
    for (const owner of finished) if (!wakes.some(wake => wake.owner === owner)) waker.answered(owner);
    for (const wake of wakes) {
      log.info("owners.mentions.wake", { panelId: panel.state.panelId, agentId: wake.owner, entries: wake.entries.map(entry => entry.id) });
      void controller.send(ownerMentionMessage(wake.entries, number), [], { taskMode: "direct", sessionTarget: wake.owner },
        undefined, error => log.warn("owners.mentions.start.failed", { agentId: wake.owner, error: String(error) }));
    }
    for (const stop of stopped) {
      log.info("owners.mentions.stopped", { panelId: panel.state.panelId, agentId: stop.owner, from: stop.from, reason: stop.reason });
      void this.host.post(panel, { type: "host.notice", level: "info", text: localize(stop.reason === "per-message" ? "ownerMentions.stopped.message" : "ownerMentions.stopped.pair",
        number(stop.from) ?? stop.from, number(stop.owner) ?? stop.owner) });
    }
    if (stopped.length) this.host.postSessions(panel);
  }
}
