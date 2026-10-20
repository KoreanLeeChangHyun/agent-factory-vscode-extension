"use strict";
/** Message contract between Agent Factory chat webviews and the single desktop bot.
 *  The bot only displays state and asks a chat to reveal itself; it never runs commands. */

const PROTOCOL = "agent-factory-desktop-bot.v1";
const DEFAULT_PORT = 47631;
const STATES = ["idle", "drowsy", "sleeping", "working", "waiting", "complete", "error", "offline"];
// Only VS Code family URL handlers may be opened, and only this extension's callback route.
const CALLBACK_SCHEMES = new Set(["vscode", "vscode-insiders", "vscode-exploration", "vscodium", "code-oss", "cursor", "windsurf"]);
const EXTENSION_AUTHORITY = "agent-factory.agent-factory-main-chat";
const CALLBACK_PATH = "/desktop-bot/open";
const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/;
// VS Code desktop webviews are served from vscode-webview://<id>.
const WEBVIEW_ORIGIN = /^vscode-webview:\/\/[A-Za-z0-9.-]{1,128}$/;

function text(value, max) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max) : "";
}

function parsePreferences(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      typeof value.visible !== "boolean" || typeof value.animations !== "boolean") return undefined;
  return { visible: value.visible, animations: value.animations };
}

function bridgePort(environment = process.env) {
  const value = Number(environment.AGENT_FACTORY_DESKTOP_BOT_PORT);
  return Number.isInteger(value) && value >= 1024 && value <= 65535 ? value : DEFAULT_PORT;
}

function parseCallbackUri(value) {
  if (typeof value !== "string" || value.length > 2048) return undefined;
  let url;
  try { url = new URL(value); } catch { return undefined; }
  const scheme = url.protocol.slice(0, -1).toLowerCase();
  if (!CALLBACK_SCHEMES.has(scheme) || url.username || url.password || url.port) return undefined;
  if (url.hostname.toLowerCase() !== EXTENSION_AUTHORITY || url.pathname !== CALLBACK_PATH || url.hash) return undefined;
  return url.href;
}

/** Returns a normalized client message, or undefined for anything outside the contract. */
function parseClientMessage(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const preferences = raw.preferences === undefined ? undefined : parsePreferences(raw.preferences);
  if (raw.preferences !== undefined && !preferences) return undefined;
  switch (raw.type) {
    case "hello": {
      if (raw.protocol !== 1 || typeof raw.clientId !== "string" || !CLIENT_ID.test(raw.clientId)) return undefined;
      if (!STATES.includes(raw.state)) return undefined;
      const callbackUri = raw.callbackUri === undefined ? undefined : parseCallbackUri(raw.callbackUri);
      if (raw.callbackUri !== undefined && !callbackUri) return undefined;
      return { type: "hello", clientId: raw.clientId, state: raw.state, attended: raw.attended === true,
        title: text(raw.title, 80) || "Agent Factory", workspace: text(raw.workspace, 80), host: text(raw.host, 40) || "local",
        callbackUri, ...(preferences ? { preferences } : {}) };
    }
    case "state":
      if (!STATES.includes(raw.state)) return undefined;
      return { type: "state", state: raw.state, attended: raw.attended === true,
        ...(preferences ? { preferences } : {}),
        ...(raw.title === undefined ? {} : { title: text(raw.title, 80) || "Agent Factory" }) };
    case "show":
    case "hide":
    case "bye":
      return { type: raw.type };
    default:
      return undefined;
  }
}

module.exports = {
  PROTOCOL, DEFAULT_PORT, STATES, CALLBACK_SCHEMES, EXTENSION_AUTHORITY, CALLBACK_PATH, WEBVIEW_ORIGIN,
  bridgePort, parseCallbackUri, parseClientMessage
};
