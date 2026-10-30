import { createServer, type Server, type Socket } from "node:net";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { openSealed, readRequest, sealingKeyPair, type SealedValue } from "./sudo-broker";

/** A key name is also the environment variable that carries its value into a command. */
export const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const MAX_VALUE_BYTES = 64 * 1024;
const MAX_CHALLENGES = 8;
const KEYS = "agentFactory.secureValues.keys";
const SCOPE = "agentFactory.secureValues.scope";
const TIMES = "agentFactory.secureValues.times";

/** The extension's SecretStorage: values never leave the extension host except into a requested command. */
export interface SecretVault {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
  delete(key: string): PromiseLike<void>;
}
/** Workspace state holding key names only, never values. */
export interface SecretIndex {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}
/** A registered key as the management page shows it; times are epoch milliseconds and never include the value. */
export interface SecretEntry { readonly name: string; readonly storedAt?: number; readonly usedAt?: number }
type SecretTimes = Record<string, { storedAt?: number; usedAt?: number }>;
export interface SecretOutput { exitCode: number; stdout: string; stderr: string }
export interface SecretLimits {
  readonly requestMs: number;
  readonly challengeMs: number;
  readonly executionMs: number;
  readonly maxOutputBytes: number;
}
const DEFAULT_LIMITS: SecretLimits = { requestMs: 10_000, challengeMs: 5 * 60_000, executionMs: 10 * 60_000, maxOutputBytes: 8 * 1024 * 1024 };

/** Handoff for runtime processes only; never written to the extension host's process.env. */
let handoff: { readonly environment: Readonly<Record<string, string>>; readonly keys: () => readonly string[] } | undefined;
export function secretHandoffEnvironment(): Readonly<Record<string, string>> {
  return handoff?.environment ?? {};
}
export function secretHandoffKeys(): readonly string[] {
  return handoff?.keys() ?? [];
}

/**
 * Stores secure values the Human typed as key and value, and runs agent commands with them.
 * Agents receive key names only; a value reaches a command as the environment variable named
 * by its key, and the command output returns with every value redacted.
 */
export class SecretBroker {
  private server?: Server;
  private directory?: string;
  private starting?: Promise<void>;
  private token?: Buffer;
  private readonly challenges = new Map<string, { readonly panelId: string; readonly privateKey: string; readonly timer: NodeJS.Timeout }>();
  private readonly running = new Set<AbortController>();
  private readonly listeners = new Set<() => void>();
  /** Serializes index writes so concurrent stores, uses and deletions never drop a key or a time. */
  private writes: Promise<void> = Promise.resolve();

  public constructor(
    private readonly vault: () => SecretVault | undefined,
    private readonly index: () => SecretIndex | undefined,
    private readonly used: (names: readonly string[], executable: string) => void = () => undefined,
    private readonly limits: SecretLimits = DEFAULT_LIMITS
  ) {}

  public keys(): readonly string[] {
    const names = this.index()?.get<unknown>(KEYS);
    return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string" && SECRET_NAME.test(name)) : [];
  }

  /** Registered keys with when each was stored and last used. */
  public entries(): readonly SecretEntry[] {
    const times = this.times();
    return this.keys().map(name => ({ name, ...times[name] }));
  }

