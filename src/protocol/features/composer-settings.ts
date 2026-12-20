/** Composer settings (refactoring unit E10, protocol split): prompt shortcuts, task selection and composer settings messages. */
import type { ProviderAuthStatus, ProviderId } from "../../common/types/provider";
import { TASK_MODES } from "../../common/types/agent-runtime";

/** A personal saved prompt inserted into the composer by typing "/" and its name. */
export interface PromptShortcut {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly body: string;
  readonly revision: number;
  readonly updatedAt: string;
}

// Composer selections are distinct from the runtime's supported route enum.
export const TASK_SELECTIONS = [...TASK_MODES] as const;

export type TaskSelection = typeof TASK_SELECTIONS[number];

// ---- Providers: status, sign-in, versions and CLI theme (was protocol/features/composer-settings.ts) ----
export interface ProviderAuthSnapshot {
  readonly auth: Partial<Readonly<Record<ProviderId, ProviderAuthStatus>>>;
  readonly checking: boolean;
  /** Providers whose sign-in terminal is still running. */
  readonly signingIn: readonly ProviderId[];
}

export interface CliTheme {
  name?: string;
  theme?: {
    name: string;
    settings: Array<{ scope?: string | string[]; settings: Record<string, string> }>;
  };
  error?: string;
}

export interface ProviderVersionCatalog {
  readonly factory: readonly string[];
  readonly cli: Readonly<Partial<Record<"codex" | "claude", readonly string[]>>>;
  readonly errors: Readonly<Partial<Record<"factory" | "codex" | "claude", boolean>>>;
}

/** Latest account-wide limit windows reported by a provider; resets are Unix seconds, reportedAt is epoch ms. */
export interface AccountUsage {
  readonly fiveHourUsedPercent?: number;
  readonly fiveHourResetsAt?: number;
  readonly weeklyUsedPercent?: number;
  readonly weeklyResetsAt?: number;
  readonly reportedAt: number;
}

/** Sanitized provider account observations. Credentials and account identities never cross this boundary. */
export interface AccountQuotaWindow {
  readonly id: string;
  readonly label: string;
  readonly durationMinutes?: number;
  readonly usedPercent: number;
  readonly resetsAt?: number;
}

export interface ProviderAccountUsage {
  readonly provider: "codex" | "claude" | "antigravity";
  readonly source: "codex-app-server" | "claude-oauth" | "agy";
  readonly status: "ok" | "unavailable" | "error";
  /** The latest attempt, successful or not. */
  readonly checkedAt: string;
  /** When the shown windows were read. Older than `checkedAt` when the latest attempt failed for the same account. */
  readonly succeededAt?: string;
  readonly plan?: string;
  readonly issue?: "missing-cli" | "not-signed-in" | "unsupported" | "no-data" | "fetch-failed";
  readonly windows: readonly AccountQuotaWindow[];
  readonly history?: {
    readonly lifetimeTokens?: number;
    readonly scope?: "account" | "local";
    readonly partial?: boolean;
    readonly issue?: "fetch-failed";
    readonly daily: readonly { readonly date: string; readonly tokens: number }[];
  };
}

// ---- Skills, MCP servers and hooks of the chat's provider (design-main-chat 30) ----
/** The plugin's `exec.py extensions` document; the webview reads its fields itself and shows what it does not know as text. */
export type ProviderExtensionsDocument = Readonly<Record<string, unknown>> & { readonly kind: "provider-extensions" };

/** The webview messages of `/mcp`, `/hooks` and `/skills`; one part of `ClientMessage` (protocol/messages.ts). */
export type ProviderExtensionsClientMessage =
  | { readonly type: "extensions.request"; readonly check?: true }
  | { readonly type: "extensions.mcp.toggle"; readonly server: string; readonly enabled: boolean }
  | { readonly type: "extensions.mcp.reconnect"; readonly server: string };

/** The host's answer; `server` names the one server a toggle or reconnect was about. */
export type ProviderExtensionsHostMessage =
  { readonly type: "extensions.result"; readonly document?: ProviderExtensionsDocument; readonly error?: string; readonly server?: string };

const SERVER_NAME = /^[A-Za-z0-9][A-Za-z0-9._:@/ -]{0,127}$/;

/** Validates one message of this feature (`parseClientMessage` has already checked its type name). */
export function parseProviderExtensionsMessage(value: Record<string, unknown>): ProviderExtensionsClientMessage | undefined {
  if (value.type === "extensions.request") return value.check === true ? { type: "extensions.request", check: true } : { type: "extensions.request" };
  const server = value.server;
  if (typeof server !== "string" || !SERVER_NAME.test(server)) return undefined;
  if (value.type === "extensions.mcp.reconnect") return { type: "extensions.mcp.reconnect", server };
  if (value.type === "extensions.mcp.toggle" && typeof value.enabled === "boolean") return { type: "extensions.mcp.toggle", server, enabled: value.enabled };
  return undefined;
}
