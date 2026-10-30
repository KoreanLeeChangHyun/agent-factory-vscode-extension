globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.outputPresenter = function (host) {
  "use strict";
  const { state, t, renderAssistant } = host;
  state.messageRoutes = state.messageRoutes || {};
  for (const [id, route] of Object.entries(state.messageRoutes)) {
    state.messageRoutes[id] = { ...route, restored: true, ...(["waiting", "running"].includes(route.status) ? { status: "unknown" } : {}) };
  }
  const sourceKey = runs => JSON.stringify(runs.map(run => [run.agentId, run.runId, run.request, run.status, run.final, run.final ? run.text : "", run.conflicts]));
  // A cached running label is not a fresh runtime observation after a webview restart.
  for (const item of state.timeline) {
    if (item.presentation) {
      item.presentation.runs = item.presentation.runs.map(run => run.final ? run : { ...run, status: "unknown" });
      item.presentation.runs = item.presentation.runs.map(run => run.images?.length
        ? { ...run, imageDelivery: "pending", images: run.images.map(image => ({ ...image, delivery: "pending" })) } : run);
      if (item.presentation.runs.some(run => run.images?.length)) item.presentation.delivery = "pending";
      if (item.presentation.synthesis && (item.presentation.synthesis.status === "pending" || item.presentation.synthesis.sourceKey !== sourceKey(item.presentation.runs))) {
        item.presentation.synthesis = { status: "failed", sourceKey: sourceKey(item.presentation.runs) };
        item.presentation.editor = { ...item.presentation.editor, status: "unknown" };
      }
    }
  }

  function receiveRoute(route) {
    if (!route || typeof route.messageId !== "string" || typeof route.producer !== "string" || !Number.isInteger(route.revision)) return false;
    const old = state.messageRoutes[route.messageId];
    if (old?.producer === route.producer && (old.revision > route.revision || (old.revision === route.revision && !old.restored))) return false;
    state.messageRoutes = { ...state.messageRoutes, [route.messageId]: { ...route } };
    return true;
  }

  function flowFor(id, runId) {
    const route = state.messageRoutes[id];
    const output = state.timeline.find(item => item.presentation?.runs.some(run => run.messageIds?.includes(id) || (runId && run.runId === runId)))?.presentation;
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
    if (event.submission?.taskMode === "direct") return undefined;
    const route = state.messageRoutes[event.id];
    if (route?.agentId && ["completed", "skipped"].includes(route.status)) return route.agentId;
    return flowFor(event.id, event.submission?.runId)?.run?.agentId;
  }

  function renderAssignment(content, id) {
    const route = state.messageRoutes[id];
    if (!route?.agentId || !["completed", "skipped"].includes(route.status)) return;
    const mark = document.createElement("div");
    mark.className = "message-assignment";
    mark.textContent = t("messageFlow.assigned") + " · " + sessionLabel(route.agentId);
    mark.title = route.agentId;
    content.append(mark);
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
      : ["failed", "cancelled"].includes(route?.status) ? "not-started" : route?.sessionStatus || (rejected || route?.restored || route?.status === "unknown" ? "unknown" : "waiting");
    const editor = output?.editor;
    // Old snapshots have no editor evidence. Never infer a model call from formatted prose.
    const editState = editor?.status || (output || sessionState === "unknown" ? "unknown" : sessionState === "not-started" ? "not-started" : "waiting");
    const shown = output?.synthesis?.status === "ready" ? "combined" : run?.text ? run.final ? "original" : "streaming"
      : sessionState === "not-started" ? "not-started" : sessionState === "unknown" ? "unknown" : "waiting";
    const stages = [["router", route?.status || "unknown"], ["session", sessionState], ["editor", editState], ["output", shown]];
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
    fact("editorModel", editor?.model || t("messageFlow.unrecorded"));
    fact("editorReason", editor?.reason ? t("messageFlow.reason." + editor.reason) : undefined);
    fact("observed", route?.observedAt);
    fact("sessionError", !run || run.status === "unknown" ? route?.sessionError : undefined);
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
    const snapshot = { ...output, runs: [...output.runs.map(run => runs.get(run.runId)),
      ...[...runs.values()].filter(run => !ids.has(run.runId))] };
    const delivered = previous.find(item => item.presentation.delivery === "ready")?.presentation;
    if (delivered && !snapshot.runs.some(run => run.images?.length && run.imageDelivery !== "displayed")) {
      snapshot.delivery = "ready";
      // A restarted producer first replays source observations; it cannot retract an already delivered answer.
      if (!snapshot.synthesis && delivered.synthesis?.status === "ready" && delivered.synthesis.sourceKey === sourceKey(snapshot.runs)) {
        snapshot.synthesis = delivered.synthesis;
      }
    }
    if (snapshot.synthesis && snapshot.synthesis.sourceKey !== sourceKey(snapshot.runs)) {
      snapshot.synthesis = undefined;
      snapshot.editor = { ...snapshot.editor, status: "unknown" };
    }
    // Keep one stable output block while the other sessions finish. Preserve source answers in the snapshot.
    const item = previous[0] || { type: "assistant", id: output.id, phase: "final" };
    item.id = output.id;
    item.presentation = snapshot;
    item.text = snapshot.synthesis?.status === "ready" ? snapshot.synthesis.text : snapshot.runs.map(run => run.text).filter(Boolean).join("\n\n");
    item.runId = snapshot.runs.length === 1 ? snapshot.runs[0].runId : undefined;
    item.streaming = false; // each run carries its own partial/final state; persist partial evidence too
    const represented = new Map(snapshot.runs.map(run => [run.runId, run]));
    state.timeline = state.timeline.filter(entry => entry === item ||
      (!previous.includes(entry) && !(entry.type === "assistant" && entry.runId && represented.has(entry.runId) &&
        entry.phase !== "commentary" && (entry.streaming || represented.get(entry.runId).final))));
    state.timeline = anchored(state.timeline, item);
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
    return t("maestro.recordedState." + (["running", "failed", "cancelled", "unknown"].includes(run.status) ? run.status : "unknown"));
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
    const synthesis = event.presentation.synthesis;
    const synthesized = synthesis?.status === "ready" && synthesis.sourceKey === sourceKey(runs);
    if (multiple) {
      const summary = document.createElement("p");
      summary.className = "output-summary";
      summary.setAttribute("role", "status");
      const pending = runs.filter(run => !run.final).length;
      const decisions = runs.filter(run => run.status === "needs-human-decision").length;
      summary.textContent = t("output.summary", runs.filter(run => run.status === "completed" && (!run.imageDelivery || run.imageDelivery === "displayed")).length, pending, decisions);
      content.append(summary);
    }
    if (synthesized) {
      const answer = document.createElement("div");
      answer.className = "output-synthesis";
      // Synthesized prose cannot create controls or acquire any source run's approval identity.
      renderAssistant(answer, { type: "assistant", text: synthesis.text, phase: "final", streaming: true });
      content.append(answer);
      // The summary's own sentences are not proposals; its source answers' numbered proposals are linked here.
      host.renderSourceProposals?.(content, runs);
    } else if (synthesis) {
      const notice = document.createElement("p");
      notice.className = "output-summary";
      notice.setAttribute("role", "status");
      notice.textContent = t(synthesis.status === "failed" ? "output.synthesisFailed" : "output.synthesizing");
      content.append(notice);
    }
    let originals = content;
    if (synthesized) {
      const details = document.createElement("details");
      details.className = "output-sources";
      const label = document.createElement("summary");
      label.textContent = t("output.sources");
      details.append(label);
      content.append(details);
      originals = details;
    }
    const seen = new Map();
    for (const [index, run] of runs.entries()) {
      const section = document.createElement("section");
      section.className = "output-response";
      section.dataset.runId = run.runId;
      // Generated artifacts remain visible even when an editor collapses source prose.
      if (run.images?.length) renderImages(synthesized ? content : section, run);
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
      const duplicate = run.final && run.status === "completed" && run.text && seen.get(run.text);
      if (!run.final && run.commentary) {
        const progress = document.createElement("div");
        progress.className = "output-progress";
        renderAssistant(progress, { type: "assistant", runId: run.runId, text: run.commentary, phase: "commentary", streaming: true });
        section.append(progress);
      }
      if (duplicate) {
        const same = document.createElement("p");
        same.textContent = t("output.sameResult", duplicate);
        section.append(same);
      } else if (run.text) {
        const body = document.createElement("div");
        const response = { type: "assistant", id: event.id, outputParentId: event.id, runId: run.runId,
          text: run.text, localization: run.localization, phase: "final", streaming: !run.final || Boolean(run.conflicts?.length) };
        Object.defineProperty(response, "choiceAnswer", { get: () => run.choiceAnswer, set: value => { run.choiceAnswer = value; } });
        renderAssistant(body, response);
        section.append(body);
        if (run.final && run.status === "completed") seen.set(run.text, index + 1);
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
      if (multiple || section.childNodes.length) (run.status === "needs-human-decision" || run.conflicts?.length || !run.final ? content : originals).append(section);
    }
  }

  function visible(event) {
    // Keep every source and decision in state/control-center records; the chat shows only delivered answers.
    // Pending artifacts must be mounted so the page can decode and acknowledge them.
    return event.presentation?.delivery !== "pending" || event.presentation.runs.some(run => run.images?.length);
  }

  return { receive, render, renderImages, receiveRoute, renderFlow, renderAssignment, flowKey, anchorMessage, visible, sessionFor };
};
