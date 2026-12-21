/**
 * The chat's tokens and cost by answer, by helper and in total (design-main-chat 32.4, Claude Code `/cost`). The plugin
 * sums the conversation's run records (`exec.py conversation-usage`); the host reads them when the chat opens, when a
 * run ends and when a helper ends, and the screen shows them. Nothing here estimates usage the plugin did not report.
 */
import { readConversationUsage } from "../../../../protocol/features/chat";
import type { ManagedPanel } from "../panels/managed-panel";
import type { PanelHost } from "../panels/panel-host";

type Host = Pick<PanelHost, "post" | "connectPanelRuntime" | "isFormerConductorChat">;
interface UsageClient {
  conversationUsage?(agentId: string): Promise<Record<string, unknown>>;
}

const reading = new WeakMap<ManagedPanel, { again: boolean }>();

/** Reads and shows the chat's usage; a request while one read runs reads once more after it, so the latest record wins. */
export function refreshConversationUsage(host: Host, managed: ManagedPanel): Promise<void> {
  const current = reading.get(managed);
  if (current) {
    current.again = true;
    return Promise.resolve();
  }
  const job = { again: true };
  reading.set(managed, job);
  return (async () => {
    try {
      while (job.again && !managed.disposed) {
        job.again = false;
        await readOnce(host, managed);
      }
    } finally {
      reading.delete(managed);
    }
  })();
}

async function readOnce(host: Host, managed: ManagedPanel): Promise<void> {
  const agentId = managed.state.agentId;
  // A former conductor chat's runs were its owners'; the owner chat (owner–helper) is where usage is shown.
  if (!agentId || (managed.state.role ?? "main") !== "main" || host.isFormerConductorChat(managed.state)) return;
  try {
    const connection = await host.connectPanelRuntime(managed);
    if (!connection.available) return;
    const client = connection.client as UsageClient;
    if (!client.conversationUsage) return;
    const message = readConversationUsage(await client.conversationUsage(agentId), agentId);
    if (message && !managed.disposed && managed.state.agentId === agentId) await host.post(managed.panel, message);
  } catch {
    // Usage is optional: an older plugin or a failed read leaves the usage last shown.
  }
}
