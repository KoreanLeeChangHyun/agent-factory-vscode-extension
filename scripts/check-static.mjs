import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";

// Syntax-check every browser script so a new chat module cannot be missed.
let failed = false;
// Feature folders under static/js/chat (static/js/chat/<feature>/) are checked too.
const chatFolders = readdirSync("static/js/chat", { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => `static/js/chat/${entry.name}`).sort();
const files = ["static/js", "static/js/chat", ...chatFolders, "static/js/rules"].flatMap(directory =>
  readdirSync(directory).filter(file => file.endsWith(".js")).sort().map(file => `${directory}/${file}`));
for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], { stdio: "inherit" });
  if (result.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
