import { type ChildProcess, spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";

// The composer's shell mode ("!" first, Human 2026-11-15: "! 누르면 쉘 실행 되도록 해주셈 … 클로드 코드와 같은 방식"): the
// extension host runs the Human's command itself, without a model, the router or a runtime session. The output is shown in
// the chat and travels with the next message the Human sends. There is no time limit (the block's stop button ends it) and
// no interactive input (stdin is closed).

/** Characters kept for display and for the next message: the start of the output and, mostly, its end. */
export const USER_SHELL_HEAD_LIMIT = 4 * 1024;
export const USER_SHELL_TAIL_LIMIT = 28 * 1024;
/** How often a running command's output reaches the chat. */
const OUTPUT_INTERVAL_MS = 100;
/** After the shell exits, how long output its background children still write is awaited before the block finishes. */
const DRAIN_AFTER_EXIT_MS = 500;
/** A stopped process group that ignores SIGTERM is killed after this delay. */
const KILL_AFTER_MS = 2000;

export interface UserShellOutput {
  readonly output: string;
  readonly truncated: boolean;
  /** Characters left out between the kept start and end. */
  readonly omitted: number;
}

/** Keeps the first and the last characters of a stream of output, counting what was left out between them. */
export class UserShellOutputBuffer {
  private head = "";
  private tail = "";
  private omitted = 0;
  public constructor(private readonly headLimit = USER_SHELL_HEAD_LIMIT, private readonly tailLimit = USER_SHELL_TAIL_LIMIT) {}

  public append(text: string): void {
    if (!text) return;
    if (this.head.length < this.headLimit) {
      const room = this.headLimit - this.head.length;
      this.head += text.slice(0, room);
      text = text.slice(room);
      if (!text) return;
    }
    this.tail += text;
    if (this.tail.length > this.tailLimit) {
      let cut = this.tail.length - this.tailLimit;
      // Never keep half of a surrogate pair.
      if (/[\uDC00-\uDFFF]/.test(this.tail[cut] ?? "")) cut += 1;
      this.omitted += cut;
      this.tail = this.tail.slice(cut);
    }
  }

  public snapshot(): UserShellOutput {
    return {
      output: this.omitted ? `${this.head}\n[… ${this.omitted} characters omitted …]\n${this.tail}` : this.head + this.tail,
      truncated: this.omitted > 0,
      omitted: this.omitted
    };
  }
}

export interface UserShellInvocation {
  readonly file: string;
  readonly args: readonly string[];
  readonly windowsVerbatimArguments: boolean;
}

/** The Human's default shell runs the command: `$SHELL -c` (or /bin/sh), and `%ComSpec% /d /s /c` on Windows. */
export function userShellInvocation(command: string, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): UserShellInvocation {
  if (platform === "win32") {
    return { file: env.ComSpec || env.COMSPEC || "cmd.exe", args: ["/d", "/s", "/c", `"${command}"`], windowsVerbatimArguments: true };
  }
  return { file: env.SHELL || "/bin/sh", args: ["-c", command], windowsVerbatimArguments: false };
}

export interface UserShellResult extends UserShellOutput {
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly durationMs: number;
  /** The Human stopped it with the block's stop button. */
  readonly stopped: boolean;
  /** The shell could not start (for example a missing working folder). */
  readonly error?: string;
}

export interface UserShellListener {
  started?(pid: number | undefined): void;
  output(snapshot: UserShellOutput): void;
  finished(result: UserShellResult): void;
}

interface Run {
  readonly child: ChildProcess;
  stopped: boolean;
  killTimer?: NodeJS.Timeout;
}

/** Runs the Human's shell commands, keyed by owner (a chat panel) and command ID. */
export class UserShellRunner {
  private readonly runs = new Map<string, Run>();
  public constructor(private readonly platform: NodeJS.Platform = process.platform,
    private readonly env: NodeJS.ProcessEnv = process.env) {}

  public running(owner: string, id: string): boolean { return this.runs.has(key(owner, id)); }

  /** Starts the command; false when the same command ID is already running. */
  public start(owner: string, id: string, command: string, cwd: string, listener: UserShellListener): boolean {
    const runKey = key(owner, id);
    if (this.runs.has(runKey)) return false;
    const startedAt = Date.now();
    const buffer = new UserShellOutputBuffer();
    const invocation = userShellInvocation(command, this.platform, this.env);
    let finished = false;
    let dirty = false;
    let flushTimer: NodeJS.Timeout | undefined;
    let drainTimer: NodeJS.Timeout | undefined;
    let exit: { code: number | null; signal: string | null } | undefined;
    const flush = () => {
      flushTimer = undefined;
      if (!dirty || finished) return;
      dirty = false;
      listener.output(buffer.snapshot());
    };
    const finish = (error?: string) => {
      if (finished) return;
      finished = true;
      if (flushTimer) clearTimeout(flushTimer);
      if (drainTimer) clearTimeout(drainTimer);
      if (run.killTimer) clearTimeout(run.killTimer);
      if (this.runs.get(runKey) === run) this.runs.delete(runKey);
      for (const decoder of decoders) buffer.append(decoder.end());
      // A background child that keeps the pipes open must not keep the block running after the shell exited.
      child.stdout?.destroy();
      child.stderr?.destroy();
      listener.finished({ ...buffer.snapshot(), exitCode: exit?.code ?? null, signal: exit?.signal ?? null,
        durationMs: Date.now() - startedAt, stopped: run.stopped, ...(error ? { error } : {}) });
    };
    const child = spawn(invocation.file, [...invocation.args], {
      cwd, env: this.env, stdio: ["ignore", "pipe", "pipe"],
      // Its own process group, so the stop button ends the commands the shell started too.
      detached: this.platform !== "win32",
      windowsHide: true,
      windowsVerbatimArguments: invocation.windowsVerbatimArguments
    });
    const run: Run = { child, stopped: false };
    const decoders = [new StringDecoder("utf8"), new StringDecoder("utf8")];
    const receive = (decoder: StringDecoder) => (chunk: Buffer) => {
      buffer.append(decoder.write(chunk));
      dirty = true;
      flushTimer ??= setTimeout(flush, OUTPUT_INTERVAL_MS);
    };
    child.stdout?.on("data", receive(decoders[0]!));
    child.stderr?.on("data", receive(decoders[1]!));
    child.on("error", error => finish(error.message));
    child.on("exit", (code, signal) => {
      exit = { code, signal };
      drainTimer = setTimeout(() => finish(), DRAIN_AFTER_EXIT_MS);
    });
    child.on("close", (code, signal) => {
      exit ??= { code, signal };
      finish();
    });
    this.runs.set(runKey, run);
    listener.started?.(child.pid);
    return true;
  }

  /** Ends the command's whole process group; false when it is not running. */
  public stop(owner: string, id: string): boolean {
    const run = this.runs.get(key(owner, id));
    if (!run) return false;
    run.stopped = true;
    this.terminate(run, "SIGTERM");
    run.killTimer ??= setTimeout(() => { if (run.child.exitCode === null && run.child.signalCode === null) this.terminate(run, "SIGKILL"); }, KILL_AFTER_MS);
    return true;
  }

  /** Stops every command of one owner, for example a chat that closed or reloaded. */
  public stopOwner(owner: string): void {
    for (const runKey of [...this.runs.keys()]) {
      if (runKey.startsWith(owner + "\u0000")) this.stop(owner, runKey.slice(owner.length + 1));
    }
  }

  public dispose(): void {
    for (const run of this.runs.values()) {
      run.stopped = true;
      this.terminate(run, "SIGKILL");
    }
  }

  private terminate(run: Run, signal: NodeJS.Signals): void {
    const pid = run.child.pid;
    if (pid === undefined) return;
    try {
      if (this.platform === "win32") {
        spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => undefined);
      } else {
        process.kill(-pid, signal);
      }
    } catch {
      try { run.child.kill(signal); } catch { /* Already gone. */ }
    }
  }
}

function key(owner: string, id: string): string { return owner + "\u0000" + id; }
