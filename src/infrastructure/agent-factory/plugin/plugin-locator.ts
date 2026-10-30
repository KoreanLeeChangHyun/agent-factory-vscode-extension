import { localize } from "../../../common/localization";
import { lstat, readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

import { semanticBase } from "./plugin-dependency";

/** Plugin-relative exec.py locations, newest layout first. */
export const RELATIVE_EXEC_PATHS = [join("scripts", "exec.py"), join("skills", "agent", "scripts", "exec.py")] as const;

export interface PluginLocatorOptions {
  readonly configuredPath?: string;
  readonly requiredVersion?: string;
  readonly environment?: NodeJS.ProcessEnv;
  readonly homeDirectory?: string;
}

export type PluginLocation =
  | { readonly available: true; readonly execPath: string }
  | { readonly available: false; readonly diagnostic: string };

export async function locateAgentFactoryExec(
  options: PluginLocatorOptions = {}
): Promise<PluginLocation> {
  if (options.configuredPath?.trim()) {
    const configured = resolve(options.configuredPath.trim());
    return (await isRegularFile(configured))
      ? { available: true, execPath: configured }
      : {
          available: false,
          diagnostic: localize("ui.the.configured.agent.factory.exec.py.is.not.a.valid.regular.file.0", configured)
        };
  }

  const environment = options.environment ?? process.env;
  const home = options.homeDirectory ?? homedir();
  const codexHome = environment.CODEX_HOME?.trim() ? resolve(environment.CODEX_HOME) : join(home, ".codex");
  const claudeHome = environment.CLAUDE_CONFIG_DIR?.trim() ? resolve(environment.CLAUDE_CONFIG_DIR) : join(home, ".claude");
  const cacheRoot = join(codexHome, "plugins", "cache");
  const candidates: Array<{ readonly path: string; readonly modifiedAt: number }> = [];
  // Claude Code installs the same runtime under its own cache; either host's copy can drive the extension.
  const cacheRoots = [cacheRoot, join(claudeHome, "plugins", "cache")];
  let readableRoots = 0;
  for (const root of cacheRoots) try {
    const marketplaces = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink());
    for (const marketplace of marketplaces) {
      const pluginRoot = join(root, marketplace.name, "agent-factory");
      let versions;
      try {
        versions = (await readdir(pluginRoot, { withFileTypes: true }))
          .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink());
      } catch {
        continue;
      }
      for (const version of versions) {
        try {
          if (options.requiredVersion) {
            const manifestPath = root === cacheRoot ? ".codex-plugin" : ".claude-plugin";
            const manifest = JSON.parse(await readFile(join(pluginRoot, version.name, manifestPath, "plugin.json"), "utf8"));
            if (manifest.name !== "agent-factory" || typeof manifest.version !== "string"
              || semanticBase(manifest.version) !== semanticBase(options.requiredVersion)) continue;
          }
          for (const relative of RELATIVE_EXEC_PATHS) {
            const candidate = join(pluginRoot, version.name, relative);
            const info = await lstat(candidate).catch(() => undefined);
            if (info?.isFile()) {
              candidates.push({ path: candidate, modifiedAt: info.mtimeMs });
              break;
            }
          }
        } catch {
          // Ignore incomplete or stale cache entries and keep searching.
        }
      }
    }
    readableRoots += 1;
  } catch {
    // A host that was never installed has no cache; the other host may still provide the runtime.
  }
  // Antigravity installs one unversioned copy with plugin.json at its root.
  const antigravityRoot = join(home, ".gemini", "config", "plugins", "agent-factory");
  try {
    const manifest = JSON.parse(await readFile(join(antigravityRoot, "plugin.json"), "utf8"));
    readableRoots += 1;
    if (manifest.name === "agent-factory" && typeof manifest.version === "string"
      && (!options.requiredVersion || semanticBase(manifest.version) === semanticBase(options.requiredVersion))) {
      for (const relative of RELATIVE_EXEC_PATHS) {
        const info = await lstat(join(antigravityRoot, relative)).catch(() => undefined);
        if (info?.isFile()) {
          candidates.push({ path: join(antigravityRoot, relative), modifiedAt: info.mtimeMs });
          break;
        }
      }
    }
  } catch {
    // Antigravity is optional; a missing or unreadable copy leaves the other hosts' caches.
  }
  if (!readableRoots) {
    return {
      available: false,
      diagnostic: localize("ui.unable.to.find.the.agent.factory.plugin.cache.0", [...cacheRoots, antigravityRoot].join(", "))
    };
  }
  candidates.sort((left, right) => right.modifiedAt - left.modifiedAt || right.path.localeCompare(left.path));
  if (candidates[0]) return { available: true, execPath: candidates[0].path };
  return {
    available: false,
    diagnostic: localize("ui.unable.to.find.0.in.the.agent.factory.plugin.1.installed.from.the.marketplace", RELATIVE_EXEC_PATHS[0], options.requiredVersion ? localize("ui.matching.extension.version.0", semanticBase(options.requiredVersion)) : "")
  };
}

/**
 * Where a provider keeps its own copy of the plugin at the version it reports: Claude Code and Codex under their
 * plugin caches (any marketplace), Antigravity in one unversioned folder. Undefined when that folder is missing.
 */
export async function providerPluginRoot(provider: "codex" | "claude" | "antigravity", version: string,
  environment: NodeJS.ProcessEnv = process.env, home: string = homedir()): Promise<string | undefined> {
  if (provider === "antigravity") {
    const root = join(home, ".gemini", "config", "plugins", "agent-factory");
    return await lstat(join(root, "plugin.json")).then(() => root, () => undefined);
  }
  const base = provider === "codex"
    ? (environment.CODEX_HOME?.trim() ? resolve(environment.CODEX_HOME) : join(home, ".codex"))
    : (environment.CLAUDE_CONFIG_DIR?.trim() ? resolve(environment.CLAUDE_CONFIG_DIR) : join(home, ".claude"));
  const cache = join(base, "plugins", "cache");
  const marketplaces = await readdir(cache, { withFileTypes: true }).catch(() => []);
  // The official marketplace first, so a leftover local copy of the same version is not shown instead.
  const names = marketplaces.filter(entry => entry.isDirectory()).map(entry => entry.name)
    .sort((left, right) => Number(right === "agent-factory") - Number(left === "agent-factory") || left.localeCompare(right));
  for (const name of names) {
    const root = join(cache, name, "agent-factory", version);
    if (await lstat(root).then(info => info.isDirectory(), () => false)) return root;
  }
  return undefined;
}

/** The first release whose plugin carries the agent tool server (scripts/tool_server.py). */
const TOOL_SERVER_SINCE = [1, 0, 32];

/** Whether this extension version requires the plugin's tool server. */
export function expectsToolServer(version: unknown): boolean {
  if (typeof version !== "string") return false;
  const parts = (version.split("+", 1)[0] ?? "").split(".").map(Number);
  for (let index = 0; index < TOOL_SERVER_SINCE.length; index++) {
    const difference = (parts[index] || 0) - (TOOL_SERVER_SINCE[index] ?? 0);
    if (difference) return difference > 0;
  }
  return true;
}

/** The plugin root an exec.py belongs to, for either plugin layout. */
export function pluginRootOf(execPath: string): string {
  for (const relative of RELATIVE_EXEC_PATHS) {
    if (execPath.endsWith(sep + relative)) return execPath.slice(0, -(relative.length + 1));
  }
  return dirname(execPath);
}

async function isRegularFile(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isFile();
  } catch {
    return false;
  }
}
