import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runUiInNewContext as runInNewContext } from "../support/ui-localization.mjs";
import test from "node:test";
import { build } from "esbuild";
import { readChatSource } from "../support/chat-source.mjs";
import { importTypeScript } from "../support/import-typescript.mjs";

const script = await readChatSource();
const section = (from, to) => script.slice(script.indexOf(from), script.indexOf(to, script.indexOf(from)));
const clean = value => JSON.parse(JSON.stringify(value));
// The status settings: the shown list, the available list and the list's actions (one list since the conductor was removed, 2026-12-20).
const column = (catalog, className) => catalog.children[0].children.find(node => node.className === className);
const shownIds = catalog => column(catalog, "status-scope-column").children.filter(node => node.dataset.itemId).map(node => node.dataset.itemId);
const availableIds = catalog => column(catalog, "status-available-column").children[1].children.map(node => node.dataset.itemId);
const shownRow = (catalog, id) => column(catalog, "status-scope-column").children.find(node => node.dataset.itemId === id);
const shownBox = row => row.children[1].children[0].children[0];
const availableRow = (catalog, id) => column(catalog, "status-available-column").children[1].children.find(node => node.dataset.itemId === id);
const availableBox = row => row.children[0].children[0].children[0];
function harness() {
  const sent = [], persisted = [], elements = [];
  function element() {
    const classes = new Set();
    const node = {
      children: [], dataset: {}, handlers: {}, hidden: false, attrs: {}, style: {},
      classList: { add: (...names) => names.forEach(name => classes.add(name)), remove: (...names) => names.forEach(name => classes.delete(name)), contains: name => classes.has(name) },
      setAttribute(name, value) { this.attrs[name] = value; },
      append(...nodes) { this.children.push(...nodes); nodes.forEach(child => { child.parent = this; }); },
      replaceChildren() { this.children = []; },
      addEventListener(name, fn) { this.handlers[name] = fn; },
      contains(target) { return target === this || this.children.some(child => child.contains(target)); },
      closest(selector) {
        assert.equal(selector, "[hidden]");
        for (let node = this; node; node = node.parent) {
          if (node.hidden || Object.hasOwn(node.attrs, "hidden")) return node;
        }
        return null;
      },
      querySelectorAll(selector) {
        const all = this.children.flatMap(child => [child, ...child.querySelectorAll(selector)]);
        if (selector === '[data-preview-id]') return all.filter(child => child.dataset.previewId);
        return all;
      },
      querySelector() { return undefined; },
      getBoundingClientRect() { return { top: 0, left: 0, width: 100, height: 40 }; },
      focus() {}
    };
    elements.push(node);
    return node;
  }
  const nodes = new Map();
  const context = {
    document: { createElement: element, createElementNS: (_namespace, _tag) => element(), getElementById(id) { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id); }, querySelectorAll: () => elements },
    state: { childAgents: [], statusItems: ["project", "branch", "queue"], performerStatusItems: ["project", "branch", "queue"], title: "Main", projectName: "fixture-project", branch: "fixture-branch", role: "main", runtimeAvailable: true, workUnitsKnown: true, workUnits: { workActive: 1, verificationActive: 2, totalCalled: 3 }, queueCount: 0 },
    nativeGoal: null, goalError: undefined, taskModeNames: { work: "Work" }, enterAction: () => "orchestrate",
    conversationWorktree: undefined, worktreeLocationDescription: () => "Workspace", receiveBotPrompt() {}, receiveBotCharacter() {}, renderBotModels() {}, renderShortcuts() {}, botMenu: { querySelectorAll: () => [] }, factoryBot: { classList: { toggle() {} } },
    currentCapabilities: () => ({ model: true, reasoning: true, fast: true }),
    renderStatusBar() {},
    persist() { persisted.push(clean(context.state.performerStatusItems ?? null)); },
    vscode: { postMessage(message) { sent.push(clean(message)); } }
  };
  runInNewContext([
    section('  function normalizeModelFastModes(', '  function normalizeModel('),
    section('  function agentSettingRole(', '  function renderAgentDefaults('),
    section('  const defaultStatusItems =', '  const longPasteThreshold'),
    section('  function setStatusItems(', '  function statusItemAvailable('),
    section('  function statusItemAvailable(', '  function statusLabel('),
    section('  function safePercentOrUndefined(', '  function normalizeSettingValue('),
    section('  function statusLabel(', '  return {'),
    section('  function normalizeStatusItems(', '  function normalizeCapturedRun('),
    section('  function safeCountOrUndefined(', '  function normalizeStatusItems('),
    section('  function contextStatusLabel(', '  function renderContextStatus('),
    section('  function formatElapsed(', '  return {')
  ].join('\n'), context);
  const run = code => runInNewContext(code, context);
  return { context, sent, persisted, run, element, nodes };
}

