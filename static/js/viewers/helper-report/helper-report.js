/* A helper's request and result together, in a modal of the owner window (Human 2026-11-18, message 993f673e: "아이콘
   하나로 하고 모달창으로 출력하고 해당 모달창안에서 요청, 결과 보고서 형태로"). The helper line's one document mark opens it;
   the webview names only the helper and its run (`work.helper.report`), and the host answers with the run's recorded
   request and report (`work.helper.report.result`). Both render as Markdown, top to bottom, as one report. */
globalThis.AgentFactoryHelperReport = function (host) {
  "use strict";
  const { t, vscode } = host;
  const node = (tag, text, className) => { const el = document.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; };
  const reduced = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  const FADE = 140;
  let current, markdown, closing;

  // The chat's own Markdown rendering (tables, lists, code, links), as the work detail's report uses it.
  function render(text) {
    const body = node("div", "", "helper-report-markdown");
    markdown ||= globalThis.AgentFactoryChat?.markdown?.({ t, vscode, applySyntaxHighlighting: async () => {}, state: { role: "work", childAgents: [] } });
    if (markdown) markdown.renderAssistantMarkdown(body, text); else body.textContent = text;
    return body;
  }
  // The request keeps its brief's sections under their own headings (Goal, Scope, Done, References) through the shared
  // work documents module; a request without them renders as written.
  function requestContent(text) {
    const documents = globalThis.AgentFactoryWorkDocuments;
    const parts = documents ? documents.requestBody(text, render) : [];
    return parts.length ? parts : [render(text)];
  }
  const note = text => node("p", text, "helper-report-note");

  // A native modal dialog: the rest of the page is inert while it is open, and Escape reaches its cancel event.
  const dialog = node("dialog", "", "helper-report");
  dialog.setAttribute("role", "dialog"); dialog.setAttribute("aria-modal", "true"); dialog.setAttribute("aria-labelledby", "helper-report-title");
  const panel = node("div", "", "helper-report-panel");
  const header = node("header", "", "helper-report-header"), top = node("div", "", "helper-report-top");
  const title = node("h2", "", "helper-report-title"); title.id = "helper-report-title";
  const closeButton = node("button", "×", "helper-report-close"); closeButton.type = "button";
  closeButton.title = t("ui.close"); closeButton.setAttribute("aria-label", t("ui.close"));
  const meta = node("div", "", "helper-report-meta");
  top.append(title, closeButton); header.append(top, meta);
  const body = node("div", "", "helper-report-body");
  panel.append(header, body); dialog.append(panel);

  function section(key, heading, content) {
    const part = node("section", "", "helper-report-section"); part.dataset.section = key;
    const name = node("h3", heading, "helper-report-heading"); name.id = "helper-report-" + key;
    part.setAttribute("aria-labelledby", name.id);
    part.append(name, ...content);
    return part;
  }
  function paint() {
    if (!current) return;
    const response = current.response;
    if (!response) {
      const loading = globalThis.AgentFactoryLoading?.indicator?.(t("work.loading"), "helper-report-note") || note(t("work.loading"));
      body.replaceChildren(loading); return;
    }
    if (response.error) {
      const failed = node("div", "", "helper-report-error"); failed.setAttribute("role", "alert");
      failed.append(node("p", t("work.helper.report.error"), "helper-report-note"), node("p", response.error, "helper-report-detail"));
      body.replaceChildren(failed); return;
    }
    const pending = ["running", "waiting", "input"].includes(current.tone);
    const result = typeof response.result === "string" && response.result.trim() ? [render(response.result)]
      : [note(t(pending ? "work.helper.reportPending" : "work.helper.report.noResult"))];
    body.replaceChildren(section("request", t("work.helper.report.request"), typeof response.request === "string" && response.request.trim() ? requestContent(response.request) : [note("—")]),
      section("result", t("work.helper.report.result"), result));
  }

  window.addEventListener("message", ({ data: message }) => {
    if (message?.type !== "work.helper.report.result" || !current || message.agentId !== current.agentId || message.runId !== current.runId) return;
    current.response = message; paint();
  });

  /** The line's mark gets the focus back; a line repainted while the modal was open is found by its run. */
  function returnFocus(info) {
    const mark = info?.opener?.isConnected ? info.opener
      : info && document.querySelector(`.work-helper-doc[data-run-id="${CSS.escape(info.runId)}"][data-agent-id="${CSS.escape(info.agentId)}"]`);
    mark?.focus({ preventScroll: true });
  }
  function hide() {
    if (!current) return;
    const info = current; current = undefined;
    const finish = () => { if (closing !== finish) return; closing = undefined; if (dialog.open) dialog.close(); returnFocus(info); };
    closing = finish;
    delete dialog.dataset.shown;
    if (reduced() || !dialog.open) { finish(); return; }
    // A short fade out; the timer closes it if no transition runs (a hidden window, a theme without the rule).
    dialog.addEventListener("transitionend", function done(event) { if (event.target !== dialog) return; dialog.removeEventListener("transitionend", done); finish(); });
    setTimeout(finish, FADE + 80);
  }
  closeButton.addEventListener("click", hide);
  dialog.addEventListener("cancel", event => { event.preventDefault(); hide(); });
  // A press that starts and ends outside the panel (on the backdrop, which belongs to the dialog element) closes it.
  let pressedOutside = false;
  dialog.addEventListener("pointerdown", event => { pressedOutside = event.target === dialog; });
  dialog.addEventListener("click", event => { if (event.target === dialog && pressedOutside) hide(); pressedOutside = false; });

  /**
   * Opens the modal for one helper run. `info` carries what the line already knows (name, kind, task, state, model, time);
   * the request and result follow from the host.
   */
  function open(info, opener) {
    if (!info?.agentId || !info?.runId) return;
    closing = undefined;
    current = { ...info, opener, response: undefined };
    title.textContent = [info.name, info.kind, info.title].filter(Boolean).join(" · ");
    const status = node("span", info.status || "", "helper-report-status"); if (info.tone) status.dataset.tone = info.tone;
    meta.replaceChildren(...[status, info.model && node("span", info.model, "helper-report-model"), info.took && node("span", info.took, "helper-report-took")]
      .filter(part => part && part.textContent));
    paint();
    if (!dialog.isConnected) document.body.append(dialog);
    dialog.dataset.motion = reduced() ? "none" : "fade";
    if (!dialog.open) dialog.showModal();
    if (reduced()) dialog.dataset.shown = "";
    else requestAnimationFrame(() => { if (current) dialog.dataset.shown = ""; });
    body.scrollTop = 0;
    closeButton.focus({ preventScroll: true });
    vscode.postMessage({ type: "work.helper.report", agentId: info.agentId, runId: info.runId });
  }

  return { open, close: hide, element: dialog, isOpen: () => Boolean(current) };
};
