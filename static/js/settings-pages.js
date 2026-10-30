/* Page existing DOM controls without cloning them or changing their data/save handlers. */
globalThis.AgentFactorySettingsPages = function ({ settings, t }) {
  const footer = document.createElement("nav"); footer.className = "settings-pages";
  footer.setAttribute("aria-label", t("control.settings.pages"));
  const previous = document.createElement("button"), next = document.createElement("button"), position = document.createElement("span");
  previous.type = next.type = "button";
  previous.textContent = t("control.settings.previous"); next.textContent = t("control.settings.next");
  previous.dataset.settingsPage = "previous"; next.dataset.settingsPage = "next";
  position.setAttribute("role", "status"); position.setAttribute("aria-live", "polite");
  footer.append(previous, position, next); settings.append(footer);
  const panels = [...settings.querySelectorAll(".settings-panel")], indices = new Map();
  let active, items = [], pages = [[]], frame, disposed = false;
  const isVisible = node => {
    if (!node.getClientRects().length || getComputedStyle(node).display === "none") return false;
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      if (parent.matches("details:not([open])") && !parent.querySelector(":scope > summary")?.contains(node)) return false;
    }
    return true;
  };
  function clear(panel) { for (const node of panel.querySelectorAll("[data-settings-page-off]")) node.removeAttribute("data-settings-page-off"); }
  function apply(page) {
    clear(active);
    const included = new Set(page);
    for (const item of items) if (!included.has(item)) item.setAttribute("data-settings-page-off", "");
    // Remove empty structural wrappers too, so their padding does not consume another page.
    const parents = new Set();
    for (const item of items) for (let parent = item.parentElement; parent && parent !== active; parent = parent.parentElement) parents.add(parent);
    for (const parent of parents) if (!page.some(item => parent.contains(item))) parent.setAttribute("data-settings-page-off", "");
  }
  function fits() {
    return active.scrollHeight <= active.clientHeight + 1 && active.scrollWidth <= active.clientWidth + 1;
  }
  function pageHeight(page) {
    apply(page);
    if (!fits()) return Infinity;
    const top = active.getBoundingClientRect().top;
    return Math.max(0, ...page.map(node => node.getBoundingClientRect().bottom - top));
  }
  function balanceLastPages() {
    if (pages.length < 2) return;
    const last = pages.length - 1, combined = [...pages[last - 1], ...pages[last]];
    let best = pages[last - 1].length, height = Math.max(pageHeight(pages[last - 1]), pageHeight(pages[last]));
    // Keep page count and item order, but avoid a full page followed by a nearly empty one.
    for (let cut = 1; cut < combined.length; cut++) {
      if (combined[cut - 1].matches(".agent-role-group, legend, details[open] > summary")) continue;
      const measured = Math.max(pageHeight(combined.slice(0, cut)), pageHeight(combined.slice(cut)));
      if (measured < height - 1) { best = cut; height = measured; }
    }
    pages[last - 1] = combined.slice(0, best); pages[last] = combined.slice(best);
  }
  function collect(node, available) {
    const style = getComputedStyle(node);
    if (style.display === "none" || node.hidden) return [];
    const children = [...node.children].filter(child => isVisible(child) || getComputedStyle(child).display === "contents");
    if (style.display === "contents") return children.flatMap(child => collect(child, available));
    // A whole role group or nested form may fit alone but strand its actions on another page.
    // Pack actual rows instead of keeping the entire group together.
    if (node.matches(".agent-role-section, .test-environment-configuration, .test-environment-editor, .test-environment-definition, .test-environment-launch, .test-environment-editor .test-environment-grid, .test-environment-scenarios, .test-environment-scenario, .test-environment-checks, .test-environment-check")) return children.flatMap(child => collect(child, available));
    const height = Math.max(node.getBoundingClientRect().height, node.scrollHeight);
    if (height > available && !children.length && node.matches("p, pre, span") && node.textContent) {
      // Long diagnostics are paged as exact text segments too, rather than clipped or shortened.
      const text = node.textContent, parts = [];
      node.replaceChildren();
      for (let offset = 0; offset < text.length;) {
        const part = document.createElement("span"); part.className = "settings-text-part"; node.append(part);
        let low = 1, high = text.length - offset, end = 1;
        while (low <= high) {
          const middle = Math.floor((low + high) / 2); part.textContent = text.slice(offset, offset + middle);
          if (part.getBoundingClientRect().height <= Math.max(20, available - 40)) { end = middle; low = middle + 1; } else high = middle - 1;
        }
        const last = text.charCodeAt(offset + end - 1), following = text.charCodeAt(offset + end);
        if (last >= 0xd800 && last <= 0xdbff && following >= 0xdc00 && following <= 0xdfff) end += end === 1 ? 1 : -1;
        part.textContent = text.slice(offset, offset + end); parts.push(part); offset += end;
      }
      return parts;
    }
    if (height <= available || !children.length || node.matches("input, textarea, select, button, summary")) return [node];
    return children.flatMap(child => collect(child, available));
  }
  function show(index, focus = false) {
    const current = Math.max(0, Math.min(index, pages.length - 1));
    indices.set(active.id, current); apply(pages[current]);
    previous.disabled = current === 0; next.disabled = current === pages.length - 1;
    position.textContent = t("control.settings.page", current + 1, pages.length);
    footer.dataset.pages = String(pages.length); footer.dataset.page = String(current + 1);
    footer.dataset.panel = active.id; footer.dataset.overflow = String(!fits());
    footer.classList.toggle("is-single", pages.length === 1);
    if (focus) {
      const target = [...active.querySelectorAll("input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), summary")].find(isVisible);
      if (target) target.focus({ preventScroll: true });
      else { active.tabIndex = -1; active.focus({ preventScroll: true }); }
    }
    active.scrollTop = active.scrollLeft = 0;
  }
  function layout() {
    frame = undefined;
    if (disposed) return;
    const panel = panels.find(node => !node.hidden);
    if (!panel || !isVisible(panel) || panel.clientHeight < 1) return;
    active = panel; clear(active);
    active.style.setProperty("--settings-stage-height", active.clientHeight + "px");
    const focused = active.contains(document.activeElement) ? document.activeElement : undefined;
    const style = getComputedStyle(active);
    const available = active.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    items = [...active.children].flatMap(child => collect(child, available));
    if (!items.length || fits()) pages = [items];
    else {
      pages = [];
      let start = 0;
      while (start < items.length) {
        // Fit the longest consecutive group of logical blocks. No item count limit or data removal.
        let low = start + 1, high = items.length, end = start + 1;
        while (low <= high) {
          const middle = Math.floor((low + high) / 2);
          apply(items.slice(start, middle));
          if (fits()) { end = middle; low = middle + 1; } else high = middle - 1;
        }
        if (end < items.length && end > start + 1 && items[end - 1].matches(".agent-role-group, legend, details[open] > summary")) end--;
        pages.push(items.slice(start, end)); start = end;
      }
      balanceLastPages();
    }
    let index = indices.get(active.id) ?? 0;
    if (focused) {
      const containing = pages.findIndex(page => page.some(item => item === focused || item.contains(focused)));
      if (containing >= 0) index = containing;
    }
    show(index);
    settings.dispatchEvent(new CustomEvent("settings:paginated", { detail: { panel: active.id, pages: pages.length } }));
  }
  function schedule() { if (!disposed && frame === undefined) frame = requestAnimationFrame(layout); }
  previous.addEventListener("click", () => show((indices.get(active.id) ?? 0) - 1, true));
  next.addEventListener("click", () => show((indices.get(active.id) ?? 0) + 1, true));
  settings.addEventListener("keydown", event => {
    if (!event.altKey || !["PageUp", "PageDown"].includes(event.key)) return;
    event.preventDefault(); show((indices.get(active.id) ?? 0) + (event.key === "PageDown" ? 1 : -1), true);
  });
  const mutations = new MutationObserver(records => { if (records.some(record => !footer.contains(record.target))) schedule(); });
  mutations.observe(settings, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden", "open"] });
  const resize = new ResizeObserver(schedule); resize.observe(settings);
  settings.addEventListener("input", schedule); settings.addEventListener("change", schedule); settings.addEventListener("toggle", schedule, true);
  window.addEventListener("pagehide", () => { disposed = true; mutations.disconnect(); resize.disconnect(); if (frame !== undefined) cancelAnimationFrame(frame); }, { once: true });
  schedule();
  return { refresh: schedule };
};