test("selection preserves empty arrays, order and legacy IDs without injecting hidden items", () => {
  const { run, sent, persisted } = harness();
  assert.deepEqual(clean(run('normalizeStatusItems(["runtime", "agent", "runtime", "invalid"])')), ["runtime", "agent"]);
  assert.deepEqual(clean(run('normalizeStatusItems([])')), []);
  assert.deepEqual(clean(run('normalizeStatusItems(undefined)')), ["status", "project", "branch", "fiveHourRemaining", "weeklyRemaining", "queue"]);
  run('setStatusItems(["weekly", "model"]); setStatusItems([])');
  assert.deepEqual(sent.at(-1), { type: "status.reorder", items: [] });
  assert.deepEqual(persisted, [["weekly", "model"], []]);
});

test("the owner status bar is saved apart from the former conductor list and offers the owner's items", () => {
  const { run, sent, context, nodes } = harness();
  context.state.statusItems = ["status", "agents", "queue"];
  context.state.performerStatusItems = undefined;
  // Until it is changed the bar shows its own defaults; the conversation's tokens and cost (design-main-chat 32.4) are on it.
  assert.deepEqual(clean(run('activeStatusItems()')), ["status", "project", "branch", "elapsed", "context", "conversationUsage", "fiveHourRemaining", "weeklyRemaining"]);
  run('setStatusItems(["model", "elapsed", "agents"])');
  assert.deepEqual(sent.at(-1), { type: "status.reorder", items: ["model", "elapsed", "agents"] });
  assert.deepEqual(clean(context.state.statusItems), ["status", "agents", "queue"], "the former conductor list is untouched");
  run('renderStatusCatalog()');
  const catalog = nodes.get('status-catalog');
  assert.deepEqual(shownIds(catalog), ["model", "elapsed", "agents"]);
  assert.ok(availableRow(catalog, "agentsTotal"), "the Work-unit counts that open the owner's menu stay offered");
  assert.ok(availableRow(catalog, "queue"), "an owner chat offers its own items");
  assert.match(column(catalog, "status-scope-column").children[0].textContent, /^Status bar · 3$/);
  // A helper chat also drops the items only an owner chat can show.
  context.state.role = "work";
  run('setStatusItems(["queue", "task", "model"])');
  assert.deepEqual(sent.at(-1).items, ["model"]);
  run('renderStatusCatalog()');
  assert.equal(availableRow(nodes.get('status-catalog'), "queue"), undefined);
});

