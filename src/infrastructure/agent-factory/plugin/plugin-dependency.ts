import { localize } from "../../../common/localization";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { codexExecutable, runtimeEnvironment } from "../providers/setup/process-environment";

const LIST_INSTALLED_ARGUMENTS = ["plugin", "list", "--json"] as const;
const LIST_AVAILABLE_ARGUMENTS = ["plugin", "list", "--available", "--json"] as const;
const MAX_OUTPUT_BYTES = 256 * 1024;
// The repair-only catalog is substantially larger than the installed list, but remains bounded.
const MAX_AVAILABLE_OUTPUT_BYTES = 4 * 1024 * 1024;
const LIST_TIMEOUT_MS = 15_000;
const LIST_RETRY_DELAY_MS = 1_000;
const ADD_TIMEOUT_MS = 30_000;
const OFFICIAL_SOURCE = "KoreanLeeChangHyun/agent-factory-codex-plugin";
const pendingRepairs = new WeakMap<ProcessRunner, { version: string; promise: Promise<void> }>();

export interface ProcessRunOptions {
  readonly timeout: number;
  readonly maxBuffer: number;
}

export interface ProcessResult {
  readonly stdout: string;
  readonly stderr?: string;
}

export type ProcessRunner = (
  executable: string,
  arguments_: readonly string[],
  options: ProcessRunOptions
) => Promise<ProcessResult>;

interface PluginRecord {
  readonly pluginId: string;
  readonly name: string;
  readonly marketplaceName: string;
  readonly version: string;
  readonly installed: boolean;
  readonly enabled: boolean;
}

export class PluginDependencyError extends Error {
  public constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PluginDependencyError";
  }
}

class InvalidJsonError extends PluginDependencyError {}

/** Coalesce one provider's concurrent preparation and clear both success and failure. */
export async function sharePluginPreparation(
  pending: WeakMap<ProcessRunner, Promise<void>>,
  runner: ProcessRunner,
  prepare: () => Promise<void>
): Promise<void> {
  const inFlight = pending.get(runner);
  if (inFlight) return inFlight;
  const promise = prepare();
  pending.set(runner, promise);
  try {
    await promise;
  } finally {
    pending.delete(runner);
  }
}

export async function ensureAgentFactoryPlugin(
  requiredExtensionVersion: string,
  runner: ProcessRunner = runProcess
): Promise<void> {
  const requiredBase = semanticBase(requiredExtensionVersion);
  const pending = pendingRepairs.get(runner);
  if (pending) {
    if (pending.version === requiredBase) return pending.promise;
    await pending.promise.catch(() => undefined);
    return ensureAgentFactoryPlugin(requiredExtensionVersion, runner);
  }
  const promise = ensurePlugin(requiredBase, runner);
  pendingRepairs.set(runner, { version: requiredBase, promise });
  try {
    await promise;
  } finally {
    pendingRepairs.delete(runner);
  }
}

/**
 * Read-only: prefer an active installation matching the extension over other marketplace copies.
 * A failed plugin list is thrown so it is not mistaken for an outdated install.
 */
export async function readInstalledCodexPluginVersion(runner: ProcessRunner = runProcess, requiredVersion?: string): Promise<string | undefined> {
  return (await readInstalledCodexPlugin(runner, requiredVersion))?.version;
}

export interface InstalledCodexPlugin {
  readonly version: string;
  readonly source: { readonly command: "codex plugin list"; readonly marketplace: string; readonly scoped: boolean };
}

/** Keep the CLI's installation/enabled evidence, including the marketplace that supplied the version. */
export async function readInstalledCodexPlugin(runner: ProcessRunner = runProcess, requiredVersion?: string): Promise<InstalledCodexPlugin | undefined> {
  if (requiredVersion) {
    try {
      // Codex 0.170 also fetches the remote catalog for an installed-only global list.
      // Explicit marketplace queries avoid that network dependency without guessing from cache folders.
      const marketplaces = await listMarketplaces(runner);
      const records: PluginRecord[] = [];
      for (const marketplace of marketplaces) {
        const listed = await listPlugins(runner, "installed", marketplace.name);
        records.push(...listed.filter(record => record.marketplaceName === marketplace.name));
      }
      const matching = records.find(record => record.name === "agent-factory" && record.installed && record.enabled
        && semanticBase(record.version) === semanticBase(requiredVersion));
      if (matching) return installedPlugin(matching, true);
    } catch {
      // Older CLIs and invalid snapshots still get the existing authoritative global query/error.
    }
  }
  // Configured marketplaces are not the entire remote catalog. Only a successful global
  // list may establish absence or select a nonmatching version; partial reads cannot do so.
  const records = await listPlugins(runner, "installed");
  const active = records.filter(record => record.name === "agent-factory" && record.installed && record.enabled);
  const matching = requiredVersion
    ? active.find(record => semanticBase(record.version) === semanticBase(requiredVersion)) : undefined;
  const selected = matching ?? active[0];
  return selected ? installedPlugin(selected, false) : undefined;
}