  /** Notifies when a key is stored, used or deleted. */
  public onDidChange(listener: () => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => { this.listeners.delete(listener); } };
  }

  /** Deletes a value and its key; agents stop receiving the key name from their next run. */
  public async remove(name: string): Promise<void> {
    if (!SECRET_NAME.test(name)) throw new Error("Invalid key");
    const vault = this.vault(), index = this.index();
    if (!vault || !index) throw new Error("Secure storage is unavailable");
    await vault.delete(await this.vaultKey(index, name));
    await this.updateIndex(index, (names, times) => {
      delete times[name];
      return names.filter(item => item !== name);
    });
  }

  /** A one-time public key for sealing one value in the chat. */
  public challenge(panelId: string, id: string): string {
    this.discard(id);
    if (this.challenges.size >= MAX_CHALLENGES) this.discard(this.challenges.keys().next().value!);
    const { publicKey, privateKey } = sealingKeyPair();
    const timer = setTimeout(() => this.discard(id), this.limits.challengeMs);
    timer.unref?.();
    this.challenges.set(id, { panelId, privateKey, timer });
    return publicKey;
  }

  public async store(panelId: string, id: string, name: string, sealed: SealedValue): Promise<void> {
    const challenge = this.challenges.get(id);
    this.discard(id);
    if (!challenge || challenge.panelId !== panelId) throw new Error("The secure input expired");
    if (!SECRET_NAME.test(name)) throw new Error("Invalid key");
    const vault = this.vault(), index = this.index();
    if (!vault || !index) throw new Error("Secure storage is unavailable");
    const value = await openSealed(challenge.privateKey, sealed);
    if (!value || value.includes("\0") || Buffer.byteLength(value) > MAX_VALUE_BYTES) throw new Error("Invalid value");
    await vault.store(await this.vaultKey(index, name), value);
    const storedAt = Date.now();
    await this.updateIndex(index, (names, times) => {
      times[name] = { ...times[name], storedAt };
      return names.includes(name) ? names : [...names, name].sort();
    });
  }

  private times(): SecretTimes {
    const saved = this.index()?.get<unknown>(TIMES);
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    const times: SecretTimes = {};
    for (const [name, value] of Object.entries(saved as Record<string, unknown>)) {
      if (!SECRET_NAME.test(name) || !value || typeof value !== "object") continue;
      const { storedAt, usedAt } = value as Record<string, unknown>;
      times[name] = { ...(Number.isFinite(storedAt) ? { storedAt: storedAt as number } : {}), ...(Number.isFinite(usedAt) ? { usedAt: usedAt as number } : {}) };
    }
    return times;
  }

  private updateIndex(index: SecretIndex, change: (names: readonly string[], times: SecretTimes) => readonly string[]): Promise<void> {
    const write = this.writes.then(async () => {
      const before = this.keys(), times = this.times();
      const names = change(before, times);
      if (names !== before) await index.update(KEYS, names);
      await index.update(TIMES, Object.fromEntries(Object.entries(times).filter(([name]) => names.includes(name))));
      for (const listener of this.listeners) listener();
    });
    this.writes = write.catch(() => undefined);
    return write;
  }

  public async start(helperPath: string): Promise<void> {
    if (this.server) return;
    if (this.starting) return this.starting;
    this.starting = this.listen(helperPath);
    try { await this.starting; } finally { this.starting = undefined; }
  }

  private async listen(helperPath: string): Promise<void> {
    const directory = await mkdtemp(join(tmpdir(), "agent-factory-secret-"));
    const socketPath = join(directory, "broker.sock");
    const server = createServer(socket => { void this.handle(socket); });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(socketPath, () => { server.off("error", reject); resolve(); });
      });
      this.directory = directory;
      this.server = server;
      this.token = randomBytes(32);
      handoff = { environment: { AGENT_FACTORY_SECRET_SOCKET: socketPath, AGENT_FACTORY_SECRET_HELPER: helperPath,
        AGENT_FACTORY_SECRET_TOKEN: this.token.toString("hex") }, keys: () => this.keys() };
    } catch (error) {
      server.close();
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
  }

  private async handle(socket: Socket): Promise<void> {
    const abort = new AbortController();
    this.running.add(abort);
    socket.once("close", () => abort.abort());
    try {
      const request = await readRequest(socket, this.limits.requestMs);
      if (!isRequest(request)) throw new Error("Expected secure value keys and a command");
      if (!this.authorized(request.token)) throw new Error("Secure value request is not authorized");
      const vault = this.vault(), index = this.index();
      if (!vault || !index) throw new Error("Secure storage is unavailable");
      const known = this.keys();
      const values: Record<string, string> = {};
      for (const name of request.secrets) {
        const value = known.includes(name) ? await vault.get(await this.vaultKey(index, name)) : undefined;
        if (!value) throw new Error(`Unknown secure value key: ${name}`);
        values[name] = value;
      }
      this.used(request.secrets, request.command[0]!);
      const usedAt = Date.now();
      void this.updateIndex(index, (names, times) => {
        for (const name of request.secrets) if (names.includes(name)) times[name] = { ...times[name], usedAt };
        return names;
      }).catch(() => undefined);
      const output = await run(request.command, request.cwd, { ...request.env, ...values }, Object.values(values), abort.signal, this.limits);
      socket.end(JSON.stringify(output) + "\n");
    } catch (error) {
      if (!socket.destroyed) socket.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }) + "\n");
    } finally {
      this.running.delete(abort);
    }
  }

  /** SecretStorage is shared by every workspace, so values are keyed by a per-workspace scope. */
  private async vaultKey(index: SecretIndex, name: string): Promise<string> {
    let scope = index.get<unknown>(SCOPE);
    if (typeof scope !== "string" || !scope) {
      scope = randomUUID();
      await index.update(SCOPE, scope);
    }
    return `agentFactory.secureValue.${scope as string}.${name}`;
  }

  private discard(id: string): void {
    const challenge = this.challenges.get(id);
    if (!challenge) return;
    clearTimeout(challenge.timer);
    this.challenges.delete(id);
  }

  private authorized(token: string): boolean {
    if (!this.token || !/^[0-9a-f]{64}$/.test(token)) return false;
    return timingSafeEqual(Buffer.from(token, "hex"), this.token);
  }

  public dispose(): void {
    for (const id of [...this.challenges.keys()]) this.discard(id);
    this.listeners.clear();
    for (const abort of this.running) abort.abort();
    this.running.clear();
    this.server?.close();
    this.server = undefined;
    if (this.directory) void rm(this.directory, { recursive: true, force: true });
    this.directory = undefined;
    this.token?.fill(0);
    this.token = undefined;
    handoff = undefined;
  }
}

