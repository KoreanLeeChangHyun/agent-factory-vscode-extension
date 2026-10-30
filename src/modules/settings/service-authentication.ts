import { createHash, randomBytes } from "node:crypto";

export const SERVICE_AUTH_URL = "https://auth.aaestro.com";
export const SERVICE_SECRET_KEY = "agentFactory.service.social-session.v1";
export const SERVICE_SCOPES = ["openid", "profile", "offline_access"] as const;
export interface SocialProvider { id: string; label: string; connection: string }
interface LoginConfiguration {
  issuer: string; audience: string; client_id: string; authorization_endpoint: string;
  token_endpoint: string; providers: SocialProvider[]; redirect_uris: string[];
  revocation_endpoint: string;
}
export interface ServiceSession {
  id: string; accessToken: string; account: { id: string; label: string }; scopes: string[];
}
interface SavedSession {
  version: 2;
  issuer: string; clientId: string; audience: string; connection: string; providerId: string;
  expiresAt: number; refreshToken?: string; session: ServiceSession;
}
export interface ServiceAuthenticationPorts {
  secrets: { get(key: string): PromiseLike<string | undefined>; store(key: string, value: string): PromiseLike<void>; delete(key: string): PromiseLike<void> };
  choose(providers: readonly SocialProvider[]): Promise<SocialProvider | undefined>;
  callbackUri(): Promise<string>;
  openBrowser(url: string): PromiseLike<boolean>;
  changed(session: ServiceSession | undefined, previous?: ServiceSession): void;
  fetch?: typeof fetch;
  now?: () => number;
}
interface PendingCallback {
  state: string; uri: URL; resolve(code: string): void; reject(error: Error): void;
}

const failure = (code: string) => new Error(code);
function text(value: unknown, max = 16384): string {
  if (typeof value !== "string" || !value || value.length > max) throw failure("invalid_login_response");
  return value;
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw failure("invalid_login_response");
  return value as Record<string, unknown>;
}
function https(value: unknown): URL {
  const url = new URL(text(value, 2048));
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw failure("invalid_login_configuration");
  return url;
}

