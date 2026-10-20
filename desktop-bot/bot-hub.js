"use strict";
/** Combines every connected chat into the one desktop bot's state and click target. */

const RANK = { waiting: 6, error: 5, working: 4, complete: 3, idle: 2, drowsy: 1, sleeping: 0, offline: -1 };
const LABELS = {
  ko: { waiting: "확인 요청", error: "확인 필요", working: "작업 중", complete: "완료", none: "연결된 채팅 없음", port: "연결 포트 사용 중" },
  en: { waiting: "Needs reply", error: "Needs attention", working: "Working", complete: "Done", none: "No chat connected", port: "Bridge port in use" }
};

class BotHub {
  constructor({ now = Date.now, completeHoldMs = 10 * 60 * 1000 } = {}) {
    this.now = now;
    this.completeHoldMs = completeHoldMs;
    this.clients = new Map();
  }

  /** Registers a chat. A reconnect with the same clientId replaces the stale connection. */
  hello(connectionId, message) {
    let replaced;
    for (const [id, client] of this.clients) if (client.clientId === message.clientId && id !== connectionId) {
      replaced = id;
      this.clients.delete(id);
    }
    const now = this.now();
    this.clients.set(connectionId, { connectionId, clientId: message.clientId, title: message.title,
      workspace: message.workspace, host: message.host, callbackUri: message.callbackUri,
      preferences: { visible: true, animations: true },
      state: "idle", completeUntil: 0, changedAt: now, attendedAt: 0 });
    this.update(connectionId, message);
    return replaced;
  }

  update(connectionId, message) {
    const client = this.clients.get(connectionId);
    if (!client) return;
    const now = this.now();
    if (message.preferences) client.preferences = message.preferences;
    if (message.title) client.title = message.title;
    if (message.state !== client.state) client.changedAt = now;
    // The chat shows "complete" only briefly; the desktop keeps it until the chat is seen.
    if (message.state === "complete") client.completeUntil = now + this.completeHoldMs;
    else if (["working", "waiting", "error"].includes(message.state)) client.completeUntil = 0;
    client.state = message.state;
    if (message.attended) { client.attendedAt = now; if (message.state !== "complete") client.completeUntil = 0; }
  }

  acknowledge(connectionId) {
    const client = this.clients.get(connectionId);
    if (client) { client.completeUntil = 0; client.attendedAt = this.now(); }
  }

  remove(connectionId) {
    return this.clients.delete(connectionId);
  }

  effectiveState(client) {
    const holding = client.completeUntil > this.now();
    if (holding && RANK[client.state] < RANK.complete) return "complete";
    // A chat that stopped reporting after "complete" must not stay done forever.
    return client.state === "complete" && !holding ? "idle" : client.state;
  }

  list() {
    return [...this.clients.values()].map(client => ({ ...client, effective: this.effectiveState(client) }))
      .sort((left, right) => RANK[right.effective] - RANK[left.effective] || right.changedAt - left.changedAt ||
        right.attendedAt - left.attendedAt);
  }

  /** The chat a bot click should open: most urgent first, then the most recent change. */
  target() {
    return this.list().find(client => client.preferences.visible);
  }

  summary(locale = "en", bridgeError) {
    const labels = LABELS[String(locale).toLowerCase().startsWith("ko") ? "ko" : "en"];
    const all = this.list();
    const clients = all.filter(client => client.preferences.visible);
    const counts = { waiting: 0, error: 0, working: 0, complete: 0 };
    for (const client of clients) if (client.effective in counts) counts[client.effective]++;
    const state = bridgeError || !clients.length ? "offline" : clients[0].effective;
    const label = bridgeError ? labels.port : !clients.length ? labels.none
      : state in counts ? `${labels[state]}${counts[state] > 1 ? " " + counts[state] : ""}` : "";
    return { state, label, counts, total: all.length, visible: !all.length || clients.length > 0,
      animations: clients[0]?.preferences.animations !== false };
  }
}

module.exports = { BotHub, LABELS };
