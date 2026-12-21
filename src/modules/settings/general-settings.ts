/**
 * General settings and run notifications on the host (refactoring unit E10, the chat manager's "일반 설정·알림"
 * section): the stored general settings every chat and settings screen shows, the `general.set` request, and the one
 * notification a finished, failed or deciding run raises. The chat manager hands this part its panels, posts and the
 * editor's notifications (`GeneralSettingsPort`).
 */
import { localize } from "../../common/localization";
import { normalizeGeneralSettings, shouldNotify, type GeneralSettings, type NotificationKind } from "../../common/types/general-settings";

const GENERAL_SETTINGS_KEY = "agentFactory.general.v1";
// What was already notified, kept across restarts so a reopened chat does not announce the same run again (32.2).
const NOTIFIED_KEY = "agentFactory.notified.v1";
const NOTIFIED_KEPT = 500;

/** Where a run notification's action leads (design-main-chat 32.2): an open card of the run, else its answer. */
export interface NotificationTarget {
  readonly runId: string;
  readonly card: "permission" | "question" | "answer";
  /** The permission request's id (`permission-<id>` timeline entry). */
  readonly id?: string;
  /** What the card asks: an approval, a plan or a question; it names the notification. */
  readonly ask?: "tool" | "plan" | "question";
}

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
  | { readonly type: "helper.reveal"; readonly agentId: string; readonly loopId: string; readonly requestId?: string }
  | ({ readonly type: "notification.focus" } & NotificationTarget);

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
  private seen: string[] | undefined;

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
   * action shows the chat and opens that helper in the chat's helper dock. A helper's approval, plan or question
   * (`request`, design-main-chat 26.6) is told once per request as "응답 필요", and its action brings that request up.
   */
  public notifyHelper(panel: P, kind: NotificationKind, helper: { readonly agentId: string; readonly loopId: string; readonly title: string },
    request?: { readonly id: string; readonly ask: "tool" | "plan" | "question" }): void {
    if (panel.disposed || !helper.loopId && !request) return;
    const keys = panel.helperNotificationKeys ??= new Set();
    const key = request ? `${helper.loopId || helper.agentId}:request:${request.id}` : `${helper.loopId}:${kind}`;
    if (keys.has(key)) return;
    keys.add(key);
    if (this.notified(`helper:${key}`)) return;
    const settings = this.current();
    if (!shouldNotify(settings, kind, this.port.focused(panel))) return;
    if (settings.notifySound) void this.port.post(panel, { type: "notification.sound" });
    const text = localize(request ? `general.notice.helper.request.${request.ask}` : `general.notice.helper.${kind}`, helper.title || helper.agentId);
    const open = localize(request ? "general.notice.answer" : "general.notice.helper.open");
    void this.port.notify(kind === "failed" ? "error" : "info", text, open).then(choice => {
      if (choice !== open || panel.disposed) return;
      this.port.reveal(panel);
      void this.port.post(panel, { type: "helper.reveal", agentId: helper.agentId, loopId: helper.loopId, ...(request ? { requestId: request.id } : {}) });
    }, () => {});
  }

  /**
   * One notification per run and kind, as the general settings allow it, also across restarts (design-main-chat 32.2). Its
   * action shows the chat and the card that asks (`target`), else the run's answer.
   */
  public notifyRun(panel: P, kind: NotificationKind, identity: string, target?: NotificationTarget): void {
    if (panel.disposed || !identity) return;
    const runId = identity.split(":")[0]!;
    if (panel.notificationRunId !== runId) { panel.notificationRunId = runId; panel.notificationKeys = new Set(); }
    const key = `${identity}:${kind}`;
    const keys = panel.notificationKeys ??= new Set();
    if (keys.has(key)) return;
    keys.add(key);
    // Shown or not (the chat was in front), the event is handled: a reopened chat does not announce it later.
    if (this.notified(`run:${key}`)) return;
    const settings = this.current();
    if (!shouldNotify(settings, kind, this.port.focused(panel))) return;
    if (settings.notifySound) void this.port.post(panel, { type: "notification.sound" });
    const text = localize(kind === "decision" && target?.ask ? `general.notice.decision.${target.ask}` : `general.notice.${kind}`, panel.state.title);
    const open = localize(kind === "decision" ? "general.notice.answer" : "general.notice.open");
    const notification = this.port.notify(kind === "failed" ? "error" : "info", text, open);
    // A notification awaiting dismissal must never block completion or queue processing.
    void notification.then(choice => {
      if (choice !== open || panel.disposed) return;
      this.port.reveal(panel);
      void this.port.post(panel, { type: "notification.focus", ...(target ?? { runId, card: "answer" }) });
    }, () => {});
  }

  /** Whether `key` was notified before; records it otherwise (the last NOTIFIED_KEPT, in the editor's global memory). */
  private notified(key: string): boolean {
    const memory = this.port.memory();
    // Read once, then kept here: two notifications in a row must not each write over the other's key.
    if (!this.seen) {
      const saved = memory.get<unknown>(NOTIFIED_KEY);
      this.seen = Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string").slice(-NOTIFIED_KEPT) : [];
    }
    if (this.seen.includes(key)) return true;
    this.seen = [...this.seen, key].slice(-NOTIFIED_KEPT);
    void Promise.resolve(memory.update(NOTIFIED_KEY, this.seen)).catch(() => undefined);
    return false;
  }
}
