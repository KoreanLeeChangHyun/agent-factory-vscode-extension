/**
 * Bots (봇, directory move D10 in refactoring unit E10): the companion, the desktop bot and the bot prompts and model
 * check, moved out of `modules/chat`. Adapters and other features import this file only.
 *
 *   build-policy.ts   whether the local companion build is offered
 *   companion.ts      the companion's state and actions
 *   desktop-bot.ts    the desktop bot's launch plan and messages
 *   model.ts          which model names are bots
 *   prompts.ts        the bots' default prompts
 */
export { localCompanionAvailable } from "./build-policy";
export { COMPANION_ACTIONS, interactCompanion, restoreCompanion } from "./companion";
export type { CompanionAction, CompanionState } from "./companion";
export * from "./desktop-bot";
export { isBotModel } from "./model";
export { BOT_DEFAULT_PROMPTS, resolveBotPrompt } from "./prompts";
