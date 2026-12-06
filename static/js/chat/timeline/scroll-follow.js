// Following the latest message (refactoring unit E4, moved from chat.js): whether the timeline keeps the bottom in view,
// the reader's anchor while not following, the jump-to-latest button with its count of unseen messages, and the
// automatic-scroll toggle. Whether it follows (`followLatest`), the anchor and the jump target stay in chat.js, which
// other features change, and are read here through `host`. `start` adds the listeners where chat.js used to. The mounted
// window of a long conversation (`timelineWindow`, below) moves with the same scrolling.
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.scrollFollow = function (host) {
  "use strict";

  const { persist, t, timeline, jumpToBottom, prompt, autoScrollButton, autoScrollState, chatTimeline, state } = host;
  let timelineViewportHeight;
  let timelineScrollTop = 0;
  let timelineScrollHeight = 0;
  // The conductor chat leaves the transcript's position to the reader and the browser's own scroll anchoring: no following
  // and no anchor correction (Human 2026-11-15: "지휘자에 대해서 스크롤 조작 스크립트를 전부 제거 하면 안되나?"). Only the
  // reader's own actions move it there (the jump button, revealing a query from the work view, the quick jump).
  function readerOwnsScroll() { return state.role === "main" && state.conductorChat === true; }
  function followingLatest() { return state.autoScroll && host.followLatest && !readerOwnsScroll(); }
  // The scroll handler passes the position and height it already read: each read can force a layout of the whole page.
  function captureAnchor(scrollTop = timeline.scrollTop, scrollHeight = timeline.scrollHeight) {
    const top = timeline.getBoundingClientRect().top;
    let across;
    for (const node of timeline.children) {
      if (!node.classList.contains("message")) continue;
      const box = node.getBoundingClientRect();
      if (box.top >= top - 1) return { element: node, offset: box.top - top, scrollTop, scrollHeight };
      if (!across && box.bottom > top + 1) across = { element: node, offset: box.top - top, scrollTop, scrollHeight };
    }
    return across;
  }
  // `settled`: the content changed without the reader (the mounted window moved), so the next scroll is judged from here;
  // reaching the bottom right after the latest messages attached resumes following.
  function keepAnchor(anchor, settled) {
    if (!anchor?.element.isConnected) return;
    const shift = anchor.element.getBoundingClientRect().top - timeline.getBoundingClientRect().top - anchor.offset;
    if (Math.abs(shift) < 1 && !settled) return;
    if (Math.abs(shift) >= 1) timeline.scrollTop += shift;
    // The correction is not the reader scrolling; the scroll handler must not read it as leaving or reaching the bottom.
    timelineScrollTop = timeline.scrollTop; timelineScrollHeight = timeline.scrollHeight;
  }
  // Content that shrank under a reader at the bottom (a skipped entry settling below its estimated height) clamps the
  // position since the anchor was taken: the browser's move, not the reader's, so the anchor is kept, never retaken where
  // the clamp left it (reproduced 2026-12-05: a message arriving while OFF moved the view 38px once the screens row
  // shortened the conversation). Size observation and the scroll event can each see the clamp first.
  function clampedSince(anchor, top = timeline.scrollTop, contentHeight = timeline.scrollHeight, viewportHeight = timeline.clientHeight) {
    return Boolean(anchor) && top < anchor.scrollTop && contentHeight < anchor.scrollHeight && contentHeight - viewportHeight - top <= 1;
  }
  const sizedMessages = new WeakSet();
  const messageSizes = new ResizeObserver(() => {
    if (readerOwnsScroll() || (state.autoScroll && host.followLatest)) return;
    // A position moved since the anchor was taken (a question opened with scrollIntoView, a jump) is where the reader now
    // is: sizes can settle there before the scroll event retakes the anchor, and correcting to the old anchor pulled the
    // view back (reproduced 2026-11-15, conversation-scale question navigation).
    if (!chatTimeline.hasTranscriptSelection() && host.readerAnchor && (Math.abs(timeline.scrollTop - host.readerAnchor.scrollTop) < 1 || clampedSince(host.readerAnchor))) keepAnchor(host.readerAnchor);
    host.readerAnchor = captureAnchor();
  });
  // The jump to the latest message is offered only for new output below the reader (orca-keys, area 5: Orca shows "Jump to
  // latest" only then). Reading old history upward with nothing new offers none; reaching the bottom clears it. `away` is the
  // reader's place before a change, so output that pushes the bottom down is judged from where the reader was.
  let outputBelow = false, away = false;
  function setAway(distance) {
    away = distance > 24;
    if (!away) outputBelow = false;
    const hidden = !away || !outputBelow;
    if (jumpToBottom.hidden !== hidden) jumpToBottom.hidden = hidden;
    if (!away) countNewMessages(0);
  }
  function updateJumpToBottom() {
    setAway(timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop);
  }
  // An entry placed after the reader's anchor (or appended at the end) is below them. Judged by document order, not
  // layout: reading positions while entries are added forced a layout before the anchor correction and moved the reader.
  function placedBelow(node) {
    const anchor = host.readerAnchor?.element;
    if (anchor?.isConnected && anchor !== node) return Boolean(anchor.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
    return !node.nextElementSibling;
  }
  // Every move this module makes goes to the bottom. Only the reader's own upward move (wheel, keys, scrollbar, find)
  // pauses following: the scroll handler reads a move away from the bottom, never a move to it, as the reader's.
  function scrollToLatest() {
    // A window moved back into older history mounts the latest messages first (timeline.js showLatest).
    if (!chatTimeline.atLatest()) chatTimeline.showLatest();
    timeline.scrollTop = timeline.scrollHeight;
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
  // Moving down at the latest message's bottom resumes following: when the last scroll there was the browser settling
  // sizes (a clamp, not the reader), no scroll event is left to resume it.
  function resumeAtBottom() {
    if (host.followLatest || !chatTimeline.atLatest() || timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop > 1) return;
    host.followLatest = true;
    updateAutoScrollControl();
  }
  let submissionRevealPending = false;
  function revealSubmittedMessage() {
    submissionRevealPending = true;
    scrollToLatest();
    timelineScrollTop = timeline.scrollTop;
    timelineScrollHeight = timeline.scrollHeight;
    // Content visibility replaces estimated heights over subsequent paints. Correct only
    // this submission's short layout settling period, and respect any reader pause.
    let frames = 4;
    function settleSubmission() {
      if (host.followLatest && !chatTimeline.hasTranscriptSelection() && timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop > 1) {
        scrollToLatest();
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
          if (chatTimeline.windowMounts.has(node)) continue;
          // The same 24px as the jump button's notion of the bottom: an entry starting in the bottom padding is not yet read.
          if (node.getBoundingClientRect().top >= bottom - 24) below++;
        }
        if (below) { outputBelow = true; countNewMessages(unseenMessages + below); }
        return;
      }
      if (followingLatest()) {
        for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1) { seenMessages.add(node); if (node.dataset?.id) seenMessageIds.add(node.dataset.id); }
        return;
      }
      // Not following: a message never seen before (by id; a re-rendered entry keeps its id) placed below the reader is new
      // output there. Entries mounted above (older history) are not.
      let added = 0;
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType !== 1 || !node.classList?.contains("message")) continue;
        // History mounted by moving the window (timeline.js) comes into view; it is not new output.
        if (chatTimeline.windowMounts.has(node)) { seenMessages.add(node); if (node.dataset.id) seenMessageIds.add(node.dataset.id); continue; }
        const known = Boolean(node.dataset.id) && seenMessageIds.has(node.dataset.id);
        if (node.dataset.id) seenMessageIds.add(node.dataset.id);
        if (!known && placedBelow(node)) outputBelow = true;
        if (seenMessages.has(node)) continue;
        seenMessages.add(node);
        // Entries that arrive while the reader is still at the bottom (automatic scrolling off) are offered without a count.
        if (away) added++;
      }
      if (added) countNewMessages(unseenMessages + added);
    }).observe(timeline, { childList: true });
    jumpToBottom.addEventListener("click", function () {
      host.followLatest = true;
      updateAutoScrollControl();
      scrollToLatest();
      prompt.focus({ preventScroll: true });
      updateJumpToBottom();
    });
    // Upward input pauses before the browser applies it, so a pending render cannot pull the reader down.
    timeline.addEventListener("wheel", function (event) {
      if (event.deltaY < 0 && timeline.scrollTop > 0) pauseFollowingLatest();
      else if (event.deltaY > 0) resumeAtBottom();
    }, { passive: true });
    timeline.addEventListener("keydown", function (event) {
      if (event.target.closest("input, textarea, select, [contenteditable]")) return;
      if (["ArrowUp", "PageUp", "Home"].includes(event.key) || (event.key === " " && event.shiftKey)) pauseFollowingLatest();
      else if (["ArrowDown", "PageDown", "End"].includes(event.key) || event.key === " ") resumeAtBottom();
    });
    timeline.addEventListener("scroll", function () {
      let top = timeline.scrollTop;
      const viewportHeight = timeline.clientHeight;
      const contentHeight = timeline.scrollHeight;
      if (!followingLatest() && !readerOwnsScroll() && !chatTimeline.hasTranscriptSelection() && clampedSince(host.readerAnchor, top, contentHeight, viewportHeight)) {
        keepAnchor(host.readerAnchor);
        top = timeline.scrollTop;
      }
      const distance = contentHeight - viewportHeight - top;
      if (chatTimeline.hasTranscriptSelection()) {
        // A queued scroll event at the bottom must not undo the reader's selection pause.
        host.followLatest = false;
      } else if (top < timelineScrollTop && distance > 1 && !(submissionRevealPending && contentHeight !== timelineScrollHeight)) {
        // Only moving up away from the bottom is a reader leaving it (scrollbar drag, find); clamping keeps the bottom.
        host.followLatest = false;
      } else if (distance <= 24 && chatTimeline.atLatest() && timelineViewportHeight === viewportHeight && (host.followLatest || (top > timelineScrollTop && (contentHeight === timelineScrollHeight || distance <= 1)))) {
        // Returning to the bottom resumes following once the latest message is mounted (an older window grows down to it
        // first). A layout change can emit this before ResizeObserver runs. Moving down onto the very bottom resumes it
        // even while messages coming into view still settle their size: at the bottom no further scroll event comes.
        host.followLatest = true;
      }
      // Content that grew below an unmoved position is not a reader leaving the bottom: the follow intent stays as it was.
      // Deciding it from the distance alone paused following on the first streamed chunk (reproduced 2026-11-08).
      timelineScrollTop = top;
      timelineScrollHeight = contentHeight;
      host.readerAnchor = readerOwnsScroll() ? undefined : captureAnchor(top, contentHeight);
      updateAutoScrollControl();
      setAway(distance);
    }, { passive: true });
    timeline.addEventListener("toggle", updateJumpToBottom, true);
    timeline.addEventListener("load", updateJumpToBottom, true);
    timelineViewportHeight = timeline.clientHeight;
    new ResizeObserver(function () {
      timelineViewportHeight = timeline.clientHeight;
      if (followingLatest() && !chatTimeline.hasTranscriptSelection()) scrollToLatest();
      updateAutoScrollControl();
      updateJumpToBottom();
    }).observe(timeline);
    // Entries also grow without a render (highlighting, images, opened rows); following keeps the bottom for them too.
    const timelineContentObserver = new ResizeObserver(function () {
      if (followingLatest() && !chatTimeline.hasTranscriptSelection() && timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop > 1) scrollToLatest();
      updateJumpToBottom();
    });
    for (const child of timeline.children) timelineContentObserver.observe(child);
    new MutationObserver(function (records) {
      for (const record of records) {
        if (record.target !== timeline) continue;
        for (const node of record.addedNodes) if (node.nodeType === 1) timelineContentObserver.observe(node);
        for (const node of record.removedNodes) if (node.nodeType === 1) timelineContentObserver.unobserve(node);
      }
      // Text streamed into the last entry while the reader is away is new output below. Sizes alone are not: entries
      // skipped by content-visibility change size as they leave the view.
      const last = timeline.lastElementChild;
      if (away && !followingLatest() && last && records.some(record => record.target !== timeline && last.contains(record.target))) outputBelow = true;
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
        scrollToLatest();
      }
      updateAutoScrollControl();
      persist();
    });
  }

  return { start, readerOwnsScroll, followingLatest, captureAnchor, keepAnchor, sizedMessages, messageSizes, updateJumpToBottom, revealSubmittedMessage, updateAutoScrollControl };
};

