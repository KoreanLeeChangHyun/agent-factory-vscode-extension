"use strict";
/** Reuses the chat's Factory Bot artwork instead of keeping a second copy. */

const fs = require("node:fs");
const path = require("node:path");

const extensionRoot = path.join(__dirname, "..");

function extractBotSvg(html) {
  const button = html.indexOf('id="factory-bot"');
  const start = button < 0 ? -1 : html.indexOf("<svg", button);
  const end = start < 0 ? -1 : html.indexOf("</svg>", start);
  if (end < 0) throw new Error("Factory Bot artwork was not found in templates/chat.html");
  const svg = html.slice(start, end + "</svg>".length);
  // The template is a local trusted file; still refuse active content before injecting it.
  if (/<script|<foreignObject|\son[a-z]+\s*=|javascript:|\{\{/i.test(svg)) throw new Error("Factory Bot artwork contains unexpected active content");
  return svg;
}

function loadBotSvg(root = extensionRoot) {
  return extractBotSvg(fs.readFileSync(path.join(root, "templates", "chat.html"), "utf8"));
}

module.exports = { extractBotSvg, loadBotSvg, extensionRoot };
