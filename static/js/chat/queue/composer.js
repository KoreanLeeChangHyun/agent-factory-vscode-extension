globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
/**
 * The composer's sending (migration unit E1, chat-queue): submit, the message editor's resend and a resend to the
 * session the Human picks. Each sent message enters `state.pendingRequests`, which `chat/pending-queue.js` shows until
 * the host confirms, rejects or starts it.
 */
globalThis.AgentFactoryChat.composer = function (host) {
  "use strict";

  const {
    state, t, vscode, prompt, inputFeedback, chatBlockComments,
    chatSessionTabs, chatSessionMentions, chatOwnerTarget, chatUserShell, chatInterview, chatWorkUnits, chatConductorUi, chatEvidence,
    chatAgentSettings, chatSecureInput, chatComposerInput,
    taskModeNames, enterAction, currentCapabilities, singleSettings, workIsolationActive, appendNotice, secureMessage,
    createId, saveComposerSettings, renderAll, resizePrompt, persist
  } = host;

  /**
   * Sends a message again to the session the Human picks from its assignment mark (Human 2026-11-09, message d71424af):
   * that session's tab opens and the original text is sent from it. A draft in the composer is never replaced.
   */
  function sendEditedMessage(original, text, settings) {
    const runId = original.runId || original.submission?.runId;
    const agentId = original.agentId || original.submission?.agentId || state.messageRoutes[original.id]?.agentId || state.agentId;
    if (!text.trim() || !runId || !agentId || state.running || state.queueCount || state.pendingRequests?.length
      || host.conversationClearing || state.role !== "main" || secureMessage(original) || !state.runtimeAvailable) return false;
    const attachments = (original.attachments || []).map(({ previewUri, pending, ...reference }) => reference);
    const message = { id: createId(), text: text.trim(), attachments,
      execution: { taskMode: original.submission?.taskMode || "direct", businessMode: settings?.businessMode || "normal", fast: false, goal: settings?.goal === true,
        sessionTarget: agentId, editRunId: runId } };
    (state.pendingRequests ??= []).push({ ...message, submittedAt: new Date().toISOString() });
    persist();
    vscode.postMessage({ type: "chat.send", ...message });
    renderAll();
    return true;
  }

  function openMessageEditor(message, original) {
    if (message.querySelector(".message-editor")) return;
    const editor = document.createElement("div"); editor.className = "message-editor";
    const input = document.createElement("textarea"); input.value = original.text;
    input.setAttribute("aria-label", t("chat.edit.action"));
    const actions = document.createElement("div"); actions.className = "message-editor-actions";
    const save = document.createElement("button"); save.type = "button"; save.className = "setting-button";
    save.textContent = t("chat.edit.send");
    const cancel = document.createElement("button"); cancel.type = "button"; cancel.className = "setting-button";
    cancel.textContent = t("chat.edit.cancel");
    const status = document.createElement("div"); status.setAttribute("role", "status");
    save.addEventListener("click", () => {
      if (sendEditedMessage(original, input.value)) editor.remove();
      else status.textContent = t("chat.edit.busy");
    });
    cancel.addEventListener("click", () => editor.remove());
    input.addEventListener("keydown", event => { if (event.key === "Escape") { event.stopPropagation(); editor.remove(); } });
    actions.append(save, cancel); editor.append(input, actions, status); message.append(editor); input.focus();
  }

  /** "Generate again" on the latest answer: its question once more, with the settings it was sent with. */
  function regenerate(original) {
    const submission = original.submission || {};
    if (sendEditedMessage(original, original.text, { businessMode: submission.businessMode, goal: submission.goal === true })) return true;
    inputFeedback.textContent = t("chat.edit.busy");
    inputFeedback.hidden = false;
    return false;
  }

  function resendToSession(messageId, agentId) {
    const original = state.timeline.find(item => item.type === "user" && item.id === messageId);
    const text = original?.text || state.messageRoutes[messageId]?.request;
    if (!text || original?.secureInput) { inputFeedback.textContent = t("sessionTabs.resendUnavailable"); inputFeedback.hidden = false; return false; }
    if (prompt.value.trim() || state.attachments.length) { inputFeedback.textContent = t("sessionTabs.resendBusy"); inputFeedback.hidden = false; prompt.focus(); return false; }
    // No tab chooses a session any more: the resend names its session for this one message.
    prompt.value = text;
    submit.resendTo = agentId;
    try { submit(); } finally { submit.resendTo = undefined; }
    return true;
  }

  /**
   * "#N" at the start of a conductor chat's message (사용자님 2026-12-05, messages 4d4c56fe and a37eb250): the plugin reads
   * it and holds owner AN (or, for "#0", automatic assignment) as the chat's target; only then is the rest sent like any
   * message, so it goes to that target. "#N" alone sends nothing. A refused number (no such owner, closed or hidden)
   * leaves the target and the draft as they are and says why under the composer.
   */
  function holdTarget(action, workflow) {
    if (chatOwnerTarget.pending() || !state.runtimeAvailable) return undefined;
    const draft = prompt.value;
    inputFeedback.hidden = true;
    chatOwnerTarget.request({ text: draft.trim() }).then(answer => {
      if (answer.error) { inputFeedback.textContent = answer.error; inputFeedback.hidden = false; prompt.focus(); return; }
      // The Human changed the draft while the plugin answered: the target is held, the new draft stays as written.
      if (prompt.value !== draft) return;
      const rest = answer.directive ? answer.body || "" : draft;
      if (rest.trim() || state.attachments.length || chatBlockComments?.count()) {
        prompt.value = rest;
        submit.targetHeld = true;
        try { submit(action, workflow); } finally { submit.targetHeld = false; }
        return;
      }
      prompt.value = ""; state.draft = "";
      resizePrompt(); persist(); renderAll();
    });
    return undefined;
  }

  function submit(action = "direct", workflow = "normal", asGoal = false, choiceAnswer = null, docsAudit = false, intentAnswer = undefined, interviewAnswer = undefined) {
    // "/clear", "/compact" … run in the chat instead of reaching the provider, as Claude Code runs them (design-main-chat 27.1).
    if (choiceAnswer === null && !docsAudit && intentAnswer === undefined && !asGoal && !submit.fanout && !submit.resendTo
      && chatComposerInput?.intercept?.(prompt.value)) return;
    if (choiceAnswer === null && !docsAudit && intentAnswer === undefined && !asGoal && !submit.fanout && !submit.resendTo && !submit.targetHeld
      && !chatSessionTabs.room?.() && chatOwnerTarget?.directive?.(prompt.value)) return holdTarget(action, workflow);
    // The owners' room composer speaks to every owner (Human 2026-11-16: "공지는 필요 없고 전체 멘션이 필요한거라"): a
    // message sent while the room is open is sent exactly as one typed with "@전체".
    const mentionable = choiceAnswer === null && !docsAudit && intentAnswer === undefined && state.role === "main" && !submit.fanout && !asGoal;
    if (mentionable && chatSessionTabs.room?.()) {
      const text = prompt.value.trim();
      if (!text) { prompt.focus(); return; }
      if (!chatSessionMentions.everyoneTargets?.().length) { inputFeedback.textContent = t("sessionMentions.everyoneNone"); inputFeedback.hidden = false; prompt.focus(); return; }
      if (!chatSessionMentions.everyone?.(text)) prompt.value = "@전체 " + text;
    }
    // Mentions as in a chat app (Human 2026-11-10, message 18de6733): several mentioned sessions each receive the
    // message, posted in the owners' room so they answer together there. "@전체" mentions every open session that way,
    // once each (Human 2026-11-16); a closed session receives nothing. submit.fanout names the session of the copy being sent.
    if (mentionable) {
      const draft = prompt.value.trim();
      const everyone = chatSessionMentions.everyone?.(draft) === true;
      if (everyone && !chatSessionMentions.withoutEveryone?.(draft) && !state.attachments.length) {
        inputFeedback.textContent = t("sessionMentions.everyoneEmpty"); inputFeedback.hidden = false; prompt.focus(); return;
      }
      const group = everyone ? chatSessionMentions.everyoneTargets?.() || [] : chatSessionMentions.targets?.(draft) || [];
      if (everyone && !group.length) { inputFeedback.textContent = t("sessionMentions.everyoneNone"); inputFeedback.hidden = false; prompt.focus(); return; }
      if ((everyone || group.length > 1) && state.capabilities && state.runtimeAvailable && !state.attachments.some(attachment => attachment.pending)) {
        vscode.postMessage({ type: "owners.room.post", text: draft });
        const attachments = state.attachments.slice();
        // Every mentioned session receives the same shell results with its copy.
        const shellResults = chatUserShell.takeShellResults();
        let sent = false;
        for (const session of group) {
          submit.fanout = { agentId: session.agentId, numbers: group.map(item => item.number), shellResults, everyone };
          state.attachments = attachments.slice(); prompt.value = draft;
          try { sent = submit(action, workflow, asGoal) === true || sent; } finally { submit.fanout = undefined; }
        }
        if (sent) chatBlockComments?.clear();
        return sent;
      }
    }
    if (!intentAnswer && action === "direct" && workflow === "normal" && !asGoal && !docsAudit) {
      // An open interview takes the reply from any tab; only a mention of another session sends it elsewhere.
      const mentioned = chatSessionMentions.target?.(prompt.value.trim());
      const pendingIntent = chatInterview.pendingIntentAnswer();
      // A copy of a group or "@전체" mention is that session's own message, never an interview answer. A target held with
      // "#N" comes before an open interview of another owner (사용자님 2026-12-05): the message goes to the target.
      const held = chatOwnerTarget?.current?.()?.agentId;
      if (!submit.fanout && (!mentioned || mentioned === pendingIntent?.agentId) && (mentioned || !held || held === pendingIntent?.agentId)) intentAnswer = pendingIntent;
    }
    // Performer chats are for viewing: instructions go through the conductor. Answers to a performer's own question still pass.
    if (state.role !== "main" && choiceAnswer === null) return;
    if (host.conversationClearing || (chatWorkUnits.conversationWorktree?.worktree?.workUnit && chatWorkUnits.conversationWorktree.worktree.phase === "merged")) return;
    if (!Object.hasOwn(taskModeNames(), action)) action = "direct";
    if (action === "direct") action = enterAction();
    const userText = choiceAnswer ?? (state.secureKeyReferences?.length ? chatSecureInput.withReferences(prompt.value.trim()) : prompt.value.trim());
    // Comments on answer blocks (single-uiux Q) go with this message, before the text; they alone are enough to send.
    const comments = choiceAnswer === null && !docsAudit ? chatBlockComments?.count() || 0 : 0;
    if (!userText && state.attachments.length === 0 && !comments) {
      inputFeedback.textContent = t("ui.enter.what.you.want.help.with.include.the.target.and.desired.result.for.example.fix.the.login.error.in.this.file");
      inputFeedback.hidden = false;
      prompt.focus();
      return;
    }
    inputFeedback.hidden = true;
    let text = comments ? chatBlockComments.compose(userText) : userText;
    const goal = state.role === "main" && action !== "verification" && currentCapabilities().goal === true && asGoal === true;
    if (goal && (!text)) {
      inputFeedback.textContent = t("ui.describe.the.goal.you.want.to.achieve.for.example.make.the.attached.page.usable.on.mobile");
      inputFeedback.hidden = false;
      prompt.focus();
      return;
    }
    if ((!text && state.attachments.length === 0) || !state.capabilities || !state.runtimeAvailable) {
      return;
    }
    if (choiceAnswer === null && state.attachments.some(function (attachment) { return attachment.pending; })) {
      appendNotice("info", t("ui.preparing.image.attachments.please.send.again.shortly"));
      return;
    }
    const recovered = choiceAnswer === null && action === enterAction() && workflow === "normal" && !asGoal ? state.recoveredRequest : undefined;
    // Only a plain conductor-mode message is routed by the conductor queue; other actions keep their Main route.
    const conductorTarget = !docsAudit && action === "orchestrate" && !asGoal ? recovered?.conductorTarget || chatConductorUi.submissionTarget?.() : undefined;
    const targetError = docsAudit ? "" : chatConductorUi.submissionError?.(conductorTarget);
    if (targetError) { inputFeedback.textContent = targetError; inputFeedback.hidden = false; return; }
    if (!docsAudit && !recovered && workflow === "normal" && state.role === "main" && state.maestroMode) workflow = "maestro";
    // Shell-mode results go once with the next ordinary message (Human decision 2026-11-15); choice answers, document checks
    // and a recovered request carry none of their own. A result alone never reaches here: it is not composer content.
    const shellResults = submit.fanout ? submit.fanout.shellResults || []
      : choiceAnswer === null && !docsAudit && !recovered ? chatUserShell.takeShellResults() : [];
    const message = {
      id: recovered?.id || createId(),
      ...(conductorTarget ? { conductorTarget } : {}),
      text,
      attachments: (choiceAnswer === null ? state.attachments : []).map(function (attachment) {
        const { previewUri, pending, ...reference } = attachment;
        return reference;
      }),
      execution: recovered ? { ...recovered.execution, documentContext: chatEvidence.context() } : {
        ...(choiceAnswer === null && !docsAudit && chatEvidence.context() ? { documentContext: chatEvidence.context() } : {}),
        ...(docsAudit ? { docsAudit: true } : {}),
        ...(shellResults.length ? { shellResults } : {}),
        ...(intentAnswer ? { intentAnswer, conversationTarget: "current" } : {}),
        ...(interviewAnswer ? { interviewAnswer } : {}),
        ...(state.role === "main" ? { taskMode: action, businessMode: workflow } : {}),
        agentModels: state.role === "main" ? chatAgentSettings.effectiveChatModels() : undefined,
        agentPermissions: state.role === "main" ? Object.fromEntries(["main", "work", "verification"].map(role => [role, state.executionMode || "cli-default"])) : undefined,
        ...(state.role === "main" ? { workIsolation: workIsolationActive() } : {}),
        // The chat's permission mode is fixed with the message, so a queued message keeps the mode it was sent in.
        ...(docsAudit || typeof host.chatPermissions?.executionField !== "function" ? {} : host.chatPermissions.executionField()),
        ...(docsAudit ? {} : chatComposerInput?.executionField?.() || {}),
        // Preserve an explicit selection so the host can reject an unavailable
        // provider instead of silently falling back to another model. A direct message in performer mode works with
        // the performer (direct) settings; delegating actions keep the Conductor's. The values are fixed here, so a
        // later settings change never reaches a queued or running request.
        model: chatAgentSettings.sessionAgentValue("model", singleSettings(action)) || undefined,
        reasoningEffort: chatAgentSettings.sessionSupports("reasoning", singleSettings(action)) ? chatAgentSettings.sessionAgentValue("reasoningEffort", singleSettings(action)) || undefined : undefined,
        fast: chatAgentSettings.sessionSupports("fast", singleSettings(action)) && chatAgentSettings.sessionAgentValue("fast", singleSettings(action)) === true,
        goal,
        ...(goal ? { goalObjective: text } : {}),
        // While a request runs, the message is independent (another session answers now) unless the Human chose to
        // continue the running request. The choice applies to this one message. A conductor chat always goes through
        // its distributor queue: marking it "current" sent "5번에 …" sent during A04's turn to A04 (Human report 2026-11-09).
        ...(state.role === "main" && state.running && choiceAnswer === null && !intentAnswer && state.conductorChat !== true ? { conversationTarget: action === "direct" ? "current" : "new" } : {}),
        // Where a message goes (Human 2026-11-15, "특정 담당자에게 보내는건 멘션기능 있으니"): a message mentioning exactly
        // one session ("@A03") goes to it; else, while an interview is open, to the session conducting it, including a
        // clicked option (Human 2026-11-11; 2026-11-15, message 99af754c); else the router chooses. A resend of an
        // assigned message names its session.
        ...(submit.fanout ? { sessionTarget: submit.fanout.agentId, ...(submit.fanout.numbers.length > 1 ? { mentionGroup: submit.fanout.numbers } : {}),
          ...(submit.fanout.everyone ? { everyone: true } : {}) }
          : state.role === "main" && submit.resendTo ? { sessionTarget: submit.resendTo }
          : state.role === "main" && choiceAnswer === null && !intentAnswer && chatSessionMentions.target?.(userText)
            ? { sessionTarget: chatSessionMentions.target?.(userText) }
          : state.role === "main" && !intentAnswer && chatInterview.activeInterviewOwner?.()
            ? { sessionTarget: chatInterview.activeInterviewOwner?.(), interviewTarget: true } : {})
      }
    };
    const submittedAttachments = (choiceAnswer === null ? state.attachments : []).map(function (attachment) {
      const { pending, ...submitted } = attachment;
      return submitted;
    });
    chatInterview.recordSubmission?.(message);
    (state.pendingRequests ??= []).push({ ...message, submittedAt: new Date().toISOString(), attachments: submittedAttachments });
    if (!state.running) state.chatFeedback = undefined;
    if (choiceAnswer === null) state.recoveredRequest = undefined;
    if (choiceAnswer === null) {
      saveComposerSettings();
      state.draft = "";
      state.secureKeyReferences = [];
      state.attachments = [];
      if (!docsAudit) chatEvidence.clear();
      if (comments && !submit.fanout) chatBlockComments.clear();
      prompt.value = "";
    }
    host.followLatest = true;
    renderAll();
    resizePrompt();
    // With automatic scrolling OFF, sending leaves the reader where they are: the work tab's owner area shows the new
    // query and its progress (Human 2026-11-14, "엔터 쳤을때 자동으로 맨 아래로 되는것도 옵션이여야"). This replaces the
    // earlier one-time reveal on send (e17e6fa). With it ON, the timeline follows the new request as before.
    persist();
    vscode.postMessage({ type: "chat.send", ...message });
    return true;
  }

  return { submit, sendEditedMessage, openMessageEditor, regenerate, resendToSession };
};
