/** Bots (refactoring unit E10, protocol split): the companion, desktop bot and bot settings messages and their shapes. */

/** UI-only companion state. Never changes an Agent's execution state. */
export const COMPANION_ACTIONS = ["call", "pet", "praise", "feed", "play", "sleep"] as const;

export type CompanionAction = typeof COMPANION_ACTIONS[number];

export interface CompanionState {
  emotion: "calm" | "happy" | "shy" | "love" | "surprised" | "playful" | "sleepy";
  action: CompanionAction;
  reactionUntil: number;
  lastInteractionAt: number;
  fullness: number;
  happiness: number;
  energy: number;
  careCount: number;
  updatedAt: number;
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

export function isBotModel(value: unknown): value is string {
  return typeof value === "string" && (value === "" || /^(?:gpt-|codex-|claude-)[A-Za-z0-9._-]{1,90}$/.test(value));
}

/** The bots messages the webview sends; one part of `ClientMessage` (protocol/messages.ts). */
export type BotsClientMessage =
  | { readonly type: "bot.interact"; readonly action: CompanionAction }
  | { readonly type: "bots.configure"; readonly enabled: boolean }
  | { readonly type: "bot.talk"; readonly requestId: string; readonly text: string }
  | { readonly type: "bot.character.save"; readonly character: "lumi" | "factory" }
  | { readonly type: "bot.model.save"; readonly model: string }
  | { readonly type: "bot.prompt.save"; readonly requestId: string; readonly prompt: string; readonly character?: "lumi" | "factory" };

/** The bots messages the host sends; one part of `HostMessage` (protocol/messages.ts). */
export type BotsHostMessage =
  | { readonly type: "bot.companion"; readonly companion: CompanionState; readonly working: number; readonly outcome?: "completed" | "failed"; readonly outcomeUntil: number }
  | { readonly type: "bots.updated"; readonly enabled: boolean; readonly botCharacter?: "lumi" | "factory"; readonly localCompanionAvailable?: boolean; readonly botDefaultPrompt?: string; readonly botModel?: string; readonly botPrompt?: string }
  | { readonly type: "bot.model.saved"; readonly model: string; readonly failed?: boolean }
  | { readonly type: "bot.prompt.saved"; readonly requestId: string; readonly prompt?: string; readonly failed?: boolean }
  | { readonly type: "bot.mood"; readonly unavailable?: boolean; readonly mood?: "calm" | "curious" | "cheerful" | "focused" }
  | { readonly type: "bot.reply.partial"; readonly requestId: string; readonly text: string }
  | { readonly type: "bot.reply"; readonly emotion?: "calm" | "happy" | "shy" | "love" | "surprised" | "playful" | "sleepy"; readonly requestId: string; readonly text?: string; readonly failed?: boolean };

/** Validates one bots message (`parseClientMessage` has already checked its type name). */
export function parseBotsMessage(value: Record<string, unknown>): BotsClientMessage | undefined {
  switch (value.type) {
  case "bot.interact":
    return COMPANION_ACTIONS.includes(value.action as CompanionAction) ? { type: value.type, action: value.action as CompanionAction } : undefined;
  case "bots.configure":
    return typeof value.enabled === "boolean" ? { type: value.type, enabled: value.enabled } : undefined;
  case "bot.character.save":
    return value.character === "lumi" || value.character === "factory" ? { type: value.type, character: value.character } : undefined;
  case "bot.model.save":
    return isBotModel(value.model) ? { type: value.type, model: value.model } : undefined;
  case "bot.prompt.save":
    return typeof value.requestId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value.requestId) && typeof value.prompt === "string" && (value.character === undefined || value.character === "lumi" || value.character === "factory")
      ? { type: value.type, requestId: value.requestId, prompt: value.prompt, character: value.character as "lumi" | "factory" | undefined } : undefined;
  case "bot.talk":
    return typeof value.requestId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value.requestId) &&
      typeof value.text === "string" && value.text.trim().length > 0
      ? { type: value.type, requestId: value.requestId, text: value.text } : undefined;
  }
  return undefined;
}
