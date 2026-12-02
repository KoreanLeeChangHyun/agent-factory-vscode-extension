/**
 * The host side of the composer settings (refactoring unit E5): reads the plugin's settings and switch state per project
 * and sends it what only the host observes. Provider CLIs stay the host's (decision Q4), so the host reports the models
 * its providers offer and the Codex and Antigravity account windows with `settings.py set`; the plugin derives the
 * switch from them. Each project takes this extension's former settings once (`settings.py import`); later changes of
 * role defaults, conversation models and Work isolation go through `set`, so the plugin's values follow the screen.
 */
import { localize } from "../../common/localization";
import type { AgentModels, AgentModelSetting } from "../../common/types/agent-models";
import { PluginSettings, type AccountWindows, type ExtensionSettingsPayload, type PluginSettingsView, type ProviderSwitch, type SettingsCommand,
  type SettingsPatch, type SwitchState } from "./plugin-settings";
import { NO_SWITCH, quotaHandoffModel, switchedRoles, withSimulated } from "./switch-view";

/** How long a project's switch state is reused before `settings.py show` is read again; every push clears it. */
export const VIEW_TTL_MS = 30_000;

/** How long the host's observed model catalog is reused before its providers are read again. */
const CATALOG_TTL_MS = 60_000;

/** The models the host's providers offer (provider CLIs stay the host's, decision Q4). */
export interface ObservedCatalog {
  readonly checkedAt?: string;
  readonly availability?: string;
  readonly candidates: readonly { readonly id: string; readonly provider?: string }[];
}

/** The role defaults of the project's default set: each role's setting and the per-model Fast choices. */
export type RoleDefaults = Readonly<Record<string, unknown>> & { readonly fastByRoleModel?: unknown; readonly fastByModel?: unknown };

export interface ComposerSettingsPorts {
  /** `settings.py` bound to a project; undefined when the project has no connected runtime. */
  command(projectRoot: string | undefined): Promise<SettingsCommand | undefined>;
  /** The models the host's providers offer now. */
  catalog(): Promise<ObservedCatalog | undefined>;
  /** This extension's former settings for a project's one import (unit P11 fields); old keys stay. */
  former(projectRoot: string | undefined): Omit<ExtensionSettingsPayload, "modelCatalog">;
  log?(event: string, fields: Record<string, unknown>): void;
  now?(): number;
}

/** A send's models after the switch, and the switches it took. */
export interface SwitchedSend {
  readonly model?: string;
  readonly reasoningEffort?: AgentModelSetting["reasoningEffort"];
  readonly fast?: boolean;
  readonly agentModels: AgentModels;
  readonly switches: readonly ProviderSwitch[];
}

/** What a quota-stopped task needs from its runtime: the stopped session's provider and the handoff. */
export interface QuotaHandoffRuntime {
  sessionProvider(agentId: string): Promise<string | undefined>;
  handoffWorker(agentId: string, loopId: string, toModel: string, reason: string, reference: string, trigger: "quota"): Promise<unknown>;
}

const AUTHORIZATION = "Human decision 2026-10-18, message 73404444: switch providers automatically when quota runs out";

/** The chat's notice when the switch changed: which provider ran out and what each role uses now, or that quota is back. */
export function switchNotice(previous: string | undefined, switches: readonly ProviderSwitch[]): { readonly signature: string; readonly text: string } | undefined {
  const signature = JSON.stringify(switches.map(item => [item.role, item.to]));
  if ((previous ?? "[]") === signature) return undefined;
  return { signature, text: switches.length
    ? localize("provider.switched", [...new Set(switches.map(item => item.provider))].join(", "),
      switches.map(item => `${localize("ui.role." + item.role)} ${item.from} → ${item.to}`).join(", "))
    : localize("provider.switch.restored") };
}

interface CachedView { readonly at: number; readonly view: Promise<PluginSettingsView | undefined> }

