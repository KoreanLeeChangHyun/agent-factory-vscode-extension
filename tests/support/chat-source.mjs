import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createContext, isContext, runInContext, runInNewContext } from "node:vm";

const directory = new URL("../../static/js/", import.meta.url);
/** The shared rule script every webview page loads before its feature scripts (templates/*.html). */
export const AgentFactoryRunStatus = createRequire(import.meta.url)("../../static/js/rules/run-status.js");
// Test workers inspect immutable checkout sources. Keep only the source string;
// every harness still owns its mutable VM context. A new run reads the files again.
let chatSource;

/** chat.js followed by its feature modules, for checks that inspect or slice chat source text. */
export function readChatSourceSync() {
  if (chatSource !== undefined) return chatSource;
  // Feature folders (chat/<feature>/, e.g. chat/panels/) hold the scripts of one feature.
  const modules = readdirSync(new URL("chat/", directory), { recursive: true }).map(name => String(name).split("\\").join("/"))
    .filter(name => name.endsWith(".js")).sort().map(name => "chat/" + name);
  chatSource = ["chat.js", ...modules].map(name => readFileSync(new URL(name, directory), "utf8")).join("\n");
  return chatSource;
}

/** chat.css followed by its feature stylesheets in the order the template loads them. */
export function readChatStylesSync() {
  const template = readFileSync(new URL("../../templates/chat.html", import.meta.url), "utf8");
  // Feature folders (chat/<feature>/, e.g. chat/timeline/) hold the stylesheets of one feature.
  const names = [...template.matchAll(/href="\{\{chatStyleBaseUri\}\}\/(chat\/(?:[a-z-]+\/)?[a-z-]+\.css)"/g)].map(match => match[1]);
  const readStyle = url => {
    const source = readFileSync(url, "utf8");
    const imports = [...source.matchAll(/@import\s+url\(["']([^"']+)["']\)\s*;/g)];
    return [...imports.map(match => readStyle(new URL(match[1], url))), source].join("\n");
  };
  return ["chat.css", ...names].map(name => readStyle(new URL("../css/" + name, directory))).join("\n");
}

export async function readChatSource() {
  return readChatSourceSync();
}

const featureInstances = [...readFileSync(new URL("chat.js", directory), "utf8")
  .matchAll(/^ {2}const (chat[A-Z]\w*) = globalThis\.AgentFactoryChat\./gm)].map(match => match[1]);

/**
 * chat.js reaches an extracted feature through its instance (`chatNotes.receiveNotes`),
 * and a feature reaches late chat.js state through `host`. Isolated harnesses stub or
 * define those members directly on the context, so each missing name forwards to the
 * context itself.
 */
// `const`/`let` declared by an evaluated section are not properties of the context object.
function lexicalBinding(context, key) {
  if (typeof key !== "string" || !/^[A-Za-z_$][\w$]*$/.test(key) || !isContext(context)) return undefined;
  try { return runInContext(key, context); } catch { return undefined; }
}

// The common component scripts (static/js/shared/components) in the order templates/chat.html loads them, before
// the chat feature scripts. Harnesses run them in their own context so a feature that draws a component
// (AgentFactoryComponents.helpTip, .badge, …) meets the same globals it meets on the real page.
const componentScripts = [...readFileSync(new URL("../../templates/chat.html", import.meta.url), "utf8")
  .matchAll(/src="\{\{chatModuleBaseUri\}\}\/(shared\/components\/[a-z-]+\.js)"/g)]
  .map(match => ({ name: match[1], source: readFileSync(new URL(match[1], directory), "utf8") }));

// The shared icon set (static/js/icon-set.js), which templates/chat.html also loads before the feature scripts; a feature
// that draws an action glyph (AgentFactoryIcons.action) meets it as it does on the page.
const iconScript = { name: "icon-set.js", source: readFileSync(new URL("icon-set.js", directory), "utf8") };

/** Loads the common components and the icon set into a harness context unless the harness supplies its own. */
function withComponents(context) {
  const components = !("AgentFactoryComponents" in context), icons = !("AgentFactoryIcons" in context);
  if (!components && !icons) return context;
  const sandbox = isContext(context) ? context : createContext(context);
  if (components) for (const script of componentScripts) runInContext(script.source, sandbox, { filename: script.name });
  if (icons) runInContext(iconScript.source, sandbox, { filename: iconScript.name });
  return sandbox;
}

export function withChatFeatures(context) {
  if (!("AgentFactoryRunStatus" in context)) context.AgentFactoryRunStatus = AgentFactoryRunStatus;
  withComponents(context);
  for (const name of [...featureInstances, "host"]) {
    if (name in context) continue;
    context[name] = new Proxy({}, {
      get: (_target, key) => key in context ? context[key] : lexicalBinding(context, key),
      set: (_target, key, value) => { context[key] = value; return true; },
      has: (_target, key) => key in context
    });
  }
  return context;
}

export function runChatInNewContext(source, context = {}, options) {
  return runInNewContext(source, withChatFeatures(context), options);
}
