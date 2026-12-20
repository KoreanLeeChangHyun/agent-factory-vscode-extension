/**
 * The project's conductor chat as this window shows it (refactoring unit 30 lane 3, moved from the chat panel manager):
 * ON and OFF, the one designated chat opened or reopened under its own identity, the chat list entry restored, a tab that
 * already holds the conductor's session switched once it is idle, demoted conductors shown as soloists, the fixed name and
 * the flow records' role. Which chat is the conductor is the plugin's (unit E8, K15, `ConductorDesignations`); the chat
 * manager hands this part its panels, its chat list and the editor operations (`ConductorChatsPort`).
 */
import { describeError, diagnostics } from "../../common/diagnostics";
import { localize } from "../../common/localization";
import type { ChatPanelState } from "../chat-panels/index";
import { CONDUCTOR_CHAT_TITLE, DEMOTED_CONDUCTOR_TITLE, chooseConductorChat, conductorRenameRefusal, recordedConductors, type ConductorFlow, type DemotedConductor } from "./designation";

/** A chat's flow record as far as the conductor reads it (modules/chat ConversationFlow). */
export type ConductorFlowRecord = ConductorFlow & { readonly title: string };
import { ConductorDesignations, type DesignationHost } from "./shown-designation";

// The chat manager's log, as before the move: conductor.* events.
const hostLog = diagnostics("host.chat");

/** One chat as far as the conductor needs it (the chat manager's panel). */
export interface ConductorChatPanel {
  state: ChatPanelState;
  readonly disposed?: boolean;
  tabRole?: "conductor" | "performer";
  readonly controller?: { readonly queueLength: number };
}

/** The role a chat's flow record carries. */
export type FlowSessionRole = "conductor" | "soloist" | "performer";

export interface ConductorChatsPort<P extends ConductorChatPanel> {
  /** The chat bound to this panel ID, disposed or not. */
  panel(id: string): P | undefined;
  panels(): Iterable<P>;
  savedAgents(): ChatPanelState[];
  /** Whether the Human deleted the chat (by panel ID), and every deleted ID. */
  deleted(id: string): boolean;
  deletedIds(): readonly string[];
  removed(state: ChatPanelState): boolean;
  /** The chat's project binding restored. */
  binding(state: ChatPanelState): ChatPanelState;
  sameProject(left: ChatPanelState, right: ChatPanelState): boolean;
  workspaceRoot(): string | undefined;
  remember(state: ChatPanelState): Promise<void>;
  open(state: ChatPanelState, background?: boolean): Promise<void>;
  /** Opens the project's conductor: the recorded one, or a new chat designated as it. */
  openConductor(projectRoot: string): Promise<void>;
  /** A new chat's state with the default composer settings. */
  draft(): ChatPanelState;
  /** Closes the restored editor tabs of a saved chat. */
  closeRestoredTabs(state: ChatPanelState): Promise<void>;
  close(panel: P): void;
  reveal(panel: P): void;
  retitle(panel: P, title: string): void;
  /** Reloads the chat's screen in the given role. */
  render(panel: P, role: "conductor" | "performer"): Promise<void>;
  /** Work in flight that closing the tab now would interrupt. */
  busy(panel: P): boolean;
  loading(panel: P): boolean;
  setTabRole(panel: P, role: "conductor" | "performer"): void;
  /** The plugin's designation commands of the project and the window's kept workspace state. */
  designation: Pick<DesignationHost, "command" | "kept">;
  /** The model the runtime lists for a Main session of the project, if any. */
  sessionModel(projectRoot: string, agentId: string): Promise<string | undefined>;
  /** Whether the runtime lists the Main session: false only when it answered without it, undefined when it could not answer. */
  sessionExists(projectRoot: string, agentId: string): Promise<boolean | undefined>;
  /** The owner window's flow records of the project. */
  flows(projectRoot: string): readonly ConductorFlowRecord[];
  /** Shows demoted conductors in the owner window; answers the chats whose records changed. */
  showDemoted(projectRoot: string, chatIds: readonly string[], title: (chat: ConductorFlowRecord) => string): Promise<readonly string[]>;
  /** Renames the chat in an open owner window. */
  renameFlow(projectRoot: string, chatId: string, title: string, role: FlowSessionRole | undefined): void;
  active(): P | undefined;
  /** Whether the chat's tab is the active editor. */
  isActive(panel: P): boolean;
  setContext(key: string, value: boolean): void;
  inform(text: string): Promise<unknown>;
  /** The chat list changed. */
  changed(): void;
  /** The Human opened or toggled something; startup opens nothing else. */
  started(): void;
  disposed(): boolean;
}

