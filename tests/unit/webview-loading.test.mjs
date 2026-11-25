import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createTypeScriptBuilder } from "../support/import-typescript.mjs";

// Every Agent Factory editor tab shows the loading screen from the moment it opens: the host sets it synchronously,
// before reading any template, and the real page draws the same overlay until its first data.
const require = createRequire(import.meta.url);
const prepare = createTypeScriptBuilder({ format: "cjs", external: ["vscode"] });

function load(path, vscode) {
  const module = { exports: {} };
  return prepare(path).then(bundle => {
    runInNewContext(bundle, { module, exports: module.exports, Buffer, console, process, URL, setTimeout, clearTimeout,
      require: name => name === "vscode" ? vscode : require(name) });
    return module.exports;
  });
}

function mockVscode() {
  const created = [];
  const vscode = {
    ViewColumn: { Active: -1, Beside: -2 },
    env: { language: "ko" },
    Uri: { joinPath: (base, ...parts) => ({ fsPath: [base.fsPath, ...parts].join("/"), toString() { return this.fsPath; } }) },
    window: {
      createWebviewPanel(viewType, title, showOptions, options) {
        const disposeListeners = [];
        const panel = { viewType, title, showOptions, options, htmlHistory: [], webview: {
          cspSource: "vscode-resource:", asWebviewUri: uri => uri,
          set html(value) { panel.htmlHistory.push(value); }, get html() { return panel.htmlHistory.at(-1) ?? ""; },
          onDidReceiveMessage: () => ({ dispose() {} }), async postMessage() { return true; } },
          onDidDispose(listener) { disposeListeners.push(listener); return { dispose() {} }; },
          reveal() {}, dispose() { for (const listener of disposeListeners) listener(); } };
        created.push(panel);
        return panel;
      }
    },
    workspace: { fs: {} }
  };
  return { vscode, created };
}

test("the host's first document is a self-contained, script-free loading screen in the host language", async () => {
  const { vscode } = mockVscode();
  const loading = await load("src/infrastructure/vscode/webview-loading.ts", vscode);
  const html = loading.loadingDocument("n0nce", { language: "ko", loading: "불러오는 중…", slow: "불러오기가 늦어지고 있습니다…" });
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; style-src 'nonce-n0nce'; script-src 'none';"/);
  assert.match(html, /<style nonce="n0nce">/);
  assert.doesNotMatch(html, /<script|<link|\ssrc=|\shref=|@import|url\(/, "No external resource or script");
  assert.match(html, /id="af-page-loader" lang="ko" role="status" aria-live="polite" aria-busy="true" data-timer="css"/);
  assert.match(html, /class="af-page-loader-label">불러오는 중…</);
  assert.match(html, /class="af-page-loader-slow">불러오기가 늦어지고 있습니다…</);
  // The slow notice swaps after 8 s without script; reduced motion stops the breathing dot.
  assert.match(html, /af-page-loader-hide 0s linear 8s forwards/);
  assert.match(html, /prefers-reduced-motion:reduce\)\{#af-page-loader \.af-page-loader-dot\{animation:none/);
  assert.match(loading.loadingDocument('a"b<', { language: "ko", loading: "<x>", slow: "&" }), /nonce="a&quot;b&lt;".*&lt;x&gt;.*&amp;/s, "Escaped");
  assert.equal(loading.PAGE_LOADING_SLOW_MS, 8000);
});

test("createLoadingWebviewPanel sets the loading screen in the same turn as createWebviewPanel", async () => {
  const { vscode, created } = mockVscode();
  const loading = await load("src/infrastructure/vscode/webview-loading.ts", vscode);
  const panel = loading.createLoadingWebviewPanel("agentFactory.test", "Title", { viewColumn: -1, preserveFocus: true }, { enableScripts: true });
  assert.equal(created.length, 1);
  assert.deepEqual(panel.showOptions, { viewColumn: -1, preserveFocus: true });
  assert.equal(panel.htmlHistory.length, 1);
  assert.match(panel.webview.html, /id="af-page-loader"/);
  // VS Code's display language (ko here) from the shared messages; English otherwise.
  assert.match(panel.webview.html, /lang="ko".*class="af-page-loader-label">불러오는 중…<.*class="af-page-loader-slow">불러오기가 늦어지고 있습니다…</s);
  vscode.env.language = "en-US";
  assert.match(loading.loadingDocument(), /lang="en".*class="af-page-loader-label">Loading…<.*class="af-page-loader-slow">Loading is taking longer than usual…</s);
});

test("the real page draws the same overlay first and keeps counting toward the slow notice from the tab's first screen", async () => {
  const { vscode } = mockVscode();
  const loading = await load("src/infrastructure/vscode/webview-loading.ts", vscode);
  const page = "<!doctype html><html><head>\n<meta charset=\"utf-8\"><link rel=\"stylesheet\" href=\"x.css\"></head><body data-view=\"a\"><main>content</main></body></html>";
  const before = Date.now();
  const panel = loading.createLoadingWebviewPanel("t", "T", -1);
  const html = loading.withPageLoader(page, "pageNonce", panel.webview);
  // The style precedes the page's own stylesheets; the overlay and its controller precede the page content.
  assert.ok(html.indexOf("<style nonce=\"pageNonce\">") < html.indexOf("x.css"));
  assert.ok(html.indexOf("<body data-view=\"a\"><div id=\"af-page-loader\"") >= 0);
  assert.ok(html.indexOf("<script nonce=\"pageNonce\">") < html.indexOf("<main>"));
  const startedAt = Number(html.match(/data-started-at="(\d+)"/)[1]);
  assert.ok(startedAt >= before && startedAt <= Date.now());
  assert.match(html, /data-slow-after="8000"/);
  assert.doesNotMatch(html, /<div id="af-page-loader"[^>]*data-timer/, "The page's controller owns the slow notice");
  assert.doesNotMatch(loading.withPageLoader(page, "n"), /data-started-at/, "An embedded page counts from its own start");
  // Same shape in both stages: the stage 1 style is the page's style.
  assert.ok(panel.webview.html.includes(loading.PAGE_LOADER_STYLE) && html.includes(loading.PAGE_LOADER_STYLE));
});

test("the secure key tab shows the loading screen while its template is still being read", async () => {
  const { vscode, created } = mockVscode();
  let release;
  vscode.workspace.fs.readFile = () => new Promise(resolve => { release = resolve; });
  const template = "<!doctype html><html><head><meta http-equiv=\"Content-Security-Policy\" content=\"style-src {{cspSource}} 'nonce-{{nonce}}'; script-src 'nonce-{{nonce}}';\"></head><body><main>keys</main></body></html>";
  const { SecretManagerWindow } = await load("src/infrastructure/vscode/windows/secret-manager.ts", vscode);
  const broker = { onDidChange: () => ({ dispose() {} }), entries: () => [] };
  const shortcuts = { onDidChange: () => ({ dispose() {} }), list: async () => [] };
  const opening = SecretManagerWindow.open({ fsPath: "/ext" }, broker, shortcuts);
  assert.equal(created.length, 1);
  assert.equal(created[0].htmlHistory.length, 1, "Set before the template read finishes");
  assert.match(created[0].webview.html, /id="af-page-loader"/);
  release(Buffer.from(template));
  await opening;
  const html = created[0].webview.html;
  const nonce = html.match(/'nonce-([^']+)'/)[1];
  assert.match(html, new RegExp(`<style nonce="${nonce}">`), "The page's style uses the nonce its CSP allows");
  assert.ok(html.indexOf("id=\"af-page-loader\"") < html.indexOf("<main>keys</main>"));
  created[0].dispose();
});
