globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The conductor chat's held target (사용자님 2026-12-05, messages 4d4c56fe and a37eb250): a message starting with "#N"
// sends this and later messages to owner AN until "#0" (automatic assignment) or another "#N" changes it. The plugin reads
// the "#N", holds the target and routes on it (`conductor_queue.py target`); this module only notices that a draft starts
// with "#N", hands it to the host, waits for the answer and shows the held target as one chip in the composer. A message's
// own "@A03" still goes to A03 for that message only. A single chat never reads "#".
globalThis.AgentFactoryChat.ownerTarget = function (host) {
  "use strict";

  const { state, t, vscode, toolbar, components, onChanged } = host;
  // The plugin decides; this only spots a draft worth asking about ("#2", "#2 text", not "# 제목" or "#2번").
  const DIRECTIVE = /^#\d+(?=\s|$)/u;
  const WAIT_MS = 30_000;
  let held = null;
  let sequence = 0;
  const waiting = new Map();

  const conductor = () => state.role === "main" && state.conductorChat === true;
  const chip = components.chip({ label: "", count: true, onPress: () => { if (held) request({ number: 0 }); } });
  chip.classList.add("owner-target-chip");
  chip.hidden = true;
  toolbar?.prepend(chip);

  function render() {
    chip.hidden = !conductor();
    const label = held ? held.number : t("ownerTarget.auto");
    const tip = held ? t("ownerTarget.tip.owner", held.number, String(Number(held.number.slice(1)))) : t("ownerTarget.tip.auto");
    chip.querySelector(".af-chip-label").textContent = label;
    chip.title = tip;
    chip.setAttribute("aria-label", tip);
    chip.setAttribute("aria-disabled", String(!held));
    chip.dataset.target = held ? held.agentId : "";
  }

  /** The held target the host reported with the chat's sessions (`chat.sessions` `target`); null is automatic. */
  function receive(target) {
    const next = target && typeof target.agentId === "string" && typeof target.number === "string" ? { agentId: target.agentId, number: target.number } : null;
    const changed = JSON.stringify(next) !== JSON.stringify(held);
    held = next;
    render();
    if (changed) onChanged?.();
  }

  /** Whether a draft of this chat starts with "#N" and so goes to the plugin before anything is sent. */
  function directive(text) { return conductor() && DIRECTIVE.test(String(text || "").trim()); }

  /** Asks the host to hold a target: `{ text }` (a draft starting with "#N") or `{ number }`. Resolves with its answer. */
  function request(fields) {
    const requestId = "target-" + Date.now().toString(36) + "-" + (++sequence);
    return new Promise(resolve => {
      const timer = setTimeout(() => { waiting.delete(requestId); resolve({ error: t("ownerTarget.failed", "timeout") }); }, WAIT_MS);
      waiting.set(requestId, answer => { clearTimeout(timer); resolve(answer); });
      if (typeof fields.text === "string") vscode.postMessage({ type: "conductor.target", requestId, text: fields.text });
      else vscode.postMessage({ type: "conductor.target", requestId, number: fields.number });
    });
  }

  /** The host's answer (`conductor.target.result`); a held target also arrives with the next session list. */
  function result(message) {
    const done = waiting.get(message.requestId);
    if (!done) return;
    waiting.delete(message.requestId);
    if (!message.error && message.directive) receive(message.target || null);
    done(message);
  }

  /** The owner messages go to now, or undefined for automatic assignment. */
  function current() { return held || undefined; }
  /** Whether an answer is still awaited (the composer sends nothing meanwhile). */
  function pending() { return waiting.size > 0; }

  render();
  // The chip shows only in a conductor chat, which the host tells at each initialization (after the setup handler ran).
  globalThis.addEventListener?.("message", event => { if (event.data?.type === "host.initialize") setTimeout(render, 0); });
  return { receive, directive, request, result, current, pending, render };
};