// Settings edit the one status bar with numbered order, the items it can still add and its actions.
test("settings show the status bar with numbered order, an available list and actions", () => {
  const { run, sent, context, nodes } = harness();
  context.state.performerStatusItems = ["status", "model"];
  const catalog = () => nodes.get('status-catalog');
  run('renderStatusCatalog()');
  assert.deepEqual(shownIds(catalog()), ["status", "model"]);
  // The number is the item's place in the status bar, from the left.
  assert.deepEqual(column(catalog(), "status-scope-column").children.slice(1).map(row => row.children[0].textContent), ["1", "2"]);
  // The available list holds only what the bar can still add, unchecked; a selected item is listed once.
  assert.equal(availableIds(catalog()).includes("model"), false);
  assert.equal(availableIds(catalog()).includes("branch"), true);
  assert.equal(availableBox(availableRow(catalog(), "branch")).checked, false);
  assert.equal(shownRow(catalog(), "model").children[2].textContent, run('statusLabel("model")'));
  const branch = availableBox(availableRow(catalog(), "branch"));
  branch.checked = true;
  branch.handlers.change();
  assert.deepEqual(sent.at(-1), { type: "status.reorder", items: ["status", "model", "branch"] });
  assert.deepEqual(column(catalog(), "status-scope-column").children.slice(1).map(row => row.children[0].textContent), ["1", "2", "3"]);
  shownRow(catalog(), "branch").children[3].children[0].handlers.click();
  assert.deepEqual(sent.at(-1), { type: "status.reorder", items: ["status", "branch", "model"] });
  const action = name => column(catalog(), "status-side-actions").children.find(button => button.dataset.action === name);
  action("clear").handlers.click();
  assert.deepEqual(sent.at(-1), { type: "status.reorder", items: [] });
  assert.equal(action("clear").disabled, true);
  action("defaults").handlers.click();
  assert.deepEqual(sent.at(-1).items, ["status", "project", "branch", "elapsed", "context", "conversationUsage", "fiveHourRemaining", "weeklyRemaining"]);
  assert.equal(action("defaults").disabled, true);
});

test("the 5-hour and weekly items show the chat provider's account windows ahead of the chat's last report", () => {
  const { run, context } = harness();
  context.state.model = "claude-opus-5-5";
  context.state.fiveHourUsedPercent = 10;
  context.state.weeklyUsedPercent = 20;
  assert.equal(run('statusLabel("fiveHourRemaining")'), "5h left 90%", "the chat's own report before any account record");
  run('accountUsage = { codex: { fiveHourUsedPercent: 70, weeklyUsedPercent: 30 }, claude: { fiveHourUsedPercent: 40 } }');
  assert.equal(run('statusLabel("fiveHourRemaining")'), "5h left 60%", "the shared record of the chat's provider wins");
  assert.equal(run('statusLabel("weeklyRemaining")'), "Wk left 80%", "a window the record lacks keeps the chat's report");
  context.state.model = "gpt-6.1-sol";
  assert.equal(run('statusLabel("weeklyRemaining")'), "Wk left 70%");
  context.state.model = "antigravity/claude-opus-5-5-high";
  context.state.fiveHourUsedPercent = undefined;
  assert.equal(run('statusItemAvailable("fiveHourRemaining")'), false, "another pool's record is never shown");
  run('accountUsage = { "antigravity-claude-gpt": { fiveHourUsedPercent: 25 } }');
  assert.equal(run('statusLabel("fiveHourRemaining")'), "5h left 75%");
  run('accountUsage = { "antigravity-gemini": { weeklyUsedPercent: 11 }, "antigravity-gemini-argon": { weeklyUsedPercent: 80 } }');
  for (const model of ['gemini-4-argon','antigravity/gemini-4-argon']) {
    context.state.model=model;context.state.fiveHourUsedPercent=10;
    assert.equal(run('statusLabel("weeklyRemaining")'), 'Wk left 20%');
    assert.equal(run('statusItemAvailable("fiveHourRemaining")'),false,'Argon does not inherit another pool’s 5-hour window');
  }
});

test("catalog checkboxes toggle fields and keyboard buttons persist ordered choices", () => {
  const { run, nodes, context, sent } = harness();
  context.state.weeklyUsedPercent = 0;
  run('renderStatusCatalog()');
  const catalog = () => nodes.get('status-catalog');
  const checkbox = shownBox(shownRow(catalog(), 'branch'));
  checkbox.checked = false;
  checkbox.handlers.change();
  assert.deepEqual(clean(context.state.performerStatusItems), ['project', 'queue']);
  const weekly = availableBox(availableRow(catalog(), 'weekly'));
  weekly.checked = true;
  weekly.handlers.change();
  shownRow(catalog(), 'weekly').children[3].children[0].handlers.click();
  assert.deepEqual(sent.at(-1).items, ['project', 'weekly', 'queue']);
  assert.equal(shownRow(catalog(), 'project').children[3].children[0].disabled, true);
});

