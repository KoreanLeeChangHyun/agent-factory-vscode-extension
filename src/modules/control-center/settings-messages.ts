import type { ClientMessage } from "../../protocol/messages";

/** Configuration projection only: no chat identity, conversation write, dispatch or permission selection. */
export function isControlSettingsMessage(message: ClientMessage): boolean {
  if (message.type === "agent.preset") return message.scope === "global" && ["save", "update", "rename", "delete", "default"].includes(message.action);
  if (message.type === "agent.preset.field" || message.type === "agent.preset.fast") return message.scope === "global";
  return new Set<string>([
    "general.set", "docsAudit.set", "workIsolation.set", "models.request", "testing.request",
    "providers.request", "providers.detect", "providers.configure", "providers.pick", "providers.updateMode.select", "providers.update",
    "providers.cli.install", "providers.auth.request", "providers.login", "providers.versions.request", "providers.setup",
    "providers.dependencies.detect", "providers.dependencies.configure", "providers.dependencies.pick", "providers.testTools.detect", "providers.testTools.setup", "providers.managed.install",
    "domains.request", "domain.create", "domain.rename", "domain.accept", "domain.archive", "domain.merge", "domain.delete", "bots.configure", "bot.character.save", "bot.model.save", "bot.prompt.save", "status.reorder"
  ]).has(message.type);
}
