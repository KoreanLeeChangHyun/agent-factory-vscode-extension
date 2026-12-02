import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, chmod, mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { rootCertificates } from "node:tls";
import type { FactorySoftwarePaths } from "../../../../common/types/provider";

/**
 * Agent Factory keeps the software its runtime uses in one recommended place under the user's home, installed
 * without administrator rights: Python, Git, Node.js (with npm) and PyYAML in one conda-forge environment made by
 * micromamba, and the test tools (Playwright and its Chromium) beside it. Nothing is borrowed from other projects or
 * shared caches, so every machine gets the same pinned set (checked in a clean ubuntu:24.04 container, 2026-10-28).
 */
export const MICROMAMBA_RELEASE = "2.10.0-0";

/** Release asset and SHA-256 published with micromamba 2.10.0-0, per Node.js platform and architecture. */
const MICROMAMBA_ASSETS: Readonly<Record<string, { readonly asset: string; readonly sha256: string }>> = {
  "linux-x64": { asset: "micromamba-linux-64", sha256: "701f39c06f8e6a670a0e186c8479b9e5c0502a2f0cda6cef65d83bdd2875e8bd" },
  "linux-arm64": { asset: "micromamba-linux-aarch64", sha256: "3bb56786e21b9b24024f599fe9185b4a59dc3f9f59937a42311ee583adbbb23c" },
  "darwin-x64": { asset: "micromamba-osx-64", sha256: "8421462a1ef1df9f7acd114f9e2a24c1332ce4f4e29f44465b4acb44e2755172" },
  "darwin-arm64": { asset: "micromamba-osx-arm64", sha256: "c547639f5caf742236641c362746abb4a3505774753ecd08fe341643670c4c01" },
  "win32-x64": { asset: "micromamba-win-64", sha256: "f8b4284bd4eb1134122eaf93b3ea6c7be567e596de5829e1a6f478e34e41974a" }
};

/** The packages of the managed environment; minor updates within these lines are accepted. */
export const MANAGED_PACKAGES = ["python=3.12", "git", "nodejs=22", "pyyaml"] as const;

export function managedToolsRoot(home: string = homedir()): string {
  return join(home, ".agent-factory", "tools");
}

/** Where each managed executable lives once the environment exists. */
export function managedSoftwarePaths(root: string = managedToolsRoot(), platform: NodeJS.Platform = process.platform): Required<Pick<FactorySoftwarePaths, "python" | "git" | "node" | "npm">> {
  const env = join(root, "env");
  return platform === "win32"
    ? { python: join(env, "python.exe"), git: join(env, "Library", "bin", "git.exe"), node: join(env, "node.exe"), npm: join(env, "npm.cmd") }
    : { python: join(env, "bin", "python3"), git: join(env, "bin", "git"), node: join(env, "bin", "node"), npm: join(env, "bin", "npm") };
}

/** The test tools' recommended places; the plugin installs into them (runtime/execution/test_environment.py). */
export function managedTestToolPaths(root: string = managedToolsRoot()): { readonly playwright: string; readonly browsers: string } {
  return { playwright: join(root, "testing", "node_modules", "playwright"), browsers: join(root, "browsers") };
}

/** The managed executables that exist now; missing ones are left out so detection falls through. */
export function existingManagedSoftware(root: string = managedToolsRoot(), platform: NodeJS.Platform = process.platform): FactorySoftwarePaths {
  return Object.fromEntries(Object.entries(managedSoftwarePaths(root, platform)).filter(([, path]) => existsSync(path)));
}

/** Whether every managed executable is present; the environment is installed in one step, so a gap means a repair. */
export function managedSoftwareComplete(root: string = managedToolsRoot(), platform: NodeJS.Platform = process.platform): boolean {
  return Object.values(managedSoftwarePaths(root, platform)).every(path => existsSync(path));
}

export interface ManagedInstallOptions {
  readonly root?: string;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  /** Reports each step for the screen. */
  readonly onStep?: (step: "download" | "environment" | "cleanup") => void;
  readonly download?: (url: string) => Promise<Buffer>;
  readonly run?: (file: string, args: readonly string[], environment: NodeJS.ProcessEnv, log: string) => Promise<void>;
}

