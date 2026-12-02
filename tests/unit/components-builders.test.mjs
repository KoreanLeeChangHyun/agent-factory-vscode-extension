// The common component builders (static/js/shared/components, refactoring unit E12) draw the classes, tones and
// accessibility attributes their stylesheets (static/css/base/components) expect.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

function node(tag) {
  const element = {
    tag, children: [], dataset: {}, attributes: {}, listeners: {}, className: "", textContent: "", parent: null,
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } },
    replaceChildren(...children) { this.children = []; this.append(...children); },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; },
    addEventListener(name, action) { this.listeners[name] = action; },
    querySelector(selector) {
      const name = selector.slice(1);
      for (const child of this.children) {
        if (String(child.className).split(" ").includes(name)) return child;
        const found = child.querySelector?.(selector);
        if (found) return found;
      }
      return null;
    }
  };
  return element;
}

function load() {
  const context = vm.createContext({ document: { createElement: node } });
  for (const name of ["run-status.js"]) vm.runInContext(readFileSync(new URL(`../../static/js/rules/${name}`, import.meta.url), "utf8"), context);
  for (const name of ["status-dot", "spinner", "status-line", "button", "badge", "empty-state"]) {
    vm.runInContext(readFileSync(new URL(`../../static/js/shared/components/${name}.js`, import.meta.url), "utf8"), context);
  }
  return context.AgentFactoryComponents;
}

test("status dot: run statuses map to tones through the vocabulary; active dots pulse", () => {
  const components = load();
  const tones = Object.fromEntries(["running", "starting", "queued", "completed", "failed", "runtime-error", "cancelled", "needs-human-decision", "waiting", undefined]
    .map(status => [String(status), components.statusTone(status)]));
  assert.deepEqual(tones, { running: "active", starting: "active", queued: "active", completed: "success", failed: "error", "runtime-error": "error",
    cancelled: "neutral", "needs-human-decision": "attention", waiting: "neutral", undefined: "neutral" });
  const running = components.statusDot({ status: "running" });
  assert.equal(running.className, "af-status-dot");
  assert.equal(running.dataset.tone, "active");
  assert.equal(running.dataset.pulse, "true");
  assert.equal(running.getAttribute("aria-hidden"), "true");
  const failed = components.statusDot({ status: "failed", label: "Failed" });
  assert.equal(failed.dataset.pulse, undefined, "only an active dot pulses");
  assert.equal(failed.getAttribute("role"), "img");
  assert.equal(failed.getAttribute("aria-label"), "Failed");
  assert.equal(components.statusDot({ tone: "active", pulse: false }).dataset.pulse, undefined);
});

test("spinner: one ring, large only on request, hidden unless labelled", () => {
  const components = load();
  const small = components.spinner();
  assert.equal(small.tag, "span");
  assert.equal(small.className, "af-spinner");
  assert.equal(small.getAttribute("aria-hidden"), "true");
  assert.equal(components.spinner({ size: "large" }).className, "af-spinner af-spinner--large");
  const labelled = components.spinner({ label: "Loading" });
  assert.equal(labelled.getAttribute("aria-label"), "Loading");
  assert.equal(labelled.getAttribute("aria-hidden"), null);
});

test("status line: icon box, label and meta; parts change in place", () => {
  const components = load();
  const line = components.statusLine({ icon: components.spinner(), label: "Sending", className: "pending-request-feedback", role: "status" });
  assert.equal(line.className, "af-status-line pending-request-feedback");
  assert.equal(line.getAttribute("role"), "status");
  assert.deepEqual(line.children.map(child => child.className), ["af-status-line-icon", "af-status-line-label"]);
  assert.equal(line.children[0].getAttribute("aria-hidden"), "true");
  assert.equal(line.children[0].children[0].className, "af-spinner");
  assert.equal(line.children[1].textContent, "Sending");
  components.setStatusLine(line, { icon: null, meta: "3s" });
  assert.equal(line.children[0].children.length, 0, "icon null empties the box");
  assert.equal(line.children[1].textContent, "Sending", "an omitted label is kept");
  assert.equal(line.querySelector(".af-status-line-meta").textContent, "3s");
  components.setStatusLine(line, { meta: "" });
  assert.equal(line.querySelector(".af-status-line-meta"), null);
});

test("buttons: variant and size classes, data attributes and handler", () => {
  const components = load();
  assert.equal(components.buttonClass(), "af-button");
  assert.equal(components.buttonClass("ghost", "small"), "af-button af-button--ghost af-button--small");
  assert.equal(components.buttonClass("primary"), "af-button af-button--primary");
  assert.equal(components.buttonClass("unknown", "large"), "af-button", "unknown variants fall back to the secondary button");
  let clicked = 0;
  const edit = components.button({ label: "Edit", size: "small", ariaLabel: "Edit message", dataset: { queueEdit: "q1" }, disabled: true, onClick: () => clicked++ });
  assert.equal(edit.tag, "button");
  assert.equal(edit.type, "button");
  assert.equal(edit.className, "af-button af-button--small");
  assert.equal(edit.textContent, "Edit");
  assert.equal(edit.getAttribute("aria-label"), "Edit message");
  assert.equal(edit.dataset.queueEdit, "q1");
  assert.equal(edit.disabled, true);
  edit.listeners.click();
  assert.equal(clicked, 1);
  const close = components.iconButton({ icon: "×", ariaLabel: "Close", className: "interview-dock-close" });
  assert.equal(close.className, "af-icon-button interview-dock-close");
  assert.equal(close.title, "Close", "an icon-only button names itself in its tooltip");
});

test("badge and empty state", () => {
  const components = load();
  const badge = components.badge("1/3", { tone: "active", className: "interview-dock-progress" });
  assert.equal(badge.className, "af-badge interview-dock-progress");
  assert.equal(badge.dataset.tone, "active");
  assert.equal(badge.textContent, "1/3");
  assert.equal(components.badge("Recommended").dataset.tone, undefined);
  const empty = components.emptyState("No records yet");
  assert.equal(empty.tag, "p");
  assert.equal(empty.className, "af-empty");
  assert.equal(empty.textContent, "No records yet");
});

test("every component stylesheet has a builder and is imported by the shared base", () => {
  const base = readFileSync(new URL("../../static/css/base/elements.css", import.meta.url), "utf8");
  for (const name of ["button", "badge", "status-dot", "spinner", "status-line", "loading"]) {
    assert.match(base, new RegExp(`@import url\\("\\./components/${name}\\.css"\\)`), name);
  }
  const template = readFileSync(new URL("../../templates/chat.html", import.meta.url), "utf8");
  const runStatus = template.indexOf("/rules/run-status.js"), firstFeature = template.indexOf("/chat/timeline/activities.js");
  for (const name of ["status-dot", "spinner", "status-line", "button", "badge", "empty-state"]) {
    const at = template.indexOf(`/shared/components/${name}.js`);
    assert.ok(at > runStatus && at < firstFeature, `${name}.js loads after the status vocabulary and before the feature scripts`);
  }
});
