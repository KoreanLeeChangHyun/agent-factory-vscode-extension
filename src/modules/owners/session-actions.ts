/**
 * The owner sessions of a conductor chat as the Human acts on them (refactoring unit 30 lane 3, moved from the chat panel
 * manager): the chat's session tabs, "+" adding an owner, closing, reopening, resetting and compacting one owner, stopping
 * one owner's turn, and the owner window's requests for a conductor chat. The owner set, numbers and limit are the
 * plugin's (unit E9, through the owner window); the chat manager hands this part its chats, the owner window, the chat's
 * controller and the editor's confirmations (`OwnerSessionActionsPort`).
 */
import { describeError, diagnostics } from "../../common/diagnostics";
import { describeLocalizedMessage, localize } from "../../common/localization";
import type { OwnersClientMessage, OwnersHostMessage } from "../../protocol/features/work-chat";
import type { ChatPanelState } from "../chat-panels/index";
import type { OwnerChatPanel } from "./host";

// The chat manager's log, as before the move: session.* events.
const hostLog = diagnostics("host.chat");

/** The chat's requests this part answers (protocol ClientMessage members). */
export type OwnerSessionRequest = Extract<OwnersClientMessage, { type: "session.add" | "session.reopen" | "session.close" | "session.reset" | "session.compact" | "conductor.target" | "session.join" }>;
const HANDLED: ReadonlySet<string> = new Set<OwnerSessionRequest["type"]>(["session.add", "session.reopen", "session.close", "session.reset", "session.compact", "conductor.target", "session.join"]);
/** The plugin's refusals of a held target, by code, as the composer words them (`ownerTarget.<word>`). */
const TARGET_REFUSALS: Readonly<Record<string, string>> = { target_unknown: "ownerTarget.unknown", target_closed: "ownerTarget.closed",
  target_hidden: "ownerTarget.hidden", target_unavailable: "ownerTarget.unavailable" };

/** The owner window's requests for one conductor chat (protocol ClientMessage members of the work tab). */
export type OwnerWindowRequest = Extract<OwnersClientMessage, { type: "work.session.add" | "work.session.close" | "work.session.reset" | "work.session.compact"
  | "work.session.detach" | "work.session.stop" | "work.session.model" | "work.query.cancel" | "work.room.open" }>;

/** What this part posts to a chat (protocol HostMessage members of the same shape; the module does not import protocol/messages). */
export type OwnerSessionMessage = OwnersHostMessage
  | { readonly type: "chat.sessions"; readonly sessions: readonly { readonly visible?: boolean; readonly agentId: string; readonly number?: string; readonly role?: string;
      readonly model?: string; readonly migrating?: boolean }[]; readonly limit?: { readonly count: number; readonly full: boolean };
      readonly target?: { readonly agentId: string; readonly number: string } | null }
  | { readonly type: "conversation.rebound"; readonly agentId: string; readonly conversationId: string }
  | { readonly type: "host.notice"; readonly level: "info" | "warning" | "error"; readonly text: string };

/** One owner's compaction as the chat's controller answers it. */
export interface OwnerCompaction {
  readonly status: string;
  readonly before?: { readonly usedTokens: number };
  readonly after?: { readonly usedTokens: number; readonly contextWindowTokens?: number };
}

/** The chat's session controller as far as owner sessions need it. */
export interface OwnerSessionController {
  sessionRunning(agentId: string): boolean;
  stopSession(agentId: string): Promise<void>;
  addSession(): string | undefined;
  forgetSession(agentId: string): void;
  resetSession(agentId: string): Promise<{ readonly conversationId: string } | undefined>;
  compactSession(agentId: string): Promise<OwnerCompaction>;
  /** Whether messages wait for the chat's own session (a single's queue). */
  readonly queueLength?: number;
  /** Moves a session between single and owner through the plugin (`owner-detach|owner-join`); refusals carry their `code`. */
  moveSession(transition: "detach" | "join", agentId: string): Promise<{ readonly number?: string; readonly targetCleared?: boolean }>;
  /** Holds the chat's `#N` target through the plugin (`conductor_queue.py target`); refusals carry their `code`. */
  holdTarget(request: { readonly text: string; readonly messageId?: string } | { readonly number: number }):
    Promise<{ readonly directive: boolean; readonly target?: { readonly agentId: string; readonly number: string }; readonly body: string }>;
}

