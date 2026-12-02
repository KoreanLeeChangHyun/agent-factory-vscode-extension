import type * as vscode from "vscode";
import type { PanelReviver } from "../../../../modules/chat-panels/index";

export class ChatPanelSerializer implements vscode.WebviewPanelSerializer {
  public constructor(private readonly panels: PanelReviver<vscode.WebviewPanel>) {}

  public async deserializeWebviewPanel(
    panel: vscode.WebviewPanel,
    state: unknown
  ): Promise<void> {
    await this.panels.revive(panel, state);
  }
}