export class ConductorChats<P extends ConductorChatPanel> {
  /** Serialize ON/OFF transitions, including repeated clicks while opening. */
  private changes: Promise<void> = Promise.resolve();
  private readonly repairRetries = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly switches = new Map<string, ReturnType<typeof setTimeout>>();
  /** The project's conductor as the plugin records it (unit E8, K15); this window only shows it. */
  public readonly designations: ConductorDesignations;

  public constructor(private readonly host: ConductorChatsPort<P>) {
    this.designations = new ConductorDesignations({
      command: root => host.designation.command(root),
      flows: root => host.flows(root),
      kept: () => host.designation.kept(),
      agentOf: chatId => [...host.panels()].find(panel => !panel.disposed && panel.state.panelId === chatId)?.state.agentId
        ?? host.savedAgents().find(entry => entry.panelId === chatId)?.agentId,
      listed: chatId => !host.deleted(chatId) && (Boolean(host.panel(chatId) && !host.panel(chatId)!.disposed) || host.savedAgents().some(entry => entry.panelId === chatId)),
      removed: chatId => host.deleted(chatId),
      deleted: () => host.deletedIds(),
      demote: (root, _kept, demoted) => this.demote(root, demoted)
    });
  }

  public dispose(): void {
    for (const timer of [...this.repairRetries.values(), ...this.switches.values()]) clearTimeout(timer);
  }

  /** The project's designated conductor chat (the plugin's record, unit E8) while it still exists (live, or saved and not deleted). */
  public panelId(projectRoot: string | undefined): string | undefined {
    if (!projectRoot) return undefined;
    const id = this.designations.chatId(projectRoot);
    if (typeof id !== "string" || this.host.deleted(id)) return undefined;
    const live = this.host.panel(id);
    return (live && !live.disposed) || this.host.savedAgents().some(entry => entry.panelId === id) ? id : undefined;
  }

  /** Whether this Main chat is its project's conductor chat, whose name is fixed. */
  public isConductorChat(state: ChatPanelState): boolean {
    if ((state.role ?? "main") !== "main") return false;
    const root = this.host.binding(state).projectRoot ?? this.host.workspaceRoot();
    return Boolean(root) && this.panelId(root) === state.panelId;
  }

  /** ON or OFF as the plugin records it; existing projects retain their designated conductor; new projects start OFF. */
  public enabled(projectRoot = this.host.workspaceRoot()): boolean {
    if (!projectRoot) return false;
    return this.designations.enabled(projectRoot) ?? Boolean(this.panelId(projectRoot));
  }

  public setEnabled(enabled?: boolean, projectRoot = this.host.workspaceRoot()): Promise<void> {
    if (!projectRoot) return Promise.resolve();
    const change = this.changes.then(async () => {
      this.host.started();
      await this.designations.read(projectRoot);
      const was = this.enabled(projectRoot);
      const next = enabled ?? !was;
      try {
        if (next) {
          await this.host.openConductor(projectRoot);
        } else {
          const id = this.panelId(projectRoot);
          await this.designations.off(projectRoot);
          if (this.designations.waiting(projectRoot)) this.scheduleRepair(projectRoot);
          const saved = this.host.savedAgents().find(entry => entry.panelId === id);
          if (saved) await this.host.closeRestoredTabs(saved);
          const live = id ? this.host.panel(id) : undefined;
          if (live) this.host.close(live);
        }
      } catch (error) {
        // An ON whose chat could not open is recorded as OFF again, so a later ON retries.
        if (next && !was) await this.designations.off(projectRoot).catch(() => undefined);
        throw error;
      } finally {
        this.updateContext();
        this.host.changed();
      }
    });
    this.changes = change.catch(() => undefined);
    return change;
  }

