"use strict";
const bot = document.getElementById("factory-bot");
const pill = document.getElementById("status-pill");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const gestures = ["breathe", "stretch", "coffee", "read", "bow", "look", "wave"];
let summary = { state: "offline", label: "" };
let gestureTimer, noticeTimer, reactTimer, drag;

function render() {
  bot.dataset.state = summary.state;
  bot.dataset.animations = String(summary.animations !== false);
  const label = noticeTimer ? pill.textContent : summary.label;
  pill.textContent = label;
  pill.dataset.state = summary.state;
  pill.hidden = !label;
  bot.title = "Agent Factory Bot" + (summary.label ? " · " + summary.label : "");
  bot.setAttribute("aria-label", bot.title);
  scheduleGesture();
}

// Idle gestures reuse the chat bot's CSS poses; working, waiting and done keep their own art.
function scheduleGesture() {
  if (summary.state !== "idle" || summary.animations === false || reducedMotion.matches) {
    clearTimeout(gestureTimer); gestureTimer = undefined;
    delete bot.dataset.gesture;
    return;
  }
  if (gestureTimer) return;
  const choices = gestures.filter(gesture => gesture !== bot.dataset.gesture);
  bot.dataset.gesture = choices[Math.floor(Math.random() * choices.length)];
  gestureTimer = setTimeout(() => { gestureTimer = undefined; scheduleGesture(); }, 8000);
}

desktopBot.onArtwork(svg => { bot.innerHTML = svg; render(); });
desktopBot.onSummary(next => { summary = next; render(); });
desktopBot.onNotice(text => {
  clearTimeout(noticeTimer);
  pill.textContent = text;
  noticeTimer = setTimeout(() => { noticeTimer = undefined; render(); }, 2500);
  render();
});
reducedMotion.addEventListener("change", render);

function react() {
  clearTimeout(reactTimer);
  bot.dataset.reacting = "true";
  reactTimer = setTimeout(() => { delete bot.dataset.reacting; }, 700);
}

bot.addEventListener("pointerdown", event => {
  if (event.button !== 0 || !event.isPrimary || drag) return;
  drag = { pointerId: event.pointerId, x: event.screenX, y: event.screenY, moved: false };
  bot.setPointerCapture(event.pointerId);
  desktopBot.dragStart();
});
bot.addEventListener("pointermove", event => {
  if (!drag || drag.pointerId !== event.pointerId) return;
  const dx = event.screenX - drag.x, dy = event.screenY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  drag.moved = true;
  bot.dataset.dragging = "true";
  desktopBot.dragMove(dx, dy);
});
function endDrag(event, cancelled) {
  if (!drag || (event && drag.pointerId !== event.pointerId)) return;
  const finished = drag;
  drag = undefined;
  delete bot.dataset.dragging;
  desktopBot.dragEnd();
  if (!finished.moved && !cancelled) { react(); desktopBot.click(); }
}
bot.addEventListener("pointerup", event => endDrag(event, false));
bot.addEventListener("pointercancel", event => endDrag(event, true));
bot.addEventListener("click", event => {
  // Pointer clicks are handled on pointerup; keyboard activation arrives with detail 0.
  if (event.detail === 0) { react(); desktopBot.click(); }
});
bot.addEventListener("contextmenu", event => { event.preventDefault(); desktopBot.menu(); });
window.addEventListener("blur", () => endDrag(undefined, true));
render();