async function downloadBuffer(url: string): Promise<Buffer> {
  const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

function runLogged(file: string, args: readonly string[], environment: NodeJS.ProcessEnv, log: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, [...args], { env: environment, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const timer = setTimeout(() => child.kill(), 1_800_000);
    let tail = "";
    const record = (chunk: Buffer) => {
      tail = (tail + chunk.toString("utf8")).slice(-4000);
      void appendFile(log, chunk).catch(() => undefined);
    };
    child.stdout.on("data", record);
    child.stderr.on("data", record);
    child.on("error", error => { clearTimeout(timer); reject(error); });
    child.on("close", code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${file} ${args[0]} exited ${code}: ${tail.trim().split("\n").slice(-5).join("\n")}`));
    });
  });
}

/** Certificate bundles Linux distributions install; macOS has /etc/ssl/cert.pem and Windows uses its own store. */
const SYSTEM_CA_BUNDLES = ["/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt", "/etc/ssl/ca-bundle.pem", "/etc/ssl/cert.pem"];

/**
 * micromamba verifies HTTPS with the system's certificate bundle and aborts when there is none, as on minimal Linux
 * images (node:22-bookworm-slim, 2026-10-28). The roots built into Node.js then stand in; a system bundle, which may
 * carry a company's own CA, is always preferred.
 */
async function certificateArguments(root: string, platform: NodeJS.Platform): Promise<string[]> {
  if (platform !== "linux" || SYSTEM_CA_BUNDLES.some(path => existsSync(path))) return [];
  const bundle = join(root, "cacert.pem");
  await writeFile(bundle, rootCertificates.join("\n") + "\n");
  return ["--ssl-verify", bundle];
}

/** One install at a time across VS Code windows; a lock older than the install timeout belongs to a dead process. */
async function acquireLock(lock: string): Promise<() => Promise<void>> {
  try {
    const handle = await open(lock, "wx");
    await handle.writeFile(String(process.pid));
    await handle.close();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const age = Date.now() - (await stat(lock)).mtimeMs;
    if (age < 1_900_000) throw new Error("Another window is installing the Agent Factory tools.");
    await rm(lock, { force: true });
    return acquireLock(lock);
  }
  return () => rm(lock, { force: true });
}

/**
 * Install or repair the managed environment: download the pinned micromamba, check its SHA-256, then create the
 * environment from conda-forge and drop the package cache. Output goes to `install.log` in the tools folder.
 */
export async function installManagedSoftware(options: ManagedInstallOptions = {}): Promise<void> {
  const root = options.root ?? managedToolsRoot();
  const platform = options.platform ?? process.platform;
  const target = MICROMAMBA_ASSETS[`${platform}-${options.arch ?? process.arch}`];
  if (!target) throw new Error(`No managed tools are published for ${platform}-${options.arch ?? process.arch}.`);
  await mkdir(join(root, "bin"), { recursive: true });
  const release = await acquireLock(join(root, ".install.lock"));
  const log = join(root, "install.log");
  try {
    await writeFile(log, `Agent Factory tools install ${new Date().toISOString()}\n`);
    const micromamba = join(root, "bin", platform === "win32" ? "micromamba.exe" : "micromamba");
    const current = existsSync(micromamba) ? createHash("sha256").update(await readFile(micromamba)).digest("hex") : undefined;
    if (current !== target.sha256) {
      options.onStep?.("download");
      const binary = await (options.download ?? downloadBuffer)(
        `https://github.com/mamba-org/micromamba-releases/releases/download/${MICROMAMBA_RELEASE}/${target.asset}`);
      const digest = createHash("sha256").update(binary).digest("hex");
      if (digest !== target.sha256) throw new Error(`micromamba checksum mismatch (expected ${target.sha256}, got ${digest}).`);
      await writeFile(micromamba + ".download", binary);
      if (platform !== "win32") await chmod(micromamba + ".download", 0o755);
      await rename(micromamba + ".download", micromamba);
    }
    options.onStep?.("environment");
    const environment = { ...process.env, MAMBA_ROOT_PREFIX: join(root, "mamba") };
    const env = join(root, "env");
    // A partial environment from an interrupted install is replaced rather than patched.
    if (existsSync(env) && !managedSoftwareComplete(root, platform)) await rm(env, { recursive: true, force: true });
    const run = options.run ?? runLogged;
    await run(micromamba, [existsSync(env) ? "install" : "create", "-y", "-p", env, ...await certificateArguments(root, platform),
      "--override-channels", "-c", "conda-forge", ...MANAGED_PACKAGES], environment, log);
    options.onStep?.("cleanup");
    await run(micromamba, ["clean", "-a", "-y"], environment, log);
    if (!managedSoftwareComplete(root, platform)) throw new Error(`The environment was created but some tools are missing; see ${log}.`);
  } finally {
    await release();
  }
}
