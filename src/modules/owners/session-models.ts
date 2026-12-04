/**
 * The models of a conductor chat's owner sessions (refactoring unit 30 lane 3, moved from the chat panel manager): the
 * model one owner runs its next queries on and the models of the Expert (work) and Worker (workLight) helpers it starts,
 * chosen in the owner window and kept in the chat's state; the marks the owner window shows of each conductor chat; and a
 * chosen model let go, or kept with a notice, when its provider cannot run it now. The chat manager hands this part its
 * chats, the owner window and the plugin's composer settings (`OwnerModelsPort`).
 */
import { diagnostics } from "../../common/diagnostics";
import { localize } from "../../common/localization";
import type { ConductorOwnerMarks } from "../../protocol/features/conductor";
import { readReasoning, type ChatPanelState, type OwnerHelperRole, type SessionModel } from "../chat-panels/index";
import type { OwnerChatPanel } from "./host";

// The chat manager's log, as before the move: session.model.* and owner.models.* events.
const hostLog = diagnostics("host.chat");

/** The owner window as far as owner models read and refresh it. */
export interface OwnerModelCenter {
  sessionIdentities(root: string, chatId: string): readonly { readonly agentId: string; readonly number?: string }[];
  sessionIdentity(root: string, chatId: string, agentId: string): { readonly number?: string } | undefined;
  /** The model a session last started a run with, from the flow records. */
  sessionModel(root: string, chatId: string, agentId: string): { readonly model?: string; readonly reasoningEffort?: string } | undefined;
  ownersChanged(root: string): void;
}

export interface OwnerModelsPort<P extends OwnerChatPanel & { state: ChatPanelState }> {
  panels(): Iterable<P>;
  savedAgents(): ChatPanelState[];
  binding(state: ChatPanelState): ChatPanelState;
  removed(state: ChatPanelState): boolean;
  conductor(state: ChatPanelState): boolean;
  remember(state: ChatPanelState): Promise<void>;
  /** A notice in the chat (the protocol's `host.notice`). */
  post(panel: P, message: { readonly type: "host.notice"; readonly level: "info" | "warning"; readonly text: string }): Promise<void>;
  center(): OwnerModelCenter;
  /** The owners' reservations last shown in the chat and the owners being compacted now. */
  reservations(panel: P): readonly { readonly owner: string; readonly dueAt: string; readonly note: string; readonly importance?: string }[];
  compacting(panel: P): readonly string[];
  /** The detected providers' models; undefined when none were read. */
  providerModels(): Promise<readonly string[] | undefined>;
  providerOf(model: string): string | undefined;
  detected(provider: string): boolean;
  exhausted(root: string | undefined): ReadonlySet<string>;
  /** Saves one session's models in the plugin's composer settings. */
  push(root: string | undefined, key: string, value: Record<string, unknown>): void;
}

export class OwnerModels<P extends OwnerChatPanel & { state: ChatPanelState }> {
  /** The detected providers' models for the owner window's model menu (Human 2026-11-18, messages fa92db87 and f5f79959). */
  private options?: readonly string[];
  private loading?: Promise<void>;
  /** Owners already told that their model cannot run now, by chat: "agentId model reason". */
  private readonly notices = new WeakMap<P, Set<string>>();

  public constructor(private readonly host: OwnerModelsPort<P>) {}

  /** The chat's own Development and Fix helper models, shown on an owner that chose none (Human 2026-11-19, message 35750b1b). */
  private helperDefaults(state: ChatPanelState): Pick<ConductorOwnerMarks, "helperDefaults"> {
    const defaults: Partial<Record<"work" | "workLight", { model: string; reasoningEffort?: string }>> = {};
    for (const role of ["work", "workLight"] as const) {
      const setting = state.agentModels?.[role];
      if (setting?.model) defaults[role] = { model: setting.model, ...(setting.reasoningEffort ? { reasoningEffort: setting.reasoningEffort } : {}) };
    }
    return Object.keys(defaults).length ? { helperDefaults: defaults } : {};
  }

