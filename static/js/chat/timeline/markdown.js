globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.markdown = function (host) {
  "use strict";

  const {
    t, vscode, applySyntaxHighlighting
  } = host;

  const markdown = typeof globalThis.markdownit === "function"
    ? globalThis.markdownit({ html: false, linkify: true, typographer: false }).use(markdownMath).use(markdownSafeMarkup).use(markdownCjkEmphasis).use(markdownCodeBlocks).use(markdownTables)
    : undefined;
  // Heavy renderers load beside markdown-it only when a message needs them.
  const vendorBase = document.querySelector('script[src*="markdown-it.min.js"]')?.src;
  const scriptNonce = document.currentScript?.nonce;
  const vendorLoads = new Map();
  const mermaidImages = new Map();
  let mermaidQueue = Promise.resolve();
  let mermaidSequence = 0;
  function renderExecutionReferences(container, references) {
    const list = document.createElement("ul");
    list.className = "execution-references agents-list";
    list.setAttribute("aria-label", t("ui.execution.identifiers"));
    for (const reference of references) {
      const row = document.createElement("li");
      row.className = "execution-reference";
      const expectedRole = reference.label === "Work Agent" ? "work" : reference.label === "예약된 Verification Agent" ? "verification" : undefined;
      const canOpen = expectedRole && host.state.role === "main" && host.state.childAgents.some(function (agent) {
        return agent.agentId === reference.id && agent.role === expectedRole;
      });
      const main = document.createElement(canOpen ? "button" : "div");
      main.className = "agent-item execution-reference-main";
      if (canOpen) {
        main.type = "button";
        main.title = reference.id + t("ui.chat.with.session");
        main.addEventListener("click", function () {
          if (host.state.childAgents.some(function (agent) { return agent.agentId === reference.id && agent.role === expectedRole; })) {
            vscode.postMessage({ type: "agent.open", agentId: reference.id });
          }
        });
      }
      const label = document.createElement("span");
      label.className = "agent-role";
      label.textContent = ({ "Work Agent": t("reference.work.agent"), "Work Run": t("reference.work.run"), "Work Session": t("reference.work.session"), "Loop": t("reference.loop"), "예약된 Verification Agent": t("ui.reserved.verification.agent") })[reference.label] || reference.label;
      const id = document.createElement("span");
      id.className = "execution-reference-id";
      id.textContent = reference.id;
      main.append(label, id);
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "execution-reference-copy setting-button";
      copy.textContent = t("ui.copy");
      copy.setAttribute("aria-label", label.textContent + " " + reference.id + t("ui.copy.fafe60"));
      copy.addEventListener("click", function () { vscode.postMessage({ type: "reference.copy", id: reference.id }); });
      row.append(main, copy);
      list.append(row);
    }
    container.append(list);
  }
  // Keep unchanged top-level DOM (including resolved images and highlighted code),
  // but compare output from a full parse so later reference definitions can update it.
  const markdownParts = new WeakMap();
  const reportCards = new WeakMap();
  // A re-rendered answer gets a new container; parts from its previous render (same answer key) are moved over
  // instead of being rebuilt, so highlighting, image resolution and diagrams are not repeated on every update.
  const reusableParts = new Map();
  let activeReuse;
  function reusablePart(source) {
    const list = activeReuse?.pool.get(source);
    while (list?.length) {
      const node = list.shift();
      // A node already placed in this render (for example by an earlier part of the same answer) stays where it is.
      if (node.parentNode && !activeReuse.used.has(node)) return node;
    }
    return undefined;
  }
  function renderAssistantMarkdown(container, text, environment, stream) {
    if (!markdown) {
      container.textContent = text;
      return;
    }
    container.classList.add("markdown-body");
    if (!streamParts) stream = undefined;
    const tables = stream ? undefined : [];
    const placed = placeMarkdownNodes(container, stream ? streamingNodes(container, text, stream) : parsedNodes(markdown.render(text, Object.assign(environment || {}, { tables }))));
    finishAssistantMarkdown(container, Boolean(stream), stream ? placed : undefined);
    if (tables) addTableCopies(container, text, tables);
  }
  function parsedNodes(html) {
    const fragment = document.createElement("template");
    fragment.innerHTML = html;
    return Array.from(fragment.content.childNodes).map(function (node) {
      return { source: node.outerHTML ?? node.textContent, node };
    });
  }
  function placeMarkdownNodes(container, items) {
    const previous = markdownParts.get(container) || [];
    const existing = Array.from(container.childNodes);
    const parts = [];
    // The parts this update placed new or changed; the parts it kept as they were were decorated when they were placed.
    const placed = [];
    const children = items.map(function (item, index) {
      const source = item.source;
      // Decorations (copy controls, execution references) can change DOM indices between renders.
      // Reuse the actual parsed node, never whichever child now occupies its former position.
      const old = previous[index];
      let kept = item.live || (old?.source === source && old.node.parentNode === container && old.node);
      // The growing last block's element (a long list or table) stays and only its changed children are replaced.
      const shape = item.last && !kept && item.node?.nodeType === Node.ELEMENT_NODE ? item.node.cloneNode(true) : undefined;
      if (!kept && shape && old?.shape && old.node.parentNode === container && !activeReuse?.used.has(old.node) && patchNode(old.node, old.shape, item.node)) {
        kept = old.node;
        placed.push(kept);
      }
      if (!kept) {
        const node = item.node || item.create();
        kept = (node.nodeType === Node.ELEMENT_NODE && reusablePart(source)) || node;
        if (kept === node) placed.push(kept);
      }
      parts.push({ source, node: kept, shape });
      if (activeReuse) {
        activeReuse.used.add(kept);
        const list = activeReuse.next.get(source) || [];
        list.push(kept);
        activeReuse.next.set(source, list);
      }
      return kept;
    });
    // Same result as replaceChildren(...children), but the unchanged leading parts stay attached:
    // a streaming answer grows at its end, so each update detaches and inserts only the changed tail.
    let same = 0;
    while (same < children.length && same < existing.length && existing[same] === children[same]) same++;
    if (same !== children.length || same !== existing.length) {
      for (let index = existing.length - 1; index >= same; index--) existing[index].remove();
      container.append(...children.slice(same));
    }
    markdownParts.set(container, parts);
    return placed;
  }

  // The growing last block parses whole on every update (CommonMark can change any part of a block), but its DOM need
  // not: an element whose new parse differs from the previous one only in some children keeps the children that are
  // the same, so the browser restyles and lays out the changed end of a long list or table instead of all of it. The
  // result is the element a fresh parse gives; the decorations finishAssistantMarkdown adds are idempotent
  // (performance part C, 2026-12-08). The previous parse is kept as an undecorated copy (`shape`).
  /** Makes `live` (drawn from `shape`) equal to `fresh`; false, with nothing changed, when their children cannot be paired. */
  function patchNode(live, shape, fresh) {
    if (fresh.nodeType !== Node.ELEMENT_NODE || shape.nodeType !== Node.ELEMENT_NODE || shape.matches(".code-block") ||
      !shape.cloneNode(false).isEqualNode(fresh.cloneNode(false))) return false;
    const liveChildren = Array.from(live.childNodes);
    // A decoration that added or removed children (a copy action, rendered math) leaves no pairs to compare.
    if (liveChildren.length !== shape.childNodes.length) return false;
    const freshChildren = Array.from(fresh.childNodes);
    const shapeChildren = shape.childNodes;
    let same = 0;
    while (same < freshChildren.length && same < shapeChildren.length && freshChildren[same].isEqualNode(shapeChildren[same])) same++;
    let replaced = same;
    if (same < freshChildren.length && same < shapeChildren.length && patchNode(liveChildren[same], shapeChildren[same], freshChildren[same])) replaced++;
    for (const node of liveChildren.slice(replaced)) node.remove();
    live.append(...freshChildren.slice(replaced));
    return true;
  }

  // Streaming answers (design A, 2026-12-06). A preview used to parse the whole answer on every frame. Now the answer is
  // split at top-level block boundaries: each finished block is parsed once and keeps its result and DOM, and only the
  // growing last block is parsed again. The completed answer is parsed whole once more (renderAssistantMarkdown without
  // a stream), so syntax that needs the whole document ends exactly as before.
  const streamStates = new Map();
  const containerStreams = new WeakMap();
  // The block splitter, the display closing (design B) and the live code blocks (design C) live in markdown-stream.js,
  // which chat.js installs and passes in; a renderer without it (the control center) renders previews whole, as before.
  const streamParts = host.markdownStream;
  function streamingNodes(container, text, stream) {
    const key = stream.key;
    let state = (key && streamStates.get(key)) || containerStreams.get(container);
    if (!state) state = { blocks: [], prefix: "", references: {}, version: 0, last: undefined, lives: [] };
    containerStreams.set(container, state);
    if (key) {
      streamStates.delete(key);
      streamStates.set(key, state);
      // An abandoned preview (a cancelled run) is never completed; keep only the most recent streams.
      for (const old of streamStates.keys()) { if (streamStates.size <= 32) break; streamStates.delete(old); }
    }
    // Finished blocks never change while an answer only grows, so only the text after them is split again.
    // A text that no longer starts with them (a replaced answer) starts over.
    if (!text.startsWith(state.prefix)) Object.assign(state, { blocks: [], prefix: "", references: {}, version: state.version + 1, last: undefined });
    // Link definitions found elsewhere in the answer (the text after an execution identifiers list) apply here too.
    for (const [label, value] of Object.entries(stream.references || {})) {
      if (Object.hasOwn(state.references, label)) continue;
      state.references[label] = value;
      state.version++;
    }
    const sources = state.blocks.map(block => block.text).concat(streamParts.markdownBlocks(text.slice(state.prefix.length)));
    const stable = sources.length - 1;
    const parse = function (source) {
      const environment = { references: Object.assign({}, state.references) };
      const html = markdown.render(source, environment);
      return { html, references: environment.references };
    };
    const fresh = new Set();
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      for (let index = 0; index < stable; index++) {
        const source = sources[index];
        const cached = state.blocks[index];
        if (cached && (cached.version === state.version || !cached.links)) continue;
        const trimmed = source.trimEnd();
        let html;
        // The block was the growing last block until now: reuse that parse when it needed no closing.
        if (!cached && state.last?.trimmed === trimmed && state.last.exact && state.last.version === state.version) html = state.last.html;
        else {
          const result = parse(source);
          html = result.html;
          for (const [label, value] of Object.entries(result.references || {})) {
            if (Object.hasOwn(state.references, label)) continue;
            // A new link definition can change earlier blocks that use it: they parse again in the next pass.
            state.references[label] = value;
            state.version++;
            changed = true;
          }
        }
        if (index >= state.blocks.length) state.prefix += source;
        state.blocks[index] = { text: source, html, version: state.version, links: source.includes("["), sources: undefined };
        fresh.add(index);
      }
      if (!changed) break;
    }
    const items = [];
    for (let index = 0; index < stable; index++) {
      const block = state.blocks[index];
      if (!block.sources || fresh.has(index)) {
        const nodes = parsedNodes(block.html);
        block.sources = nodes.map(node => node.source);
        for (const node of nodes) items.push({ ...node, block: index, fresh: true });
      } else {
        block.sources.forEach(function (source, position) {
          items.push({ source, create: () => parsedNodes(block.html)[position].node });
        });
      }
    }
    const lastSource = sources[stable];
    const closed = streamParts.closeIncompleteMarkdown(lastSource);
    const trimmed = lastSource.trimEnd();
    let last = state.last;
    if (!last || last.text !== closed.text || last.version !== state.version) {
      last = { text: closed.text, trimmed, exact: closed.text === lastSource, version: state.version, html: parse(closed.text).html };
      state.last = last;
    } else Object.assign(last, { trimmed, exact: closed.text === lastSource });
    for (const node of parsedNodes(last.html)) items.push({ ...node, fresh: true, last: true });
    streamParts.connectLiveCode(state, items, closed.partialLine);
    return items;
  }

  function appendAssistantMarkdown(container, text, environment, stream) {
    if (!text) return;
    if (!markdown) {
      container.append(document.createTextNode(text));
      return;
    }
    const fragment = document.createElement("div");
    renderAssistantMarkdown(fragment, text, environment, stream);
    container.append(...fragment.childNodes);
  }
  // A fenced or indented code block sits in a frame with a head line (its language, and a copy action that
  // finishAssistantMarkdown adds), so code reads apart from prose; long code scrolls inside the frame (markdown.css).
  // A Mermaid fence stays bare: renderMermaid replaces it with the diagram.
  function markdownCodeBlocks(md) {
    for (const name of ["fence", "code_block"]) {
      const render = md.renderer.rules[name];
      md.renderer.rules[name] = function (tokens, index, options, environment, self) {
        const html = render(tokens, index, options, environment, self);
        const language = name === "fence" ? md.utils.unescapeAll(tokens[index].info).trim().split(/\s+/)[0] : "";
        if (language === "mermaid") return html;
        return '<div class="code-block"><div class="code-block-head"><span class="code-block-language">' +
          md.utils.escapeHtml(language) + "</span></div>" + html + "</div>\n";
      };
    }
  }
  // A table sits in a frame that holds its copy action at the top right, shown on pointing or focus (markdown.css).
  // A completed answer's tables get the action; it copies the table's Markdown source lines. The renderer records each
  // table's source lines in render order when the caller asks for them (`environment.tables`).
  function markdownTables(md) {
    md.renderer.rules.table_open = function (tokens, index, options, environment, self) {
      if (Array.isArray(environment?.tables)) environment.tables.push(tokens[index].map);
      return '<div class="table-block">' + self.renderToken(tokens, index, options);
    };
    md.renderer.rules.table_close = function (tokens, index, options, environment, self) {
      return self.renderToken(tokens, index, options) + "</div>\n";
    };
  }
  const tableSources = new WeakMap();
  function addTableCopies(container, text, maps) {
    const blocks = Array.from(container.querySelectorAll(".table-block"));
    if (blocks.length !== maps.length) return;
    const lines = text.split("\n");
    blocks.forEach(function (block, index) {
      const map = maps[index];
      if (!map) return;
      // A table inside a quote or a list item copies without the quote marks and indentation around it.
      tableSources.set(block, lines.slice(map[0], map[1]).map(line => line.replace(/^[ \t]*(?:>[ \t]?)*[ \t]*/, "")).join("\n").trim());
      if (!block.querySelector(":scope > .table-copy")) block.append(copyButton("table-copy", t("ui.copy.table"), () => tableSources.get(block)));
    });
  }
  function codeCopyButton(block) {
    return copyButton("code-block-copy", t("ui.copy"), () => block.querySelector("pre > code")?.textContent.replace(/\n$/, ""));
  }
  // The copy action of code blocks and tables: one common icon button that posts the text to copy.
  function copyButton(className, label, read) {
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.classList.add("code-block-copy-icon");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M9 9h12v12H9z M6 15H3V3h12v3");
    icon.append(path);
    const components = globalThis.AgentFactoryComponents;
    const button = components?.iconButton
      ? components.iconButton({ className, ariaLabel: label, icon })
      : Object.assign(document.createElement("button"), { type: "button", className: "af-icon-button " + className, title: label });
    if (!button.childElementCount) button.append(icon);
    button.setAttribute("aria-label", label);
    button.addEventListener("click", function (event) {
      event.stopPropagation();
      const text = read();
      if (text) vscode.postMessage({ type: "message.copy", text });
    });
    return button;
  }
  // Math is tokenized before Markdown escapes so TeX backslashes survive; KaTeX renders MathML, which needs no inline styles under the CSP.
  function markdownMath(md) {
    const escape = md.utils.escapeHtml;
    md.block.ruler.before("fence", "math_block", function (state, startLine, endLine, silent) {
      if (state.sCount[startLine] - state.blkIndent >= 4) return false;
      const first = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]);
      const close = first.startsWith("$$") ? "$$" : first.startsWith("\\[") ? "\\]" : "";
      if (!close) return false;
      let content = first.slice(2).trimEnd();
      let line = startLine;
      let closed = content.endsWith(close);
      if (closed) content = content.slice(0, -2);
      while (!closed) {
        if (++line >= endLine) return false;
        const text = state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]).trimEnd();
        closed = text.endsWith(close);
        content += "\n" + (closed ? text.slice(0, -2) : text);
      }
      if (!content.trim()) return false;
      if (silent) return true;
      const token = state.push("math_block", "div", 0);
      token.block = true;
      token.content = content.trim();
      token.map = [startLine, line + 1];
      state.line = line + 1;
      return true;
    }, { alt: ["paragraph", "reference", "blockquote", "list"] });
    md.inline.ruler.before("escape", "math_inline", function (state, silent) {
      const src = state.src;
      const start = state.pos;
      const open = src.startsWith("\\(", start) ? "\\(" : src.startsWith("$$", start) ? "$$" : src[start] === "$" ? "$" : "";
      if (!open) return false;
      const close = open === "\\(" ? "\\)" : open;
      const from = start + open.length;
      // Currency and shell variables stay text: `$` must hug its content and not close before a digit.
      if (open === "$" && (!src[from] || /\s/.test(src[from]))) return false;
      let end = from;
      while ((end = src.indexOf(close, end)) !== -1) {
        if (open !== "\\(" && src[end - 1] === "\\") { end += 1; continue; }
        if (open === "$" && (/\s/.test(src[end - 1]) || /\d/.test(src[end + 1] || ""))) { end += 1; continue; }
        break;
      }
      // Never reach across a code span.
      if (end === -1 || end === from || src.slice(from, end).includes("`")) return false;
      if (!silent) {
        const token = state.push("math_inline", "span", 0);
        token.content = src.slice(from, end);
        token.info = open === "$$" ? "display" : "";
      }
      state.pos = end + close.length;
      return true;
    });
    md.renderer.rules.math_inline = function (tokens, index) {
      const token = tokens[index];
      return '<span class="math-inline"' + (token.info ? ' data-display="true"' : "") + ' data-tex="' + escape(token.content) + '">' + escape(token.content) + "</span>";
    };
    md.renderer.rules.math_block = function (tokens, index) {
      return '<div class="math-block" data-tex="' + escape(tokens[index].content) + '">' + escape(tokens[index].content) + "</div>\n";
    };
  }
  // Model HTML stays escaped except attribute-free inline formatting tags, and table alignment
  // becomes a class because the webview CSP drops inline style attributes.
  // CommonMark only closes `**` after punctuation when a space or punctuation follows, so Korean particles break
  // `**모바일 앱(1번)**을` and the asterisks stay visible. Next to Korean, Chinese or Japanese text an asterisk run
  // may also close (or open) on that side.
  function markdownCjkEmphasis(md) {
    const prototype = md.inline.State.prototype;
    if (prototype.scanDelims.cjkEmphasis) return;
    const original = prototype.scanDelims;
    const cjk = code => (code >= 0x1100 && code <= 0x11FF) || (code >= 0x2E80 && code <= 0x9FFF) ||
      (code >= 0xA960 && code <= 0xA97F) || (code >= 0xAC00 && code <= 0xD7FF) || (code >= 0xF900 && code <= 0xFAFF) ||
      (code >= 0xFF00 && code <= 0xFFEF);
    const blank = code => Number.isNaN(code) || md.utils.isWhiteSpace(code);
    const scanDelims = function (start, canSplitWord) {
      const result = original.call(this, start, canSplitWord);
      if (this.src.charCodeAt(start) !== 0x2A) return result;
      const before = start > 0 ? this.src.charCodeAt(start - 1) : NaN;
      const after = start + result.length < this.posMax ? this.src.charCodeAt(start + result.length) : NaN;
      if (!result.can_close && !blank(before) && cjk(after)) result.can_close = true;
      if (!result.can_open && !blank(after) && cjk(before)) result.can_open = true;
      return result;
    };
    scanDelims.cjkEmphasis = true;
    prototype.scanDelims = scanDelims;
  }

  function markdownSafeMarkup(md) {
    const safeTags = new Set(["u", "mark", "sub", "sup", "kbd", "ins", "del", "s", "small", "br"]);
    md.inline.ruler.after("escape", "safe_inline_tag", function (state, silent) {
      if (state.src.charCodeAt(state.pos) !== 0x3C) return false;
      const match = /^<(\/?)([a-z]+)\s*(\/?)>/i.exec(state.src.slice(state.pos));
      if (!match) return false;
      const tag = match[2].toLowerCase();
      if (!safeTags.has(tag) || (match[1] && tag === "br")) return false;
      if (!silent) {
        const token = state.push("safe_inline_tag", tag, 0);
        token.meta = { closing: Boolean(match[1]) };
        token.markup = match[0];
      }
      state.pos += match[0].length;
      return true;
    });
    md.renderer.rules.safe_inline_tag = function (tokens, index) {
      const token = tokens[index];
      return token.tag === "br" ? "<br>" : "<" + (token.meta.closing ? "/" : "") + token.tag + ">";
    };
    // Unmatched opening or closing tags fall back to their literal text.
    md.core.ruler.push("safe_inline_tag_balance", function (state) {
      for (const block of state.tokens) {
        if (block.type !== "inline" || !block.children) continue;
        const open = [];
        const unmatched = new Set();
        for (const token of block.children) {
          if (token.type !== "safe_inline_tag" || token.tag === "br") continue;
          if (!token.meta.closing) open.push(token);
          else if (open.length && open[open.length - 1].tag === token.tag) open.pop();
          else unmatched.add(token);
        }
        for (const token of open) unmatched.add(token);
        for (const token of unmatched) { token.type = "text"; token.content = token.markup; }
      }
    });
    md.core.ruler.push("table_align_class", function (state) {
      for (const token of state.tokens) {
        const style = token.attrGet && token.attrGet("style");
        const align = style && /text-align:(left|center|right)/.exec(style);
        if (!align) continue;
        token.attrs = token.attrs.filter(function (attr) { return attr[0] !== "style"; });
        token.attrJoin("class", "align-" + align[1]);
      }
    });
  }
  function loadVendorScript(file, name) {
    if (globalThis[name]) return Promise.resolve(globalThis[name]);
    if (!vendorBase) return Promise.reject(new Error(file));
    if (!vendorLoads.has(file)) {
      vendorLoads.set(file, new Promise(function (resolve, reject) {
        const script = document.createElement("script");
        script.nonce = scriptNonce;
        script.src = new URL(file, vendorBase).href;
        script.onload = function () { globalThis[name] ? resolve(globalThis[name]) : reject(new Error(file)); };
        script.onerror = function () { vendorLoads.delete(file); reject(new Error(file)); };
        document.head.append(script);
      }));
    }
    return vendorLoads.get(file);
  }
  // Unrendered TeX stays visible as source until KaTeX is available; previews render only once it has loaded.
  // While an answer streams, display math that is still being typed stays TeX source instead of an error mark (whose
  // inline colour the CSP refuses); the completed answer renders it as before.
  const MATH = ".math-inline[data-tex], .math-block[data-tex]";
  function renderMath(root, streaming) {
    renderMathNodes(Array.from(root.querySelectorAll(MATH)), streaming);
  }
  function renderMathNodes(nodes, streaming) {
    if (!nodes.length) return;
    const apply = function (katex) {
      for (const node of nodes) {
        const tex = node.dataset.tex;
        if (tex === undefined) continue;
        try {
          katex.render(tex, node, { displayMode: node.classList.contains("math-block") || node.dataset.display === "true", output: "mathml", throwOnError: Boolean(streaming), strict: "ignore", trust: false });
          delete node.dataset.tex;
        } catch {
          if (streaming) node.textContent = tex;
          else node.classList.add("math-error");
        }
      }
    };
    if (globalThis.katex) apply(globalThis.katex);
    else void loadVendorScript("katex.min.js", "katex").then(apply, function () {});
  }
  // Diagrams become data: SVG images: the document CSP blocks Mermaid's inline <style>, an image document does not.
  const MERMAID = "pre > code.language-mermaid:not([data-mermaid])";
  function renderMermaid(codes) {
    for (const code of codes) {
      const source = code.textContent;
      code.dataset.mermaid = "pending";
      const place = function (src) {
        const pre = code.parentElement;
        if (!pre || pre.tagName !== "PRE") return;
        const figure = document.createElement("figure");
        figure.className = "mermaid-diagram";
        const image = document.createElement("img");
        image.alt = source;
        image.src = src;
        figure.append(image);
        pre.replaceWith(figure);
      };
      if (mermaidImages.has(source)) { place(mermaidImages.get(source)); continue; }
      mermaidQueue = mermaidQueue.then(function () {
        return loadVendorScript("mermaid.min.js", "mermaid");
      }).then(async function (mermaid) {
        if (!mermaidImages.has(source)) {
          const light = document.body.classList.contains("vscode-light") || document.body.classList.contains("vscode-high-contrast-light");
          mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: light ? "default" : "dark", htmlLabels: false, flowchart: { htmlLabels: false }, fontFamily: getComputedStyle(document.body).fontFamily });
          const { svg } = await mermaid.render("af-mermaid-" + ++mermaidSequence, source);
          mermaidImages.set(source, svgImageSource(svg));
        }
        place(mermaidImages.get(source));
      }).catch(function () {
        code.dataset.mermaid = "failed";
      });
    }
  }
  function svgImageSource(markup) {
    const svg = new DOMParser().parseFromString(markup, "text/html").querySelector("svg");
    const box = (svg.getAttribute("viewBox") || "").split(/[\s,]+/).map(Number);
    if (box.length === 4 && box[2] > 0 && box[3] > 0) {
      svg.setAttribute("width", String(Math.ceil(box[2])));
      svg.setAttribute("height", String(Math.ceil(box[3])));
      svg.removeAttribute("style");
    }
    const bytes = new TextEncoder().encode(new XMLSerializer().serializeToString(svg));
    let binary = "";
    for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
    return "data:image/svg+xml;base64," + btoa(binary);
  }
  // `placed`: a streaming update decorates only the parts it placed new or changed (placeMarkdownNodes). The parts it kept
  // were decorated when they were placed, and every step below leaves a decorated part as it is, so the answer ends the
  // same as when the whole answer is looked through on every update (performance part M).
  function placedMatches(placed, selector) {
    const found = [];
    for (const root of placed) {
      if (root.nodeType !== Node.ELEMENT_NODE) continue;
      if (root.matches(selector)) found.push(root);
      found.push(...root.querySelectorAll(selector));
    }
    return found;
  }
  function finishAssistantMarkdown(container, streaming, placed) {
    const find = placed ? selector => placedMatches(placed, selector) : selector => Array.from(container.querySelectorAll(selector));
    renderMathNodes(find(MATH), streaming);
    renderMermaid(find(MERMAID));
    resolveLocalImages(find("img[src]"));
    for (const head of find(".code-block > .code-block-head")) {
      if (!head.querySelector(".code-block-copy")) head.append(codeCopyButton(head.parentElement));
    }
    highlightCodes(find("pre > code"), streaming);
    for (const link of find("a")) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
  }
  function resolveLocalImages(images) {
    for (const img of images) {
      const href = img.getAttribute("src");
      if (img.dataset.localImage || !/^(?:file:\/\/|\/|\.\.?\/)/i.test(href)) continue;
      img.dataset.localImage = href;
      img.removeAttribute("src");
      vscode.postMessage({ type: "image.resolve", href });
    }
  }
  function highlightCodes(codes, streaming) {
    for (const code of codes) {
      // A completed answer highlights a streamed code block as a whole; its coloured lines stay until that result replaces them.
      if (!streaming && code.dataset.streamCode) {
        delete code.dataset.streamCode;
        delete code.dataset.highlighted;
      }
      if (code.dataset.highlighted === "true" || code.dataset.mermaid) continue;
      code.dataset.highlighted = "true";
      const languageClass = Array.from(code.classList).find(function (name) { return name.startsWith("language-"); });
      void applySyntaxHighlighting(code, code.textContent, languageClass ? languageClass.slice(9) : "");
    }
  }

  /**
   * Earlier answers marked offers with [[topic: ...]] and [[proposal: ...]] for chat proposal numbers, which were
   * removed (Human 2026-11-19, message f95610ed). A stored answer shows them as plain text: the title stays, the marks
   * go. A proposal title the line already begins with is not repeated. Marks inside fenced code stay literal.
   */
  function stripProposalMarks(text) {
    if (!/\[\[(?:proposal|topic):/i.test(text)) return text;
    const plain = value => value.normalize("NFKC").replace(/[*_`]/g, "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
    let fence;
    return text.split("\n").map(line => {
      const mark = line.match(/^\s{0,3}(`{3,}|~{3,})/);
      const fenced = Boolean(fence) || Boolean(mark);
      if (mark && !fence) fence = mark[1][0];
      else if (mark && fence === mark[1][0]) fence = undefined;
      if (fenced) return line;
      const topic = line.match(/^(\s{0,3}(?:[-*+]\s+)?)\[\[topic:([^\]\n]*)\]\]\s*$/i);
      if (topic) {
        const title = topic[2].trim().replace(/^#\d+\b\s*/, "");
        return title ? topic[1] + title : "";
      }
      return line.replace(/\[\[proposal:([^\]\n]*)\]\][ \t]*/gi, function (marker, title, offset, whole) {
        const name = title.trim();
        const rest = plain(whole.slice(offset + marker.length));
        return !name || rest.startsWith(plain(name)) ? "" : rest ? name + " " : name;
      });
    }).join("\n");
  }

  // A structured agent envelope ({ status, resultPath, resultText, decisionKind }) shows only its result text.
  function assistantDisplayText(value) {
    if (typeof value !== "string") return value;
    return stripProposalMarks(envelopeText(value));
  }
  function envelopeText(value) {
    let candidate = value.trim();
    const listItem = candidate.match(/^(?:[-+*]|\u2022)[ \t]+(\{[\s\S]*\})$/);
    if (listItem) candidate = listItem[1];
    if (!candidate.startsWith("{")) return value;
    let envelope;
    try { envelope = JSON.parse(candidate); } catch { return value; }
    if (!envelope || Array.isArray(envelope) || typeof envelope !== "object") return value;
    const keys = Object.keys(envelope);
    const allowed = new Set(["decisionKind", "decisionScope", "resultPath", "resultText", "status"]);
    if (envelope.decisionScope !== undefined && envelope.decisionScope !== null &&
        !["task-execution", "scope-expansion", "external-prerequisite"].includes(envelope.decisionScope)) return value;
    return keys.every(key => allowed.has(key)) && typeof envelope.status === "string" &&
      typeof envelope.resultPath === "string" && typeof envelope.resultText === "string"
      ? envelope.resultText : value;
  }
  /** An answer's body: execution identifiers become their list, the rest is Markdown. Shared by the chat and performer views. */
  // While an answer streams, the report card and execution identifier recognizers read block-wise tokens
  // (markdown-stream.js blockTokens) instead of parsing the whole answer on every update; each keeps its own cache.
  const tokenStreams = new Map();
  const containerTokens = new WeakMap();
  const STREAM_PARTS = ["", ":before", ":references", ":after"];
  function streamingParser(container, key, role) {
    if (!streamParts?.blockTokens) return markdown;
    let caches = key ? tokenStreams.get(key) : containerTokens.get(container);
    if (!caches) {
      caches = {};
      if (key) {
        tokenStreams.set(key, caches);
        for (const old of tokenStreams.keys()) { if (tokenStreams.size <= 32) break; tokenStreams.delete(old); }
      } else containerTokens.set(container, caches);
    }
    const cache = caches[role] || (caches[role] = {});
    return { parse: (source, environment) => streamParts.blockTokens(markdown, cache, source, environment) };
  }
  function renderAssistantText(container, text, phase, options) {
    const reuseKey = options?.reuseKey;
    if (!options?.streaming) {
      if (reuseKey) for (const part of STREAM_PARTS) streamStates.delete(reuseKey + part);
      if (reuseKey) tokenStreams.delete(reuseKey);
      containerStreams.delete(container);
      containerTokens.delete(container);
    }
    if (!reuseKey) return renderAssistantTextBody(container, text, phase, options);
    const outer = activeReuse;
    activeReuse = { pool: reusableParts.get(reuseKey) || new Map(), next: new Map(), used: new Set() };
    try {
      renderAssistantTextBody(container, text, phase, options);
    } finally {
      if (options.keepReusable) reusableParts.set(reuseKey, activeReuse.next); else reusableParts.delete(reuseKey);
      activeReuse = outer;
    }
  }
  function renderAssistantTextBody(container, text, phase, options) {
    const environment = {};
    const documents = globalThis.AgentFactoryWorkDocuments;
    const streaming = Boolean(options?.streaming);
    const answer = container;
    // A streaming answer's parts each keep their block cache; the completed answer renders them whole, as before.
    const stream = part => streaming ? { key: options.reuseKey && options.reuseKey + part, references: environment.references } : undefined;
    const report = phase !== "commentary" && documents?.report(text, streaming ? streamingParser(answer, options.reuseKey, "report") : markdown, environment, t);
    if (report) {
      text = report.before + report.displayBody;
      if (options?.reportCard !== false) {
        text = report.displayBody;
        let view = reportCards.get(container);
        if (!view || view.card.parentNode !== container || view.title !== report.title) {
          const body = document.createElement("div");
          body.className = "work-doc-markdown";
          view = { title: report.title, before: document.createElement("div"), body, card: documents.card({ kind: "report", title: report.title, body: [body] }) };
          container.replaceChildren(view.card);
          markdownParts.delete(container);
          reportCards.set(container, view);
        }
        container.classList.remove("markdown-body");
        if (report.before.trim()) {
          renderAssistantMarkdown(view.before, report.before, environment, stream(":before"));
          if (view.before.parentNode !== container) container.prepend(view.before);
        } else view.before.remove();
        for (const child of Array.from(container.childNodes)) if (child !== view.card && child !== view.before) child.remove();
        container = view.body;
      }
    }
    const extracted = phase !== "commentary" && globalThis.agentFactoryExecutionReferences
      ? globalThis.agentFactoryExecutionReferences.extract(text, streaming ? streamingParser(answer, options.reuseKey, "references") : markdown, environment)
      : { text, references: [] };
    if (extracted.references.length) {
      renderAssistantMarkdown(container, extracted.before, environment, stream(":references"));
      renderExecutionReferences(container, extracted.references);
      appendAssistantMarkdown(container, extracted.after, environment, stream(":after"));
    } else {
      // The answer body, a report card's body and the text around execution identifiers all stream by blocks.
      renderAssistantMarkdown(container, extracted.text, environment, stream(""));
    }
  }

  return {
    renderAssistantMarkdown, markdown, renderMath, renderExecutionReferences,
    appendAssistantMarkdown, assistantDisplayText, stripProposalMarks, renderAssistantText,
    markdownBlocks: streamParts?.markdownBlocks, closeIncompleteMarkdown: streamParts?.closeIncompleteMarkdown
  };
};
