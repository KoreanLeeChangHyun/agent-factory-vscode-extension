import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { tabIconFiles } from "../../scripts/generate-icons.mjs";

const root = new URL("../../", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");
const { paths, roles } = createRequire(import.meta.url)(new URL("static/js/icon-set.js", root).pathname);

test("every role icon names an icon of the shared set", function () {
  for (const [role, icon] of Object.entries(roles)) assert.ok(paths[icon], `${role} → ${icon}`);
  const settings = read("static/js/chat/composer-settings/agent-settings.js");
  assert.match(settings, /AgentFactoryIcons/);
  assert.doesNotMatch(settings, /verification: "M/, "agent settings draws no role icon of its own");
});

test("different things never share an icon", function () {
  const seen = new Map();
  for (const [name, d] of Object.entries(paths)) {
    assert.equal(seen.get(d), undefined, `${name} repeats ${seen.get(d)}`);
    seen.set(d, name);
  }
});

test("the editor tab icon files are generated from the shared set", function () {
  for (const [file, content] of Object.entries(tabIconFiles())) {
    assert.equal(read(`static/images/${file}`), content, `${file} is stale: run node scripts/generate-icons.mjs`);
  }
  const views = /CONTROL_CENTER_VIEWS = \[([^\]]+)\]/.exec(read("src/infrastructure/vscode/windows/control-center-window.ts"))[1]
    .match(/"([a-z]+)"/g).map(view => view.slice(1, -1));
  for (const view of views) {
    const icon = view === "flow" ? "owners" : view;
    for (const theme of ["light", "dark"]) assert.ok(existsSync(new URL(`static/images/control-${icon}-${theme}.svg`, root)), `${view} has a ${theme} tab icon`);
  }
  assert.match(read("src/infrastructure/vscode/windows/secret-manager.ts"), /control-secrets-dark\.svg/);
});

test("the conductor row and the settings header draw the shared icons", function () {
  const chat = read("templates/chat.html"), home = read("templates/control-home.html");
  assert.equal(home.includes("data-control-open"), false, "the screens open from the conductor row, not from the settings tab");
  assert.equal(chat.includes('data-control-open="logs"'), false, "the logs are a dashboard tab, not a separate entry");
  const expected = { flow: "owner", dashboard: "dashboard", docs: "docs", notes: "notes", connections: "connections", secrets: "secrets" };
  for (const [view, icon] of Object.entries(expected)) {
    const button = new RegExp(`data-control-open="${view}"[^>]*><svg[^>]*viewBox="0 0 24 24"[^>]*><path d="([^"]+)"`).exec(chat);
    assert.equal(button?.[1], paths[icon], `${view} entry`);
  }
  const gear = /id="conductor-settings-button"[^>]*data-home-settings="general"[^>]*><svg viewBox="0 0 24 24"[^>]*><path d="([^"]+)"/.exec(chat);
  assert.equal(gear?.[1], paths.gear, "the settings gear matches the settings tab icon");
  assert.ok(tabIconFiles()["control-home-dark.svg"].includes(paths.gear), "the settings tab shows the same gear");
  for (const [section, icon] of Object.entries({ providers: "providers", general: "settings" })) {
    const button = new RegExp(`data-home-settings="${section}"[^>]*><svg viewBox="0 0 24 24"[^>]*><path d="([^"]+)"`).exec(home);
    assert.equal(button?.[1], paths[icon], `${section} button`);
  }
  assert.match(read("static/js/settings-home.js"), /AgentFactoryIcons\.paths/);
  assert.match(read("static/js/settings-home.js"), /tools: shared\.tools/, "the settings tools tab keeps the tools icon");
  assert.match(read("templates/chat.html"), /\/icon-set\.js"><\/script>[\s\S]*\/chat\/composer-settings\/agent-settings\.js/);
});