/** One chat as far as its owner sessions need it (the chat manager's panel). */
export interface OwnerSessionPanel extends OwnerChatPanel {
  state: ChatPanelState;
  readonly controller?: OwnerSessionController;
  sessionsSignature?: string;
  initialPrompt?: string;
  readonly chatSendPreparation?: Promise<void>;
}

/** The owner window as far as owner sessions read and change it. */
export interface OwnerSessionCenter {
  sessionIdentities(root: string, chatId: string): readonly { readonly agentId: string; readonly number?: string; readonly closed?: true }[];
  sessionDisplay(root: string): { readonly count: number; readonly agentIds: readonly string[]; readonly canAdd: boolean };
  /** The chat's held `#N` target; undefined for automatic assignment. */
  sessionTarget(root: string, chatId: string): { readonly agentId: string; readonly number: string } | undefined;
  /** Reads the project's owner set again; the chats show what changed. */
  refreshOwners(root: string): Promise<void>;
  sessionsFull(root: string): boolean;
  addSession(root: string, chatId: string, agentId: string): Promise<string | undefined>;
  setSessionClosed(root: string, chatId: string, agentId: string, closed: boolean): Promise<boolean>;
  ownersChanged(root: string): void;
  ownerContextChanged(root: string): void;
}

export interface OwnerSessionActionsPort<P extends OwnerSessionPanel> {
  panels(): Iterable<P>;
  savedAgents(): ChatPanelState[];
  binding(state: ChatPanelState): ChatPanelState;
  removed(state: ChatPanelState): boolean;
  /** Whether the chat is being deleted now. */
  deleting(panelId: string): boolean;
  open(state: ChatPanelState, background: boolean): Promise<void>;
  conductor(state: ChatPanelState): boolean;
  center(): OwnerSessionCenter;
  /** Runs a request as the chat's own, with its checks. */
  dispatch(panel: P, message: OwnersClientMessage): Promise<void>;
  post(panel: P, message: OwnerSessionMessage): Promise<void>;
  reveal(panel: P): void;
  ensureController(panel: P): Promise<void>;
  remember(state: ChatPanelState): Promise<void>;
  /** The runtime's current conversation of one session, if the runtime answers. */
  conversationOf(panel: P, agentId: string): Promise<string | undefined>;
  /** Moves the chat's waiting inputs from one conversation to another. */
  rescope(panel: P, before: string, after: string): Promise<void>;
  cancelQuery(panel: P, messageId: string): Promise<void>;
  setModel(panel: P, request: Extract<OwnerWindowRequest, { type: "work.session.model" }>): Promise<void>;
  requestRoom(panel: P): Promise<void>;
  /** A modal question; the chosen action, or undefined when dismissed. */
  confirm(text: string, detail: string, ...actions: string[]): Promise<string | undefined>;
  /** One of several choices (the conductor chat a single joins); undefined when dismissed. */
  pick<T>(placeholder: string, items: readonly { readonly label: string; readonly description?: string; readonly value: T }[]): Promise<T | undefined>;
  /** Opens a single chat on an existing session, with the model it ran on as an owner. */
  openSingle(root: string, agentId: string, title: string, model?: { readonly model?: string; readonly reasoningEffort?: ChatPanelState["reasoning"] }): Promise<void>;
  /** Reads the chat's conversation again from the runtime (its sessions changed). */
  restoreHistory(panel: P): Promise<void>;
  /** The run IDs of a session's current conversation, newest pages first, for a chat that stops showing them. */
  sessionRuns(panel: P, agentId: string): Promise<readonly string[]>;
  /** Closes a chat's window; its records stay. */
  closePanel(panel: P): void;
}