function installedPlugin(record: PluginRecord, scoped: boolean): InstalledCodexPlugin {
  return { version: record.version, source: { command: "codex plugin list", marketplace: record.marketplaceName, scoped } };
}

async function ensurePlugin(requiredBase: string, runner: ProcessRunner): Promise<void> {
  let records = await listPlugins(runner, "installed");
  if (hasCompatibleInstalledPlugin(records, requiredBase)) return;

  await ensureOfficialMarketplace(runner);
  const availableRecords = await listPlugins(runner, "available");
  const candidate = availableRecords
    .filter((record) => record.name === "agent-factory" && semanticBase(record.version) === requiredBase)
    .sort(compareCandidates)[0];
  if (!candidate) {
    throw new PluginDependencyError(
      localize("ui.unable.to.install.agent.factory.plugin.version.0.the.configured.catalogs.do.not.offer.this.exact.version.refresh.the.official.marketplace.or.install.the.matching.extension.version.then.retry", requiredBase)
    );
  }

  const addResult = await invoke(
    runner,
    ["plugin", "add", candidate.pluginId, "--json"],
    ADD_TIMEOUT_MS,
    localize("ui.agent.factory.plugin.installation")
  );
  parseJsonObject(addResult.stdout, localize("ui.agent.factory.plugin.installation.result"));

  records = await listPlugins(runner, "installed");
  if (!hasCompatibleInstalledPlugin(records.filter((record) => record.pluginId === candidate.pluginId), requiredBase)) {
    throw new PluginDependencyError(
      localize("ui.unable.to.confirm.that.agent.factory.plugin.0.is.active.after.installation.check.the.codex.plugin.settings", requiredBase)
    );
  }
}

async function ensureOfficialMarketplace(runner: ProcessRunner): Promise<void> {
  if (await hasOfficialMarketplace(runner)) return;
  const result = await invoke(runner,
    ["plugin", "marketplace", "add", OFFICIAL_SOURCE, "--ref", "main", "--json"],
    ADD_TIMEOUT_MS, localize("ui.register.official.agent.factory.marketplace"));
  parseJsonObject(result.stdout, localize("ui.marketplace.registration.result"));
  if (!await hasOfficialMarketplace(runner)) {
    throw new PluginDependencyError(localize("ui.unable.to.confirm.official.agent.factory.marketplace.registration.retry.after.checking.codex.marketplace.settings"));
  }
}

async function listMarketplaces(runner: ProcessRunner): Promise<readonly (Record<string, unknown> & { name: string })[]> {
  const result = await invoke(runner, ["plugin", "marketplace", "list", "--json"],
    LIST_TIMEOUT_MS, localize("ui.list.codex.marketplaces"));
  const value = parseJsonObject(result.stdout, localize("ui.codex.marketplace.list"));
  if (!Array.isArray(value.marketplaces)
    || value.marketplaces.some((entry) => !isObject(entry) || !isNonEmptyString(entry.name))) {
    throw new PluginDependencyError(localize("ui.the.codex.marketplace.list.has.an.invalid.format"));
  }
  return value.marketplaces as (Record<string, unknown> & { name: string })[];
}

async function hasOfficialMarketplace(runner: ProcessRunner): Promise<boolean> {
  const matches = (await listMarketplaces(runner)).filter((entry) => entry.name === "agent-factory");
  if (!matches.length) return false;
  // CLI list exposes repository identity but may omit the configured ref. Never rewrite it.
  const sources = new Set([
    OFFICIAL_SOURCE,
    `https://github.com/${OFFICIAL_SOURCE}`,
    `https://github.com/${OFFICIAL_SOURCE}.git`,
    `git@github.com:${OFFICIAL_SOURCE}.git`,
    `ssh://git@github.com/${OFFICIAL_SOURCE}.git`
  ]);
  const source = matches[0]?.marketplaceSource;
  if (matches.length !== 1 || !isObject(source)
    || source.sourceType !== "git"
    || typeof source.source !== "string"
    || !sources.has(source.source)) {
    throw new PluginDependencyError(localize("ui.marketplace.name.conflict.agent.factory.is.configured.with.a.different.or.unconfirmed.source.resolve.it.in.codex.marketplace.settings.then.retry.no.source.was.overwritten"));
  }
  return true;
}

