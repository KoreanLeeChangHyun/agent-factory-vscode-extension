globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The highlighter bundle (static/vendor/syntax-highlighter.js, about 3.5 MB) loads the first time code, a command or a
// diff needs colour, not with the page: its address and the page nonce come from this script's own tag.
globalThis.AgentFactoryChat.syntaxLoader = {
  source: document.currentScript?.dataset.highlighterSrc,
  nonce: document.currentScript?.nonce
};
globalThis.AgentFactoryChat.syntax = function (host) {
  "use strict";

  const {
    createActivityPhase, t, renderTimeline
  } = host;

  let syntaxRevision = 0;
  let themeUpdate = 0;
  const loader = globalThis.AgentFactoryChat.syntaxLoader || {};
  // The latest selection from the host; the bundle receives it when it loads.
  let themeSelection = {};
  let highlighterLoad;
  // Fenced text with no language, or a plain-text label, has no colours to add (the bundle returns none for it).
  const plainLanguages = new Set(["text", "plaintext", "txt", "plain"]);
  function needsHighlighter(code, language) {
    const label = String(language || "").trim().toLowerCase().split(/\s+/)[0] || "";
    return label ? !plainLanguages.has(label) : String(code).startsWith("#!");
  }
  // Resolves to the highlighter once its bundle has run and the current theme selection is applied, or to undefined
  // when it cannot load: the text then stays plain and the next caller tries again. Concurrent callers share one load.
  function loadHighlighter() {
    if (!highlighterLoad) {
      highlighterLoad = injectHighlighter().then(configureLoadedTheme).then(function () { return true; }, function () {
        highlighterLoad = undefined;
        return false;
      });
    }
    return highlighterLoad.then(function (loaded) { return loaded ? globalThis.agentFactorySyntaxHighlighter : undefined; });
  }
  function injectHighlighter() {
    if (globalThis.agentFactorySyntaxHighlighter) return Promise.resolve(globalThis.agentFactorySyntaxHighlighter);
    if (!loader.source) return Promise.reject(new Error("syntax-highlighter.js"));
    return new Promise(function (resolve, reject) {
      const script = document.createElement("script");
      script.nonce = loader.nonce;
      script.src = loader.source;
      script.onload = function () {
        if (globalThis.agentFactorySyntaxHighlighter) resolve(globalThis.agentFactorySyntaxHighlighter);
        else reject(new Error("syntax-highlighter.js"));
      };
      script.onerror = function () {
        script.remove();
        reject(new Error("syntax-highlighter.js"));
      };
      document.head.append(script);
    });
  }
  // The first tokenization with a grammar also compiles its patterns. That can pass the bundle's 100 ms per-line limit
  // (TypeScript took 87-130 ms here), which leaves the rest of the line uncoloured, and the bundle caches that result.
  // With the bundle loaded at page start, the host's first theme message usually cleared that result before it was
  // seen; now the first use of a language runs one uncached pass over the first lines, so the cached colour is complete.
  const warmLanguages = new Set();
  async function warmLanguage(highlighter, code, language, dark, highContrast) {
    const key = String(language).trim().toLowerCase();
    if (warmLanguages.has(key) || !highlighter.highlightLines) return;
    warmLanguages.add(key);
    try { await highlighter.highlightLines(code.split("\n", 20).join("\n"), language, dark, highContrast); } catch {}
  }
  // A selection that arrived before the bundle is applied now; a newer selection arriving meanwhile is applied by
  // updateSyntaxTheme, whose warnings then win.
  async function configureLoadedTheme(highlighter) {
    const update = themeUpdate;
    try {
      await highlighter.configureTheme(themeSelection);
    } catch (error) {
      if (update !== themeUpdate) return;
      try { await highlighter.configureTheme({}); } catch {}
      if (update !== themeUpdate) return;
      if (upsertThemeWarning(String(error))) renderTimeline();
    }
  }
  function renderGitDiff(container, diff, fallbackText, phaseValue) {
    container.classList.add("git-diff-content");
    const files = parseGitDiff(diff);
    const additions = files.reduce(function (sum, file) { return sum + file.additions; }, 0);
    const deletions = files.reduce(function (sum, file) { return sum + file.deletions; }, 0);
    const overview = document.createElement("div");
    overview.className = "git-diff-overview";
    overview.append(createActivityPhase(phaseValue));
    const label = document.createElement("span");
    label.append(document.createTextNode(t("ui.edited") + (files.length === 1 ? files[0].path : t("diff.files", files.length || 1)) + " "));
    const stats = document.createElement("span");
    stats.className = "git-diff-stats";
    stats.append("(", createDiffCount("+" + additions, "addition"), " ", createDiffCount("−" + deletions, "deletion"), ")");
    label.append(stats);
    overview.append(label);
    container.append(overview);

    const list = document.createElement("div");
    list.className = "git-diff-files";
    if (files.length === 0) {
      list.textContent = fallbackText;
    } else {
      files.forEach(function (file) {
        const row = document.createElement("div");
        row.className = "git-diff-file";
        const path = document.createElement("span");
        path.textContent = file.path;
        const count = document.createElement("span");
        count.className = "git-diff-file-stats";
        count.append(createDiffCount("+" + file.additions, "addition"), " ", createDiffCount("−" + file.deletions, "deletion"));
        row.append(path, count);
        list.append(row);
      });
    }
    if (files.length !== 1) container.append(list);
    renderDiffView(container, diff, files.length > 1);
  }
  function createDiffCount(text, kind) {
    const count = document.createElement("span");
    count.className = "git-diff-count-" + kind;
    count.textContent = text;
    return count;
  }
  // The whole change in one view of bounded height that scrolls inside itself (Orca's diff card). The activity row is
  // already the one fold, so the full diff is not hidden behind a second one. Each hunk keeps its @@ header, so a jump in
  // the line numbers reads as a new place in the file; a line carries its number and its +/- sign as well as its tint.
  function renderDiffView(container, diff, multipleFiles) {
    const view = document.createElement("pre");
    view.className = "git-diff-view";
    // A view that scrolls is reachable by keyboard; the arrow keys then scroll it.
    view.tabIndex = 0;
    view.setAttribute("aria-label", t("ui.view.git.diff"));
    const code = document.createElement("code");
    let oldLine = 0;
    let newLine = 0;
    let inHunk = false;
    for (const [lineIndex, line] of diff.split("\n").entries()) {
      const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (hunk) {
        oldLine = Number(hunk[1]);
        newLine = Number(hunk[2]);
        inHunk = true;
        const header = document.createElement("span");
        header.className = "git-diff-line git-diff-hunk";
        header.textContent = line;
        code.append(header);
        continue;
      }
      if (line.startsWith("diff --git ")) {
        inHunk = false;
        if (multipleFiles) {
          const file = document.createElement("span");
          file.className = "git-diff-file-header";
          const match = line.match(/^diff --git a\/(.+) b\/(.+)$/);
          file.textContent = match ? match[2] : line.slice(11);
          code.append(file);
        }
        continue;
      }
      if (!inHunk || !/^[ +\-]/.test(line)) continue;
      const number = line.startsWith("-") ? oldLine : newLine;
      if (!line.startsWith("+")) oldLine++;
      if (!line.startsWith("-")) newLine++;
      const row = document.createElement("span");
      row.className = "git-diff-line" + (line.startsWith("+") ? " git-diff-addition" : line.startsWith("-") ? " git-diff-deletion" : "");
      const gutter = document.createElement("span");
      gutter.className = "git-diff-line-number";
      gutter.textContent = String(number);
      const sign = document.createElement("span");
      sign.className = "git-diff-sign";
      sign.textContent = line.slice(0, 1);
      const source = document.createElement("span");
      source.className = "git-diff-source";
      source.textContent = line.slice(1);
      row.append(gutter, sign, source);
      source.dataset.diffIndex = String(lineIndex);
      code.append(row);
    }
    if (!code.querySelector("[data-diff-index]")) return;
    view.append(code);
    container.append(view);
    void applyDiffSyntaxHighlighting(code, diff);
  }
  async function applyDiffSyntaxHighlighting(code, diff) {
    const revision = syntaxRevision;
    const highlighter = await loadHighlighter();
    if (!highlighter || revision !== syntaxRevision) return;
    const elements = new Map(Array.from(code.querySelectorAll("[data-diff-index]")).map(function (element) { return [Number(element.dataset.diffIndex), element]; }));
    const sections = [];
    let path = "";
    let section;
    diff.split("\n").forEach(function (line, index) {
      if (line.startsWith("diff --git ")) {
        const match = line.match(/^diff --git a\/(.+) b\/(.+)$/);
        path = match ? match[2] : "";
        section = undefined;
      } else if (/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(line)) {
        section = { path, entries: [] };
        sections.push(section);
      } else if (section && /^[ +\-]/.test(line)) {
        section.entries.push({ index, prefix: line.slice(0, 1), text: line.slice(1) });
      }
    });
    await Promise.all(sections.map(async function (item) {
      const language = highlighter.languageForPath(item.path);
      if (!language || !item.entries.some(function (entry) { return elements.has(entry.index); })) return;
      await Promise.all(["old", "new"].map(async function (side) {
        const entries = item.entries.filter(function (entry) { return entry.prefix !== (side === "old" ? "+" : "-"); });
        if (entries.length === 0) return;
        try {
          const text = entries.map(function (entry) { return entry.text; }).join("\n");
          await warmLanguage(highlighter, text, language, currentSyntaxThemeClass() !== "light", isHighContrast());
          const highlighted = await highlighter.highlight(text, language, currentSyntaxThemeClass() !== "light", isHighContrast());
          if (revision !== syntaxRevision || !code.isConnected) return;
          entries.forEach(function (entry, index) {
            const element = elements.get(entry.index);
            const tokens = highlighted[index];
            if (element && tokens && (side === "new" || entry.prefix === "-")) renderHighlightedTokens(element, tokens);
          });
        } catch {
        }
      }));
    }));
  }
  async function applySyntaxHighlighting(element, code, language) {
    if (!needsHighlighter(code, language)) return;
    const revision = syntaxRevision;
    const highlighter = await loadHighlighter();
    if (!highlighter || revision !== syntaxRevision) return;
    try {
      const dark = currentSyntaxThemeClass() !== "light";
      await warmLanguage(highlighter, code, language, dark, isHighContrast());
      const highlighted = await highlighter.highlight(code, language, dark, isHighContrast());
      if (revision !== syntaxRevision || !element.isConnected || highlighted.length === 0) return;
      const fragment = document.createDocumentFragment();
      highlighted.forEach(function (tokens, index) {
        if (index > 0) fragment.append(document.createTextNode("\n"));
        appendHighlightedTokens(fragment, tokens);
      });
      element.replaceChildren(fragment);
    } catch {
      // The original text is the progressive fallback when highlighting fails.
    }
  }
  // A streaming code block colours its completed lines as they arrive (markdown.js); `previous` carries the grammar
  // state of the lines already coloured. Resolves to undefined when the language is unknown or the theme changed since.
  async function highlightCodeLines(code, language, previous) {
    if (!needsHighlighter(code, language)) return undefined;
    const revision = syntaxRevision;
    const highlighter = await loadHighlighter();
    if (!highlighter?.highlightLines || revision !== syntaxRevision) return undefined;
    try {
      const result = await highlighter.highlightLines(code, language, currentSyntaxThemeClass() !== "light", isHighContrast(), previous);
      return result && revision === syntaxRevision ? result : undefined;
    } catch {
      return undefined;
    }
  }
  function renderHighlightedTokens(element, tokens) {
    element.replaceChildren();
    appendHighlightedTokens(element, tokens);
  }
  function appendHighlightedTokens(container, tokens) {
    tokens.forEach(function (token) {
      const span = document.createElement("span");
      span.textContent = token.content;
      if (token.color) span.style.color = token.color;
      if (token.fontStyle & 1) span.style.fontStyle = "italic";
      if (token.fontStyle & 2) span.style.fontWeight = "bold";
      if (token.fontStyle & 4) span.style.textDecoration = "underline";
      container.append(span);
    });
  }
  async function updateSyntaxTheme(selection) {
    const update = ++themeUpdate;
    themeSelection = selection;
    syntaxRevision += 1;
    try {
      // Before its first use the bundle is not loaded; it applies this selection when it loads. A reported error is
      // shown now in the words the bundle would use (it throws `new Error(selection.error)`).
      if (globalThis.agentFactorySyntaxHighlighter) {
        await globalThis.agentFactorySyntaxHighlighter.configureTheme(selection);
      } else if (selection.error) {
        throw new Error(selection.error);
      }
      if (update !== themeUpdate) return;
      host.state.timeline = host.state.timeline.filter(function (event) { return event.id !== "syntax-theme-warning"; });
    } catch (error) {
      if (update !== themeUpdate) return;
      try { await globalThis.agentFactorySyntaxHighlighter?.configureTheme({}); } catch {}
      if (update !== themeUpdate) return;
      upsertThemeWarning(String(error));
    }
    if (update === themeUpdate) renderTimeline();
  }
  function upsertThemeWarning(message) {
    const existing = host.state.timeline.find(function (event) { return event.id === "syntax-theme-warning"; });
    if (existing?.text === message) return false;
    if (existing) existing.text = message;
    else host.state.timeline.push({ type: "notice", id: "syntax-theme-warning", level: "warning", text: message });
    return true;
  }
  function isHighContrast() {
    return document.body.classList.contains("vscode-high-contrast") ||
      document.body.classList.contains("vscode-high-contrast-light");
  }
  function currentSyntaxThemeClass() {
    return document.body.classList.contains("vscode-light") ||
      document.body.classList.contains("vscode-high-contrast-light")
      ? "light"
      : "dark";
  }
  function parseGitDiff(diff) {
    const files = [];
    let current;
    diff.split("\n").forEach(function (line) {
      if (line.startsWith("diff --git ")) {
        const match = line.match(/^diff --git a\/(.+) b\/(.+)$/);
        current = { path: match ? match[2] : line.slice(11), additions: 0, deletions: 0 };
        files.push(current);
      } else if (current && line.startsWith("+") && !line.startsWith("+++")) {
        current.additions += 1;
      } else if (current && line.startsWith("-") && !line.startsWith("---")) {
        current.deletions += 1;
      }
    });
    return files;
  }
  return {
    applySyntaxHighlighting, highlightCodeLines, appendHighlightedTokens,
    get syntaxRevision() { return syntaxRevision; },
    set syntaxRevision(value) { syntaxRevision = value; },
    updateSyntaxTheme, renderGitDiff
  };
};
