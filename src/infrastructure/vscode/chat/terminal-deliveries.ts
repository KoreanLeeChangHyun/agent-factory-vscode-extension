/** Delivery bookkeeping for terminal workflow results shown once per chat or project. */
import type { ChatPanelState } from "../../../modules/chat-panels/index";
import * as vscode from "vscode";

/** Once-only delivery of terminal workflow results, claimed per owner and acknowledged durably per project. */
export class TerminalDeliveries {
  private readonly terminalDeliveryClaims = new WeakMap<object, Set<string>>();
  private readonly projectDeliveryOwners = new Map<string, object>();
  private readonly terminalDeliveryWrites = new Map<string, Promise<void>>();

  public constructor(private readonly context: vscode.ExtensionContext) {}

  public claimTerminalDelivery(owner: object, key: string): (() => void) | undefined {
    let claims = this.terminalDeliveryClaims.get(owner);
    if (!claims) {
      claims = new Set();
      this.terminalDeliveryClaims.set(owner, claims);
    }
    if (claims.has(key)) return undefined;
    claims.add(key);
    return () => { claims?.delete(key); };
  }

  public projectDeliveryOwner(state: ChatPanelState, fallback: object): object {
    if (!state.projectRoot) return fallback;
    let owner = this.projectDeliveryOwners.get(state.projectRoot);
    if (!owner) { owner = {}; this.projectDeliveryOwners.set(state.projectRoot, owner); }
    return owner;
  }

  public async persistTerminalDeliveries(key: string, values: Record<string, unknown>, current: () => boolean, onlyMissing = false): Promise<void> {
    // Memento updates replace the whole value. Serialize merges so completions
    // from different panels cannot erase each other's durable acknowledgement.
    const write = (this.terminalDeliveryWrites.get(key) ?? Promise.resolve()).catch(() => {}).then(async () => {
      if (!current()) return;
      const existing = this.context.workspaceState?.get<Record<string, unknown>>(key);
      await this.context.workspaceState?.update(key, onlyMissing ? { ...values, ...existing } : { ...existing, ...values });
    });
    this.terminalDeliveryWrites.set(key, write);
    try { await write; }
    finally { if (this.terminalDeliveryWrites.get(key) === write) this.terminalDeliveryWrites.delete(key); }
  }
}
