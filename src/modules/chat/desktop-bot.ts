/** Desktop bot contract shared by the Extension Host and the chat webview.
 *  The bot app runs on the PC that shows VS Code; the Extension Host only starts it when it runs on that same PC. */

/** Loopback port of the desktop bot (desktop-bot/protocol.js DEFAULT_PORT). */
export const DESKTOP_BOT_PORT = 47631;
export const DESKTOP_BOT_CALLBACK_PATH = "/desktop-bot/open";
const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/;

export type DesktopBotLaunchPlan =
  | { readonly kind: "spawn"; readonly executable: string; readonly appDir: string }
  | { readonly kind: "guide"; readonly reason: "remote" | "web" | "not-installed" };

/** Decides how "show the desktop bot" may run. A remote or web Extension Host is never on the
 *  user's display machine, so it must never start the app; the user starts it locally instead. */
export function planDesktopBotLaunch(input: {
  readonly remoteName: string | undefined;
  readonly uiKind: "desktop" | "web";
  readonly appDir: string;
  readonly electron: string | undefined;
}): DesktopBotLaunchPlan {
  if (input.uiKind !== "desktop") return { kind: "guide", reason: "web" };
  if (input.remoteName) return { kind: "guide", reason: "remote" };
  if (!input.electron) return { kind: "guide", reason: "not-installed" };
  return { kind: "spawn", executable: input.electron, appDir: input.appDir };
}

export function isDesktopBotClientId(value: unknown): value is string {
  return typeof value === "string" && CLIENT_ID.test(value);
}

/** Client id named by a desktop bot callback URI (`<scheme>://<extension>/desktop-bot/open?client=<id>`). */
export function desktopBotCallbackClient(path: string, query: string): string | undefined {
  if (path !== DESKTOP_BOT_CALLBACK_PATH) return undefined;
  const client = new URLSearchParams(query).get("client");
  return isDesktopBotClientId(client) ? client : undefined;
}

/** Host → webview: how this chat introduces itself to the desktop bot. */
export interface DesktopBotConfigMessage {
  readonly type: "desktopBot.config";
  readonly enabled: boolean;
  readonly port: number;
  readonly clientId: string;
  readonly title: string;
  readonly workspace: string;
  /** "local", or the remote kind such as "ssh-remote" or "wsl" (display only). */
  readonly host: string;
  readonly callbackUri?: string;
}

/** Host → webview: forward a VS Code command to the connected desktop bot. */
export interface DesktopBotCommandMessage {
  readonly type: "desktopBot.command";
  readonly action: "show" | "hide";
}

export type DesktopBotHostMessage = DesktopBotConfigMessage | DesktopBotCommandMessage;

/** Webview → host: the desktop bot asked this chat to come forward, or reports its link. */
export type DesktopBotClientMessage =
  | { readonly type: "desktopBot.reveal" }
  | { readonly type: "desktopBot.status"; readonly connected: boolean; readonly visible: boolean };