test("catalog lists every item regardless of metrics and marks unavailable ones", () => {
  const { run, context, nodes } = harness();
  context.state.performerStatusItems = ['project', 'context', 'weekly'];
  const catalog = () => nodes.get('status-catalog');
  const ids = () => shownIds(catalog());
  const availability = id => shownRow(catalog(), id).dataset.available;
  run('renderStatusCatalog()');
  const all = run('Object.keys(statusCatalog())');
  const listed = new Set([...ids(), ...availableIds(catalog())]);
  assert.deepEqual([...listed].sort(), clean(all).sort(), 'every offered item stays reachable');
  assert.deepEqual(ids(), ['project', 'context', 'weekly']);
  assert.equal(availability('context'), 'false');
  assert.equal(availability('weekly'), 'false');
  Object.assign(context.state, { contextUsedTokens: 0, contextWindowTokens: 100, weeklyUsedPercent: 0 });
  run('renderStatusCatalog()');
  assert.deepEqual(ids(), ['project', 'context', 'weekly']);
  assert.equal(availability('context'), 'true');
  assert.equal(availability('weekly'), 'true');
  assert.deepEqual(clean(context.state.performerStatusItems), ['project', 'context', 'weekly']);
});

test("native drag inserts before/after target and ignores external drags", () => {
  const { context, run, element, sent } = harness();
  context.source = element(); context.target = element();
  run('bindStatusDrag(source, "project", false); bindStatusDrag(target, "queue", false)');
  const data = new Map();
  const transfer = { setData: (key, value) => data.set(key, value), getData: key => data.get(key) };
  const event = { dataTransfer: transfer, clientX: 90, preventDefault() {}, stopPropagation() {} };
  context.target.handlers.drop(event);
  assert.equal(sent.length, 0);
  context.source.handlers.dragstart(event);
  context.target.handlers.dragover(event);
  assert.equal(context.target.classList.contains('status-drop-after'), true);
  context.target.handlers.drop(event);
  assert.deepEqual(sent.at(-1).items, ['branch', 'queue', 'project']);
  run('reorderStatus("project", "branch", false)');
  assert.deepEqual(sent.at(-1).items, ['project', 'branch', 'queue']);
  run('moveStatus("project", -1)');
  assert.equal(sent.length, 2);
});

test("live labels distinguish absent values, zero usage, selected model and elapsed time", () => {
  const { run, context } = harness();
  assert.match(run('statusLabel("weekly")'), /—/);
  context.state.weeklyUsedPercent = 0;
  assert.match(run('statusLabel("weekly")'), /0%/);
  context.state.model = 'chosen-model';
  assert.equal(run('statusLabel("model")'), 'Model chosen-model');
  assert.equal(run('statusLabel("elapsed")'), 'Elapsed —');
  context.state.running = true; context.state.runStartedAt = Date.now() - 5000;
  assert.doesNotMatch(run('statusLabel("elapsed")'), /—/);
  context.state.contextWindowTokens = 0; context.state.contextUsedTokens = 0;
  assert.match(run('statusLabel("context")'), /Ctx left —/);
  context.nativeGoal = { tokensUsed: 0, timeUsedSeconds: 0, status: 'active' };
  assert.equal(run('statusLabel("goalTokens")'), 'Goal used 0 tokens');
  assert.match(run('statusLabel("goalBudget")'), /—/);
  context.state.workUnitsKnown = false;
  assert.match(run('statusLabel("agents")'), /—/);
  context.state.running = false;
  assert.equal(run('statusLabel("status")'), 'Idle');
  context.state.running = true;
  assert.equal(run('statusLabel("status")'), 'Running');
  context.state.pendingDecisionRunId = 'pending-run';
  assert.equal(run('statusLabel("status")'), 'Awaiting input');
  context.state.pendingDecisionRunId = undefined;
  context.state.running = false;
  context.state.runtimeAvailable = false;
  assert.equal(run('statusLabel("status")'), 'Offline');
  context.currentCapabilities = () => ({});
  assert.equal(run('statusLabel("model")'), 'Model Unknown');
  context.state.title = 'my-long-agent-name';
  context.state.projectName = 'my-long-project-name';
  assert.equal(run('statusLabel("agent")'), context.state.title);
  assert.equal(run('statusLabel("project")'), 'Home');
});

