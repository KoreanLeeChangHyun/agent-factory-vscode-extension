/**
 * Diagnostics wiring for the Extension Host: the "Agent Factory" log output channel for people plus the
 * JSON-lines files under the extension's global storage for AI-driven debugging.
 */
import * as vscode from "vscode";
import { join } from "node:path";
import { setDiagnostics } from "../../common/diagnostics";
import { createDiagnosticsLog, DIAGNOSTICS_DIRECTORY, type DiagnosticsLog } from "../filesystem/diagnostics-file";

export { DIAGNOSTICS_DIRECTORY, type DiagnosticsLog };

/** Production wiring: the log channel plus files under `<globalStorage>/diagnostics/`, installed as the process-wide sink. */
export function installDiagnosticsLog(context: vscode.ExtensionContext): DiagnosticsLog {
  const root = context.globalStorageUri;
  const directory = join(root.scheme === "vscode-userdata" ? vscode.Uri.file(root.fsPath).fsPath : root.fsPath, DIAGNOSTICS_DIRECTORY);
  const channel = vscode.window.createOutputChannel("Agent Factory", { log: true });
  const log = createDiagnosticsLog({ directory, channel,
    openFile: async path => { await vscode.window.showTextDocument(vscode.Uri.file(path), { preview: false }).then(undefined, () => undefined); } });
  setDiagnostics(log.diagnostics);
  context.subscriptions.push(log);
  log.diagnostics.info("extension.activated", {
    version: context.extension?.packageJSON?.version, mode: context.extensionMode, directory,
    vscode: vscode.version, platform: process.platform, node: process.versions?.node
  });
  return log;
}
