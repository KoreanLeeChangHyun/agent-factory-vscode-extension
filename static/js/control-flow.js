/* Read-only view of the same route/output observations used by chat. */
globalThis.AgentFactoryControlFlow = function (host) {
  "use strict";
  const { container, vscode, t, show } = host;
  const chats = new Map();
  let selection, visible = false, sourceSelection;
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  function receive(message) {
    if (message.type === "control.flow.selection") {
      sourceSelection = undefined;
      selection = { chatId: message.chatId, messageId: message.messageId };
      show(); render(true); return true;
    }
    if (message.type !== "control.flow.snapshot" || !Array.isArray(message.chats)) return false;
    for (const incoming of message.chats) {
      let chat = chats.get(incoming.chatId);
      if (!chat) {
        const state = { timeline: [], messageRoutes: {} };
        const presenter = globalThis.AgentFactoryChat.outputPresenter({ state, t, flowDetails: true,
          openSource(output, run) { sourceSelection = { chatId: incoming.chatId, outputId: output.id, runId: run.runId }; render(true); } });
        chat = { state, presenter }; chats.set(incoming.chatId, chat);
      }
      chat.title = incoming.title;
      for (const route of incoming.routes || []) chat.presenter.receiveRoute(route.restored && ["waiting", "running"].includes(route.status)
        ? { ...route, status: "unknown" } : route);
      for (const output of incoming.outputs || []) {
        const stale = output.restored && (output.runs.some(run => !run.final) || output.synthesis?.status === "pending");
        chat.presenter.receive(stale ? { ...output, runs: output.runs.map(run => run.final ? run : { ...run, status: "unknown" }),
          synthesis: undefined, editor: { ...output.editor, status: "unknown" } } : output);
      }
    }
    render(); return true;
  }
  function render(focus = false) {
    if (!visible) return;
    const opened = new Set([...container.querySelectorAll("details[open]")].map(element => element.dataset.disclosureKey));
    const activeKey = container.contains(document.activeElement) ? document.activeElement.dataset.flowFocus : undefined;
    const scroll = container.scrollTop;
    const fragment = document.createDocumentFragment();
    if (!chats.size) fragment.append(node("p", t("messageFlow.empty")));
    let target;
    for (const [chatId, chat] of chats) {
      const section = node("section", undefined, "flow-conversation");
      section.append(node("h2", chat.title || chatId));
      const rows = new Map(Object.values(chat.state.messageRoutes).map(route => [route.messageId, { route }]));
      for (const item of chat.state.timeline) for (const run of item.presentation?.runs || []) {
        for (const id of run.messageIds.length ? run.messageIds : [run.runId]) rows.set(id, { ...rows.get(id), run });
      }
      const owners = new Map();
      for (const [id, { route, run }] of rows) {
        const owner = run?.agentId || route?.agentId || "";
        if (!owners.has(owner)) {
          const lane = node("section", undefined, "flow-session");
          const heading = node("h3", owner ? t("messageFlow.session") + " · " + (route?.topic || owner) : t("messageFlow.router"));
          heading.title = owner; lane.append(heading);
          if (owner) lane.append(node("p", owner, "flow-owner"));
          owners.set(owner, lane); section.append(lane);
        }
        const row = node("article", undefined, "flow-message");
        row.dataset.messageId = id; row.tabIndex = -1;
        row.append(node("h4", route?.request || run?.request || t("messageFlow.unrecorded")));
        chat.presenter.renderFlow(row, id, run?.runId);
        [...row.querySelectorAll("summary,button")].forEach((element, index) => { element.dataset.flowFocus = chatId + ":" + id + ":" + index; });
        const detail = row.querySelector("details");
        const key = chatId + ":" + id;
        if (detail) { detail.dataset.disclosureKey = key; detail.open = opened.has(key); }
        if (selection?.chatId === chatId && selection.messageId === id) {
          row.classList.add("flow-selected"); target = row;
          if (focus && detail) detail.open = true;
        }
        owners.get(owner).append(row);
      }
      if (sourceSelection?.chatId === chatId) {
        const output = chat.state.timeline.find(item => item.presentation?.id === sourceSelection.outputId ||
          item.presentation?.runs.some(run => run.runId === sourceSelection.runId))?.presentation;
        if (output) {
          const evidence = node("section", undefined, "flow-sources"); evidence.tabIndex = -1;
          evidence.append(node("h3", t("messageFlow.source")));
          if (output.synthesis?.status === "ready") evidence.append(node("p", output.synthesis.text));
          for (const run of output.runs) {
            evidence.append(node("h4", run.request || run.runId), node("p", run.agentId + " · " + run.runId), node("pre", run.text || t("messageFlow.state." + run.status)));
            for (const conflict of run.conflicts || []) evidence.append(node("pre", conflict));
            const logs = node("button", t("logs.tab")); logs.type = "button";
            logs.dataset.flowFocus = chatId + ":logs:" + run.runId;
            logs.addEventListener("click", () => vscode.postMessage({ type: "control.logs.open", agentId: run.agentId, runId: run.runId }));
            evidence.append(logs);
          }
          section.append(evidence); if (focus) target = evidence;
        }
      }
      fragment.append(section);
    }
    container.replaceChildren(fragment); container.scrollTop = scroll;
    if (focus && target) { target.focus({ preventScroll: true }); target.scrollIntoView({ block: "nearest" }); }
    else if (activeKey) [...container.querySelectorAll("[data-flow-focus]")].find(element => element.dataset.flowFocus === activeKey)?.focus({ preventScroll: true });
  }
  return { receive, setVisible(value) { visible = value; render(); } };
};
