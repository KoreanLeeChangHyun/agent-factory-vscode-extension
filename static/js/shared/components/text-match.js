// Search matching shared by the chat's searchable lists: quick jump (single-uiux G1) and conversation history (H).
// A query is folded once (fold) and its matches are marked in the shown text (static/css/chat/panels.css `mark`).
(function (root) {
  "use strict";
  const components = root.AgentFactoryComponents || (root.AgentFactoryComponents = {});

  function fold(text, locale) { return String(text ?? "").normalize("NFC").toLocaleLowerCase(locale); }

  // Match by grapheme so case folding and composed Korean never split a displayed character.
  function mark(element, display, query, locale) {
    element.replaceChildren();
    if (!query) { element.textContent = display; return; }
    const segments = Array.from(new Intl.Segmenter(locale, { granularity: "grapheme" }).segment(display));
    const folded = segments.map(part => part.segment.toLocaleLowerCase(locale));
    const haystack = folded.join("");
    const ranges = [];
    for (let offset = 0, match; (match = haystack.indexOf(query, offset)) !== -1; offset = match + query.length) ranges.push([match, match + query.length]);
    let offset = 0;
    for (let i = 0; i < segments.length; i++) {
      const end = offset + folded[i].length;
      const marked = ranges.some(([start, finish]) => offset < finish && end > start);
      const last = element.lastChild;
      if (marked && last?.nodeName === "MARK") last.textContent += segments[i].segment;
      else if (marked) { const node = document.createElement("mark"); node.textContent = segments[i].segment; element.append(node); }
      else element.append(document.createTextNode(segments[i].segment));
      offset = end;
    }
  }

  // A long text shows the words around its first match.
  function snippet(text, query, locale) {
    let start = Math.max(0, fold(text, locale).indexOf(query) - 30);
    if (start && /[\uDC00-\uDFFF]/.test(text[start])) start++;
    return (start ? "…" : "") + text.slice(start, start + 160);
  }

  components.textMatch = { fold, mark, snippet };
})(globalThis);
