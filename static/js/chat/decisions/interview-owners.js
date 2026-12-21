globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Which session asked an interview question (interview.js asks it to bind an answer to its session).
globalThis.AgentFactoryChat.interviewOwners = function (host) {
  "use strict";

  const { state, interviewOwner, questionOf } = host;
  // The session an answer came from: its own agent, the run's recorded owner, or the route of the message it answers.
  function answerOwner(event) {
    if (event.agentId) return event.agentId;
    for (const item of state.timeline) for (const run of item.presentation?.runs || []) if (run.runId === event.runId && run.agentId) return run.agentId;
    const position = state.timeline.indexOf(event);
    for (let index = position - 1; index >= 0; index--) {
      const item = state.timeline[index];
      if (item.type !== "user") continue;
      if (item.submission?.runId && item.submission.runId !== event.runId) continue;
      return item.agentId || state.messageRoutes?.[item.id]?.agentId || item.submission?.sessionTarget;
    }
    return undefined;
  }
  // The session a Human message went to, once known: its own agent, its assignment, or its mention.
  function messageOwner(item) {
    return item.agentId || state.messageRoutes?.[item.id]?.agentId || item.submission?.sessionTarget;
  }
  // The session that asked a question: the bound intent, the answer's run, or the message the answer replies to.
  function questionOwner(event) {
    if (typeof event.question?.intent?.agentId === "string") return event.question.intent.agentId;
    if (event.outputParentId) {
      const parent = state.timeline.find(item => item.id === event.outputParentId);
      const run = parent?.presentation?.runs.find(item => item.runId === event.runId);
      return run?.agentId || (run?.messageIds || []).map(id => messageOwner(state.timeline.find(item => item.id === id) || { id })).find(Boolean)
        || (parent ? answerOwner(parent) : undefined);
    }
    return answerOwner(event) || interviewOwner([{ event, question: questionOf(event) || {} }]);
  }
  return { questionOwner };
};
