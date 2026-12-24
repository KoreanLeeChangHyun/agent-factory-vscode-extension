globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The host's messages about runs and their output: answers, deltas, run state and progress, queued requests,
// bots and debug captures (split from chat.js at unit 30).
globalThis.AgentFactoryChat.runMessages = function (host) {
  "use strict";

  const {
    chatAgents, chatAgentSettings, chatBot, chatComposer, chatDesktopBot, chatOutputPresenter, chatPendingQueue,
    chatPromptShortcuts, chatRequestTracker, chatScrollFollow, chatStatusBar, chatTaskFlow,
    chatTimeline, chatWorkUnits, createId, currentCapabilities, factoryBot, modelMenu, persist, prompt,
    renderRunStatus, resizePrompt, safeCount, safeCountOrUndefined, safePercentOrUndefined, safeResetsAtOrUndefined,
    settingOptions, startDocsAudit, state, t, uiLocale, updateConversationClearControl, updateRunControls,
    updateSendButton, vscode
  } = host;

  /** A finished answer ends its run: rows whose completion event was lost (a restart) stop spinning. */
  function endStaleActivities(runs) {
    const ended = new Set(runs.filter(run => run.final).map(run => run.runId));
    const stale = item => item.type === "activity" && item.phase === "started" && ended.has(/^run-[^:]+(?=:)/.exec(item.id || "")?.[0]);
    if (ended.size && state.timeline.some(stale)) state.timeline = state.timeline.map(item => stale(item) ? { ...item, phase: "completed" } : item);
  }

  function updateOutputFeedback(runs) {
    if (state.running && runs.some(run => run.text)) {
      state.chatFeedback = runs.some(run => !run.final && run.text) ? "streaming" : "response";
    } else if (state.running && globalThis.AgentFactoryRunStatus.chatFeedback.beforeOutput.includes(state.chatFeedback) &&
      runs.some(run => run.commentary || run.activity)) state.chatFeedback = undefined; // The run has started to work.
  }

  /** The task flows the answers carry; true when any were found. */
  function receiveTaskFlows(runs) {
    let found = false;
    for (const run of runs) {
      const flows = chatTaskFlow.extractTaskFlows(run.text).flows;
      if (!flows.length) continue;
      const snapshots = new Map(chatTaskFlow.currentTaskFlows().map(flow => [flow.id, flow]));
      for (const flow of flows) snapshots.set(flow.id, flow);
      state.taskFlows = [...snapshots.values()].slice(-100);
      found = true;
    }
    return found;
  }

  /**
   * A changed output, whole (chat.output) or by a streamed delta (chat.output.append, performance part C): the same state
   * and screen updates. A delta redraws only what it changed unless it carries task flows, whose cards appear elsewhere.
   */
  function receiveOutput(message) {
    const appended = message.type === "chat.output.append" ? chatOutputPresenter.append(message) : undefined;
    if (message.type === "chat.output.append" ? !appended : !chatOutputPresenter.receive(message.output)) return;
    const runs = appended ? appended.item.presentation.runs : message.output.runs;
    endStaleActivities(runs);
    updateOutputFeedback(runs);
    if (receiveTaskFlows(runs) || !appended) chatTimeline.scheduleTimelineRender();
    else chatTimeline.scheduleOutputAppend(appended.item, appended.runId, appended.field);
    chatPendingQueue.renderPendingQueue();
    renderRunStatus();
    chatStatusBar.renderStatusBar();
    persist(false);
  }

  // Tokens and cost by answer, helper and conversation (design-main-chat 32.4); kept until the next record, not saved.
  function receiveUsage(message) {
    if (message.agentId !== state.agentId) return;
    state.conversationUsage = { agentId: message.agentId, conversationId: message.conversationId, answers: message.answers || {},
      helpers: message.helpers || {}, total: message.total };
    chatTimeline.scheduleTimelineRender();
    chatStatusBar.renderStatusBar();
  }

  function receive(message) {
    if (message.type === "usage.conversation") { receiveUsage(message); return; }
    switch (message.type) {
      case "chat.output":
      case "chat.output.append":
        receiveOutput(message);
        break;
      case "requests.reveal":
        chatRequestTracker.reveal(message);
        break;
      case "chat.assistant":
        if (typeof message.text === "string" && message.text) {
          if (message.runId && state.timeline.some(function (entry) {
            return entry.type === "assistant" && !entry.streaming && entry.runId === message.runId && entry.text === message.text &&
              entry.phase === (message.phase === "commentary" ? "commentary" : "final");
          })) break;
          if (chatTimeline.isDuplicateCancellation(state.timeline.at(-1), { ...message, type: "assistant" })) break;
          const incomingFlows = chatTaskFlow.extractTaskFlows(message.text).flows;
          if (incomingFlows.length) {
            const snapshots = new Map(chatTaskFlow.currentTaskFlows().map(flow => [flow.id, flow]));
            for (const flow of incomingFlows) snapshots.set(flow.id, flow);
            state.taskFlows = [...snapshots.values()].slice(-100);
          }
          const complete = { type: "assistant", id: createId(), text: message.text, localization: message.localization?.text, runId: message.runId, phase: message.phase === "commentary" ? "commentary" : "final" };
          if (state.running && !globalThis.AgentFactoryRunStatus.terminal.includes(state.runExecutionStatus)) state.chatFeedback = complete.phase === "final" ? "response" : "streaming";
          const preview = chatTimeline.liveAssistantPreview(complete);
          if (preview >= 0) state.timeline.splice(preview, 1, complete);
          else chatTimeline.insertForRun(complete, complete.runId);
          if (complete.phase === "final") chatTimeline.dropLivePreviews(complete.runId);
          chatTimeline.scheduleTimelineRender();
          renderRunStatus();
          persist(false);
        }
        break;
      case "chat.delta":
        if (typeof message.runId === "string" && typeof message.id === "string" && typeof message.text === "string" && message.text &&
            (message.stream === "commentary" || message.stream === "final")) {
          if (state.running && !globalThis.AgentFactoryRunStatus.terminal.includes(state.runExecutionStatus) && state.chatFeedback !== "streaming") {
            state.chatFeedback = "streaming";
            renderRunStatus();
          }
          const key = message.runId + "\u0000" + message.stream + "\u0000" + message.id;
          const index = chatTimeline.indexedTimeline();
          const candidate = index.streams.get(key);
          const entry = candidate && state.timeline[candidate.position] === candidate.event && candidate.event.streaming ? candidate.event : undefined;
          if (candidate && !entry) index.streams.delete(key);
          if (entry) {
            entry.text += message.text;
            chatTimeline.schedulePreviewRender(entry);
          } else {
            chatTimeline.insertForRun({ type: "assistant", id: createId(), text: message.text, runId: message.runId, phase: message.stream, streaming: true, streamKey: key }, message.runId);
            chatTimeline.scheduleTimelineRender();
          }
        }
        break;
      case "desktopBot.config":
        chatDesktopBot.configure(message);
        break;
      case "desktopBot.command":
        chatDesktopBot.command(message);
        break;
      case "bots.updated":
        state.botsEnabled = message.enabled === true;
        chatBot.receiveBotCharacter(message);
        if (typeof message.botDefaultPrompt === "string") chatBot.botDefaultPrompt = message.botDefaultPrompt;
        chatBot.receiveBotPrompt(message.botPrompt);
        if (typeof message.botModel === "string") chatBot.botModelSaved = message.botModel;
        chatBot.renderBotModels();
        chatBot.renderFactoryBot();
        break;
      case "bot.reply.partial":
        if (state.botsEnabled && chatBot.botTalkPending && message.requestId === chatBot.botTalkPending.requestId && typeof message.text === "string") {
          chatBot.botSpeechText.textContent = message.text;
          chatBot.renderBotTalk();
        }
        break;
      case "bot.reply": {
        if (!state.botsEnabled || !chatBot.botTalkPending || message.requestId !== chatBot.botTalkPending.requestId) break;
        const pending = chatBot.botTalkPending;
        chatBot.botTalkPending = undefined;
        const success = message.failed !== true && typeof message.text === "string" && message.text.trim().length > 0;
        if (!success && pending.fromComposer && prompt.value === "" && chatBot.botDraftRevision === pending.revision) {
          prompt.value = pending.text;
          prompt.dispatchEvent(new Event("input", { bubbles: true }));
          persist();
        }
        chatBot.botReplyEmotion = success && ["calm", "happy", "shy", "love", "surprised", "playful", "sleepy"].includes(message.emotion) ? message.emotion : undefined;
        const replyMoods = { calm: "calm", happy: "cheerful", shy: "curious", love: "cheerful", surprised: "curious", playful: "cheerful", sleepy: "calm" };
        if (chatBot.botReplyEmotion) factoryBot.dataset.mood = replyMoods[chatBot.botReplyEmotion];
        chatBot.showBotSpeech(success ? message.text : t("bot.talk.failed"));
        chatBot.renderFactoryBot();
        break;
      }
      case "bot.model.saved":
        chatBot.botModelSelect.disabled = false;
        chatBot.botModelSaved = message.model;
        chatBot.renderBotModels();
        chatBot.botModelStatus.textContent = message.failed ? t("bot.model.failed") : "";
        break;
      case "bot.prompt.saved": {
        if (!chatBot.botPromptPending || message.requestId !== chatBot.botPromptPending.requestId) break;
        const submitted = chatBot.botPromptPending;
        chatBot.botPromptPending = undefined;
        if (submitted.character !== chatBot.botCharacter) {
          if (!message.failed) chatBot.botPromptDrafts.set(submitted.character, { draft: submitted.prompt, saved: submitted.prompt });
          chatBot.updateBotPromptControls();
          break;
        }
        if (!message.failed && typeof message.prompt === "string") {
          chatBot.botPromptSaved = message.prompt;
          if (chatBot.botPromptEditor.value === submitted.prompt) chatBot.botPromptEditor.value = message.prompt;
          chatBot.botPromptStatus.textContent = "";
        } else chatBot.botPromptStatus.textContent = t("bot.prompt.failed");
        chatBot.updateBotPromptControls();
        break;
      }
      case "bot.companion":
        if (!state.companionAvailable) break;
        chatBot.companionSnapshot = message.companion;
        chatBot.companionWorking = message.working;
        chatBot.companionOutcome = message.outcome;
        chatBot.companionOutcomeUntil = message.outcomeUntil || 0;
        state.botCare = { ...chatBot.companionSnapshot };
        chatBot.botIdleSince = chatBot.companionSnapshot.lastInteractionAt;
        chatBot.renderFactoryBot();
        break;
      case "bot.mood":
        if (!state.botsEnabled || (chatBot.botSpeechVisible && chatBot.botReplyEmotion)) break;
        factoryBot.dataset.mood = ["calm", "curious", "cheerful", "focused"].includes(message.mood) ? message.mood : "";
        factoryBot.dataset.brain = factoryBot.dataset.mood ? "luna" : message.unavailable === true ? "unavailable" : "local";
        chatBot.renderFactoryBot();
        break;
      case "run.observed":
        state.runExecutionStatus = message.status;
        if (message.status === "running" && globalThis.AgentFactoryRunStatus.chatFeedback.afterRun.includes(state.chatFeedback)) state.chatFeedback = "waiting";
        if (globalThis.AgentFactoryRunStatus.settled.includes(message.status)) {
          state.chatFeedback = message.status === "needs-human-decision" ? "decision" : message.status;
        }
        renderRunStatus();
        chatBot.botOutcome = message.status;
        chatBot.renderFactoryBot();
        break;
      case "run.state":
        const wasRunning = state.running;
        const wasChecking = state.chatFeedback === "checking";
        if (message.running === true && wasChecking) state.chatFeedback = "waiting";
        if (message.running !== true && state.docsAuditPending) setTimeout(startDocsAudit, 0);
        if (message.running === true && !state.running) {
          state.chatFeedback = wasChecking ? "waiting" : "awaiting";
          chatBot.botOutcome = undefined;
          state.runExecutionStatus = undefined;
          clearTimeout(chatBot.botWaveTimer);
          chatBot.botWaveTimer = undefined;
        }
        state.running = message.running === true;
        if (!state.running && wasChecking) state.chatFeedback = "ready";
        else if (!state.running && wasRunning) {
          state.chatFeedback = globalThis.AgentFactoryRunStatus.chatFeedback.kept.includes(state.chatFeedback) ? state.chatFeedback : "ended";
        }
        if (!state.running) state.cancellationRequested = false;
        state.runProgress = state.running ? (state.runProgress || t("ui.starting.main.agent")) : "";
        state.runProgressLocalization = globalThis.AgentFactoryI18n.describe(state.runProgress) || state.runProgressLocalization;
        if (state.running && Number.isFinite(message.startedAt)) {
          state.runStartedAt = message.startedAt;
        } else if (state.running && !state.runStartedAt) {
          state.runStartedAt = Date.now();
        } else if (!state.running) {
          state.runStartedAt = undefined;
          chatTimeline.dropLivePreviews();
        }
        updateRunControls();
        chatTimeline.scheduleTimelineRender();
        chatStatusBar.renderStatusBar();
        persist(false);
        break;
      case "chat.restored":
        chatPendingQueue.restored(message.requests);
        renderRunStatus();
        persist(false);
        break;
      case "debug.input": {
        // Development test bridge: submit through this composer exactly as if typed, keeping any draft.
        const before = (state.pendingRequests || []).length;
        const draft = prompt.value;
        let reason;
        if ((state.attachments || []).length) reason = "The composer has attachments; remove them before a bridge test";
        else if (state.readOnly === true) reason = "This chat is read-only history";
        else {
          prompt.value = message.text;
          if (chatComposer.submit() !== true) { reason = "The composer did not submit the message"; prompt.value = draft; }
          else if (draft) { prompt.value = draft; state.draft = draft; resizePrompt(); persist(); }
        }
        const sent = !reason && (state.pendingRequests || []).length > before ? state.pendingRequests.at(-1) : undefined;
        vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "input",
          payload: sent ? { messageId: sent.id, text: sent.text, execution: sent.execution } : { reason: reason || "No message was queued" } });
        break;
      }
      case "debug.capture.request":
        // Development test bridge: the document exactly as rendered, re-rendered outside VS Code into a screenshot.
        void globalThis.AgentFactoryDebugCapture(message, state.title).then(payload => vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "capture", payload }),
          error => vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "capture", payload: { error: String(error) } }));
        break;
      case "debug.snapshot.request":
        vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "snapshot", payload: {
          hidden: document.hidden, running: state.running, queueCount: state.queueCount, agentId: state.agentId,
          composer: { model: state.model, reasoning: state.reasoning, draft: prompt.value,
            // The chat's real role settings and model list, so a settings screen can be re-rendered from them.
            fastMode: state.fastMode, agentModels: state.agentModels, agentFastModes: state.agentFastModes, models: settingOptions.model.filter(Boolean),
            capabilities: state.capabilities, sessionProvider: currentCapabilities().sessionProvider, locale: uiLocale() },
          timeline: state.timeline.map(item => ({ type: item.type, id: item.id, runId: item.runId, phase: item.phase, text: item.text,
            ...(item.presentation ? { presentation: { id: item.presentation.id, synthesis: item.presentation.synthesis?.status,
              runs: item.presentation.runs.map(run => ({ runId: run.runId, agentId: run.agentId, messageIds: run.messageIds, status: run.status, final: run.final })) } } : {}) })),
          pending: (state.pendingRequests || []).map(item => ({ id: item.id, text: item.text, rejected: item.rejected, retryable: item.retryable, hostAcknowledged: item.hostAcknowledged })),
          routes: state.messageRoutes,
          // The rendered order; a hidden tab may not have rendered its latest state yet.
          articles: Array.from(document.querySelectorAll("#timeline article[data-id]")).map(element => ({ id: element.dataset.id, className: element.className, text: element.innerText }))
        } });
        break;
      case "chat.status.failed":
        chatPendingQueue.confirmationFailed();
        break;
      case "chat.pending":
        chatPendingQueue.acknowledged(message.id);
        renderRunStatus();
        persist(false);
        break;
      case "promptShortcuts.result":
        chatPromptShortcuts.receive(message);
        break;
      case "chat.removed":
      case "chat.sendNow":
        if (message.type === "chat.sendNow") chatPendingQueue.sendNowSettled(message);
        else chatPendingQueue.handleRemoved(message);
        renderRunStatus();
        break;
      case "chat.rejected":
        chatPendingQueue.rejected(message);
        renderRunStatus();
        persist(false);
        break;
      case "chat.started": {
        const pending = (state.pendingRequests || []).find(function (item) { return item.id === message.id; });
        state.pendingRequests = (state.pendingRequests || []).filter(function (item) { return item.id !== message.id; });
        const revealSubmission = Boolean(pending) && !(state.startedMessageIds || []).includes(message.id) &&
          !state.timeline.some(item => item.type === "user" && item.id === message.id);
        if (revealSubmission) host.followLatest = true;
        if (pending) state.chatFeedback = "awaiting";
        if (!(state.startedMessageIds || []).includes(message.id) && !state.timeline.some(function (item) { return item.type === "user" && item.id === message.id; })) {
          state.timeline.push({ type: "user", id: message.id,
            text: message.text || message.attachments.map(function (item) { return t("ui.attachments.c53076") + item.name; }).join("\n"),
            secureInput: message.secureInput === true || pending?.secureInput === true,
            submittedAt: pending?.submittedAt ?? message.submission?.acceptedAt,
            submission: message.submission || chatTimeline.submissionFromExecution(pending?.execution),
            attachments: pending ? pending.attachments : message.attachments });
          state.pendingDecisionRunId = undefined;
          state.decisionSubmitting = false;
          // Keep accepted background workflows during a new Main conversation turn.
          state.workUnits = chatAgents.summarizeChildAgents([]);
          state.runStartedAt = Date.now();
          state.runProgress = t("ui.main.agent.running");
          state.runProgressLocalization = globalThis.AgentFactoryI18n.describe(state.runProgress);
        }
        const acknowledged = state.timeline.find(function (item) { return item.type === "user" && item.id === message.id; });
        if (acknowledged && message.submission) acknowledged.submission = message.submission;
        state.startedMessageIds = [...new Set([...(state.startedMessageIds || []), message.id])];
        chatOutputPresenter.anchorMessage(message.id);
        chatTimeline.renderAll();
        if (host.openSettingId === "model") chatAgentSettings.renderModelSettings(modelMenu, true);
        // Acceptance inserts the submitted request after the initial send scroll. With automatic scrolling ON, reveal
        // that request once; OFF, the view stays where the reader left it (Human 2026-11-14).
        if (revealSubmission && state.autoScroll && !chatScrollFollow.readerOwnsScroll()) {
          chatScrollFollow.revealSubmittedMessage();
          chatScrollFollow.updateAutoScrollControl();
          chatScrollFollow.updateJumpToBottom();
        }
        persist(false);
        break;
      }
      case "queue.updated":
        chatPendingQueue.renderPendingQueue();
        state.queueCount = safeCount(message.count);
        chatWorkUnits.renderWorktree();
        updateConversationClearControl();
        chatStatusBar.renderStatusBar();
        updateSendButton();
        break;
      case "run.progress":
        if (typeof message.text === "string" && message.text) {
          state.runProgress = message.text;
          state.runProgressLocalization = message.localization?.text;
          renderRunStatus();
          persist(false);
        }
        break;
      case "context.usage":
        state.contextUsedTokens = safeCountOrUndefined(message.usedTokens);
        state.contextWindowTokens = safeCountOrUndefined(message.contextWindowTokens);
        state.weeklyUsedPercent = safePercentOrUndefined(message.weeklyUsedPercent);
        state.fiveHourUsedPercent = safePercentOrUndefined(message.fiveHourUsedPercent);
        state.weeklyResetsAt = safeResetsAtOrUndefined(message.weeklyResetsAt);
        state.fiveHourResetsAt = safeResetsAtOrUndefined(message.fiveHourResetsAt);
        chatStatusBar.renderStatusBar();
        persist(false);
        break;
      case "run.activity":
        if (
          typeof message.id === "string" &&
          typeof message.text === "string" &&
          (message.title === undefined || (typeof message.title === "string" && message.title.length <= 200)) &&
          (message.output === undefined || (typeof message.output === "string" && message.output.length <= 32768)) &&
          (message.diff === undefined || (typeof message.diff === "string" && message.diff.length <= 262144)) &&
          ["command", "file", "tool"].includes(message.category) &&
          globalThis.AgentFactoryRunStatus.eventPhases.includes(message.phase)
        ) {
          chatTimeline.upsertActivity(message.id, message.category, message.phase, message.text, message.diff, message.title, message.output, chatTimeline.activityDetails(message));
          persist(false);
        }
        break;
      case "workUnits.summary":
        state.workUnitsKnown = true;
        state.workUnits = {
          activeUnits: safeCount(message.activeUnits),
          workActive: safeCount(message.workActive),
          verificationActive: safeCount(message.verificationActive),
          totalCalled: safeCount(message.totalCalled)
        };
        chatStatusBar.renderStatusBar();
        persist(false);
        break;
      default:
        return false;
    }
    return true;
  }

  return { receive };
};
