// The conductor–performer exchange as documents of their own (Human request 2026-10-18, message 6c7de5cf): the work
// request the conductor wrote and the work report the performer returned render as cards in the chat and the control
// center. A card never folds; the screen that holds it decides what is shown.
globalThis.AgentFactoryWorkDocuments = (function () {
  "use strict";
  const KEYS = { goal: "request.goal", scope: "request.scope", done: "request.completion", references: "request.references" };
  const HEADING = /^#{1,3}\s+(Goal|Scope|Done|References)\s*$/i;
  const REPORT_SECTIONS = [
    ["Summary", "요약", "report.summary"], ["Results", "결과", "report.results"],
    ["Evidence", "근거", "report.evidence"], ["Follow-up", "후속 조치", "report.followup"]
  ];

  function localized(key, fallback) {
    const i18n = globalThis.AgentFactoryI18n;
    if (!i18n) return fallback;
    const value = i18n.format(key, i18n.locale(document.documentElement.lang, document.documentElement.dataset.hostLanguage));
    return value && value !== key ? value : fallback;
  }

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  /** The brief's sections in order (Goal, Scope, Done, References); text outside them stays as it is. */
  function sections(brief) {
    const lines = String(brief || "").replace(/^\s*Title:[^\n]*(?:\n|$)/, "").split(/\r?\n/);
    const found = [];
    let current = { key: "other", lines: [] };
    for (const line of lines) {
      const match = HEADING.exec(line.trim());
      if (!match) { current.lines.push(line); continue; }
      if (current.lines.join("").trim()) found.push(current);
      current = { key: match[1].toLowerCase(), lines: [] };
    }
    if (current.lines.join("").trim()) found.push(current);
    return found.map(section => ({ key: section.key, heading: section.key === "other" ? "" : localized(KEYS[section.key], section.key),
      body: section.lines.join("\n").trim() }));
  }

  /** The request's sections, each under its own heading; `render` turns Markdown into the screen's own rendering. */
  function requestBody(brief, render) {
    return sections(brief).map(section => {
      const block = node("div", "work-doc-section");
      block.dataset.section = section.key;
      if (section.heading) block.append(node("h4", "work-doc-heading", section.heading));
      block.append(render(section.body));
      return block;
    });
  }

  /** Recognize the report contract using Markdown blocks, so examples inside fences stay ordinary text. */
  function report(text, markdown, environment = {}, translate = localized) {
    if (typeof text !== "string" || !markdown || !/^[ \t]*Title:/m.test(text)) return undefined;
    const tokens = markdown.parse(text, environment);
    // A conductor may introduce the report before its standalone Title paragraph.
    const titleIndex = tokens.findIndex((token, index) => token.type === "paragraph_open" && token.level === 0 && token.map
      && /^Title:[ \t]*[^\r\n]+$/.test(tokens[index + 1]?.content || ""));
    if (titleIndex < 0) return undefined;
    const offset = text.split("\n").slice(0, tokens[titleIndex].map[0]).reduce((offset, line) => offset + line.length + 1, 0);
    const title = /^\s*Title:[ \t]*([^\r\n]+)\r?\n(?:[ \t]*\r?\n)+/.exec(text.slice(offset));
    if (!title || tokens[titleIndex + 1]?.content !== title[0].trim()) return undefined;
    const reportTokens = tokens.slice(titleIndex);
    const headings = reportTokens.flatMap((token, index) => token.type === "heading_open" && token.level === 0
      ? [{ tag: token.tag, text: reportTokens[index + 1]?.content, line: token.map[0] }] : []);
    const sections = headings.filter(heading => heading.tag === headings[0]?.tag);
    if (sections.length !== REPORT_SECTIONS.length || sections.some((section, index) =>
      !REPORT_SECTIONS[index].slice(0, 2).includes(section.text))) return undefined;
    // Translate only recognized report headings. Keep the stored/copyable source, examples,
    // subheadings and prose intact; Markdown token maps also cover setext headings.
    const lines = text.split("\n");
    for (const [index, section] of sections.entries()) {
      const [fallback, , key] = REPORT_SECTIONS[index];
      const label = translate(key, fallback);
      lines[section.line] = lines[section.line].replace(section.text, label && label !== key ? label : fallback);
    }
    const bodyStart = offset + title[0].length;
    const bodyLine = text.slice(0, bodyStart).split("\n").length - 1;
    return { title: title[1].trim(), before: text.slice(0, offset), body: text.slice(bodyStart),
      displayBody: lines.slice(bodyLine).join("\n") };
  }

  /** Label–value rows; empty values are left out rather than shown as unrecorded. */
  function facts(rows) {
    const list = node("dl", "work-doc-facts");
    for (const [label, value] of rows) {
      if (value === undefined || value === null || value === "") continue;
      const row = node("div", "work-doc-fact");
      row.append(node("dt", "", label), node("dd", "", value));
      list.append(row);
    }
    return list;
  }

  /**
   * One card: its kind (work request or work report) heads it, then the task, status and who ran it, and the
   * recorded original opens from the header.
   */
  function card({ kind, title, meta, status, onOpen, body }) {
    const section = node("section", "work-doc-card");
    section.dataset.kind = kind;
    const name = localized(kind === "request" ? "card.workRequest" : "card.workReport", kind === "request" ? "Work request" : "Work report");
    section.setAttribute("aria-label", name + (title ? ": " + title : ""));
    const header = node("header", "work-doc-header");
    header.append(node("strong", "work-doc-kind", name));
    if (title) header.append(node("span", "work-doc-title", title));
    if (status) header.append(node("span", "work-doc-status", status));
    if (onOpen) {
      const open = node("button", "work-doc-open", localized("card.original", "Original"));
      open.type = "button";
      open.dataset.document = kind === "request" ? "request" : "result";
      open.setAttribute("aria-label", name + " " + localized("card.original", "Original"));
      open.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); onOpen(); });
      header.append(open);
    }
    section.append(header);
    const details = (meta || []).filter(Boolean);
    if (details.length) section.append(node("div", "work-doc-meta", details.join(" · ")));
    const content = node("div", "work-doc-body");
    content.append(...(body || []));
    section.append(content);
    return section;
  }

  return { sections, requestBody, report, facts, card };
})();
