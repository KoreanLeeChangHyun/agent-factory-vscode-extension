globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Which session asked an interview question and whether the Human has written to it since. A conductor chat has many
// owner sessions, so the interview box (interview.js) asks these before it opens or closes a question's choices.
globalThis.AgentFactoryChat.interviewOwners = function (host) {
  "use strict";

  const { state, interviewOwner, questionOf } = host;
  // The owner session an answer of a conductor chat came from: its own agent, the run's recorded owner, or the route of the
  // message it answers.
  function conductorOwner(event) {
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
  // Whether the Human has written to that owner since, or a message to it is waiting: only that closes its choices.
  function ownerMovedOn(owner, position) {
    return state.timeline.slice(position + 1).some(item => item.type === "user" && messageOwner(item) === owner)
      || (state.pendingRequests || []).some(item => item.execution?.sessionTarget === owner);
  }
  // The session that asked a question: the bound intent, the answer's run, or the message the answer replies to.
  function questionOwner(event) {
    if (typeof event.question?.intent?.agentId === "string") return event.question.intent.agentId;
    if (event.outputParentId) {
      const parent = state.timeline.find(item => item.id === event.outputParentId);
      const run = parent?.presentation?.runs.find(item => item.runId === event.runId);
      return run?.agentId || (run?.messageIds || []).map(id => messageOwner(state.timeline.find(item => item.id === id) || { id })).find(Boolean)
        || (parent ? conductorOwner(parent) : undefined);
    }
    return conductorOwner(event) || interviewOwner([{ event, question: questionOf(event) || {} }]);
  }
  // The asker of the question being checked, kept while the timeline and its assignments are unchanged: a decision scan
  // asks it once per later message.
  let askerCache;
  function askerOf(event) {
    const key = [event, state.timeline, state.timeline.length, state.messageRoutes];
    if (!askerCache || askerCache.key.some((value, index) => value !== key[index])) askerCache = { key, owner: questionOwner(event) };
    return askerCache.owner;
  }
  // A conductor chat question stays answerable while other owners work, messages wait for them or messages are not yet
  // assigned; an answer, a later message to the same owner, or one waiting for it closes it. With its owner unknown only
  // an answer closes it.
  function conductorChoiceOpen(event, owner, position) {
    return position >= 0 && !event.choiceAnswer && Boolean(state.runtimeAvailable) && !(owner && ownerMovedOn(owner, position));
  }

  return { messageOwner, ownerMovedOn, questionOwner, askerOf, conductorChoiceOpen };
};