  /**
   * The one place a chat becomes its project's conductor (Human 2026-11-25, message d5ca4c00: "두번쨰 지휘자라는 개념은
   * 없음 무조건 기존 지휘자가 열려야함"). The plugin decides (`conductor-on`, unit E8): the recorded conductor, else the
   * earliest conductor chat of the owner window's flow records, else the chat asked for, which is a saved chat with the
   * conductor's name when the project never had a designation, else `draftPanelId`. Opening a soloist never promotes it.
   */
  public async ensure(projectRoot: string, draftPanelId: string): Promise<string | undefined> {
    await this.designations.read(projectRoot);
    const named = this.designations.chatId(projectRoot) ? undefined
      : chooseConductorChat(this.host.savedAgents().filter(entry => !this.host.removed(entry)), projectRoot)?.panelId;
    const id = await this.designations.on(projectRoot, named ?? draftPanelId);
    if (this.designations.waiting(projectRoot)) this.scheduleRepair(projectRoot);
    if (id && id !== draftPanelId) await this.list(projectRoot, id);
    if (id) hostLog.info("conductor.designated", { projectRoot, panelId: id });
    return id;
  }

  /**
   * The conductor chat back in the chat list. The chat list lives in workspace state, which VS Code starts empty when it
   * opens the folder under a new workspace identity (observed 2026-11-21: storage c7d29076 → d4a36228); the plugin's
   * record and the flow records outlast it, so the designated chat is listed again with its session.
   */
  private async list(projectRoot: string, chatId: string): Promise<void> {
    const live = this.host.panel(chatId);
    if ((live && !live.disposed) || this.host.savedAgents().some(entry => entry.panelId === chatId) || this.host.deleted(chatId)) return;
    const agentId = await this.recordedSession(projectRoot, chatId);
    const model = agentId ? await this.host.sessionModel(projectRoot, agentId) : undefined;
    await this.host.remember({ panelId: chatId, title: CONDUCTOR_CHAT_TITLE, role: "main", projectRoot, ...(agentId ? { agentId } : {}),
      ...(model ? { model } : {}) } as ChatPanelState);
    hostLog.info("conductor.listRestored", { projectRoot, panelId: chatId, agentId });
  }

  /**
   * The session a chat missing from the chat list reopens with: the designation's, else its flow record's first session.
   * A session the runtime answers it no longer has is not attached again (사용자님 2026-12-06, b74a0a48: the deleted
   * conductor session came back with the restored list entry and failed on every open); the chat then reopens before its
   * first session. When the runtime cannot answer, the recorded session is kept and the chat's own start checks it.
   */
  private async recordedSession(projectRoot: string, chatId: string): Promise<string | undefined> {
    const designated = this.designations.chatId(projectRoot) === chatId ? this.designations.agentId(projectRoot) : undefined;
    const agentId = designated ?? recordedConductors(this.host.flows(projectRoot).filter(flow => flow.chatId === chatId), () => true)[0]?.agentId;
    if (!agentId || await this.host.sessionExists(projectRoot, agentId).catch(() => undefined) !== false) return agentId;
    hostLog.info("conductor.session.missing", { projectRoot, panelId: chatId, agentId });
    return undefined;
  }

  /** Repeats the repair until the runtime answers, so a demotion deferred while it was unreachable is not left undone. */
  private scheduleRepair(projectRoot: string, delay = 5_000): void {
    if (this.host.disposed() || this.repairRetries.has(projectRoot)) return;
    const timer = setTimeout(() => {
      this.repairRetries.delete(projectRoot);
      void this.repair(projectRoot, Math.min(delay * 2, 60_000))
        .catch(error => hostLog.warn("conductor.repair.failed", { projectRoot, error: describeError(error) }));
    }, delay);
    (timer as { unref?: () => void }).unref?.(); // A retry never keeps the host process alive by itself.
    this.repairRetries.set(projectRoot, timer);
  }

