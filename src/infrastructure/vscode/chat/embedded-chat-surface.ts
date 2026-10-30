import * as vscode from "vscode";

/** A chat's view endpoint without an editor tab. Its controller and durable identity are unchanged. */
export class EmbeddedChatSurface {
  private readonly disposed = new vscode.EventEmitter<void>();
  private readonly changed = new vscode.EventEmitter<vscode.WebviewPanelOnDidChangeViewStateEvent>();
  private readonly received = new vscode.EventEmitter<unknown>();
  private closed = false;
  public readonly panel: vscode.WebviewPanel;
  public constructor(host: vscode.WebviewPanel, post: (message: unknown) => Promise<boolean>) {
    const webview = {
      html: "", options: {}, cspSource: host.webview.cspSource,
      asWebviewUri: (uri: vscode.Uri) => host.webview.asWebviewUri(uri),
      postMessage: post, onDidReceiveMessage: this.received.event
    };
    this.panel = {
      webview, title: "", viewType: "agentFactory.embeddedChat", iconPath: undefined,
      options: { enableFindWidget: true }, active: false, visible: false,
      viewColumn: host.viewColumn, onDidDispose: this.disposed.event, onDidChangeViewState: this.changed.event,
      reveal: () => {}, dispose: () => this.dispose()
    } as unknown as vscode.WebviewPanel;
  }
  public dispose(): void { if (this.closed) return; this.closed = true; this.disposed.fire(); this.disposed.dispose(); this.changed.dispose(); this.received.dispose(); }
}