/** Service identity is independent of model-provider authentication and runtime sessions. */
export class ServiceAuthentication {
  private pending?: PendingCallback;
  private signingIn?: Promise<ServiceSession>;
  private refreshing?: Promise<ServiceSession | undefined>;
  private revision = 0;
  private writes: Promise<void> = Promise.resolve();
  private readonly request: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly ports: ServiceAuthenticationPorts) {
    this.request = ports.fetch ?? fetch;
    this.now = ports.now ?? Date.now;
  }

  private async json(url: string, options: RequestInit = {}): Promise<Record<string, unknown>> {
    let response: Response;
    try { response = await this.request(url, { ...options, redirect: "error", signal: AbortSignal.timeout(15_000) }); }
    catch { throw failure("login_service_unavailable"); }
    if (!response.ok) throw failure(response.status === 503 ? "social_login_not_configured" : "login_request_rejected");
    const reader = response.body?.getReader();
    if (!reader) throw failure("invalid_login_response");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let size = 0, body = "";
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 65536) { await reader.cancel(); throw failure("invalid_login_response"); }
        body += decoder.decode(chunk.value, { stream: true });
      }
      return record(JSON.parse(body + decoder.decode()));
    } catch { throw failure("invalid_login_response"); }
    finally { reader.releaseLock(); }
  }

  private async configuration(): Promise<LoginConfiguration> {
    const config = await this.json(`${SERVICE_AUTH_URL}/login/config`);
    try {
      const issuer = https(config.issuer), authorization = https(config.authorization_endpoint), token = https(config.token_endpoint);
      if (config.version !== 2 || config.mode !== "social-only" || config.broker !== SERVICE_AUTH_URL ||
          issuer.href !== SERVICE_AUTH_URL + "/" || config.audience !== SERVICE_AUTH_URL || config.client_id !== "agent-factory-extension" ||
          authorization.href !== SERVICE_AUTH_URL + "/login/authorize" || token.href !== SERVICE_AUTH_URL + "/login/token" ||
          config.revocation_endpoint !== SERVICE_AUTH_URL + "/login/revoke" ||
          !Array.isArray(config.providers) || !config.providers.length || !Array.isArray(config.redirect_uris)) throw failure("invalid_login_configuration");
      const providers = config.providers.map(value => {
        const provider = record(value);
        return { id: text(provider.id, 80), label: text(provider.label, 100), connection: text(provider.connection, 128) };
      });
      if (new Set(providers.map(p => p.id)).size !== providers.length ||
          new Set(providers.map(p => p.connection)).size !== providers.length) throw failure("invalid_login_configuration");
      return { issuer: issuer.href, audience: text(config.audience, 2048), client_id: text(config.client_id, 256),
        authorization_endpoint: authorization.href, token_endpoint: token.href, providers,
        revocation_endpoint: SERVICE_AUTH_URL + "/login/revoke",
        redirect_uris: config.redirect_uris.map(uri => text(uri, 2048)) };
    } catch { throw failure("invalid_login_configuration"); }
  }

  signIn(): Promise<ServiceSession> {
    if (!this.signingIn) this.signingIn = this.login().finally(() => { this.signingIn = undefined; });
    return this.signingIn;
  }

  private async login(): Promise<ServiceSession> {
    // A new interactive login supersedes any older background session refresh.
    const revision = ++this.revision;
    const config = await this.configuration();
    const provider = await this.ports.choose(config.providers);
    if (!provider || !config.providers.some(p => p.id === provider.id && p.connection === provider.connection)) throw failure("login_cancelled");
    const callback = await this.ports.callbackUri();
    if (!config.redirect_uris.includes(callback)) throw failure("login_callback_not_registered");
    const state = randomBytes(32).toString("base64url"), verifier = randomBytes(48).toString("base64url");
    const authorization = new URL(config.authorization_endpoint);
    authorization.search = new URLSearchParams({ response_type: "code", client_id: config.client_id,
      audience: config.audience, redirect_uri: callback, scope: SERVICE_SCOPES.join(" "),
      connection: provider.connection, state, code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256", prompt: "login" }).toString();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const code = new Promise<string>((resolve, reject) => {
      this.pending = { state, uri: new URL(callback), resolve, reject };
      timer = setTimeout(() => { this.pending = undefined; reject(failure("login_timed_out")); }, 5 * 60_000);
    });
    // Attach a handler before opening the browser, which may deliver a callback immediately.
    const result = code.then(async authorizationCode => {
      if (revision !== this.revision) throw failure("login_cancelled");
      const tokens = await this.token(config, { grant_type: "authorization_code", code: authorizationCode,
        code_verifier: verifier, redirect_uri: callback });
      try {
        const saved = await this.session(config, provider, tokens);
        await this.persist(saved, revision);
        this.ports.changed(saved.session);
        return saved.session;
      } catch (error) {
        await this.revokeCredential(tokens.refresh_token).catch(() => {});
        throw error;
      }
    });
    void result.catch(() => {});
    try {
      try {
        if (revision !== this.revision || !await this.ports.openBrowser(authorization.href)) this.pending?.reject(failure("login_cancelled"));
      } catch { this.pending?.reject(failure("login_cancelled")); }
      return await result;
    } catch { throw failure("social_login_failed"); }
    finally { if (timer) clearTimeout(timer); this.pending = undefined; }
  }

  /** A callback can consume only the pending attempt with the exact URI and state. */
  acceptCallback(value: string): boolean {
    const pending = this.pending;
    if (!pending) return false;
    let url: URL;
    try { url = new URL(value); } catch { return false; }
    if (url.protocol !== pending.uri.protocol || url.host !== pending.uri.host || url.pathname !== pending.uri.pathname ||
        url.username || url.password || url.hash || url.searchParams.get("state") !== pending.state) return false;
    this.pending = undefined;
    if (["state", "code", "error"].some(key => url.searchParams.getAll(key).length > 1) ||
        url.searchParams.has("error") || !url.searchParams.get("code") || url.searchParams.get("code")!.length > 4096) {
      pending.reject(failure("sns_authorization_denied"));
    } else { pending.resolve(url.searchParams.get("code")!); }
    return true;
  }

  private token(config: LoginConfiguration, parameters: Record<string, string>) {
    return this.json(config.token_endpoint, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...parameters, client_id: config.client_id }).toString() });
  }

  private async session(config: LoginConfiguration, provider: SocialProvider, tokens: Record<string, unknown>): Promise<SavedSession> {
    const accessToken = text(tokens.access_token);
    if (!/^af_access\.[A-Za-z0-9_-]{43}$/.test(accessToken) || typeof tokens.refresh_token !== "string" ||
        !/^af_refresh\.[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/.test(tokens.refresh_token)) throw failure("invalid_login_response");
    if (typeof tokens.token_type !== "string" || tokens.token_type.toLowerCase() !== "bearer" ||
        typeof tokens.expires_in !== "number" || !Number.isFinite(tokens.expires_in) ||
        tokens.expires_in <= 0 || tokens.expires_in > 365 * 86400) throw failure("invalid_login_response");
    // Only a live owned session can identify the account. External provider tokens
    // and unverified email addresses are never service identity credentials.
    const me = await this.json(`${SERVICE_AUTH_URL}/me`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (me.login_connection !== provider.connection) throw failure("social_connection_mismatch");
    const id = text(me.user_id, 256);
    return { version: 2, issuer: config.issuer, clientId: config.client_id, audience: config.audience,
      connection: provider.connection, providerId: provider.id, expiresAt: this.now() + tokens.expires_in * 1000,
      ...(tokens.refresh_token === undefined ? {} : { refreshToken: text(tokens.refresh_token) }),
      session: { id, accessToken, account: { id, label: provider.label }, scopes: [...SERVICE_SCOPES] } };
  }

  private persist(saved: SavedSession, revision: number): Promise<void> {
    const write = this.writes.then(async () => {
      if (this.revision !== revision) throw failure("login_cancelled");
      await this.ports.secrets.store(SERVICE_SECRET_KEY, JSON.stringify(saved));
    });
    this.writes = write.catch(() => {});
    return write;
  }

  getSession(): Promise<ServiceSession | undefined> {
    if (this.signingIn) return this.signingIn.then(session => session, () => undefined);
    if (!this.refreshing) this.refreshing = this.restore().finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }

  private async restore(): Promise<ServiceSession | undefined> {
    const revision = this.revision;
    const raw = await this.ports.secrets.get(SERVICE_SECRET_KEY);
    if (!raw) return undefined;
    let saved: SavedSession;
    try {
      saved = JSON.parse(raw) as SavedSession;
      if (!saved || saved.version !== 2 || !saved.session || typeof saved.expiresAt !== "number" || !Number.isFinite(saved.expiresAt)) throw new Error();
      text(saved.session.accessToken); text(saved.session.id, 256);
      if (saved.session.account.id !== saved.session.id || !Array.isArray(saved.session.scopes) ||
          saved.session.scopes.join(" ") !== SERVICE_SCOPES.join(" ")) throw new Error();
    } catch { await this.signOut(); return undefined; }
    const config = await this.configuration();
    if (revision !== this.revision) return undefined;
    const provider = config.providers.find(p => p.id === saved.providerId && p.connection === saved.connection);
    if (config.issuer !== saved.issuer || config.client_id !== saved.clientId || config.audience !== saved.audience || !provider) {
      await this.signOut(); return undefined;
    }
    if (saved.expiresAt > this.now() + 60_000) {
      try {
        const me = await this.json(`${SERVICE_AUTH_URL}/me`, { headers: { Authorization: `Bearer ${saved.session.accessToken}` } });
        if (me.user_id !== saved.session.id || me.login_connection !== saved.connection) throw failure("login_request_rejected");
        return revision === this.revision ? saved.session : undefined;
      } catch (error) {
        if (error instanceof Error && error.message === "login_request_rejected" && revision === this.revision) await this.signOut();
        throw error;
      }
    }
    if (!saved.refreshToken) { await this.signOut(); return undefined; }
    let issuedRefresh: unknown;
    try {
      const tokens = await this.token(config, { grant_type: "refresh_token", refresh_token: text(saved.refreshToken) });
      issuedRefresh = tokens.refresh_token;
      const next = await this.session(config, provider, tokens);
      if (next.session.id !== saved.session.id) throw failure("login_identity_changed");
      await this.persist(next, revision);
      this.ports.changed(next.session, saved.session);
      return next.session;
    } catch {
      await this.revokeCredential(issuedRefresh).catch(() => {});
      // A timed-out rotating refresh cannot safely be retried with the old token.
      if (revision === this.revision) await this.signOut();
      throw failure("social_login_reconnect_required");
    }
  }

  async signOut(): Promise<void> {
    this.revision++;
    this.pending?.reject(failure("login_cancelled"));
    this.pending = undefined;
    let refresh: unknown;
    const write = this.writes.then(async () => {
      const raw = await this.ports.secrets.get(SERVICE_SECRET_KEY);
      try {
        const saved = JSON.parse(raw ?? "null") as SavedSession | null;
        // Retired external-issuer sessions are removed locally without forwarding
        // their credentials to the new service.
        if (saved?.version === 2 && saved.issuer === SERVICE_AUTH_URL + "/" && saved.clientId === "agent-factory-extension") refresh = saved.refreshToken;
      } catch { /* Corrupt/retired local state is not a remote credential. */ }
      await this.ports.secrets.delete(SERVICE_SECRET_KEY);
    });
    this.writes = write.catch(() => {});
    await write;
    this.ports.changed(undefined);
    try { await this.revokeCredential(refresh); }
    catch { throw failure("sign_out_remote_failed"); }
  }

  private async revokeCredential(token: unknown): Promise<void> {
    if (typeof token !== "string" || !/^af_refresh\.[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/.test(token)) return;
    await this.json(`${SERVICE_AUTH_URL}/login/revoke`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: "agent-factory-extension", token, token_type_hint: "refresh_token" }).toString() });
  }

  cancelSignIn(): void { this.revision++; this.pending?.reject(failure("login_cancelled")); this.pending = undefined; }
  dispose(): void { this.cancelSignIn(); }
}
