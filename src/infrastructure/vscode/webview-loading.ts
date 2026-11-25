import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { localizeIn } from "../../common/localization";

/**
 * The loading screen of every Agent Factory editor tab, from the moment VS Code shows the tab until its first data is drawn.
 * Stage 1: the host puts loadingDocument() into the panel synchronously, before any template is read.
 * Stage 2: withPageLoader() draws the same overlay at the same place in the real page, which removes it
 * (globalThis.AgentFactoryPageLoader.ready()) once that screen's first data is drawn, so the tab is never blank.
 */
export const PAGE_LOADING_SLOW_MS = 8000;

/** The label, the slow notice and their language; the language also selects the same fonts in both stages. */
export interface PageLoaderText { readonly language: "ko" | "en"; readonly loading: string; readonly slow: string }

/** When each webview's loading screen first appeared; the real page keeps counting toward the slow notice from there. */
const shownAt = new WeakMap<vscode.Webview, number>();

/** One shape for both stages: centred breathing dot and label on the editor background, in the VS Code theme colours. */
export const PAGE_LOADER_STYLE = [
  "#af-page-loader{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;gap:10px;",
  "margin:0;padding:16px;box-sizing:border-box;visibility:visible;background:var(--vscode-editor-background,#1f1f1f);",
  "color:var(--vscode-descriptionForeground,#9d9d9d);font-family:var(--vscode-font-family,system-ui,sans-serif);",
  "font-size:var(--vscode-font-size,13px);line-height:1.4;cursor:progress}",
  "#af-page-loader[hidden]{display:none}",
  "#af-page-loader,#af-page-loader *{box-sizing:border-box}",
  "#af-page-loader .af-page-loader-dot{flex:0 0 auto;width:8px;height:8px;border-radius:50%;",
  "background:var(--vscode-progressBar-background,#0078d4);animation:af-page-loader-breathe 1.6s ease-in-out infinite}",
  // Both labels share one grid cell, so the slow notice replaces the label without moving the dot.
  "#af-page-loader .af-page-loader-text{display:grid;min-width:0}",
  "#af-page-loader .af-page-loader-text>span{grid-area:1/1;white-space:nowrap}",
  "#af-page-loader .af-page-loader-slow{visibility:hidden}",
  "#af-page-loader[data-slow=\"true\"] .af-page-loader-label{visibility:hidden}",
  "#af-page-loader[data-slow=\"true\"] .af-page-loader-slow{visibility:visible}",
  // The host's first document has no script: the notice is a timed, motion-free swap.
  "#af-page-loader[data-timer=\"css\"] .af-page-loader-label{animation:af-page-loader-hide 0s linear 8s forwards}",
  "#af-page-loader[data-timer=\"css\"] .af-page-loader-slow{animation:af-page-loader-show 0s linear 8s forwards}",
  "@keyframes af-page-loader-breathe{0%,100%{opacity:.45;transform:scale(.8)}50%{opacity:1;transform:scale(1)}}",
  "@keyframes af-page-loader-hide{to{visibility:hidden}}",
  "@keyframes af-page-loader-show{to{visibility:visible}}",
  "@media (prefers-reduced-motion:reduce){#af-page-loader .af-page-loader-dot{animation:none;opacity:1;transform:none}}",
  "@media (forced-colors:active){#af-page-loader .af-page-loader-dot{background:Highlight}}"
].join("");

/**
 * The real page's controller: removes the overlay once the screen drew its first data, shows it again for a screen
 * that has none yet, and swaps in the slow notice when no data came within PAGE_LOADING_SLOW_MS of the tab opening.
 */
const PAGE_LOADER_SCRIPT = `(function(){"use strict";
var loader=document.getElementById("af-page-loader");if(!loader)return;
var slowAfter=Number(loader.dataset.slowAfter)||${PAGE_LOADING_SLOW_MS},startedAt=Number(loader.dataset.startedAt),timer;
function slowIn(delay){clearTimeout(timer);loader.removeAttribute("data-slow");
timer=setTimeout(function(){if(!loader.hidden)loader.setAttribute("data-slow","true");},Math.min(slowAfter,Math.max(0,delay)));}
globalThis.AgentFactoryPageLoader={
get pending(){return !loader.hidden;},
ready:function(){if(loader.hidden)return;clearTimeout(timer);loader.hidden=true;loader.removeAttribute("data-slow");loader.setAttribute("aria-busy","false");
document.dispatchEvent(new Event("af-page-ready"));},
wait:function(){if(!loader.hidden)return;loader.hidden=false;loader.setAttribute("aria-busy","true");slowIn(slowAfter);}};
slowIn(startedAt>0?slowAfter-(Date.now()-startedAt):slowAfter);})();`;