test("5-hour used/remaining items are selectable and calculated", () => {
  const { run, context, sent } = harness();
  run('setStatusItems(["fiveHour", "fiveHourRemaining"])');
  assert.deepEqual(sent.at(-1).items, ['fiveHour', 'fiveHourRemaining']);
  context.state.fiveHourUsedPercent = 25;
  assert.equal(run('statusLabel("fiveHour")'), '5h used 25%');
  assert.equal(run('statusLabel("fiveHourRemaining")'), '5h left 75%');
  context.state.fiveHourUsedPercent = undefined;
  assert.equal(run('statusLabel("fiveHour")'), '5h used —');
  assert.equal(run('statusLabel("fiveHourRemaining")'), '5h left —');
});

test("5-hour and weekly reset items show the provider-reported refill time", () => {
  const { run, context, sent } = harness();
  run('setStatusItems(["fiveHourReset", "weeklyReset"])');
  assert.deepEqual(sent.at(-1).items, ['fiveHourReset', 'weeklyReset']);
  assert.equal(run('statusItemAvailable("fiveHourReset")'), false);
  assert.equal(run('statusLabel("fiveHourReset")'), '5h resets —');
  const later = new Date(Date.now() + 2 * 60 * 60 * 1000);
  context.state.fiveHourResetsAt = later.getTime() / 1000;
  assert.equal(run('statusItemAvailable("fiveHourReset")'), true);
  assert.match(run('statusLabel("fiveHourReset")'), later.toDateString() === new Date().toDateString()
    ? /^5h resets \d{2}:\d{2}/ : /^5h resets .+\d{2}:\d{2}/);
  context.state.weeklyResetsAt = (Date.now() + 3 * 24 * 60 * 60 * 1000) / 1000;
  assert.match(run('statusLabel("weeklyReset")'), /^Wk resets .*\d.*\d{2}:\d{2}/);
  context.state.weeklyResetsAt = (Date.now() - 1000) / 1000;
  assert.equal(run('statusLabel("weeklyReset")'), 'Wk resets passed');
});

test("Content and Weekly used/remaining items are independently selectable and calculated", () => {
  const { run, context, sent } = harness();
  run('setStatusItems(["contextUsed", "context", "weekly", "weeklyRemaining"])');
  assert.deepEqual(sent.at(-1).items, ['contextUsed', 'context', 'weekly', 'weeklyRemaining']);
  Object.assign(context.state, { contextUsedTokens: 54_264, contextWindowTokens: 258_400, weeklyUsedPercent: 12.5 });
  assert.equal(run('statusLabel("contextUsed")'), 'Ctx used 54,264 tokens');
  assert.equal(run('statusLabel("context")'), 'Ctx left 79%');
  assert.equal(run('statusLabel("weekly")'), 'Wk used 12.5%');
  assert.equal(run('statusLabel("weeklyRemaining")'), 'Wk left 87.5%');
  context.state.contextUsedTokens = undefined;
  assert.equal(run('statusLabel("contextUsed")'), 'Ctx used — tokens');
  assert.equal(run('statusLabel("context")'), 'Ctx left —');
  assert.equal(run('statusLabel("weeklyRemaining")'), 'Wk left 87.5%');
  context.state.weeklyUsedPercent = undefined;
  assert.equal(run('statusLabel("weeklyRemaining")'), 'Wk left —');
  context.state.contextUsedTokens = 0;
  assert.equal(run('statusLabel("contextUsed")'), 'Ctx used 0 tokens');
  assert.equal(run('statusLabel("context")'), 'Ctx left 100%');
  for (const used of [0, 100]) {
    context.state.weeklyUsedPercent = used;
    assert.equal(run('statusLabel("weekly")'), `Wk used ${used}%`);
    assert.equal(run('statusLabel("weeklyRemaining")'), `Wk left ${100 - used}%`);
  }
  context.state.contextUsedTokens = 300_000;
  assert.equal(run('statusLabel("context")'), 'Ctx left 0%');
  assert.equal(run('statusLabel("contextUsed")'), 'Ctx used 300,000 tokens');
  for (const window of [0, undefined]) {
    context.state.contextWindowTokens = window;
    assert.equal(run('statusLabel("context")'), 'Ctx left —');
    assert.equal(run('statusLabel("contextUsed")'), 'Ctx used 300,000 tokens');
    assert.equal(run('statusLabel("contextWindow")'), 'Ctx window — tokens');
  }
  context.state.branch = 'feature/status';
  assert.equal(run('statusLabel("branch")'), 'feature/status');
  context.state.branch = undefined;
  assert.equal(run('statusLabel("branch")'), '—');
});

