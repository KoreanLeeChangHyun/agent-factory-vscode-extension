import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ProviderAccountUsage } from "../../../../protocol/messages";
import { runProcess, type ProcessRunner } from "../../plugin/plugin-dependency";
import { defaultPythonCommand } from "../setup/process-environment";

type History = NonNullable<ProviderAccountUsage["history"]>;
type Provider = "claude" | "antigravity";

/** Provider-owned records are read on the Extension Host, across its local projects.
 * Only daily counters cross to the webview. No credentials or transcript content do.
 */
export async function readLocalTokenHistory(provider: Provider, options: {
  roots?: readonly string[]; runner?: ProcessRunner; script?: string;
} = {}): Promise<History> {
  try {
    let roots = options.roots;
    if (!roots) {
      if (provider === "claude") roots = [join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects")];
      else {
        const base = process.env.GEMINI_CLI_HOME || join(homedir(), ".gemini");
        let entries;
        try { entries = await readdir(base, { withFileTypes: true }); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { scope: "local", daily: [] }; throw error; }
        roots = entries.filter(entry => entry.isDirectory() && /^antigravity(?:$|-)/.test(entry.name) && !/backup/i.test(entry.name))
          .map(entry => join(base, entry.name, "conversations"));
      }
    }
    const script = options.script || join(__dirname, "..", "static", "provider-token-history.py");
    const { stdout } = await (options.runner || runProcess)(defaultPythonCommand(), [script, provider, ...roots], { timeout: 60000, maxBuffer: 2 * 1024 * 1024 });
    const value = JSON.parse(stdout) as History;
    if (value.scope !== "local" || !Array.isArray(value.daily) || value.daily.some(point => !/^\d{4}-\d{2}-\d{2}$/.test(point.date)
      || !Number.isSafeInteger(point.tokens) || point.tokens < 0 || !Number.isFinite(Date.parse(point.date)) || new Date(point.date).toISOString().slice(0, 10) !== point.date)) throw new Error("Invalid token history");
    return { scope: "local", partial: value.partial === true, daily: value.daily };
  } catch { return { scope: "local", partial: true, issue: "fetch-failed", daily: [] }; }
}
