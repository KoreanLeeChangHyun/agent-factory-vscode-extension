/**
 * Unit E5: the composer settings host reads and writes the plugin's settings (`settings.py`, unit P11) of a real plugin
 * project: the extension's former settings are imported once, later changes go through `set` (an unchanged value is not
 * sent again), and the models and account windows the host observes drive the plugin's switch state.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { importTypeScript } from "../support/import-typescript.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const PLUGIN = join(ROOT, "plugin/scripts");
const { ComposerSettings, PluginSettings, SettingsRefusal } = await importTypeScript("src/modules/composer-settings/index.ts");

function pluginProject(t) {
  const base = mkdtempSync(join(tmpdir(), "af-composer-settings-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AGENT_FACTORY_"))), AGENT_FACTORY_HOME: join(base, "home") };
  const project = join(base, "project");
  mkdirSync(project);
  const init = spawnSync("python3", [join(PLUGIN, "exec.py"), "init", "--project-root", project], { env, encoding: "utf8" });
  assert.equal(init.status, 0, init.stderr);
  const calls = [];
  const command = args => new Promise((done, fail) => {
    calls.push(args[0]);
    const child = spawn("python3", [join(PLUGIN, "settings.py"), ...args, "--project-root", project], { env });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", fail);
    child.on("close", exitCode => done({ exitCode, stdout, stderr }));
  });
  return { project, command, calls };
}

const payload = {
  roleDefaults: { main: { model: "claude-opus-5-5", reasoningEffort: "medium" }, work: { model: "gpt-6-astra", reasoningEffort: "high" },
    fastByRoleModel: { work: { "gpt-6-astra": true } } },
  sessionModels: { "main-a1": { model: "gpt-6.1-sol", reasoningEffort: "high" } },
  workIsolation: true, sessionWorkIsolation: { "main-a1": false }, accountUsage: {}
};

test("the extension's settings are imported once; later changes go through set and reach the plugin", async t => {
  const { project, command, calls } = pluginProject(t);
  const logs = [];
  const host = new ComposerSettings({ command: async () => command, former: () => payload, catalog: async () => undefined, log: (event, fields) => logs.push([event, fields]) });
  const view = await host.view(project);
  assert.deepEqual(calls, ["import", "show"]);
  assert.equal(logs.find(([event]) => event === "composer.settings.import")[1].status, "imported");
  const shown = await new PluginSettings(command).show();
  assert.ok(view.revision >= 1);
  assert.equal(shown.revision, view.revision);
  // A second host (a window reload) imports nothing again: the plugin keeps the values it took.
  const again = new ComposerSettings({ command: async () => command, former: () => ({ ...payload, workIsolation: false }), catalog: async () => undefined, log: (event, fields) => logs.push([event, fields]) });
  await again.view(project);
  assert.equal(logs.filter(([event]) => event === "composer.settings.import").at(-1)[1].status, "already-imported");

  assert.equal(await host.push(project, "execution", { execution: { workIsolation: false, sessionWorkIsolation: { "main-a1": true } } }), true);
  assert.equal(await host.push(project, "execution", { execution: { workIsolation: false, sessionWorkIsolation: { "main-a1": true } } }), false, "an unchanged value is not sent again");
  assert.equal(await host.push(project, "sessions.main-a1", { sessions: { "main-a1": null } }), true);
  const output = await command(["show"]);
  const settings = JSON.parse(output.stdout).settings;
  assert.deepEqual(settings.execution, { workIsolation: false, sessionWorkIsolation: { "main-a1": true } });
  assert.deepEqual(settings.sessions, {});
  assert.equal(settings.roles.main.model, "claude-opus-5-5");
  assert.deepEqual(settings.fastModes.byRoleModel, { work: { "gpt-6-astra": true } });
  // A refused change is logged and leaves the plugin's values; the next change sends it again.
  assert.equal(await host.push(project, "roles", { roles: { work: { model: "" } } }), false);
  assert.ok(logs.some(([event, fields]) => event === "composer.settings.set.failed" && /model/.test(fields.error)));
  await assert.rejects(new PluginSettings(command).set({ unknown: {} }), error => error instanceof SettingsRefusal && error.code === "model_settings_invalid");
});

test("the observed models and account windows the host reports drive the plugin's switch state", async t => {
  const { project, command } = pluginProject(t);
  const host = new ComposerSettings({ command: async () => command, former: () => ({}), catalog: async () => undefined });
  assert.deepEqual((await host.switchState(project)).exhaustedProviders, []);
  await host.observeModels(project, { availability: "provider-catalog-observed", candidates: [{ id: "claude-opus-5-5", provider: "claude" }, { id: "gpt-6-astra", provider: "codex" }] });
  const now = Date.now();
  await host.recordAccounts(project, { claude: { fiveHourUsedPercent: 99, fiveHourResetsAt: Math.floor(now / 1000) + 3600, reportedAt: now } });
  const state = await host.switchState(project);
  assert.deepEqual(state.exhaustedProviders, ["claude"]);
  assert.equal(state.fallbacks.work.claude.model, "gpt-6-astra");
  assert.deepEqual(host.simulate(["codex"]), ["codex"]);
  assert.deepEqual((await host.switchState(project)).exhaustedProviders.sort(), ["claude", "codex"], "a simulated provider joins on the host only");
  assert.deepEqual((await new PluginSettings(command).show()).providerSwitch.exhaustedProviders, ["claude"]);
  // Without a runtime the composer assumes nothing used up.
  const offline = new ComposerSettings({ command: async () => undefined, former: () => ({}), catalog: async () => undefined });
  assert.deepEqual((await offline.switchState(project)).exhaustedProviders, []);
  assert.equal(await offline.roleFallback(project), undefined, "no role fallback is invented without the plugin");
  const roleFallback = await host.roleFallback(project);
  assert.equal(roleFallback.work, (await new PluginSettings(command).show()).roleFallback.work, "the plugin's role fallback table");
});
