// How each artifact type looks in the panel (design-main-chat 33.4). HTML runs in a sandboxed frame without same-origin,
// so it cannot reach this page or the VS Code API; this page's policy (inherited by the frame) and the frame's own policy
// block every network request, so only resources the file embeds load. SVG and images show as pictures (no scripts).
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.artifactViewers = function (host) {
  "use strict";
  const { t, chatMarkdown, chatSyntax, components } = host;
  const LANGUAGES = { ".py": "python", ".js": "javascript", ".mjs": "javascript", ".ts": "typescript", ".tsx": "tsx", ".jsx": "jsx",
    ".sh": "bash", ".css": "css", ".go": "go", ".rs": "rust", ".java": "java", ".c": "c", ".h": "c", ".cpp": "cpp", ".rb": "ruby",
    ".yaml": "yaml", ".yml": "yaml", ".toml": "toml", ".sql": "sql", ".kt": "kotlin", ".swift": "swift", ".php": "php", ".lua": "lua",
    ".xml": "xml", ".json": "json", ".html": "html", ".md": "markdown", ".svg": "xml", ".csv": "text", ".txt": "text" };
  const FRAME_POLICY = "default-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline' 'nonce-{n}'; "
    + "script-src 'nonce-{n}'; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";
  // Inside the frame: style attributes, moved aside before loading because the inherited policy blocks them as markup, are
  // applied through the style API; and
  // the selected text or last clicked element answers the panel's comment request.
  const FRAME_BRIDGE = "(function(){var last=null;function path(e){var p=[];while(e&&e.nodeType===1&&p.length<6){var s=e.tagName.toLowerCase();"
    + "if(e.id){s+='#'+e.id;p.unshift(s);break;}var i=1,x=e;while((x=x.previousElementSibling))if(x.tagName===e.tagName)i++;p.unshift(s+':nth-of-type('+i+')');e=e.parentElement;}return p.join(' > ');}"
    + "function styles(){document.querySelectorAll('[data-af-style]').forEach(function(e){e.style.cssText=e.getAttribute('data-af-style');e.removeAttribute('data-af-style');});}"
    + "if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',styles);else styles();"
    // The page reports what is chosen as it changes; the panel never posts into the frame. This is text run inside the
    // frame (written as parent["postMessage"]), not a message of the chat webview.
    + "var timer;function report(){clearTimeout(timer);timer=setTimeout(function(){var text=String(window.getSelection()||'').trim(),sel='';"
    + "if(!text&&last){text=(last.innerText||last.textContent||last.outerHTML||'').trim().slice(0,1000);sel=path(last);}"
    + "parent[\'postMessage\']({type:'af-artifact-selection',text:text.slice(0,4000),selector:sel},'*');},60);}"
    + "document.addEventListener('click',function(e){last=e.target;report();},true);"
    + "document.addEventListener('selectionchange',report);})();";
  const nonce = document.querySelector("script[nonce]")?.nonce || "";

  function extension(path) { const name = String(path || ""); const dot = name.lastIndexOf("."); return dot >= 0 ? name.slice(dot).toLowerCase() : ""; }
  function languageOf(path) { return LANGUAGES[extension(path)] || "text"; }

  /** The HTML file as the frame's document, with its scripts and style blocks allowed under this page's nonce. */
  function frameDocument(html) {
    const tagged = String(html).replace(/<(script|style)\b(?![^>]*\bnonce=)/gi, (match, tag) => "<" + tag + ' nonce="' + nonce + '"')
      .replace(/(<[A-Za-z][^<>]*?\s)style(\s*=\s*(?:"[^"]*"|'[^']*'))/g, "$1data-af-style$2");
    const head = '<meta http-equiv="Content-Security-Policy" content="' + FRAME_POLICY.replace(/\{n\}/g, nonce) + '">'
      + '<script nonce="' + nonce + '">' + FRAME_BRIDGE + "</script>";
    return /<head\b[^>]*>/i.test(tagged) ? tagged.replace(/<head\b[^>]*>/i, match => match + head) : "<!doctype html><html><head>" + head + "</head><body>" + tagged + "</body></html>";
  }

  function htmlView(content, title) {
    const frame = document.createElement("iframe");
    frame.className = "artifact-frame";
    frame.title = title;
    frame.setAttribute("sandbox", "allow-scripts allow-modals");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.srcdoc = frameDocument(content);
    return frame;
  }

  function picture(dataUrl, title) {
    const frame = document.createElement("div");
    frame.className = "artifact-picture";
    const image = document.createElement("img");
    image.src = dataUrl;
    image.alt = title;
    image.tabIndex = 0;
    frame.append(image);
    return frame;
  }

  function code(text, path) {
    const pre = document.createElement("pre");
    pre.className = "artifact-code";
    const element = document.createElement("code");
    element.textContent = text;
    pre.append(element);
    void chatSyntax?.applySyntaxHighlighting?.(element, text, languageOf(path));
    return pre;
  }

  function note(text) { return components.emptyState(text, "artifact-note"); }

  /** One CSV/TSV field from `start`: its text and where the next field begins (after its separator or line end). */
  function field(text, start, separator) {
    if (text[start] !== '"') {
      let end = start;
      while (end < text.length && text[end] !== separator && text[end] !== "\n" && text[end] !== "\r") end++;
      return { value: text.slice(start, end), end };
    }
    let value = "", index = start + 1;
    while (index < text.length) {
      if (text[index] === '"' && text[index + 1] === '"') {
        value += '"';
        index += 2;
      } else if (text[index] === '"') {
        index++;
        break;
      } else value += text[index++];
    }
    while (index < text.length && text[index] !== separator && text[index] !== "\n" && text[index] !== "\r") value += text[index++];
    return { value, end: index };
  }

  /** CSV/TSV rows with quoted fields. */
  function parseDelimited(text, separator) {
    const rows = [];
    let row = [], index = 0;
    while (index < text.length) {
      const next = field(text, index, separator);
      row.push(next.value);
      index = next.end;
      if (text[index] === separator) {
        index++;
        continue;
      }
      rows.push(row);
      row = [];
      index += text[index] === "\r" && text[index + 1] === "\n" ? 2 : 1;
    }
    if (row.length) rows.push(row);
    return rows.filter(item => item.some(cell => cell !== ""));
  }

  function table(header, rows) {
    const wrap = document.createElement("div");
    wrap.className = "artifact-table-wrap";
    const element = document.createElement("table");
    element.className = "artifact-table";
    const head = element.createTHead().insertRow();
    for (const cell of header) {
      const th = document.createElement("th");
      th.textContent = String(cell);
      th.scope = "col";
      head.append(th);
    }
    const body = element.createTBody();
    for (const values of rows.slice(0, 2000)) {
      const row = body.insertRow();
      for (let index = 0; index < header.length; index++) row.insertCell().textContent = values[index] === undefined || values[index] === null ? "" : String(values[index]);
    }
    wrap.append(element);
    return wrap;
  }

  /** A bar or line chart from `{chart, labels, series}`; colours come from the theme's chart tokens. */
  function chart(spec) {
    // Drawn at the panel's own width so axis text keeps its CSS size instead of shrinking with the view box.
    const room = document.getElementById("artifact-panel")?.clientWidth || 0;
    const SVG = "http://www.w3.org/2000/svg", width = Math.max(320, Math.min(960, room - 40 || 480)), height = Math.round(Math.min(300, Math.max(200, width * 0.5))), pad = { left: 44, right: 12, top: 12, bottom: 36 };
    const labels = Array.isArray(spec.labels) ? spec.labels.map(String) : [];
    const series = (Array.isArray(spec.series) ? spec.series : []).filter(item => Array.isArray(item?.values)).slice(0, 8);
    const values = series.flatMap(item => item.values.map(Number).filter(Number.isFinite));
    const max = Math.max(0, ...values), min = Math.min(0, ...values), span = max - min || 1;
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.setAttribute("class", "artifact-chart");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", String(spec.title || spec.chart));
    const make = (name, attributes, text) => {
      const node = document.createElementNS(SVG, name);
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
      if (text !== undefined) node.textContent = text;
      svg.append(node);
      return node;
    };
    const plotW = width - pad.left - pad.right, plotH = height - pad.top - pad.bottom;
    const y = value => pad.top + plotH - ((value - min) / span) * plotH;
    for (const tick of [min, min + span / 2, max]) {
      make("line", { x1: pad.left, x2: width - pad.right, y1: y(tick), y2: y(tick), class: "artifact-chart-grid" });
      make("text", { x: pad.left - 6, y: y(tick) + 4, "text-anchor": "end", class: "artifact-chart-axis" }, Number(tick.toFixed(2)).toLocaleString());
    }
    const step = plotW / Math.max(1, labels.length);
    // Each label fits its own slot (about 7px a character at the axis size); the full label stays in the bar tooltip.
    const fit = Math.max(2, Math.floor(step / 7));
    labels.forEach((label, index) => make("text", { x: pad.left + step * (index + 0.5), y: height - pad.bottom + 16, "text-anchor": "middle", class: "artifact-chart-axis" },
      label.length > fit ? label.slice(0, fit - 1) + "…" : label));
    series.forEach((item, seriesIndex) => {
      const tone = "artifact-chart-series-" + (seriesIndex % 8);
      if (spec.chart === "line") {
        const points = item.values.map((value, index) => (pad.left + step * (index + 0.5)) + "," + y(Number(value) || 0)).join(" ");
        make("polyline", { points, class: "artifact-chart-line " + tone });
      } else {
        const barWidth = (step * 0.7) / Math.max(1, series.length);
        item.values.forEach((value, index) => {
          const number = Number(value) || 0, top = Math.min(y(number), y(0));
          const bar = make("rect", { x: pad.left + step * index + step * 0.15 + barWidth * seriesIndex, y: top, width: Math.max(1, barWidth - 2), height: Math.abs(y(number) - y(0)), class: "artifact-chart-bar " + tone });
          const tip = document.createElementNS(SVG, "title"); tip.textContent = (item.name ? item.name + " · " : "") + (labels[index] || "") + ": " + number; bar.append(tip);
        });
      }
    });
    const frame = document.createElement("figure");
    frame.className = "artifact-chart-frame";
    frame.append(svg);
    if (series.length > 1) {
      const legend = document.createElement("figcaption");
      legend.className = "artifact-chart-legend";
      series.forEach((item, index) => { const key = document.createElement("span"); key.className = "artifact-chart-key artifact-chart-series-" + (index % 8); key.textContent = String(item.name || index + 1); legend.append(key); });
      frame.append(legend);
    }
    return frame;
  }

  function dataView(content, path) {
    const ext = extension(path);
    if (ext === ".csv" || ext === ".tsv") {
      const rows = parseDelimited(content, ext === ".tsv" ? "\t" : ",");
      return rows.length ? table(rows[0], rows.slice(1)) : note(t("artifact.list.empty"));
    }
    let value;
    try { value = JSON.parse(content); } catch { return code(content, path); }
    if (value && typeof value === "object" && !Array.isArray(value) && (value.chart === "bar" || value.chart === "line")) {
      const fragment = document.createElement("div");
      fragment.className = "artifact-data";
      const labels = Array.isArray(value.labels) ? value.labels : [];
      const series = Array.isArray(value.series) ? value.series : [];
      fragment.append(chart(value), table(["", ...series.map((item, index) => item?.name || String(index + 1))],
        labels.map((label, index) => [label, ...series.map(item => Array.isArray(item?.values) ? item.values[index] : "")])));
      return fragment;
    }
    if (Array.isArray(value) && value.length && value.every(item => item && typeof item === "object" && !Array.isArray(item))) {
      const header = [...new Set(value.flatMap(item => Object.keys(item)))].slice(0, 50);
      return table(header, value.map(item => header.map(key => typeof item[key] === "object" && item[key] !== null ? JSON.stringify(item[key]) : item[key])));
    }
    return code(JSON.stringify(value, null, 2), path);
  }

  function diagramView(shown, title) {
    if (shown.diagram?.svg) {
      const svg = String(shown.diagram.svg).replace(/<svg\b([^>]*)>/i, (match, attributes) => "<svg" + attributes + "><style>" + String(shown.diagram.styles || "") + "</style>");
      return picture("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), title);
    }
    const fragment = document.createElement("div");
    if (shown.diagramError) fragment.append(note(t("artifact.diagramError", shown.diagramError)));
    fragment.append(code(shown.content || "", ".json"));
    return fragment;
  }

  /** The view of one shown version: `{artifact, version, content?, dataUrl?, diagram?}` from `artifact.py show`. */
  function render(shown) {
    const artifact = shown.artifact || {}, path = shown.version?.path || "", title = artifact.title || path;
    if (shown.tooLarge) return note(t("artifact.tooLarge"));
    switch (artifact.type) {
      case "html": return htmlView(shown.content || "", title);
      case "markdown": {
        const body = document.createElement("div");
        body.className = "artifact-markdown";
        // Document anchors (`<a id="…"></a>` lines) are link targets, not text to read.
        chatMarkdown.renderAssistantMarkdown(body, String(shown.content || "").replace(/^<a id="[^"\n]*"><\/a>[ \t]*$/gm, ""), {});
        return body;
      }
      case "svg": case "image": return shown.dataUrl ? picture(shown.dataUrl, title) : note(t("artifact.noViewer"));
      case "diagram": return diagramView(shown, title);
      case "data": return dataView(shown.content || "", path);
      case "code": case "text": return code(shown.content || "", path);
      default: return note(t("artifact.noViewer"));
    }
  }

  /** A PNG data URL of an SVG or image version, drawn on a canvas at its natural size (at most 4096 px wide). */
  function png(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        const scale = Math.min(2, 4096 / Math.max(1, image.naturalWidth || 1));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round((image.naturalWidth || 800) * scale));
        canvas.height = Math.max(1, Math.round((image.naturalHeight || 600) * scale));
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/png"));
      };
      image.onerror = () => reject(new Error("image"));
      image.src = source;
    });
  }

  const TEXT_TYPES = new Set(["html", "markdown", "svg", "data", "code", "text"]);
  return { render, png, frameDocument, extension, editable: type => TEXT_TYPES.has(type), textual: type => TEXT_TYPES.has(type) || type === "diagram" };
};
