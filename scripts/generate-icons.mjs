#!/usr/bin/env node
// Writes the editor tab icon files from the shared icon set (static/js/icon-set.js), in the editor's light and dark tab
// colours. Run after changing an icon: node scripts/generate-icons.mjs. tests/unit/icon-set.test.mjs checks the files.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { paths } = createRequire(import.meta.url)(join(root, "static/js/icon-set.js"));
const COLOURS = { light: "#424242", dark: "#c5c5c5" };

/** Tab icon files: [file name without colour suffix, icon, colours]. */
export const TAB_ICONS = [
  ["control-home", "gear"], ["control-performers", "performers"], ["control-dashboard", "dashboard"],
  ["control-owners", "owner"], ["control-flow", "conductor"], ["control-logs", "logs"],
  ["control-docs", "docs"], ["control-notes", "notes"], ["control-tools", "tools"], ["control-connections", "connections"],
  ["control-secrets", "secrets"], ["tab-soloist", "soloist"]
];

/** The attention dot of a chat tab (tab-icons.ts TabAttention): VS Code's default charts.orange and charts.blue per theme. */
const ATTENTION_DOTS = { asking: { light: "#d18616", dark: "#d18616" }, unseen: { light: "#1a85ff", dark: "#3794ff" } };

export function tabIconSvg(icon, colour, dot) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">\n` +
    `  <!-- Generated from static/js/icon-set.js ("${icon}") by scripts/generate-icons.mjs. -->\n` +
    `  <path fill="none" stroke="${colour}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="${paths[icon]}"/>\n` +
    (dot ? `  <circle cx="19.5" cy="19.5" r="3.5" fill="${dot}"/>\n` : "") + `</svg>\n`;
}

/** Every generated file and its content. tab-soloist keeps its historical names: tab-soloist.svg is the dark one. */
export function tabIconFiles() {
  const files = {};
  for (const [name, icon] of TAB_ICONS) {
    const dark = name === "tab-soloist" ? `${name}.svg` : `${name}-dark.svg`;
    files[`${name}-light.svg`] = tabIconSvg(icon, COLOURS.light);
    files[dark] = tabIconSvg(icon, COLOURS.dark);
  }
  files["tab-conductor.svg"] = tabIconSvg("conductor", COLOURS.dark);
  for (const role of ["conductor", "soloist"]) for (const [attention, dots] of Object.entries(ATTENTION_DOTS)) {
    for (const theme of ["light", "dark"]) files[`tab-${role}-${attention}-${theme}.svg`] = tabIconSvg(role, COLOURS[theme], dots[theme]);
  }
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const directory = join(root, "static/images");
  let changed = 0;
  for (const [file, content] of Object.entries(tabIconFiles())) {
    const target = join(directory, file);
    let current;
    try { current = readFileSync(target, "utf8"); } catch { current = undefined; }
    if (current === content) continue;
    writeFileSync(target, content);
    changed += 1;
    console.log(`wrote static/images/${file}`);
  }
  console.log(`${changed} icon file(s) changed`);
}
