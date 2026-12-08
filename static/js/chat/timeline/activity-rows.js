// One timeline action = one row: [status] [kind icon] verb · target ······ result · time.
// Rows stay visible; only the raw command, output, diff or reasoning summary folds behind each row. The action model is
// activity-model.js (globalThis.agentFactoryActivityRows), loaded before this file.
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.activityRows = function (host) {
  "use strict";

  const { t, timeline, chatTerminal, chatSyntax, chatMarkdown } = host;
  const model = globalThis.agentFactoryActivityRows;
  const SVG = "http://www.w3.org/2000/svg";
  // Monochrome 16px glyphs; status is carried by text and a small leading mark, never by borders.
  const ICONS = model.ICONS;
  const builders = new WeakMap();
  const tooltips = new WeakMap();
  let tooltip;
  let tooltipTimer;
  let elapsedTimer;
  // The running rows' elapsed times, kept as they are drawn so the timer does not search the whole conversation each
  // second (performance part C). A drawn row that has left the conversation is dropped: replaced messages never return.
  const elapsedItems = new Set();
  const elapsedShown = new WeakSet();
  // The rows each aligned group had: the same rows have the same labels and widths, so the group is not computed again.
  const alignedGroups = new WeakMap();
  const verbWidths = new Map();
  const listWidths = new WeakMap();
  let measure;

  function icon(kind) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("class", "act-icon");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", ICONS[kind] || ICONS.tool);
    svg.append(path);
    return svg;
  }

  function span(className, text) {
    const node = document.createElement("span");
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function duration(ms) {
    return model.durationText(ms, t);
  }

  function elapsedSeconds(startedAt) {
    return t("duration.seconds", Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
  }

  // Provider durations are exact; receipt timestamps only resolve whole seconds of polling.
  function eventDuration(event) {
    if (Number.isFinite(event.durationMs) && event.durationMs >= 0) return event.durationMs;
    if (Number.isFinite(event.startedAt) && Number.isFinite(event.completedAt) && event.completedAt - event.startedAt >= 1000) {
      return event.completedAt - event.startedAt;
    }
    return undefined;
  }

  function verb(row) {
    return t("activity.verb." + row.kind + "." + row.phase);
  }

  function resultText(result, compact = false) {
    const parts = Array.isArray(result) ? result : result ? [result] : [];
    return parts.map(part => part.key ? t(compact && part.key === "activity.result.output" ? "activity.result.lines" : compact && part.key === "activity.result.exit" ? "activity.result.exit.compact" : part.key, ...part.values) : part.text).filter(Boolean);
  }

  /** Full paths a row names: its files, or a search's scope. Shown at the top of the opened detail. */
  function fullPaths(row) {
    return [...(row.path ? model.splitPaths(row.target) : []), ...model.splitPaths(row.scope)];
  }

  // Paths show only their names; a timeline group adds parent directories where names collide.
  function pathLabel(paths, peers) {
    return model.shortPaths(paths, peers).join(", ");
  }

  function appendTarget(button, row) {
    const target = span("act-target");
    if (row.path) {
      const paths = model.splitPaths(row.target);
      const name = span("act-target-tail", pathLabel(paths));
      name.dataset.paths = JSON.stringify(paths);
      target.append(name);
    } else {
      const text = span("act-target-head", row.target || "");
      target.append(text);
      if (row.detail === "command" && ["run", "test", "git"].includes(row.kind)) {
        text.classList.add("act-command");
        void chatSyntax.applySyntaxHighlighting(text, row.target, "bash");
      }
    }
    if (row.scope) {
      const scopes = model.splitPaths(row.scope);
      const scope = span("act-scope", " " + t("activity.target.in", "", pathLabel(scopes)).trim());
      scope.dataset.scopes = JSON.stringify(scopes);
      target.append(scope);
    }
    if (row.argument) target.append(span("act-scope", " " + row.argument));
    button.append(target);
  }

  function tooltipText(event, row) {
    const lines = [];
    // Completion-only events still know their start when the provider reported a duration.
    const startedAt = Number.isFinite(event.startedAt) ? event.startedAt
      : Number.isFinite(event.completedAt) && Number.isFinite(event.durationMs) ? event.completedAt - event.durationMs : undefined;
    // The full time of the conversation's one time pattern (activity-model.js timeText).
    if (startedAt !== undefined) lines.push(t("activity.tooltip.started", model.timeText(startedAt, document.documentElement.lang || undefined).full));
    const took = eventDuration(event);
    if (took !== undefined && row.phase !== "started") lines.push(t("activity.tooltip.duration", duration(took)));
    if (Number.isInteger(event.exitCode) && event.exitCode !== 0) lines.push(t("activity.tooltip.exit", event.exitCode));
    const paths = fullPaths(row);
    lines.push(...paths);
    const raw = row.kind === "edit" ? "" : row.kind === "think" ? "" : event.text;
    if (raw && !paths.includes(raw)) lines.push(raw.length > 2000 ? raw.slice(0, 2000) + "…" : raw);
    return lines.join("\n");
  }

  // A row's detail is its one disclosure (Orca chat match, stream lane): the whole command and the whole output show in
  // it, the output in a bounded scroll box, never behind a second fold or a "show full command" toggle (rule-ui-design:
  // no fold inside an opened fold). Only the shared terminal block's full output is drawn: its folded preview, which the
  // row never shows, is not built (performance part M).
  function fullOutput(output) {
    return chatTerminal.createCommandOutput(output || t("ui.no.output"));
  }
  function appendOutput(detail, output) {
    if (typeof output !== "string") return;
    const block = document.createElement("div");
    block.className = "act-output";
    block.classList.toggle("is-empty", !output);
    block.append(fullOutput(output));
    detail.append(block);
  }
  // Whether a row's detail shows the event's output (renderDetail): a command row always, a plain row when there is some.
  function showsOutput(row, event) {
    if (typeof event.output !== "string") return false;
    return row.detail === "command" || (row.detail !== "diff" && row.detail !== "summary" && event.output !== "");
  }

  /**
   * Redraws a drawn activity message whose event changed only its output (timeline.js decides that): the rows, the command
   * and the output nodes a fresh render would draw the same stay as they are; only the output's changed end is replaced, so
   * a long output that changes is not built, styled and laid out again whole (performance part M). The result is the DOM a
   * fresh render gives. False, with nothing changed, when the rows would differ.
   */
  function updateOutput(content, previous, event) {
    const changes = content && outputChanges(content, previous, event);
    if (!changes) return false;
    for (const { detail, row, output } of changes) {
      builders.set(detail, function () { renderDetail(detail, event, row); });
      if (detail.hidden) {
        if (detail.childElementCount) detail.replaceChildren();
      } else if (output) {
        output.parentElement.classList.toggle("is-empty", !event.output);
        patchChildren(output, fullOutput(event.output));
      }
    }
    return true;
  }
  // The row details updateOutput redraws, with the drawn output each shows; null when a fresh render would draw other rows.
  function outputChanges(content, previous, event) {
    const rows = model.describe(event);
    const wraps = Array.from(content.querySelectorAll(":scope > .act-row-wrap"));
    if (wraps.length !== rows.length || rows.some((row, index) => wraps[index].dataset.rowKey !== row.key) ||
      !sameValue(rows, model.describe(previous))) return null;
    const changes = [];
    for (const [index, row] of rows.entries()) {
      const detail = wraps[index].querySelector(":scope > .act-detail");
      if (Boolean(detail) !== Boolean(row.detail)) return null;
      if (!detail) continue;
      // A folded detail is drawn again when opened; a fresh render leaves it undrawn, and so does this.
      const drawn = detail.childElementCount && !detail.hidden;
      const block = drawn ? detail.querySelector(":scope > .act-output") : null;
      const output = block?.querySelector(":scope > .terminal-command-output");
      if (drawn && (Boolean(block) !== showsOutput(row, event) || (block && !output))) return null;
      changes.push({ detail, row, output });
    }
    return changes;
  }
  /** Deep equality of the plain rows describe() returns (arrays, objects and primitives), without serializing them. */
  function sameValue(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
  }
  /** Gives `live` the children of `fresh`: its leading children equal to fresh ones stay, the rest are replaced. */
  function patchChildren(live, fresh) {
    const liveChildren = live.childNodes, freshChildren = Array.from(fresh.childNodes);
    let same = 0;
    while (same < freshChildren.length && same < liveChildren.length && liveChildren[same].isEqualNode(freshChildren[same])) same++;
    while (liveChildren.length > same) live.lastChild.remove();
    live.append(...freshChildren.slice(same));
  }

  function renderDetail(detail, event, row) {
    // A command shows itself whole below, so the words it was read as are not listed again.
    const paths = row.detail === "command" ? [] : fullPaths(row);
    if (paths.length) {
      const list = document.createElement("div");
      list.className = "act-paths";
      for (const path of paths) {
        const line = document.createElement("div");
        line.textContent = path;
        list.append(line);
      }
      detail.append(list);
    }
    if (row.detail === "command") {
      chatTerminal.renderTerminalCommand(detail, event.text, event.phase);
      const command = detail.querySelector(".bash-command-text");
      if (command) command.classList.add("is-expanded");
      detail.querySelector(".bash-command-toggle")?.remove();
      appendOutput(detail, event.output);
    } else if (row.detail === "diff") {
      chatSyntax.renderGitDiff(detail, row.diff, row.target, event.phase);
    } else if (row.detail === "summary") {
      const summary = document.createElement("div");
      summary.className = "act-summary";
      chatMarkdown.renderAssistantMarkdown(summary, event.summary);
      detail.append(summary);
    } else {
      const text = document.createElement("pre");
      text.className = "act-raw";
      text.textContent = [event.text, event.scope].filter(Boolean).join("\n");
      detail.append(text);
      if (typeof event.output === "string" && event.output) appendOutput(detail, event.output);
    }
  }

  // A detail the reader just opened settles in once (motion.css [data-af-reveal]); restored or re-rendered details do not.
  function reveal(element) {
    element.dataset.afReveal = "";
    element.addEventListener("animationend", function settled(event) {
      if (event.target !== element) return;
      delete element.dataset.afReveal;
      element.removeEventListener("animationend", settled);
    });
  }

  function setExpanded(wrap, expanded) {
    const button = wrap.querySelector(":scope > .act-row");
    const detail = wrap.querySelector(":scope > .act-detail");
    if (!button || !detail || button.getAttribute("aria-expanded") === null) return;
    if (expanded && !detail.childElementCount) builders.get(detail)?.();
    detail.hidden = !expanded;
    button.setAttribute("aria-expanded", String(expanded));
  }

  function renderRow(list, event, row) {
    const wrap = document.createElement("div");
    wrap.className = "act-row-wrap";
    wrap.setAttribute("role", "listitem");
    wrap.dataset.kind = row.kind;
    wrap.dataset.phase = row.phase;
    wrap.dataset.rowKey = row.key;
    const expandable = Boolean(row.detail);
    const button = document.createElement(expandable ? "button" : "div");
    button.className = "act-row";
    if (expandable) {
      button.type = "button";
      button.setAttribute("aria-expanded", "false");
    } else {
      button.tabIndex = 0;
    }
    // Four states, each with its own mark (the shared state mark) and words: running (spinner, "Running"), waiting for
    // 사용자님's approval (speech bubble, "Waiting for approval"), failed (circle with !, "… failed" and the reason on
    // the next line) and done (the kind icon alone, "Ran").
    const state = rowState(event, row);
    const running = state === "running";
    const mark = span("act-mark");
    mark.setAttribute("aria-hidden", "true");
    if (state !== "done" && state !== "open") {
      mark.classList.add("is-" + state);
      mark.append(globalThis.AgentFactoryComponents.stateMark({ kind: running ? "working" : state }));
    }
    wrap.dataset.state = state;
    const verbText = state === "question" ? t(host.decision?.().approval ? "activity.state.approval" : "activity.state.answer") : verb(row);
    button.append(mark, icon(row.kind), span("act-verb", verbText));
    if (row.target || row.scope || row.argument) appendTarget(button, row);
    const meta = span("act-meta");
    const pieces = resultText(row.result);
    if (row.stats) {
      const stats = span("act-stats");
      stats.append(span("git-diff-count-addition", "+" + row.stats.additions), " ", span("git-diff-count-deletion", "−" + row.stats.deletions));
      meta.append(stats);
    }
    const compactPieces = resultText(row.result, true);
    for (const [index, piece] of pieces.entries()) {
      if (meta.childNodes.length) meta.append(" · ");
      if (compactPieces[index] !== piece) {
        meta.append(span("act-result-full", piece), span("act-result-compact", compactPieces[index]));
      } else meta.append(piece);
    }
    const took = eventDuration(event);
    if (running && Number.isFinite(event.startedAt)) {
      if (meta.childNodes.length) meta.append(" · ");
      const elapsed = span("act-elapsed", elapsedSeconds(event.startedAt));
      elapsed.dataset.startedAt = String(event.startedAt);
      elapsedItems.add(elapsed);
      meta.append(elapsed);
    } else if (took !== undefined && row.phase !== "started") {
      if (meta.childNodes.length) meta.append(" · ");
      meta.append(duration(took));
    }
    if (meta.childNodes.length) button.append(meta);
    const label = [verbText, row.target, row.scope ? t("activity.target.in", "", row.scope).trim() : "", row.argument,
      row.stats ? "+" + row.stats.additions + " −" + row.stats.deletions : "", ...pieces,
      took !== undefined && row.phase !== "started" ? duration(took) : ""].filter(Boolean).join(", ");
    button.setAttribute("aria-label", label);
    tooltips.set(button, tooltipText(event, row));
    wrap.append(button);
    // A failed row always says why on its own line: its diagnostic line, or that the output named none (the exit code
    // stays in the row's result).
    if (row.phase === "failed") {
      const message = model.errorLine(event) || t("activity.error.unrecorded");
      const reason = span("act-error", message);
      reason.title = message;
      wrap.append(reason);
    }
    if (expandable) {
      const detail = document.createElement("div");
      detail.className = "act-detail";
      detail.hidden = true;
      builders.set(detail, function () { renderDetail(detail, event, row); });
      button.addEventListener("click", function () {
        const expanding = button.getAttribute("aria-expanded") !== "true";
        setExpanded(wrap, expanding);
        if (expanding) reveal(detail);
      });
      wrap.append(detail);
    }
    list.append(wrap);
    if (running) ensureElapsedTimer();
  }

  /** running | question (its run waits for 사용자님) | failed | done | open (started, its run no longer running). */
  function rowState(event, row) {
    if (row.phase === "failed") return "failed";
    if (row.phase !== "started") return "done";
    const runId = /^run-[^:]+(?=:)/.exec(event.id || "")?.[0];
    if (runId && runId === host.decision?.().runId) return "question";
    return host.isRunning() ? "running" : "open";
  }

  // Consecutive row messages share one verb column sized to their longest verb, so targets start
  // together. Verb widths come from a canvas, not layout; only the group around a change is updated.
  function verbWidth(text) {
    let width = verbWidths.get(text);
    if (width !== undefined) return width;
    if (measure === undefined) {
      const style = getComputedStyle(timeline);
      const context = document.createElement("canvas").getContext("2d");
      if (context) context.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(" ");
      measure = context ? { context, size: parseFloat(style.fontSize) } : null;
    }
    width = measure ? Math.ceil(measure.context.measureText(text).width / measure.size * 100) / 100 : 0;
    verbWidths.set(text, width);
    return width;
  }

  function isRowMessage(node) {
    return Boolean(node?.classList?.contains("message-activity-row"));
  }

  // Same names within one group of consecutive row messages get the parent directories that tell them apart.
  function relabelPaths(group) {
    const parse = (node, key) => JSON.parse(node.dataset[key]);
    const names = group.flatMap(item => Array.from(item.querySelectorAll(".act-target-tail[data-paths]")));
    const scopes = group.flatMap(item => Array.from(item.querySelectorAll(".act-scope[data-scopes]")));
    const peers = [...names.flatMap(node => parse(node, "paths")), ...scopes.flatMap(node => parse(node, "scopes"))];
    for (const node of names) {
      const text = pathLabel(parse(node, "paths"), peers);
      if (node.textContent !== text) node.textContent = text;
    }
    for (const node of scopes) {
      const text = " " + t("activity.target.in", "", pathLabel(parse(node, "scopes"), peers)).trim();
      if (node.textContent !== text) node.textContent = text;
    }
  }

  function alignVerbColumns(records) {
    const done = new Set();
    for (const record of records) {
      for (const node of [...record.addedNodes, record.previousSibling, record.nextSibling]) {
        if (!isRowMessage(node) || done.has(node) || !node.isConnected) continue;
        let first = node;
        while (isRowMessage(first.previousElementSibling)) first = first.previousElementSibling;
        const group = [];
        for (let item = first; isRowMessage(item); item = item.nextElementSibling) {
          group.push(item);
          done.add(item);
        }
        const previous = alignedGroups.get(first);
        if (previous && previous.length === group.length && previous.every((item, index) => item === group[index])) continue;
        alignedGroups.set(first, group);
        relabelPaths(group);
        const width = Math.max(...group.map(item => listWidths.get(item.querySelector(":scope > .act-list")) || 0)) + "em";
        for (const item of group) {
          if (item.style.getPropertyValue("--act-verb-width") !== width) item.style.setProperty("--act-verb-width", width);
        }
      }
    }
  }
  // Message insertion, replacement and removal are synchronous; the observer runs before paint.
  new MutationObserver(alignVerbColumns).observe(timeline, { childList: true });

  /** Renders an activity event as one or more rows in its message content. */
  function render(content, event) {
    content.classList.add("act-list");
    content.setAttribute("role", "list");
    let widest = 0;
    for (const row of model.describe(event)) {
      renderRow(content, event, row);
      widest = Math.max(widest, verbWidth(verb(row)));
    }
    listWidths.set(content, widest);
  }

  function expandedKeys(element) {
    return Array.from(element.querySelectorAll(".act-row-wrap")).filter(function (wrap) {
      return wrap.querySelector(":scope > .act-row")?.getAttribute("aria-expanded") === "true";
    }).map(wrap => wrap.dataset.rowKey);
  }

  function restoreExpanded(element, keys) {
    if (!Array.isArray(keys) || !keys.length) return;
    for (const wrap of element.querySelectorAll(".act-row-wrap")) {
      if (keys.includes(wrap.dataset.rowKey)) setExpanded(wrap, true);
    }
  }

  // Running rows tick their elapsed seconds in place; nothing else re-renders.
  function ensureElapsedTimer() {
    if (elapsedTimer) return;
    elapsedTimer = setInterval(function () {
      if (document.hidden) return;
      let shown = 0;
      for (const item of elapsedItems) {
        if (!timeline.contains(item)) {
          if (elapsedShown.has(item)) elapsedItems.delete(item);
          continue;
        }
        elapsedShown.add(item);
        shown++;
        const text = elapsedSeconds(Number(item.dataset.startedAt));
        if (item.textContent !== text) item.textContent = text;
      }
      if (!shown) {
        clearInterval(elapsedTimer);
        elapsedTimer = undefined;
        // What is not in the conversation now was never shown or has left it.
        elapsedItems.clear();
      }
    }, 1000);
  }

  function hideTooltip() {
    clearTimeout(tooltipTimer);
    tooltipTimer = undefined;
    if (!tooltip || tooltip.hidden) return;
    tooltip.hidden = true;
    document.querySelector("[aria-describedby='activity-tooltip']")?.removeAttribute("aria-describedby");
  }

  // A row's tip, or a shown time's full date and time (activity-model.js timeStamp).
  function showTooltip(row) {
    const text = tooltips.get(row) ?? row.querySelector?.(":scope > .stream-time-full")?.textContent;
    if (!text || !row.isConnected) return;
    if (!tooltip) {
      tooltip = document.createElement("div");
      tooltip.id = "activity-tooltip";
      tooltip.className = "act-tooltip";
      tooltip.setAttribute("role", "tooltip");
      tooltip.hidden = true;
      document.body.append(tooltip);
    }
    tooltip.textContent = text;
    tooltip.hidden = false;
    row.setAttribute("aria-describedby", "activity-tooltip");
    // Below the row when it fits, otherwise above; the row itself never grows.
    const rect = row.getBoundingClientRect();
    const box = tooltip.getBoundingClientRect();
    const left = Math.max(4, Math.min(rect.left + 24, window.innerWidth - box.width - 4));
    const below = rect.bottom + 4;
    tooltip.style.left = left + "px";
    tooltip.style.top = (below + box.height <= window.innerHeight ? below : Math.max(4, rect.top - box.height - 4)) + "px";
  }

  timeline.addEventListener("pointerover", function (event) {
    const row = event.target.closest?.(".act-row, .stream-time");
    if (!row || row.contains(event.relatedTarget)) return;
    hideTooltip();
    tooltipTimer = setTimeout(function () { showTooltip(row); }, 500);
  });
  timeline.addEventListener("pointerout", function (event) {
    const row = event.target.closest?.(".act-row, .stream-time");
    if (row && !row.contains(event.relatedTarget)) hideTooltip();
  });
  timeline.addEventListener("focusin", function (event) {
    const row = event.target.closest?.(".act-row");
    hideTooltip();
    if (row && row.matches(":focus-visible")) showTooltip(row);
  });
  timeline.addEventListener("focusout", hideTooltip);
  timeline.addEventListener("scroll", function () {
    const focused = document.activeElement?.closest?.(".act-row:focus-visible");
    const row = focused || timeline.querySelector(".act-row:hover, .stream-time:hover");
    if (row && timeline.contains(row)) {
      const bounds = timeline.getBoundingClientRect(), rect = row.getBoundingClientRect();
      if (rect.bottom > bounds.top && rect.top < bounds.bottom) {
        // Programmatic scrolling can finish after pointerover. Keep its pending delay,
        // and reposition an already visible tooltip without cancelling the hover.
        if (focused || (tooltip && !tooltip.hidden)) showTooltip(row);
        return;
      }
    }
    hideTooltip();
  }, { passive: true });
  // Arrow keys move between action rows; Escape closes the tooltip.
  timeline.addEventListener("keydown", function (event) {
    const row = event.target.closest?.(".act-row");
    if (!row) return;
    if (event.key === "Escape") { hideTooltip(); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    const rows = Array.from(timeline.querySelectorAll(".act-row"));
    const index = rows.indexOf(row);
    const next = event.key === "Home" ? rows[0] : event.key === "End" ? rows[rows.length - 1] : rows[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
    next.scrollIntoView({ block: "nearest" });
  });

  return { render, updateOutput, expandedKeys, restoreExpanded };
};
