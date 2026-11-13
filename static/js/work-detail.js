/* One project work surface; selection never changes another session's composer. */
globalThis.AgentFactoryWorkDetail = function (host) {
  "use strict";
  const { container, vscode, t, language, saved = {}, persist } = host;
  const layout = document.createElement("div"); layout.className = "work-layout";
  container.before(layout); layout.append(container);
  const detail = document.createElement("section"); detail.className = "work-detail"; detail.id = "work-detail"; detail.hidden = true;
  detail.tabIndex = -1; detail.setAttribute("aria-label", t("work.detail")); layout.append(detail);
  const make = (tag, text, className) => { const el = document.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; };
  const header = make("header", "", "work-detail-header"), back = make("button", t("work.collapse"), "maestro-button"); back.type = "button"; back.title = t("work.collapse"); back.setAttribute("aria-label", t("work.collapse"));
  const title = make("h2"), identity = make("code"), tabs = make("div", "", "work-detail-tabs"); tabs.setAttribute("role", "tablist");
  const record = make("details", "", "work-record"), recordSummary = make("summary", t("work.recordInfo")); recordSummary.title = t("work.recordInfo"); recordSummary.setAttribute("aria-label", t("work.recordInfo")); record.append(recordSummary, identity);
  const message = make("p", "", "work-detail-status"); message.setAttribute("role", "status");
  const recipient = make("div", "", "work-recipient"), target = make("span"), write = make("button", t("work.write"), "maestro-button"); write.type = "button"; recipient.append(target, write);
  const conversation = make("div", "", "work-conversation"), execution = make("section", "", "work-execution"), result = make("section", "", "work-result"), controls = make("section", "", "work-controls");
  const controlStatus = make("p", "", "work-control-status"), related = make("div", "", "work-related"); controls.append(controlStatus, related);
  for (const id of ["maestro-detail", "conductor-queue-workers", "performers", "role-pools"]) { const node = document.getElementById(id); if (node) controls.append(node); }
  header.append(back, title, tabs, record); detail.append(header, recipient, message, conversation, execution, result, controls);
  let selected, selectedId = saved.selection, activeTab = "conversation", activeChat, pending, serial = 0, visible = true;
  let model = { nodes: [] };
  const frames = new Map(), chatStates = { ...saved.chatStates }, results = new Map();
  let composerReference;
  function placeDetail() {
    const slot = container.querySelector(".work-inline-slot"); if (!slot) return;
    // The slot stays connected; CSS order moves it without reloading embedded conversations.
    if (detail.parentElement !== slot) slot.append(detail);
    slot.hidden = !selected; slot.dataset.selection = selectedId || "";
    const rows = [...slot.parentElement.children].filter(node => node.classList.contains("flow-node"));
    const anchor = rows.find(node => node.dataset.nodeId === selectedId) || rows.find(node => node._item?.workers?.some(worker => worker.id === selectedId));
    slot.style.order = anchor ? String(Number(anchor.style.order) + 1) : "-1";
    for (const row of rows) { const chosen = row === anchor; row.classList.toggle("flow-node-selected", chosen); row.setAttribute("aria-pressed", String(chosen)); row.setAttribute("aria-selected", String(chosen)); }
  }
  // Ordinary conductor rows open their chat session; a selection saved before that change must not reopen their detail.
  const foldOnly = item => item?.kind === "conductor" && !item.queueConductorId;
  container.addEventListener("work.list.rendered", event => {
    const item = event.detail?.items?.find(item => item.id === selectedId);
    if (foldOnly(item) && !selected) { close(); return; }
    if (item && !selected) select(item, false);
    else if (item && selected) { selected = item; title.textContent = item.title || item.identity || ""; relatedActions(); syncTabs(); }
    placeDetail();
  });
  function updateControlStatus() {
    const hasActions = [...controls.children].some(node => node !== controlStatus && !node.hidden && node.textContent.trim());
    const text = selected && !hasActions ? t("work.noControls") : "";
    if (controlStatus.textContent !== text) controlStatus.textContent = text;
  }
  const controlObserver = new MutationObserver(updateControlStatus);
  controlObserver.observe(controls, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  window.addEventListener("pagehide", () => controlObserver.disconnect());
  function appearance(chatId) {
    const styles = getComputedStyle(document.documentElement), variables = {};
    for (const name of styles) if (name.startsWith("--vscode-")) variables[name] = styles.getPropertyValue(name);
    deliver(chatId, { action: "appearance", variables, classes: [...document.body.classList] });
  }
  let appearanceFrame;
  const themeChanged = () => { cancelAnimationFrame(appearanceFrame); appearanceFrame = requestAnimationFrame(() => { for (const id of frames.keys()) appearance(id); }); };
  const themeObserver = new MutationObserver(themeChanged);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
  themeObserver.observe(document.body, { attributes: true, attributeFilter: ["class", "style", "data-vscode-theme-id"] });
  themeObserver.observe(document.head, { subtree: true, childList: true, characterData: true });
  const logReader = globalThis.AgentFactoryControlLogs({ container: execution, vscode, t, language, saved: {}, persist() {} });
  const tabButtons = new Map();
  for (const name of ["conversation", "execution", "result", "controls"]) {
    const button = make("button", t("work." + name)); button.type = "button"; button.setAttribute("role", "tab"); button.id = "work-tab-" + name;
    const pane = { conversation, execution, result, controls }[name]; pane.id = "work-pane-" + name; pane.setAttribute("role", "tabpanel"); pane.setAttribute("aria-labelledby", button.id);
    button.setAttribute("aria-controls", pane.id); button.addEventListener("click", () => showTab(name));
    button.addEventListener("keydown", event => { if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return; event.preventDefault(); const names = [...tabButtons.keys()].filter(key => !tabButtons.get(key).hidden), index = names.indexOf(name); const next = event.key === "Home" ? 0 : event.key === "End" ? names.length - 1 : (index + (event.key === "ArrowRight" ? 1 : names.length - 1)) % names.length; tabButtons.get(names[next]).click(); tabButtons.get(names[next]).focus(); });
    tabs.append(button); tabButtons.set(name, button);
  }
  const runKey = () => selected?.agentId && selected?.runId ? JSON.stringify([selected.agentId, selected.runId]) : undefined;
  function renderResult() {
    result.replaceChildren();
    const key = runKey(), response = results.get(key);
    if (!key) { result.textContent = t("work.noRun"); return; }
    if (!response) { result.textContent = t("work.loading"); return; }
    if (!response.error) { result.append(make("pre", response.text || t("work.emptyResult"), "work-result-body")); return; }
    const absent = ["file_not_found", "ENOENT"].includes(response.errorCode);
    result.append(make("p", t(absent ? "work.missingResult" : "work.resultError"), "work-result-status"));
    if (absent && selected?.resultText) {
      result.append(make("p", t("work.cachedResult"), "work-result-status"), make("pre", selected.resultText, "work-result-body"));
    }
    const retry = make("button", t("work.retry"), "maestro-button"); retry.type = "button";
    retry.addEventListener("click", () => { results.delete(key); renderResult(); requestResult(); }); result.append(retry);
    const info = make("details"), summary = make("summary", t("work.errorDetails"));
    info.append(summary, make("pre", response.error, "work-result-body")); result.append(info);
  }
  function requestResult() { if (runKey()) vscode.postMessage({ type: "team.run.result", agentId: selected.agentId, runId: selected.runId }); }
  let reportDialog, reportMarkdown;
  function renderReport() {
    if (!reportDialog?.dialog.isConnected) return;
    const { key, body, agentId, runId } = reportDialog, response = results.get(key);
    body.replaceChildren();
    if (!response) { body.append(globalThis.AgentFactoryLoading.indicator(t("work.loading"), "maestro-text")); return; }
    if (response.error) {
      body.append(make("p", t(["file_not_found", "ENOENT"].includes(response.errorCode) ? "work.missingResult" : "work.resultError"), "work-result-status"));
      const retry = make("button", t("work.retry"), "maestro-button"); retry.type = "button";
      retry.addEventListener("click", () => { results.delete(key); renderReport(); vscode.postMessage({ type: "team.run.result", agentId, runId }); });
      const info = make("details"); info.append(make("summary", t("work.errorDetails")), make("pre", response.error, "maestro-request-text"));
      body.append(retry, info); return;
    }
    reportMarkdown ||= globalThis.AgentFactoryChat.markdown({ t, vscode, applySyntaxHighlighting: async () => {}, state: { role: "work", childAgents: [] } });
    const text = reportMarkdown.assistantDisplayText(response.text || t("work.emptyResult"));
    const report = globalThis.AgentFactoryWorkDocuments.report(text, reportMarkdown.markdown);
    const transcript = make("div", "", "timeline domain-result-transcript"), article = make("article", "", "message message-assistant message-final"), content = make("div", "", "message-content");
    reportMarkdown.renderAssistantText(content, text, "final", { reportCard: false });
    article.append(content); transcript.append(article);
    body.append(globalThis.AgentFactoryWorkDocuments.card({ kind: "report", title: report?.title, body: [transcript] }));
  }
  function openReport({ agentId, runId }) {
    if (!agentId || !runId) return;
    const priorFocus = document.activeElement;
    const previous = document.querySelector(".maestro-request-view"); previous?.close(); previous?.remove();
    const dialog = make("dialog", "", "maestro-request-view domain-report-view work-report-view");
    dialog.setAttribute("aria-labelledby", "work-report-title");
    const heading = make("h2", t("card.workReport")); heading.id = "work-report-title";
    const header = make("header", "", "maestro-detail-title"), closeButton = make("button", "×", "maestro-icon-button");
    closeButton.type = "button"; closeButton.setAttribute("aria-label", t("ui.close")); closeButton.addEventListener("click", () => dialog.close());
    header.append(heading, closeButton);
    const section = make("section", "", "maestro-block"), body = make("div", "", "domain-report-body"); section.append(body); dialog.append(header, section);
    const view = { dialog, body, key: JSON.stringify([agentId, runId]), agentId, runId }; reportDialog = view;
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (reportDialog !== view) return;
      reportDialog = undefined;
      if (priorFocus?.isConnected) priorFocus.focus();
    });
    document.body.append(dialog); renderReport(); dialog.showModal(); closeButton.focus();
    vscode.postMessage({ type: "team.run.result", agentId, runId });
  }
  function syncTabs() {
    const canChat = Boolean(selected?.agentId || selected?.chatId), hasRun = Boolean(runKey());
    // Queries show only their session and documents; performer controls stay on the performer itself.
    const controlTarget = selected && (selected.kind === "domain" || selected.workflowId && selected.taskId || ["performer", "verification"].includes(selected.kind) && model.nodes.some(node => node.agentId === selected.agentId));
    for (const [key, button] of tabButtons) button.hidden = !({ conversation: canChat, execution: hasRun, result: hasRun, controls: controlTarget }[key]);
  }
  function showTab(name, skipChat = false) {
    syncTabs();
    if (tabButtons.get(name)?.hidden) name = [...tabButtons.keys()].find(key => !tabButtons.get(key).hidden) || "controls";
    activeTab = name;
    for (const [key, button] of tabButtons) { button.setAttribute("aria-selected", String(key === name)); button.tabIndex = key === name ? 0 : -1; }
    conversation.hidden = name !== "conversation"; execution.hidden = name !== "execution"; result.hidden = name !== "result"; controls.hidden = name !== "controls"; recipient.hidden = name !== "conversation";
    logReader.setVisible(visible && !detail.hidden && name === "execution", selected?.agentId && selected?.runId ? { agentId: selected.agentId, runId: selected.runId } : undefined);
    if (name === "result") {
      renderResult(); requestResult();
    }
    if (name === "execution" && !runKey()) { logReader.setVisible(false); execution.hidden = true; message.textContent = t("work.noRun"); }
    else message.textContent = name === "conversation" && pending ? t("work.loading") : "";
    if (name === "conversation" && !skipChat && selected && !pending && !activeChat) openChat(false);
  }
  function openChat(writable) {
    if (!selected?.chatId && !selected?.agentId) { message.textContent = t("work.noChat"); return; }
    pending = "work-" + (++serial); if (activeTab === "conversation") message.textContent = t("work.loading"); write.disabled = true;
    vscode.postMessage({ type: "work.chat.open", requestId: pending, chatId: selected.chatId, agentId: selected.agentId, runId: selected.runId, writable });
  }
  function relatedActions() {
    related.replaceChildren();
    if (selected?.kind !== "domain") return;
    const links = model.nodes.filter(node => node.id !== selected.id && node.agentId && node.domainId === selected.domainId);
    const seen = new Set();
    for (const item of links) {
      const key = item.agentId || item.id; if (seen.has(key)) continue; seen.add(key);
      const button = make("button", item.agentId || item.title, "maestro-button"); button.type = "button";
      button.addEventListener("click", () => select(item)); related.append(button);
    }
  }
  function select(item, focus = true, tab) {
    if (!item) return;
    if (selected && selectedId === item.id && tab) { showTab(tab); placeDetail(); return; }
    selected = item; selectedId = item.id; pending = undefined; activeChat = undefined; composerReference = undefined;
    for (const frame of frames.values()) frame.element.hidden = true;
    title.textContent = item.title || item.identity || t("work.detail"); identity.textContent = [item.agentId, item.runId, item.messageId].filter(Boolean).join(" / ");
    target.textContent = t("work.readonly"); write.hidden = true; write.disabled = !item.chatId && !item.agentId;
    detail.hidden = false; layout.classList.add("has-detail"); relatedActions(); host.onSelection?.(item);
    showTab(tab || (item.kind === "domain" ? "controls" : "conversation"));
    controls.scrollTop = 0; const controlDetail = controls.querySelector("#maestro-detail"); if (controlDetail) controlDetail.scrollTop = 0;
    if (activeTab !== "conversation") message.textContent = "";
    placeDetail();
    persist();
    if (focus) detail.focus({ preventScroll: true });
  }
  function close() {
    pending = undefined; selectedId = undefined; selected = undefined; activeChat = undefined; detail.hidden = true; layout.classList.remove("has-detail"); logReader.setVisible(false); placeDetail(); persist();
    host.onClose?.();
    (container.querySelector('[aria-pressed="true"]') || container.querySelector('[tabindex="0"]'))?.focus({ preventScroll: true });
  }
  back.addEventListener("click", close);
  detail.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); close(); } });
  write.addEventListener("click", () => openChat(true));
  function deliver(chatId, data) { frames.get(chatId)?.element.contentWindow?.postMessage({ channel: "agent-factory-work-host", chatId, action: data.message ? "message" : "mode", ...data }, "*"); }
  window.addEventListener("message", event => {
    const data = event.data;
    if (data?.channel !== "agent-factory-work-chat") return;
    const frame = frames.get(data.chatId);
    if (!frame || event.source !== frame.element.contentWindow) return;
    if (data.action === "state") { chatStates[data.chatId] = data.state; persist(); return; }
    if (data.action !== "message" || !data.message || typeof data.message.type !== "string" || data.message.type.startsWith("work.")) return;
    if (data.message.type === "client.ready") appearance(data.chatId);
    const request = data.message;
    if (["worker.chat.open", "agent.open"].includes(request.type)) {
      const node = model.nodes.find(item => item.agentId === request.agentId && (!request.runId || item.runId === request.runId));
      select(node || { id: JSON.stringify([request.agentId, request.runId]), agentId: request.agentId, runId: request.runId, title: request.agentId }); return;
    }
    if (["control.logs.open", "logs.open"].includes(request.type)) { showTab("execution"); return; }
    if (request.type === "chat.send" && (activeChat !== data.chatId || !frame.writable || detail.hidden)) return;
    vscode.postMessage({ type: "work.chat.message", chatId: data.chatId, message: request });
  });
  function receive(data) {
    logReader.receive(data);
    if (data.type === "team.run.result") {
      const key = JSON.stringify([data.agentId, data.runId]); results.set(key, data);
      if (activeTab === "result" && runKey() === key) renderResult();
      if (reportDialog?.key === key) renderReport();
    }
    if (data.type !== "work.chat.view") return false;
    if (data.message) {
      deliver(data.chatId, { message: data.message });
      if (data.message.type === "host.initialize") {
        const frame = frames.get(data.chatId); if (frame) frame.initialized = true;
        if (composerReference && data.chatId === activeChat) { deliver(data.chatId, { message: { type: "composer.reference", text: composerReference } }); composerReference = undefined; }
      }
      return true;
    }
    if (data.requestId !== pending) return true;
    pending = undefined; if (activeTab === "conversation") message.textContent = data.error || ""; write.disabled = Boolean(data.error) || data.canWrite === false; write.hidden = write.disabled;
    if (data.error) return true;
    activeChat = data.chatId;
    let frame = frames.get(data.chatId);
    if (!frame) {
      const element = make("iframe"); element.title = data.title || t("work.conversation");
      element.addEventListener("load", () => appearance(data.chatId));
      // The host creates trusted chat HTML. Only remembered VS Code state is substituted, as JSON data.
      const parsed = new DOMParser().parseFromString(data.html, "text/html"), bootstrap = parsed.getElementById("work-chat-bootstrap");
      if (bootstrap && chatStates[data.chatId]) { const config = JSON.parse(bootstrap.textContent); config.state = chatStates[data.chatId]; bootstrap.textContent = JSON.stringify(config).replace(/</g, "\\u003c"); }
      const html = "<!doctype html>" + parsed.documentElement.outerHTML;
      const documentUrl = new URL(location.href);
      if (/\/(?:fake|index(?:-no-csp)?)\.html$/.test(documentUrl.pathname) && documentUrl.searchParams.has("id")) {
        // VS Code authorizes resource requests by the requesting document's webview id.
        // about:srcdoc has no id, so its CSS, scripts and images receive 404 responses.
        element.addEventListener("load", () => {
          const document = element.contentDocument;
          document.open(); document.write(html); document.close();
        }, { once: true });
        if (documentUrl.pathname && !documentUrl.pathname.endsWith("/")) documentUrl.pathname = documentUrl.pathname.slice(0, documentUrl.pathname.lastIndexOf("/") + 1) + "fake.html";
        element.src = documentUrl.href;
      } else element.srcdoc = html;
      frame = { element, writable: data.writable === true }; frames.set(data.chatId, frame); conversation.append(element);
    }
    frame.writable = data.writable === true; frame.element.hidden = false;
    deliver(data.chatId, { mode: true, writable: frame.writable });
    target.textContent = frame.writable ? t("work.recipient", data.title || selected.agentId || data.chatId) : t(data.canWrite === false ? "work.viewOnly" : "work.readonly");
    if (frame.initialized && composerReference) { deliver(data.chatId, { message: { type: "composer.reference", text: composerReference } }); composerReference = undefined; }
    write.textContent = t("work.write"); persist(); return true;
  }
  return { select, receive, close, showTab, openReport, selected: () => selected,
    composeReference(text) { composerReference = text; showTab("conversation", true); openChat(true); },
    selectRecord(item, tab) { const recorded = model.nodes.find(node => node.agentId === item.agentId && (!item.runId || node.runId === item.runId)); select(recorded || item, true, tab); },
    state: () => ({ selection: selectedId, chatStates }), setVisible(value) { visible = value; layout.hidden = !value; if (!value) logReader.setVisible(false); }, update(next) {
    const requests = new Set(selected?.requests || []), before = new Map(model.nodes.map(node => [node.id, node])), after = new Map(next.nodes.map(node => [node.id, node]));
    const confirmed = node => Boolean(node?.acknowledged || node?.tracked?.stage === "completed");
    const justConfirmed = [...requests].some(id => confirmed(after.get(id)) && !confirmed(before.get(id)));
    const allConfirmed = requests.size > 0 && [...requests].every(id => confirmed(after.get(id)));
    const live = next.nodes.some(node => ["request", "task", "performer", "verification"].includes(node.kind) &&
      ["running", "waiting", "waiting-worker", "needs-human-decision", "not-started"].includes(node.status) && node.requests?.some(id => requests.has(id)));
    model = next;
    if (justConfirmed && allConfirmed && !live && !document.querySelector(".work-reviewed input")?.checked) { close(); return; }
    const item = model.nodes.find(node => node.id === selectedId);
    if (foldOnly(item) && !selected) { close(); return; }
    if (!selected && item) select(item, false);
    else if (item) { const changed = selected.domainId !== item.domainId; selected = item; title.textContent = item.title || item.identity; relatedActions(); syncTabs(); if (changed) host.onSelection?.(item); }
    placeDetail();
  } };
};
