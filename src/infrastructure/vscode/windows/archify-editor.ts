import * as vscode from "vscode";
import { randomUUID } from "node:crypto";
import { basename, dirname, extname, join } from "node:path";
import { readFile } from "node:fs/promises";
import { ArchifyClient, ArchifyPreview, ArchifyRenderError } from "../../agent-factory/projects/archify-client";
import { ArchifyHostCondition, ArchifyProblemReport, archifyProblems } from "./archify-problems";
import { showPanelLoading, withPageLoader } from "../webview-loading";
import { locateAgentFactoryExec } from "../../agent-factory/plugin/plugin-locator";
import { developmentPluginRoot, runtimeExecOverride } from "../../agent-factory/plugin/development-plugin";
import { defaultPythonCommand, runtimeEnvironment } from "../../agent-factory/providers/setup/process-environment";
import { configuredDevelopmentPluginRoot, effectiveFactoryPaths } from "../settings/provider-settings";

export const ARCHIFY_VIEW_TYPE = "agentFactory.archify";

export interface ArchifyRenderer {
  preview(text: string, viewer?: boolean): Promise<ArchifyPreview>;
}

/** Where each diagram's camera and selection survive closing and reopening; VS Code's workspace Memento in production. */
export interface ArchifyViewStates {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}

/** What the official viewer exposes about one diagram's view: its URL fragment (focus, relation, route, lens) and camera. */
export interface ArchifyViewState {
  readonly hash: string;
  /** Zoom and the diagram (viewBox) point at the panel centre, independent of the panel's pixel size. */
  readonly camera: { readonly scale: number; readonly cx: number; readonly cy: number; readonly mode: string };
}

const VIEW_STATES_KEY = "agentFactory.archify.viewStates";
const VIEW_STATE_LIMIT = 100;
const EXPORT_LIMIT = 512 * 1024 * 1024;