  /**
   * The conductor's own chat, opened. A tab that already shows the conductor's session under another panel ID (opened
   * from the chat list after the list was rebuilt) is that conductor, not a second one: it closes and the conductor's
   * chat opens on the same session; while it is still working, it stays in front and the switch follows when it is idle.
   */
  public async openDesignated(projectRoot: string, id: string, background = false): Promise<void> {
    const live = this.host.panel(id);
    if (live && !live.disposed) {
      hostLog.info("conductor.reused", { panelId: id });
      await this.present(live);
      if (!background) this.host.reveal(live);
      return;
    }
    const saved = this.host.savedAgents().find(entry => entry.panelId === id);
    const agentId = saved?.agentId ?? await this.recordedSession(projectRoot, id);
    const alias = agentId ? [...this.host.panels()].find(panel => !panel.disposed && panel.state.panelId !== id && (panel.state.role ?? "main") === "main"
      && panel.state.agentId === agentId && this.host.sameProject(panel.state, { projectRoot } as ChatPanelState)) : undefined;
    if (alias) {
      if (this.host.busy(alias)) {
        hostLog.info("conductor.switch.deferred", { panelId: id, alias: alias.state.panelId });
        if (!background) this.host.reveal(alias);
        this.switchWhenIdle(projectRoot, id, alias);
        return;
      }
      hostLog.info("conductor.aliasClosed", { panelId: id, alias: alias.state.panelId, agentId });
      this.host.close(alias);
    }
    // Only the designation is left: the chat reopens under its own identity, with its session when one is recorded.
    const target = saved ?? { ...this.host.draft(), panelId: id, role: "main" as const, projectRoot, title: CONDUCTOR_CHAT_TITLE,
      ...(agentId ? { agentId } : {}) };
    if (!saved) await this.host.remember(target);
    hostLog.info("conductor.reopened", { panelId: id });
    await this.host.open(target, background);
  }

  /** Finishes a deferred switch once the tab holding the conductor's session has no work in flight. */
  private switchWhenIdle(projectRoot: string, id: string, alias: P): void {
    const key = JSON.stringify([projectRoot, id]);
    if (this.switches.has(key)) return;
    this.switches.set(key, setTimeout(() => {
      this.switches.delete(key);
      if (this.host.disposed() || alias.disposed && this.host.panel(id)) return;
      if (!alias.disposed && this.host.busy(alias)) { this.switchWhenIdle(projectRoot, id, alias); return; }
      const change = this.changes.then(async () => {
        if (this.host.disposed() || !this.enabled(projectRoot) || this.panelId(projectRoot) !== id) return;
        await this.openDesignated(projectRoot, id, !this.host.isActive(alias));
        this.updateContext();
        this.host.changed();
      });
      this.changes = change.catch(error => hostLog.warn("conductor.switch.failed", { projectRoot, error: describeError(error) }));
    }, 1_000));
  }

  /** A live chat that just became the conductor shows the conductor's name and screen. */
  private async present(managed: P): Promise<void> {
    if (managed.tabRole === "conductor" && managed.state.title === CONDUCTOR_CHAT_TITLE) return;
    managed.state = { ...managed.state, title: CONDUCTOR_CHAT_TITLE };
    this.host.retitle(managed, CONDUCTOR_CHAT_TITLE);
    this.host.setTabRole(managed, "conductor");
    await this.host.remember(managed.state);
    this.renameFlowChat(managed.state);
    if (!this.host.busy(managed)) await this.host.render(managed, "conductor");
  }

  /**
   * The chats the plugin demoted are shown as soloists named DEMOTED_CONDUCTOR_TITLE (Human 2026-11-25, messages 14073c41
   * and 75d2077c): their flow records, chat list entries and open tabs. Nothing is deleted; showing them again changes nothing.
   */
  private async demote(projectRoot: string, demoted: readonly DemotedConductor[]): Promise<void> {
    const ids = demoted.map(item => item.chatId);
    const changed = await this.host.showDemoted(projectRoot, ids,
      chat => chat.title === CONDUCTOR_CHAT_TITLE ? DEMOTED_CONDUCTOR_TITLE : chat.title);
    for (const id of ids) {
      const managed = this.host.panel(id);
      if (managed && !managed.disposed) {
        if (!changed.includes(id) && managed.tabRole !== "conductor" && managed.state.title !== CONDUCTOR_CHAT_TITLE) continue;
        hostLog.info("conductor.demoted", { projectRoot, panelId: id });
        if (managed.state.title === CONDUCTOR_CHAT_TITLE) {
          managed.state = { ...managed.state, title: DEMOTED_CONDUCTOR_TITLE };
          this.host.retitle(managed, DEMOTED_CONDUCTOR_TITLE);
        }
        this.host.setTabRole(managed, "performer");
        await this.host.remember(managed.state);
        // An idle chat reloads as a soloist now; a busy one keeps its screen until its next reload.
        if (!this.host.loading(managed) && !managed.controller?.queueLength) await this.host.render(managed, "performer");
        continue;
      }
      const saved = this.host.savedAgents().find(entry => entry.panelId === id && entry.title === CONDUCTOR_CHAT_TITLE);
      if (saved) await this.host.remember({ ...saved, title: DEMOTED_CONDUCTOR_TITLE });
    }
  }

