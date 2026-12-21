// Where the development host's chat test bridge lives, and which one a debug command uses when the Human's F5 sandbox
// (VS Code on their PC, connected to this server) and the AI sandbox (scripts/sandbox-host.mjs) both have one.
// Shared by scripts/debug-chat.mjs, scripts/sandbox-host.mjs and tests/system/debug-scenario.mjs.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const STORAGE = "agent-factory.agent-factory-main-chat";
/** A heartbeat older than this means the host is closed or runs a build without the bridge. */
export const LIVE_SECONDS = 15;
export const HOSTS = ["ai", "f5"];

/** The AI sandbox's own state, server copy, user data and browser profile (runtime cache, never the Human's VS Code). */
export function sandboxRoot(env = process.env) {
  return env.AGENT_FACTORY_EXTENSION_SANDBOX || join(env.AGENT_FACTORY_HOME || join(homedir(), ".agent-factory"), "cache", "extension-sandbox");
}

/** The AI sandbox server runs with VSCODE_APPDATA=<root>/appdata, so its user data is <root>/appdata/Code/User. */
export function sandboxBridge(env = process.env) {
  return join(sandboxRoot(env), "appdata", "Code", "User", "globalStorage", STORAGE, "debug-bridge");
}

export function bridgeCandidates(env = process.env, home = homedir()) {
  return [
    { host: "ai", path: sandboxBridge(env) },
    { host: "f5", path: join(home, ".vscode-server", "data", "User", "globalStorage", STORAGE, "debug-bridge") },
    { host: "f5", path: join(home, ".config", "Code", "User", "globalStorage", STORAGE, "debug-bridge") }
  ];
}

/** Whether the process still runs (the extension host runs on this server for both sandboxes). */
export function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
}

/**
 * Seconds since the bridge's last heartbeat, or Infinity without a readable bridge.json or once the extension host that
 * wrote it has exited (right after a close its last heartbeat still looks recent, and a request would wait forever).
 */
export function heartbeatAge(path, now = Date.now(), alive = processAlive) {
  try {
    const beat = JSON.parse(readFileSync(join(path, "bridge.json"), "utf8"));
    const age = (now - Date.parse(beat.heartbeatAt)) / 1000;
    return Number.isFinite(age) && alive(beat.pid) ? age : Infinity;
  } catch { return Infinity; }
}

/**
 * Chooses the bridge: --bridge or AGENT_FACTORY_DEBUG_BRIDGE name a directory; --host or AGENT_FACTORY_DEBUG_HOST name
 * a sandbox. Otherwise the one live sandbox is used; when both are live the caller must choose, so a test never lands in
 * the other sandbox by accident. With none live the most recently active bridge is returned so the caller can report it.
 */
export function selectBridge({ bridge, host, env = process.env, home = homedir(), now = Date.now(), exists = existsSync, age = heartbeatAge } = {}) {
  const explicit = bridge ?? env.AGENT_FACTORY_DEBUG_BRIDGE;
  if (explicit) return { path: explicit, host: "explicit", reason: bridge ? "--bridge" : "AGENT_FACTORY_DEBUG_BRIDGE" };
  const wanted = host ?? env.AGENT_FACTORY_DEBUG_HOST;
  if (wanted !== undefined && !HOSTS.includes(wanted)) return { error: `Unknown sandbox host ${JSON.stringify(wanted)}: use --host ai or --host f5.` };
  const found = bridgeCandidates(env, home).filter(candidate => (!wanted || candidate.host === wanted) && exists(join(candidate.path, "bridge.json")))
    .map(candidate => ({ ...candidate, age: age(candidate.path, now) }));
  const looked = bridgeCandidates(env, home).filter(candidate => !wanted || candidate.host === wanted).map(candidate => candidate.path);
  if (!found.length) return { error: `No chat test bridge found (looked in ${looked.join(", ")}). ` +
    (wanted === "f5" ? "Start the F5 sandbox and build the extension." : "Start the AI sandbox with: node scripts/sandbox-host.mjs launch") };
  if (wanted) {
    const best = found.sort((a, b) => a.age - b.age)[0];
    return { path: best.path, host: best.host, reason: "--host" };
  }
  const live = found.filter(candidate => candidate.age < LIVE_SECONDS);
  const liveHosts = [...new Set(live.map(candidate => candidate.host))];
  if (liveHosts.length > 1) return { error: `Both the AI sandbox (${live.find(c => c.host === "ai").path}) and the F5 sandbox (${live.find(c => c.host === "f5").path}) are running; choose one with --host ai or --host f5.` };
  const best = (live.length ? live : found).sort((a, b) => a.age - b.age)[0];
  return { path: best.path, host: best.host, reason: live.length ? "only live sandbox" : "most recent bridge" };
}
