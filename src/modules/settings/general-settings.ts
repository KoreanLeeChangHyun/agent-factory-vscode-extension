/**
 * General settings and run notifications on the host (refactoring unit E10, the chat manager's "일반 설정·알림"
 * section): the stored general settings every chat and settings screen shows, the `general.set` request, and the one
 * notification a finished, failed or deciding run raises. The chat manager hands this part its panels, posts and the
 * editor's notifications (`GeneralSettingsPort`).
 */
import { localize } from "../../common/localization";
import { normalizeGeneralSettings, shouldNotify, type GeneralSettings, type NotificationKind } from "../../common/types/general-settings";

const GENERAL_SETTINGS_KEY = "agentFactory.general.v1";

/** The settings request this part answers (a protocol ClientMessage member). */
export interface GeneralSettingRequest {
  readonly type: "general.set";
  readonly key: keyof GeneralSettings;
  readonly value: GeneralSettings[keyof GeneralSettings];
}

/** What this part posts to a chat or settings screen (protocol HostMessage members). */
export type GeneralSettingsHostMessage =
  | { readonly type: "general.updated"; readonly settings: GeneralSettings; readonly error?: string }
  | { readonly type: "notification.sound" }
  | { readonly type: "helper.reveal"; readonly agentId: string; readonly loopId: string };

/** One chat or settings screen as far as notifications need it (the chat manager's panel). */
export interface NotifiedPanel {
  readonly disposed?: boolean;
  readonly state: { readonly title: string };
  notificationRunId?: string;
  notificationKeys?: Set<string>;
  helperNotificationKeys?: Set<string>;
}

export interface GeneralSettingsPort<P extends NotifiedPanel> {
  /** The editor's global memory, where the settings are stored. */
  memory(): { get<T>(key: string): T | undefined; update(key: string, value: unknown): PromiseLike<void> };
  /** Every open chat and settings screen. */
  panels(): Iterable<P>;
  post(panel: P, message: GeneralSettingsHostMessage): Promise<unknown>;
  /** Whether the chat is in front and the editor window has focus. */
  focused(panel: P): boolean;
  /** Shows the editor's notification with one action; never awaited, it resolves only when dismissed. */
  notify(level: "error" | "info", text: string, action: string): PromiseLike<string | undefined>;
  reveal(panel: P): void;
}

export class GeneralSettingsHost<P extends NotifiedPanel> {
  private write: Promise<void> = Promise.resolve();

  public constructor(private readonly port: GeneralSettingsPort<P>) {}

  public current(): GeneralSettings {
    return normalizeGeneralSettings(this.port.memory().get(GENERAL_SETTINGS_KEY));
  }

  public handles(message: { readonly type: string }): message is GeneralSettingRequest {
    return message.type === "general.set";
  }

  /** Saves one setting and shows the result in every chat and settings screen, one write at a time. */
  public async handle(panel: P, message: GeneralSettingRequest): Promise<void> {
    const write = this.write.then(async () => {
      await this.port.memory().update(GENERAL_SETTINGS_KEY, { ...this.current(), [message.key]: message.value });
      for (const target of this.port.panels()) await this.port.post(target, { type: "general.updated", settings: this.current() });
    });
    this.write = write.catch(() => undefined);
    try { await write; }
    catch (error) { await this.port.post(panel, { type: "general.updated", settings: this.current(), error: String(error) }); }
  }

  /**
   * One notification per helper loop and kind, as the general settings allow it (single-uiux L, Orca pattern 3). Its
   * action shows the chat and selects that helper in the chat's helper column.
   */
  public notifyHelper(panel: P, kind: NotificationKind, helper: { readonly agentId: string; readonly loopId: string; readonly title: string }): void {
    if (panel.disposed || !helper.loopId) return;
    const keys = panel.helperNotificationKeys ??= new Set();
    const key = `${helper.loopId}:${kind}`;
    if (keys.has(key)) return;
    keys.add(key);
    const settings = this.current();
    if (!shouldNotify(settings, kind, this.port.focused(panel))) return;
    if (settings.notifySound) void this.port.post(panel, { type: "notification.sound" });
    const text = localize(`general.notice.helper.${kind}`, helper.title || helper.agentId);
    const open = localize("general.notice.helper.open");
    void this.port.notify(kind === "failed" ? "error" : "info", text, open).then(choice => {
      if (choice !== open || panel.disposed) return;
      this.port.reveal(panel);
      void this.port.post(panel, { type: "helper.reveal", agentId: helper.agentId, loopId: helper.loopId });
    }, () => {});
  }

  /** One notification per run and kind, as the general settings allow it. */
  public notifyRun(panel: P, kind: NotificationKind, identity: string): void {
    if (panel.disposed || !identity) return;
    const runId = identity.split(":")[0];
    if (panel.notificationRunId !== runId) { panel.notificationRunId = runId; panel.notificationKeys = new Set(); }
    const key = `${identity}:${kind}`;
    const keys = panel.notificationKeys ??= new Set();
    if (keys.has(key)) return;
    keys.add(key);
    const settings = this.current();
    if (!shouldNotify(settings, kind, this.port.focused(panel))) return;
    if (settings.notifySound) void this.port.post(panel, { type: "notification.sound" });
    const text = localize(`general.notice.${kind}`, panel.state.title);
    const open = localize("general.notice.open");
    const notification = this.port.notify(kind === "failed" ? "error" : "info", text, open);
    // A notification awaiting dismissal must never block completion or queue processing.
    void notification.then(choice => {
      if (choice === open && !panel.disposed) this.port.reveal(panel);
    }, () => {});
  }
}
