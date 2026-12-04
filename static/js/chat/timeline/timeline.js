// The chat timeline (refactoring unit E4, moved from chat.js): rendering the conversation. Its entries (notices, the
// timeline index, previews, activity rows) are entries.js, made here. chat.js reaches both through its instance
// (`chatTimeline`); the reader's scroll position, the jump target and selection state stay in chat.js and are read here
// through `host`.
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.timeline = function (host) {
  "use strict";

  // Made before chat.js's `state`: what exists then is read now, the rest once chat.js has made it (`connect`).
  const { vscode, persist, uiLocale, t, localizedText, assistantDisplayText, chatSyntax, chatMarkdown, timeline, chatTerminal, chatActivityRows, emptyState, readerOwnsScroll, followingLatest, captureAnchor, keepAnchor, updateAutoScrollControl, renderRunStatus, updateSendButton, updateRunControls, updateModeControls, createModeIcon, createId } = host;
  let state, chatNavigation, chatStatusBar, chatTaskFlow, sizedMessages, messageSizes, chatAttachments, chatSecureInput, chatPendingQueue, chatActivities, chatInterview, chatSessionTabs, chatSessionMentions, chatUserShell, chatOutputPresenter, chatConductorUi, chatComposer;
  function connect() {
    ({ state, chatNavigation, chatStatusBar, chatTaskFlow, sizedMessages, messageSizes, chatAttachments, chatSecureInput, chatPendingQueue, chatActivities, chatInterview, chatSessionTabs, chatSessionMentions, chatUserShell, chatOutputPresenter, chatConductorUi, chatComposer } = host);
    entries.connect();
  }
  let timelineRenderFrame;
  const pendingPreviews = new Set();
  const messageRenderKeys = new WeakMap();
  const eventVersions = new WeakMap();
  const managedCommandCache = new WeakMap();
  let nextEventVersion = 0;
  const messageElements = new Map();
  const messageViewStates = new Map();

  // The entries (entries.js) render through this part's functions and share its message elements.
  const entries = globalThis.AgentFactoryChat.entries({
    vscode,
    persist,
    t,
    localizedText,
    assistantDisplayText,
    chatMarkdown,
    timeline,
    chatTerminal,
    followingLatest,
    readerOwnsScroll,
    updateAutoScrollControl,
    createModeIcon,
    createId,
    pendingPreviews,
    messageRenderKeys,
    messageElements,
    eventVersion,
    hasTranscriptSelection,
    scheduleTimelineRender,
    renderTimeline,
    get state() { return state; },
    get chatTaskFlow() { return chatTaskFlow; },
    get chatActivities() { return chatActivities; },
    get chatInterview() { return chatInterview; },
    get selectionRenderPending() { return host.selectionRenderPending; }, set selectionRenderPending(value) { host.selectionRenderPending = value; },
    get followLatest() { return host.followLatest; }, set followLatest(value) { host.followLatest = value; }
  });
  const { isDuplicateCancellation, collapseCancellationNotices, appendNotice, noticeGuide, indexedTimeline, insertForRun, liveAssistantPreview, schedulePreviewRender, renderAssistantContent, renderPreviewMarkdown, dropLivePreviews, activityDetails, upsertActivity, collapseAdjacentReads, cancelScheduledPreviews } = entries;

  function secureMessage(event) {
    return event.secureInput === true || state.secureMessageIds.includes(event.id);
  }
  function displayUserText(event) {
    return secureMessage(event) ? t("secureInput.masked") : chatUserShell.shellVisibleText(event.text);
  }
  function renderSecureInput() {
    chatSecureInput.renderReferences();
    // One key button: attach a secure key; its menu's "관리" opens the key window (Human 2026-11-13, message 466963ca).
  }
  function renderAll() {
    renderSecureInput();
    updateAutoScrollControl();
    chatPendingQueue.renderPendingQueue();
    renderTimeline();
    chatAttachments.renderAttachments();
    renderRunStatus();
    chatStatusBar.renderStatusBar();
    updateSendButton();
    updateRunControls();
    updateModeControls();
    chatConductorUi.render?.();
    chatNavigation.updateQuestionControl();
  }

  // Event fields are replaced at ingestion, including attachments and submission.
  // Keep shallow snapshots so large text/output strings are never serialized to compare them.
  function eventVersion(event) {
    const cached = eventVersions.get(event);
    const keys = Object.keys(event);
    if (cached && keys.length === Object.keys(cached.snapshot).length &&
        keys.every(key => event[key] === cached.snapshot[key])) return cached.version;
    const version = ++nextEventVersion;
    eventVersions.set(event, { snapshot: { ...event }, version });
    return version;
  }

  // A helper is named after the owner session that started it: A04-1 is A04's first helper (Human 2026-11-10, proposal
  // "보조자 호출 표시"). The owner and number come from the loop's own record; the host numbers them for every screen, and
  // every screen names them with one rule (shared/components/state-mark.js helperName; helper screens L5).
  function helperIdentity(managed, view) {
    const loop = (state.workflows || []).find(flow => flow.loopId === managed.runId && flow.workAgentId === managed.agentId);
    const owner = typeof loop?.parentAgentId === "string" ? loop.parentAgentId : undefined;
    const { name, kind, role } = globalThis.AgentFactoryComponents.helperName({
      number: owner ? state.helperNumbers?.[owner]?.[managed.agentId] : undefined,
      ownerNumber: owner ? chatSessionTabs.label?.(owner) : undefined,
      profile: loop?.workflow?.tasks?.[0]?.workProfile || view?.details?.current?.workProfile }, t);
    return { name, kind, role };
  }

  // A reopened conversation's history holds its messages without the commands that started helpers, while the helpers'
  // loops still name the run that started them (helper screens L8). An owner run with helpers and no command in the chat
  // gets one line for them, after its message (else before its first event), so the timeline shows them as the column
  // does. The line is the same object while the run needs it, so its message is not drawn again.
  const restoredStarts = new Map();
  function withRestoredHelperStarts(events, timeline) {
    const commanded = new Set(timeline.filter(event => event.type === "activity" && event.category === "command").map(event => /^run-[^:]+(?=:)/.exec(event.id || "")?.[0]));
    const owners = new Set((state.workflows || []).filter(flow => typeof flow.parentRunId === "string" && /^run-[^:]+$/.test(flow.parentRunId) &&
      typeof flow.workAgentId === "string" && typeof flow.loopId === "string").map(flow => flow.parentRunId).filter(runId => !commanded.has(runId)));
    for (const runId of restoredStarts.keys()) if (!owners.has(runId)) restoredStarts.delete(runId);
    if (!owners.size) return events;
    const result = [], placed = new Set();
    for (const event of events) {
      const runId = event.runId || event.submission?.runId;
      const owner = owners.has(runId) && !placed.has(runId);
      if (owner) placed.add(runId);
      if (!restoredStarts.has(runId) && owner) restoredStarts.set(runId, { type: "activity", id: runId + ":restored-helpers", runId, category: "command", phase: "completed", text: "", restoredHelpers: true });
      if (owner && event.type !== "user") result.push(restoredStarts.get(runId));
      result.push(event);
      if (owner && event.type === "user") result.push(restoredStarts.get(runId));
    }
    return result;
  }

  // Helpers an owner run started, found from the loops' own records (parentRunId) rather than the command text: an owner
  // may start several helpers in one shell command, with IDs built by the shell (observed 2026-11-10, A03 `for x in a b`).
  // Each loop goes to the command of that run whose text or output names its helper, else to the run's last loop.py start.
  function helperStarts(events, managedByEvent) {
    const byEvent = new Map(), shown = new Set();
    for (const group of new Set(managedByEvent.values())) if (group.managed.kind === "loop" && group.managed.runId) shown.add(group.managed.runId);
    const runOf = event => /^run-[^:]+(?=:)/.exec(event.id || "")?.[0];
    const commands = events.filter(event => event.type === "activity" && event.category === "command" && !managedByEvent.has(event.id) && runOf(event));
    if (!commands.length) return byEvent;
    const runs = new Set(commands.map(runOf));
    const loops = (state.workflows || []).filter(flow => runs.has(flow.parentRunId) && typeof flow.workAgentId === "string" && typeof flow.loopId === "string" && !shown.has(flow.loopId))
      .sort((a, b) => String(a.dispatchedAt || "").localeCompare(String(b.dispatchedAt || "")) || a.workAgentId.localeCompare(b.workAgentId));
    for (const flow of loops) {
      const own = commands.filter(event => runOf(event) === flow.parentRunId);
      const names = event => [event.text, event.output].some(text => typeof text === "string" && text.includes(flow.workAgentId));
      const event = own.find(names) || own.filter(event => /loop\.py[\s\S]*\bstart\b/.test(event.text || "") && !/--help\b/.test(event.text || "")).at(-1)
        || own.find(event => event.restoredHelpers === true);
      if (!event) continue;
      if (!byEvent.has(event.id)) byEvent.set(event.id, []);
      byEvent.get(event.id).push({ kind: "loop", agentId: flow.workAgentId, runId: flow.loopId, action: "start", observedStatus: flow.status,
        ...(typeof flow.workflow?.title === "string" ? { title: flow.workflow.title } : {}) });
    }
    return byEvent;
  }

  function managedActivities(events = state.timeline) {
    const groups = new Map(), byEvent = new Map();
    const roles = JSON.stringify(state.childAgents.map(agent => [agent.agentId, agent.role]));
    for (const event of events) {
      if (event.type !== "activity" || event.category !== "command") continue;
      let cached = managedCommandCache.get(event);
      if (!cached || cached.text !== event.text || cached.output !== event.output || cached.roles !== roles) {
        cached = { text: event.text, output: event.output, roles,
          managed: globalThis.agentFactoryExecutionReferences?.managedCommand(event.text, event.output, state.childAgents) };
        managedCommandCache.set(event, cached);
      }
      const managed = cached.managed;
      if (!managed) continue;
      const key = managed.kind + ":" + managed.agentId;
      let group = groups.get(key);
      if (!group || (group.managed.runId && managed.runId && group.managed.runId !== managed.runId) || ["submit", "send", "start", "resume"].includes(managed.action)) {
        group = { managed, events: [] };
        groups.set(key, group);
      } else {
        group.managed = { ...group.managed, ...managed, role: managed.role || group.managed.role, runId: managed.runId || group.managed.runId, observedStatus: managed.observedStatus || group.managed.observedStatus, title: managed.title || group.managed.title };
      }
      group.events.push(event);
      byEvent.set(event.id, group);
    }
    return byEvent;
  }

  function submissionFromExecution(execution) {
    if (!execution) return undefined;
    return { taskMode: execution.taskMode, businessMode: execution.businessMode, goal: execution.goal === true };
  }

  function renderSubmission(content, submission) {
    if (!submission || typeof submission !== "object") return;
    const actions = { work: t("ui.work"), plan: t("ui.plan"), verification: t("ui.verification"), "plan-work": t("ui.plan.work.f294a9"), "work-verification": t("ui.work.verification.6a0009"), "plan-work-verification": t("ui.plan.work.verification.d02a66") };
    const workflows = { contract: t("ui.contract"), interview: t("ui.interview"), planning: t("ui.planning"), design: t("ui.design"), migration: t("ui.migration"), lessons: t("ui.lessons"), pipeline: t("ui.pipeline") };
    const labels = [Object.hasOwn(workflows, submission.businessMode) ? workflows[submission.businessMode] : undefined, Object.hasOwn(actions, submission.taskMode) ? actions[submission.taskMode] : undefined, submission.goal === true ? t("ui.goal") : undefined].filter(Boolean);
    if (submission.backgroundContinuation === true) labels.unshift(t("ui.background.continuation.label"));
    if (labels.length) {
      const metadata = document.createElement("div");
      metadata.className = "message-submission";
      metadata.setAttribute("aria-label", t("ui.submission.method"));
      for (const label of labels) {
        const badge = document.createElement("span");
        badge.textContent = label;
        metadata.append(badge);
      }
      content.prepend(metadata);
    }
    // Captured guidance remains in submission records; conversation displays Human text only.
  }

  // The conversation's one time pattern (activity-model.js timeStamp, Orca chat match): the Human's messages, final answers
  // and notices carry `<time datetime>` with a short local time, and the full time as its name and tip.
  function streamTime(value) {
    return globalThis.agentFactoryActivityRows.timeStamp(value, uiLocale());
  }

  function hasTranscriptSelection() {
    if (host.transcriptPointerId !== undefined) return true;
    const selection = window.getSelection();
    return Boolean(selection && !selection.isCollapsed &&
      (timeline.contains(selection.anchorNode) || timeline.contains(selection.focusNode)));
  }

  // Screen readers hear a newly finished answer or an important notice; the conversation region itself is not live, so
  // streamed changes, restored history and the chat as it opens are not read out (templates/chat.html #timeline-announcer).
  let announcer, announcedIds, announceTimer;
  function plainExcerpt(text) {
    const plain = String(text || "").replace(/```[\s\S]*?```/g, " ").replace(/<agent-factory-[\w-]+\b[^\n]*/g, " ").replace(/[`*_#>|~[\]()]/g, " ").replace(/\s+/g, " ").trim();
    return plain.length > 300 ? plain.slice(0, 300) + "…" : plain;
  }
  function announce(events) {
    announcer ??= document.getElementById?.("timeline-announcer");
    if (!announcer) return;
    const candidates = events.filter(event => (event.type === "assistant" && !event.streaming && event.phase === "final" && event.text) ||
      (event.type === "notice" && (event.level === "error" || event.level === "warning")));
    if (!announcedIds || announcedIds.size > 4000) { announcedIds = new Set(candidates.map(event => event.id)); return; }
    const fresh = candidates.filter(event => !announcedIds.has(event.id) && !String(event.id).startsWith("history-"));
    for (const event of candidates) announcedIds.add(event.id);
    const latest = fresh.at(-1);
    if (!latest) return;
    const guide = latest.type === "notice" ? noticeGuide(latest.text) : undefined;
    const excerpt = latest.type === "notice" ? "" : plainExcerpt(assistantDisplayText(latest.text));
    // An answer that is only an interview marker is the question dock's to present, not words to read out here.
    if (latest.type !== "notice" && !excerpt) return;
    const text = guide ? t(guide.key, ...guide.values) : latest.type === "notice" ? localizedText(latest.text, latest.localization)
      : t("ui.timeline.announce.answer", excerpt);
    // Clearing first lets the same words be announced again.
    announcer.textContent = "";
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => { announcer.textContent = text; }, 50);
  }

  /**
   * The document named after the chat's role, like the chat's own label ("단독자 채팅"), in the display language: the
   * title keeps the key so a language change translates it again. Returns the label's text.
   */
  function nameDocument(label) {
    const title = document.querySelector?.("title");
    if (title) { title.dataset.i18n = label; title.textContent = t(label); }
    return t(label);
  }

  function scheduleTimelineRender() {
    if (timelineRenderFrame !== undefined || document.hidden) return;
    timelineRenderFrame = requestAnimationFrame(function () {
      timelineRenderFrame = undefined;
      renderTimeline();
    });
  }

  function renderTimeline() {
    cancelAnimationFrame(timelineRenderFrame);
    timelineRenderFrame = undefined;
    if (document.hidden) return;
    chatInterview.renderInterviewDock();
    if (state.timeline.length && hasTranscriptSelection()) { host.selectionRenderPending = true; return; }
    host.selectionRenderPending = false;
    const renderStartedAt = performance.now();
    chatConductorUi.prepareTimeline?.();
    cancelScheduledPreviews();
    cancelAnimationFrame(host.autoScrollFrame);
    const shouldFollowLatest = followingLatest();
    const correctsPosition = !shouldFollowLatest && !readerOwnsScroll();
    // A reader not following keeps what they see: the first message in view stays at its offset when older messages leave
    // the 200-message page or change above it (Human 2026-11-14, message fbd228ab: "자동 스크롤 껐는데 자동으로 스크롤이 된다").
    const readingAnchor = correctsPosition ? captureAnchor() : undefined;
    const existingMessages = messageElements;
    const projectedTimelineAll = (chatConductorUi.events?.(state.timeline) || state.timeline).filter(event => chatOutputPresenter.visible?.(event) !== false);
    // A conductor session tab shows only that session's conversation (Human 2026-11-08, "지휘자 세션 탭").
    const projectedTimeline = chatSessionTabs.filter?.(projectedTimelineAll) || projectedTimelineAll;
    const endIndex = host.timelineEndId ? projectedTimeline.findIndex(item => item.id === host.timelineEndId) + 1 : projectedTimeline.length;
    const end = endIndex > 0 ? endIndex : projectedTimeline.length;
    const start = Math.max(0, end - 200);
    const pageEvents = projectedTimeline.slice(start, end);
    const visibleEvents = withRestoredHelperStarts(chatOutputPresenter.groupRelatedTimeline?.(pageEvents, projectedTimeline) || pageEvents, projectedTimeline);
    const retainedIds = new Set();
    // A message leaving the page keeps its view state for when it returns.
    const retireMessage = (id, element) => {
      messageViewStates.set(id, {
        rows: chatActivityRows.expandedKeys(element),
        expanded: element.querySelector(".bash-command-toggle")?.getAttribute("aria-expanded") === "true",
        details: Array.from(element.querySelectorAll("details")).map((details, index) => ({ key: details.dataset.disclosureKey || details.className + ":" + index, open: details.open, hidden: details.hidden, loaded: chatTerminal.lazyCommandOutputs.has(details) && Boolean(details.querySelector("pre")) })),
        scroll: Array.from(element.querySelectorAll("pre")).map(pre => ({ top: pre.scrollTop, left: pre.scrollLeft }))
      });
      element.remove(); messageElements.delete(id);
    };
    // Messages that left the page go first, so the ones that stay are never detached and re-inserted around them: moving
    // every message after a dropped older one made the browser lose the message it anchors the reader's view to.
    const pageIds = new Set(visibleEvents.map(event => event.id));
    for (const [id, element] of existingMessages) if (!pageIds.has(id)) retireMessage(id, element);
    // A conductor view that mounts afresh (opening the chat, another session tab or conversation) opens at its latest
    // message once; after that only the reader moves it.
    const opensView = readerOwnsScroll() && existingMessages.size === 0 && pageIds.size > 0;
    let previousMessage = emptyState;
    const displayStates = messageViewStates;
    let focusedControl;
    emptyState.hidden = state.timeline.length > 0 || projectedTimeline.length > 0;
    let historyStatus = timeline.querySelector(".history-feedback");
    if (!historyStatus) {
      historyStatus = document.createElement("p");
      historyStatus.className = "history-feedback";
      historyStatus.setAttribute("role", "status");
      historyStatus.setAttribute("aria-live", "polite");
    }
    let older = timeline.querySelector(".history-older");
    if (!older) {
      older = document.createElement("button");
      older.type = "button";
      older.className = "history-older";
      older.addEventListener("click", function () {
        // A session tab loads that session's own older pages; [전체] loads the chat's (Human 2026-11-08).
        const sessionPage = chatSessionTabs.olderRequest?.();
        if (sessionPage !== null && (sessionPage || state.historyNextBefore) && !state.historyFeedback?.pending) {
          state.historyFeedback = { pending: true, agentId: state.agentId, conversationId: state.conversationId };
          older.disabled = true;
          older.setAttribute("aria-busy", "true");
          older.textContent = t("ui.conversation.loading");
          historyStatus.textContent = t("feedback.history.waiting");
          historyStatus.hidden = false;
          state.historyBrowsing = true;
          vscode.postMessage({ type: "history.request", before: sessionPage ? sessionPage.before : state.historyNextBefore, session: sessionPage?.session });
        }
      });
      timeline.prepend(older);
    }
    if (!historyStatus.isConnected) older.after(historyStatus);
    older.disabled = state.historyFeedback?.pending === true;
    older.setAttribute("aria-busy", String(older.disabled));
    older.textContent = t(older.disabled ? "ui.conversation.loading" : "ui.history.older");
    const sessionPage = chatSessionTabs.olderRequest?.();
    older.hidden = sessionPage === undefined ? !state.historyNextBefore : sessionPage === null;
    historyStatus.hidden = !state.historyFeedback && !state.historyPageOperation && !state.historyPageError;
    const historyLabel = state.historyPageOperation ? t("feedback.history.rendering")
      : state.historyPageError ? t("feedback.history.renderfailed")
      : state.historyFeedback?.pending ? t("feedback.history.waiting")
      : state.historyFeedback?.phase === "page" ? t("feedback.history.page", start + 1, end, state.timeline.length)
      : state.historyFeedback?.phase === "received" ? t("feedback.history.received", state.historyFeedback.count)
      : state.historyFeedback?.phase === "unchanged" ? t("feedback.history.unchanged") : "";
    if (historyStatus.textContent !== historyLabel) historyStatus.textContent = historyLabel;
    if (state.historyPageError) historyStatus.title = state.historyPageError;
    else historyStatus.removeAttribute("title");
    let pages = timeline.querySelector(".history-pages");
    if (!pages) { pages = document.createElement("nav"); pages.className = "history-pages"; timeline.prepend(pages); }
    const pageKey = [start, end, projectedTimeline.length, uiLocale()].join(":");
    if (pages.dataset.renderKey !== pageKey) {
      pages.dataset.renderKey = pageKey;
      pages.replaceChildren();
      for (const [label, enabled, target] of [["ui.history.previous", start > 0, start], ["ui.history.next", end < projectedTimeline.length, Math.min(projectedTimeline.length, end + 200)]]) {
        const button = document.createElement("button"); button.type = "button"; button.textContent = t(label); button.disabled = !enabled;
        button.addEventListener("click", function () {
          if (state.historyPageOperation) return;
          const nextEndId = target === projectedTimeline.length ? undefined : projectedTimeline[target - 1]?.id;
          const operation = { agentId: state.agentId, conversationId: state.conversationId };
          state.historyPageOperation = operation;
          state.historyPageError = undefined;
          const previousEndId = host.timelineEndId;
          const previousButtons = Array.from(pages.children);
          const previousMessages = Array.from(timeline.querySelectorAll(".message"));
          const previousPageKey = pages.dataset.renderKey;
          const previousHistoryFeedback = state.historyFeedback;
          const focused = document.activeElement === button;
          const disabled = Array.from(pages.children, control => control.disabled);
          for (const control of pages.children) control.disabled = true;
          historyStatus.hidden = false;
          historyStatus.textContent = t("feedback.history.rendering");
          host.followLatest = false;
          // Yield a paint for local display feedback before rebuilding the page.
          requestAnimationFrame(function () {
            requestAnimationFrame(function () {
              if (state.historyPageOperation !== operation || state.agentId !== operation.agentId || state.conversationId !== operation.conversationId) return;
              state.historyPageOperation = undefined;
              host.timelineEndId = nextEndId;
              if (!state.historyFeedback?.pending) state.historyFeedback = { phase: "page" };
              try {
                renderTimeline();
                timeline.scrollTop = 0;
              } catch (error) {
                host.timelineEndId = previousEndId;
                state.historyFeedback = previousHistoryFeedback;
                state.historyPageError = error instanceof Error ? error.message : String(error);
                for (const node of timeline.querySelectorAll(".message")) {
                  if (!previousMessages.includes(node)) node.remove();
                }
                let previousNode = emptyState;
                for (const node of previousMessages) { previousNode.after(node); previousNode = node; }
                pages.replaceChildren(...previousButtons);
                pages.dataset.renderKey = previousPageKey;
                historyStatus.hidden = false;
                historyStatus.textContent = t("feedback.history.renderfailed");
                historyStatus.title = state.historyPageError;
                Array.from(pages.children).forEach((control, index) => { control.disabled = disabled[index]; });
              }
              if (focused && (document.activeElement === button || document.activeElement === document.body)) {
                const controls = Array.from(pages.children);
                const replacement = controls.find(control => control.textContent === button.textContent && !control.disabled) || controls.find(control => !control.disabled);
                replacement?.focus({ preventScroll: true });
              }
            });
          });
        });
        pages.append(button);
      }
      pages.hidden = projectedTimeline.length <= 200;
      pages.setAttribute("aria-label", t("ui.history.pages"));
    }
    Array.from(pages.children).forEach(function (button, index) {
      const disabled = Boolean(state.historyPageOperation) || (index === 0 ? start === 0 : end >= projectedTimeline.length);
      if (button.disabled !== disabled) button.disabled = disabled;
    });
    const managedByEvent = managedActivities(visibleEvents);
    const helpersByEvent = helperStarts(visibleEvents, managedByEvent);
    const assistantContext = JSON.stringify([state.role, state.childAgents.map(agent => [agent.agentId, agent.role])]);
    const commandContexts = new Map(state.childAgents.map(agent => [agent.agentId, JSON.stringify(agent)]));
    let previousSession;
    // A shown time names its date once it is no longer today (streamTime), so timed entries draw again when the day changes.
    const day = new Date().toDateString();
    // Only a few messages arriving in an open view fade in (motion.css [data-af-enter]); opening, paging and re-rendering never do.
    const arrivals = existingMessages.size && !host.timelineEndId ? visibleEvents.filter(event => !existingMessages.has(event.id) && !messageViewStates.has(event.id)).length : 0;
    for (const event of visibleEvents) {
      if (event.type === "user" && event.submission?.backgroundContinuation === true && event.text === "") continue;
      const session = event.type === "user" ? chatOutputPresenter.sessionFor?.(event) : undefined;
      const sessionContinuation = Boolean(session && session === previousSession);
      if (event.type === "user") previousSession = session;
      const managedGroup = managedByEvent.get(event.id);
      if (managedGroup && managedGroup.events[0] !== event) continue;
      const managedView = managedGroup && globalThis.agentFactoryExecutionReferences.managedView(managedGroup.managed, state.childAgents, state.workflows);
      const startedHelpers = (helpersByEvent.get(event.id) || []).map(managed => {
        const view = globalThis.agentFactoryExecutionReferences.managedView(managed, state.childAgents, state.workflows);
        return { managed, view, identity: helperIdentity(managed, view) };
      });
      // A restored line whose helpers another command already shows has nothing to show.
      if (event.restoredHelpers && !startedHelpers.length) continue;
      retainedIds.add(event.id);
      const existing = existingMessages.get(event.id);
      const threadInfo = chatOutputPresenter.threadInfo?.(event);
      const renderKey = [secureMessage(event), eventVersion(event), chatSyntax.syntaxRevision, uiLocale(), sessionContinuation, threadInfo?.kind, threadInfo?.rootId,
        event.images ? JSON.stringify(event.images) : null,
        event.presentation ? JSON.stringify([event.presentation, state.pendingDecisionRunId, state.pendingDecisionCanApprove, state.pendingDecisionApproval, state.decisionSubmitting, state.running, state.runtimeAvailable]) : null,
        chatConductorUi.key?.(event),
        event.type === "user" ? chatOutputPresenter.flowKey(event.id, event.submission?.runId) : null,
        event.type === "user" ? JSON.stringify([chatSessionTabs.detail?.(state.messageRoutes[event.id]?.agentId), chatSessionTabs.choices?.(state.messageRoutes[event.id]?.agentId)?.map(choice => choice.number)]) : null,
        event.type === "assistant" ? assistantContext : null,
        event.type === "assistant" || event.type === "interview" ? chatInterview.canAnswerInterview(event) : null,
        event.type === "interview" && Array.isArray(event.question?.options) ? chatInterview.interviewDecision(event) : null,
        event.type === "assistant" && event.runId === state.pendingDecisionRunId && event.runId
          ? JSON.stringify([state.pendingDecisionRunId, state.pendingDecisionCanApprove, state.pendingDecisionApproval, state.decisionSubmitting, state.running, state.runtimeAvailable]) : null,
        managedGroup ? state.role + ":" + (commandContexts.get(managedGroup.managed.agentId) || "") : null,
        managedGroup ? JSON.stringify([managedGroup.managed, managedGroup.events.map(eventVersion)]) : null,
        managedGroup ? JSON.stringify(managedView) : null,
        managedGroup?.managed.kind === "loop" ? JSON.stringify(helperIdentity(managedGroup.managed, managedView)) : null,
        startedHelpers.length ? JSON.stringify(startedHelpers) : null,
        event.type === "activity" && event.phase === "started" ? state.running : null,
        ["user", "assistant", "notice"].includes(event.type) ? day : null,
        event.type === "assistant" ? chatTaskFlow.cardKey(event.text) : null];
      const previousKey = existing && messageRenderKeys.get(existing);
      if (previousKey && renderKey.every((value, index) => value === previousKey[index])) {
        if (previousMessage.nextElementSibling !== existing) previousMessage.after(existing);
        previousMessage = existing;
        continue;
      }
      if (existing) {
        const element = existing;
        const controls = Array.from(element.querySelectorAll(".act-row, .bash-command-toggle, summary, .execution-reference button, .managed-agent-open"));
        const focusIndex = controls.indexOf(document.activeElement);
        if (focusIndex >= 0) focusedControl = { id: element.dataset.id, index: focusIndex };
        displayStates.set(element.dataset.id, {
          rows: chatActivityRows.expandedKeys(element),
          expanded: element.querySelector(".bash-command-toggle")?.getAttribute("aria-expanded") === "true",
          details: Array.from(element.querySelectorAll("details")).map(function (details, index) { return { key: details.dataset.disclosureKey || details.className + ":" + index, open: details.open, hidden: details.hidden, loaded: chatTerminal.lazyCommandOutputs.has(details) && Boolean(details.querySelector("pre")) }; }),
          scroll: Array.from(element.querySelectorAll("pre")).map(function (pre) { return { top: pre.scrollTop, left: pre.scrollLeft }; })
        });
      }
      const message = document.createElement("article");
      message.className = "message message-" + (event.type === "interview" ? "assistant" : event.type);
      message.dataset.id = event.id;
      if (!existing && arrivals && arrivals <= 3 && event.type !== "user" && !messageViewStates.has(event.id)) {
        message.dataset.afEnter = "";
        message.addEventListener("animationend", animation => { if (animation.target === message) delete message.dataset.afEnter; });
      }
      if (threadInfo) {
        message.classList.add(threadInfo.kind === "root" ? "message-thread-root" : "message-thread-reply");
        message.dataset.threadRoot = threadInfo.rootId;
        message.setAttribute("aria-label", threadInfo.kind === "reply" ? t("messageFlow.relatedTurn") : t("messageFlow.relatedGroup"));
      }
      if (sessionContinuation) message.classList.add("message-session-continuation");
      const compaction = event.type === "activity" && event.category === "tool" &&
        ["Context compaction", "컨텍스트 압축", t("ui.context.compaction")].includes(event.title);
      // Managed agent runs keep their cards; every other action, Factory utilities included, is one tracking row.
      const activityRow = event.type === "activity" && !compaction && !managedGroup && !startedHelpers.length;
      if (event.type === "assistant" || event.type === "interview") {
        message.classList.add(event.phase === "commentary" ? "message-commentary" : "message-final");
      }
      if (event.type === "user") {
        message.tabIndex = -1;
        if (!secureMessage(event) && typeof event.text === "string" && event.text.length) {
          const copy = document.createElement("button");
          copy.type = "button";
          copy.className = "message-copy setting-button";
          copy.append(createModeIcon("M9 9h12v12H9z M6 15H3V3h12v3", "message-copy-icon"));
          copy.title = t("ui.copy.question");
          copy.setAttribute("aria-label", t("ui.copy.question"));
          copy.addEventListener("click", function () {
            vscode.postMessage({ type: "message.copy", text: chatUserShell.shellVisibleText(event.text) });
          });
          message.append(copy);
          if (state.role === "main" && (event.runId || event.submission?.runId)) {
            const edit = document.createElement("button"); edit.type = "button";
            edit.className = "message-edit setting-button";
            edit.title = t("chat.edit.action"); edit.setAttribute("aria-label", t("chat.edit.action"));
            edit.append(createModeIcon("m4 16 12-12 4 4-12 12H4v-4z M13 7l4 4", "message-copy-icon"));
            edit.addEventListener("click", () => chatComposer.openMessageEditor(message, event));
            message.append(edit);
          }
        }
      }
      if (event.type === "activity") {
        message.classList.add(activityRow ? "message-activity-row" : "message-activity-" + (event.category || "tool"));
        message.dataset.category = event.category || "tool";
        message.dataset.phase = event.phase || "started";
      }
      if (event.type === "user") {
        const marker = document.createElement("span");
        marker.classList.add("transcript-marker");
        marker.setAttribute("aria-hidden", "true");
        marker.append(createModeIcon("m9 5 7 7-7 7", "submission-chevron"));
        message.append(marker);
      }
      const content = document.createElement("div");
      content.className = "message-content";
      let stamp;
      if (compaction) {
        message.classList.add("message-compaction");
        content.setAttribute("role", "status");
        content.setAttribute("aria-live", "polite");
        const indicator = document.createElement("span");
        indicator.className = "compaction-indicator";
        indicator.setAttribute("aria-hidden", "true");
        if (event.phase === "completed" || event.phase === "failed") indicator.textContent = event.phase === "completed" ? "✓" : "!";
        else indicator.append(globalThis.AgentFactoryComponents.spinner());
        const label = document.createElement("span");
        label.textContent = event.text;
        content.append(indicator, label);
      } else if (event.type === "notice") {
        message.dataset.level = event.level || "info";
        const mark = document.createElement("span");
        mark.className = "notice-mark";
        mark.textContent = event.level === "error" || event.level === "cancelled" ? "×" : event.level === "warning" ? "!" : "i";
        const text = document.createElement("span");
        text.className = "notice-text";
        // A known cause reads as what happened and what to do; the words as they came stay in the tooltip.
        const shown = localizedText(event.text, event.localization), guide = noticeGuide(event.text);
        text.textContent = guide ? t(guide.key, ...guide.values) : shown;
        if (guide) text.title = shown;
        content.append(mark, text);
        // A helper's question, failure or end selects that helper in the helper dock (single-uiux L, Orca pattern 3).
        if (typeof event.helper?.key === "string") {
          const show = document.createElement("button");
          show.type = "button";
          show.className = "notice-helper-show";
          show.textContent = t("helper.column.show");
          show.addEventListener("click", () => host.chatHelperDock?.select(event.helper.key, { reveal: true, read: true }));
          content.append(show);
        }
        // A notice ends with its time; a repeated one with its count and the time it last came.
        const noticeTime = streamTime(event.count > 1 ? event.lastAt ?? event.at : event.at);
        if (event.count > 1) {
          const repeat = document.createElement("span");
          repeat.className = "notice-repeat";
          if (noticeTime) {
            const [before, after] = t("ui.notice.repeated.at", event.count, "\u0000").split("\u0000");
            repeat.append(before, noticeTime, after || "");
          } else repeat.textContent = t("ui.notice.repeated", event.count);
          content.append(repeat);
        } else if (noticeTime) content.append(noticeTime);
      } else if (event.presentation) {
        chatOutputPresenter.render(content, event);
        message.hidden = !content.hasChildNodes();
      } else if (event.type === "assistant" && event.streaming) {
        renderPreviewMarkdown(content, event.text, event);
      } else if (event.type === "interview") {
        chatInterview.renderStructuredInterview(content, event);
      } else if (event.type === "conductor") {
        chatConductorUi.renderEntry(content, event);
      } else if (event.type === "assistant") {
        renderAssistantContent(content, event);
        // A final answer's time sits with its copy action, at the answer's top right.
        const rail = event.phase === "commentary" ? undefined : content.querySelector(":scope > .answer-copy-rail");
        stamp = rail && streamTime(event.at);
        if (stamp) message.style.setProperty("--stream-time-chars", String(stamp.firstElementChild.textContent.length));
        if (event.images?.length) chatOutputPresenter.renderImages(content, { ...event, final: true });
      } else if (activityRow) {
        message.dataset.kind = event.kind || "";
        chatActivityRows.render(content, event);
      } else if (event.type === "activity" && startedHelpers.length) {
        // The command that started several helpers shows those helpers, one line each, in their dispatch order.
        message.classList.replace("message-activity-" + (event.category || "tool"), "message-activity-row");
        message.classList.add("message-helper");
        for (const helper of startedHelpers) chatActivities.renderHelper(content, helper.managed, helper.view, helper.identity);
      } else if (event.type === "activity" && managedGroup?.managed.kind === "loop") {
        // A helper the owner started is one folded line, like the reasoning line (Human 2026-11-10, "보조자 호출 표시").
        message.classList.replace("message-activity-" + (event.category || "tool"), "message-activity-row");
        message.classList.add("message-helper");
        chatActivities.renderHelper(content, managedGroup.managed, managedView, helperIdentity(managedGroup.managed, managedView));
      } else if (event.type === "activity" && managedGroup) {
        message.classList.add("message-activity-agent");
        chatActivities.renderManagedAgent(content, managedGroup.managed, managedGroup.events, managedView);
      } else if (event.type === "shell") {
        chatUserShell.renderShell(content, event, message);
      } else if (event.type === "user" && host.chatHelperSession?.renderHelperRequest?.(content, displayUserText(event))) {
        // A helper window draws its owner's brief as Markdown (helper screens L16).
      } else if (event.type === "user") {
        chatSecureInput.renderUserText(content, displayUserText(event));
        if (state.role === "main" && !secureMessage(event)) chatSessionMentions.highlight?.(content);
      } else {
        content.textContent = event.text;
      }
      if (event.type === "user") {
        renderSubmission(content, event.submission);
        // Cancelled from the owner window before it ran (Human 2026-11-17): kept in place, muted, with its state.
        if (event.cancelled === true) {
          message.classList.add("message-cancelled");
          const status = document.createElement("span");
          status.className = "message-cancelled-status"; status.setAttribute("role", "status");
          status.textContent = t("chat.message.cancelled");
          content.append(status);
        }
        // A conductor chat distributes its direct messages too, so they carry the assignment (Human decision 2026-11-10).
        if (event.submission?.taskMode !== "direct" || state.conductorChat === true) {
          chatOutputPresenter.renderFlow(content, event.id, event.submission?.runId);
          chatOutputPresenter.renderAssignment(content, event.id);
        }
      }
      if (event.type === "user" && Array.isArray(event.attachments)) chatAttachments.renderHistoryAttachments(content, event.attachments);
      message.append(content);
      // The time sits at the top right beside the copy action, outside the content so the content stays the message's own text.
      if (event.type === "user") stamp = streamTime(event.submittedAt);
      if (stamp) content.before(stamp);
      const display = displayStates.get(event.id);
      if (display) {
        // Reopen rows first so the raw output inside them can restore its own disclosure state.
        chatActivityRows.restoreExpanded(message, display.rows);
        const toggle = message.querySelector(".bash-command-toggle");
        const command = message.querySelector(".bash-command-text");
        if (toggle && command && display.expanded) chatTerminal.setCommandExpanded(command, toggle, true);
        message.querySelectorAll("details").forEach(function (details, index) {
          const key = details.dataset.disclosureKey || details.className + ":" + index;
          const previous = display.details.find(function (item) { return item.key === key; });
          if (previous) {
            details.open = previous.open;
            details.hidden = previous.hidden && !previous.open;
            if (previous.open || previous.loaded) chatTerminal.lazyCommandOutputs.get(details)?.();
          }
        });
      }
      // Build the replacement at its final disclosure height before touching live DOM.
      // Unchanged messages stay mounted, so OFF needs no scrollTop restoration.
      if (existing) existing.replaceWith(message);
      else previousMessage.after(message);
      if (previousMessage.nextElementSibling !== message) previousMessage.after(message);
      previousMessage = message;
      messageRenderKeys.set(message, renderKey);
      messageElements.set(event.id, message);
      if (display) {
        message.querySelectorAll("pre").forEach(function (pre, index) {
          if (display.scroll[index]) {
            pre.scrollTop = display.scroll[index].top;
            pre.scrollLeft = display.scroll[index].left;
          }
        });
      }
      if (focusedControl?.id === event.id) {
        const control = message.querySelectorAll(".act-row, .bash-command-toggle, summary, .execution-reference button, .managed-agent-open")[focusedControl.index];
        if (control) {
          if (control.classList.contains("bash-command-toggle")) control.hidden = false;
          control.focus({ preventScroll: true });
        }
      }
    }
    for (const [id, element] of existingMessages) if (!retainedIds.has(id)) retireMessage(id, element);
    while (messageViewStates.size > 2000) messageViewStates.delete(messageViewStates.keys().next().value);
    chatPendingQueue.renderPendingTranscript();
    chatNavigation.updateQuestionControl();
    timeline.setAttribute("aria-busy", String(state.running));
    announce(projectedTimeline);
    chatConductorUi.finishTimeline?.();
    const durationMs = Math.round(performance.now() - renderStartedAt);
    if (durationMs >= 50) vscode.postMessage({ type: "client.log", level: "warn", event: "timeline.render.slow",
      detail: JSON.stringify({ durationMs, total: state.timeline.length, projected: projectedTimeline.length,
        mounted: messageElements.size, role: state.role, conductor: state.orchestrateMode }) });
    for (const node of timeline.children) if (node.classList.contains("message") && !sizedMessages.has(node)) { sizedMessages.add(node); messageSizes.observe(node); }
    keepAnchor(readingAnchor);
    if (opensView && existingMessages.size) timeline.scrollTop = timeline.scrollHeight;
    host.readerAnchor = correctsPosition ? captureAnchor() : undefined;
    if (shouldFollowLatest) {
      host.autoScrollFrame = requestAnimationFrame(function () {
        // Recheck both the preference and reading position before following.
        if (followingLatest() && !hasTranscriptSelection()) timeline.scrollTop = timeline.scrollHeight;
      });
    }
  }

  function createTranscriptDot() {
    const dot = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    dot.setAttribute("viewBox", "0 0 16 24");
    dot.setAttribute("focusable", "false");
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("cx", "4");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "2");
    circle.setAttribute("fill", "currentColor");
    dot.append(circle);
    return dot;
  }

  function createActivityPhase(phaseValue) {
    const phase = createTranscriptDot();
    phase.setAttribute("class", "message-phase message-phase-" + (phaseValue || "started"));
    phase.setAttribute("role", "img");
    phase.setAttribute("aria-label", activityPhaseAccessibleLabel(phaseValue));
    return phase;
  }

  function activityPhaseAccessibleLabel(phase) {
    if (phase === "completed") return t("ui.succeeded");
    if (phase === "failed") return t("ui.failed.09fef5");
    return t("ui.in.progress");
  }

  return { connect, nameDocument, helperIdentity, isDuplicateCancellation, collapseCancellationNotices, appendNotice, indexedTimeline, insertForRun, liveAssistantPreview, schedulePreviewRender, renderAssistantContent, renderPreviewMarkdown, dropLivePreviews, activityDetails, upsertActivity, collapseAdjacentReads, secureMessage, displayUserText, renderAll, eventVersion, submissionFromExecution, renderSubmission, hasTranscriptSelection, scheduleTimelineRender, renderTimeline, createActivityPhase,
    get messageElements() { return messageElements; }, get messageViewStates() { return messageViewStates; }, get pendingPreviews() { return entries.pendingPreviews; } };
};