  /**
   * Startup repair of the one-conductor rule for the workspace's project (`conductor-recover`, unit E8), which also
   * records an ON or OFF asked while the runtime could not be reached. When it moves the designation away from an open
   * conductor chat, the kept conductor opens beside it in the background.
   */
  public repair(projectRoot = this.host.workspaceRoot(), retry = 5_000): Promise<void> {
    if (!projectRoot) return Promise.resolve();
    const change = this.changes.then(async () => {
      const before = this.panelId(projectRoot);
      const { chatId: kept, reachable } = await this.designations.repair(projectRoot);
      // Retried while something waits for the plugin: an ON or OFF asked meanwhile, or recorded conductor chats to check.
      if (!reachable && (this.designations.waiting(projectRoot) || this.host.flows(projectRoot).some(flow => flow.sessionRole === "conductor"))) this.scheduleRepair(projectRoot, retry);
      if (!reachable) return;
      if (kept) await this.list(projectRoot, kept);
      const keptLive = kept ? this.host.panel(kept) : undefined;
      if (keptLive && !keptLive.disposed) await this.present(keptLive);
      if (!kept || kept === before) return;
      this.updateContext();
      this.host.changed();
      const replaced = before ? this.host.panel(before) : undefined;
      const saved = this.host.savedAgents().find(entry => entry.panelId === kept);
      if (replaced && !replaced.disposed && saved && this.enabled(projectRoot)) await this.host.open(saved, true);
    });
    this.changes = change.catch(() => undefined);
    return change;
  }

  /** Tab menus hide Rename while the active tab is a conductor chat. */
  public updateContext(): void {
    const active = this.host.active();
    this.host.setContext("agentFactory.conductorChatActive", Boolean(active && this.isConductorChat(active.state)));
    this.host.setContext("agentFactory.conductorEnabled", this.enabled());
  }

  /** The renamed chat's name on the flow screen as well. */
  public renameFlowChat(state: ChatPanelState): void {
    state = this.host.binding(state);
    if (state.projectRoot) this.host.renameFlow(state.projectRoot, state.panelId, state.title, this.recordedFlowRole(state));
  }

  /**
   * The role written to the chat's flow record. A record that says conductor keeps saying it while the chat is not the
   * designated conductor (a tab restored after the designation was lost): only an explicit demotion changes it, or the
   * project's conductor record would be lost and a second conductor created.
   */
  public recordedFlowRole(state: ChatPanelState): FlowSessionRole | undefined {
    const role = this.flowSessionRole(state);
    if (role === "conductor" || !state.projectRoot) return role;
    return this.host.flows(state.projectRoot).some(flow => flow.chatId === state.panelId && flow.sessionRole === "conductor") ? undefined : role;
  }

  public flowSessionRole(state: ChatPanelState): FlowSessionRole {
    // A Work/Verification agent's chat was recorded without a role and drawn as a conductor row (observed 2026-11-02).
    return (state.role ?? "main") === "main" ? this.isConductorChat(state) ? "conductor" : "soloist" : "performer";
  }

  /** Refuses renaming the conductor chat, or giving another chat its name; true when refused. */
  public async refuseRename(state: ChatPanelState, title: string): Promise<boolean> {
    const refusal = conductorRenameRefusal(this.isConductorChat(state), title);
    if (!refusal) return false;
    await this.host.inform(localize(refusal === "fixed" ? "conductor.rename.fixed" : "conductor.rename.reserved", CONDUCTOR_CHAT_TITLE));
    return true;
  }

  /** A chat's name and title: the conductor's name is fixed, and a demoted conductor's restored tab drops it. */
  public fixedTitle(state: ChatPanelState): ChatPanelState {
    const conductor = this.isConductorChat(state);
    if (conductor && state.title !== CONDUCTOR_CHAT_TITLE) {
      hostLog.info("conductor.title.fixed", { panelId: state.panelId });
      return { ...state, title: CONDUCTOR_CHAT_TITLE };
    }
    if (!conductor && state.title === CONDUCTOR_CHAT_TITLE && state.projectRoot && (state.role ?? "main") === "main" &&
      this.host.flows(state.projectRoot).some(chat => chat.chatId === state.panelId && chat.title === DEMOTED_CONDUCTOR_TITLE)) {
      // A demoted conductor's restored tab still carries the conductor's name.
      return { ...state, title: DEMOTED_CONDUCTOR_TITLE };
    }
    return state;
  }
}
