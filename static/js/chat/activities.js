globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.activities = function (host) {
  "use strict";

  const {
    state, t, uiLocale, vscode, chatTerminal, taskModeNames, chatAgents
  } = host;

  // Approval is a typed reply; the one-click "Proceed as proposed" button was removed (Human decision 2026-11-08: it showed
  // only the question sentence and duplicated typing a reply). Irreversible operations are still listed as a warning.
  function renderDecisionActions(content) {
    const irreversible = state.pendingDecisionApproval ? state.pendingDecisionApproval.irreversible : [];
    if (!irreversible.length) return;
    const notice = document.createElement("div");
    notice.className = "decision-irreversible";
    notice.setAttribute("role", "note");
    const description = document.createElement("p");
    description.textContent = t("ui.this.proposal.includes.irreversible.operations.reply.directly.naming.the.operations.to.approve");
    const list = document.createElement("ul");
    for (const operation of irreversible) {
      const item = document.createElement("li");
      const code = document.createElement("code");
      code.textContent = operation;
      item.append(code);
      list.append(item);
    }
    notice.append(description, list);
    content.append(notice);
  }

  function renderCommandError(container, outcome) {
    if (!outcome.detail) return;
    const detail = document.createElement("div");
    detail.className = "command-error-summary";
    detail.textContent = outcome.detail;
    container.append(detail);
  }

  // Parse display text without inserting provider content as HTML. Originals stay in details.
  function managedPlainText(value) {
    const text = typeof value === "string" ? value : "";
    const flatten = tokens => tokens.map(token => token.children ? flatten(token.children) :
      ["text", "code_inline", "code_block", "fence"].includes(token.type) ? token.content :
      ["softbreak", "hardbreak"].includes(token.type) || token.block ? " " : "").join("");
    return (host.chatMarkdown.markdown ? flatten(host.chatMarkdown.markdown.parse(text, {})) : text).replace(/\s+/g, " ").trim();
  }

  function managedExcerpt(text, length) {
    const chars = Array.from(managedPlainText(text));
    return chars.length > length ? chars.slice(0, length).join("").trimEnd() + "…" : chars.join("");
  }

  function renderManagedAgent(container, managed, events, view) {
    container.classList.add("managed-agent-card");
    const child = state.childAgents.find(function (agent) { return agent.agentId === managed.agentId; });
    const pendingRequest = ["submit", "send", "start", "resume"].includes(managed.action) && !managed.runId;
    view = view || globalThis.agentFactoryExecutionReferences.managedView(managed, state.childAgents, state.workflows);
    const role = managed.role || child?.role;
    const last = events[events.length - 1];
    const outcome = globalThis.agentFactoryExecutionReferences.commandOutcome(last);
    const status = pendingRequest && outcome.status === "failed" ? "failed" : view.status;
    const failed = ["failed", "runtime-error"].includes(status);
    container.dataset.status = status;
    const heading = document.createElement("div");
    heading.className = "managed-agent-heading";
    const label = document.createElement("strong");
    const fullTitle = view.title || (view.taskMode === "plan" ? t("ui.plan.work.agent") : managed.kind === "loop" ? taskModeNames()[view.taskMode] || t("ui.work.verification") : role === "verification" ? t("ui.verification.agent") : role === "work" ? t("ui.work.agent") : t("ui.agent"));
    label.textContent = managedExcerpt(fullTitle, 48);
    label.title = fullTitle;
    const badge = document.createElement("span");
    badge.className = "managed-agent-status";
    badge.textContent = status === "active" ? t("ui.in.progress") : status === "runtime-error" ? t("ui.runtime.error") : chatAgents.childAgentStatusLabel(status);
    if (["work", "plan-work"].includes(view.taskMode) && status === "completed" && !view.details?.tasks?.length) badge.textContent += t("ui.no.separate.verification.requested");
    heading.append(label, badge);
    const identity = document.createElement("div");
    identity.className = "managed-agent-identity";
    identity.textContent = managed.agentId + (managed.runId ? " · " + managed.runId : "");
    const progress = document.createElement("span");
    progress.className = "managed-agent-progress";
    const actions = { submit: t("ui.submit.run"), start: t("ui.start.work"), send: t("ui.send.follow.up"), status: t("ui.check.status"), result: t("ui.get.result"), updates: t("ui.get.updates"), cancel: t("ui.cancel"), resume: t("ui.resume"), reconcile: t("ui.reconcile.work"), "recover-receipt": t("ui.recover.run"), skip: t("ui.skip.verification") };
    progress.textContent = (actions[managed.action] || t("ui.check.run")) + (outcome.status === "failed" ? t("ui.failed") : outcome.status === "running" ? t("ui.in.progress.3d921e") : pendingRequest ? t("ui.acceptance.unconfirmed") : t("ui.processed"));
    if (["submit", "send", "start", "resume"].includes(managed.action)) {
      progress.textContent = outcome.status === "failed" ? t("activity.request.failed") :
        outcome.status === "running" ? t("activity.request.pending") :
        managed.runId && (view.confirmed || ["accepted", "queued", "starting", "running", "active", "completed", "failed", "cancelled", "needs-human-decision"].includes(managed.observedStatus)) ? t("activity.request.accepted") : t("activity.request.unconfirmed");
    }
    container.append(heading);
    renderManagedInformation(container, { ...view, status });
    const controls = document.createElement("div");
    controls.className = "managed-agent-actions";
    if (child && state.role === "main") {
      const open = document.createElement("button");
      open.type = "button";
      open.className = "managed-agent-open setting-button";
      open.textContent = t("ui.open.chat");
      open.addEventListener("click", function () {
        if (state.childAgents.some(function (agent) { return agent.agentId === managed.agentId; })) vscode.postMessage({ type: "agent.open", agentId: managed.agentId });
      });
      controls.append(open);
    }
    const logs = document.createElement("button");
    logs.type = "button"; logs.className = "managed-agent-open af-button";
    if (failed) logs.classList.add("af-button--primary");
    logs.textContent = t(failed ? "card.inspectFailure" : "logs.open");
    logs.disabled = !(view.details?.current?.runId || managed.kind !== "loop" && managed.runId || view.details?.workflowId);
    logs.addEventListener("click", () => {
      const current = view.details?.current;
      if (current?.agentId && current?.runId) vscode.postMessage({ type: "control.logs.open", agentId: current.agentId, runId: current.runId });
      else if (managed.kind !== "loop" && managed.runId) vscode.postMessage({ type: "control.logs.open", agentId: managed.agentId, runId: managed.runId });
      else if (view.details?.workflowId) vscode.postMessage({ type: "control.logs.open", workflowId: view.details.workflowId });
    });
    if (failed) controls.prepend(logs);
    else controls.append(logs);
    container.insertBefore(controls, container.querySelector(".managed-agent-evidence"));
    const details = document.createElement("details");
    details.className = "managed-agent-details";
    details.dataset.disclosureKey = "managed-commands";
    const summary = document.createElement("summary");
    const disclosure = document.createElement("span");
    disclosure.className = "managed-agent-disclosure";
    disclosure.textContent = t("ui.command.and.run.history") + events.length;
    summary.append(disclosure);
    details.append(summary, progress, identity);
    renderCommandError(details, outcome);
    for (const event of events) {
      const raw = document.createElement("div");
      chatTerminal.renderTerminalCommand(raw, event.text, event.phase, event.title);
      chatTerminal.renderCommandOutput(raw, event.output, Boolean(event.title));
      raw.querySelectorAll("details").forEach(function (item, index) {
        item.dataset.disclosureKey = event.id + ":" + index;
      });
      details.append(raw);
    }
    container.append(details);
  }

  function renderManagedInformation(container, view) {
    const info = view.details || {}, current = info.current;
    const tasks = info.tasks || [];
    const selected = (current?.runId && tasks.find(task => task.work?.runId === current.runId || task.verification?.runId === current.runId)) || (tasks.length === 1 ? tasks[0] : undefined);
    const element = (tag, text, className) => {
      const node = document.createElement(tag);
      if (text !== undefined) node.textContent = text;
      if (className) node.className = className;
      return node;
    };
    const row = (list, key, value) => {
      const field = element("div", undefined, "managed-agent-field");
      field.append(element("dt", t(key)), element("dd", value || t("card.unrecorded")));
      list.append(field);
      return field.lastElementChild;
    };
    const statusLabel = status => status ? chatAgents.childAgentStatusLabel(status) : t("card.unrecorded");
    const performer = run => [run?.workProfile ? t("ui.role." + run.workProfile) : run?.role ? t("ui.role." + run.role) : "",
      run?.provider, run?.model].filter(Boolean).join(" · ");
    const verificationLabel = task => {
      const verification = task?.verification?.card?.verification;
      if (verification && task.work?.runId && verification.verifiedWorkRunId === task.work.runId) {
        return t("maestro.verification" + (verification.decision === "pass" ? "Pass" : "Fail"));
      }
      return info.humanSkip && task?.verification?.status !== "completed" ? t("card.skipped") :
        ["work", "plan-work", "plan"].includes(view.taskMode) ? t("card.notRequested") : t("card.verificationUnknown");
    };
    const evidence = current?.card;
    const failed = ["failed", "runtime-error"].includes(view.status);
    const reason = evidence?.error || info.reason;
    const summary = element("dl", undefined, "managed-agent-facts");
    if (failed) {
      const failure = row(summary, "card.failure", !reason ? t("card.failureUnknown") :
        reason === "managed child did not complete" ? t("card.childIncomplete") : managedExcerpt(reason, 180));
      failure.classList.add("managed-agent-failure");
    }
    row(summary, "card.performer", performer(current));
    if (selected) {
      row(summary, "card.verification", verificationLabel(selected));
    }
    const checksReceipt = selected?.work?.card?.receipt || (!selected ? evidence?.receipt : undefined);
    row(summary, "card.checks", checksReceipt?.checksRun === true ? t("maestro.checksPerformed") :
      checksReceipt?.checksRun === false ? t("maestro.checksNotRun") : t("card.unrecorded"));
    const date = value => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(uiLocale()) : undefined;
    const phaseKey = "card.phase." + info.phase;
    if (info.phase && t(phaseKey) !== phaseKey) row(summary, "card.stage", t(phaseKey));
    if (date(current?.runUpdatedAt || current?.updatedAt)) row(summary, "card.updated", date(current.runUpdatedAt || current.updatedAt));
    const integrationKey = "flow.integration." + info.completion?.integration;
    if (info.completion?.integration && t(integrationKey) !== integrationKey) row(summary, "card.integration", t(integrationKey));
    if (info.completion?.cleanupPending === true) row(summary, "card.remaining", t("card.cleanupPending"));
    if (["active", "running", "verifying", "needs-human-decision"].includes(view.status) && (current?.activity || current?.progressKey)) {
      row(summary, "card.activity", managedExcerpt(current.activity || t(current.progressKey), 180));
    }
    const start = Date.parse(current?.startedAt), finish = Date.parse(current?.finishedAt);
    const running = ["running", "verifying", "cancelling"].includes(current?.status) && ["active", "running", "verifying", "cancelling"].includes(view.status);
    if (Number.isFinite(start) && (running || Number.isFinite(finish) && finish >= start)) {
      const time = row(summary, "card.elapsed", "");
      time.classList.add("task-flow-progress", "managed-agent-duration");
      time.dataset.durationStart = String(start);
      if (!running) time.dataset.durationEnd = String(finish);
      host.chatTaskFlow.updateTaskDuration(time);
      if (running) host.chatTaskFlow.startTaskDurationTimer();
    }
    if (evidence?.result && !failed) {
      const result = row(summary, "card.result", managedExcerpt(evidence.result.summary, 180) || t("card.result." + evidence.result.availability));
      result.classList.add("managed-agent-excerpt"); result.title = managedPlainText(evidence.result.summary) || result.textContent;
    }
    if (!failed && (evidence?.error || info.reason && view.status !== "completed")) row(summary, "card.reason", managedPlainText(reason));
    if (Array.isArray(evidence?.receipt?.changedPaths)) row(summary, "card.files", evidence.receipt.changedPaths.length
      ? t("card.filesCount", evidence.receipt.changedPaths.length) : t("card.noFiles"));
    if (typeof info.question === "string") row(summary, "card.question", info.question);
    container.append(summary);
    const detail = element("details", undefined, "managed-agent-evidence");
    detail.dataset.disclosureKey = "managed-evidence";
    detail.append(element("summary", t("card.evidence")));
    const markdownRow = (list, key, value) => {
      const cell = row(list, key, "");
      if (value) host.chatMarkdown.renderAssistantMarkdown(cell, value);
      return cell;
    };
    const metadata = element("dl", undefined, "managed-agent-facts");
    if (view.title) markdownRow(metadata, "card.title", view.title);
    if (reason && (failed || evidence?.error)) row(metadata, "card.reason", reason);

    if (current?.activity || current?.progressKey) markdownRow(metadata, "card.activity", current.activity || t(current.progressKey));
    if (date(current?.startedAt)) row(metadata, "card.started", date(current.startedAt));

    if (!tasks.length && evidence?.result) markdownRow(metadata, "card.result", evidence.result.summary || t("card.result." + evidence.result.availability));
    if (!tasks.length && evidence?.receipt?.changedPaths?.length) row(metadata, "card.files", evidence.receipt.changedPaths.join("\n"));
    detail.append(metadata);
    // The work request and work report are documents of the conductor–performer exchange: an opened task shows each as a
    // card of its own (Human request 2026-10-18, message 6c7de5cf); the card never folds inside this one fold.
    const documents = globalThis.AgentFactoryWorkDocuments;
    const render = markdown => { const body = element("div", undefined, "work-doc-markdown"); host.chatMarkdown.renderAssistantMarkdown(body, markdown); return body; };
    const documentCards = task => {
      const work = task.work;
      const open = target => info.workflowId && task.id ? () => vscode.postMessage({ type: "project.task.open", workflowId: info.workflowId, taskId: task.id,
        target, ...(work?.agentId ? { agentId: work.agentId, runId: work.runId } : {}) }) : undefined;
      const cards = element("div", undefined, "work-doc-cards");
      cards.append(documents.card({ kind: "request", meta: [work ? performer(work) : ""], onOpen: work ? open("request") : undefined,
        body: documents.requestBody(task.description, render) }));
      const result = work?.card?.result, receipt = work?.card?.receipt;
      if (result || receipt || ["completed", "failed", "cancelled", "needs-human-decision"].includes(work?.status)) {
        const body = [];
        if (result?.summary) body.push(render(result.summary));
        else if (result) body.push(element("p", t("card.result." + result.availability)));
        const checks = receipt ? [receipt.checksRun === true ? t("maestro.checksPerformed") : receipt.checksRun === false ? t("maestro.checksNotRun") : "", receipt.checks].filter(Boolean).join(" · ") : "";
        body.push(documents.facts([[t("card.checks"), checks], [t("card.files"), receipt?.changedPaths?.length ? receipt.changedPaths.join("\n") : receipt ? t("card.noFiles") : ""]]));
        cards.append(documents.card({ kind: "report", status: statusLabel(work?.status), meta: [performer(work)],
          onOpen: result?.availability === "recorded" ? open("result") : undefined, body }));
      }
      return cards;
    };
    for (const task of tasks) {
      const section = element("section", undefined, "managed-agent-task");
      section.append(element("h4", managedPlainText(task.title)));
      // The task's request and report read as cards; its status, verification and links follow them.
      const shown = Boolean(documents && task.description);
      if (shown) section.append(documentCards(task));
      const facts = element("dl", undefined, "managed-agent-facts");
      if (!shown) markdownRow(facts, "card.goal", task.description);
      markdownRow(facts, "card.criteria", task.criteria);
      row(facts, "card.work", statusLabel(task.work?.status));
      const verification = task.verification?.card?.verification;
      const verified = verification && task.work?.runId && verification.verifiedWorkRunId === task.work.runId;
      row(facts, "card.verification", verificationLabel(task));
      if (task.verification) row(facts, "card.verifier", performer(task.verification) + " · " + statusLabel(task.verification.status));
      for (const run of [task.work, task.verification].filter(Boolean)) {
        if (run.card?.result && !(shown && run === task.work)) markdownRow(facts, run.role === "work" ? "card.result" : "card.verifierResult",
          run.card.result.summary || t("card.result." + run.card.result.availability));
      }
      const receipt = task.work?.card?.receipt;
      if (receipt && !shown) row(facts, "card.checks", [receipt.checksRun === true ? t("maestro.checksPerformed") : receipt.checksRun === false ? t("maestro.checksNotRun") : "", receipt.checks].filter(Boolean).join(" · "));
      if (receipt?.changedPaths?.length && !shown) row(facts, "card.files", receipt.changedPaths.join("\n"));
      if (verified) for (const finding of verification.findings || []) row(facts, "maestro.finding", [finding.path, finding.problem, finding.evidence, finding.correction].filter(Boolean).join("\n"));
      section.append(facts);
      const actions = element("div", undefined, "managed-agent-links");
      const action = (label, send) => {
        const button = element("button", label, "setting-button"); button.type = "button";
        button.addEventListener("click", send); actions.append(button);
      };
      for (const run of [task.work, task.verification].filter(Boolean)) {
        const role = t("ui.role." + run.role);
        action(role + " · " + t("ui.open.chat"), () => vscode.postMessage({ type: "agent.open", agentId: run.agentId, runId: run.runId }));
        // The work run's documents open from their cards.
        if (info.workflowId && task.id && !(shown && run === task.work)) {
          for (const target of ["request", "result"]) {
            if (target === "result" && run.card?.result?.availability !== "recorded") continue;
            action(role + " · " + t("card." + target), () => vscode.postMessage({ type: "project.task.open", workflowId: info.workflowId, taskId: task.id, target, agentId: run.agentId, runId: run.runId }));
          }
        }
      }
      if (info.workflowId && task.id) action(t("card.records"), () => vscode.postMessage({ type: "project.task.open", workflowId: info.workflowId, taskId: task.id, target: "records" }));
      section.append(actions); detail.append(section);
    }
    // No runtime field certifies a separate conductor assessment; do not manufacture one.
    const verdict = element("dl", undefined, "managed-agent-facts");
    row(verdict, "card.conductor", t("card.unrecorded"));
    detail.append(verdict); container.append(detail);
  }

  // A helper (보조자) the owner started is one folded line in the owner's conversation, like the reasoning line: its name
  // (A04-1 · 탐색), what it works on, its state, what it does now and how long. Opening the line shows its result, or its
  // progress while it works, with its request and log as links; nothing folds again inside (Human 2026-11-10, proposal
  // "보조자 호출 표시"). Its progress never streams into the conversation; only this line changes.
  const HELPER_ICON = "M8 2.5a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5z M3.5 13.5c0-2.5 2-4 4.5-4s4.5 1.5 4.5 4";
  function helperPhase(status) {
    if (["failed", "runtime-error"].includes(status)) return "failed";
    if (["completed", "cancelled", "skipped"].includes(status)) return "completed";
    return "started";
  }
  function renderHelper(container, managed, view, identity) {
    const info = view.details || {}, current = info.current, task = info.tasks?.[0];
    const status = view.status, phase = helperPhase(status), attention = status === "needs-human-decision";
    container.classList.add("act-list", "helper-list");
    container.setAttribute("role", "list");
    const element = (tag, text, className) => {
      const node = document.createElement(tag);
      if (text !== undefined) node.textContent = text;
      if (className) node.className = className;
      return node;
    };
    const wrap = element("div", undefined, "act-row-wrap helper-row");
    wrap.setAttribute("role", "listitem");
    Object.assign(wrap.dataset, { kind: "helper", phase, rowKey: "helper:" + (managed.runId || managed.agentId), helperAgent: managed.agentId, status });
    const button = element("button", undefined, "act-row");
    button.type = "button";
    button.setAttribute("aria-expanded", "false");
    const running = phase === "started" && !attention;
    const mark = element("span", attention ? "?" : phase === "failed" ? "!" : "", "act-mark");
    mark.setAttribute("aria-hidden", "true");
    if (running) mark.classList.add("is-running");
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS(icon.namespaceURI, "path");
    icon.setAttribute("class", "act-icon"); icon.setAttribute("viewBox", "0 0 16 16"); icon.setAttribute("aria-hidden", "true");
    path.setAttribute("d", HELPER_ICON); path.setAttribute("fill", "none"); path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "1.2");
    icon.append(path);
    const name = [identity.name, identity.kind].filter(Boolean).join(" · ");
    const title = view.title || task?.title || "";
    const target = element("span", undefined, "act-target");
    target.append(element("span", managedExcerpt(title, 80), "act-target-tail"));
    const label = status === "active" ? t("ui.in.progress") : status === "runtime-error" ? t("ui.runtime.error") : chatAgents.childAgentStatusLabel(status);
    const meta = element("span", undefined, "act-meta");
    meta.append(label);
    const activity = running && (current?.activity || current?.progressKey) ? managedExcerpt(current.activity || t(current.progressKey), 60) : "";
    if (activity) meta.append(" · " + t("helper.now", activity));
    const start = Date.parse(current?.startedAt), finish = Date.parse(current?.finishedAt);
    if (Number.isFinite(start) && (running || Number.isFinite(finish) && finish >= start)) {
      const time = element("span", "", "task-flow-progress helper-elapsed");
      time.dataset.durationStart = String(start);
      if (!running) time.dataset.durationEnd = String(finish);
      host.chatTaskFlow.updateTaskDuration(time);
      meta.append(" · ", time);
      if (running) host.chatTaskFlow.startTaskDurationTimer();
    }
    button.append(mark, icon, element("span", name, "act-verb"), target, meta);
    button.setAttribute("aria-label", [name, title, label, activity].filter(Boolean).join(", "));
    button.title = [name + (title ? " · " + title : ""), [label, activity].filter(Boolean).join(" · "), [current?.provider, current?.model].filter(Boolean).join(" · "), managed.agentId].filter(Boolean).join("\n");
    wrap.append(button);
    // A question or failure stays readable while the line is folded: it must not hide behind the fold.
    const reason = info.reason || current?.card?.error;
    const notice = attention ? info.question : phase === "failed" ? (!reason ? t("card.failureUnknown") : reason === "managed child did not complete" ? t("card.childIncomplete") : reason) : "";
    if (notice) wrap.append(element("span", managedExcerpt(notice, 160), "act-error" + (attention ? " helper-question" : "")));
    const detail = element("div", undefined, "act-detail helper-detail");
    detail.hidden = true;
    const result = current?.card?.result;
    const body = element("div", undefined, "helper-result");
    if (result?.summary) host.chatMarkdown.renderAssistantMarkdown(body, result.summary);
    else if (attention && info.question) host.chatMarkdown.renderAssistantMarkdown(body, info.question);
    else if (running) body.textContent = current?.activity || (current?.progressKey ? t(current.progressKey) : t("helper.working"));
    else if (result) body.textContent = t("card.result." + result.availability);
    else body.textContent = notice || label;
    detail.append(body);
    const links = element("div", undefined, "helper-links");
    const link = (text, send) => { const item = element("button", text, "helper-link"); item.type = "button"; item.addEventListener("click", send); links.append(item); };
    const work = task?.work;
    if (info.workflowId && task?.id && work?.agentId && work.runId) {
      link(t("helper.request"), () => vscode.postMessage({ type: "project.task.open", workflowId: info.workflowId, taskId: task.id, target: "request", agentId: work.agentId, runId: work.runId }));
    }
    if (current?.agentId && current?.runId) link(t("logs.open"), () => vscode.postMessage({ type: "control.logs.open", agentId: current.agentId, runId: current.runId }));
    if (links.childElementCount) detail.append(links);
    wrap.append(detail);
    button.addEventListener("click", () => {
      const open = button.getAttribute("aria-expanded") !== "true";
      detail.hidden = !open; button.setAttribute("aria-expanded", String(open));
    });
    container.append(wrap);
  }

  return {
    renderDecisionActions, renderManagedAgent, renderHelper,
    renderCommandError
  };
};
