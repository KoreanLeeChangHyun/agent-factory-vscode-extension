globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
/**
 * The composer's sending (migration unit E1, chat-queue): submit, the message editor's resend and an `@이름` mention of
 * another owner. Each sent message enters `state.pendingRequests`, which `chat/pending-queue.js` shows until the host
 * confirms, rejects or starts it.
 */
globalThis.AgentFactoryChat.composer = function (host) {
  "use strict";

  const {
    state, t, vscode, prompt, inputFeedback, chatBlockComments,
    chatOwnerMentions, chatUserShell, chatInterview, chatWorkUnits, chatEvidence,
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

  /**
   * A message naming exactly one other owner with "@이름" (사용자님 2026-12-20, answer "3") goes to that owner: the plugin
   * records it in both owners' one-to-one conversation and queues it for that owner, whose chat answers it. This chat
   * shows the sent mention when the host confirms it. Files go with attach and drag-and-drop only, and a mention carries
   * none, so a draft with attachments is not sent as a mention.
   */
  function sendMention(owner, text) {
    if (state.attachments.length) { inputFeedback.textContent = t("ownerMentions.attachments"); inputFeedback.hidden = false; prompt.focus(); return false; }
    const id = createId();
    state.pendingMentions ??= {};
    state.pendingMentions[id] = { to: owner.agentId, name: owner.name, text };
    inputFeedback.hidden = true;
    vscode.postMessage({ type: "owner.mention", to: owner.agentId, text, messageId: id });
    state.draft = "";
    prompt.value = "";
    resizePrompt(); persist(); renderAll();
    return true;
  }

  function submit(action = "direct", workflow = "normal", asGoal = false, choiceAnswer = null, docsAudit = false, intentAnswer = undefined, interviewAnswer = undefined) {
    // "/clear", "/compact" … run in the chat instead of reaching the provider, as Claude Code runs them (design-main-chat 27.1).
    if (choiceAnswer === null && !docsAudit && intentAnswer === undefined && !asGoal && chatComposerInput?.intercept?.(prompt.value)) return;
    const mentionable = choiceAnswer === null && !docsAudit && intentAnswer === undefined && state.role === "main" && !asGoal;
    if (mentionable) {
      const draft = prompt.value.trim(), mentioned = chatOwnerMentions?.targets?.(draft) || [];
      if (mentioned.length > 1) { inputFeedback.textContent = t("ownerMentions.one"); inputFeedback.hidden = false; prompt.focus(); return; }
      if (mentioned.length === 1) return sendMention(mentioned[0], draft);
    }
    // An open interview takes the reply.
    if (!intentAnswer && action === "direct" && workflow === "normal" && !asGoal && !docsAudit) intentAnswer = chatInterview.pendingIntentAnswer();
    // A helper's chat is for viewing: instructions go through its owner. Answers to a helper's own question still pass.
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
    if (!docsAudit && !recovered && workflow === "normal" && state.role === "main" && state.maestroMode) workflow = "maestro";
    // Shell-mode results go once with the next ordinary message (Human decision 2026-11-15); choice answers, document checks
    // and a recovered request carry none of their own. A result alone never reaches here: it is not composer content.
    const shellResults = choiceAnswer === null && !docsAudit && !recovered ? chatUserShell.takeShellResults() : [];
    const message = {
      id: recovered?.id || createId(),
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
        // the owner's (direct) settings. The values are fixed here, so a later settings change never reaches a queued or
        // running request.
        model: chatAgentSettings.sessionAgentValue("model", singleSettings(action)) || undefined,
        reasoningEffort: chatAgentSettings.sessionSupports("reasoning", singleSettings(action)) ? chatAgentSettings.sessionAgentValue("reasoningEffort", singleSettings(action)) || undefined : undefined,
        fast: chatAgentSettings.sessionSupports("fast", singleSettings(action)) && chatAgentSettings.sessionAgentValue("fast", singleSettings(action)) === true,
        goal,
        ...(goal ? { goalObjective: text } : {}),
        // While a request runs, the message is independent (another session answers now) unless the Human chose to
        // continue the running request. The choice applies to this one message.
        ...(state.role === "main" && state.running && choiceAnswer === null && !intentAnswer ? { conversationTarget: action === "direct" ? "current" : "new" } : {})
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
      if (comments) chatBlockComments.clear();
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

  return { submit, sendEditedMessage, openMessageEditor, regenerate };
};
