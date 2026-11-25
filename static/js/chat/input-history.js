globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Terminal-style recall: the previous/next input keys replace an empty composer with this chat's earlier messages while
// the caret is on the first/last line. Text the Human has typed is never replaced: then the keys only move the caret
// (Human 2026-11-13, message 160718e0: "이미 대화 입력 한 상태에서는 그게 동작 되면 안되지").
globalThis.AgentFactoryChat.inputHistory = function (host) {
  "use strict";

  const { prompt, state, t, questions, secureMessage, onDraftChanged } = host;
  // A sent message's recorded text can end with the shell-mode block its session received; recall shows what was typed.
  const visibleText = host.visibleText || (text => text);
  // One browsing pass: a snapshot of the entries, the position in it and the text it last put in the composer.
  let entries = [], position = 0, draft = "", applied;

  // Oldest first: sent messages in the timeline, then queued ones not started yet. Secure inputs, empty
  // continuations and attachment-only placeholders are not recalled; a repeat of the previous entry is skipped.
  function collect() {
    const texts = [];
    const add = text => { if (typeof text === "string" && text.trim() && texts.at(-1) !== text) texts.push(text); };
    const shown = new Set();
    for (const event of questions()) {
      shown.add(event.id);
      if (secureMessage(event)) continue;
      const attachments = Array.isArray(event.attachments) ? event.attachments : [];
      if (attachments.length && event.text === attachments.map(item => t("ui.attachments.c53076") + item.name).join("\n")) continue;
      add(visibleText(event.text));
    }
    for (const request of state.pendingRequests || []) {
      if (!shown.has(request.id) && request.secureInput !== true) add(request.text);
    }
    return texts;
  }

  function atEdge(offset) {
    if (prompt.selectionStart !== prompt.selectionEnd) return false;
    return offset < 0 ? !prompt.value.slice(0, prompt.selectionStart).includes("\n")
      : !prompt.value.slice(prompt.selectionEnd).includes("\n");
  }

  // Returns true when the key recalled an entry; otherwise the caret moves as usual.
  function move(offset) {
    if (prompt.disabled || prompt.readOnly || !atEdge(offset)) return false;
    // Typing, sending or returning to the draft ends a pass; the next key starts from the newest entry again.
    if (position >= entries.length || prompt.value !== applied) {
      // A pass starts only from an empty composer; a recalled entry the Human edited counts as typed text too.
      if (prompt.value.trim()) return false;
      entries = collect();
      position = entries.length;
      draft = prompt.value;
    }
    const next = position + offset;
    if (next < 0 || next > entries.length) return false;
    position = next;
    applied = position === entries.length ? draft : entries[position];
    prompt.value = applied;
    prompt.setSelectionRange(applied.length, applied.length);
    onDraftChanged();
    return true;
  }

  return { move };
};
