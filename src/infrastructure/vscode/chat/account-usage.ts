/** Usage domain of the main chat: per-provider account windows shown in the status bar. */
import type { AccountLimits } from "../../agent-factory/runtime/client/agent-client";
import type { AccountUsage } from "../../../protocol/messages";
import type { ManagedPanel, PostMessage } from "./panels/managed-panel";
import { readAntigravityUsage } from "../../agent-factory/providers/accounts/antigravity-usage";
import { diagnostics, describeError, startTimer } from "../../../common/diagnostics";
import * as vscode from "vscode";

const ACCOUNT_USAGE_KEY = "agentFactory.accountUsage.v1";
const ANTIGRAVITY_USAGE_REFRESH_MS = 60_000;
const log = diagnostics("host.chat.accountUsage");

/** Provider account limits reported by runs or polled from the CLI, shared with every chat panel. */
export class AccountUsageStore {
  private antigravityUsageCheckedAt = 0;
  private antigravityUsageRefresh: Promise<void> | undefined;

  public constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly panels: () => Iterable<ManagedPanel>,
    private readonly post: PostMessage,
    /** Sends newly recorded windows to the plugin, which keeps account usage and decides the provider switch (unit E5). */
    private readonly report?: (accounts: Readonly<Record<string, AccountUsage>>) => void
  ) {}

  public accountUsage(): Readonly<Record<string, AccountUsage>> {
    // Hosts without global storage (test fixtures) have no reported windows.
    return this.context.globalState?.get<Record<string, AccountUsage>>(ACCOUNT_USAGE_KEY, {}) ?? {};
  }

  /** Keeps each provider's latest reported windows so every chat shows account limits, not just the active run. */
  public async recordAccountLimits({ provider, ...windows }: AccountLimits): Promise<void> {
    const accounts = this.accountUsage();
    const next = { ...accounts, [provider]: { ...accounts[provider], ...windows, reportedAt: Date.now() } };
    await this.context.globalState.update(ACCOUNT_USAGE_KEY, next);
    this.report?.({ [provider]: next[provider]! });
    for (const panel of this.panels()) {
      if (!panel.disposed) void this.post(panel.panel, { type: "usage.accounts", accounts: next });
    }
  }

  /** Antigravity reports quota only on request, so poll `agy /usage` (throttled) instead of waiting for runs. */
  public refreshAntigravityUsage(): Promise<void> {
    if (this.antigravityUsageRefresh) return this.antigravityUsageRefresh;
    if (Date.now() - this.antigravityUsageCheckedAt < ANTIGRAVITY_USAGE_REFRESH_MS) return Promise.resolve();
    this.antigravityUsageCheckedAt = Date.now();
    const elapsed = startTimer();
    this.antigravityUsageRefresh = (async () => {
      // An empty read keeps the previously recorded pools; the log is the only trace of the failed poll.
      const pools = await readAntigravityUsage();
      if (pools.length) log.debug("antigravity.poll.read", { pools: pools.length, durationMs: elapsed() });
      else log.warn("antigravity.poll.empty", { durationMs: elapsed(), keptPools: Object.keys(this.accountUsage()).filter(id => id.startsWith("antigravity")).length });
      for (const limits of pools) await this.recordAccountLimits(limits);
    })().catch(error => { log.warn("antigravity.poll.failed", { durationMs: elapsed(), error: describeError(error) }); }).finally(() => { this.antigravityUsageRefresh = undefined; });
    return this.antigravityUsageRefresh;
  }
}
