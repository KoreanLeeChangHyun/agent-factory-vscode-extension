// Following the latest message (refactoring unit E4, moved from chat.js): whether the timeline keeps the bottom in view,
// the reader's anchor while not following, the jump-to-latest button with its count of unseen messages, and the
// automatic-scroll toggle. Whether it follows (`followLatest`), the anchor and the jump target stay in chat.js, which
// other features change, and are read here through `host`. `start` adds the listeners where chat.js used to.
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.scrollFollow = function (host) {
  "use strict";

  const { persist, t, timeline, jumpToBottom, prompt, autoScrollButton, autoScrollState, chatTimeline, state } = host;
  let timelineViewportHeight;
  let timelineScrollTop = 0;
  let timelineScrollHeight = 0;
  // The conductor chat leaves the transcript's position to the reader and the browser's own scroll anchoring: no following
  // and no anchor correction (Human 2026-11-15: "지휘자에 대해서 스크롤 조작 스크립트를 전부 제거 하면 안되나?"). Only the
  // reader's own actions move it there (the jump button, revealing a query from the work view, page buttons).
  function readerOwnsScroll() { return state.role === "main" && state.conductorChat === true; }
  function followingLatest() { return state.autoScroll && host.followLatest && !readerOwnsScroll(); }
  function captureAnchor() {
    const top = timeline.getBoundingClientRect().top;
    let across;
    for (const node of timeline.children) {
      if (!node.classList.contains("message")) continue;
      const box = node.getBoundingClientRect();
      if (box.top >= top - 1) return { element: node, offset: box.top - top, scrollTop: timeline.scrollTop };
      if (!across && box.bottom > top + 1) across = { element: node, offset: box.top - top, scrollTop: timeline.scrollTop };
    }
    return across;
  }
  function keepAnchor(anchor) {
    if (!anchor?.element.isConnected) return;
    const shift = anchor.element.getBoundingClientRect().top - timeline.getBoundingClientRect().top - anchor.offset;
    if (Math.abs(shift) < 1) return;
    timeline.scrollTop += shift;
    // The correction is not the reader scrolling; the scroll handler must not read it as leaving or reaching the bottom.
    timelineScrollTop = timeline.scrollTop; timelineScrollHeight = timeline.scrollHeight;
  }
  const sizedMessages = new WeakSet();
  const messageSizes = new ResizeObserver(() => {
    if (readerOwnsScroll() || (state.autoScroll && host.followLatest)) return;
    // A position moved since the anchor was taken (a question opened with scrollIntoView, a jump) is where the reader now
    // is: sizes can settle there before the scroll event retakes the anchor, and correcting to the old anchor pulled the
    // view back (reproduced 2026-11-15, conversation-scale question navigation).
    if (!chatTimeline.hasTranscriptSelection() && host.readerAnchor && Math.abs(timeline.scrollTop - host.readerAnchor.scrollTop) < 1) keepAnchor(host.readerAnchor);
    host.readerAnchor = captureAnchor();
  });
  function updateJumpToBottom() {
    const hidden = timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop <= 24;
    if (jumpToBottom.hidden !== hidden) jumpToBottom.hidden = hidden;
    if (hidden) countNewMessages(0);
  }
  // While the reader is away from the bottom, newly added timeline entries are counted on the jump button.
  let unseenMessages = 0;
  // Re-rendering moves existing entries; only an entry never seen before counts as new.
  const seenMessages = new WeakSet();
  // A streamed or changed message is re-rendered as a new element; the conductor count goes by message id.
  const seenMessageIds = new Set();
  function countNewMessages(value) {
    if (!value) for (const node of timeline.querySelectorAll(":scope > .message")) { seenMessages.add(node); if (node.dataset.id) seenMessageIds.add(node.dataset.id); }
    if (value === unseenMessages) return;
    unseenMessages = value;
    jumpToBottom.dataset.count = value ? String(value) : "";
    const name = value ? t("ui.new.messages.jump", value) : t("ui.jump.to.latest.message");
    jumpToBottom.setAttribute("aria-label", name);
    jumpToBottom.title = name;
  }
  function pauseFollowingLatest() {
    cancelAnimationFrame(host.autoScrollFrame);
    host.followLatest = false;
    updateAutoScrollControl();
    // Count only what arrives after the reader starts reading upward. Without following (the conductor chat), messages
    // already counted below the reader are still unread.
    if (!readerOwnsScroll()) countNewMessages(0);
  }
  let submissionRevealPending = false;
  function revealSubmittedMessage() {
    submissionRevealPending = true;
    timeline.scrollTop = timeline.scrollHeight;
    timelineScrollTop = timeline.scrollTop;
    timelineScrollHeight = timeline.scrollHeight;
    // Content visibility replaces estimated heights over subsequent paints. Correct only
    // this submission's short layout settling period, and respect any reader pause.
    let frames = 4;
    function settleSubmission() {
      if (host.followLatest && !chatTimeline.hasTranscriptSelection() && timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop > 1) {
        timeline.scrollTop = timeline.scrollHeight;
      }
      if (--frames > 0) requestAnimationFrame(settleSubmission);
      else submissionRevealPending = false;
    }
    requestAnimationFrame(settleSubmission);
  }
  let jumpToBottomFrame;
  function updateAutoScrollControl() {
    // The conductor chat has no automatic scrolling to switch, so its toggle is not shown; its transcript uses browser anchoring.
    const readerOwned = readerOwnsScroll();
    if (autoScrollButton.hidden !== readerOwned) autoScrollButton.hidden = readerOwned;
    if (timeline.classList.contains("reader-scroll") !== readerOwned) timeline.classList.toggle("reader-scroll", readerOwned);
    const following = followingLatest();
    const status = following ? t("ui.following.latest.messages") : t("ui.paused.jump.to.the.bottom.to.resume");
    const label = state.autoScroll
      ? t("ui.auto.scroll.on") + status + t("ui.click.to.turn.off")
      : t("ui.auto.scroll.off.click.to.jump.to.the.latest.content.and.turn.on");
    // Scroll and resize can repeat the same state; retain its existing DOM.
    if (autoScrollButton.title !== label) autoScrollButton.title = label;
    if (autoScrollButton.getAttribute("aria-label") !== label) autoScrollButton.setAttribute("aria-label", label);
    const pressed = String(state.autoScroll);
    if (autoScrollButton.getAttribute("aria-pressed") !== pressed) autoScrollButton.setAttribute("aria-pressed", pressed);
    autoScrollState.toggleAttribute("hidden", !state.autoScroll);
    if (autoScrollState.getAttribute("aria-label") !== status) autoScrollState.setAttribute("aria-label", status);
    const displayState = following ? "following" : "paused";
    if (autoScrollState.dataset.state !== displayState) autoScrollState.dataset.state = displayState;
    const path = autoScrollState.querySelector("path");
    const shape = following ? "m6 5 6 6 6-6m-12 8 6 6 6-6" : "M8 5v14M16 5v14";
    if (path.getAttribute("d") !== shape) path.setAttribute("d", shape);
  }

  // The listeners and observers, added at the point of chat.js's startup where they always were.
  function start() {
    new MutationObserver(function (records) {
      // Entries that arrive while the timeline still follows the latest one are read in place, not unseen.
      // Without following (the conductor chat), entries placed below the visible area are unseen even when the reader was at
      // the bottom.
      if (readerOwnsScroll()) {
        const bottom = timeline.getBoundingClientRect().bottom;
        let below = 0;
        for (const record of records) for (const node of record.addedNodes) {
          if (node.nodeType !== 1 || !node.classList?.contains("message") || seenMessages.has(node) || seenMessageIds.has(node.dataset.id)) continue;
          seenMessages.add(node);
          if (node.dataset.id) seenMessageIds.add(node.dataset.id);
          // The same 24px as the jump button's notion of the bottom: an entry starting in the bottom padding is not yet read.
          if (node.getBoundingClientRect().top >= bottom - 24) below++;
        }
        if (below) countNewMessages(unseenMessages + below);
        return;
      }
      if (jumpToBottom.hidden || followingLatest()) { for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1) seenMessages.add(node); return; }
      let added = 0;
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType !== 1 || !node.classList?.contains("message") || seenMessages.has(node)) continue;
        seenMessages.add(node);
        added++;
      }
      if (added) countNewMessages(unseenMessages + added);
    }).observe(timeline, { childList: true });
    jumpToBottom.addEventListener("click", function () {
      host.followLatest = true;
      updateAutoScrollControl();
      timeline.scrollTop = timeline.scrollHeight;
      prompt.focus({ preventScroll: true });
      updateJumpToBottom();
    });
    // Upward input pauses before the browser applies it, so a pending render cannot pull the reader down.
    timeline.addEventListener("wheel", function (event) {
      if (event.deltaY < 0 && timeline.scrollTop > 0) pauseFollowingLatest();
    }, { passive: true });
    timeline.addEventListener("keydown", function (event) {
      if (event.target.closest("input, textarea, select, [contenteditable]")) return;
      if (["ArrowUp", "PageUp", "Home"].includes(event.key) || (event.key === " " && event.shiftKey)) pauseFollowingLatest();
    });
    timeline.addEventListener("scroll", function () {
      const top = timeline.scrollTop;
      const viewportHeight = timeline.clientHeight;
      const contentHeight = timeline.scrollHeight;
      const distance = contentHeight - viewportHeight - top;
      if (chatTimeline.hasTranscriptSelection()) {
        // A queued scroll event at the bottom must not undo the reader's selection pause.
        host.followLatest = false;
      } else if (top < timelineScrollTop && distance > 1 && !(submissionRevealPending && contentHeight !== timelineScrollHeight)) {
        // Only moving up away from the bottom is a reader leaving it (scrollbar drag, find); clamping keeps the bottom.
        host.followLatest = false;
      } else if (distance <= 24 && timelineViewportHeight === viewportHeight && (host.followLatest || (top > timelineScrollTop && contentHeight === timelineScrollHeight))) {
        // Returning to the bottom resumes following. A layout change can emit this before ResizeObserver runs.
        host.followLatest = true;
      }
      // Content that grew below an unmoved position is not a reader leaving the bottom: the follow intent stays as it was.
      // Deciding it from the distance alone paused following on the first streamed chunk (reproduced 2026-11-08).
      timelineScrollTop = top;
      timelineScrollHeight = contentHeight;
      host.readerAnchor = readerOwnsScroll() ? undefined : captureAnchor();
      updateAutoScrollControl();
      const hidden = distance <= 24;
      if (jumpToBottom.hidden !== hidden) jumpToBottom.hidden = hidden;
      if (hidden) countNewMessages(0);
    }, { passive: true });
    timeline.addEventListener("toggle", updateJumpToBottom, true);
    timeline.addEventListener("load", updateJumpToBottom, true);
    timelineViewportHeight = timeline.clientHeight;
    new ResizeObserver(function () {
      timelineViewportHeight = timeline.clientHeight;
      if (followingLatest() && !chatTimeline.hasTranscriptSelection()) timeline.scrollTop = timeline.scrollHeight;
      updateAutoScrollControl();
      updateJumpToBottom();
    }).observe(timeline);
    // Entries also grow without a render (highlighting, images, opened rows); following keeps the bottom for them too.
    const timelineContentObserver = new ResizeObserver(function () {
      if (followingLatest() && !chatTimeline.hasTranscriptSelection() && timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop > 1) timeline.scrollTop = timeline.scrollHeight;
      updateJumpToBottom();
    });
    for (const child of timeline.children) timelineContentObserver.observe(child);
    new MutationObserver(function (records) {
      for (const record of records) {
        if (record.target !== timeline) continue;
        for (const node of record.addedNodes) if (node.nodeType === 1) timelineContentObserver.observe(node);
        for (const node of record.removedNodes) if (node.nodeType === 1) timelineContentObserver.unobserve(node);
      }
      // Reading the scroll position forces a layout of the whole timeline; streaming and highlighting
      // mutate it many times per frame, so measure once in the next frame instead of after every batch.
      if (jumpToBottomFrame === undefined) jumpToBottomFrame = requestAnimationFrame(function () {
        jumpToBottomFrame = undefined;
        updateJumpToBottom();
      });
    }).observe(timeline, { childList: true, subtree: true, characterData: true });
    updateJumpToBottom();
    autoScrollButton.addEventListener("click", function () {
      state.autoScroll = !state.autoScroll;
      cancelAnimationFrame(host.autoScrollFrame);
      if (state.autoScroll) {
        host.followLatest = true;
        timeline.scrollTop = timeline.scrollHeight;
      }
      updateAutoScrollControl();
      persist();
    });
  }

  return { start, readerOwnsScroll, followingLatest, captureAnchor, keepAnchor, sizedMessages, messageSizes, updateJumpToBottom, revealSubmittedMessage, updateAutoScrollControl };
};