// The mounted window of a long conversation (사용자님 2026-12-05, "싹다 랜더링 최신화 진행", D): it scrolls without page
// buttons. The latest 200 messages open; nearing the top mounts the previous 100 above (and asks the host for its older
// page once the chat's own are all shown), nearing the bottom of an older window the next 100 below. At most 400 stay
// mounted: the end away from the reader leaves for a spacer of its measured height, and every window change keeps the
// message the reader sees where it was. It lives beside following because both answer to the reader's scrolling;
// timeline.js renders through its bounds. `view.timelineEndId` is the window's last message (undefined at the latest),
// `startId` its first once the window no longer opens from the end.
globalThis.AgentFactoryChat.timelineWindow = function (host) {
  "use strict";

  const { timeline, emptyState, vscode, view, messageElements, followingLatest, hasTranscriptSelection, renderTimeline, scheduleTimelineRender, projectedEvents } = host;
  const OPEN = 200, STEP = 100, LIMIT = 400;
  let startId, growth, key, shift = false, target;
  let mounted = { start: 0, end: 0, projected: [] };
  // Spacers are in the timeline only while they stand for something, so at the latest its last child is the last message.
  let spacerBefore, spacerAfter, afterHeight = 0;
  const heights = new Map();
  // Messages mounted by moving the window are history coming into view, not new output below the reader (scroll-follow.js).
  const mounts = new WeakSet();

  /** Whether this render moves the window (and so keeps the reader's place for every chat); read once per render. */
  function takeShift() {
    const value = shift;
    shift = false;
    return value;
  }

  // The mounted part of the projected events: its bounds, grown by the last move and held to the limit by dropping the end
  // away from the reader. The bounds are written back, so the next render mounts the same messages.
  function bounds(projected) {
    const { state } = host;
    const current = state.agentId + "\u0000" + state.conversationId;
    if (current !== key) { key = current; startId = undefined; heights.clear(); }
    const length = projected.length;
    let end = view.timelineEndId ? projected.findIndex(item => item.id === view.timelineEndId) + 1 : length;
    if (end <= 0) end = length;
    let start = startId === undefined ? -1 : projected.findIndex(item => item.id === startId);
    if (start < 0 || start >= end) { start = Math.max(0, end - OPEN); startId = undefined; }
    const grown = growth;
    growth = undefined;
    if (grown === "older") start = Math.max(0, start - STEP);
    if (grown === "newer") end = Math.min(length, end + STEP);
    if (end - start > LIMIT) {
      // New output while the reader reads the window's first half leaves the later end, as moving up does.
      const anchorId = view.readerAnchor?.element?.dataset?.id;
      const readerIndex = grown || !anchorId ? -1 : projected.findIndex(item => item.id === anchorId);
      const keepStart = grown === "older" || (!grown && !followingLatest() && readerIndex >= start && readerIndex - start < (end - start) / 2);
      if (keepStart) end = start + LIMIT;
      else start = end - LIMIT;
    }
    if (startId !== undefined || grown || end - start > OPEN) startId = projected[start]?.id;
    view.timelineEndId = end < length ? projected[end - 1].id : undefined;
    return { start, end };
  }

  /** A message leaving the window: its height stands in the spacer for it. */
  function leave(id, height) {
    if (height > 0) heights.set(id, height);
  }
  function measuredHeight(projected, from, to) {
    let height = 0;
    for (let index = from; index < to; index++) height += heights.get(projected[index].id) || 0;
    return height;
  }
  function spacer(existing, height) {
    if (height < 1) { existing?.remove(); return existing; }
    const element = existing || document.createElement("div");
    if (!existing) { element.className = "timeline-spacer"; element.setAttribute("aria-hidden", "true"); }
    const value = Math.round(height) + "px";
    if (element.style.height !== value) element.style.height = value;
    return element;
  }
  /** Spacers for the messages outside the window, at their measured heights; returns the node the first message follows. */
  function placeBefore(projected, start, end) {
    const before = measuredHeight(projected, 0, start);
    spacerBefore = spacer(spacerBefore, before);
    afterHeight = measuredHeight(projected, end, projected.length);
    spacerAfter = spacer(spacerAfter, afterHeight);
    if (before >= 1 && !spacerBefore.isConnected) emptyState.after(spacerBefore);
    return before >= 1 ? spacerBefore : emptyState;
  }
  /** After the last mounted message: the later spacer follows it, and the window is recorded for the next move. */
  function placeAfter(last, projected, start, end) {
    if (afterHeight >= 1 && spacerAfter.previousElementSibling !== last) last.after(spacerAfter);
    mounted = { start, end, projected, key };
  }
  /**
   * Keeps the reader's place after a render: a move into a spacer puts the message found there where the reader was
   * looking, any other change keeps the anchor; a moved window is looked at again, as it may still leave the reader near
   * its edge (short messages, a drag far into a spacer).
   */
  function settle(anchor, keepAnchor, moved, following) {
    const element = target && messageElements.get(target.id);
    if (element) keepAnchor({ element, offset: target.offset }, true);
    else keepAnchor(anchor, moved);
    target = undefined;
    if (moved && !following) watch();
  }

  // The reader's position decides the next move, read once a frame after scrolling.
  let frame, lastTop = 0, upward = false, scrollWatched = false;
  function watch(up) {
    if (up) upward = true;
    if (frame === undefined) frame = requestAnimationFrame(check);
  }
  function check() {
    frame = undefined;
    // A scroll event only asks for this frame; the position is read here once, not again on every scroll event (the
    // follow handler already reads it there).
    const scrolled = timeline.scrollTop;
    const up = upward || (scrollWatched && scrolled < lastTop);
    lastTop = scrolled;
    scrollWatched = false;
    upward = false;
    const { state } = host;
    if (!state || document.hidden || hasTranscriptSelection() || mounted.key !== key) return;
    const { start, end, projected } = mounted;
    const box = timeline.getBoundingClientRect();
    const margin = Math.max(box.height, 320);
    // Where the mounted messages begin and end on screen: past the spacers that stand for the rest.
    const top = box.top - timeline.scrollTop;
    const above = spacerBefore?.isConnected ? spacerBefore.getBoundingClientRect().bottom : top;
    const below = spacerAfter?.isConnected ? spacerAfter.getBoundingClientRect().top : top + timeline.scrollHeight;
    // While following the latest message the window stays where it is; a conversation too short to scroll can still ask
    // the host for its older page.
    if (followingLatest()) { if (start === 0 && up && timeline.scrollTop <= margin) requestOlder(); return; }
    if (start > 0 && above > box.bottom) moveInto(start, above - box.top, -1);
    else if (end < projected.length && below < box.top) moveInto(end, box.top - below, 1);
    else if (start > 0 && above > box.top - margin) grow("older");
    else if (end < projected.length && below < box.bottom + margin) grow("newer");
    else if (start === 0 && up && timeline.scrollTop <= margin) requestOlder();
  }
  function grow(direction) {
    growth = direction;
    shift = true;
    renderTimeline();
  }
  // The reader went far into a spacer (dragging the scrollbar): the message measured at that place opens there, with the
  // window around it, instead of the window creeping toward it 100 messages a frame.
  function moveInto(edge, distance, step) {
    const { projected } = mounted;
    const height = index => heights.get(projected[index].id) || 0;
    let index = edge, passed = 0, offset;
    if (step < 0) {
      // Above the window: walk up from its first message until the place is passed.
      while (index > 0 && passed < distance) passed += height(--index);
      offset = distance - passed;
    } else {
      // Below it: walk down from the first message after it while the next one still starts above the place.
      while (index + 1 < projected.length && passed + height(index) <= distance) passed += height(index++);
      offset = passed - distance;
    }
    const id = projected[index]?.id;
    if (!id) return;
    target = { id, offset };
    around(projected, index);
    renderTimeline();
  }
  function around(projected, index) {
    const start = Math.max(0, index - STEP), end = Math.min(projected.length, start + OPEN);
    startId = projected[start].id;
    view.timelineEndId = end < projected.length ? projected[end - 1].id : undefined;
    shift = true;
  }
  // Older history from the host, asked for as the reader moves up at the first message the chat holds.
  function requestOlder() {
    const { state, chatSessionTabs } = host;
    // A session tab loads that session's own older pages; [전체] loads the chat's (Human 2026-11-08).
    const sessionPage = chatSessionTabs.olderRequest?.();
    if (sessionPage === null || !(sessionPage || state.historyNextBefore) || state.historyFeedback?.pending) return;
    state.historyFeedback = { pending: true, agentId: state.agentId, conversationId: state.conversationId };
    state.historyBrowsing = true;
    vscode.postMessage({ type: "history.request", before: sessionPage ? sessionPage.before : state.historyNextBefore, session: sessionPage?.session });
    scheduleTimelineRender();
  }
  /** The host's older page has been merged: the window takes in the messages above it, keeping the reader's place. */
  function olderHistoryArrived() {
    growth = "older";
    shift = true;
    view.followLatest = false;
  }
  /** Mounts the window around a message that is not mounted (quick jump, a revealed request). Returns whether it is. */
  function showAround(id) {
    if (messageElements.has(id)) return true;
    const projected = projectedEvents();
    const index = projected.findIndex(item => item.id === id);
    if (index < 0) return false;
    view.followLatest = false;
    around(projected, index);
    renderTimeline();
    return messageElements.has(id);
  }
  /** Mounts the latest messages again (the jump to the latest, turning following on). Returns whether the window moved. */
  function showLatest() {
    if (!view.timelineEndId && startId === undefined) return false;
    view.timelineEndId = undefined;
    startId = undefined;
    shift = true;
    renderTimeline();
    return true;
  }

  timeline.addEventListener("scroll", function () {
    scrollWatched = true;
    watch(false);
  }, { passive: true });
  // A conversation too short to scroll still asks for older history when the reader moves up at its top.
  timeline.addEventListener("wheel", event => { if (event.deltaY < 0 && timeline.scrollTop <= 0) watch(true); }, { passive: true });
  timeline.addEventListener("keydown", event => {
    if (["ArrowUp", "PageUp", "Home"].includes(event.key) && !event.target.closest?.("input, textarea, select, [contenteditable]")) watch(true);
  });

  return { takeShift, bounds, leave, placeBefore, placeAfter, settle, olderHistoryArrived, showAround, showLatest,
    atLatest: () => !view.timelineEndId, mounts };
};
