globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The host's messages about the conversation: binding, clearing, history pages, sessions, task results, agents
// and owner routes (split from chat.js at unit 30).
globalThis.AgentFactoryChat.conversationMessages = function (host) {
  "use strict";

  const {
    chatAgents, chatEvidence, chatHistory, chatNavigation, chatOutputPresenter, chatOwnerRoom, chatOwnerTarget, chatPendingQueue,
    chatRequestTracker, chatSessionTabs, chatStatusBar, chatTaskFlow, chatTimeline, persist, prompt, chatHelperDock,
    renderContractList, renderRunStatus, resetConversationState, resizePrompt, setConversationClearing, state,
    syncOwnerRoom, updateExecutionControl, updateModeControls, updateSendButton
  } = host;

  // A question rewound to its checkpoint goes back to the empty composer, so it can be changed and sent again.
  function restoreQuestion(runId) {
    const question = runId && state.timeline.find(item => item.type === "user" && (item.runId || item.submission?.runId) === runId);
    if (!question || question.secureInput || prompt.value.trim() || typeof question.text !== "string") return;
    prompt.value = question.text; state.draft = prompt.value;
    resizePrompt(); updateSendButton(); persist(false);
  }

  function receive(message) {
    switch (message.type) {
      case "chat.renamed":
        chatSessionTabs.renamed(message);
        break;
      case "session.bound":
        chatSessionTabs.bind(message);
        break;
      case "session.detached":
        // The runtime no longer has this session: forget the binding, keep the timeline the view still shows.
        if (message.agentId === state.agentId) {
          state.agentId = undefined;
          state.conversationId = undefined;
          state.historyNextBefore = undefined;
          state.historyFeedback = undefined;
          persist();
        }
        break;
      case "conversation.clearing":
        setConversationClearing(message.busy === true);
        break;
      case "conversation.cleared":
        if (typeof message.conversationId === "string" && message.conversationId) {
          const pendingRequests = state.pendingRequests;
          resetConversationState();
          state.pendingRequests = pendingRequests;
          state.conversationId = message.conversationId;
          // A reset conversation has no provider binding yet; release it before the capability refresh arrives.
          if (state.capabilities?.send?.sessionProvider) {
            const { sessionProvider, ...send } = state.capabilities.send;
            state.capabilities = { ...state.capabilities, send };
          }
          chatTimeline.renderAll();
          persist();
        }
        break;
      case "conversation.rebound":
        // The primary session alone started a new conversation; the timeline stays and later pages read under the new one.
        if (message.agentId === state.agentId && typeof message.conversationId === "string" && message.conversationId) {
          if (state.historyFeedback?.conversationId === state.conversationId) state.historyFeedback = { ...state.historyFeedback, conversationId: message.conversationId };
          state.conversationId = message.conversationId;
          state.contextUsedTokens = undefined;
          state.contextWindowTokens = undefined;
          chatStatusBar.renderStatusBar();
          persist();
        }
        break;
      case "conversation.edited": {
        const removed = new Set(message.undoneRuns);
        if (message.questionRunId) restoreQuestion(message.questionRunId);
        state.timeline = state.timeline.flatMap(item => {
          if (removed.has(item.runId || item.submission?.runId)) return [];
          if (!item.presentation) return [item];
          const runs = item.presentation.runs.filter(run => !removed.has(run.runId));
          return runs.length ? [{ ...item, presentation: { ...item.presentation, runs }, text: runs.map(run => run.text).filter(Boolean).join("\n\n") }] : [];
        });
        if (message.agentId === state.agentId) state.conversationId = message.conversationId;
        state.historyNextBefore = undefined;
        state.pendingDecisionRunId = undefined;
        chatTimeline.renderAll(); persist();
        break;
      }
      case "notes.draft.accepted":
        if (host.legacyNoteDraft?.id === message.id && host.legacyNoteDraft.scope === message.scope) { host.legacyNoteDraft = null; persist(); }
        break;
      case "contracts.list":
        host.contractListMessage = message;
        renderContractList();
        break;
      case "composer.evidence":
        chatEvidence.receive(message);
        prompt.focus();
        break;
      case "composer.reference":
        prompt.value = [prompt.value, message.text].filter(Boolean).join("\n\n");
        state.draft = prompt.value;
        resizePrompt(); updateSendButton(); persist(false); prompt.focus();
        break;
      case "project.tasks":
        if (!message.error) state.projectTasks = Array.isArray(message.entries) ? message.entries : [];
        if (host.contractListMessage) renderContractList();
        break;
      case "conversations.list":
        chatHistory.showConversationList(message);
        break;
      case "conversation.read.result":
        chatHistory.showSavedConversation(message);
        break;
      case "conversation.history":
        if (message.agentId === state.agentId && message.history &&
            message.history.conversationId === state.conversationId &&
            Array.isArray(message.history.messages)) {
          const loading = state.historyFeedback?.pending === true && state.historyFeedback.agentId === message.agentId && state.historyFeedback.conversationId === message.history.conversationId;
          const previousLength = state.timeline.length;
          let repaired = 0;
          // A session tab's page continues that session's history; the chat-wide cursor stays where it was.
          if (typeof message.session === "string") chatSessionTabs.historyReceived?.(message.session, message.history.nextBefore);
          else state.historyNextBefore = message.history.nextBefore;
          const restored = message.history.messages.filter(function (item) {
            return item && ["user", "assistant", "interview"].includes(item.type) &&
              typeof item.id === "string" && typeof item.runId === "string" && typeof item.text === "string";
          });
          // Shell-mode blocks are kept by the chat alone; a page of history merges beside them instead of replacing them.
          if (!state.timeline.some(function (item) { return ["user", "assistant", "interview", "activity", "shell"].includes(item.type); })) {
            state.timeline = restored;
          } else {
            const knownRuns = new Set(state.timeline.filter(item => !item.id?.startsWith("history-"))
              .map(item => item.runId).filter(Boolean));
            const knownIds = new Set(state.timeline.map(item => item.id));
            // A cached history user does not prove its answer was cached too.
            // Insert missing history beside its recorded neighbors, preserving
            // the ordering of live entries and already restored messages.
            if (new Set(restored.map(item => item.id)).size === restored.length) {
              // Link existing records once and insert beside recorded anchors.
              // Searching/copying the remaining history per message is quadratic.
              const head = {};
              let tail = head;
              const nodes = new Map();
              for (const item of state.timeline) {
                const node = { item, previous: tail };
                tail.next = node; tail = node;
                if (!nodes.has(item.id)) nodes.set(item.id, node);
              }
              const following = [];
              let next;
              for (let index = restored.length - 1; index >= 0; index--) {
                following[index] = next;
                if (nodes.has(restored[index].id)) next = nodes.get(restored[index].id);
              }
              let preceding;
              for (let index = 0; index < restored.length; index++) {
                const item = restored[index];
                if (knownIds.has(item.id)) { preceding = nodes.get(item.id); continue; }
                if (knownRuns.has(item.runId)) continue;
                const before = following[index];
                const previous = before ? before.previous : preceding || head;
                const node = { item, previous, next: previous.next };
                if (node.next) node.next.previous = node;
                previous.next = node;
                nodes.set(item.id, node); knownIds.add(item.id); preceding = node;
              }
              const merged = [];
              for (let node = head.next; node; node = node.next) merged.push(node.item);
              state.timeline = merged;
            } else {
              // Preserve the legacy ordering contract for duplicate record IDs.
              for (let index = 0; index < restored.length; index += 1) {
                const item = restored[index];
                if (knownIds.has(item.id) || knownRuns.has(item.runId)) continue;
                const following = restored.slice(index + 1).find(next => knownIds.has(next.id));
                const preceding = restored.slice(0, index).reverse().find(previous => knownIds.has(previous.id));
                const position = following ? state.timeline.findIndex(entry => entry.id === following.id)
                  : preceding ? state.timeline.findIndex(entry => entry.id === preceding.id) + 1 : 0;
                state.timeline.splice(position, 0, item);
                knownIds.add(item.id);
              }
            }
            // Repair raw or partially separated history only when the exact
            // captured request matches. Live messages remain untouched.
            const byId = new Map(restored.map(function (item) { return [item.id, item]; }));
            const imageResults = new Map(restored.filter(item => item.type === "assistant" && item.images?.length).map(item => [item.runId, item.images]));
            state.timeline = state.timeline.map(function (item) {
              const replacement = byId.get(item.id);
              // A cached history record learns the session it came from when the same record arrives again.
              if (replacement?.agentId && !item.agentId && item.runId === replacement.runId && (item.type === "user" || item.type === "assistant" || item.type === "interview")) {
                item = { ...item, agentId: replacement.agentId };
              }
              if (item.presentation?.runs?.some(run => !run.images?.length && imageResults.has(run.runId))) {
                repaired++;
                return { ...item, presentation: { ...item.presentation, runs: item.presentation.runs.map(run =>
                  run.images?.length || !imageResults.has(run.runId) ? run : { ...run, images: imageResults.get(run.runId), imageDelivery: "pending" }) } };
              }
              if (item.type === "assistant" && !item.streaming && imageResults.has(item.runId) && !item.images?.length) {
                repaired++;
                return { ...item, images: imageResults.get(item.runId) };
              }
              if (item.type === "user" && item.id?.startsWith("history-user-") &&
                replacement?.submission && item.text !== replacement.text &&
                item.text + (item.submission?.guidance || "") ===
                  (replacement.capturedRequest || replacement.text + (replacement.submission.guidance || ""))) {
                repaired++;
                return replacement;
              }
              return item;
            });
          }
          if (loading) {
            const count = Math.max(0, state.timeline.length - previousLength) + repaired;
            state.historyFeedback = { phase: count ? "received" : "unchanged", count };
          }
          // The older page joins the top of the mounted window where the reader is reading (timeline.js).
          if (state.historyBrowsing && restored.length) chatTimeline.olderHistoryArrived();
          state.historyBrowsing = false;
          chatTimeline.scheduleTimelineRender();
          host.chatHelperSession?.helperHistoryReceived?.();
          updateModeControls();
          persist(false);
          chatRequestTracker.historyLoaded();
        }
        break;
      case "timeline.forget": {
        // A session that left this conductor chat as a single (사용자님 2026-12-05): its questions and answers show in its
        // own chat now, so this chat no longer shows them.
        const runs = new Set(Array.isArray(message.runIds) ? message.runIds : []);
        state.timeline = state.timeline.filter(item => item.agentId !== message.agentId && !(item.runId && runs.has(item.runId)));
        chatTimeline.scheduleTimelineRender();
        persist(false);
        break;
      }
      case "sessions.open":
        chatNavigation.openSessionMenu();
        break;
      case "sessions.list":
        chatHistory.receiveSessions(message);
        break;
      case "task.stop.result":
        chatTaskFlow.finishTaskStop(message);
        break;
      case "task.delete.result":
        chatTaskFlow.finishTaskDelete(message);
        chatTimeline.scheduleTimelineRender();
        break;
      case "helper.reveal":
        // A helper notification's action (single-uiux L): the helper dock selects that helper.
        if (!chatHelperDock.select("helper:" + message.loopId, { reveal: true, read: true })) chatHelperDock.select(message.agentId, { reveal: true, read: true });
        break;
      case "agents.list":
        state.workUnitsKnown = Array.isArray(message.agents);
        state.agentsLoading = false;
        if (Array.isArray(message.workflows)) {
          // A temporarily incomplete session discovery must not erase accepted history.
          const key = snapshot => snapshot.loopId || snapshot.workflow?.id;
          const snapshots = new Map((message.workflowsComplete ? [] : state.workflows || []).map(snapshot => [key(snapshot), snapshot]));
          for (const snapshot of message.workflows) {
            snapshots.set(key(snapshot), snapshot);
            // The decision took effect once the loop left its stop; a refresh of the same stop changes nothing.
            if (snapshot.status !== "needs-human-decision") chatTaskFlow.workflowDecisionsPending.delete(snapshot.loopId);
          }
          state.workflows = [...snapshots.values()].slice(-100);
          if (message.workflowsComplete) state.taskFlows = (state.taskFlows || []).filter(flow => !flow.engine);
        }
        // Each owner's helpers numbered by first dispatch, read from the same loops as the work tab (A04-1, A04-2).
        if (message.helperNumbers && typeof message.helperNumbers === "object") state.helperNumbers = message.helperNumbers;
        state.childAgents = Array.isArray(message.agents) ? message.agents.filter(chatAgents.isChildAgent) : [];
        state.workUnits = chatAgents.summarizeChildAgents(state.childAgents);
        chatAgents.renderAgentsList();
        chatHelperDock.render();
        renderRunStatus();
        chatTimeline.scheduleTimelineRender();
        chatStatusBar.renderStatusBar();
        persist(false);
        break;
      case "execution.updated":
        state.executionMode = message.mode;
        updateExecutionControl();
        chatStatusBar.renderStatusBar();
        break;
      case "chat.sessions":
        chatSessionTabs.receive(message.sessions);
        chatOwnerTarget?.receive(message.target);
        syncOwnerRoom();
        break;
      case "conductor.target.result":
        chatOwnerTarget?.result(message);
        break;
      case "session.added": {
        // The owner window added a session: its first message is written to it by a mention (Human 2026-11-15), so the
        // composer starts with "@A07 " unless it already names that session.
        const mention = chatSessionTabs.added?.(message.agentId, message.number);
        if (mention && state.role === "main" && !prompt.value.includes(mention.trim())) {
          chatSessionTabs.showRoom?.(false);
          prompt.value = mention + prompt.value.replace(/^\s+/, "");
          prompt.dispatchEvent(new Event("input", { bubbles: true }));
          prompt.focus(); prompt.setSelectionRange(prompt.value.length, prompt.value.length);
        }
        break;
      }
      case "owners.room.show":
        // The owner window's 대화방 button opens the owners' room in place of the conversation.
        chatSessionTabs.showRoom?.(true);
        break;
      case "owners.room.result":
      case "direct.result":
        chatOwnerRoom?.receive(message);
        break;
      case "chat.reservations":
        chatOwnerRoom?.receiveReservations?.(message.reservations);
        break;
      case "chat.route":
        if (chatOutputPresenter.receiveRoute(message.route)) {
          chatPendingQueue.renderPendingQueue();
          renderRunStatus();
          chatStatusBar.renderStatusBar();
          chatTimeline.scheduleTimelineRender();
          persist(false);
        }
        break;
      default:
        return false;
    }
    return true;
  }

  return { receive };
};
