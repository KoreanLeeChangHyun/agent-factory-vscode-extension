import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";
const { isControlSettingsMessage } = await importTypeScript("src/modules/control-center/settings-messages.ts");

test("configuration surface admits existing shared settings but never chat/session/execution writes", () => {
  for (const type of ["general.set", "status.reorder", "providers.login", "bot.prompt.save", "models.request", "testing.request", "domains.request", "domain.create", "domain.rename", "domain.accept", "domain.archive", "domain.merge", "domain.delete", "docsAudit.set"])
    assert.equal(isControlSettingsMessage({ type }), true, type);
  for (const type of ["usage.refresh", "usage.request", "usage.account.request", "chat.send", "chat.cancel", "composer.settings", "execution.select", "session.switch", "conversation.clear", "bot.talk", "deploy.run", "agent.defaults.save"])
    assert.equal(isControlSettingsMessage({ type }), false, type);
  for (const action of ["save", "rename", "delete", "default"]) assert.equal(isControlSettingsMessage({ type: "agent.preset", scope: "global", action }), true);
  for (const action of ["copy", "apply"]) assert.equal(isControlSettingsMessage({ type: "agent.preset", scope: "global", action }), false);
  for (const scope of ["chat", "project"]) for (const type of ["agent.preset", "agent.preset.fast", "agent.preset.field"])
    assert.equal(isControlSettingsMessage({ type, scope, action: "save" }), false);
});
