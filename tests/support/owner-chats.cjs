// Owner window fixtures that were written for the removed conductor chat (one chat with several numbered owner
// sessions) in the current shape: one owner chat per session (사용자님 2026-12-20, message 435c57af). The first session
// keeps the chat's id; the others get `<chatId>-<agentId>`. Routes without an owner stay with the first session.
function pick(record, agentId) {
  return record && Object.hasOwn(record, agentId) ? { [agentId]: record[agentId] } : {};
}

function ownerChats(chats) {
  return chats.flatMap(chat => {
    if (chat?.sessionRole !== 'conductor') return [chat];
    const numbers = chat.sessionNumbers || {};
    const routes = chat.routes || [], outputs = chat.outputs || [];
    const agents = [...new Set([...Object.keys(numbers), ...Object.keys(chat.sessionLabels || {}), ...routes.map(route => route.agentId),
      ...outputs.flatMap(output => output.runs || []).map(run => run.agentId)].filter(Boolean))];
    if (!agents.length) return [{ ...chat, sessionRole: 'soloist' }];
    return agents.map((agentId, index) => {
      const own = routes.filter(route => route.agentId === agentId || (index === 0 && !route.agentId));
      const ids = new Set(own.map(route => route.messageId));
      const closed = chat.closedSessions;
      return {
        ...chat,
        chatId: index === 0 ? chat.chatId : chat.chatId + '-' + agentId,
        sessionRole: 'soloist',
        sessionNumbers: pick(numbers, agentId),
        sessionLabels: pick(chat.sessionLabels, agentId),
        ...(closed ? { closedSessions: Array.isArray(closed) ? closed.filter(id => id === agentId) : pick(closed, agentId) } : {}),
        routes: own,
        outputs: outputs.map(output => ({ ...output, runs: (output.runs || []).filter(run => run.agentId === agentId) })).filter(output => output.runs.length),
        ...(chat.acknowledged ? { acknowledged: Object.fromEntries(Object.entries(chat.acknowledged).filter(([id]) => ids.has(id))) } : {})
      };
    });
  });
}

module.exports = { ownerChats };
