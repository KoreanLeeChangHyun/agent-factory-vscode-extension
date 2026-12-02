import type * as vscode from "vscode";
import { PROVIDER_IDS, type ProviderAuthStatus, type ProviderId } from "../../../common/types/provider";
import { hasLoginCommand, loginTerminalLaunch, probeProviderAuth, type AuthProbe } from "../../agent-factory/providers/accounts/authentication";
import { runtimeEnvironment } from "../../agent-factory/providers/setup/process-environment";
import type { ProviderStatus } from "../../agent-factory/providers/setup/detection";

export interface ProviderAuthSnapshot {
  readonly auth: Partial<Readonly<Record<ProviderId, ProviderAuthStatus>>>;
  readonly checking: boolean;
  /** Providers whose sign-in terminal is still running. */
  readonly signingIn: readonly ProviderId[];
}

export interface ProviderAuthenticationOptions {
  readonly window: Pick<typeof vscode.window, "createTerminal" | "onDidCloseTerminal">;
  readonly statuses: () => readonly ProviderStatus[];
  readonly publish: (snapshot: ProviderAuthSnapshot) => unknown;
  readonly terminalName: (id: ProviderId) => string;
  readonly probe?: AuthProbe;
  readonly environment?: () => NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  /** How often a session-type sign-in terminal (agy) asks the CLI whether sign-in has finished. */
  readonly sessionCheckMs?: number;
}

export type ProviderLoginResult = "started" | "shown" | "unavailable" | "signed-in";

export const SESSION_SIGN_IN_CHECK_MS = 5_000;

/**
 * Sign-in state and sign-in terminals for the detected provider CLIs. Status checks run the CLI's
 * own non-interactive command in the same extension host (local, SSH, WSL or container) and with
 * the same executable and PATH that Work uses; a sign-in only ever starts from an explicit request.
 */
export class ProviderAuthentication {
  private auth: Partial<Record<ProviderId, ProviderAuthStatus>> = {};
  private pending?: Promise<void>;
  private checking = false;
  private queued = false;
  private readonly terminals = new Map<ProviderId, vscode.Terminal>();
  /** Session-type terminals still open after the CLI confirmed the sign-in. */
  private readonly settled = new Set<ProviderId>();
  private readonly sessionChecks = new Map<ProviderId, ReturnType<typeof setInterval>>();
  private readonly closeListener: vscode.Disposable;

  public constructor(private readonly options: ProviderAuthenticationOptions) {
    this.closeListener = options.window.onDidCloseTerminal(terminal => {
      for (const [id, owned] of this.terminals) {
        if (owned !== terminal) continue;
        this.forget(id);
        // Closing the terminal proves nothing about the sign-in; ask the CLI again.
        void this.refresh();
      }
    });
  }

  public snapshot(): ProviderAuthSnapshot {
    return { auth: this.auth, checking: this.checking, signingIn: [...this.terminals.keys()].filter(id => !this.settled.has(id)) };
  }

  /** Re-check every provider; overlapping requests share one check and run once more afterwards. */
  public refresh(): Promise<void> {
    if (this.pending) {
      this.queued = true;
      return this.pending;
    }
    this.checking = true;
    const pending = (async () => {
      try {
        do {
          this.queued = false;
          await this.options.publish(this.snapshot());
          const statuses = this.options.statuses();
          // Each answer is shown as soon as it arrives, so a fast CLI does not wait for the slowest one.
          const next: Partial<Record<ProviderId, ProviderAuthStatus>> = {};
          await Promise.all(PROVIDER_IDS.map(async id => {
            const status = statuses.find(item => item.id === id);
            const path = status?.detected ? status.path : undefined;
            const result = await probeProviderAuth(id, path, this.options.probe);
            next[id] = result;
            this.auth = { ...this.auth, [id]: result };
            await this.options.publish(this.snapshot());
          }));
          // Drop answers for providers no longer probed in this round.
          this.auth = next;
        } while (this.queued);
      } finally {
        this.pending = undefined;
        this.checking = false;
      }
      await this.options.publish(this.snapshot());
    })();
    this.pending = pending;
    return pending;
  }

  /**
   * Start the provider's own sign-in in a terminal, or reveal the one already running. A CLI without a
   * sign-in command only opens an ordinary session, so a confirmed sign-in is reported instead unless
   * the caller asks to open the session anyway (for example to switch accounts).
   */
  public login(id: ProviderId, options: { readonly force?: boolean } = {}): ProviderLoginResult {
    const running = this.terminals.get(id);
    if (running && running.exitStatus === undefined) {
      running.show();
      return "shown";
    }
    if (running) {
      this.forget(id);
      running.dispose();
    }
    const path = this.options.statuses().find(item => item.id === id && item.detected)?.path;
    const known = this.auth[id];
    if (!options.force && !hasLoginCommand(id) && path && known?.state === "signed-in" && known.path === path) return "signed-in";
    const launch = path ? loginTerminalLaunch(id, path, this.options.platform) : undefined;
    if (!path || !launch) return "unavailable";
    const environment = (this.options.environment ?? runtimeEnvironment)();
    const pathKey = environment.PATH === undefined && environment.Path !== undefined ? "Path" : "PATH";
    const terminal = this.options.window.createTerminal({
      name: this.options.terminalName(id),
      shellPath: launch.file,
      shellArgs: typeof launch.args === "string" ? launch.args : [...launch.args],
      ...(environment[pathKey] ? { env: { [pathKey]: environment[pathKey] } } : {})
    });
    this.terminals.set(id, terminal);
    if (!hasLoginCommand(id)) this.watchSession(id, path);
    terminal.show();
    void this.options.publish(this.snapshot());
    return "started";
  }

  public dispose(): void {
    this.closeListener.dispose();
    for (const id of [...this.terminals.keys()]) this.forget(id);
  }

  /** Ask a session-type CLI until it confirms the sign-in; its terminal stays open for the session. */
  private watchSession(id: ProviderId, path: string): void {
    let checking = false;
    const timer = setInterval(() => {
      if (checking) return;
      checking = true;
      void (async () => {
        try {
          const result = await probeProviderAuth(id, path, this.options.probe);
          if (this.sessionChecks.get(id) !== timer) return;
          this.auth = { ...this.auth, [id]: result };
          if (result.state === "signed-in") {
            this.settled.add(id);
            this.stopWatching(id);
          }
          await this.options.publish(this.snapshot());
        } finally {
          checking = false;
        }
      })();
    }, this.options.sessionCheckMs ?? SESSION_SIGN_IN_CHECK_MS);
    this.sessionChecks.set(id, timer);
  }

  private stopWatching(id: ProviderId): void {
    const timer = this.sessionChecks.get(id);
    if (timer !== undefined) clearInterval(timer);
    this.sessionChecks.delete(id);
  }

  private forget(id: ProviderId): void {
    this.stopWatching(id);
    this.settled.delete(id);
    this.terminals.delete(id);
  }
}
