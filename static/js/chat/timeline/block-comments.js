// Comments on an answer's blocks (single-uiux package Q, Orca pattern 6: Orca sends a comment on a diff line back to the
// agent; here the target is a message). Hovering or keyboard-focusing a paragraph, list item, table row or code block of a
// finished Main answer or helper result shows a comment action beside it; the comment opens under the block, gathers
// above the composer as "의견 N개" where it can be edited or removed, and goes with the next message: each comment after
// its block quoted as it is shown, then what the Human wrote in the composer. The answer itself never changes.
// Comments on a helper's result go to Main like any message (the single screen has no helper conversation of its own;
// the conductor's rework path changes the task loop behind the owning session), naming the helper before the quote.
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.blockComments = function (host) {
  "use strict";
  const { state, t, persist, container, onChange } = host;
  const components = globalThis.AgentFactoryComponents;
  const SCOPES = ".message-assistant .message-content, .helper-result";
  const BLOCKS = "p, li, tr, pre";
  // Parts of an answer that are not its text: actions, headings the screen adds, progress, cards and editors.
  const SKIP = ".answer-copy-rail, .output-request, .output-summary, .output-session-status, .output-progress, .execution-references, "
    + ".task-flow, .interview-choices, .decision-actions, .af-comment-editor, .message-editor, summary, button, thead, .helper-failure, .helper-question";
  state.blockComments = (Array.isArray(state.blockComments) ? state.blockComments : [])
    .filter(item => item && typeof item.quote === "string" && typeof item.text === "string" && item.text.trim());
  let shown, trigger, anchor;

  /** The finished answer event a scope shows, or true for a helper result; undefined while it streams or is progress. */
  function scopeEvent(scope) {
    const message = scope.closest(".message");
    if (!message) return true;
    if (message.classList.contains("message-commentary")) return undefined;
    const event = state.timeline.find(item => item.id === message.dataset.id);
    return event && !event.streaming && event.type === "assistant" ? event : undefined;
  }

  function scopeOf(block, known) {
    const scope = block.closest(SCOPES);
    if (!scope || block.closest(SKIP)) return undefined;
    const event = known ?? scopeEvent(scope);
    if (!event) return undefined;
    const runId = event.presentation && block.closest("[data-run-id]")?.dataset.runId;
    const run = runId && event.presentation.runs?.find(item => item.runId === runId);
    if (run && (!run.final || run.conflicts?.length)) return undefined;
    return scope;
  }

  /** The commentable block an event target belongs to: its nearest paragraph, list item, body row or code block. */
  function blockAt(target, known) {
    const block = target instanceof Element ? target.closest(BLOCKS) : undefined;
    if (!block) return undefined;
    if (block.tagName === "TR" && !block.cells.length) return undefined;
    if (!block.textContent.trim()) return undefined;
    return scopeOf(block, known) ? block : undefined;
  }

  /** The block's text as shown, unchanged: a code block keeps its fence and language, a row keeps its table header. */
  function quoteOf(block) {
    if (block.tagName === "PRE") {
      const code = block.querySelector("code") || block;
      const language = /(?:^|\s)language-([\w+#.-]+)/.exec(code.className)?.[1] || "";
      return "```" + language + "\n" + code.textContent.replace(/\n$/, "") + "\n```";
    }
    if (block.tagName === "TR") {
      const row = element => "| " + [...element.cells].map(cell => cell.innerText.replace(/\s*\n\s*/g, " ").trim()).join(" | ") + " |";
      const header = block.closest("table")?.tHead?.rows[0];
      return header ? [row(header), "| " + [...header.cells].map(() => "---").join(" | ") + " |", row(block)].join("\n") : row(block);
    }
    const copy = block.cloneNode(true);
    copy.querySelectorAll("ul, ol, .af-comment-anchor, .af-comment-editor").forEach(node => node.remove());
    // A detached clone has no layout for innerText, so its line breaks are read by hand.
    copy.querySelectorAll("br").forEach(node => node.replaceWith("\n"));
    return copy.textContent.replace(/[ \t]+\n/g, "\n").trim();
  }

  function sourceOf(block) {
    const helper = block.closest(".helper-result") && block.closest("[data-helper-agent]")?.dataset.helperAgent;
    return helper ? { helper } : undefined;
  }

  function show(block) {
    if (shown === block) return;
    hide();
    shown = block;
    block.classList.add("af-comment-target");
    trigger ||= components.commentTrigger({ label: t("comment.add"), onClick: event => { event.stopPropagation(); open(shown); } });
    trigger.setAttribute("aria-label", t("comment.add"));
    trigger.title = t("comment.add");
    // The action follows the block's last character (a code block: its top-right corner), so it covers no text and
    // never reflows the block; at the right edge, or beside the answer's copy actions, it turns to sit before it.
    anchor ||= Object.assign(document.createElement("span"), { className: "af-comment-anchor" });
    anchor.append(trigger);
    anchor.classList.toggle("af-comment-anchor--corner", block.tagName === "PRE");
    anchor.classList.remove("af-comment-anchor--before");
    const holder = block.tagName === "TR" ? block.cells[block.cells.length - 1] : block;
    holder.insertBefore(anchor, block.tagName === "LI" ? block.querySelector(":scope > ul, :scope > ol") : null);
    if (block.tagName === "PRE") return;
    const place = anchor.getBoundingClientRect(), scope = block.closest(SCOPES);
    let limit = scope.getBoundingClientRect().right;
    const rail = scope.querySelector(":scope .answer-copy-rail")?.getBoundingClientRect();
    if (rail && place.top < rail.bottom && place.bottom > rail.top) limit = Math.min(limit, rail.left);
    anchor.classList.toggle("af-comment-anchor--before", place.right + trigger.offsetWidth + 6 > limit);
  }

  function hide() {
    if (!shown) return;
    shown.classList.remove("af-comment-target");
    anchor?.remove();
    shown = undefined;
  }

  /** Where a block's editor goes: inside a list item, else after the block (a row's or code block's top-level part). */
  function editorPlace(block, scope) {
    if (block.tagName === "LI") return { parent: block, before: null };
    // A row's editor goes after its table; a table or code block may sit in a wrapper of its own (scrolling, code head).
    let part = block.tagName === "TR" ? block.closest("table") : block.tagName === "PRE" ? block.closest(".code-block") || block : block;
    while (part.parentElement && part.parentElement !== scope && part.parentElement.childElementCount === 1
      && !part.parentElement.matches(".markdown-body, .work-doc-markdown, .helper-result")) part = part.parentElement;
    return { parent: part.parentElement, before: part.nextSibling };
  }

  function open(block) {
    if (!block) return;
    const scope = block.closest(SCOPES);
    const quote = quoteOf(block), source = sourceOf(block);
    const place = editorPlace(block, scope);
    const existing = [...place.parent.children].find(node => node.classList.contains("af-comment-editor") && node.dataset.quote === quote);
    if (existing) { existing.focusInput(); return; }
    hide();
    const close = () => {
      editor.remove();
      if (block.isConnected) { block.tabIndex = block.tabIndex >= 0 ? block.tabIndex : -1; block.focus({ preventScroll: true }); }
    };
    // A row's editor opens after its table, so it names the row it comments on.
    const editor = components.commentEditor({ ...(block.tagName === "TR" ? { quote } : {}), label: t("comment.input"), submitLabel: t("comment.submit"), cancelLabel: t("comment.cancel"),
      onSubmit: text => { add({ quote, text, ...(source ? { source } : {}) }); close(); },
      onCancel: close });
    editor.dataset.quote = quote;
    place.parent.insertBefore(editor, place.before);
    editor.focusInput();
  }

  function add(comment) {
    state.blockComments.push(comment);
    render(); persist(); onChange?.();
  }

  function sourceLabel(item) {
    return item.source?.helper ? t("comment.source.helper", item.source.helper) : "";
  }

  function render() {
    const items = state.blockComments;
    container.hidden = items.length === 0;
    if (!items.length) { container.replaceChildren(); return; }
    container.replaceChildren(components.commentList({
      title: t("comment.count", items.length),
      items: items.map(item => ({ quote: item.quote, text: item.text, source: sourceLabel(item) })),
      labels: { edit: t("comment.edit"), remove: t("comment.remove"), save: t("comment.save"), cancel: t("comment.cancel"), comment: t("comment.input") },
      onEdit: (index, text) => { state.blockComments[index] = { ...state.blockComments[index], text }; render(); persist(); },
      onRemove: index => {
        state.blockComments.splice(index, 1); render(); persist(); onChange?.();
        const actions = container.querySelectorAll(".af-comment-entry-actions .af-icon-button");
        (actions[Math.min(index, state.blockComments.length - 1) * 2 + 1] || host.prompt)?.focus();
      }
    }));
  }

  /** The message to send: each comment after its quoted block, then the composer's text. Without comments, the text. */
  function compose(text) {
    const items = state.blockComments;
    if (!items.length) return text;
    const parts = items.map(item => {
      const quoted = item.quote.split("\n").map(line => line ? "> " + line : ">").join("\n");
      const source = sourceLabel(item);
      return (source ? source + "\n" : "") + quoted + "\n\n" + item.text.trim();
    });
    if (text) parts.push(text);
    return parts.join("\n\n");
  }

  function count() { return state.blockComments.length; }
  function clear() { state.blockComments = []; render(); }

  // One keyboard stop per answer: its first block. Arrow keys move between blocks; Enter opens the comment.
  function blocksIn(scope) {
    const event = scopeEvent(scope);
    return event ? [...scope.querySelectorAll(BLOCKS)].filter(block => blockAt(block, event) === block) : [];
  }
  function prepare(scope) {
    if (!scope.isConnected || scope.querySelector("[data-comment-stop]")) return;
    const event = scopeEvent(scope);
    const first = event && [...scope.querySelectorAll(BLOCKS)].find(block => blockAt(block, event) === block);
    if (first) { first.tabIndex = 0; first.dataset.commentStop = ""; }
  }
  let pending = new Set(), frame;
  const observer = new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        const scope = node.closest(SCOPES);
        if (scope) pending.add(scope);
        else node.querySelectorAll?.(SCOPES).forEach(item => pending.add(item));
      }
    }
    if (pending.size && frame === undefined) frame = requestAnimationFrame(() => {
      frame = undefined;
      const scopes = pending; pending = new Set();
      scopes.forEach(prepare);
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });
  document.querySelectorAll(SCOPES).forEach(prepare);

  document.addEventListener("pointerover", event => {
    if (!(event.target instanceof Element) || event.target.closest(".af-comment-trigger")) return;
    const near = event.target.closest(BLOCKS);
    if (shown && near === shown) return;
    const block = blockAt(event.target);
    if (block) show(block);
    else if (shown && !shown.contains(event.target) && document.activeElement !== trigger) hide();
  });
  document.addEventListener("focusin", event => {
    if (event.target === trigger) return;
    const block = blockAt(event.target);
    if (block && block === event.target) show(block);
    else if (shown && !shown.contains(event.target)) hide();
  });
  document.addEventListener("keydown", event => {
    const block = event.target instanceof Element && event.target.matches(BLOCKS) ? blockAt(event.target) : undefined;
    if (!block || block !== event.target || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Enter") { event.preventDefault(); open(block); return; }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const blocks = blocksIn(block.closest(SCOPES));
    const next = blocks[blocks.indexOf(block) + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    block.tabIndex = -1; delete block.dataset.commentStop;
    next.tabIndex = 0; next.dataset.commentStop = "";
    next.focus();
  });

  render();
  return { compose, count, clear, render, open, quoteOf };
};
