/**
 * The control center's screens and tabs (refactoring unit 30 lane 5, moved from the control center window): the screen
 * list, their title keys, which editor shows a screen, the project and screen a restored tab binds to, and the keys
 * the window and the chat test bridge name a project's screen by. VS Code restores only the tabs that were open.
 */
import { isAbsolute, normalize, relative } from "node:path";

/** One fixed type so VS Code can restore the tab through a registered serializer; the project is bound in webview state. */
export const CONTROL_CENTER_VIEW_TYPE = "agentFactory.controlCenter";

/**
 * Project root of a restored tab. VS Code restores only tabs that were still open, so a tab the user closed never
 * reaches this point. The saved root must lie in a current workspace folder; an older state without a root is
 * bound only when the workspace has exactly one folder. Anything else is not guessed: the caller closes the tab.
 */
export function restoredControlCenterRoot(state: unknown, folders: readonly string[]): string | undefined {
  const saved = state && typeof state === "object" ? (state as Record<string, unknown>).projectRoot : undefined;
  if (saved === undefined) return folders.length === 1 ? folders[0] : undefined;
  if (typeof saved !== "string" || saved.length > 4096 || !isAbsolute(saved)) return undefined;
  const root = normalizedRoot(saved);
  return folders.some(folder => {
    const path = relative(normalize(folder), root);
    return path === "" || (!path.startsWith("..") && !isAbsolute(path));
  }) ? root : undefined;
}
/** Each control-center screen opens as its own editor tab per project. */
export const CONTROL_CENTER_VIEWS = ["home", "performers", "dashboard", "flow", "logs", "docs", "notes", "connections"] as const;
export type ControlCenterView = typeof CONTROL_CENTER_VIEWS[number];
export const VIEW_TITLES: Readonly<Record<ControlCenterView, string>> = { home: "control.home", performers: "work.title", dashboard: "dashboard.tab", flow: "work.title", logs: "logs.tab", docs: "docs.tab", notes: "notes.title", connections: "connections.title" };
/** The editor that shows a view: "performers" opens the work screen, and the logs are a tab of the dashboard. */
export const workView = (view: ControlCenterView): ControlCenterView => view === "performers" ? "flow" : view === "logs" ? "dashboard" : view;
/** The screen a restored tab showed; tabs saved before separate editors map from their visible section. */
export function restoredControlCenterView(state: unknown): ControlCenterView {
  const saved = state && typeof state === "object" ? state as Record<string, unknown> : {};
  if (saved.notesVisible === true) return "notes";
  if (saved.controlView === "usage") return "dashboard";
  // The tool catalog moved into the settings home.
  if (saved.controlView === "tools") return "home";
  if (CONTROL_CENTER_VIEWS.includes(saved.controlView as ControlCenterView)) return workView(saved.controlView as ControlCenterView);
  return saved.flowsVisible === true ? "flow" : saved.usageVisible === true || saved.logsVisible === true ? "dashboard" : "flow";
}
export function normalizedRoot(root: string): string {
  const value = normalize(root);
  let end = value.length;
  while (end > 1 && (value[end - 1] === "/" || value[end - 1] === "\\") && !/[\n\r\u2028\u2029]/.test(value[end - 2]!)) end--;
  return value.slice(0, end);
}
export const centerKey = (root: string, view: ControlCenterView) => normalizedRoot(root) + "\0" + workView(view);
export const debugTargetId = (root: string, view: ControlCenterView) => `control-center:${view}:${root}`;
