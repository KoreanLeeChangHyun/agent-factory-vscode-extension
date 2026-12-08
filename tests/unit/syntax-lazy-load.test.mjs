import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

// chat/syntax.js loads the highlighter bundle on first need instead of with the page (2026-12-08): one load shared by
// concurrent callers, the latest theme selection applied before the first colour, plain text and a retry after a
// failed load. The DOM is a minimal model; the real page is covered by tests/browser/chat-rendering.cjs.
const source = readFileSync(new URL("../../static/js/chat/syntax.js", import.meta.url), "utf8");

function page({ themeClass = "vscode-dark" } = {}) {
  const scripts = [];
  const classes = new Set([themeClass]);
  const element = text => ({ text, isConnected: true, replaceChildren(fragment) { this.colored = fragment?.items ?? []; } });
  const document = {
    currentScript: { nonce: "page-nonce", dataset: { highlighterSrc: "https://webview/static/vendor/syntax-highlighter.js" } },
    head: { append(script) { scripts.push(script); } },
    body: { classList: { contains: name => classes.has(name) } },
    createElement() { return { style: {}, remove() { this.removed = true; } }; },
    createDocumentFragment() { return { items: [], append(...nodes) { this.items.push(...nodes); } }; },
    createTextNode(text) { return { text }; }
  };
  const context = { document, Promise, Error, Map, Set, String, Number, Array, JSON };
  context.globalThis = context;
  runInNewContext(source, context);
  const rendered = [];
  const state = { timeline: [] };
  const chat = context.AgentFactoryChat.syntax({ createActivityPhase() {}, t: key => key, renderTimeline: () => rendered.push(state.timeline.length), state });
  const calls = [];
  const highlighter = {
    languageForPath: path => (path.endsWith(".ts") ? "typescript" : undefined),
    async configureTheme(selection) {
      calls.push(["theme", selection]);
      if (selection.name === "missing") throw new Error("Unsupported CLI theme: missing");
    },
    async highlight(code, language, dark, highContrast) {
      calls.push(["highlight", language, dark, highContrast]);
      return [[{ content: code, color: "#123456" }]];
    },
    async highlightLines(code, language, dark, highContrast, previous) {
      calls.push(["lines", language, previous]);
      return { tokens: [[{ content: code }]], state: "next" };
    }
  };
  /** The browser finishing the injected script: it defines the highlighter global, or fails. */
  const finish = (index, ok = true) => {
    if (ok) context.agentFactorySyntaxHighlighter = highlighter;
    return ok ? scripts[index].onload() : scripts[index].onerror();
  };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return { chat, scripts, calls, finish, settle, element, state, rendered, classes };
}

test("the page loads no highlighter until code needs colour, and plain fences never load it", async () => {
  const { chat, scripts, settle, element } = page();
  await chat.updateSyntaxTheme({ name: "dracula" });
  await chat.applySyntaxHighlighting(element("plain"), "plain fence", "");
  await chat.applySyntaxHighlighting(element("plain"), "plain fence", "text");
  assert.equal(await chat.highlightCodeLines("still plain", "", undefined), undefined);
  await settle();
  assert.equal(scripts.length, 0);
});

test("concurrent code, command and streaming lines share one load with the page nonce and the latest theme", async () => {
  const { chat, scripts, calls, finish, settle, element } = page();
  await chat.updateSyntaxTheme({ name: "dracula" });
  await chat.updateSyntaxTheme({ name: "nord" });
  const code = element("ts"), command = element("bash");
  const pending = [chat.applySyntaxHighlighting(code, "const a = 1;", "ts"), chat.applySyntaxHighlighting(command, "git status", "bash"),
    chat.highlightCodeLines("let b = 2;", "js", undefined)];
  await settle();
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].nonce, "page-nonce");
  assert.equal(scripts[0].src, "https://webview/static/vendor/syntax-highlighter.js");
  finish(0);
  const [, , lines] = await Promise.all(pending);
  assert.equal(JSON.stringify(calls[0]), JSON.stringify(["theme", { name: "nord" }]), "the latest selection is applied before the first colour");
  assert.equal(calls.filter(call => call[0] === "theme").length, 1);
  assert.deepEqual(calls.filter(call => call[0] === "highlight").map(call => call.slice(1)), [["ts", true, false], ["bash", true, false]]);
  assert.equal(code.colored.length, 1);
  assert.equal(command.colored.length, 1);
  assert.equal(lines.state, "next");
  // Later needs reuse the loaded bundle; a theme change reaches it directly.
  await chat.applySyntaxHighlighting(element("py"), "print(1)", "python");
  await chat.updateSyntaxTheme({});
  assert.equal(scripts.length, 1);
  assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify(["theme", {}]));
});

