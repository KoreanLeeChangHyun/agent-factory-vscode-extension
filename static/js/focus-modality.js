// Focus draws a ring only when the keyboard moved it (Human 2026-11-14, messages e8495cfb and ba3d65e0: "눌렀을 때 포커싱
// 되는거 기본은 전부 없음", "포커싱 됐다가 사라짐"). Text fields match :focus-visible even when clicked, and focus moved by a
// script (opening a query from the work view, restoring a row after a repaint) has no pointer event in this document, so
// CSS alone cannot tell. Each focus records how it arrived on the root: "keyboard" only right after a navigation key in
// this document, "pointer" otherwise; components.css hides the ring for "pointer". The chat composer keeps its own frame.
(function () {
  "use strict";
  const root = document.documentElement;
  const NAVIGATION = new Set(["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Enter", " ", "Escape", "F6"]);
  let keyboardAt = 0;
  document.addEventListener("pointerdown", () => { keyboardAt = 0; }, true);
  document.addEventListener("keydown", event => { if (NAVIGATION.has(event.key) && !event.metaKey && !event.ctrlKey) keyboardAt = performance.now(); }, true);
  // Only a new focus changes the record, so typing in a clicked field does not bring its ring back.
  document.addEventListener("focusin", () => { root.dataset.afFocus = keyboardAt && performance.now() - keyboardAt < 1000 ? "keyboard" : "pointer"; }, true);
  root.dataset.afFocus = "pointer";
})();