export function pageLoaderText(): PageLoaderText {
  // VS Code's display language, by the shared messages' rule (locale("auto", host)); label and lang always agree.
  const language = /^ko(?:-|$)/i.test(vscode.env?.language ?? "") ? "ko" : "en";
  return { language, loading: localizeIn(language, "page.loading"), slow: localizeIn(language, "page.loadingSlow") };
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("\"", "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function loaderMarkup(text: PageLoaderText, attributes: string): string {
  return `<div id="af-page-loader" lang="${text.language}" role="status" aria-live="polite" aria-busy="true"${attributes}>`
    + "<span class=\"af-page-loader-dot\" aria-hidden=\"true\"></span><span class=\"af-page-loader-text\">"
    + `<span class="af-page-loader-label">${escapeHtml(text.loading)}</span>`
    + `<span class="af-page-loader-slow">${escapeHtml(text.slow)}</span></span></div>`;
}

/** Stage 1: a self-contained document with no external resources and no script; only its nonce'd style may apply. */
export function loadingDocument(nonce: string = randomBytes(24).toString("base64url"), text: PageLoaderText = pageLoaderText()): string {
  const quoted = escapeHtml(nonce);
  return "<!doctype html><html><head><meta charset=\"utf-8\">"
    + `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${quoted}'; script-src 'none';">`
    + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
    + `<style nonce="${quoted}">html,body{margin:0;height:100%;background:var(--vscode-editor-background,#1f1f1f)}${PAGE_LOADER_STYLE}</style>`
    + `</head><body>${loaderMarkup(text, " data-timer=\"css\"")}</body></html>`;
}

/** Shows the loading screen at once; call it in the same turn as createWebviewPanel or at the start of a restore. */
export function showPanelLoading(panel: vscode.WebviewPanel): void {
  // Panel stand-ins without a webview (tests, a host that withholds it) keep their existing behaviour.
  const webview = panel.webview as vscode.Webview | undefined;
  if (!webview || typeof webview !== "object") return;
  shownAt.set(webview, Date.now());
  webview.html = loadingDocument();
}

/** createWebviewPanel whose tab shows the loading screen before the caller reads or renders anything. */
export function createLoadingWebviewPanel(viewType: string, title: string,
  showOptions: vscode.ViewColumn | { readonly viewColumn: vscode.ViewColumn; readonly preserveFocus?: boolean },
  options?: vscode.WebviewPanelOptions & vscode.WebviewOptions): vscode.WebviewPanel {
  const panel = vscode.window.createWebviewPanel(viewType, title, showOptions, options);
  showPanelLoading(panel);
  return panel;
}

/**
 * Stage 2: the same overlay in a real page, drawn before any of the page's own styles or scripts. The page needs
 * 'nonce-<nonce>' (or 'unsafe-inline') in style-src and the nonce in script-src. A webview given counts the slow
 * notice from its stage 1 screen; without one (for example a chat embedded in another page) it counts from this page.
 */
export function withPageLoader(html: string, nonce: string, webview?: vscode.Webview, text: PageLoaderText = pageLoaderText()): string {
  const quoted = escapeHtml(nonce);
  const startedAt = webview ? shownAt.get(webview) : undefined;
  const attributes = ` data-slow-after="${PAGE_LOADING_SLOW_MS}"${startedAt ? ` data-started-at="${startedAt}"` : ""}`;
  const style = `<style nonce="${quoted}">${PAGE_LOADER_STYLE}</style>`;
  const overlay = `${loaderMarkup(text, attributes)}<script nonce="${quoted}">${PAGE_LOADER_SCRIPT}</script>`;
  return html.replace(/<head(?:\s[^>]*)?>/i, head => head + style).replace(/<body(?:\s[^>]*)?>/i, body => body + overlay);
}
