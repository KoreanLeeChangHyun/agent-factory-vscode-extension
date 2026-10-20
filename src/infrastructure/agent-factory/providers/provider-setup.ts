import { execFile } from "node:child_process";
import { access, constants, stat } from "node:fs/promises";
import { isAbsolute, join, resolve, win32 } from "node:path";
import { SETUP_TARGETS, type FactoryDependencyId, type FactoryDependencyStatus, type FactorySoftwarePaths, type ProviderId, type SetupTarget } from "../../../common/types/provider";
import { cliInvocation } from "./provider-authentication";
import { defaultPythonCommand, runtimeEnvironment } from "./process-environment";

export { SETUP_TARGETS, type SetupTarget };

/**
 * Each vendor's own installer, checked 2026-10-18: every URL answers with its install script. They install
 * per user into ~/.local/bin (Windows: the user profile), which provider detection already searches.
 */
const OFFICIAL_INSTALLERS: Readonly<Record<ProviderId, { readonly unix: string; readonly windows: string }>> = {
  codex: { unix: "curl -fsSL https://chatgpt.com/codex/install.sh | sh", windows: "irm https://chatgpt.com/codex/install.ps1 | iex" },
  claude: { unix: "curl -fsSL https://claude.ai/install.sh | bash", windows: "irm https://claude.ai/install.ps1 | iex" },
  antigravity: { unix: "curl -fsSL https://antigravity.google/cli/install.sh | bash", windows: "irm https://antigravity.google/cli/install.ps1 | iex" }
};

/** Python comes from the system package manager; a password prompt, if any, appears in the terminal itself. */
const PYTHON_INSTALLERS: readonly { readonly manager: string; readonly command: string }[] = [
  { manager: "apt-get", command: "sudo apt-get install -y python3" },
  { manager: "dnf", command: "sudo dnf install -y python3" },
  { manager: "pacman", command: "sudo pacman -S --needed --noconfirm python" },
  { manager: "zypper", command: "sudo zypper install -y python3" },
  { manager: "apk", command: "sudo apk add python3" },
  { manager: "brew", command: "brew install python" }
];

export interface SetupLaunch {
  readonly file: string;
  readonly args: readonly string[];
}

export interface SetupOptions {
  readonly platform?: NodeJS.Platform;
  /** The first available package manager command, for Python. */
  readonly packageManager?: string;
}

function setupCommand(target: SetupTarget, platform: NodeJS.Platform, packageManager: string | undefined): string | undefined {
  if (target !== "python") return platform === "win32" ? OFFICIAL_INSTALLERS[target].windows : OFFICIAL_INSTALLERS[target].unix;
  if (platform === "win32") return "winget install -e --id Python.Python.3.13 --accept-package-agreements --accept-source-agreements";
  const known = PYTHON_INSTALLERS.find(item => item.manager === packageManager);
  if (known) return known.command;
  return platform === "darwin" ? "xcode-select --install" : undefined;
}

/**
 * One visible terminal process that runs the chosen installers in order. Nothing is installed in the
 * background: the Human watches the installer output and answers any prompt it asks.
 */
export function setupLaunch(targets: readonly SetupTarget[], options: SetupOptions = {}): SetupLaunch | undefined {
  const platform = options.platform ?? process.platform;
  const commands = SETUP_TARGETS.filter(target => targets.includes(target))
    .map(target => setupCommand(target, platform, options.packageManager)).filter((command): command is string => Boolean(command));
  if (!commands.length) return undefined;
  if (platform === "win32") {
    return { file: "powershell.exe", args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
      commands.map(command => `${command}; if (-not $?) { Write-Host 'Install step failed.' }`).join("; ") + "; Read-Host 'Press Enter to close'"] };
  }
  return { file: "bash", args: ["-lc", commands.map(command => `${command} || echo 'Install step failed.'`).join("; ") + "; read -r -p 'Press Enter to close' _"] };
}

/** Resolve exactly the PATH used by dependency probes, including native Windows command extensions. */
export async function findFactoryExecutable(command: string, platform: NodeJS.Platform = process.platform,
  environment: NodeJS.ProcessEnv = runtimeEnvironment()): Promise<string | undefined> {
  const windows = platform === "win32";
  const path = windows ? win32 : { isAbsolute, join, resolve };
  const pathValue = Object.entries(environment).find(([key]) => windows ? key.toLowerCase() === "path" : key === "PATH")?.[1] ?? "";
  const extensions = windows && !win32.extname(command)
    ? ["", ...(environment.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)] : [""];
  const candidates = path.isAbsolute(command) ? [command] : pathValue.split(windows ? ";" : ":").filter(Boolean)
    .flatMap(directory => extensions.map(extension => path.resolve(directory.replace(/^"(.*)"$/, "$1"), command + extension)));
  for (const candidate of candidates) {
    try {
      if (!(await stat(candidate)).isFile()) continue;
      await access(candidate, windows ? constants.F_OK : constants.X_OK);
      return candidate;
    } catch { /* keep looking */ }
  }
  return undefined;
}