/** Accepts only the shape the viewer bridge reports, so a webview cannot grow the Memento with arbitrary data. */
export function archifyViewState(value: unknown): ArchifyViewState | undefined {
  const state = value as { hash?: unknown; camera?: Record<string, unknown> } | undefined;
  const camera = state?.camera;
  if (typeof state?.hash !== "string" || state.hash.length > 2048 || (state.hash && !/^#[^\s"'<>`]*$/.test(state.hash))) return undefined;
  if (!camera || !["scale", "cx", "cy"].every(key => typeof camera[key] === "number" && Number.isFinite(camera[key]))) return undefined;
  if (typeof camera.mode !== "string" || !/^[a-z]{1,16}$/.test(camera.mode)) return undefined;
  return { hash: state.hash, camera: { scale: Math.min(3, Math.max(1, camera.scale as number)), cx: camera.cx as number, cy: camera.cy as number, mode: camera.mode } };
}

/**
 * The pinned official viewer as this webview's document. Its scripts run only under the per-load nonce; the exact
 * script layout of Archify 3.0.1 (two inline scripts and one JSON block) is required, so markup that the renderer did
 * not produce never gains a nonce. The bridge runs first; Agent Factory's source/refresh actions join the toolbar.
 */
export function archifyViewerHtml(official: string, page: { nonce: string; cspSource: string; bridgeUri: string; problemsUri: string; styleUri: string; config: unknown }): string {
  const scripts = official.match(/<script\b[^>]*>/gi) ?? [];
  if (scripts.length !== 3 || scripts.filter(tag => tag === "<script>").length !== 2 || !scripts.includes('<script id="archify-i18n-data" type="application/json">')
    || (official.match(/<head>/gi) ?? []).length !== 1 || (official.match(/<div class="toolbar" role="toolbar"[^>]*>/g) ?? []).length !== 1) {
    throw new Error("Archify viewer output does not match the pinned renderer layout.");
  }
  const csp = ["default-src 'none'", "img-src data: blob:", "media-src blob:", "font-src data:", `style-src ${page.cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${page.nonce}'`, "connect-src 'none'", "worker-src 'none'", "frame-src 'none'", "base-uri 'none'", "form-action 'none'"].join("; ");
  const config = JSON.stringify(page.config).replace(/</g, "\\u003c");
  const head = `<meta http-equiv="Content-Security-Policy" content="${csp}"><link rel="stylesheet" href="${page.styleUri}">`
    + `<script type="application/json" id="agent-factory-archify">${config}</script><script nonce="${page.nonce}" src="${page.problemsUri}"></script>`
    + `<script nonce="${page.nonce}" src="${page.bridgeUri}"></script>`;
  const actions = '<div class="toolbar-group agent-factory-actions" role="group" aria-label="Agent Factory">'
    + '<button id="agent-factory-source" type="button" title="원문 JSON을 옆에 엽니다">원문 편집</button>'
    + '<button id="agent-factory-refresh" type="button" title="원문으로 도표를 다시 그립니다">새로고침</button>'
    + '<span id="agent-factory-status" role="status" aria-live="polite" hidden></span></div>';
  return official.replace(/<script>/g, () => `<script nonce="${page.nonce}">`)
    .replace(/<head>/i, match => match + head)
    .replace(/<div class="toolbar" role="toolbar"[^>]*>/, match => match + actions);
}

/** Explicit suffixes opt into this viewer; ordinary .json files keep the text editor. */
export function isArchifyFile(path: string): boolean {
  return /\.(?:archify|architecture|sequence|erd)\.json$/i.test(path);
}

/** The bound plugin's scripts directory (where exec.py, archify.py live), located like the chat runtime. */
export async function pluginScriptsDirectory(context: vscode.ExtensionContext): Promise<string> {
  const development = context.extensionMode === vscode.ExtensionMode.Development;
  const settings = vscode.workspace.getConfiguration("agentFactory.mainChat");
  const root = developmentPluginRoot(development, process.env, configuredDevelopmentPluginRoot());
  const location = await locateAgentFactoryExec({
    configuredPath: runtimeExecOverride(development, root, settings.get<string>("runtimeExecPath")),
    requiredVersion: context.extension.packageJSON.version as string
  });
  if (!location.available) throw new Error(location.diagnostic);
  return dirname(location.execPath);
}

export class ArchifyEditor implements vscode.CustomTextEditorProvider {
  /** One pinned renderer per host, shared by the diagram editor and the control center's document viewer. */
  static renderer?: ArchifyRenderer;

  constructor(private readonly extensionUri: vscode.Uri, private readonly renderer: ArchifyRenderer, private readonly states?: ArchifyViewStates,
    private readonly diagnostics?: vscode.DiagnosticCollection) {}

  static register(context: vscode.ExtensionContext): void {
    const renderer = new ArchifyClient(async () => {
      return { script: join(await pluginScriptsDirectory(context), "archify.py"),
        python: effectiveFactoryPaths().python || defaultPythonCommand(), environment: runtimeEnvironment() };
    });
    ArchifyEditor.renderer = renderer;
    const diagnostics = vscode.languages.createDiagnosticCollection("archify");
    context.subscriptions.push(renderer, diagnostics, vscode.window.registerCustomEditorProvider(
      ARCHIFY_VIEW_TYPE, new ArchifyEditor(context.extensionUri, renderer, context.workspaceState, diagnostics),
      { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }
    ));
  }

  private viewState(key: string): ArchifyViewState | undefined {
    return this.states?.get<Record<string, { state: ArchifyViewState; at: number }>>(VIEW_STATES_KEY)?.[key]?.state;
  }

  /** Newest diagrams win: the store keeps a bounded number so it cannot grow with every file ever opened. */
  private async saveViewState(key: string, state: ArchifyViewState): Promise<void> {
    if (!this.states) return;
    const all = { ...this.states.get<Record<string, { state: ArchifyViewState; at: number }>>(VIEW_STATES_KEY) ?? {}, [key]: { state, at: Date.now() } };
    const kept = Object.entries(all).sort(([, a], [, b]) => b.at - a.at).slice(0, VIEW_STATE_LIMIT);
    await this.states.update(VIEW_STATES_KEY, Object.fromEntries(kept));
  }

  /** The JSON's findings in the Problems panel and as squiggles in the source editor; cleared once it renders. */
  private report(document: vscode.TextDocument, report?: ArchifyProblemReport): void {
    if (!this.diagnostics) return;
    if (!report?.content) { this.diagnostics.delete(document.uri); return; }
    this.diagnostics.set(document.uri, report.problems.map(problem => {
      const span = problem.span ?? { line: 0, character: 0, endLine: 0, endCharacter: 0 };
      const diagnostic = new vscode.Diagnostic(new vscode.Range(span.line, span.character, span.endLine, span.endCharacter),
        problem.message, vscode.DiagnosticSeverity.Error);
      diagnostic.source = "Archify";
      return diagnostic;
    }));
  }

  async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "static")]
    };
    // The tab shows the loading screen while the template is read and the diagram is prepared.
    showPanelLoading(panel);
    const resource = (path: string) => panel.webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "static", ...path.split("/"))).toString();
    const template = await readFile(vscode.Uri.joinPath(this.extensionUri, "templates", "archify.html").fsPath, "utf8");
    const key = document.uri.toString();
    // The status page shows preparation and errors; a rendered diagram replaces it with the official viewer.
    let page: "status" | "viewer" | "erd" = "status";
    const showStatus = () => {
      page = "status";
      let html = template;
      const nonce = randomUUID();
      for (const [name, value] of Object.entries({ nonce, cspSource: panel.webview.cspSource,
        styleUri: resource("css/archify.css"), scriptUri: resource("js/archify.js"), problemsUri: resource("js/archify-problems.js") })) html = html.replaceAll(`{{${name}}}`, value);
      panel.webview.html = withPageLoader(html, nonce, panel.webview);
    };
    const showViewer = (official: string) => {
      const theme = vscode.window.activeColorTheme.kind;
      const html = archifyViewerHtml(official, { nonce: randomUUID(), cspSource: panel.webview.cspSource,
        bridgeUri: resource("js/archify-viewer.js"), problemsUri: resource("js/archify-problems.js"), styleUri: resource("css/archify-viewer.css"),
        config: { theme: theme === vscode.ColorThemeKind.Light || theme === vscode.ColorThemeKind.HighContrastLight ? "light" : "dark", state: this.viewState(key) ?? null } });
      page = "viewer";
      panel.webview.html = html;
    };
    const showErd = async () => {
      let html = await readFile(vscode.Uri.joinPath(this.extensionUri, "templates", "erd.html").fsPath, "utf8");
      const nonce = randomUUID();
      for (const [name, value] of Object.entries({ nonce, cspSource: panel.webview.cspSource,
        styleUri: resource("css/erd-viewer.css"), scriptUri: resource("js/erd-viewer.js"), svgScriptUri: resource("js/archify-svg.js"),
        problemsUri: resource("js/archify-problems.js") })) html = html.replaceAll(`{{${name}}}`, value);
      page = "erd";
      panel.webview.html = withPageLoader(html, nonce, panel.webview);
    };
    let version = 0, closed = false;
    // Serializing one panel coalesces saves and prevents older renders from replacing newer content.
    let running = false, requested = false;
    const update = async () => {
      requested = true;
      if (running) { version++; return; }
      running = true;
      try {
        while (requested && !closed) {
          requested = false;
          const current = ++version;
          await panel.webview.postMessage({ type: "loading" });
          let text = "";
          try {
            if (!vscode.workspace.isTrusted) throw new ArchifyHostCondition("신뢰할 수 있는 작업 영역에서 도표를 열어 주십시오.");
            if (!isArchifyFile(document.uri.fsPath)) throw new ArchifyHostCondition("도표 파일 이름은 .archify.json, .architecture.json, .sequence.json 또는 .erd.json으로 끝나야 합니다.");
            text = document.getText();
            const data = JSON.parse(text) as { diagram_type?: unknown };
            if (!data || !["architecture", "sequence", "erd"].includes(String(data.diagram_type))) {
              const message = "지원하는 diagram_type은 architecture, sequence, erd입니다.";
              throw new ArchifyRenderError(message, [{ message, subject: { path: "/diagram_type" } }]);
            }
            const preview = await this.renderer.preview(text, true);
            if (!closed && current === version) {
              this.report(document);
              if (preview.type === "erd") {
                if (page !== "erd") await showErd();
                else {
                  const { type: diagramType, ...content } = preview;
                  await panel.webview.postMessage({ type: "diagram", diagramType, ...content });
                }
              } else showViewer(preview.html ?? "");
            }
          } catch (error) {
            if (closed || current !== version) continue;
            const report = archifyProblems(error, text);
            this.report(document, report);
            // A drawn diagram stays, dimmed under the findings, so the author still sees what the last good JSON drew.
            await panel.webview.postMessage({ type: "error", message: report.summary,
              problems: report.problems.map(problem => ({ message: problem.message,
                line: problem.span ? problem.span.line + 1 : undefined, column: problem.span ? problem.span.character + 1 : undefined })) });
          }
        }
      } finally { running = false; }
    };
    const exported = async (filename: unknown, data: unknown) => {
      // VS Code transfers typed arrays and ArrayBuffers; both are checked without relying on one realm's constructors.
      const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : Object.prototype.toString.call(data) === "[object ArrayBuffer]" ? new Uint8Array(data as ArrayBuffer) : undefined;
      if (typeof filename !== "string" || !/^[\w][\w .()-]{0,127}$/.test(filename) || !bytes || bytes.byteLength > EXPORT_LIMIT) return;
      const parent = dirname(document.uri.fsPath), artifact = dirname(parent);
      const domains: Record<string, string> = { ".svg": "media", ".png": "media", ".pdf": "output", ".html": "interactive", ".json": "diagram" };
      const directory = basename(parent) === "diagram" && basename(artifact) === "artifact" && basename(dirname(artifact)) === "docs"
        ? join(artifact, domains[extname(filename).toLowerCase()] ?? "other") : parent;
      const target = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.joinPath(vscode.Uri.file(directory), basename(filename)) });
      if (target) await vscode.workspace.fs.writeFile(target, bytes);
    };
    const listener = panel.webview.onDidReceiveMessage(message => {
      if (message?.type === "ready" || message?.type === "refresh") void update();
      if (message?.type === "source") void vscode.commands.executeCommand("vscode.openWith", document.uri, "default", vscode.ViewColumn.Beside);
      if (message?.type === "reveal" && Number.isInteger(message.line) && message.line >= 1 && message.line <= document.getText().split("\n").length) {
        const line = message.line - 1, character = Number.isInteger(message.column) && message.column >= 1 ? message.column - 1 : 0;
        void vscode.commands.executeCommand("vscode.openWith", document.uri, "default",
          { viewColumn: vscode.ViewColumn.Beside, selection: new vscode.Range(line, character, line, character) });
      }
      if (message?.type === "view.state" && page === "viewer") {
        const state = archifyViewState(message.state);
        if (state) void this.saveViewState(key, state);
      }
      if (message?.type === "export" && page !== "status") void exported(message.filename, message.data).catch(error => vscode.window.showErrorMessage(String(error)));
    });
    const save = vscode.workspace.onDidSaveTextDocument(saved => {
      if (saved.uri.toString() === document.uri.toString()) void update();
    });
    const theme = vscode.window.onDidChangeActiveColorTheme(() => panel.webview.postMessage({ type: "theme" }));
    panel.onDidDispose(() => { closed = true; version++; listener.dispose(); save.dispose(); theme.dispose(); this.report(document); });
    showStatus();
  }
}