/** The plugin's refusals of a move, as the chat words them. */
const MOVE_REFUSALS: Readonly<Record<string, string>> = { owner_busy: "ownerMove.busy" };

export class OwnerSessionActions<P extends OwnerSessionPanel> {
  /** Output arrives per streamed chunk; the session list is rebuilt at most once per interval for it. */
  private readonly sessionPosts = new WeakMap<P, ReturnType<typeof setTimeout>>();
  /** Owners whose conversation is being compacted now, per chat, for the owner window's progress mark. */
  private readonly compactions = new WeakMap<P, Set<string>>();

  public constructor(private readonly host: OwnerSessionActionsPort<P>) {}

  public handles(message: { readonly type: string }): message is OwnerSessionRequest { return HANDLED.has(message.type); }

  public async handle(managed: P, message: OwnerSessionRequest): Promise<void> {
    switch (message.type) {
      case "session.add": await this.add(managed); return;
      case "session.reopen": {
        const root = managed.state.projectRoot;
        if (!root || !this.host.conductor(managed.state)) return;
        await this.host.center().setSessionClosed(root, managed.state.panelId, message.agentId, false);
        return;
      }
      case "session.close": await this.close(managed, message.agentId); return;
      case "session.reset": await this.resetOwnerSession(managed, message.agentId); return;
      case "session.compact": await this.compactOwnerSession(managed, message.agentId); return;
      case "conductor.target": await this.holdTarget(managed, message); return;
      case "session.join": await this.join(managed); return;
    }
  }

  /**
   * An owner leaves its conductor chat as a single (사용자님 2026-12-05, messages 54b69f92 and 27b4de82): the same session
   * (its conversation and model) opens in a single chat, and its questions and answers show there instead of in the owner
   * window and this chat. The plugin refuses while it works or has waiting messages; the Human tries again later.
   */
  private async detach(managed: P, agentId: string): Promise<void> {
    const root = managed.state.projectRoot;
    const session = root && this.host.conductor(managed.state) && agentId !== managed.state.agentId
      ? this.host.center().sessionIdentities(root, managed.state.panelId).find(item => item.agentId === agentId) : undefined;
    if (!root || !session) throw new Error(localize("ownerMove.unavailable"));
    const name = session.number ?? agentId;
    await this.host.ensureController(managed);
    const controller = managed.controller;
    if (!controller) throw new Error(localize("ownerMove.unavailable"));
    if (controller.sessionRunning(agentId)) throw new Error(localize("ownerMove.busy", name));
    const runs = await this.host.sessionRuns(managed, agentId).catch(() => []);
    await this.move(controller, "detach", agentId, name, root);
    hostLog.info("session.detached", { panelId: managed.state.panelId, agentId, number: session.number });
    const model = managed.state.sessionModels?.[agentId];
    await this.host.center().refreshOwners(root).catch(error => hostLog.warn("session.detach.refresh.failed", { error: describeError(error) }));
    await this.host.post(managed, { type: "timeline.forget", agentId, runIds: runs });
    this.postSessions(managed, true);
    await this.host.openSingle(root, agentId, name, model ? { ...(model.model ? { model: model.model } : {}),
      ...(model.reasoningEffort ? { reasoningEffort: model.reasoningEffort } : {}) } : undefined);
  }