/** The package manager the Python installer uses on this machine, if any. */
export async function findPackageManager(platform: NodeJS.Platform = process.platform, environment: NodeJS.ProcessEnv = runtimeEnvironment()): Promise<string | undefined> {
  if (platform === "win32") return undefined;
  for (const { manager } of PYTHON_INSTALLERS) if (await findFactoryExecutable(manager, platform, environment)) return manager;
  return undefined;
}

/** Whether the Python the plugin runtime uses answers `--version`. */
export function pythonAvailable(python: string = defaultPythonCommand()): Promise<boolean> {
  return new Promise(resolve => {
    execFile(python, ["--version"], { env: runtimeEnvironment(), timeout: 5_000, windowsHide: true }, error => resolve(!error));
  });
}

/**
 * What the plugin runtime calls besides the provider CLIs: Python runs every runtime script, PyYAML reads
 * lessons and Document catalogs, Git manages worktrees and commits, and Node.js/npm serve only evidence
 * capture, diagrams and project checks.
 */
const FACTORY_DEPENDENCIES: readonly { readonly id: FactoryDependencyId; readonly kind: FactoryDependencyStatus["kind"]; readonly required: boolean }[] = [
  { id: "python", kind: "software", required: true },
  { id: "git", kind: "software", required: true },
  { id: "node", kind: "software", required: false },
  { id: "npm", kind: "software", required: false },
  { id: "pyyaml", kind: "library", required: true }
];

export type VersionProbe = (executable: string, args: readonly string[]) => Promise<string | undefined>;

/** A command's standard output, or undefined when it is missing, fails or times out. */
export const probeVersionOutput: VersionProbe = (executable, args) => new Promise(resolve => {
  const invocation = cliInvocation(executable, args);
  if (!invocation) { resolve(undefined); return; }
  execFile(invocation.file, typeof invocation.args === "string" ? [invocation.args] : [...invocation.args], {
    env: runtimeEnvironment(), timeout: 5_000, windowsHide: true, windowsVerbatimArguments: typeof invocation.args === "string", encoding: "utf8"
  }, (error, stdout) => resolve(error ? undefined : stdout));
});

function dependencyCommand(id: FactoryDependencyId, platform: NodeJS.Platform, python: string, paths: FactorySoftwarePaths): readonly [string, readonly string[]] {
  switch (id) {
    case "python": return [python, ["--version"]];
    case "git": return [paths.git || "git", ["--version"]];
    case "node": return [paths.node || "node", ["--version"]];
    case "npm": return [paths.npm || (platform === "win32" ? "npm.cmd" : "npm"), ["--version"]];
    case "pyyaml": return [python, ["-c", "import yaml; print(yaml.__version__)"]];
  }
}

/** The installed version of each plugin runtime dependency, read with the same PATH and Python the runtime uses. */
export async function readFactoryDependencies(probe: VersionProbe = probeVersionOutput, platform: NodeJS.Platform = process.platform,
  python: string = defaultPythonCommand(platform), paths: FactorySoftwarePaths = {},
  resolveExecutable: (command: string, platform: NodeJS.Platform) => Promise<string | undefined> = findFactoryExecutable): Promise<FactoryDependencyStatus[]> {
  python = paths.python || python;
  return Promise.all(FACTORY_DEPENDENCIES.map(async dependency => {
    const [executable, args] = dependencyCommand(dependency.id, platform, python, paths);
    const resolvedPath = dependency.kind === "software" ? await resolveExecutable(executable, platform).catch(() => undefined) : undefined;
    const output = await probe(resolvedPath || executable, args).catch(() => undefined);
    const version = output ? /\d+(?:\.\d+)+/.exec(output)?.[0] : undefined;
    const configuredPath = paths[dependency.id === "pyyaml" ? "python" : dependency.id];
    const detectedPath = version ? resolvedPath : undefined;
    return { ...dependency, ...(version ? { version } : {}), ...(configuredPath ? { configuredPath } : {}), ...(detectedPath ? { detectedPath } : {}) };
  }));
}
