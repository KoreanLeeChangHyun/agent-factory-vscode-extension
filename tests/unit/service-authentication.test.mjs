import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { ServiceAuthentication, SERVICE_SECRET_KEY, SERVICE_AUTH_URL } = await importTypeScript("src/modules/settings/service-authentication.ts");
const accessCredential = `af_access.${"a".repeat(43)}`;
const refreshCredential = `af_refresh.00000000-0000-4000-8000-000000000001.${"r".repeat(43)}`;
const rotatedRefresh = `af_refresh.00000000-0000-4000-8000-000000000001.${"s".repeat(43)}`;
const callback = "vscode://agent-factory.agent-factory-main-chat/login/callback";
const providers = [
  { id: "google", label: "Google", connection: "google-oauth2" },
  { id: "custom-sns", label: "Custom SNS", connection: "new-social-connection" },
];
const config = {
  version: 2, mode: "social-only", broker: SERVICE_AUTH_URL,
  issuer: SERVICE_AUTH_URL + "/", client_id: "agent-factory-extension", audience: SERVICE_AUTH_URL,
  authorization_endpoint: SERVICE_AUTH_URL + "/login/authorize", token_endpoint: SERVICE_AUTH_URL + "/login/token",
  revocation_endpoint: SERVICE_AUTH_URL + "/login/revoke",
  redirect_uris: [callback], providers,
};
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

function fixture(options = {}) {
  const values = new Map(), calls = [], changes = [], opened = deferred();
  let connection = providers[options.provider ?? 0].connection, clock = 100000;
  const ports = {
    secrets: { get: async key => values.get(key), store: async (key, value) => { values.set(key, value); }, delete: async key => { values.delete(key); } },
    choose: async choices => { assert.deepEqual(choices, providers); return choices[options.provider ?? 0]; },
    callbackUri: async () => callback,
    openBrowser: async value => { opened.resolve(new URL(value)); return true; },
    changed: (...args) => changes.push(args), now: () => clock,
    fetch: async (value, init = {}) => {
      calls.push({ value, init });
      assert.equal(init.redirect, "error");
      if (value === SERVICE_AUTH_URL + "/login/config") return Response.json(options.configuration ?? config);
      if (value === config.revocation_endpoint) {
        if (options.revokeFailure) throw new Error("offline");
        const body = new URLSearchParams(init.body);
        assert.equal(body.get("client_id"), "agent-factory-extension");
        assert.match(body.get("token"), /^af_refresh\./);
        return Response.json({ status: "signed_out" });
      }
      if (value === config.token_endpoint) {
        const body = new URLSearchParams(init.body);
        assert.equal(body.has("client_secret"), false);
        assert.equal(body.get("client_id"), config.client_id);
        if (options.token) return options.token(body);
        return Response.json({ access_token: accessCredential, token_type: "Bearer", expires_in: options.expires ?? 3600, refresh_token: refreshCredential });
      }
      assert.equal(value, SERVICE_AUTH_URL + "/me");
      assert.equal(init.headers.Authorization, `Bearer ${accessCredential}`);
      return Response.json({ user_id: "internal-subject", login_connection: connection });
    },
  };
  const client = new ServiceAuthentication(ports);
  const complete = async (parameters = {}) => {
    const url = await opened.promise;
    const result = new URL(callback);
    result.search = new URLSearchParams({ state: url.searchParams.get("state"), code: "one-time-code", ...parameters });
    assert.equal(client.acceptCallback(result.href), true);
    return url;
  };
  return { client, ports, complete, opened, values, calls, changes, setConnection: value => { connection = value; }, advance: ms => { clock += ms; } };
}