export class ComposerSettings {
  private readonly views = new Map<string, CachedView>();
  private readonly imported = new Map<string, Promise<void>>();
  /** What was last sent per project and section, so an unchanged value is not sent again. */
  private readonly sent = new Map<string, string>();
  /** Providers a development test marks as used up, without spending quota or changing the plugin's records. */
  private readonly simulated = new Set<string>();
  private readonly last = new Map<string, SwitchState>();
  private readFallback?: Readonly<Record<string, string>>;
  private observed?: { readonly at: number; readonly catalog: Promise<ObservedCatalog | undefined> };

  public constructor(private readonly ports: ComposerSettingsPorts) {}

  private now(): number { return this.ports.now?.() ?? Date.now(); }
  private key(projectRoot: string | undefined): string { return projectRoot ?? ""; }

  private async settings(projectRoot: string | undefined): Promise<PluginSettings | undefined> {
    const command = await this.ports.command(projectRoot).catch(() => undefined);
    return command ? new PluginSettings(command) : undefined;
  }

  /** The plugin's settings for a project (cached for VIEW_TTL_MS); undefined when they cannot be read. */
  public view(projectRoot: string | undefined): Promise<PluginSettingsView | undefined> {
    const key = this.key(projectRoot), cached = this.views.get(key);
    if (cached && this.now() - cached.at < VIEW_TTL_MS) return cached.view;
    const view = (async () => {
      const settings = await this.settings(projectRoot);
      if (!settings) return undefined;
      await this.ensureImported(projectRoot, settings);
      return settings.show();
    })().catch(error => {
      this.ports.log?.("composer.settings.read.failed", { error: error instanceof Error ? error.message : String(error) });
      this.views.delete(key);
      return undefined;
    });
    this.views.set(key, { at: this.now(), view });
    return view;
  }

  /** The plugin's role setting fallback for a project, or the last one read here while its runtime cannot be read. */
  public async roleFallback(projectRoot: string | undefined): Promise<Readonly<Record<string, string>> | undefined> {
    const read = (await this.view(projectRoot))?.roleFallback;
    if (read && Object.keys(read).length) this.readFallback = read;
    return this.readFallback;
  }

  /** The host's observed models, read at most once a minute. */
  public catalog(): Promise<ObservedCatalog | undefined> {
    if (this.observed && this.now() - this.observed.at < CATALOG_TTL_MS) return this.observed.catalog;
    const catalog = this.ports.catalog().catch(() => undefined);
    this.observed = { at: this.now(), catalog };
    return catalog;
  }

  /**
   * The plugin's switch state for a project (Human decision 2026-10-18, message 73404444; decision Q1): which providers
   * are used up and each role's fallback among the models this host offers, which it sends the plugin first. Simulated
   * used-up providers join; nothing is used up while the plugin cannot be read.
   */
  public async switchState(projectRoot: string | undefined): Promise<SwitchState> {
    const catalog = await this.catalog();
    if (catalog?.candidates.length) await this.observeModels(projectRoot, catalog);
    const state = withSimulated((await this.view(projectRoot))?.providerSwitch ?? NO_SWITCH, this.simulated);
    this.last.set(this.key(projectRoot), state);
    return state;
  }

  /** Used-up providers as last read, for checks that cannot wait for the plugin; the read is renewed meanwhile. */
  public exhausted(projectRoot: string | undefined): ReadonlySet<string> {
    void this.switchState(projectRoot);
    return new Set(this.last.get(this.key(projectRoot))?.exhaustedProviders ?? []);
  }

