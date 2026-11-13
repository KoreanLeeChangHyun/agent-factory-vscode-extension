globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Fixed topic and proposal numbers (#12, #12-2) with continue, copy and jump-to-source controls. An answer marks its
// proposals with [[topic: ...]] and [[proposal: ...]]; the host assigns the numbers once and keeps them for the chat.
// Clicking only adds a reference to the composer: it never sends, approves or assigns work (message b407aa7b).
globalThis.AgentFactoryChat.topicReferences = function (host) {
  "use strict";
  const { state, t, vscode, createModeIcon } = host;
  const OPEN = "";
  const CLOSE = "";
  const PLACEHOLDER = /([PT])(\d+)/g;
  const TOPIC_LINE = /^\s{0,3}(?:[-*+]\s+)?\[\[topic:([^\]\n]*)\]\]\s*$/i;
  const PROPOSAL = /\[\[proposal:([^\]\n]*)\]\]/gi;
  const continueIcon = "M9 14 4 9l5-5 M4 9h10a6 6 0 0 1 6 6v5";
  const copyIcon = "M9 9h12v12H9z M6 15H3V3h12v3";
  const openIcon = "M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6";
  let registry = { topics: [], proposals: [] };
  let byKey = new Map();
  let byId = new Map();
  let revision = 0;
  const inFlight = new Set();
  let pendingReveal;
  state.proposalReferences = (Array.isArray(state.proposalReferences) ? state.proposalReferences : [])
    .filter(id => typeof id === "string" && /^\d+-\d+$/.test(id));
  let list;

  function normalizeTitle(value) {
    return String(value).normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase();
  }
  /** Same rule as `proposalKey` in src/modules/chat/topic-references.ts. */
  function proposalKey(runId, title, occurrence) {
    return runId + "\u0000" + normalizeTitle(title) + "\u0000" + occurrence;
  }
  function idOf(record) { return record.topic + "-" + record.number; }
  function topicTitle(number) { return registry.topics.find(topic => topic.number === number)?.title || ""; }
  function hasMarkers(text) { return typeof text === "string" && /\[\[(?:proposal|topic):/i.test(text); }

  /** The original Markdown of one marked proposal: its list item, heading section, table row or paragraph. */
  function proposalBody(lines, index, fenced) {
    const line = lines[index];
    const indent = value => value.match(/^\s*/)[0].length;
    const item = line.match(/^(\s*)(?:[-*+]|\d+[.)])\s+/);
    const heading = line.match(/^\s{0,3}(#{1,6})\s/);
    const body = [line];
    for (let next = index + 1; next < lines.length; next++) {
      const value = lines[next];
      if (fenced[next] && (item || heading)) { body.push(value); continue; }
      if (PROPOSAL.test(value) || TOPIC_LINE.test(value)) { PROPOSAL.lastIndex = 0; break; }
      PROPOSAL.lastIndex = 0;
      if (item) {
        if (!value.trim()) {
          const following = lines.slice(next + 1).find(other => other.trim());
          if (following === undefined || indent(following) <= item[1].length) break;
        } else if (indent(value) <= item[1].length) break;
      } else if (heading) {
        const other = value.match(/^\s{0,3}(#{1,6})\s/);
        if (other && other[1].length <= heading[1].length) break;
      } else if (/^\s*\|/.test(line) || !value.trim()) break;
      body.push(value);
    }
    const margin = item ? item[1].length : 0;
    const text = body.map(value => value.slice(Math.min(margin, indent(value)))).join("\n").replace(PROPOSAL, "");
    return (item || heading ? text.replace(/^(\s*(?:[-*+]|\d+[.)]|#{1,6})\s+)\s+/, "$1") : text.trimStart()).trimEnd();
  }

  /**
   * Replace markers with placeholders that survive Markdown rendering and collect each proposal's group, original
   * text and occurrence. Markers inside fenced code stay literal.
   */
  function parse(text) {
    const lines = String(text).split("\n");
    const fenced = [];
    let fence;
    lines.forEach((line, index) => {
      const mark = line.match(/^\s{0,3}(`{3,}|~{3,})/);
      fenced[index] = Boolean(fence) || Boolean(mark);
      if (mark && !fence) fence = mark[1][0];
      else if (mark && fence === mark[1][0]) fence = undefined;
    });
    const topics = [];
    const proposals = [];
    const occurrences = new Map();
    const output = lines.map((line, index) => {
      if (fenced[index]) return line;
      const topic = line.match(TOPIC_LINE);
      if (topic) {
        const reference = topic[1].trim().match(/^#(\d+)\b\s*(?!\s)(.*)$/);
        topics.push({ title: (reference ? reference[2] : topic[1]).trim() || (reference ? "#" + reference[1] : ""),
          ...(reference ? { ref: Number(reference[1]) } : {}) });
        return OPEN + "T" + (topics.length - 1) + CLOSE;
      }
      if (!PROPOSAL.test(line)) { PROPOSAL.lastIndex = 0; return line; }
      PROPOSAL.lastIndex = 0;
      const body = proposalBody(lines, index, fenced);
      return line.replace(PROPOSAL, function (_, title) {
        const name = title.trim();
        if (!name) return "";
        const normalized = normalizeTitle(name);
        const occurrence = occurrences.get(normalized) || 0;
        occurrences.set(normalized, occurrence + 1);
        proposals.push({ title: name, occurrence, body, group: topics.length - 1 });
        return OPEN + "P" + (proposals.length - 1) + CLOSE;
      });
    });
    return { text: output.join("\n"), topics, proposals };
  }

  /** A proposal before any topic marker opens its own topic named after itself. */
  function groupsOf(parsed) {
    const groups = new Map();
    for (const proposal of parsed.proposals) {
      const topic = proposal.group >= 0 ? parsed.topics[proposal.group] : undefined;
      const key = proposal.group >= 0 ? "t" + proposal.group : "p" + proposal.title;
      if (!groups.has(key)) groups.set(key, { topic: topic?.title ? topic : { title: proposal.title }, proposals: [] });
      groups.get(key).proposals.push({ title: proposal.title, occurrence: proposal.occurrence, body: proposal.body });
    }
    return [...groups.values()];
  }

  /** Only a finished answer of this Main chat with a run identity receives numbers. */
  function numberable(event) {
    return state.role === "main" && Boolean(state.agentId) && !event.streaming && event.phase !== "commentary" && typeof event.runId === "string" && Boolean(event.runId);
  }

  function claim(event, parsed) {
    if (!parsed.proposals.length || !numberable(event)) return;
    const missing = parsed.proposals.filter(proposal => !byKey.has(proposalKey(event.runId, proposal.title, proposal.occurrence)));
    const keys = missing.map(proposal => proposalKey(event.runId, proposal.title, proposal.occurrence)).filter(key => !inFlight.has(key));
    if (!keys.length) return;
    keys.forEach(key => inFlight.add(key));
    vscode.postMessage({ type: "topicReferences.claim", chatId: state.agentId,
      claims: [{ runId: event.runId, ...(event.agentId ? { agentId: event.agentId } : {}), groups: groupsOf(parsed) }] });
  }

  function iconButton(className, icon, label, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "proposal-ref-action " + className;
    button.append(createModeIcon(icon, "proposal-ref-icon"));
    button.title = label;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", function (domEvent) { domEvent.preventDefault(); domEvent.stopPropagation(); action(button); });
    return button;
  }

  function badge(record, pending, source) {
    const element = document.createElement("span");
    element.className = "proposal-ref";
    const number = document.createElement("span");
    number.className = "proposal-ref-number";
    if (!record) {
      element.classList.add("proposal-ref-pending");
      number.textContent = "#…";
      number.title = t(pending ? "proposals.pending" : "proposals.streaming");
      element.append(number);
      return element;
    }
    const id = idOf(record);
    // A summary's source list links to the proposal; only the answer that holds it carries its jump target.
    if (source) element.dataset.proposalSource = id;
    else { element.dataset.proposalId = id; element.tabIndex = -1; }
    number.textContent = "#" + id;
    number.title = "#" + id + " " + record.title;
    const selected = state.proposalReferences.includes(id);
    const add = iconButton("proposal-ref-continue", continueIcon, t(selected ? "proposals.remove" : "proposals.continue", "#" + id), () => toggle(id));
    add.setAttribute("aria-pressed", String(selected));
    const copy = iconButton("proposal-ref-copy", copyIcon, t("proposals.copy", "#" + id), () => copyProposal(id));
    element.append(number, add, copy);
    if (source) element.append(iconButton("proposal-ref-open", openIcon, t("proposals.open", "#" + id + " " + record.title), () => reveal(id)));
    return element;
  }

  /**
   * Under a synthesized summary: the numbered proposals of its source answers. The summary prose is never parsed or
   * numbered itself; each entry is the source answer's own proposal and opens that original.
   */
  function renderSourceProposals(content, runs) {
    const records = [];
    for (const run of runs || []) {
      if (!run?.final || typeof run.runId !== "string" || !hasMarkers(run.text)) continue;
      for (const proposal of parse(run.text).proposals) {
        const record = byKey.get(proposalKey(run.runId, proposal.title, proposal.occurrence));
        if (record && !records.includes(record)) records.push(record);
      }
    }
    if (!records.length) return;
    const list = document.createElement("div");
    list.className = "proposal-source-list";
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", t("proposals.sourceList"));
    const label = document.createElement("span");
    label.className = "proposal-source-label";
    label.textContent = t("proposals.sourceList");
    list.append(label);
    for (const record of records) {
      const item = document.createElement("span");
      item.className = "proposal-source-item";
      const title = document.createElement("span");
      title.className = "proposal-source-title";
      title.textContent = record.title;
      item.append(badge(record, false, true), title);
      list.append(item);
    }
    content.append(list);
  }

  function topicLabel(topic, record, pending) {
    const label = document.createElement("span");
    label.className = "topic-ref-label";
    const number = document.createElement("span");
    number.className = "topic-ref-number";
    number.textContent = record ? "#" + record.topic : pending ? "#…" : "";
    const title = document.createElement("span");
    title.className = "topic-ref-title";
    title.textContent = record ? topicTitle(record.topic) : topic.title;
    label.append(number, title);
    return label;
  }

  /** Replace placeholders in the rendered answer with numbers and controls. */
  function decorate(content, event, parsed) {
    const runId = numberable(event) ? event.runId : undefined;
    // Only an answer of one run (live preview or finished) shows unnumbered placeholders; a synthesized summary has none.
    const ownRun = typeof event.runId === "string" && Boolean(event.runId);
    const records = parsed.proposals.map(proposal => runId ? byKey.get(proposalKey(runId, proposal.title, proposal.occurrence)) : undefined);
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.nodeValue.includes(OPEN)) nodes.push(node);
    for (const node of nodes) {
      const fragment = document.createDocumentFragment();
      let last = 0;
      for (const match of node.nodeValue.matchAll(PLACEHOLDER)) {
        fragment.append(node.nodeValue.slice(last, match.index));
        last = match.index + match[0].length;
        const index = Number(match[2]);
        if (match[1] === "P" && parsed.proposals[index]) {
          // A synthesized answer has no single source run: its markers are removed without numbers.
          if (records[index] || ownRun) fragment.append(badge(records[index], Boolean(runId)));
        } else if (match[1] === "T" && parsed.topics[index]) {
          const first = parsed.proposals.findIndex(proposal => proposal.group === index);
          fragment.append(topicLabel(parsed.topics[index], first >= 0 ? records[first] : undefined, ownRun));
        }
      }
      fragment.append(node.nodeValue.slice(last).replace(/^\s+/, last ? "" : "$&"));
      const parent = node.parentNode;
      parent.replaceChild(fragment, node);
      // A topic marker on its own line becomes a compact label line above its proposals.
      if (parent.matches?.("p") && parent.querySelector(":scope > .topic-ref-label") &&
          Array.from(parent.childNodes).every(child => child.classList?.contains("topic-ref-label") || (child.nodeType === 3 && !child.nodeValue.trim()))) {
        parent.classList.add("topic-ref-line");
      }
    }
    for (const element of content.querySelectorAll(".proposal-ref[data-proposal-id]")) {
      element.closest("li, h1, h2, h3, h4, h5, h6, tr, p")?.classList.add("proposal-ref-block");
    }
    if (runId) claim(event, parsed);
  }

  /** Markdown text with markers replaced, and a finisher that decorates the rendered content. */
  function prepare(event, text) {
    if (!hasMarkers(text)) return { text, finish() {} };
    const parsed = parse(text);
    return { text: parsed.text, finish(content) { decorate(content, event, parsed); } };
  }

  function rebuildIndexes() {
    byKey = new Map(registry.proposals.map(record => [record.key, record]));
    byId = new Map(registry.proposals.map(record => [idOf(record), record]));
  }

  /** Host registry for this chat. Returns true when the view must re-render. */
  function receive(message) {
    if (!message || message.chatId !== state.agentId || !message.registry) return false;
    const topics = Array.isArray(message.registry.topics) ? message.registry.topics : [];
    const proposals = Array.isArray(message.registry.proposals) ? message.registry.proposals : [];
    registry = { topics, proposals };
    rebuildIndexes();
    for (const key of [...inFlight]) if (byKey.has(key) || message.failed) inFlight.delete(key);
    const before = state.proposalReferences.length;
    state.proposalReferences = state.proposalReferences.filter(id => byId.has(id) || !proposals.length);
    revision++;
    renderComposer();
    if (before !== state.proposalReferences.length) host.persist?.();
    return true;
  }

  /** Changes when registered numbers change; selecting references preserves the answer DOM. */
  function renderKey(event) {
    const text = event.presentation ? event.presentation.runs?.map(run => run.text).join("\n") : event.text;
    if (event.type === "user") return typedIds(event.text).length || referencesOf(event).length ? revision : null;
    return hasMarkers(text) ? revision : null;
  }

  function typedIds(text) {
    if (typeof text !== "string" || !registry.proposals.length) return [];
    const prose = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, " ");
    const ids = [];
    for (const match of prose.matchAll(/(?<![\w./:-])#?(\d{1,6})-(\d{1,6})(?![\w-]|\.\d)/g)) {
      const id = Number(match[1]) + "-" + Number(match[2]);
      if (byId.has(id) && !ids.includes(id)) ids.push(id);
    }
    return ids;
  }

  function referencesOf(event) {
    const value = event.proposalReferences || event.submission?.proposalReferences;
    return Array.isArray(value) ? value.filter(id => typeof id === "string") : [];
  }

  // Selection changes only button state. Keep the answer DOM and its keyboard focus intact.
  function refreshSelectionControls() {
    if (typeof document === "undefined") return;
    const selected = new Set(state.proposalReferences);
    for (const badge of document.querySelectorAll(".proposal-ref[data-proposal-id], .proposal-ref[data-proposal-source]")) {
      const id = badge.dataset.proposalId || badge.dataset.proposalSource;
      const button = badge.querySelector(".proposal-ref-continue");
      if (!button) continue;
      const label = t(selected.has(id) ? "proposals.remove" : "proposals.continue", "#" + id);
      button.setAttribute("aria-pressed", String(selected.has(id)));
      button.setAttribute("aria-label", label);
      button.title = label;
    }
  }

  function toggle(id) {
    if (!byId.has(id)) return;
    state.proposalReferences = state.proposalReferences.includes(id)
      ? state.proposalReferences.filter(value => value !== id) : [...state.proposalReferences, id];
    renderComposer();
    refreshSelectionControls();
    host.persist?.();
    const prompt = host.prompt;
    if (prompt && state.proposalReferences.includes(id)) {
      // Keep the draft and caret; the reference only becomes the discussion target.
      const end = prompt.selectionEnd ?? prompt.value.length;
      prompt.focus({ preventScroll: true });
      prompt.setSelectionRange?.(end, end);
    }
  }

  function remove(id, focusNext) {
    const index = state.proposalReferences.indexOf(id);
    if (index < 0) return;
    toggle(id);
    if (!focusNext) return;
    const chips = list ? Array.from(list.querySelectorAll(".proposal-reference-open")) : [];
    (chips[Math.min(index, chips.length - 1)] || host.prompt)?.focus({ preventScroll: true });
  }

  function copyText(record) {
    return "#" + idOf(record) + " " + record.title + "\n" + t("proposals.topicLine", "#" + record.topic, topicTitle(record.topic)) + "\n\n" + record.body;
  }

  function copyProposal(id) {
    const record = byId.get(id);
    if (!record) return;
    vscode.postMessage({ type: "message.copy", text: copyText(record) });
  }

  function rendered(id) {
    return Array.from(document.querySelectorAll(".message .proposal-ref[data-proposal-id]")).find(element => element.dataset.proposalId === id);
  }

  /**
   * Scroll to the answer that holds the proposal and mark it briefly. An answer outside the rendered page is shown
   * through the timeline's page window; one not loaded yet is fetched with the existing older-history request, and the
   * jump continues when that page arrives.
   */
  function reveal(id) {
    pendingReveal = undefined;
    const record = byId.get(id);
    let target = rendered(id);
    if (!target && record && host.revealRun?.(record.runId)) target = rendered(id);
    if (!target) {
      if (record && host.loadOlderHistory?.()) { pendingReveal = id; return false; }
      host.notice?.(t("proposals.sourceUnavailable", "#" + id));
      return false;
    }
    // A source answer under a synthesized summary sits in a collapsed disclosure.
    for (let details = target.closest("details"); details; details = details.parentElement?.closest("details")) details.open = true;
    const block = target.closest(".proposal-ref-block") || target;
    block.scrollIntoView({ block: "center" });
    block.classList.remove("proposal-ref-target");
    void block.offsetWidth;
    block.classList.add("proposal-ref-target");
    setTimeout(() => block.classList.remove("proposal-ref-target"), 1600);
    target.focus({ preventScroll: true });
    return true;
  }

  /** Older history arrived: continue a jump that was waiting for it. */
  function historyLoaded() {
    if (pendingReveal) reveal(pendingReveal);
  }

  function chip(id, removable) {
    const record = byId.get(id);
    const item = document.createElement("span");
    item.className = "proposal-reference-chip";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "proposal-reference-open";
    const number = document.createElement("span");
    number.className = "proposal-reference-number";
    number.textContent = "#" + id;
    open.append(number);
    if (record) {
      const title = document.createElement("span");
      title.className = "proposal-reference-title";
      title.textContent = record.title;
      open.append(title);
    }
    open.title = t("proposals.open", "#" + id + (record ? " " + record.title : ""));
    open.addEventListener("click", () => reveal(id));
    item.append(open);
    if (removable) {
      open.addEventListener("keydown", function (event) {
        if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); remove(id, true); }
      });
      const close = document.createElement("button");
      close.type = "button";
      close.className = "proposal-reference-remove";
      close.textContent = "×";
      close.title = t("proposals.remove", "#" + id);
      close.setAttribute("aria-label", t("proposals.remove", "#" + id));
      close.addEventListener("click", () => remove(id, true));
      item.append(close);
    }
    return item;
  }

  function renderComposer() {
    const anchor = host.attachmentList;
    if (!anchor) return;
    if (!list) {
      list = document.createElement("div");
      list.className = "proposal-reference-list";
      anchor.before(list);
    }
    list.setAttribute("aria-label", t("proposals.selected"));
    list.replaceChildren(...state.proposalReferences.map(id => chip(id, true)));
    list.hidden = !state.proposalReferences.length;
  }

  /** Selected and typed references under a sent message; each opens its original answer. */
  function renderUserReferences(content, event) {
    const ids = [...new Set([...referencesOf(event), ...typedIds(event.text)])];
    if (!ids.length) return;
    const trail = document.createElement("div");
    trail.className = "proposal-reference-trail";
    trail.setAttribute("aria-label", t("proposals.referenced"));
    trail.append(...ids.map(id => chip(id, false)));
    content.append(trail);
  }

  /** The selection travels with this send; the composer is cleared like the draft. */
  function takeSelection() {
    const selected = state.proposalReferences.filter(id => byId.has(id));
    state.proposalReferences = [];
    renderComposer();
    refreshSelectionControls();
    return selected;
  }

  function selection() { return state.proposalReferences.filter(id => byId.has(id)); }

  renderComposer();

  return { prepare, receive, renderKey, renderComposer, renderUserReferences, renderSourceProposals, historyLoaded, takeSelection,
    selection, toggle, reveal, copyText, parse, proposalKey };
};