export function semanticBase(version: string): string {
  const base = version.split("+", 1)[0]?.trim();
  if (!base) throw new PluginDependencyError(localize("ui.the.plugin.version.is.empty.or.invalid"));
  return base;
}

async function listPlugins(
  runner: ProcessRunner,
  list: "installed" | "available",
  marketplace?: string
): Promise<readonly PluginRecord[]> {
  const includeAvailable = list === "available";
  const arguments_ = [...(includeAvailable ? LIST_AVAILABLE_ARGUMENTS : LIST_INSTALLED_ARGUMENTS),
    ...(marketplace ? ["--marketplace", marketplace] : [])];
  const result = await invoke(
    runner,
    arguments_,
    LIST_TIMEOUT_MS,
    includeAvailable ? localize("ui.list.available.codex.plugins") : localize("ui.list.installed.codex.plugins"),
    includeAvailable ? MAX_AVAILABLE_OUTPUT_BYTES : MAX_OUTPUT_BYTES
  );
  try {
    return parsePluginRecords(result.stdout, list);
  } catch (error) {
    if (!(error instanceof InvalidJsonError)) throw error;
    // A concurrent Codex update or plugin install can briefly disturb the list; retry once.
    await new Promise((resolve) => setTimeout(resolve, LIST_RETRY_DELAY_MS));
    const retry = await invoke(
      runner,
      arguments_,
      LIST_TIMEOUT_MS,
      includeAvailable ? localize("ui.list.available.codex.plugins") : localize("ui.list.installed.codex.plugins"),
      includeAvailable ? MAX_AVAILABLE_OUTPUT_BYTES : MAX_OUTPUT_BYTES
    );
    return parsePluginRecords(retry.stdout, list);
  }
}

async function invoke(
  runner: ProcessRunner,
  arguments_: readonly string[],
  timeout: number,
  operation: string,
  maxOutputBytes = MAX_OUTPUT_BYTES
): Promise<ProcessResult> {
  try {
    const result = await runner(codexExecutable(), arguments_, { timeout, maxBuffer: maxOutputBytes });
    if (typeof result?.stdout !== "string") {
      throw new PluginDependencyError(localize("ui.0.returned.a.non.string.result", operation));
    }
    if (Buffer.byteLength(result.stdout, "utf8") > maxOutputBytes) {
      throw new PluginDependencyError(localize("ui.0.output.exceeded.the.size.limit", operation));
    }
    return result;
  } catch (error) {
    if (error instanceof PluginDependencyError) throw error;
    if (isErrorWithCode(error, "ENOENT")) {
      throw new PluginDependencyError(
        localize("ui.0.failed.the.codex.cli.executable.was.not.found.check.its.installation.and.path", operation),
        { cause: error }
      );
    }
    if (isErrorWithCode(error, "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")) {
      throw new PluginDependencyError(localize("ui.0.output.exceeded.the.size.limit", operation), { cause: error });
    }
    if (isTimedOutProcess(error)) {
      throw new PluginDependencyError(localize("ui.0.timed.out.please.try.again.shortly", operation), { cause: error });
    }
    const stderr = isObject(error) && typeof error.stderr === "string" ? cleanOutput(error.stderr) : "";
    if (stderr) {
      // Codex refuses every command while config.toml is invalid; name the file instead of the install.
      const key = /failed to load configuration|config\.toml/i.test(stderr)
        ? "ui.0.failed.codex.configuration.is.invalid.1" : "ui.0.failed.codex.reported.1";
      throw new PluginDependencyError(localize(key, operation, stderr), { cause: error });
    }
    throw new PluginDependencyError(localize("ui.0.failed.check.the.codex.cli.installation.and.execution.environment", operation), {
      cause: error
    });
  }
}

function parsePluginRecords(
  stdout: string,
  list: "installed" | "available"
): readonly PluginRecord[] {
  let value: unknown;
  try {
    value = parseCliJson(stdout);
  } catch (error) {
    throw new InvalidJsonError(localize("ui.the.codex.plugin.list.is.not.valid.json.0", outputExcerpt(stdout)), { cause: error });
  }
  const records = Array.isArray(value)
    ? value
    : isObject(value) && Array.isArray(value[list])
      ? value[list]
      : isObject(value) && Array.isArray(value.plugins)
        ? value.plugins
        : undefined;
  if (!records) {
    throw new PluginDependencyError(localize("ui.the.codex.plugin.list.json.is.missing.the.0.array", list));
  }
  return records.map((record, index) => validatePluginRecord(record, index));
}