  /**
   * One send's models after the plugin's automatic switch: every role, the conductor included, whose provider's usage
   * limit ran out takes the plugin's fallback for that role (`send` undefined when nothing switches). The plugin applies
   * the same switch to any send that reaches it unswitched; taking it here keeps the session's provider move and the
   * delegated-role guidance in step with it. `chat` lists the switches of the chat's whole role set, whichever roles
   * this send carries: a report delivery carries only the conductor and otherwise read as a new switch or a return
   * (observed 2026-10-18 in provider-switch).
   */
  public async sendSwitch(projectRoot: string | undefined, chat: { readonly model?: string; readonly reasoning?: string; readonly agentModels?: AgentModels },
    current: { readonly model?: string; readonly reasoningEffort?: string; readonly fast?: boolean; readonly agentModels?: AgentModels }):
    Promise<{ readonly chat: readonly ProviderSwitch[]; readonly send?: SwitchedSend }> {
    const state = await this.switchState(projectRoot);
    if (!state.exhaustedProviders.length) return { chat: [] };
    const effort = (value?: string) => value ? { reasoningEffort: value as AgentModelSetting["reasoningEffort"] } : {};
    const main = current.model ? { model: current.model, ...effort(current.reasoningEffort), ...(current.fast !== undefined ? { fast: current.fast } : {}) } : undefined;
    const chatRoles = { ...(chat.agentModels ?? {}), ...(chat.model ? { main: { model: chat.model, ...effort(chat.reasoning) } } : {}) };
    const { models, switches } = switchedRoles<Record<string, AgentModelSetting | undefined>>({ ...(current.agentModels ?? {}), ...(main ? { main } : {}) }, state);
    const notice = switchedRoles<Record<string, AgentModelSetting | undefined>>(chatRoles, state).switches;
    if (!switches.length) return { chat: notice };
    const { main: switched, ...agentModels } = models;
    return { chat: notice, send: { model: switched?.model, reasoningEffort: switched?.reasoningEffort, fast: switched?.fast, agentModels: agentModels as AgentModels, switches } };
  }

  /**
   * A task stopped because its provider's usage limit ran out continues in a new session of the same role on the plugin's
   * fallback on another provider, while the plugin allows more moves (Human decision 2026-10-18; K20). Returns the
   * notice text when the task moved, undefined when it did not.
   */
  public async quotaHandoff(projectRoot: string | undefined, flow: Record<string, unknown>, runtime: QuotaHandoffRuntime | undefined): Promise<string | undefined> {
    const error = flow.controlPlaneError as { code?: unknown } | undefined;
    if (error?.code !== "rate_limit_exceeded" || typeof flow.loopId !== "string" || typeof flow.statePath !== "string") return undefined;
    const owner = flow.statePath.split(/[\\/]/).at(-4);
    if (!owner || !runtime) return undefined;
    const handoffs = (Array.isArray(flow.handoffs) ? flow.handoffs : []) as { trigger?: string }[];
    const workflow = flow.workflow as { index?: number; tasks?: { title?: string; workAgentId?: string }[] } | undefined;
    const task = workflow?.tasks?.[workflow.index ?? 0];
    const failed = await runtime.sessionProvider(task?.workAgentId ?? (typeof flow.workAgentId === "string" ? flow.workAgentId : owner)).catch(() => undefined);
    const role = typeof flow.workProfile === "string" ? flow.workProfile : "work";
    const target = quotaHandoffModel(await this.switchState(projectRoot), role, failed, handoffs.filter(item => item.trigger === "quota").length);
    if (!target) return undefined;
    try {
      await runtime.handoffWorker(owner, flow.loopId, target, `${failed ?? "provider"} usage limit ran out`, AUTHORIZATION, "quota");
    } catch (cause) {
      this.ports.log?.("provider.handoff.failed", { loopId: flow.loopId, error: cause instanceof Error ? cause.message : String(cause) });
      return undefined;
    }
    this.ports.log?.("provider.handoff", { loopId: flow.loopId, from: failed, to: target });
    return localize("provider.handoff.quota", task?.title ?? flow.loopId, failed ?? "provider", target);
  }

