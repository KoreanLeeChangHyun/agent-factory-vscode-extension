import { localize } from "../../../common/localization";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

/** The development setting overrides the F5 environment path in the development host. */
export function developmentPluginRoot(isDevelopment: boolean, environment: NodeJS.ProcessEnv = process.env, configuredRoot?: string): string | undefined {
  if (!isDevelopment) return undefined;
  const root = configuredRoot?.trim() || environment.AGENT_FACTORY_DEV_PLUGIN_ROOT?.trim();
  return root ? resolve(root) : undefined;
}

export function pluginRuntimeEnvironment(root?: string, environment: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const result = { ...environment };
  delete result.AGENT_FACTORY_DEV_PLUGIN_ROOT;
  if (root) result.AGENT_FACTORY_DEV_PLUGIN_ROOT = root;
  return result;
}

export function developmentExecPath(root: string): string {
  const current = join(root, "scripts", "exec.py");
  return existsSync(current) ? current : join(root, "skills", "agent", "scripts", "exec.py");
}

/** The exec.py override of a runtime connection: the F5 plugin root, then `runtimeExecPath` in the development host only. */
export function runtimeExecOverride(isDevelopment: boolean, developmentRoot: string | undefined, configuredExecPath: string | undefined): string | undefined {
  if (developmentRoot) return developmentExecPath(developmentRoot);
  return isDevelopment ? configuredExecPath?.trim() || undefined : undefined;
}

/** The plugin source keeps shared metadata in distribution/package.json; generated or legacy roots carry the Codex manifest. */
async function developmentManifest(root: string): Promise<{ readonly name?: unknown; readonly version?: unknown }> {
  for (const path of [join(root, "distribution", "package.json"), join(root, ".codex-plugin", "plugin.json")]) {
    if (existsSync(path)) return JSON.parse(await readFile(path, "utf8"));
  }
  throw new Error(localize("ui.missing.local.development.plugin.file.0", join(root, ".codex-plugin", "plugin.json")));
}

export async function validateDevelopmentPlugin(root: string): Promise<void> {
  const manifest = await developmentManifest(root);
  if (manifest.name !== "agent-factory" || typeof manifest.version !== "string" || !manifest.version.trim())
    throw new Error(localize("ui.missing.local.development.plugin.file.0", root));
  for (const file of [developmentExecPath(root), ...["agent", "convention", "document"].map(
    name => join(root, "skills", name, "SKILL.md")
  )]) {
    if (!(await stat(file)).isFile()) throw new Error(localize("ui.missing.local.development.plugin.file.0", file));
  }
}
