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
  const views = /CONTROL_CENTER_VIEWS = \[([^\]]+)\]/.exec(read("src/modules/control-center/views.ts"))[1]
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

// Human 2026-12-08 (single chat icons): the chat's action glyphs are one family on the shared 24-unit grid, the interview
// draws no text arrows, and an action shown only while pointed at stays in view (faintly) where nothing can point.
test("the chat's action glyphs come from the shared set and touch screens keep hover-only actions in view", function () {
  const { actions } = createRequire(import.meta.url)(new URL("static/js/icon-set.js", root).pathname);
  for (const name of ["previous", "next", "close", "stop", "answer", "restart", "result", "delete"]) assert.ok(actions[name], name);
  assert.equal(new Set(Object.values(actions)).size, Object.keys(actions).length, "different actions never share a glyph");
  const interview = read("static/js/chat/decisions/interview.js");
  assert.doesNotMatch(interview, /icon: "×"|\[\["<", -1|\[">", 1/, "the interview arrows and close are SVG glyphs");
  assert.match(interview, /AgentFactoryIcons\.action\("close"\)/);
  for (const file of ["static/js/chat/helpers/helper-dock.js", "static/js/chat/helpers/task-actions.js"]) {
    assert.doesNotMatch(read(file), /"0 0 16 16"/, file + " draws its glyphs from the shared set");
  }
  assert.match(read("static/css/chat/timeline/markdown.css"), /@media \(hover: none\) \{\s*\.markdown-body \.table-copy \{ opacity: var\(--af-touch-action-opacity\); \}/);
  assert.match(read("static/css/chat/timeline/stream.css"), /@media \(hover: none\) \{\s*\.message-commentary:not\(:focus-within\) \.answer-copy-rail \{ opacity: var\(--af-touch-action-opacity\); \}/);
  assert.doesNotMatch(read("static/css/chat/timeline/code.css"), /stroke-width: 1\.6/, "the code copy icon takes the shared line");
});

// Human 2026-12-08 ("싹다"): the message, answer and code actions and the activity kinds are drawn from the shared set on its
// 24-unit grid, so no rule has to thin a 16-unit glyph (that rule also thinned other screens' icons); a helper row's quick
// action stays in view on a touch screen.
test("message actions and activity glyphs come from the shared set, with no 16-unit line rule", function () {
  const { actions, activity, activityIcon } = createRequire(import.meta.url)(new URL("static/js/icon-set.js", root).pathname);
  for (const name of ["copy", "fork", "regenerate", "edit"]) assert.ok(actions[name], name);
  for (const kind of ["read", "search", "list", "run", "test", "git", "edit", "web", "page", "tool", "think", "skill"]) assert.ok(activity[kind], kind);
  assert.equal(typeof activityIcon, "function");
  const copyPath = actions.copy.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const file of ["static/js/chat/timeline/entries.js", "static/js/chat/timeline/timeline.js", "static/js/chat/timeline/markdown.js",
    "static/js/chat/navigation.js"]) {
    assert.doesNotMatch(read(file), new RegExp(copyPath), file + " draws the copy glyph from the shared set");
  }
  const model = read("static/js/chat/timeline/activity-model.js");
  assert.doesNotMatch(model, /read: "M/, "the activity model draws no glyph of its own");
  assert.match(model, /get ICONS\(\) \{ return globalThis\.AgentFactoryIcons\.activity; \}/);
  assert.doesNotMatch(read("static/js/chat/timeline/activity-rows.js"), /"0 0 16 16"/);
  const back = /id="helper-dock-back"[^>]*><svg viewBox="0 0 24 24"[^>]*><path d="([^"]+)"/.exec(read("templates/chat.html"));
  assert.equal(back?.[1], actions.previous, "the dock's back button is the shared previous glyph");
  assert.doesNotMatch(read("static/css/base/skins.css"), /viewBox="0 0 16 16"/, "no line rule for 16-unit glyphs");
  assert.doesNotMatch(read("static/css/base/theme.css"), /--af-icon-stroke-width-16/);
  assert.match(read("static/css/chat/helper-dock.css"), /@media \(hover: none\) \{\s*\.helper-dock-item > \.helper-quick \{ opacity: var\(--af-touch-action-opacity\); pointer-events: auto; \}/);
});

// Human 2026-12-08: the composer's model chevron, the queue chevron and the settings close are the shared 24-unit glyphs, so
// they show the same line as the icons around them.
test("the composer's chevrons and the settings close are the shared glyphs", function () {
  const { actions } = createRequire(import.meta.url)(new URL("static/js/icon-set.js", root).pathname);
  const chat = read("templates/chat.html");
  const glyph = pattern => new RegExp(pattern + '[\\s\\S]*?<svg[^>]*viewBox="0 0 24 24"[^>]*><path d="([^"]+)"').exec(chat)?.[1];
  assert.equal(glyph('id="pending-queue-toggle"'), actions.expand, "queue chevron");
  assert.equal(glyph('id="model-button"'), actions.expand, "model chevron");
  assert.equal(glyph('id="status-settings-close"'), actions.close, "settings close");
  assert.doesNotMatch(chat, /viewBox="0 0 16 16"/, "the chat template draws no 16-unit glyph");
});
