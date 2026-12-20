globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// "@" file references in a single's composer (design-main-chat 27.4), as Claude Code has them: typing "@" at the start
// of a word lists the working folder's files and folders with fuzzy matching ("@auth" finds auth.js and AuthService.ts);
// choosing one replaces only that "@query" with "@path " ("@folder/ " for a folder, "@\"a b\" " for a path with spaces).
// A line range follows Claude Code's VS Code form "@app.ts#5-10" and is typed after the path. The plugin sends the files'
// content with the message for every provider. A conductor chat keeps its session mentions on "@".
globalThis.AgentFactoryChat.fileReferences = function (host) {
  "use strict";

  const { t, vscode, prompt, menu, isComposing, enabled, onDraftChanged } = host;
  const LIMIT = 50;
  const TRIGGER = /(^|\s)@(?:"([^"\n]*)|([^\s@"#]*))$/u;
  let open = false, query = "", trigger = null, active = 0, list = null, requested = 0, error = "";

  function el(tag, text, cls) {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  /** Fuzzy score of a path for the query: letters in order, more for a name start, word starts and runs; -1 for no match. */
  function score(path, wanted) {
    if (!wanted) return 0;
    const text = path.toLocaleLowerCase(), slash = text.replace(/\/$/, "").lastIndexOf("/") + 1;
    let at = -1, total = 0, run = 0;
    for (const letter of wanted) {
      const found = text.indexOf(letter, at + 1);
      if (found < 0) return -1;
      run = found === at + 1 ? run + 1 : 0;
      total += 1 + run * 2 + (found === slash ? 6 : 0) + (found >= slash ? 2 : 0) + (found === 0 || "/-_. ".includes(text[found - 1]) ? 3 : 0);
      at = found;
    }
    if (text.slice(slash).startsWith(wanted)) total += 10;
    return total - path.length * 0.01;
  }
  function matches() {
    if (!list) return [];
    const wanted = query.toLocaleLowerCase().replace(/^\.\//, "");
    const entries = [...list.directories, ...list.files];
    if (!wanted) return entries.filter(path => !path.replace(/\/$/, "").includes("/")).sort((a, b) => Number(!a.endsWith("/")) - Number(!b.endsWith("/")) || a.localeCompare(b)).slice(0, LIMIT);
    const scored = [];
    for (const path of entries) {
      const value = score(path, wanted);
      if (value >= 0) scored.push([value, path]);
    }
    return scored.sort((a, b) => b[0] - a[0] || a[1].length - b[1].length).slice(0, LIMIT).map(entry => entry[1]);
  }
  function close() {
    if (!open) return;
    open = false; trigger = null; active = 0;
    menu.hidden = true; menu.replaceChildren();
    prompt.removeAttribute("aria-activedescendant");
    prompt.setAttribute("aria-expanded", "false");
  }
  function detect() {
    if (!enabled() || prompt.selectionStart !== prompt.selectionEnd) return close();
    const before = prompt.value.slice(0, prompt.selectionStart);
    const found = TRIGGER.exec(before);
    if (!found) return close();
    const typed = found[2] ?? found[3];
    trigger = { start: before.length - typed.length - 1 - (found[2] !== undefined ? 1 : 0), end: prompt.selectionStart };
    if (query !== typed) active = 0;
    query = typed; open = true;
    // The host keeps a listed folder for 30 seconds; asking again then picks up new files.
    if (!requested || Date.now() - requested > 30_000) { requested = Date.now(); vscode.postMessage({ type: "fileReferences.list" }); }
    render();
  }
  function reference(path) {
    return "@" + (/\s/.test(path) ? '"' + path + '"' : path);
  }
  /** Replaces exactly the "@query"; a folder chosen with Tab keeps the list open inside it, as Claude Code does. */
  function insert(path, key) {
    const span = trigger;
    if (!span) { close(); return; }
    const drill = key === "Tab" && path.endsWith("/") && !/\s/.test(path);
    const text = reference(path) + (drill ? "" : " ");
    prompt.focus();
    prompt.setSelectionRange(span.start, span.end);
    if (!document.execCommand("insertText", false, text)) {
      prompt.setRangeText(text, span.start, span.end, "end");
      prompt.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (!drill) close();
    onDraftChanged();
  }
  function render() {
    const items = matches();
    menu.replaceChildren();
    menu.hidden = false;
    prompt.setAttribute("aria-expanded", "true");
    const heading = el("div", undefined, "prompt-shortcut-heading");
    heading.append(el("strong", t("composer.files.title")));
    const listbox = el("ul", undefined, "prompt-shortcut-list");
    listbox.id = "file-reference-list";
    listbox.setAttribute("role", "listbox");
    listbox.setAttribute("aria-label", t("composer.files.title"));
    prompt.setAttribute("aria-controls", listbox.id);
    if (!list) {
      const waiting = el("li", undefined, "prompt-shortcut-empty");
      globalThis.AgentFactoryLoading.mark(waiting, t("composer.files.loading"));
      listbox.append(waiting);
    } else if (!items.length) listbox.append(el("li", error || t("composer.files.noMatch", query), "prompt-shortcut-empty"));
    active = Math.min(active, Math.max(0, items.length - 1));
    items.forEach((path, index) => {
      const row = el("li", undefined, "prompt-shortcut-option file-reference-option");
      row.id = "file-reference-" + index;
      row.dataset.path = path;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(index === active));
      const trimmed = path.replace(/\/$/, ""), slash = trimmed.lastIndexOf("/");
      const choose = el("span", undefined, "prompt-shortcut-choose");
      const title = el("span", undefined, "prompt-shortcut-title");
      title.append(el("strong", trimmed.slice(slash + 1) + (path.endsWith("/") ? "/" : "")));
      title.append(el("span", t(path.endsWith("/") ? "composer.files.folder" : "composer.files.file"), "prompt-shortcut-source"));
      choose.append(title, el("span", slash >= 0 ? trimmed.slice(0, slash + 1) : "./", "prompt-shortcut-preview"));
      row.append(choose);
      row.addEventListener("mousedown", event => event.preventDefault());
      row.addEventListener("click", () => insert(path, "Enter"));
      listbox.append(row);
    });
    menu.append(heading, listbox);
    if (items[active]) prompt.setAttribute("aria-activedescendant", "file-reference-" + active);
    else prompt.removeAttribute("aria-activedescendant");
    menu.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }
  function keydown(event) {
    if (!open || isComposing(event)) return false;
    if (event.key === "Escape") { close(); return true; }
    const items = matches();
    if (!items.length) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { active = (active + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length; render(); return true; }
    if ((event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) || (event.key === "Tab" && !event.shiftKey)) { insert(items[active], event.key); return true; }
    return false;
  }
  function receive(message) {
    list = { files: Array.isArray(message.files) ? message.files : [], directories: Array.isArray(message.directories) ? message.directories : [] };
    error = typeof message.error === "string" && !list.files.length ? message.error : "";
    if (open) render();
  }
  document.addEventListener("pointerdown", event => { if (open && event.target !== prompt && !menu.contains(event.target)) close(); });
  prompt.addEventListener("keydown", function (event) {
    if (keydown(event)) { event.preventDefault(); event.stopImmediatePropagation(); event.stopPropagation(); }
  }, true);
  prompt.addEventListener("input", function (event) { if (!event.isComposing) detect(); });
  prompt.addEventListener("compositionend", function () { setTimeout(detect, 0); });
  prompt.addEventListener("click", detect);
  prompt.addEventListener("blur", function () { setTimeout(function () { if (!menu.contains(document.activeElement)) close(); }, 0); });
  return { receive, close, score, get open() { return open; } };
};