function isRequest(value: unknown): value is { token: string; secrets: string[]; command: string[]; cwd: string; env: Record<string, string> } {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  const { secrets, command, env } = record;
  return typeof record.token === "string" &&
    Array.isArray(secrets) && secrets.length > 0 && secrets.length <= 16 && new Set(secrets).size === secrets.length &&
    secrets.every(name => typeof name === "string" && SECRET_NAME.test(name)) &&
    Array.isArray(command) && command.length > 0 && typeof command[0] === "string" && command[0].length > 0 &&
    command.every(arg => typeof arg === "string" && !arg.includes("\0")) &&
    typeof record.cwd === "string" && isAbsolute(record.cwd) && !record.cwd.includes("\0") &&
    !!env && typeof env === "object" && !Array.isArray(env) &&
    Object.entries(env).every(([name, item]) => name.length > 0 && !/[=\0]/.test(name) && typeof item === "string" && !item.includes("\0"));
}

function run(command: readonly string[], cwd: string, env: Record<string, string>, secrets: readonly string[], signal: AbortSignal, limits: SecretLimits): Promise<SecretOutput> {
  return new Promise((resolve, reject) => {
    const child = spawn(command[0]!, command.slice(1), { cwd, env, stdio: ["ignore", "pipe", "pipe"], signal });
    const stdout: Buffer[] = [], stderr: Buffer[] = [];
    let outputBytes = 0, failure: string | undefined;
    const stop = (reason: string) => { failure ??= reason; child.kill("SIGTERM"); };
    const deadline = setTimeout(() => stop("Command timed out"), limits.executionMs);
    const collect = (target: Buffer[]) => (chunk: Buffer) => {
      outputBytes += chunk.length;
      if (outputBytes > limits.maxOutputBytes) { stop("Command output is too large"); return; }
      target.push(chunk);
    };
    child.stdout.on("data", collect(stdout));
    child.stderr.on("data", collect(stderr));
    child.once("error", error => { clearTimeout(deadline); reject(error); });
    child.once("close", code => {
      clearTimeout(deadline);
      if (failure) { reject(new Error(failure)); return; }
      // Longer values first, so a value that contains another is redacted whole.
      const ordered = [...secrets].sort((left, right) => right.length - left.length);
      const clean = (chunks: Buffer[]) => ordered.reduce((text, secret) => text.replaceAll(secret, "[redacted]"), Buffer.concat(chunks).toString("utf8"));
      resolve({ exitCode: code ?? 1, stdout: clean(stdout), stderr: clean(stderr) });
    });
  });
}
