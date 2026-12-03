/** Brokers (refactoring unit E10, protocol split): host dialogs, sudo prompts and secure keys as the webview sees them. */

export interface SudoChallenge {
  readonly type: "sudo.challenge";
  readonly id: string;
  readonly command: readonly string[];
  readonly publicKey: string;
  readonly cwd: string;
  readonly runId: string;
  readonly agentId: string;
}

export interface HostDialogRequest {
  readonly kind: "confirm" | "alert";
  readonly title: string;
  readonly message: string;
  readonly detail?: string;
  /** The confirm button of a confirmation, or the single close button of an alert. */
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
}

/** A registered key as the management page shows it; times are epoch milliseconds and never include the value. */
export interface SecretEntry { readonly name: string; readonly storedAt?: number; readonly usedAt?: number }

/** The Variables window's tabs: prompt shortcuts ("/") and secure keys ("$"). */
export type VariablesSection = "shortcuts" | "secrets";

/** The brokers messages the webview sends; one part of `ClientMessage` (protocol/messages.ts). */
export type BrokersClientMessage =
  | { readonly type: "host.dialog.result"; readonly id: string; readonly confirmed: boolean }
  | { readonly type: "sudo.reply"; readonly id: string; readonly key?: string; readonly iv?: string; readonly data?: string; readonly cancelled?: boolean }
  /** Secure input: the value is sealed with the host's one-time key from secret.challenge; agents only see `name`. */
  | { readonly type: "secret.prepare"; readonly id: string }
  | { readonly type: "secret.store"; readonly id: string; readonly name: string; readonly key: string; readonly iv: string; readonly data: string }
  /** Secure key management page: list registered keys (names and times only) and delete one. */
  | { readonly type: "secret.list" }
  | { readonly type: "secret.delete"; readonly name: string };

/** The brokers messages the host sends; one part of `HostMessage` (protocol/messages.ts). */
export type BrokersHostMessage =
  | { readonly type: "sudo.closed" }
  | { readonly type: "secret.challenge"; readonly id: string; readonly publicKey: string }
  | { readonly type: "secret.stored"; readonly id: string; readonly name: string; readonly failed?: true }
  | { readonly type: "secret.entries"; readonly entries: readonly SecretEntry[] }
  | { readonly type: "secret.deleted"; readonly name: string; readonly failed?: true };

/** Validates one brokers message (`parseClientMessage` has already checked its type name). */
export function parseBrokersMessage(value: Record<string, unknown>): BrokersClientMessage | undefined {
  switch (value.type) {
  case "host.dialog.result":
    if (typeof value.id !== "string" || !/^[0-9a-f-]{36}$/.test(value.id) || typeof value.confirmed !== "boolean") return undefined;
    return { type: "host.dialog.result", id: value.id, confirmed: value.confirmed };
  case "sudo.reply":
    if (typeof value.id !== "string" || !/^[0-9a-f-]{36}$/.test(value.id)) return undefined;
    if (value.cancelled === true) return { type: "sudo.reply", id: value.id, cancelled: true };
    if ([value.key, value.iv, value.data].every(part => typeof part === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(part)))
      return { type: "sudo.reply", id: value.id, key: value.key as string, iv: value.iv as string, data: value.data as string };
    return undefined;
  case "secret.prepare":
    if (typeof value.id !== "string" || !/^[0-9a-f-]{36}$/.test(value.id)) return undefined;
    return { type: "secret.prepare", id: value.id };
  case "secret.store":
    if (typeof value.id !== "string" || !/^[0-9a-f-]{36}$/.test(value.id) ||
        typeof value.name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(value.name)) return undefined;
    if ([value.key, value.iv, value.data].every(part => typeof part === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(part)))
      return { type: "secret.store", id: value.id, name: value.name, key: value.key as string, iv: value.iv as string, data: value.data as string };
    return undefined;
  case "secret.list":
    return { type: "secret.list" };
  case "secret.delete":
    if (typeof value.name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(value.name)) return undefined;
    return { type: "secret.delete", name: value.name };
  }
  return undefined;
}
