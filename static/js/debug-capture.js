// Development test bridge (src/infrastructure/vscode/chat/debug-bridge.ts): the live document with what outerHTML loses —
// form values, scroll offsets, canvas pixels, focus — carried as attributes, so scripts/debug-chat.mjs capture re-renders
// this exact screen with the extension's own stylesheets. Requested clicks open the screen to capture and are undone
// afterwards. Shared by the chat and the control center.
globalThis.AgentFactoryDebugCapture = async function (request, title) {
  "use strict";

  const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const settle = async () => { await frame(); await new Promise(resolve => setTimeout(resolve, 150)); await frame(); };
  const clickTarget = target => {
    if (typeof target.click === "function") target.click();
    else target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
  };
  const clicks = [];
  const focused = document.activeElement;
  // Exercise live input/change handlers; never inject application state or host responses.
  for (const control of request.controls || []) {
    if (request.restore !== false) throw new Error("Form controls require keep");
    const target = document.querySelector(control.selector);
    if (!target || target.disabled || target.readOnly || !target.getClientRects().length) throw new Error("Unavailable form control: " + control.selector);
    if (control.kind === "select") {
      if (!(target instanceof HTMLSelectElement) || !Array.from(target.options).some(option => option.value === control.value && !option.disabled)) {
        throw new Error("Unavailable select option: " + control.selector);
      }
    } else if (control.kind !== "fill" || !(target instanceof HTMLTextAreaElement ||
      target instanceof HTMLInputElement && ["text", "search", "url", "email", "number"].includes(target.type))) {
      throw new Error("Unsupported form control: " + control.selector);
    }
    target.focus(); target.value = control.value;
    target.dispatchEvent(new Event("input", { bubbles: true }));
    target.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  }
  for (const selector of Array.isArray(request.clicks) ? request.clicks.slice(0, 10) : []) {
    let target = null;
    try { target = document.querySelector(selector); } catch { /* an invalid selector is reported as not found */ }
    clicks.push({ selector, found: Boolean(target) });
    if (target) { clickTarget(target); await settle(); }
  }
  await settle();
  const live = Array.from(document.documentElement.querySelectorAll("*"));
  const clone = document.documentElement.cloneNode(true);
  const copies = Array.from(clone.querySelectorAll("*"));
  live.forEach((element, index) => {
    const copy = copies[index];
    if (!copy) return;
    if (element.scrollTop || element.scrollLeft) {
      // The re-render wraps text in other fonts, so offsets drift: a view at its end stays at its end, any other view
      // keeps the child row that was at its top (2026-10-18: a capture missed the newest answer below the old offset).
      const end = element.scrollTop + element.clientHeight >= element.scrollHeight - 2;
      copy.setAttribute("data-capture-scroll", element.scrollTop + "," + element.scrollLeft + "," + (end ? 1 : 0));
      const top = element.getBoundingClientRect().top;
      const anchor = Array.from(element.children).findIndex(child => child.getBoundingClientRect().bottom > top);
      if (anchor >= 0) copy.setAttribute("data-capture-anchor", anchor + "," + Math.round(element.children[anchor].getBoundingClientRect().top - top));
    }
    if (element === document.activeElement) copy.setAttribute("data-capture-focus", "");
    if (element instanceof HTMLInputElement) {
      if (["checkbox", "radio"].includes(element.type)) { if (element.checked) copy.setAttribute("checked", ""); else copy.removeAttribute("checked"); }
      else if (element.type !== "file") copy.setAttribute("value", element.value);
    } else if (element instanceof HTMLTextAreaElement) copy.textContent = element.value;
    else if (element instanceof HTMLOptionElement) { if (element.selected) copy.setAttribute("selected", ""); else copy.removeAttribute("selected"); }
    else if (element instanceof HTMLCanvasElement) {
      try {
        const image = document.createElement("img");
        for (const name of ["class", "style", "width", "height", "aria-hidden"]) if (element.hasAttribute(name)) image.setAttribute(name, element.getAttribute(name));
        image.src = element.toDataURL();
        copy.replaceWith(image);
      } catch { /* a tainted canvas stays blank */ }
    }
  });
  for (const node of clone.querySelectorAll("script, noscript, meta[http-equiv]")) node.remove();
  const html = "<!DOCTYPE html>\n" + clone.outerHTML;
  if (request.restore !== false) {
    for (const click of [...clicks].reverse()) {
      if (!click.found) continue;
      const target = document.querySelector(click.selector);
      if (target) clickTarget(target);
      await settle();
    }
    // Closing a popover returns focus to its button; the Human's focus stays where it was before the capture.
    if (clicks.some(click => click.found)) {
      if (focused instanceof HTMLElement && focused !== document.body && focused.isConnected) focused.focus({ preventScroll: true });
      else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    }
  }
  return { html: html.length > 30_000_000 ? html.slice(0, 30_000_000) : html, truncated: html.length > 30_000_000, clicks,
    viewport: { width: innerWidth, height: innerHeight, deviceScaleFactor: devicePixelRatio }, scroll: { x: scrollX, y: scrollY },
    fontFamily: getComputedStyle(document.body).fontFamily, title, capturedAt: new Date().toISOString() };
};