  /**
   * What the work tab's owner window shows of each conductor chat beyond its flow records (Human 2026-11-15: the chat's
   * session tabs moved there): the primary session, which cannot be closed, and for an open chat the owners another owner
   * called and the owners' pending reservations.
   */
  public ownerMarks(root: string): ConductorOwnerMarks[] {
    const marks = new Map<string, ConductorOwnerMarks>();
    for (const state of this.host.savedAgents().map(saved => this.host.binding(saved))) {
      if (state.projectRoot !== root || !state.agentId || !this.host.conductor(state) || this.host.removed(state)) continue;
      marks.set(state.panelId, { chatId: state.panelId, primaryAgentId: state.agentId, mentioned: [], reservations: [],
        ...(state.sessionModels ? { sessionModels: state.sessionModels } : {}), ...this.helperDefaults(state) });
    }
    for (const managed of this.host.panels()) {
      const state = managed.state;
      if (managed.disposed || state.projectRoot !== root || !state.agentId || !this.host.conductor(state)) continue;
      const compacting = [...this.host.compacting(managed)];
      marks.set(state.panelId, { chatId: state.panelId, primaryAgentId: state.agentId, mentioned: [...(managed.ownerWaker?.pending() ?? [])],
        reservations: this.host.reservations(managed).map(item => ({ owner: item.owner, dueAt: item.dueAt, note: item.note, ...(item.importance ? { importance: item.importance } : {}) })),
        ...(compacting.length ? { compacting } : {}), ...(state.sessionModels ? { sessionModels: state.sessionModels } : {}), ...this.helperDefaults(state) });
    }
    // The owner window's model menu offers the detected providers' models; they are read once and then reused.
    const models = this.options;
    if (!models) this.loadOptions(root);
    return [...marks.values()].map(mark => models?.length ? { ...mark, models } : mark);
  }

  private loadOptions(root: string): void {
    if (this.loading) return;
    this.loading = this.host.providerModels().then(models => {
      this.options = models ?? [];
      if (models?.length) this.host.center().ownersChanged(root);
    }, error => {
      this.loading = undefined;
      hostLog.warn("owner.models.failed", { error: String(error) });
    });
  }

  /**
   * The model one owner session runs its next queries on (Human 2026-11-18, messages fa92db87 and f5f79959; first decided
   * 2026-11-09, message 9cc70399), or the model of the Expert (work) or Worker (workLight) helpers that owner starts (Human
   * 2026-11-18, message 85bae0d8). Only that owner changes; a turn already running keeps its settings. Without a model the
   * part keeps the model it last ran with (the owner) or the chat's delegated settings (a helper) again. The choice is kept in the
   * chat's state, so it survives reopening the chat, a restart and closing and reopening the owner.
   */
  public async setOwnerModel(managed: P, agentId: string, role: "owner" | OwnerHelperRole, model: string | undefined,
    reasoningEffort: ChatPanelState["reasoning"]): Promise<void> {
    const root = managed.state.projectRoot;
    const known = agentId === managed.state.agentId
      || Boolean(root && this.host.center().sessionIdentities(root, managed.state.panelId).some(item => item.agentId === agentId));
    if (!known) throw new Error(localize("work.owner.model.unavailable"));
    const offered = this.options;
    if (model && offered?.length && !offered.includes(model)) throw new Error(localize("work.owner.model.unavailable"));
    const chosen = model ? { model, ...(reasoningEffort ? { reasoningEffort } : {}) } : undefined;
    const previous = managed.state.sessionModels?.[agentId];
    await this.store(managed, agentId, role, chosen);
    hostLog.info("session.model", { panelId: managed.state.panelId, agentId, role, model: model ?? null, reasoningEffort: reasoningEffort ?? null,
      previous: (role === "owner" ? previous?.model : previous?.helpers?.[role]?.model) ?? null });
  }

  /** Replaces one part of an owner's models (undefined: back to the default) and keeps the chat's state. */
  private async store(managed: P, agentId: string, role: "owner" | OwnerHelperRole,
    chosen: { readonly model: string; readonly reasoningEffort?: ChatPanelState["reasoning"] } | undefined): Promise<void> {
    const { [agentId]: current, ...others } = managed.state.sessionModels ?? {};
    let next: SessionModel;
    if (role === "owner") {
      next = { ...(current?.helpers ? { helpers: current.helpers } : {}), ...chosen };
    } else {
      const { [role]: _replaced, ...helpers } = current?.helpers ?? {};
      const kept = chosen ? { ...helpers, [role]: chosen } : helpers;
      next = { ...(current?.model ? { model: current.model } : {}), ...(current?.reasoningEffort ? { reasoningEffort: current.reasoningEffort } : {}),
        ...(Object.keys(kept).length ? { helpers: kept } : {}) };
    }
    const sessionModels = next.model || next.helpers ? { ...others, [agentId]: next } : others;
    managed.state = { ...managed.state, sessionModels: Object.keys(sessionModels).length ? sessionModels : undefined };
    await this.host.remember(managed.state);
    const root = managed.state.projectRoot;
    this.host.push(root, `sessions.${agentId}`, { sessions: { [agentId]: next.model || next.helpers ? next : null } });
    if (root) this.host.center().ownersChanged(root);
  }

