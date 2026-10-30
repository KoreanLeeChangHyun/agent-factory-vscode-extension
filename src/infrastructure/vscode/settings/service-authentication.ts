import * as vscode from "vscode";
import { localize } from "../../../common/localization";
import { ServiceAuthentication, SERVICE_SCOPES, type ServiceSession } from "../../../modules/settings/service-authentication";

/** Native account UI keeps service tokens out of the chat/webview message bus. */
export class ServiceAuthenticationProvider implements vscode.AuthenticationProvider, vscode.Disposable {
  private readonly events = new vscode.EventEmitter<vscode.AuthenticationProviderAuthenticationSessionsChangeEvent>();
  readonly onDidChangeSessions = this.events.event;
  private current?: ServiceSession;
  readonly authentication: ServiceAuthentication;

  constructor(context: vscode.ExtensionContext) {
    this.authentication = new ServiceAuthentication({
      secrets: context.secrets,
      choose: async providers => {
        const selection = await vscode.window.showQuickPick(providers.map(provider => ({ label: provider.label, provider })),
          { title: localize("serviceAuth.choose"), ignoreFocusOut: true });
        return selection?.provider;
      },
      callbackUri: async () => (await vscode.env.asExternalUri(vscode.Uri.parse(
        `${vscode.env.uriScheme}://${context.extension.id}/login/callback`))).toString(),
      openBrowser: url => vscode.env.openExternal(vscode.Uri.parse(url)),
      changed: (session, previous) => {
        const old = previous ?? this.current;
        this.current = session;
        this.events.fire({
          added: session && old?.id !== session.id ? [session] : [],
          changed: session && old?.id === session.id ? [session] : [],
          removed: old && old.id !== session?.id ? [old] : [],
        });
      },
    });
  }

  async getSessions(scopes?: readonly string[], options?: vscode.AuthenticationProviderSessionOptions): Promise<vscode.AuthenticationSession[]> {
    if (scopes?.some(scope => !(SERVICE_SCOPES as readonly string[]).includes(scope))) return [];
    try {
      const session = await this.authentication.getSession();
      this.current = session;
      return session && (!options?.account || options.account.id === session.account.id) ? [session] : [];
    } catch { return []; }
  }

  async createSession(scopes: readonly string[]): Promise<vscode.AuthenticationSession> {
    if (scopes.some(scope => !(SERVICE_SCOPES as readonly string[]).includes(scope))) throw new Error(localize("serviceAuth.unsupportedScope"));
    try {
      return await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification,
        title: localize("serviceAuth.waiting"), cancellable: true }, async (_progress, cancellation) => {
        const listener = cancellation.onCancellationRequested(() => this.authentication.cancelSignIn());
        try { return await this.authentication.signIn(); }
        finally { listener.dispose(); }
      });
    }
    catch (error) {
      const key = error instanceof Error && error.message === "social_login_not_configured" ? "serviceAuth.notConfigured" : "serviceAuth.failed";
      // Never display endpoint responses, codes, tokens or external error descriptions.
      throw new Error(localize(key));
    }
  }

  async removeSession(sessionId: string): Promise<void> {
    if (this.current && this.current.id !== sessionId) return;
    await this.signOut();
  }

  async signOut(): Promise<void> {
    try { await this.authentication.signOut(); }
    catch { throw new Error(localize("serviceAuth.signOutIncomplete")); }
  }

  dispose(): void { this.authentication.dispose(); this.events.dispose(); }
}

export function registerServiceAuthentication(context: vscode.ExtensionContext): ServiceAuthenticationProvider {
  const provider = new ServiceAuthenticationProvider(context);
  context.subscriptions.push(provider,
    vscode.authentication.registerAuthenticationProvider("agent-factory", "Agent Factory", provider, { supportsMultipleAccounts: false }),
    vscode.commands.registerCommand("agentFactory.account.signIn", () => vscode.authentication.getSession("agent-factory", [...SERVICE_SCOPES], { createIfNone: true })),
    vscode.commands.registerCommand("agentFactory.account.signOut", () => provider.signOut()));
  return provider;
}