test("native sign-in lists arbitrary configured SNS providers, binds PKCE and persists only to SecretStorage", async () => {
  const f = fixture({ provider: 1 });
  try {
    const pending = f.client.signIn();
    const authorization = await f.complete();
    const session = await pending;
    assert.equal(authorization.searchParams.get("connection"), "new-social-connection");
    assert.equal(authorization.searchParams.get("response_type"), "code");
    assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
    assert.equal(authorization.searchParams.get("audience"), SERVICE_AUTH_URL);
    const body = new URLSearchParams(f.calls.find(call => call.value === config.token_endpoint).init.body);
    assert.equal(createHash("sha256").update(body.get("code_verifier")).digest("base64url"), authorization.searchParams.get("code_challenge"));
    assert.equal(body.get("redirect_uri"), callback);
    assert.equal(body.get("code"), "one-time-code");
    assert.equal(session.account.label, "Custom SNS");
    assert.equal(JSON.parse(f.values.get(SERVICE_SECRET_KEY)).session.id, "internal-subject");
    assert.equal(await f.client.acceptCallback(callback + "?state=wrong&code=again"), false);
    assert.equal((await f.client.getSession()).id, session.id);
    await f.client.signOut();
    assert.equal(f.calls.filter(call => call.value === config.revocation_endpoint).length, 1);
    assert.equal(f.values.size, 0);
    assert.equal(await f.client.getSession(), undefined);
    assert.equal(f.changes.at(-1)[0], undefined);
  } finally { f.client.dispose(); }
});

test("offline sign-out clears local credentials and reports unconfirmed server revocation", async () => {
  const f = fixture({ revokeFailure: true });
  try {
    const pending = f.client.signIn(); await f.complete(); await pending;
    await assert.rejects(f.client.signOut(), /^Error: sign_out_remote_failed$/);
    assert.equal(f.values.size, 0);
    assert.equal(await f.client.getSession(), undefined);
    assert.equal(f.changes.at(-1)[0], undefined);
  } finally { f.client.dispose(); }
});

test("wrong state and authority cannot consume an attempt; duplicate callback and denial cannot exchange codes", async () => {
  for (const denied of [false, true]) {
    const f = fixture();
    try {
      const login = f.client.signIn();
      const url = await f.opened.promise, state = url.searchParams.get("state");
      assert.equal(f.client.acceptCallback(`${callback}?state=wrong&code=bad`), false);
      assert.equal(f.client.acceptCallback(`vscode://another.extension/login/callback?state=${state}&code=bad`), false);
      const params = denied ? `state=${state}&error=access_denied&error_description=secret` : `state=${state}&code=a&code=b`;
      assert.equal(f.client.acceptCallback(callback + "?" + params), true);
      await assert.rejects(login, /social_login_failed/);
      assert.equal(f.calls.filter(call => call.value === config.token_endpoint).length, 0);
      assert.equal(f.values.size, 0);
    } finally { f.client.dispose(); }
  }
});

test("a token for another social connection is not saved", async () => {
  const f = fixture();
  try {
    const login = f.client.signIn();
    f.setConnection("unselected-connection");
    await f.complete();
    await assert.rejects(login, /social_login_failed/);
    assert.equal(f.values.size, 0);
  } finally { f.client.dispose(); }
});

test("concurrent refresh is serialized and a rotated refresh token replaces the old token", async () => {
  const f = fixture({ token: async body => Response.json({ access_token: accessCredential, token_type: "Bearer", expires_in: 1,
    refresh_token: body.get("grant_type") === "refresh_token" ? rotatedRefresh : refreshCredential }) });
  try {
    const login = f.client.signIn(); await f.complete(); await login;
    const tokens = [];
    const original = f.calls.length;
    const [a, b] = await Promise.all([f.client.getSession(), f.client.getSession()]);
    assert.equal(a.id, b.id);
    for (const call of f.calls.slice(original).filter(call => call.value === config.token_endpoint)) tokens.push(new URLSearchParams(call.init.body).get("refresh_token"));
    assert.deepEqual(tokens, [refreshCredential]);
    assert.equal(JSON.parse(f.values.get(SERVICE_SECRET_KEY)).refreshToken, rotatedRefresh);
  } finally { f.client.dispose(); }
});