  /**
   * The owner's own models for the run starting now. A model whose provider can no longer run it (its usage limit ran out
   * or the provider is no longer detected) is let go: that part follows its default again and the chat says so once, as
   * the provider switch does (Human 2026-11-18, message f5f79959).
   */
  public ownerSessionModel(managed: P, agentId: string): SessionModel | undefined {
    const chosen = managed.state.sessionModels?.[agentId];
    const conductor = this.host.conductor(managed.state);
    let usable: SessionModel = chosen ?? {};
    for (const role of ["owner", "work", "workLight"] as const) {
      const model = role === "owner" ? usable.model : usable.helpers?.[role]?.model;
      const reason = model ? this.ownerModelUnusable(model, managed.state.projectRoot) : undefined;
      if (!reason) continue;
      // A conductor chat's owner never moves to another model by itself (Human 2026-11-30): it keeps the model and says so.
      if (role === "owner" && conductor) { void this.noticeUnusable(managed, agentId, model!, reason); continue; }
      void this.resetOwnerModel(managed, agentId, role, reason);
      if (role === "owner") { const { model: _model, reasoningEffort: _effort, ...rest } = usable; usable = rest; }
      else { const { [role]: _dropped, ...helpers } = usable.helpers ?? {}; usable = { ...usable, helpers }; }
    }
    usable = this.withRecorded(managed, agentId, usable);
    return usable.model || Object.keys(usable.helpers ?? {}).length ? usable : undefined;
  }

  /** Why a provider cannot run this model now (not detected, or its usage limit ran out); undefined when it can. */
  public ownerModelUnusable(model: string, root: string | undefined): string | undefined {
    const provider = this.host.providerOf(model);
    if (!provider || !this.host.detected(provider)) return "undetected";
    return this.host.exhausted(root).has(provider) ? "exhausted" : undefined;
  }

  /**
   * A conductor chat's composer chooses the Conductor only (Human 2026-11-30: "지휘자만 선택하게 바꾸고 세션의 모델은 다르게
   * 설정이 되야"). An owner session without its own model keeps the model it last ran with, as its header shows, so a
   * message, a mention, a follow-up or a restored chat never moves it to the composer's model or provider. A session with
   * no recorded run yet starts on the composer's model. A recorded model whose provider cannot run now is kept as well
   * (Human 2026-11-30: no move to another model without the Human's change), and the chat says so once.
   */
  private withRecorded(managed: P, agentId: string, chosen: SessionModel): SessionModel {
    const root = managed.state.projectRoot;
    if (chosen.model || !root || !this.host.conductor(managed.state)) return chosen;
    const recorded = this.host.center().sessionModel(root, managed.state.panelId, agentId);
    if (!recorded?.model) return chosen;
    const reason = this.ownerModelUnusable(recorded.model, managed.state.projectRoot);
    if (reason) void this.noticeUnusable(managed, agentId, recorded.model, reason);
    const reasoningEffort = readReasoning(recorded.reasoningEffort);
    return { ...chosen, model: recorded.model, ...(reasoningEffort ? { reasoningEffort } : {}) };
  }

  /**
   * An owner whose model cannot run now keeps it: the chat says once that it stays and how to change it, instead of
   * moving the owner to another model (Human 2026-11-30). Told again only when the model or the reason changes.
   */
  private async noticeUnusable(managed: P, agentId: string, model: string, reason: string): Promise<void> {
    const told = this.notices.get(managed) ?? new Set<string>();
    this.notices.set(managed, told);
    const key = [agentId, model, reason].join(" ");
    if (told.has(key)) return;
    for (const value of [...told]) if (value.startsWith(agentId + " ")) told.delete(value);
    told.add(key);
    hostLog.info("session.model.unusable.kept", { panelId: managed.state.panelId, agentId, model, reason });
    const root = managed.state.projectRoot;
    const name = (root ? this.host.center().sessionIdentity(root, managed.state.panelId, agentId)?.number : undefined) ?? agentId;
    await this.host.post(managed, { type: "host.notice", level: "warning", text: localize("work.owner.model.unusable", name, model) });
  }

  public async resetOwnerModel(managed: P, agentId: string, role: "owner" | OwnerHelperRole, reason: string): Promise<void> {
    const current = managed.state.sessionModels?.[agentId];
    const model = role === "owner" ? current?.model : current?.helpers?.[role]?.model;
    if (!model) return;
    await this.store(managed, agentId, role, undefined);
    hostLog.info("session.model.reset", { panelId: managed.state.panelId, agentId, role, model, reason });
    const root = managed.state.projectRoot;
    const name = (root ? this.host.center().sessionIdentity(root, managed.state.panelId, agentId)?.number : undefined) ?? agentId;
    const text = role === "owner" ? localize("work.owner.model.reset", name, model)
      : localize("work.owner.helperModel.reset", name, localize("work.owner.helper." + role), model);
    await this.host.post(managed, { type: "host.notice", level: "info", text });
  }
}
