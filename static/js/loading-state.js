// Shared loading states for the chat and control center webviews (static/css/base/components/loading.css).
// indicator(): "loading now" with a live status; skeleton(): a list's shape before its first data;
// refreshing(): keeps existing content and scroll while new data arrives. No progress is invented.
globalThis.AgentFactoryLoading = (function () {
  "use strict";

  // The dot is the status dot component (base/components/status-dot.css) in its active, pulsing tone.
  function parts(text) {
    const dot = document.createElement("span");
    dot.className = "af-status-dot";
    dot.dataset.tone = "active";
    dot.dataset.pulse = "true";
    dot.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.className = "af-loading-text";
    label.textContent = text;
    return [dot, label];
  }

  function indicator(text, className) {
    const node = document.createElement("p");
    node.className = "af-loading" + (className ? " " + className : "");
    node.setAttribute("role", "status");
    node.setAttribute("aria-live", "polite");
    node.append(...parts(text));
    return node;
  }

  /** Turns an existing status element into the loading indicator; text set later replaces it. */
  function mark(element, text) {
    element.classList.add("af-loading");
    element.replaceChildren(...parts(text));
  }

  function unmark(element) {
    element.classList.remove("af-loading");
  }

  /** Placeholder rows shaped like the list that is loading; the label is announced once. */
  function skeleton(label, rows, className) {
    const node = document.createElement("div");
    node.className = "af-skeleton" + (className ? " " + className : "");
    node.setAttribute("role", "status");
    node.setAttribute("aria-busy", "true");
    node.setAttribute("aria-label", label);
    for (let index = 0; index < (rows || 3); index++) {
      const row = document.createElement("span");
      row.className = "af-skeleton-row";
      row.setAttribute("aria-hidden", "true");
      for (const part of ["is-icon", "is-title", "is-meta"]) {
        const bar = document.createElement("span");
        bar.className = "af-skeleton-bar " + part;
        row.append(bar);
      }
      node.append(row);
    }
    return node;
  }

  const bars = new WeakMap();
  function scrollingBox(region) {
    for (let node = region; node && node !== document.body; node = node.parentElement) {
      const overflow = node.nodeType === 1 && typeof getComputedStyle === "function" ? getComputedStyle(node).overflowY : "";
      if ((overflow === "auto" || overflow === "scroll") && node.scrollHeight > node.clientHeight) return node;
    }
    return region;
  }

  /** Marks a region as refreshing without clearing it, so content and scroll stay in place. */
  function refreshing(region, active) {
    if (!region) return;
    const shown = bars.get(region);
    if (shown) { delete shown.dataset.afRefreshBar; bars.delete(region); }
    if (active) {
      region.dataset.afRefreshing = "true";
      region.setAttribute("aria-busy", "true");
      const bar = scrollingBox(region);
      bar.dataset.afRefreshBar = "true";
      bars.set(region, bar);
    } else {
      delete region.dataset.afRefreshing;
      region.removeAttribute("aria-busy");
    }
  }

  // A hidden webview pauses loading animations; a visible one resumes them.
  function syncHidden() {
    document.documentElement.dataset.afHidden = String(document.hidden);
  }
  document.addEventListener("visibilitychange", syncHidden);
  syncHidden();

  return { indicator, mark, unmark, skeleton, refreshing };
})();