test("high contrast and light themes are read when the colour is computed", async () => {
  const { chat, calls, finish, settle, element, classes } = page({ themeClass: "vscode-high-contrast-light" });
  const pending = chat.applySyntaxHighlighting(element("ts"), "const a = 1;", "ts");
  await settle();
  finish(0);
  await pending;
  assert.deepEqual(calls.find(call => call[0] === "highlight").slice(2), [false, true]);
  classes.clear();
  classes.add("vscode-high-contrast");
  await chat.applySyntaxHighlighting(element("ts"), "const b = 2;", "ts");
  assert.deepEqual(calls.filter(call => call[0] === "highlight").at(-1).slice(2), [true, true]);
});

test("a theme change while the bundle loads discards the older colour", async () => {
  const { chat, finish, settle, element } = page();
  const code = element("ts");
  const pending = chat.applySyntaxHighlighting(code, "const a = 1;", "ts");
  await settle();
  await chat.updateSyntaxTheme({ name: "nord" });
  finish(0);
  await pending;
  assert.equal(code.colored, undefined, "the re-render after the theme change colours it again");
});

test("a failed load leaves plain text, removes its script and the next need retries", async () => {
  const { chat, scripts, finish, settle, element } = page();
  const first = element("ts");
  const pending = chat.applySyntaxHighlighting(first, "const a = '<b>';", "ts");
  await settle();
  finish(0, false);
  await pending;
  assert.equal(first.colored, undefined);
  assert.equal(scripts[0].removed, true);
  const second = element("ts");
  const retry = chat.applySyntaxHighlighting(second, "const b = 2;", "ts");
  await settle();
  assert.equal(scripts.length, 2);
  finish(1);
  await retry;
  assert.equal(second.colored.length, 1);
});

test("theme warnings read as before whether or not the bundle has loaded", async () => {
  const { chat, calls, finish, settle, element, state, rendered } = page();
  await chat.updateSyntaxTheme({ error: "Invalid theme name" });
  assert.equal(state.timeline.find(event => event.id === "syntax-theme-warning").text, "Error: Invalid theme name");
  await chat.updateSyntaxTheme({});
  assert.equal(state.timeline.length, 0);
  // An unsupported name is only known to the bundle: its warning appears when the bundle loads, with the default theme.
  await chat.updateSyntaxTheme({ name: "missing" });
  const renders = rendered.length;
  const pending = chat.applySyntaxHighlighting(element("ts"), "const a = 1;", "ts");
  await settle();
  finish(0);
  await pending;
  assert.equal(JSON.stringify(calls.filter(call => call[0] === "theme").map(call => call[1])), JSON.stringify([{ name: "missing" }, {}]));
  assert.equal(state.timeline.find(event => event.id === "syntax-theme-warning").text, "Error: Unsupported CLI theme: missing");
  assert.equal(rendered.length, renders + 1);
});

test("the first use of a language warms its grammar with an uncached pass before the cached colour", async () => {
  const { chat, calls, finish, settle, element } = page();
  const long = Array.from({ length: 30 }, (_, index) => "const v" + index + " = " + index + ";").join("\n");
  const pending = [chat.applySyntaxHighlighting(element("ts"), long, "ts"), chat.applySyntaxHighlighting(element("ts"), "let b = 2;", "ts")];
  await settle();
  finish(0);
  await Promise.all(pending);
  await chat.applySyntaxHighlighting(element("py"), "print(1)", "python");
  await chat.applySyntaxHighlighting(element("py"), "print(2)", "python");
  const order = calls.filter(call => call[0] !== "theme").map(call => call[0] + ":" + call[1]);
  assert.deepEqual(order, ["lines:ts", "highlight:ts", "highlight:ts", "lines:python", "highlight:python", "highlight:python"]);
  assert.equal(calls.filter(call => call[0] === "lines")[0][2], undefined, "the warm-up keeps no grammar state");
});