test("Content percentage and token counts remain separate through selection and missing data", () => {
  const { run, context, sent } = harness();
  const items = ['weekly', 'contextRemainingTokens', 'contextUsed', 'branch', 'context', 'contextUsedPercent'];
  context.items = items;
  run('setStatusItems(items)');
  assert.deepEqual(sent.at(-1).items, items);
  Object.assign(context.state, { contextUsedTokens: 25, contextWindowTokens: 100 });
  assert.equal(run('statusLabel("context")'), 'Ctx left 75%');
  assert.equal(run('statusLabel("contextUsed")'), 'Ctx used 25 tokens');
  assert.equal(run('statusLabel("contextRemainingTokens")'), 'Ctx left 75 tokens');
  assert.equal(run('statusLabel("contextUsedPercent")'), 'Ctx used 25%');
  context.state.contextUsedTokens = 150;
  assert.equal(run('statusLabel("contextRemainingTokens")'), 'Ctx left 0 tokens');
  assert.equal(run('statusLabel("contextUsedPercent")'), 'Ctx used 150%');
  context.state.contextUsedTokens = 0;
  assert.equal(run('statusLabel("contextRemainingTokens")'), 'Ctx left 100 tokens');
  assert.equal(run('statusLabel("contextUsedPercent")'), 'Ctx used 0%');
  for (const window of [undefined, 0]) {
    context.state.contextWindowTokens = window;
    assert.equal(run('statusLabel("contextRemainingTokens")'), 'Ctx left — tokens');
    assert.equal(run('statusLabel("contextUsedPercent")'), 'Ctx used —');
    assert.equal(run('statusLabel("contextUsed")'), 'Ctx used 0 tokens');
  }
  context.state.contextWindowTokens = 100;
  context.state.contextUsedTokens = undefined;
  assert.equal(run('statusLabel("contextRemainingTokens")'), 'Ctx left — tokens');
  assert.equal(run('statusLabel("contextUsedPercent")'), 'Ctx used —');
});

test("usage updates preserve unknown Content values and independent Weekly data", () => {
  const { run, context } = harness();
  run(section('  function safePercentOrUndefined(', '  function normalizeSettingValue('));
  const update = section('      case "context.usage":', '      case "run.activity":');
  context.message = { type: 'context.usage', usedTokens: -1, contextWindowTokens: 100, weeklyUsedPercent: 25 };
  run('switch (message.type) {\n' + update + '\n}');
  assert.equal(run('statusLabel("context")'), 'Ctx left —');
  assert.equal(run('statusLabel("contextUsed")'), 'Ctx used — tokens');
  assert.equal(run('statusLabel("weeklyRemaining")'), 'Wk left 75%');
  context.message = { type: 'context.usage', usedTokens: 0, contextWindowTokens: 100 };
  run('switch (message.type) {\n' + update + '\n}');
  assert.equal(run('statusLabel("context")'), 'Ctx left 100%');
  assert.equal(run('statusLabel("weekly")'), 'Wk used —');
  assert.equal(run('statusLabel("weeklyRemaining")'), 'Wk left —');
});

async function load(relative) {
  const output = await build({ entryPoints: [new URL('../../' + relative, import.meta.url).pathname], bundle: true, write: false, platform: 'node', format: 'esm' });
  return import('data:text/javascript;base64,' + Buffer.from(output.outputFiles[0].text).toString('base64'));
}

