import * as vscode from "vscode";

// Editor commands act on the active group. Serialize navigation across chats and control-center screens.
let navigation: Promise<unknown> = Promise.resolve();

async function focusGroup(group: vscode.TabGroup): Promise<boolean> {
  const visited = new Set<vscode.TabGroup>();
  while (vscode.window.tabGroups.activeTabGroup !== group) {
    const active = vscode.window.tabGroups.activeTabGroup;
    if (!vscode.window.tabGroups.all.includes(group) || visited.has(active)) return false;
    visited.add(active);
    await vscode.commands.executeCommand("workbench.action.focusNextGroup");
    // Tab-group notifications cross the Extension Host boundary after the command returns.
    for (let waited = 0; vscode.window.tabGroups.activeTabGroup === active && waited < 1_000; waited += 20) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  return true;
}

async function selectTab(tab: vscode.Tab): Promise<boolean> {
  if (!tab.group.tabs.includes(tab) || !await focusGroup(tab.group)) return false;
  // Read the index after focusing: a serializer or the user may have changed the tabs while the command ran.
  const index = tab.group.tabs.indexOf(tab);
  if (index < 0) return false;
  if (!tab.isActive) {
    await vscode.commands.executeCommand("workbench.action.openEditorAtIndex", index);
    for (let waited = 0; !tab.isActive && tab.group.tabs.includes(tab) && waited < 1_000; waited += 20) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  return tab.isActive;
}

/**
 * Let VS Code revive its original editor, preserving its group, order and pinned/sticky state. Closing and
 * recreating a lazy webview loses that state and can even remove the split when it was the group's last tab.
 * Background queue recovery also needs a live panel; restore the selected editors after its serializer binds.
 */
export function restoreEditorTab(tab: vscode.Tab, ready: () => boolean, background: boolean, cancelled: () => boolean): Promise<void> {
  const operation = navigation.then(async () => {
    if (cancelled() || ready()) return;
    const originalGroup = vscode.window.tabGroups.activeTabGroup;
    const previous = tab.group.activeTab;
    try {
      if (!await selectTab(tab)) {
        if (ready() || cancelled() || !tab.group.tabs.includes(tab)) return;
        throw new Error("Unable to select the restored editor tab");
      }
      for (let waited = 0; !ready() && !cancelled() && waited < 10_000; waited += 100) {
        if (!tab.group.tabs.includes(tab)) return;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (!ready() && !cancelled()) throw new Error("The editor tab has not finished restoring; select it and try again");
    } finally {
      // Do not override a selection the user made while restoration was pending.
      if (background && !cancelled() && vscode.window.tabGroups.activeTabGroup === tab.group && tab.isActive) {
        if (previous && previous !== tab && tab.group.tabs.includes(previous)) await selectTab(previous);
        if (vscode.window.tabGroups.all.includes(originalGroup)) await focusGroup(originalGroup);
      }
    }
  });
  navigation = operation.catch(() => undefined);
  return operation;
}
