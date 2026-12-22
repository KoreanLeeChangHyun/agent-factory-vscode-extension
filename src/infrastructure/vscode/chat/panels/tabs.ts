/**
 * VS Code editor tabs of the chat panels (refactoring unit E6): which tab a panel owns, the tabs VS Code restored before
 * their panel revived, and closing stale restored copies of a chat. Moved from the panel manager unchanged.
 */
import * as vscode from "vscode";
import { LEGACY_CHAT_TITLES, PERFORMER_CHAT_TITLE, restoreChatState, type ChatPanelState } from "../../../../modules/chat-panels/index";
import { diagnostics } from "../../../../common/diagnostics";

const hostLog = diagnostics("host.chat");

export interface ChatPanelTabsPorts {
  /** The chat panel's view type. */
  readonly viewType: () => string;
  /** View types whose restored tabs mean the window restored a panel layout (chat and control center). */
  readonly layoutViewTypes: () => readonly string[];
  readonly panels: () => Iterable<{ readonly disposed?: boolean; readonly panel: vscode.WebviewPanel }>;
  /** A panel the manager already disposed. */
  readonly disposed: (panel: vscode.WebviewPanel) => boolean;
  readonly savedAgents: () => readonly ChatPanelState[];
  /** The owner chat's number (S001, …) once it has one. */
  readonly ownerNumber: (state: ChatPanelState) => string | undefined;
}

export class ChatPanelTabs {
  private readonly tabPanels = new WeakMap<vscode.Tab, vscode.WebviewPanel>();
  private readonly panelTabs = new WeakMap<vscode.WebviewPanel, vscode.Tab>();

  public constructor(private readonly ports: ChatPanelTabsPorts) {}

  /** The panel that captured this tab, if any. */
  public owner(tab: vscode.Tab): vscode.WebviewPanel | undefined {
    return this.tabPanels.get(tab);
  }

  /**
   * The chat's tab title: an owner's number first, so the tab names the owner the way the owner window and an `@S003`
   * mention do (사용자님 2026-12-22), then the chat's own title.
   */
  public title(state: ChatPanelState): string {
    const number = this.ports.ownerNumber(state);
    return number ? `${number} ${state.title}` : state.title;
  }

  /** Editor tabs titled as this chat, live or restored-but-not-revived. */
  public chatTabs(title: string): vscode.Tab[] {
    if (LEGACY_CHAT_TITLES.includes(title)) title = PERFORMER_CHAT_TITLE;
    const viewType = this.ports.viewType();
    return (vscode.window.tabGroups?.all ?? []).flatMap(group => group.tabs).filter(tab => {
      const type = (tab.input as { viewType?: unknown } | undefined)?.viewType;
      return typeof type === "string" && type.endsWith(viewType)
        && (tab.label === title || (title === PERFORMER_CHAT_TITLE && LEGACY_CHAT_TITLES.includes(tab.label)));
    });
  }

  /** Capture a panel's native tab while it is selected. Tab and panel activation notifications arrive separately:
   * a panel already bound to another surviving tab must never be mistaken for the newly selected tab. */
  public remember(panel: vscode.WebviewPanel, title?: string): void {
    if (this.ports.disposed(panel) || !panel.active) return;
    const previous = this.panelTabs.get(panel);
    if (previous?.group.tabs.includes(previous)) return;
    const tab = this.chatTabs(title ?? panel.title).find(candidate => candidate.isActive && candidate.group.viewColumn === panel.viewColumn);
    if (!tab) return;
    const owner = this.tabPanels.get(tab);
    if (owner && !this.ports.disposed(owner)) return;
    this.tabPanels.set(tab, panel);
    this.panelTabs.set(panel, tab);
  }

  /** Includes both lazy restored tabs and panels whose serializer has already run. */
  public hasRestoredLayout(): boolean {
    if ([...this.ports.panels()].some(panel => !panel.disposed)) return true;
    const views = this.ports.layoutViewTypes();
    return (vscode.window.tabGroups?.all ?? []).some(group => group.tabs.some(tab => {
      const type = (tab.input as { viewType?: unknown } | undefined)?.viewType;
      return views.some(view => type === view || type === `mainThreadWebview-${view}`);
    }));
  }

  /**
   * Tabs VS Code restored for this chat that no live panel backs yet. Tabs carry only a title, so a title another saved
   * chat shares, or more than one live panel with it, is ambiguous and yields none: nothing is closed or replaced then.
   */
  public restoredTabsOf(state: ChatPanelState, saved: readonly ChatPanelState[] = this.ports.savedAgents()): vscode.Tab[] {
    const title = restoreChatState(state).title, numbered = this.title({ ...state, title });
    if (!title) return [];
    // A numbered tab names exactly one owner; a tab from before the number carries only the title.
    const own = numbered === title ? [] : this.unbacked(numbered);
    return own.length || saved.filter(entry => entry.title === title).length > 1 ? own : this.unbacked(title);
  }

  /** The tabs with this label that no live panel backs. */
  private unbacked(title: string): vscode.Tab[] {
    const tabs = this.chatTabs(title);
    const live = [...this.ports.panels()].filter(panel => !panel.disposed && panel.panel.title === title);
    if (live.length > 1 || tabs.length <= live.length) return [];
    const own = live[0]?.panel;
    if (!own) return tabs;
    // The live panel's own tab is the one in its group with its active state; the others are stale.
    return tabs.filter(tab => tab.group.viewColumn !== own.viewColumn || tab.isActive !== own.active);
  }

  /** After a chat is bound, close stale restored copies of it that are not shown; a shown copy revives and merges itself. */
  /** `saved` is the sidebar list before binding: a fixed name must not hide that another chat shared its old one. */
  public async closeRestoredDuplicates(state: ChatPanelState, saved?: readonly ChatPanelState[]): Promise<void> {
    const stale = this.restoredTabsOf(state, saved).filter(tab => !tab.isActive);
    if (!stale.length) return;
    hostLog.info("tabs.duplicate.closed", { panelId: state.panelId, count: stale.length });
    await vscode.window.tabGroups.close(stale, true);
  }
}
