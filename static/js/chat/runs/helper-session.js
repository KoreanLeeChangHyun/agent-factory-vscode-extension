// Helper session window (helper screens L7, L16): a chat opened in a helper's role (sessions.ts openChildRun) says at its
// top which helper it is, the state of the run it shows and the model; the request its owner wrote reads as Markdown, and
// the window opens at the start of that run's result instead of at the top of the request.
// The state is one reading for this header and the status bar: the run's observed status while this window follows the
// run, otherwise the plugin's recorded status and judgement the host captured with the run (`capturedRun.status`,
// `capturedRun.judgement`), named by the common adapter AgentFactoryComponents.runState (state-mark.js).
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.helperSession = function (host) {
  "use strict";

  const { t, chatMarkdown } = host;
  const components = globalThis.AgentFactoryComponents;
  let header, signature, openedAt;
  // chat.js makes this module before its state exists, so the state is read when needed.
  const chatState = () => host.state;
  const helperWindow = () => chatState().role !== "main" && typeof chatState().agentId === "string" && chatState().agentId !== "";

  /** The shown run's state { kind, flow, tone, labelKey, label }, or undefined outside a helper window or before any status. */
  function sessionState() {
    if (!helperWindow()) return undefined;
    const state = chatState();
    const captured = state.capturedRun || {};
    const status = state.running ? state.runExecutionStatus || "running" : state.runExecutionStatus || captured.status;
    if (typeof status !== "string" || !status) return undefined;
    // The plugin's judgement belongs to the status it was given with; a newer observed status is read on its own.
    const shown = components.runState({ status, judgement: status === captured.status ? captured.judgement : undefined });
    return { ...shown, label: t(shown.labelKey) };
  }

  // "보조자 · 탐색": the helper's profile as the other helper screens name it; a verification run names its role.
  function roleLabel() {
    const state = chatState();
    const key = state.role === "verification" ? "ui.role.verification" : "ui.role." + (state.capturedRun?.workProfile || "work");
    return t(key) === key ? t("ui.role.work") : t(key);
  }

  function part(text, className, title) {
    const node = document.createElement("span");
    node.className = className;
    node.textContent = text;
    if (title) node.title = title;
    return node;
  }

  /** Draws the header above the conversation; a chat in an owner's role has none. Redrawn only when what it says changes. */
  function renderHeader() {
    const state = chatState();
    const region = document.querySelector(".timeline-region");
    if (!helperWindow() || !region) {
      header?.remove();
      header = undefined; signature = undefined;
      return;
    }
    const shown = sessionState(), captured = state.capturedRun || {};
    const model = [captured.model, captured.reasoningEffort].filter(Boolean).join(" · ");
    const next = JSON.stringify([shown?.kind, shown?.label, roleLabel(), state.agentId, captured.runId, model]);
    if (header?.isConnected && next === signature) return;
    signature = next;
    if (!header) {
      header = document.createElement("header");
      header.className = "helper-session-header";
    }
    header.setAttribute("aria-label", t("helper.session.header"));
    if (!header.isConnected) region.prepend(header);
    const children = [];
    if (shown) {
      const status = part("", "helper-session-state");
      status.append(components.stateMark({ kind: shown.kind, label: shown.label }), part(shown.label, "helper-session-state-label"));
      children.push(status);
    }
    children.push(part(roleLabel(), "helper-session-role"),
      part(state.agentId, "helper-session-name", [state.agentId, captured.runId].filter(Boolean).join(" · ")),
      part(model || t("flow.model.unavailable"), "helper-session-model", captured.runId ? t("ui.captured.run.model") + " · " + captured.runId : undefined));
    header.replaceChildren(...children);
  }

  /** The request a helper received is its owner's brief, written in Markdown: it is drawn as such, not as raw text. */
  function renderHelperRequest(content, text) {
    if (!helperWindow() || !chatMarkdown?.renderAssistantMarkdown || typeof text !== "string") return false;
    chatMarkdown.renderAssistantMarkdown(content, text);
    content.classList.add("helper-session-request");
    return true;
  }

  /**
   * After the history of a finished helper run arrives, the window shows the start of its latest result once, so 사용자님
   * reads what the helper did first; the request stays above it in its place (no new fold).
   */
  function helperHistoryReceived() {
    const state = chatState();
    if (!helperWindow() || state.running) return;
    const key = state.agentId + "/" + (state.capturedRun?.runId || "");
    if (openedAt === key) return;
    // The timeline draws the history over later frames; the view moves once the result is drawn and the layout has
    // stopped growing (two frames alike), or gives up after about a second.
    let frames = 60, last;
    const reveal = () => {
      if (openedAt === key) return;
      const timeline = document.getElementById("timeline");
      const result = [...document.querySelectorAll("#timeline > .message-assistant.message-final")].at(-1);
      const layout = result && timeline ? timeline.scrollHeight + ":" + Math.round(result.getBoundingClientRect().top - timeline.getBoundingClientRect().top + timeline.scrollTop) : undefined;
      if (!layout || layout !== last) {
        last = layout;
        if (--frames > 0) requestAnimationFrame(reveal);
        return;
      }
      openedAt = key;
      host.followLatest = false;
      timeline.scrollTop += result.getBoundingClientRect().top - timeline.getBoundingClientRect().top;
    };
    requestAnimationFrame(reveal);
  }

  // Names unlike the status bar's own functions: test harnesses resolve host members by name (tests/support/chat-source.mjs).
  return { sessionState, renderHeader, renderHelperRequest, helperHistoryReceived };
};
