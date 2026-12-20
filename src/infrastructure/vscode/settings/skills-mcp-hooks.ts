/**
 * `/skills`, `/mcp` and `/hooks` in a single's composer (design-main-chat 30): the chat's provider's Skills, MCP servers and
 * hooks, read by the plugin from that provider's own files. A server switched here is written to the provider's own file
 * by the plugin, so the provider, this chat and its helpers all see the same setting.
 */
import { localize } from "../../../common/localization";
import type { ProviderExtensionsClientMessage, ProviderExtensionsDocument } from "../../../protocol/features/composer-settings";
import type { ManagedPanel } from "../chat/panels/managed-panel";
import type { PanelHost } from "../chat/panels/panel-host";

type Host = Pick<PanelHost, "post" | "connectPanelRuntime">;
interface ExtensionsClient {
  providerExtensions?(binding: { readonly agentId?: string; readonly model?: string },
    options?: { readonly check?: boolean; readonly server?: string; readonly enabled?: boolean }): Promise<Record<string, unknown>>;
}

function reasonOf(error: unknown): string {
  const text = (error as { message?: unknown } | undefined)?.message;
  return typeof text === "string" ? text : String(error);
}

/** What the plugin is asked: a list (checking the servers for `/mcp`), a switch, or a check of one server ("reconnect"). */
function optionsOf(message: ProviderExtensionsClientMessage): { readonly check?: boolean; readonly server?: string; readonly enabled?: boolean } {
  if (message.type === "extensions.request") return { check: message.check === true };
  if (message.type === "extensions.mcp.toggle") return { server: message.server, enabled: message.enabled };
  return { server: message.server, check: true };
}

/** Answers one `extensions.*` message with the provider's current document, or the reason it could not be read. */
export async function handleProviderExtensions(host: Host, managed: ManagedPanel, message: ProviderExtensionsClientMessage): Promise<void> {
  const server = message.type === "extensions.request" ? undefined : message.server;
  try {
    const connection = await host.connectPanelRuntime(managed);
    if (!connection.available) throw new Error(connection.diagnostic);
    const client = connection.client as ExtensionsClient;
    if (!client.providerExtensions) throw new Error(localize("extensions.unsupported"));
    const binding = { ...(managed.state.agentId ? { agentId: managed.state.agentId } : {}), ...(managed.state.model ? { model: managed.state.model } : {}) };
    const options = optionsOf(message);
    const document = await client.providerExtensions(binding, options);
    if (document.kind !== "provider-extensions") throw new Error(localize("extensions.unsupported"));
    await host.post(managed.panel, { type: "extensions.result", document: document as ProviderExtensionsDocument, ...(server ? { server } : {}) });
  } catch (error) {
    await host.post(managed.panel, { type: "extensions.result", error: reasonOf(error), ...(server ? { server } : {}) });
  }
}