function validatePluginRecord(value: unknown, index: number): PluginRecord {
  if (!isObject(value)
    || !isNonEmptyString(value.pluginId)
    || !isNonEmptyString(value.name)
    || !isNonEmptyString(value.marketplaceName)
    || !isNonEmptyString(value.version)
    || typeof value.installed !== "boolean"
    || typeof value.enabled !== "boolean") {
    throw new PluginDependencyError(localize("ui.codex.plugin.list.record.0.has.an.invalid.format", index + 1));
  }
  return {
    pluginId: value.pluginId,
    name: value.name,
    marketplaceName: value.marketplaceName,
    version: value.version,
    installed: value.installed,
    enabled: value.enabled
  };
}

function parseJsonObject(stdout: string, label: string): Readonly<Record<string, unknown>> {
  let value: unknown;
  try {
    value = parseCliJson(stdout);
  } catch (error) {
    throw new InvalidJsonError(localize("ui.0.is.not.valid.json", label), { cause: error });
  }
  if (!isObject(value)) throw new PluginDependencyError(localize("ui.0.is.not.a.json.object", label));
  return value;
}

/**
 * Codex can print update notices or warnings on stdout around `--json` output after an
 * update. Parse the whole output first, then the JSON document that starts on its own line.
 */
export function parseCliJson(stdout: string): unknown {
  try {
    return JSON.parse(stdout);
  } catch (error) {
    const starts = [...stdout.matchAll(/^[ \t]*[{[]/gm)].map((match) => match.index ?? 0);
    for (const start of starts) {
      const text = stdout.slice(start);
      const closer = text.trimStart()[0] === "{" ? "}" : "]";
      for (let end = text.lastIndexOf(closer); end >= 0; end = text.lastIndexOf(closer, end - 1)) {
        const trailing = text.slice(end + 1);
        // Only trailing text on separate lines is ignored; a closer inside a notice is not an end.
        if (trailing.trim() && !/^[ \t]*\r?\n/.test(trailing)) continue;
        try { return JSON.parse(text.slice(0, end + 1)); } catch { /* try an earlier closer */ }
      }
    }
    throw error;
  }
}

function cleanOutput(value: string): string {
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join(" ");
  return text.length > 500 ? text.slice(0, 500) + "…" : text;
}

function outputExcerpt(stdout: string): string {
  const line = stdout.split(/\r?\n/).map((value) => value.trim()).find(Boolean) ?? "";
  // eslint-disable-next-line no-control-regex
  const clean = line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/[\x00-\x1f\x7f]/g, " ");
  return clean ? `(${clean.length > 120 ? clean.slice(0, 120) + "…" : clean})` : localize("ui.empty.output");
}

function hasCompatibleInstalledPlugin(records: readonly PluginRecord[], requiredBase: string): boolean {
  return records.some((record) => record.name === "agent-factory"
    && record.installed
    && record.enabled
    && semanticBase(record.version) === requiredBase);
}

function compareCandidates(left: PluginRecord, right: PluginRecord): number {
  const leftOfficial = left.marketplaceName === "agent-factory" ? 0 : 1;
  const rightOfficial = right.marketplaceName === "agent-factory" ? 0 : 1;
  return leftOfficial - rightOfficial
    || left.marketplaceName.localeCompare(right.marketplaceName)
    || left.pluginId.localeCompare(right.pluginId);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isErrorWithCode(error: unknown, code: string): boolean {
  return isObject(error) && error.code === code;
}

function isTimedOutProcess(error: unknown): boolean {
  return isObject(error) && error.killed === true;
}

export const runProcess: ProcessRunner = (executable, arguments_, options) => new Promise((resolve, reject) => {
  execFile(executable, [...arguments_], {
    env: runtimeEnvironment(),
    // Do not load project-local Codex configuration during dependency installation.
    cwd: homedir(),
    encoding: "utf8",
    timeout: options.timeout,
    maxBuffer: options.maxBuffer,
    windowsHide: true
  }, (error, stdout, stderr) => {
    // execFile passes the output beside the error, not on it; keep it so Codex's own reason reaches the screen.
    if (error) reject(Object.assign(error, { stdout, stderr }));
    else resolve({ stdout, stderr });
  });
});