  /** The development test bridge marks providers as used up (none: back to the recorded windows). */
  public simulate(providers: readonly string[]): readonly string[] {
    this.simulated.clear();
    for (const provider of providers) this.simulated.add(provider);
    return [...this.simulated];
  }

  /** Takes this extension's former settings into the project once; the plugin keeps values it already holds. */
  private ensureImported(projectRoot: string | undefined, settings: PluginSettings): Promise<void> {
    const key = this.key(projectRoot);
    let pending = this.imported.get(key);
    if (!pending) {
      pending = (async () => {
        const catalog = await this.catalog();
        const result = await settings.import({ ...this.ports.former(projectRoot), ...(catalog ? { modelCatalog: { checkedAt: catalog.checkedAt,
          availability: catalog.availability, source: "extension-provider-catalog", candidates: catalog.candidates.map(item => ({ id: item.id, provider: item.provider })) } } : {}) });
        this.ports.log?.("composer.settings.import", { status: result.status, skipped: result.skipped.length });
      })().catch(error => {
        this.imported.delete(key);
        this.ports.log?.("composer.settings.import.failed", { error: error instanceof Error ? error.message : String(error) });
      });
      this.imported.set(key, pending);
    }
    return pending;
  }

  /**
   * Sends a changed section to the plugin; `section` names what the value replaces, so the same value is sent once per
   * project. A refused change is logged; the screen keeps its value and the next change sends it again.
   */
  public async push(projectRoot: string | undefined, section: string, patch: SettingsPatch): Promise<boolean> {
    const key = this.key(projectRoot), signature = JSON.stringify(patch), sentKey = `${key}\u0000${section}`;
    if (this.sent.get(sentKey) === signature) return false;
    const settings = await this.settings(projectRoot);
    if (!settings) return false;
    try {
      await this.ensureImported(projectRoot, settings);
      const result = await settings.set(patch);
      this.sent.set(sentKey, signature);
      this.views.delete(key);
      this.ports.log?.("composer.settings.set", { section, applied: result.applied.length, revision: result.revision });
      return true;
    } catch (error) {
      this.ports.log?.("composer.settings.set.failed", { section, error: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  /** The project's default set as the plugin's role defaults: roles the set leaves unset (of `roles`) are removed there too. */
  public pushRoleDefaults(projectRoot: string | undefined, defaults: RoleDefaults, roles: readonly string[]): Promise<boolean> {
    const { fastByRoleModel, fastByModel, ...settings } = defaults;
    const entries = Object.fromEntries(roles.map(role => {
      const value = settings[role];
      return [role, value && typeof value === "object" && Object.keys(value).length ? value : null];
    }));
    return this.push(projectRoot, "roles", { roles: entries, fastModes: { byRoleModel: fastByRoleModel ?? {}, ...(fastByModel ? { byModel: fastByModel } : {}) } });
  }

  /** The models the host's providers offer now (the plugin picks fallbacks among them). */
  public observeModels(projectRoot: string | undefined, catalog: ObservedCatalog): Promise<boolean> {
    // Only the IDs and providers decide the switch; the check time alone is no change.
    const candidates = catalog.candidates.map(item => ({ id: item.id, ...(item.provider ? { provider: item.provider } : {}) }));
    return this.push(projectRoot, "observedModels", { observedModels: { ...(catalog.availability ? { availability: catalog.availability } : {}),
      source: "extension-provider-catalog", candidates } });
  }

  /**
   * The accounts' windows the host observed (Codex app-server, `agy /usage`, a run's report), in one change. Account
   * usage is kept per runtime home and the plugin keeps each account's newer report.
   */
  public async recordAccounts(projectRoot: string | undefined, accounts: Readonly<Record<string, AccountWindows>>): Promise<void> {
    if (!Object.keys(accounts).length) return;
    if (await this.push(projectRoot, "accountUsage", { accountUsage: accounts })) {
      // Every project reads the same home-wide windows.
      for (const key of [...this.views.keys()]) this.views.delete(key);
    }
  }
}