  /**
   * A single joins a conductor chat as its owner with the next number (사용자님 2026-12-05): its earlier questions show in
   * the owner window and its answers in the conductor chat, and this single chat closes. With several conductor chats
   * open the Human picks one.
   */
  private async join(managed: P): Promise<void> {
    const answer = (fields: { readonly joined: boolean; readonly error?: string }) => this.host.post(managed, { type: "session.join.result", ...fields });
    try {
      const root = managed.state.projectRoot, agentId = managed.state.agentId;
      if (!root || !agentId || this.host.conductor(managed.state)) throw new Error(localize("ownerMove.unavailable"));
      if (managed.controller?.sessionRunning(agentId) || (managed.controller?.queueLength ?? 0) > 0) throw new Error(localize("ownerMove.busy", managed.state.title || agentId));
      const chats = [...this.host.panels()].filter(panel => !panel.disposed && panel !== managed && panel.state.projectRoot === root && panel.state.agentId
        && this.host.conductor(panel.state) && !this.host.removed(panel.state));
      if (!chats.length) throw new Error(localize("ownerMove.noConductor"));
      const target = chats.length === 1 ? chats[0] : await this.host.pick(localize("ownerMove.pick"),
        chats.map(panel => ({ label: panel.state.title, description: panel.state.agentId, value: panel })));
      if (!target) { await answer({ joined: false }); return; }
      await this.host.ensureController(target);
      if (!target.controller) throw new Error(localize("ownerMove.unavailable"));
      const moved = await this.move(target.controller, "join", agentId, managed.state.title || agentId, root);
      hostLog.info("session.joined", { panelId: target.state.panelId, agentId, number: moved.number });
      // The owner keeps the model it ran on as a single.
      if (managed.state.model) {
        target.state = { ...target.state, sessionModels: { ...target.state.sessionModels,
          [agentId]: { model: managed.state.model, ...(managed.state.reasoning ? { reasoningEffort: managed.state.reasoning } : {}) } } };
        await this.host.remember(target.state);
      }
      await this.host.center().refreshOwners(root).catch(error => hostLog.warn("session.join.refresh.failed", { error: describeError(error) }));
      await answer({ joined: true });
      this.host.closePanel(managed);
      await this.host.restoreHistory(target);
      this.postSessions(target, true);
      if (moved.number) await this.host.post(target, { type: "host.notice", level: "info", text: localize("ownerMove.joined", moved.number) });
      this.host.reveal(target);
    } catch (error) {
      hostLog.info("session.join.refused", { panelId: managed.state.panelId, code: String((error as { code?: unknown }).code ?? "error") });
      await answer({ joined: false, error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }

  private async move(controller: OwnerSessionController, transition: "detach" | "join", agentId: string, name: string, root: string) {
    try { return await controller.moveSession(transition, agentId); }
    catch (error) {
      const code = String((error as { code?: unknown }).code ?? ""), key = MOVE_REFUSALS[code];
      if (key) throw Object.assign(new Error(localize(key, name)), { code });
      if (code === "owner_limit_reached") throw Object.assign(new Error(localize("sessionTabs.add.full", String(this.host.center().sessionDisplay(root).count))), { code });
      throw Object.assign(new Error(localize("ownerMove.failed", error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error))), { code });
    }
  }

  /**
   * `#N` in a conductor chat's composer (사용자님 2026-12-05, messages 4d4c56fe and a37eb250): the plugin reads the message
   * and holds the target; the chat shows the target and sends the message's rest. A refusal is shown at the composer and
   * changes nothing. The answer always reaches the composer, which waits for it before sending.
   */
  private async holdTarget(managed: P, message: Extract<OwnerSessionRequest, { type: "conductor.target" }>): Promise<void> {
    const answer = (fields: Omit<Extract<OwnerSessionMessage, { type: "conductor.target.result" }>, "type" | "requestId">) =>
      this.host.post(managed, { type: "conductor.target.result", requestId: message.requestId, ...fields });
    const root = managed.state.projectRoot;
    try {
      if (!root || !this.host.conductor(managed.state)) throw Object.assign(new Error(localize("ownerTarget.unavailable")), { code: "target_unavailable" });
      await this.host.ensureController(managed);
      const controller = managed.controller;
      if (!controller) throw Object.assign(new Error(localize("ownerTarget.unavailable")), { code: "target_unavailable" });
      const held = await controller.holdTarget(message.text !== undefined ? { text: message.text, ...(message.messageId ? { messageId: message.messageId } : {}) }
        : { number: message.number ?? 0 });
      hostLog.info("session.target", { panelId: managed.state.panelId, directive: held.directive, target: held.target?.number ?? "auto" });
      if (held.directive) await this.host.center().refreshOwners(root).catch(error => hostLog.warn("session.target.refresh.failed", { error: describeError(error) }));
      await answer({ directive: held.directive, body: held.body, ...(held.target ? { target: held.target } : {}) });
      this.postSessions(managed, true);
    } catch (error) {
      const code = String((error as { code?: unknown }).code ?? "");
      const wanted = message.text !== undefined ? /^\s*#(\d+)/.exec(message.text)?.[1] : String(message.number ?? 0);
      const number = wanted !== undefined ? "A" + String(Number(wanted)).padStart(2, "0") : "";
      const key = TARGET_REFUSALS[code];
      hostLog.info("session.target.refused", { panelId: managed.state.panelId, code: code || "error" });
      await answer({ ...(code ? { code } : {}), error: key ? localize(key, number)
        : localize("ownerTarget.failed", error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error)) });
    }
  }

  /** The owners being compacted now in this chat. */
  public compacting(managed: P): readonly string[] { return [...(this.compactions.get(managed) ?? [])]; }

  /** "+" numbers a new owner session at once (Human 2026-11-13, message b2566df0); its first message starts it. */
  private async add(managed: P): Promise<void> {
    const root = managed.state.projectRoot;
    if (!root || !this.host.conductor(managed.state)) throw new Error(localize("sessionTabs.add.unavailable"));
    // The plugin decides whether another owner fits the project's owner limit (`canAddOwner`, `owner-add`).
    const full = () => {
      this.postSessions(managed, true);
      return new Error(localize("sessionTabs.add.full", String(this.host.center().sessionDisplay(root).count)));
    };
    if (this.host.center().sessionsFull(root)) throw full();
    await this.host.ensureController(managed);
    const agentId = managed.controller?.addSession();
    let number: string | undefined;
    try { number = agentId ? await this.host.center().addSession(root, managed.state.panelId, agentId) : undefined; }
    catch (error) {
      if (agentId) managed.controller?.forgetSession(agentId);
      if ((error as { code?: unknown }).code === "owner_limit_reached") throw full();
      throw error;
    }
    if (!agentId || !number) throw new Error(localize("sessionTabs.add.unavailable"));
    hostLog.info("session.added", { panelId: managed.state.panelId, agentId, number });
    // A chat the owner window just opened is not listening yet: its composer starts with the mention instead.
    if (!managed.composerReady) managed.initialPrompt ??= "@" + number + " ";
    await this.host.post(managed, { type: "session.added", agentId, number });
  }

  /**
   * The Human closes one owner session of this conductor chat (Human 2026-11-10, message 79079e3b). The chat's own
   * primary session stays; a working session either finishes first or stops now, as the Human chooses.
   */
  private async close(managed: P, agentId: string): Promise<void> {
    const root = managed.state.projectRoot;
    const session = root && this.host.conductor(managed.state) && agentId !== managed.state.agentId
      ? this.host.center().sessionIdentities(root, managed.state.panelId).find(item => item.agentId === agentId && !item.closed) : undefined;
    if (!root || !session) throw new Error(localize("sessionTabs.close.unavailable"));
    const name = session.number ?? agentId;
    const running = managed.controller?.sessionRunning(agentId) === true;
    const close = localize("sessionTabs.close.confirm"), after = localize("sessionTabs.close.after"), stop = localize("sessionTabs.close.stop");
    const choice = await this.host.confirm(localize(running ? "sessionTabs.close.running" : "sessionTabs.close.question", name),
      localize("sessionTabs.close.detail"), ...(running ? [after, stop] : [close]));
    if (!choice) return;
    if (!await this.host.center().setSessionClosed(root, managed.state.panelId, agentId, true)) throw new Error(localize("sessionTabs.close.unavailable"));
    hostLog.info("session.closed", { panelId: managed.state.panelId, agentId, stop: choice === stop });
    if (choice === stop) await managed.controller?.stopSession(agentId);
  }

  /** The open (or reopened) conductor chat the owner window names. */
  private async conductorPanel(root: string, chatId: string, background: boolean): Promise<P | undefined> {
    const find = () => [...this.host.panels()].find(panel => !panel.disposed && panel.state.projectRoot === root && panel.state.panelId === chatId
      && !this.host.removed(panel.state) && !this.host.deleting(panel.state.panelId));
    let target = find();
    if (!target) {
      const saved = this.host.savedAgents().map(state => this.host.binding(state)).find(state => state.projectRoot === root && state.panelId === chatId);
      if (!saved || this.host.removed(saved) || this.host.deleting(saved.panelId)) return undefined;
      await this.host.open(saved, background);
      target = find();
    }
    return target && this.host.conductor(target.state) ? target : undefined;
  }

  /**
   * The owner window's requests for a conductor chat: adding a session opens the chat, whose composer then starts with the
   * new session's mention; the room opens in the chat in place of the conversation; closing asks as the chat's own close
   * does. Each runs as the chat's own request, with its checks and confirmations.
   */
  public async windowRequest(root: string, request: OwnerWindowRequest): Promise<void> {
    const target = await this.conductorPanel(root, request.chatId, request.type === "work.session.close" || request.type === "work.session.reset" || request.type === "work.session.compact"
      || request.type === "work.session.detach"
      || request.type === "work.session.stop" || request.type === "work.session.model" || request.type === "work.query.cancel");
    if (!target) throw new Error(localize("requests.chatClosed"));
    if (request.type === "work.session.close") { await this.host.dispatch(target, { type: "session.close", agentId: request.agentId }); return; }
    if (request.type === "work.session.reset") { await this.host.dispatch(target, { type: "session.reset", agentId: request.agentId }); return; }
    if (request.type === "work.session.compact") { await this.host.dispatch(target, { type: "session.compact", agentId: request.agentId }); return; }
    if (request.type === "work.session.detach") { await this.detach(target, request.agentId); return; }
    if (request.type === "work.session.stop") { await this.stopOwnerSession(target, request.agentId); return; }
    if (request.type === "work.session.model") { await this.host.setModel(target, request); return; }
    if (request.type === "work.query.cancel") { await this.host.cancelQuery(target, request.messageId); return; }
    this.host.reveal(target);
    if (request.type === "work.session.add") { await this.host.dispatch(target, { type: "session.add" }); return; }
    await this.host.requestRoom(target);
  }

  /**
   * Stops one owner's running turn from the owner window (Human 2026-11-17, "담당자별로 … 중지"), as the chat's stop does for
   * every session: the other owners keep working, finished changes stay and the owner's helpers are not touched. An owner
   * not working now has nothing to stop.
   */
  private async stopOwnerSession(managed: P, agentId: string): Promise<void> {
    const root = managed.state.projectRoot;
    const known = agentId === managed.state.agentId
      || Boolean(root && this.host.center().sessionIdentities(root, managed.state.panelId).some(item => item.agentId === agentId));
    if (!known) throw new Error(localize("work.owner.stop.unavailable"));
    const controller = managed.controller;
    if (!controller?.sessionRunning(agentId)) return;
    hostLog.info("session.stop", { panelId: managed.state.panelId, agentId });
    await controller.stopSession(agentId);
  }

  public scheduleSessions(managed: P): void {
    if (this.sessionPosts.has(managed)) return;
    this.sessionPosts.set(managed, setTimeout(() => { this.sessionPosts.delete(managed); this.postSessions(managed); }, 200));
  }

  /**
   * A conductor chat's session tabs: its numbered Main sessions and their roles (Human 2026-11-08, "지휘자 세션 탭").
   * Posted when the list changes; `force` posts again for a reloaded chat screen.
   */
  public postSessions(managed: P, force = false): void {
    if (!managed.state.projectRoot || !this.host.conductor(managed.state)) return;
    const center = this.host.center();
    const identities = center.sessionIdentities(managed.state.projectRoot, managed.state.panelId);
    // An owner named while a limit held it back is marked on its tab until it runs again.
    const waiting = managed.ownerWaker?.pending();
    const display = center.sessionDisplay(managed.state.projectRoot);
    const sessions = identities.map(session => ({ ...session, visible: display.agentIds.includes(session.agentId), ...(waiting?.has(session.agentId) ? { mentioned: true } : {}) }));
    // "+" adds no session once the plugin refuses another owner (`canAddOwner`, the project's owner limit; Human
    // 2026-11-14, message 32f4b0f5).
    const limit = { count: display.count, full: !display.canAdd };
    // The held `#N` target the composer shows (사용자님 2026-12-05); null is automatic assignment.
    const target = center.sessionTarget(managed.state.projectRoot, managed.state.panelId) ?? null;
    const signature = JSON.stringify([sessions, limit, target]);
    if (!force && managed.sessionsSignature === signature) return;
    managed.sessionsSignature = signature;
    void this.host.post(managed, { type: "chat.sessions", sessions, limit, target });
    center.ownersChanged(managed.state.projectRoot);
  }

  /**
   * The Human resets one owner session's conversation of a conductor chat, the primary one included (Human 2026-11-15,
   * message fcda0521: per owner, not the whole chat). The chat's timeline, waiting messages, numbers and helper work stay;
   * a working owner stops first when the Human chooses so. The timeline keeps reading the owner's earlier conversation.
   */
  private async resetOwnerSession(managed: P, agentId: string): Promise<void> {
    const root = managed.state.projectRoot;
    const conductor = Boolean(root) && this.host.conductor(managed.state);
    const session = conductor
      ? this.host.center().sessionIdentities(root!, managed.state.panelId).find(item => item.agentId === agentId && !item.closed) : undefined;
    if (!conductor || !session && agentId !== managed.state.agentId) throw new Error(localize("sessionTabs.reset.unavailable"));
    await this.host.ensureController(managed);
    const controller = managed.controller;
    if (!controller) throw new Error(localize("sessionTabs.reset.unavailable"));
    const name = session?.number ?? agentId;
    const running = controller.sessionRunning(agentId);
    const confirm = localize(running ? "sessionTabs.reset.stop" : "sessionTabs.reset.confirm");
    const choice = await this.host.confirm(localize("sessionTabs.reset.question", name), localize("sessionTabs.reset.detail"), confirm);
    if (choice !== confirm || managed.disposed || managed.controller !== controller) return;
    const primary = agentId === managed.state.agentId;
    hostLog.info("session.reset.requested", { panelId: managed.state.panelId, agentId, primary, stop: running });
    const failed = (error: unknown) => this.host.post(managed, { type: "host.notice", level: "error",
      text: localize("sessionTabs.reset.failed", name, error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error)) });
    try {
      const previous = await this.host.conversationOf(managed, agentId) ?? (primary ? managed.state.conversationId : undefined);
      if (running) await controller.stopSession(agentId);
      const reset = await controller.resetSession(agentId);
      if (managed.disposed || managed.controller !== controller) return;
      if (reset) {
        const earlier = managed.state.sessionConversations?.[agentId] ?? [];
        const sessionConversations = previous && previous !== reset.conversationId && !earlier.includes(previous)
          ? { ...managed.state.sessionConversations, [agentId]: [...earlier, previous] } : managed.state.sessionConversations;
        const before = managed.state.conversationId;
        managed.state = { ...managed.state, ...(sessionConversations ? { sessionConversations } : {}),
          // The primary session's conversation is the chat's; inputs still waiting move with it.
          ...(primary ? { conversationId: reset.conversationId, contextUsedTokens: undefined, contextWindowTokens: undefined } : {}) };
        if (primary && before) {
          await managed.chatSendPreparation?.catch(() => undefined);
          await this.host.rescope(managed, before, reset.conversationId);
        }
        await this.host.remember(managed.state);
        if (managed.disposed) return;
        if (primary) await this.host.post(managed, { type: "conversation.rebound", agentId, conversationId: reset.conversationId });
      }
      hostLog.info("session.reset", { panelId: managed.state.panelId, agentId, conversationId: reset?.conversationId });
      await this.host.post(managed, { type: "host.notice", level: "info", text: localize("sessionTabs.reset.done", name) });
      this.postSessions(managed, true);
    } catch (error) {
      hostLog.warn("session.reset.failed", { panelId: managed.state.panelId, agentId, error: describeError(error) });
      if (!managed.disposed) await failed(error);
    }
  }

