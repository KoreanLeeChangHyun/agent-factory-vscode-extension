/** Bot domain of the main chat: Lumi/Factory bots and the companion shown across panels. */
import { BOT_DEFAULT_PROMPTS, resolveBotPrompt } from "../../../modules/chat/bot-prompts";
import { type BotMessage, LunaBot } from "../../codex/luna-bot";
import type { ClientMessageOf, ManagedPanel, PostMessage } from "./managed-panel";
import { interactCompanion, restoreCompanion } from "../../../modules/chat/companion";
import { isBotModel } from "../../../modules/chat/bot-model";
import { localCompanionAvailable } from "../../../modules/chat/bot-build-policy";
import * as vscode from "vscode";

/** Bot and companion state shared by every chat panel: configuration, moods, talk history and outcomes. */
export class ChatBots {
  private companionOutcome?: "completed" | "failed";
  private companionOutcomeUntil = 0;
  private botConversationWrite: Promise<void> = Promise.resolve();
  private companionWrite: Promise<void> = Promise.resolve();
  private companionInitial = restoreCompanion(undefined);
  private botsWrite: Promise<void> = Promise.resolve();

  public constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly panels: () => Iterable<ManagedPanel>,
    private readonly post: PostMessage
  ) {}

  /** A finished Main run colours the companion for a moment. */
  public recordOutcome(status: "completed" | "failed"): void {
    this.companionOutcome = status;
    this.companionOutcomeUntil = Date.now() + 4000;
  }

  public async handleMessage(managed: ManagedPanel, message: ClientMessageOf<"bot.interact" | "bots.configure" | "bot.talk" | "bot.character.save" | "bot.model.save" | "bot.prompt.save">): Promise<void> {
    switch (message.type) {
      case "bot.interact":
        if (this.botCharacter() !== "lumi" || !this.botsEnabled()) return;
        this.companionWrite = this.companionWrite.catch(() => {}).then(async () => {
          const next = interactCompanion(this.companionState(), message.action);
          await this.context.globalState.update("agentFactory.companion.v1", next);
          this.broadcastCompanion();
        });
        await this.companionWrite;
        return;
      case "bots.configure":
        await this.saveBots(message.enabled);
        return;
      case "bot.talk": {
        if (!this.botsEnabled() || managed.disposed) {
          await this.post(managed.panel, { type: "bot.reply", requestId: message.requestId, failed: true });
          return;
        }
        const bot = managed.lunaBot ??= new LunaBot();
        const character = this.botCharacter();
        const prompt = resolveBotPrompt(character, this.botPrompt());
        const model = this.botModel();
        const conversation = this.botConversationWrite.catch(() => {}).then(async () => {
          try {
            if (managed.disposed || !this.botsEnabled() || managed.lunaBot !== bot) return;
            if (character === "lumi") {
              this.companionWrite = this.companionWrite.catch(() => {}).then(async () => {
                await this.context.globalState.update("agentFactory.companion.v1", interactCompanion(this.companionState(), "call"));
                this.broadcastCompanion();
              });
              await this.companionWrite;
            }
            const key = "agentFactory.botConversation.v1." + character;
            const history = this.context.globalState.get<BotMessage[]>(key, []);
            const text = await bot.talk(message.text, prompt, model, history, partial => {
              if (!managed.disposed && this.botsEnabled() && managed.lunaBot === bot)
                void this.post(managed.panel, { type: "bot.reply.partial", requestId: message.requestId, text: partial });
            });
            if (managed.disposed || !this.botsEnabled() || managed.lunaBot !== bot) return;
            await this.context.globalState.update(key, [...history,
              { role: "user", content: message.text }, { role: "assistant", content: text }]);
            if (!managed.disposed && this.botsEnabled() && managed.lunaBot === bot)
              await this.post(managed.panel, { type: "bot.reply", requestId: message.requestId, text, emotion: bot.lastEmotion });
          } catch {
            if (!managed.disposed && this.botsEnabled() && managed.lunaBot === bot)
              await this.post(managed.panel, { type: "bot.reply", requestId: message.requestId, failed: true });
          }
        });
        this.botConversationWrite = conversation.catch(() => {});
        await conversation;
        return;
      }
      case "bot.character.save": {
        if (message.character === "lumi" && !localCompanionAvailable) return;
        const write = this.botsWrite.then(() => vscode.workspace.getConfiguration("agentFactory.mainChat")
          .update("botCharacter", message.character, vscode.ConfigurationTarget.Global));
        this.botsWrite = write.then(() => {}, () => {});
        try { await write; } catch { /* Restore the persisted selection in every panel. */ }
        await this.refreshBots();
        this.broadcastCompanion();
        return;
      }
      case "bot.model.save": {
        const write = this.botsWrite.then(() => vscode.workspace.getConfiguration("agentFactory.mainChat")
          .update("botModel", message.model, vscode.ConfigurationTarget.Global));
        this.botsWrite = write.then(() => {}, () => {});
        try {
          await write;
          await this.refreshBots();
          await this.post(managed.panel, { type: "bot.model.saved", model: this.botModel() });
        } catch {
          await this.post(managed.panel, { type: "bot.model.saved", model: this.botModel(), failed: true });
        }
        return;
      }
      case "bot.prompt.save": {
        const character = message.character ?? this.botCharacter();
        const customPrompt = message.prompt === BOT_DEFAULT_PROMPTS[character] ? "" : message.prompt;
        const write = this.botsWrite.then(() => vscode.workspace.getConfiguration("agentFactory.mainChat")
          .update(character === "lumi" ? "lumiPrompt" : "factoryBotPrompt", customPrompt, vscode.ConfigurationTarget.Global));
        this.botsWrite = write.then(() => {}, () => {});
        try {
          await write;
          await this.refreshBots();
          await this.post(managed.panel, { type: "bot.prompt.saved", requestId: message.requestId, prompt: resolveBotPrompt(character, customPrompt) });
        } catch {
          await this.post(managed.panel, { type: "bot.prompt.saved", requestId: message.requestId, failed: true });
        }
        return;
      }
    }
  }

  public reactBot(managed: ManagedPanel): void {
    if (managed.disposed || !this.botsEnabled()) return;
    managed.lunaBot ??= new LunaBot();
    void managed.lunaBot.react(managed.botContext ?? "idle", (mood, unavailable) => {
      if (!managed.disposed && this.botsEnabled()) void this.post(managed.panel, { type: "bot.mood", mood, unavailable });
    });
  }

  private companionState() {
    return restoreCompanion(this.context.globalState.get("agentFactory.companion.v1", this.companionInitial));
  }

  public broadcastCompanion(): void {
    if (this.botCharacter() !== "lumi" || !this.botsEnabled()) return;
    const companion = this.companionState();
    const working = [...this.panels()].filter(panel => panel.botContext === "working").length;
    for (const panel of this.panels()) {
      if (!panel.disposed) void this.post(panel.panel, { type: "bot.companion", companion, working, outcome: this.companionOutcome, outcomeUntil: this.companionOutcomeUntil });
    }
  }

  private saveBots(enabled: boolean): Promise<void> {
    const write = this.botsWrite.then(async () => {
      try {
        await vscode.workspace.getConfiguration("agentFactory.mainChat").update("botsEnabled", enabled, vscode.ConfigurationTarget.Global);
      } finally {
        await this.refreshBots();
      }
    });
    this.botsWrite = write.catch(() => {});
    return write;
  }

  public botsEnabled(): boolean {
    return vscode.workspace.getConfiguration("agentFactory.mainChat").get<boolean>("botsEnabled", true);
  }

  public botModel(): string {
    const value = vscode.workspace.getConfiguration("agentFactory.mainChat").get<unknown>("botModel", "");
    return isBotModel(value) ? value : "";
  }

  public botCharacter(): "lumi" | "factory" {
    const value = vscode.workspace.getConfiguration("agentFactory.mainChat").get<string>("botCharacter", "");
    return localCompanionAvailable && value !== "factory" ? "lumi" : "factory";
  }

  public botPrompt(): string {
    const config = vscode.workspace.getConfiguration("agentFactory.mainChat");
    const character = this.botCharacter();
    const value = config.get<unknown>(character === "lumi" ? "lumiPrompt" : "factoryBotPrompt");
    if (typeof value === "string") return value;
    const legacy = character === "factory" ? config.get<unknown>("botPrompt", "") : "";
    return typeof legacy === "string" ? legacy : "";
  }

  public async refreshBots(): Promise<void> {
    const enabled = this.botsEnabled();
    await Promise.all([...this.panels()].map(managed => {
      if (!enabled) {
        managed.lunaBot?.dispose();
        managed.lunaBot = undefined;
      }
      return this.post(managed.panel, { type: "bots.updated", enabled, botCharacter: this.botCharacter(), localCompanionAvailable, botModel: this.botModel(), botDefaultPrompt: BOT_DEFAULT_PROMPTS[this.botCharacter()], botPrompt: resolveBotPrompt(this.botCharacter(), this.botPrompt()) });
    }));
  }
}
