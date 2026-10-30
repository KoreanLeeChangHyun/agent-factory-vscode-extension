import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createTypeScriptBuilder } from "../support/import-typescript.mjs";

const require = createRequire(import.meta.url);
const prepare = createTypeScriptBuilder({ format: "cjs", external: ["vscode"] });
const bundle = await prepare("src/infrastructure/vscode/windows/restored-editor-tab.ts");

function fixture({ delayed = false, opened } = {}) {
  const groups = [1, 2, 3].map(viewColumn => ({ viewColumn, tabs: [], get activeTab() { return this.tabs.find(tab => tab.isActive); } }));
  for (const group of groups) group.tabs = [0, 1, 2].map(index => ({ group, label: `${group.viewColumn}-${index}`, isActive: index === 0, isPinned: index === 1 }));
  let activeGroup = groups[0];
  const calls = [];
  const vscode = {
    window: { tabGroups: { all: groups, get activeTabGroup() { return activeGroup; } } },
    commands: { async executeCommand(command, index) {
      calls.push([command, index]);
      const apply = () => {
        if (command === "workbench.action.focusNextGroup") activeGroup = groups[(groups.indexOf(activeGroup) + 1) % groups.length];
        else {
          assert.equal(command, "workbench.action.openEditorAtIndex");
          for (const tab of activeGroup.tabs) tab.isActive = tab === activeGroup.tabs[index];
          opened?.(activeGroup.tabs[index]);
        }
      };
      if (delayed) setTimeout(apply, 0); else apply();
    } }
  };
  const module = { exports: {} };
  runInNewContext(bundle, { module, exports: module.exports, setTimeout: callback => setTimeout(callback, 0),
    require: name => name === "vscode" ? vscode : require(name) });
  return { groups, calls, restore: module.exports.restoreEditorTab, active: () => activeGroup,
    select(tab) { activeGroup = tab.group; for (const other of activeGroup.tabs) other.isActive = other === tab; } };
}

test("lazy restoration keeps the original group, order and pinned state across asynchronous host updates", async () => {
  let ready = false;
  const f = fixture({ delayed: true, opened: () => { ready = true; } });
  const target = f.groups[2].tabs[1], order = [...target.group.tabs];
  await f.restore(target, () => ready, false, () => false);
  assert.equal(f.active(), target.group);
  assert.equal(target.isActive, true);
  assert.equal(target.isPinned, true);
  assert.deepEqual(target.group.tabs, order);
});

test("background restoration returns both the target group's selection and original active group", async () => {
  let ready = false;
  const f = fixture({ delayed: true, opened: () => { ready = true; } });
  const target = f.groups[2].tabs[1], selected = target.group.activeTab, original = f.active();
  await f.restore(target, () => ready, true, () => false);
  assert.equal(f.active(), original);
  assert.equal(target.group.activeTab, selected);
  assert.equal(target.isActive, false);
});

test("a user selection made while the serializer is pending is preserved", async () => {
  let ready = false;
  const f = fixture({ opened: () => setTimeout(() => { f.select(f.groups[1].tabs[2]); ready = true; }, 0) });
  await f.restore(f.groups[2].tabs[1], () => ready, true, () => false);
  assert.equal(f.active(), f.groups[1]);
  assert.equal(f.groups[1].activeTab, f.groups[1].tabs[2]);
});

test("concurrent navigation requests serialize commands for different groups", async () => {
  const ready = new Set();
  const f = fixture({ delayed: true, opened: tab => ready.add(tab) });
  const first = f.groups[2].tabs[1], second = f.groups[1].tabs[2];
  await Promise.all([f.restore(first, () => ready.has(first), false, () => false), f.restore(second, () => ready.has(second), false, () => false)]);
  assert.ok(ready.has(first));
  assert.ok(ready.has(second));
  assert.equal(f.active(), second.group);
});

test("a slow or failed serializer leaves its tab intact and permits a retry", async () => {
  const f = fixture();
  const target = f.groups[2].tabs[1];
  await assert.rejects(f.restore(target, () => false, true, () => false), /not finished restoring/);
  assert.ok(target.group.tabs.includes(target));
  assert.equal(f.active(), f.groups[0]);
  await f.restore(target, () => target.isActive, false, () => false);
  assert.equal(target.isActive, true);
});

test("shutdown and an already restored panel require no editor commands", async () => {
  const f = fixture();
  await f.restore(f.groups[2].tabs[1], () => false, false, () => true);
  await f.restore(f.groups[2].tabs[1], () => true, false, () => false);
  assert.deepEqual(f.calls, []);
});