  /**
   * The Human compacts one owner session's conversation now (Human 2026-11-16, message cc65f550), the primary one included.
   * Unlike a reset nothing is asked first: the owner keeps the gist of its conversation and only its context shrinks. A
   * working owner is not compacted and nothing is stopped for it. The outcome is one line in the chat.
   */
  private async compactOwnerSession(managed: P, agentId: string): Promise<void> {
    const root = managed.state.projectRoot;
    const conductor = Boolean(root) && this.host.conductor(managed.state);
    const session = conductor
      ? this.host.center().sessionIdentities(root!, managed.state.panelId).find(item => item.agentId === agentId && !item.closed) : undefined;
    if (!conductor || !session && agentId !== managed.state.agentId) throw new Error(localize("sessionTabs.compact.unavailable"));
    await this.host.ensureController(managed);
    const controller = managed.controller;
    if (!controller) throw new Error(localize("sessionTabs.compact.unavailable"));
    const name = session?.number ?? agentId, primary = agentId === managed.state.agentId;
    const compacting = this.compactions.get(managed) ?? new Set<string>();
    this.compactions.set(managed, compacting);
    if (compacting.has(agentId)) throw new Error(localize("sessionTabs.compact.busy"));
    compacting.add(agentId);
    this.host.center().ownersChanged(root!);
    hostLog.info("session.compact.requested", { panelId: managed.state.panelId, agentId, primary });
    const notice = (level: "info" | "error", text: string) => managed.disposed ? Promise.resolve() : this.host.post(managed, { type: "host.notice", level, text });
    try {
      const result = await controller.compactSession(agentId);
      hostLog.info("session.compact", { panelId: managed.state.panelId, agentId, status: result.status, before: result.before?.usedTokens, after: result.after?.usedTokens });
      if (result.status !== "compacted") {
        const reason = localize(result.status === "busy" ? "sessionTabs.compact.running" : result.status === "unsupported" ? "sessionTabs.compact.unsupported" : "sessionTabs.compact.empty");
        await notice("error", localize("sessionTabs.compact.failed", name, reason));
        return;
      }
      if (primary && result.after && !managed.disposed) {
        managed.state = { ...managed.state, contextUsedTokens: result.after.usedTokens,
          ...(result.after.contextWindowTokens ? { contextWindowTokens: result.after.contextWindowTokens } : {}) };
        await this.host.remember(managed.state);
      }
      await notice("info", result.before && result.after
        ? localize("sessionTabs.compact.doneTokens", name, tokenCount(result.before.usedTokens), tokenCount(result.after.usedTokens))
        : localize("sessionTabs.compact.done", name));
    } catch (error) {
      hostLog.warn("session.compact.failed", { panelId: managed.state.panelId, agentId, error: describeError(error) });
      await notice("error", localize("sessionTabs.compact.failed", name, error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error)));
    } finally {
      compacting.delete(agentId);
      this.host.center().ownersChanged(root!);
      this.host.center().ownerContextChanged(root!);
      if (!managed.disposed) this.postSessions(managed, true);
    }
  }
}

/** A token count as the chat shows it: 950, 6.2k, 180k. */
function tokenCount(value: number): string {
  if (value < 1000) return String(value);
  if (value < 10_000) return `${(value / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${Math.round(value / 1000)}k`;
}
