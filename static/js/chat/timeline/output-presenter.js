globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.outputPresenter = function (host) {
  "use strict";
  const { state, t, renderAssistant } = host;
  state.messageRoutes = state.messageRoutes || {};
  let threadRoles = new WeakMap();
  for (const [id, route] of Object.entries(state.messageRoutes)) {
    state.messageRoutes[id] = { ...route, restored: true, ...(["waiting", "running"].includes(route.status) ? { status: "unknown" } : {}) };
  }
  // A cached running label is not a fresh runtime observation after a webview restart.
  for (const item of state.timeline) {
    if (item.presentation) {
      item.presentation.runs = item.presentation.runs.map(run => run.final ? run : { ...run, status: "unknown" });
      item.presentation.runs = item.presentation.runs.map(run => run.images?.length
        ? { ...run, imageDelivery: "pending", images: run.images.map(image => ({ ...image, delivery: "pending" })) } : run);
      if (item.presentation.runs.some(run => run.images?.length)) item.presentation.delivery = "pending";
      item.presentation.editor = { status: "skipped", reason: "layout-only" };
      item.text = item.presentation.runs.map(run => run.text).filter(Boolean).join("\n\n");
    }
  }

  function receiveRoute(route) {
    if (!route || typeof route.messageId !== "string" || typeof route.producer !== "string" || !Number.isInteger(route.revision)) return false;
    const old = state.messageRoutes[route.messageId];
    if (old?.producer === route.producer && (old.revision > route.revision || (old.revision === route.revision && !old.restored))) return false;
    state.messageRoutes = { ...state.messageRoutes, [route.messageId]: { ...route } };
    return true;
  }

  /** Reorder only the display projection: a related turn and its source answer sit under their selected topic root. */
  function groupRelatedTimeline(events, contextEvents = events) {
    threadRoles = new WeakMap();
    const outputIndex = new Map(), eventIndex = new Map(contextEvents.map((event, index) => [event.id, index]));
    contextEvents.forEach((event, index) => { if (event.presentation?.id) outputIndex.set(event.presentation.id, { event, index }); });
    const groups = new Map(), moved = new Set(), included = new Set(events);
    for (const [messageId, route] of Object.entries(state.messageRoutes)) {
      const parents = (route.displayGroupOutputIds || []).map(id => outputIndex.get(id)).filter(Boolean);
      const messageIndex = eventIndex.get(messageId);
      if (!parents.length || messageIndex === undefined) continue;
      const parent = parents.filter(value => value.index < messageIndex).sort((a, b) => a.index - b.index)[0];
      if (!parent) continue;
      const ownOutput = contextEvents.find(event => event.presentation?.runs?.some(run => (run.messageIds || []).includes(messageId)));
      const runIds = new Set((ownOutput?.presentation?.runs || []).filter(run => (run.messageIds || []).includes(messageId)).map(run => run.runId));
      const bundle = contextEvents.filter(event => {
        if (moved.has(event)) return false;
        return event.id === messageId
          || Boolean(event.presentation?.runs?.some(run => (run.messageIds || []).includes(messageId)))
          || Boolean(event.runId && runIds.has(event.runId))
          || (event.type === "activity" && [...runIds].some(id => event.id?.startsWith(id + ":")));
      });
      if (!bundle.length) continue;
      const rootMessages = (parent.event.presentation.runs || []).flatMap(run => run.messageIds || [])
        .map(id => contextEvents.find(event => event.id === id)).filter(Boolean);
      if (!included.has(parent.event) && !bundle.some(event => included.has(event)) && !rootMessages.some(event => included.has(event))) continue;
      included.add(parent.event);
      for (const event of rootMessages) included.add(event);
      for (const event of bundle) included.add(event);
      for (const event of bundle) { moved.add(event); threadRoles.set(event, { kind: "reply", rootId: parent.event.presentation.id }); }
      if (!threadRoles.has(parent.event)) threadRoles.set(parent.event, { kind: "root", rootId: parent.event.presentation.id });
      for (const rootMessage of rootMessages) if (!threadRoles.has(rootMessage)) threadRoles.set(rootMessage, { kind: "root", rootId: parent.event.presentation.id });
      const list = groups.get(parent.event) || [];
      list.push({ index: messageIndex, bundle }); groups.set(parent.event, list);
    }
    if (!moved.size) return events;
    const result = [], emitted = new Set();
    const emit = event => {
      if (emitted.has(event)) return;
      emitted.add(event); result.push(event);
      const replies = groups.get(event);
      if (replies) for (const reply of replies.sort((a, b) => a.index - b.index)) for (const child of reply.bundle) emit(child);
    };
    for (const event of contextEvents) if (included.has(event) && !moved.has(event)) emit(event);
    // A parent may itself have moved into another thread. Emit that nested group after its parent card.
    for (const event of contextEvents) if (included.has(event)) emit(event);
    return result;
  }

  function threadInfo(event) { return threadRoles.get(event); }

  // A timeline render asks each mounted request for its flow; the outputs it looks through are listed once for that
  // render (timeline.js), in timeline order, instead of every request searching the whole conversation (performance part
  // M). The list holds the same items in the same order, so each request finds the same output.
  let renderOutputs;
  function scanOutputs() {
    const scan = { timeline: state.timeline, length: state.timeline.length, items: state.timeline.filter(item => item.presentation) };
    renderOutputs = scan;
    return () => { if (renderOutputs === scan) renderOutputs = undefined; };
  }
  function outputItems() {
    return renderOutputs && renderOutputs.timeline === state.timeline && renderOutputs.length === state.timeline.length ? renderOutputs.items : state.timeline;
  }

  function flowFor(id, runId) {
    const route = state.messageRoutes[id];
    const output = outputItems().find(item => item.presentation?.runs.some(run => run.messageIds?.includes(id) || (runId && run.runId === runId)))?.presentation;
    const run = output?.runs.find(run => run.messageIds?.includes(id) || (runId && run.runId === runId));
    const pending = state.pendingRequests?.find(item => item.id === id);
    if (!route && !run) return undefined;
    return { route, output, run, rejected: pending?.rejected === true };
  }

  function flowKey(id, runId) {
    const flow = flowFor(id, runId);
    return flow ? JSON.stringify([flow.route, flow.rejected, flow.output?.id, flow.output?.editor, flow.output?.synthesis?.status,
      flow.run?.agentId, flow.run?.runId, flow.run?.status, flow.run?.model, flow.run?.final, Boolean(flow.run?.text), flow.run?.conflicts?.length]) : "";
  }

  /** A compact session label: the conversation UUID is shortened like a commit hash and internal suffixes stay. */
  function sessionLabel(agentId) {
    return agentId.replace(/^(.*-[0-9a-f]{8})(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?=$|-)/, "$1");
  }

  /** The routed Main session is marked once on the user's own message; replies do not repeat it. */
  function sessionFor(event) {
    const route = state.messageRoutes[event.id];
    // A conductor chat distributes direct messages too (Human decision 2026-11-10); a single chat's have no route.
    if (event.submission?.taskMode === "direct" && state.conductorChat !== true) return undefined;
    if (route?.agentId && ["completed", "skipped"].includes(route.status)) return route.agentId;
    return flowFor(event.id, event.submission?.runId)?.run?.agentId;
  }

  function renderAssignment(content, id, interactive = true) {
    const route = state.messageRoutes[id];
    if (!route?.agentId || !["completed", "skipped"].includes(route.status)) return;
    const target = host.sessionName?.(route.agentId) || sessionLabel(route.agentId);
    const detail = host.sessionDetail?.(route.agentId) || route.agentId;
    // Where the message went comes first, in the first character's place: the session's number as a chip, not the word
    // "assigned" (Human 2026-11-09, message 9faf689b; at the very front of the text, Human 2026-11-15, "첫 글자에 누구
    // 한테 배정이 됬는지"). The accessible name still says it was assigned there.
    const fill = element => {
      const name = document.createElement("span");
      name.className = "message-assignment-target"; name.textContent = target;
      element.replaceChildren(name);
      element.setAttribute("aria-label", t("messageFlow.assignedTo", target));
    };
    // In a conductor chat with numbered sessions the mark opens a menu to send the message again to another session
    // (Human 2026-11-09, message d71424af); otherwise it is plain text.
    const choices = interactive ? host.sessionChoices?.(route.agentId) || [] : [];
    const mark = document.createElement("span");
    mark.className = "message-assignment";
    if (!choices.length) {
      // The session's number (A03) once the host has told it; the shortened ID until then. The role is in the tooltip.
      fill(mark); mark.title = detail; content.prepend(mark); return;
    }
    const toggle = document.createElement("button");
    toggle.type = "button"; toggle.className = "message-assignment-toggle"; fill(toggle);
    toggle.title = detail + "\n" + t("sessionTabs.resendLabel");
    toggle.setAttribute("aria-haspopup", "menu"); toggle.setAttribute("aria-expanded", "false");
    const menu = document.createElement("div");
    menu.className = "message-assignment-menu"; menu.setAttribute("role", "menu"); menu.setAttribute("aria-label", t("sessionTabs.resendLabel")); menu.hidden = true;
    // The open menu floats over the conversation from the document body, because each message clips what it paints;
    // it closes when the view scrolls or another place is clicked.
    let release = () => {};
    const close = focus => { menu.hidden = true; menu.remove(); toggle.setAttribute("aria-expanded", "false"); release(); if (focus) toggle.focus(); };
    for (const choice of choices) {
      const item = document.createElement("button");
      item.type = "button"; item.setAttribute("role", "menuitem"); item.dataset.sessionTarget = choice.agentId;
      item.textContent = t("sessionTabs.resend", choice.number); item.title = choice.detail;
      item.addEventListener("click", event => { event.stopPropagation(); close(false); host.resendTo?.(id, choice.agentId); });
      menu.append(item);
    }
    toggle.addEventListener("click", event => {
      event.stopPropagation();
      if (!menu.hidden) { close(false); return; }
      document.body.append(menu); menu.hidden = false; toggle.setAttribute("aria-expanded", "true");
      // Below the mark, or above it when the space below is short; it follows the mark while the view moves.
      const place = () => {
        const anchor = toggle.getBoundingClientRect(), height = menu.offsetHeight;
        if (!toggle.isConnected || anchor.bottom < 0 || anchor.top > innerHeight) { close(false); return; }
        menu.style.left = Math.max(4, Math.min(anchor.left, innerWidth - menu.offsetWidth - 4)) + "px";
        menu.style.top = (anchor.bottom + 2 + height > innerHeight - 4 ? Math.max(4, anchor.top - 2 - height) : anchor.bottom + 2) + "px";
      };
      place();
      menu.querySelector("button")?.focus({ preventScroll: true });
      const outside = click => { if (!mark.contains(click.target) && !menu.contains(click.target)) close(false); };
      const scrolled = event => { if (!menu.contains(event.target)) place(); };
      document.addEventListener("click", outside, true); document.addEventListener("scroll", scrolled, true);
      release = () => { document.removeEventListener("click", outside, true); document.removeEventListener("scroll", scrolled, true); release = () => {}; };
    });
    menu.addEventListener("keydown", event => {
      const items = [...menu.querySelectorAll("button")], index = items.indexOf(document.activeElement);
      if (event.key === "Escape") { event.preventDefault(); close(true); }
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); items[(index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus(); }
    });
    mark.append(toggle);
    content.prepend(mark);
  }

  function renderFlow(content, id, runId) {
    if (!host.flowDetails) return;
    const flow = flowFor(id, runId);
    if (!flow) return;
    const { route, run, output, rejected } = flow;
    const details = document.createElement("details");
    details.className = "message-flow";
    details.dataset.disclosureKey = "message-flow-" + id;
    const summary = document.createElement("summary");
    summary.setAttribute("aria-label", t("messageFlow.details"));
    const sessionState = run ? run.conflicts?.length ? "conflict" : run.status
      : globalThis.AgentFactoryRunStatus.unsuccessful.includes(route?.status) ? "not-started" : route?.startFailure ? "failed" : route?.sessionStatus || (rejected || route?.restored || route?.status === "unknown" ? "unknown" : "waiting");
    const shown = run?.text ? run.final ? "original" : "streaming"
      : ["not-started", "failed"].includes(sessionState) ? "not-started" : sessionState === "unknown" ? "unknown" : "waiting";
    // No Output (editor) stage: the role was removed on 2026-11-09 and answers show as their sessions wrote them.
    const stages = [["router", route?.status || "unknown"], ["session", sessionState], ["output", shown]];
    for (const [index, [name, value]] of stages.entries()) {
      if (index) { const arrow = document.createElement("span"); arrow.textContent = " → "; arrow.setAttribute("aria-hidden", "true"); summary.append(arrow); }
      const step = document.createElement("span");
      step.className = "message-flow-step";
      step.dataset.stage = name;
      step.dataset.status = value;
      step.textContent = t("messageFlow." + name) + " · " + t("messageFlow.state." + value);
      if (name === "session" && route?.topic) {
        const topic = document.createElement("span");
        topic.className = "message-flow-topic"; topic.textContent = route.topic; topic.title = route.topic;
        step.append(topic);
      }
      summary.append(step);
    }
    details.append(summary);
    const facts = document.createElement("dl");
    const fact = (label, value) => {
      if (!value) return;
      const term = document.createElement("dt"), description = document.createElement("dd");
      term.textContent = t("messageFlow." + label); description.textContent = value;
      if (["agent", "run"].includes(label)) description.className = "message-flow-identity";
      facts.append(term, description);
    };
    fact("topic", route?.topic);
    fact("selection", route?.selection ? t("messageFlow." + route.selection) : undefined);
    fact("agent", run?.agentId || route?.agentId);
    fact("run", run?.runId);
    fact("routerModel", route?.model || t("messageFlow.unrecorded"));
    fact("reason", route?.explanation || (route?.reason ? t("messageFlow.reason." + route.reason) : t("messageFlow.unrecorded")));
    fact("sessionModel", run?.model || t("messageFlow.unrecorded"));
    fact("observed", route?.observedAt);
    fact("sessionError", !run || run.status === "unknown" ? route?.startFailure?.message || route?.sessionError : undefined);
    details.append(facts);
    if (run && output) {
      const source = document.createElement("button");
      source.className = "setting-button";
      source.type = "button"; source.textContent = t("messageFlow.source");
      source.addEventListener("click", () => {
        if (host.openSource) { host.openSource(output, run); return; }
        const findArticle = () => [...document.querySelectorAll("[data-id]")].find(element => element.dataset.id === output.id);
        if (!findArticle()) host.revealOutput?.(output.id);
        const article = findArticle();
        if (!article) return;
        for (const disclosure of article.querySelectorAll("details.output-sources")) disclosure.open = true;
        const target = [...article.querySelectorAll("[data-run-id]")].find(element => element.dataset.runId === run.runId) || article;
        target.tabIndex = -1; target.focus({ preventScroll: true }); target.scrollIntoView({ block: "nearest" });
      });
      details.append(source);
    }
    content.append(details);
  }

  // Outputs whose streamed delta could not be added to what this page holds: the host sends them whole again.
  const resyncing = new Set();
  // The parts render() drew for each run of an output, so a streamed delta redraws only the part it changed.
  const drawnParts = new WeakMap();

  /**
   * A streamed delta: text appended to one run of the output this page holds at the previous revision (performance part C).
   * The result equals the host's full output at this revision; anything else asks the host for the output whole.
   */
  function append(message) {
    if (!message || typeof message.id !== "string" || typeof message.runId !== "string" || typeof message.producer !== "string" ||
      !Number.isInteger(message.revision) || typeof message.text !== "string" || !["text", "commentary"].includes(message.field)) return undefined;
    const item = state.timeline.find(entry => entry.presentation?.id === message.id);
    const presentation = item?.presentation;
    const index = presentation ? presentation.runs.findIndex(run => run.runId === message.runId) : -1;
    const run = presentation?.runs[index];
    if (!run || run.final || presentation.restored || presentation.producer !== message.producer || presentation.revision !== message.revision - 1) {
      // A revision this page already has is a late duplicate; any other gap needs the whole output.
      if (presentation?.producer === message.producer && !presentation.restored && presentation.revision >= message.revision) return undefined;
      if (!resyncing.has(message.id)) {
        resyncing.add(message.id);
        host.vscode?.postMessage({ type: "chat.output.resync", id: message.id });
      }
      return undefined;
    }
    const runs = presentation.runs.slice();
    runs[index] = { ...run, [message.field]: (run[message.field] || "") + message.text };
    item.presentation = { ...presentation, revision: message.revision, runs };
    if (message.field === "text") {
      const texts = runs.map(value => value.text).filter(Boolean);
      item.text = texts.length === 1 ? texts[0] : texts.join("\n\n");
    }
    return { item, runId: message.runId, field: message.field };
  }

  function receive(output) {
    if (!output || typeof output.id !== "string" || !Array.isArray(output.runs)) return false;
    const ids = new Set(output.runs.map(run => run.runId));
    const previous = state.timeline.filter(item => item.presentation &&
      (item.presentation.id === output.id || item.presentation.runs.some(run => ids.has(run.runId))));
    if (previous.some(item => !item.presentation.restored && item.presentation.producer === output.producer && item.presentation.id === output.id && item.presentation.revision >= output.revision)) return false;
    const runs = new Map(previous.flatMap(item => item.presentation.runs).map(run => [run.runId, run]));
    for (const incoming of output.runs) {
      const old = runs.get(incoming.runId);
      let value = { ...incoming, taskMode: incoming.taskMode ?? old?.taskMode, choiceAnswer: old?.choiceAnswer, request: incoming.request || old?.request || "", messageIds: incoming.messageIds?.length ? incoming.messageIds : old?.messageIds || [] };
      if (old?.final) {
        if (incoming.final && (incoming.text !== old.text || incoming.status !== old.status)) {
          value = { ...old, conflicts: [...new Set([...(old.conflicts || []), JSON.stringify({ status: incoming.status, text: incoming.text })])] };
        } else if (incoming.final) value = { ...value, conflicts: [...new Set([...(old.conflicts || []), ...(incoming.conflicts || [])])] };
        else value = old;
      }
      if (value.final) {
        const historical = state.timeline.filter(item => item.type === "assistant" && !item.presentation && !item.streaming &&
          item.phase !== "commentary" && item.runId === incoming.runId && item.text && item.text !== value.text);
        if (historical.length) value = { ...value, conflicts: [...new Set([...(value.conflicts || []),
          ...historical.map(item => JSON.stringify({ status: "unknown", text: item.text }))])] };
      }
      runs.set(incoming.runId, value);
    }
    // The editor's numbered citations and source key follow the host's source order,
    // not the order in which cached groups first appeared in the timeline.
    const snapshot = { ...output, editor: { status: "skipped", reason: "layout-only" }, runs: [...output.runs.map(run => runs.get(run.runId)),
      ...[...runs.values()].filter(run => !ids.has(run.runId))] };
    const delivered = previous.find(item => item.presentation.delivery === "ready")?.presentation;
    if (delivered && !snapshot.runs.some(run => run.images?.length && run.imageDelivery !== "displayed")) {
      snapshot.delivery = "ready";
    }
    // Keep one stable output block while the other sessions finish. Preserve source answers in the snapshot.
    const item = previous[0] || { type: "assistant", id: output.id, phase: "final" };
    item.id = output.id;
    item.presentation = snapshot;
    item.text = snapshot.runs.map(run => run.text).filter(Boolean).join("\n\n");
    item.runId = snapshot.runs.length === 1 ? snapshot.runs[0].runId : undefined;
    item.streaming = false; // each run carries its own partial/final state; persist partial evidence too
    const represented = new Map(snapshot.runs.map(run => [run.runId, run]));
    state.timeline = state.timeline.filter(entry => entry === item ||
      (!previous.includes(entry) && !(entry.type === "assistant" && entry.runId && represented.has(entry.runId) &&
        entry.phase !== "commentary" && (entry.streaming || represented.get(entry.runId).final))));
    state.timeline = anchored(state.timeline, item);
    resyncing.delete(output.id);
    return true;
  }

  /**
   * An answer block sits under the latest message it answers, after that message's activity rows, never above it.
   * The host publishes an output before the acceptance that adds the message, and a later message can join the
   * same consolidated output; both would otherwise leave the answer above or far from its question.
   */
  function anchored(timeline, item) {
    const ids = new Set((item.presentation?.runs || []).flatMap(run => run.messageIds || []));
    const rest = timeline.filter(entry => entry !== item);
    let anchor = -1;
    for (let index = rest.length - 1; index >= 0 && anchor < 0; index--) {
      if (rest[index].type === "user" && ids.has(rest[index].id)) anchor = index;
    }
    if (anchor < 0) {
      if (rest.length === timeline.length) timeline.push(item);
      return timeline;
    }
    let end = anchor + 1;
    while (end < rest.length && rest[end].type !== "user") end++;
    let position = end;
    // An answer already under its message moves down only past its own turn's rows (activity, commentary): a later
    // answer to the same message, such as the work report after the acceptance, stays below it when this one changes
    // (observed 2026-10-18: the Editor's rewrite of an acceptance moved it under the finished report).
    const current = timeline.indexOf(item);
    if (current > anchor && current <= end) {
      const runs = new Set((item.presentation?.runs || []).map(run => run.runId).filter(Boolean));
      const own = entry => runs.has(entry.type === "activity" ? String(entry.id || "").split(":")[0] : entry.phase === "commentary" ? entry.runId : undefined);
      position = current;
      for (let index = current; index < end; index++) if (own(rest[index])) position = index + 1;
    }
    const next = [...rest.slice(0, position), item, ...rest.slice(position)];
    return next.length === timeline.length && next.every((entry, index) => entry === timeline[index]) ? timeline : next;
  }

  /** The acceptance of a message arrived: its answer blocks move under it. */
  function anchorMessage(messageId) {
    let changed = false;
    for (const item of state.timeline.filter(entry => entry.presentation?.runs?.some(run => (run.messageIds || []).includes(messageId)))) {
      const next = anchored(state.timeline, item);
      if (next !== state.timeline) { state.timeline = next; changed = true; }
    }
    return changed;
  }

  function status(run) {
    if (run.conflicts?.length) return t("output.conflict");
    if (run.imageDelivery && run.imageDelivery !== "displayed") return t("image.delivery." + run.imageDelivery);
    if (run.status === "completed") return t("output.responseReady");
    if (run.status === "needs-human-decision") return t("maestro.recordedState.decision");
    return t("maestro.recordedState." + (globalThis.AgentFactoryRunStatus.maestro.recordedLabels.includes(run.status) ? run.status : "unknown"));
  }

  function renderImages(container, run) {
    for (const artifact of run.images || []) {
      const figure = document.createElement("figure");
      figure.className = "generated-image";
      figure.dataset.imageId = artifact.id;
      const caption = document.createElement("figcaption");
      caption.setAttribute("role", "status");
      figure.append(caption);
      container.append(figure);
      if (artifact.phase !== "ready" || !/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(artifact.src || "")) {
        caption.textContent = t(artifact.phase === "generating" && !run.final ? "image.generating" : "image.missing");
        figure.dataset.delivery = artifact.phase === "generating" && !run.final ? "pending" : "failed";
        continue;
      }
      const image = document.createElement("img");
      image.alt = t("image.generated");
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "setting-button";
      retry.textContent = t("image.retryDisplay");
      retry.hidden = true;
      figure.prepend(image);
      figure.append(retry);
      let attempt = 0;
      const load = async () => {
        const current = ++attempt;
        caption.textContent = t("image.delivery.pending");
        figure.dataset.delivery = "pending";
        retry.hidden = true;
        let displayed = false;
        try {
          image.src = artifact.src;
          await image.decode();
          displayed = image.naturalWidth > 0 && image.naturalHeight > 0;
        } catch { /* An invalid image cannot complete delivery. */ }
        if (attempt !== current || !image.isConnected) return;
        figure.dataset.delivery = displayed ? "displayed" : "failed";
        caption.textContent = t("image.delivery." + figure.dataset.delivery);
        retry.hidden = displayed;
        if (artifact.digest && run.runId) host.vscode?.postMessage({ type: "image.displayed", runId: run.runId,
          imageId: artifact.id, digest: artifact.digest, displayed });
      };
      retry.addEventListener("click", load);
      // Rendering builds a detached fragment. Start only after the caller inserts it.
      queueMicrotask(load);
    }
  }

  function render(content, event) {
    const runs = event.presentation.runs;
    const multiple = runs.length > 1;
    if (multiple) {
      const summary = document.createElement("p");
      summary.className = "output-summary";
      summary.setAttribute("role", "status");
      const pending = runs.filter(run => !run.final).length;
      const decisions = runs.filter(run => run.status === "needs-human-decision").length;
      summary.textContent = t("output.summary", runs.filter(run => run.status === "completed" && (!run.imageDelivery || run.imageDelivery === "displayed")).length, pending, decisions);
      content.append(summary);
    }
    const drawn = new Map();
    drawnParts.set(content, drawn);
    for (const [index, run] of runs.entries()) {
      const section = document.createElement("section");
      section.className = "output-response";
      section.dataset.runId = run.runId;
      const parts = {};
      drawn.set(run.runId, parts);
      // Generated artifacts remain visible even when an editor collapses source prose.
      if (run.images?.length) renderImages(section, run);
      // A single answer sits under its own message: repeating the request number, text and "running" there only
      // duplicates the message and its activity rows (observed 2026-10-18 in conductor mode). Numbered headings
      // separate several answers; a single one keeps only a status the answer does not already show.
      if (multiple) {
        const heading = document.createElement("p");
        heading.className = "output-request";
        // Source text is rendered as text, never interpreted as markup or a status claim.
        heading.textContent = t("output.request", index + 1, status(run));
        if (run.request) {
          const title = document.createElement("span");
          title.className = "output-request-title";
          title.textContent = run.request;
          heading.append(title);
        }
        section.append(heading);
      }
      if (!multiple && run.status !== "running" && run.status !== "completed" && (run.status !== "needs-human-decision" || !run.text)) {
        const notice = document.createElement("p");
        notice.className = "output-session-status";
        notice.setAttribute("role", "status");
        notice.textContent = status(run);
        section.append(notice);
      }
      if (!run.final && run.commentary) {
        const progress = document.createElement("div");
        progress.className = "output-progress";
        renderAssistant(progress, progressEntry(run));
        section.append(progress);
        parts.progress = progress;
      }
      if (run.text) {
        const body = document.createElement("div");
        renderAssistant(body, responseEntry(event, run));
        section.append(body);
        parts.body = body;
      }
      for (const conflict of run.conflicts || []) {
        const alternative = JSON.parse(conflict);
        const notice = document.createElement("p");
        notice.textContent = t("output.conflict") + " · " + status({ status: alternative.status });
        section.append(notice);
        const body = document.createElement("div");
        renderAssistant(body, { type: "assistant", text: alternative.text, phase: "final", streaming: true });
        section.append(body);
      }
      // Pending questions always remain visible with their exact original wording and controls.
      if (multiple || section.childNodes.length) content.append(section);
    }
  }

  function progressEntry(run) {
    return { type: "assistant", runId: run.runId, text: run.commentary, phase: "commentary", streaming: true };
  }

  function responseEntry(event, run) {
    const response = { type: "assistant", id: event.id, outputParentId: event.id, runId: run.runId,
      text: run.text, localization: run.localization, phase: "final", streaming: !run.final || Boolean(run.conflicts?.length) };
    Object.defineProperty(response, "choiceAnswer", { get: () => run.choiceAnswer, set: value => { run.choiceAnswer = value; } });
    return response;
  }

  /**
   * Redraws only the part of a drawn output that a streamed delta changed, in the content render() drew: the same
   * result as drawing the output again. False when the delta changes the output's shape (its first text, for example).
   */
  function renderAppended(content, event, runId, field) {
    const run = event.presentation.runs.find(value => value.runId === runId);
    const parts = drawnParts.get(content)?.get(runId);
    if (!run || run.final || run.conflicts?.length || !parts) return false;
    if (field === "text" && parts.body && run.text) { renderAssistant(parts.body, responseEntry(event, run)); return true; }
    if (field === "commentary" && parts.progress && run.commentary) { renderAssistant(parts.progress, progressEntry(run)); return true; }
    return false;
  }

  function visible(event) {
    // Keep every source and decision in state/control-center records; the chat shows only delivered answers.
    // Pending artifacts must be mounted so the page can decode and acknowledge them.
    return !event.presentation || event.presentation.runs.some(run => run.text || run.commentary || run.images?.length || run.conflicts?.length || (run.status !== "running" && run.status !== "completed"));
  }

  return { receive, append, renderAppended, render, renderImages, receiveRoute, renderFlow, renderAssignment, flowKey, scanOutputs, anchorMessage, visible, sessionFor,
    groupRelatedTimeline, threadInfo };
};
