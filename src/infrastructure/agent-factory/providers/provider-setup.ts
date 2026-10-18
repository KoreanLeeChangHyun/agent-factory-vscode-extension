import { execFile } from "node:child_process";
import { access, constants } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { SETUP_TARGETS, type ProviderId, type SetupTarget } from "../../../common/types/provider";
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

async function onPath(command: string, environment: NodeJS.ProcessEnv): Promise<boolean> {
  for (const directory of (environment.PATH ?? "").split(delimiter).filter(Boolean)) {
    try {
      await access(join(directory, command), constants.X_OK);
      return true;
    } catch { /* keep looking */ }
  }
  return false;
}

/** The package manager the Python installer uses on this machine, if any. */
export async function findPackageManager(platform: NodeJS.Platform = process.platform, environment: NodeJS.ProcessEnv = runtimeEnvironment()): Promise<string | undefined> {
  if (platform === "win32") return undefined;
  for (const { manager } of PYTHON_INSTALLERS) if (await onPath(manager, environment)) return manager;
  return undefined;
}

/** Whether the Python the plugin runtime uses answers `--version`. */
export function pythonAvailable(python: string = defaultPythonCommand()): Promise<boolean> {
  return new Promise(resolve => {
    execFile(python, ["--version"], { env: runtimeEnvironment(), timeout: 5_000, windowsHide: true }, error => resolve(!error));
  });
}