test("an uncertain rotating refresh clears credentials and is not retried", async () => {
  let count = 0;
  const f = fixture({ token: async body => {
    count++;
    if (body.get("grant_type") === "refresh_token") throw new Error("network failure with sensitive data");
    return Response.json({ access_token: accessCredential, token_type: "Bearer", expires_in: 1, refresh_token: refreshCredential });
  } });
  try {
    const login = f.client.signIn(); await f.complete(); await login;
    await assert.rejects(f.client.getSession(), /^Error: social_login_reconnect_required$/);
    assert.equal(f.values.size, 0);
    assert.equal(await f.client.getSession(), undefined);
    assert.equal(count, 2);
  } finally { f.client.dispose(); }
});

test("logout while a token exchange is in flight prevents later credential restoration", async () => {
  const wait = deferred(), reached = deferred();
  const f = fixture({ token: async () => { reached.resolve(); await wait.promise; return Response.json({ access_token: accessCredential, token_type: "Bearer", expires_in: 3600 }); } });
  try {
    const login = f.client.signIn(); await f.complete(); await reached.promise;
    await f.client.signOut(); wait.resolve();
    await assert.rejects(login, /social_login_failed/);
    assert.equal(f.values.size, 0);
  } finally { wait.resolve(); f.client.dispose(); }
});

test("unconfigured social login and cross-origin token endpoints fail before opening a browser", async () => {
  for (const configuration of [{ ...config, providers: [] }, { ...config, token_endpoint: "https://attacker.test/token" }]) {
    const f = fixture({ configuration });
    try { await assert.rejects(f.client.signIn(), /invalid_login_configuration/); assert.equal(f.calls.length, 1); }
    finally { f.client.dispose(); }
  }
});

test("a restarted client restores the same account; a blocked account invalidates saved credentials", async () => {
  const f = fixture();
  let restarted;
  try {
    const login = f.client.signIn(); await f.complete(); await login;
    restarted = new ServiceAuthentication(f.ports);
    assert.equal((await restarted.getSession()).id, "internal-subject");
    const request = f.ports.fetch;
    const blocked = new ServiceAuthentication({ ...f.ports, fetch: async (url, init) => url.endsWith("/me") ?
      Response.json({ error: "blocked" }, { status: 403 }) : request(url, init) });
    try { await assert.rejects(blocked.getSession(), /login_request_rejected/); assert.equal(f.values.size, 0); }
    finally { blocked.dispose(); }
  } finally { restarted?.dispose(); f.client.dispose(); }
});

test("browser-open failure and user cancellation leave no credentials or pending exchange", async () => {
  for (const cancel of [false, true]) {
    const f = fixture();
    const client = new ServiceAuthentication({ ...f.ports, openBrowser: async () => {
      if (cancel) client.cancelSignIn();
      else throw new Error("OS browser error");
      return true;
    } });
    try {
      await assert.rejects(client.signIn(), /social_login_failed/);
      assert.equal(f.values.size, 0);
      assert.equal(f.calls.filter(call => call.value === config.token_endpoint).length, 0);
    } finally { client.dispose(); f.client.dispose(); }
  }
});

test("a new login supersedes a background refresh without losing the new session", async () => {
  const wait = deferred(), reached = deferred();
  const f = fixture({ token: async body => {
    if (body.get("grant_type") === "refresh_token") { reached.resolve(); await wait.promise; }
    return Response.json({ access_token: accessCredential, token_type: "Bearer", expires_in: 3600, refresh_token: refreshCredential });
  } });
  try {
    const initial = f.client.signIn(); await f.complete(); await initial;
    f.advance(3600000);
    const refresh = f.client.getSession(); void refresh.catch(() => {});
    await reached.promise;
    f.ports.openBrowser = async url => {
      const authorization = new URL(url);
      f.client.acceptCallback(callback + "?" + new URLSearchParams({ state: authorization.searchParams.get("state"), code: "new-login-code" }));
      return true;
    };
    const next = await f.client.signIn();
    wait.resolve();
    await assert.rejects(refresh, /social_login_reconnect_required/);
    assert.equal(JSON.parse(f.values.get(SERVICE_SECRET_KEY)).session.id, next.id);
    assert.equal((await f.client.getSession()).id, next.id);
  } finally { wait.resolve(); f.client.dispose(); }
});