test("host config and protocol accept the complete catalog and reject malformed messages", async () => {
  const { resolveStatusItems } = await load('src/core/config/resolver.ts');
  const { parseClientMessage } = await load('src/protocol/validator.ts');
  const { run } = harness();
  const catalog = clean(run('Object.keys(statusCatalog())'));
  assert.deepEqual(resolveStatusItems(catalog), catalog);
  assert.deepEqual(resolveStatusItems([]), []);
  assert.deepEqual(resolveStatusItems(['queue', 'bad', 'queue', 'elapsed']), ['queue', 'elapsed']);
  assert.equal(parseClientMessage({ type: 'status.reorder', items: ['queue', 'queue'] }), undefined);
  assert.equal(parseClientMessage({ type: 'status.reorder', items: ['bad'] }), undefined);
  assert.deepEqual(parseClientMessage({ type: 'status.reorder', items: [] }).items, []);
  // The former scope field is ignored: one list remains (conductor removed 2026-12-20).
  assert.deepEqual(parseClientMessage({ type: 'status.reorder', items: ['queue'], scope: 'performer' }), { type: 'status.reorder', items: ['queue'] });
  assert.deepEqual(parseClientMessage({ type: 'status.reorder', items: catalog }).items, catalog);
  const manifest = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.deepEqual([...manifest.contributes.configuration.properties['agentFactory.mainChat.statusItems'].items.enum].sort(), catalog.sort());
});

test("host initialization replaces stale restored selection, including an intentionally empty bar", () => {
  const { run, context } = harness();
  context.document.body = { dataset: {} };
  context.state.secureMessageIds = [];
  Object.assign(context, {
    message: { type: 'host.initialize', statusItems: [], runtimeAvailable: true, running: false, role: 'main', model: '', taskMode: 'work', queueCount: 0 },
    normalizeModel: value => value || '', normalizeSettingValue: value => value,
    businessModeNames: { normal: "Normal" },
    settingOptions: { reasoning: [] }, safePercentOrUndefined: () => undefined, safeResetsAtOrUndefined: () => undefined,
    safeCount: value => Number.isInteger(value) ? value : 0,
    currentTaskFlows: () => [], updateModeControls() {}, renderTimeline() {}, updateRunControls() {}
  });
  const initialize = section('      case "host.initialize":', '      case "syntax.theme":');
  run('switch (message.type) {\n' + initialize + '\n}');
  assert.deepEqual(clean(context.state.statusItems), []);
  context.message.statusItems = ['elapsed', 'branch'];
  run('switch (message.type) {\n' + initialize + '\n}');
  assert.deepEqual(clean(context.state.statusItems), ['elapsed', 'branch']);
});

test("catalog dragging uses vertical insertion and cancelled dragging clears the drop target", () => {
  const { context, run, element, sent } = harness();
  context.source = element(); context.target = element();
  run('bindStatusDrag(source, "queue", true); bindStatusDrag(target, "project", true)');
  const data = new Map();
  const event = { clientY: 5, dataTransfer: { setData: (key, value) => data.set(key, value), getData: key => data.get(key) }, preventDefault() {}, stopPropagation() {} };
  context.source.handlers.dragstart(event);
  context.target.handlers.dragover(event);
  assert.equal(context.target.classList.contains('status-drop-before'), true);
  context.source.handlers.dragend();
  assert.equal(context.target.classList.contains('status-drop-before'), false);
  assert.equal(sent.length, 0);
  context.source.handlers.dragstart(event);
  context.target.handlers.drop(event);
  assert.deepEqual(sent.at(-1).items, ['queue', 'project', 'branch']);
});



test("the host's performer list has its own defaults until it is saved once", async () => {
  const { resolvePerformerStatusItems } = await importTypeScript("src/core/config/resolver.ts");
  const defaults = ["status", "project", "branch", "elapsed", "context", "fiveHourRemaining", "weeklyRemaining"];
  assert.deepEqual(resolvePerformerStatusItems(undefined), defaults);
  assert.deepEqual(resolvePerformerStatusItems(["model", "agents", "bad"]), ["model", "agents"], "owner chats keep the Work-unit item that opens their menu");
  assert.deepEqual(resolvePerformerStatusItems(["bad"]), defaults, "a list of only unknown items falls back to the defaults");
  assert.deepEqual(resolvePerformerStatusItems([]), []);
  const manifest = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
  assert.deepEqual(manifest.contributes.configuration.properties["agentFactory.mainChat.performerStatusItems"].default, defaults);
});
