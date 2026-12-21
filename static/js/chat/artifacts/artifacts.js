// The artifact panel beside the conversation (design-main-chat 33.5–33.9): an artifact this chat's conversation makes
// or revises opens here at once; the head picks the version and holds the actions (edit, comment, changes, save, open,
// browser, copy, list, close). The panel takes the right column of the chat and covers the chat when the window is narrow.
// Files and records are the plugin's (`artifact.py`); the host runs it for every `artifact.call`.
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.artifacts = function (host) {
  "use strict";
  const { state, t, vscode, persist, components, icons, artifactList } = host;
  const shell = document.querySelector(".chat-shell");
  if (!shell || !components || !artifactList) return { receive: () => false };
  const viewers = globalThis.AgentFactoryChat.artifactViewers(host);
  const differ = globalThis.AgentFactoryChat.artifactDiff();
  if (!state.artifactPanel || typeof state.artifactPanel !== "object") state.artifactPanel = {};
  const saved = state.artifactPanel;
  const pending = new Map(), cache = new Map();
  const PATHS = { download: "M12 4v11 M7.5 10.5 12 15l4.5-4.5 M4.5 19.5h15", web: "M12 3a9 9 0 1 1 0 18a9 9 0 1 1 0-18z M3 12h18 M12 3c4.5 4.5 4.5 13.5 0 18 M12 3c-4.5 4.5-4.5 13.5 0 18",
    list: "M8 6h12 M8 12h12 M8 18h12 M4 6h.01 M4 12h.01 M4 18h.01", artifact: "M5 4h9l5 5v11H5z M14 4v5h5 M8 13l2 2-2 2 M12 17h4" };
  let counter = 0, current = null, mode = "view", list = null, watching = false, statusTimer;

  function call(op, args) {
    return new Promise((resolve, reject) => {
      const requestId = "art-" + Date.now().toString(36) + "-" + (++counter);
      pending.set(requestId, { resolve, reject });
      vscode.postMessage({ type: "artifact.call", requestId, op, args: args || {} });
    });
  }
  function draw(d) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
    svg.setAttribute("class", "af-icon");
    const path = document.createElementNS(svg.namespaceURI, "path"); path.setAttribute("d", d); svg.append(path);
    return svg;
  }
  const icon = name => PATHS[name] ? draw(PATHS[name]) : icons.action(name);
  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const action = (name, label, onClick) => components.iconButton({ icon: icon(name), ariaLabel: label, title: label, onClick, className: "artifact-action" });

  // ---- layout ---------------------------------------------------------------------------------------------------
  const panel = element("aside", "artifact-panel");
  panel.id = "artifact-panel";
  panel.hidden = true;
  panel.setAttribute("aria-label", t("artifact.panel"));
  const widest = () => Math.max(320, shell.clientWidth - 360);
  const handle = components.splitter({ label: t("artifact.resize"), edge: "start", min: 320, max: widest,
    width: () => panel.getBoundingClientRect().width,
    onChange(width, done) { shell.style.setProperty("--artifact-panel-width", width + "px"); if (done) { saved.width = width; persist(); } } });
  const head = element("header", "artifact-head");
  const titleRow = element("div", "artifact-title-row");
  const mark = element("span", "artifact-type-mark");
  const title = element("h2", "artifact-title");
  const version = element("select", "artifact-version");
  version.setAttribute("aria-label", t("artifact.version"));
  const status = element("span", "artifact-status");
  status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
  titleRow.append(mark, title, version, status);
  const buttons = {
    edit: action("edit", t("artifact.edit"), () => startEdit()),
    comment: action("answer", t("artifact.comment"), () => void startComment()),
    diff: action("changes", t("artifact.diff"), () => void toggleDiff()),
    export: action("download", t("artifact.export"), event => void exportArtifact(event.currentTarget)),
    open: action("open", t("artifact.open"), () => void fileAction("open")),
    browser: action("web", t("artifact.browser"), () => void fileAction("browser")),
    copy: action("copy", t("artifact.copy"), () => copy()),
    list: action("list", t("artifact.list"), () => showList()),
    close: action("close", t("artifact.close"), () => setOpen(false))
  };
  const toolbar = element("div", "artifact-actions");
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", t("artifact.panel"));
  toolbar.append(...Object.values(buttons));
  head.append(titleRow, toolbar);
  const body = element("div", "artifact-body");
  const commentSlot = element("div", "artifact-comment-slot");
  const comments = element("section", "artifact-comments");
  comments.hidden = true;
  panel.append(handle, head, body, commentSlot, comments);
  shell.append(panel);
  if (Number(saved.width) > 0) shell.style.setProperty("--artifact-panel-width", Math.round(saved.width) + "px");

  // The chat's top row of screens gains the panel's toggle; it opens the last artifact or the project list.
  const links = document.querySelector("#conductor-panel-bar .conductor-panel-links");
  const toggle = element("button", "conductor-panel-link artifact-toggle");
  toggle.type = "button"; toggle.dataset.artifactToggle = "panel"; toggle.title = t("artifact.toggle"); toggle.setAttribute("aria-pressed", "false");
  // Icon only, named by its tooltip: a seventh label would push the row past the gear in a narrow chat.
  toggle.append(draw(PATHS.artifact));
  toggle.addEventListener("click", () => { if (!panel.hidden) setOpen(false); else if (saved.id) void open(saved.id, saved.version); else showList(); });
  links?.append(toggle);

  function setOpen(value) {
    panel.hidden = !value;
    shell.classList.toggle("artifact-open", value);
    toggle.setAttribute("aria-pressed", String(value));
    saved.open = value;
    if (!value) { commentSlot.replaceChildren(); mode = "view"; }
    persist();
    if (value) ensureWatch();
  }
  function say(text) {
    clearTimeout(statusTimer);
    status.textContent = text;
    statusTimer = setTimeout(() => { status.textContent = ""; }, 4000);
  }
  function ensureWatch() {
    if (watching) return;
    watching = true;
    call("watch").catch(() => { watching = false; });
  }

  // ---- one artifact ------------------------------------------------------------------------------------------------
  const authorName = author => t("artifact.author." + (["owner", "helper", "user"].includes(author?.kind) ? author.kind : "file"));
  const when = item => item.createdAt ? new Date(item.createdAt).toLocaleString(host.uiLocale?.()) : "";
  /** The version switcher: short labels, with time, path and author in each option's tip. */
  function renderVersions(versions, selected) {
    const chosen = versions.find(item => Number(item.version) === selected);
    version.title = chosen ? [when(chosen), authorName(chosen.author), chosen.author?.provider, chosen.note].filter(Boolean).join(" · ") : "";
    version.replaceChildren(...versions.map(item => {
      const option = new Option(t("artifact.version.option", item.version, authorName(item.author)), String(item.version));
      option.selected = Number(item.version) === selected;
      option.title = [when(item), item.path, item.author?.provider, item.author?.agentId, item.note].filter(Boolean).join("\n");
      return option;
    }));
  }

  function renderHead() {
    const listing = mode === "list";
    const artifact = current?.shown?.artifact;
    title.textContent = listing || !artifact ? t("artifact.list") : artifact.title;
    title.title = listing || !artifact ? "" : current.shown.version?.path || "";
    mark.textContent = listing || !artifact ? "" : t("artifact.type." + (artifact.type || "file"));
    mark.hidden = listing || !artifact;
    version.hidden = listing || !artifact;
    for (const [name, button] of Object.entries(buttons)) button.hidden = listing && !["close", "list"].includes(name);
    buttons.list.setAttribute("aria-pressed", String(listing));
    if (listing || !artifact) return;
    const versions = artifact.versions || [], selected = Number(current.shown.version?.version);
    renderVersions(versions, selected);
    const type = artifact.type, index = versions.findIndex(item => Number(item.version) === selected);
    buttons.edit.disabled = !viewers.editable(type) || Boolean(current.shown.tooLarge) || current.shown.truncated === true;
    buttons.comment.disabled = type === "file";
    buttons.diff.disabled = !viewers.textual(type) || index < 1;
    buttons.diff.setAttribute("aria-pressed", String(mode === "diff"));
    buttons.edit.setAttribute("aria-pressed", String(mode === "edit"));
  }

  function renderComments() {
    const items = current?.shown?.artifact?.comments || [];
    comments.hidden = !items.length || mode === "list";
    if (comments.hidden) { comments.replaceChildren(); return; }
    const heading = element("div", "artifact-comments-head", t("artifact.comments", items.length));
    const rows = items.slice().reverse().map(item => {
      const row = element("div", "artifact-comment" + (item.status === "resolved" ? " is-resolved" : ""));
      const meta = element("span", "artifact-comment-meta", "v" + item.version + " · " + t(item.status === "resolved" ? "artifact.comment.resolved" : "artifact.comment.open"));
      const quote = element("span", "artifact-comment-quote", item.excerpt ? item.excerpt.split("\n")[0] : t("artifact.comment.whole"));
      quote.title = item.excerpt || "";
      const text = element("span", "artifact-comment-text", item.text);
      const resolved = item.status === "resolved";
      const button = action(resolved ? "regenerate" : "report", t(resolved ? "artifact.comment.reopen" : "artifact.comment.resolve"), async () => {
        try { const data = await call("resolve", { id: current.id, commentId: item.id, reopen: resolved }); current.shown.artifact = data.artifact; renderComments(); }
        catch (error) { say(String(error.message || error)); }
      });
      row.append(meta, quote, text, button);
      return row;
    });
    comments.replaceChildren(heading, ...rows);
  }

  async function open(id, number) {
    setOpen(true);
    mode = "view";
    commentSlot.replaceChildren();
    if (!current || current.id !== id) current = { id, shown: null };
    renderHead();
    body.replaceChildren(components.emptyState(t("artifact.loading"), "artifact-note"));
    try {
      const shown = await call("show", { id, ...(number ? { version: number } : {}) });
      if (current.id !== id) return;
      current = { id: shown.artifact.id || id, shown };
      cache.set(current.id + "@" + shown.version.version, shown);
      saved.id = current.id; saved.version = number || undefined; persist();
      renderView();
    } catch (error) {
      body.replaceChildren(components.emptyState(t("artifact.failed", String(error.message || error)), "artifact-note"));
    }
  }

  function renderView() {
    mode = "view";
    renderHead();
    body.replaceChildren(viewers.render(current.shown));
    renderComments();
  }

  async function versionText(number) {
    const key = current.id + "@" + number;
    if (!cache.has(key)) cache.set(key, await call("show", { id: current.id, version: number }));
    return cache.get(key).content || "";
  }

  async function toggleDiff() {
    if (mode === "diff") { renderView(); return; }
    const artifact = current.shown.artifact, versions = artifact.versions || [];
    const index = versions.findIndex(item => Number(item.version) === Number(current.shown.version.version));
    if (index < 1) { say(t("artifact.diff.first")); return; }
    const before = await versionText(versions[index - 1].version);
    const after = current.shown.content || "";
    const name = (current.shown.version.path || "artifact").split("/").pop();
    const diff = differ.unified(before, after, name);
    mode = "diff";
    renderHead();
    const view = element("div", "artifact-diff");
    if (!diff) view.append(components.emptyState(t("artifact.diff.same"), "artifact-note"));
    else host.chatSyntax.renderGitDiff(view, diff, "", "completed");
    body.replaceChildren(view);
  }

  function startEdit() {
    if (mode === "edit" || buttons.edit.disabled) return;
    mode = "edit";
    renderHead();
    const editor = element("textarea", "artifact-editor");
    editor.value = current.shown.content || "";
    editor.spellcheck = false;
    editor.setAttribute("aria-label", t("artifact.edit.label"));
    const bar = element("div", "artifact-edit-bar");
    const save = components.button({ label: t("artifact.save"), variant: "primary", size: "small" });
    const cancel = components.button({ label: t("artifact.cancel"), variant: "secondary", size: "small" });
    bar.append(save, cancel);
    const finish = async () => {
      if (editor.value === (current.shown.content || "")) { renderView(); return; }
      save.disabled = true; say(t("artifact.saving"));
      try {
        const data = await call("save", { id: current.id, content: editor.value });
        say("");
        await open(data.artifact.id, undefined);
      } catch (error) { save.disabled = false; say(String(error.message || error)); }
    };
    save.addEventListener("click", () => void finish());
    cancel.addEventListener("click", () => renderView());
    editor.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); renderView(); }
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); event.stopPropagation(); void finish(); }
    });
    body.replaceChildren(editor, bar);
    editor.focus();
  }

  /** The selected text in the panel, or in the HTML frame (its last clicked element when nothing is selected). */
  // The HTML frame's latest selection or clicked element, as the frame reported it.
  let frameChoice = {};
  window.addEventListener("message", event => {
    const frame = body.querySelector("iframe.artifact-frame");
    if (!frame || event.source !== frame.contentWindow || event.data?.type !== "af-artifact-selection") return;
    frameChoice = { source: event.source, text: String(event.data.text || ""), selector: String(event.data.selector || "") };
  });
  async function selection() {
    const frame = body.querySelector("iframe.artifact-frame");
    if (frame?.contentWindow) return frameChoice.source === frame.contentWindow ? { text: frameChoice.text, selector: frameChoice.selector } : { text: "", selector: "" };
    const chosen = window.getSelection();
    const text = chosen && chosen.rangeCount && body.contains(chosen.anchorNode) ? String(chosen).trim() : "";
    if (!text) return { text: "", selector: "" };
    const content = current.shown.content || "", at = content.indexOf(text.split("\n")[0]);
    if (at < 0) return { text, selector: "" };
    const first = content.slice(0, at).split("\n").length, last = first + text.split("\n").length - 1;
    return { text, selector: first === last ? "line " + first : "lines " + first + "-" + last };
  }

  async function startComment() {
    if (!current?.shown || buttons.comment.disabled) return;
    const picked = await selection();
    const number = Number(current.shown.version.version);
    const editor = components.commentEditor({ quote: picked.text || t("artifact.comment.whole"), label: t("artifact.comment.label"),
      submitLabel: t("artifact.comment.add"), cancelLabel: t("artifact.cancel"),
      onCancel: () => commentSlot.replaceChildren(),
      onSubmit: async text => {
        try {
          const data = await call("comment", { id: current.id, version: number, text, ...(picked.text ? { excerpt: picked.text } : {}), ...(picked.selector ? { selector: picked.selector } : {}) });
          commentSlot.replaceChildren();
          current = { id: data.artifact.id, shown: { ...current.shown, artifact: data.artifact } };
          saved.id = current.id; persist();
          renderComments();
          await deliver(data.ownerAgentId, data.request);
        } catch (error) { say(String(error.message || error)); }
      } });
    commentSlot.replaceChildren(editor);
    editor.focusInput?.();
  }

  /** The comment request goes to the owner conversation's chat; here when that is this chat or it is not open. */
  async function deliver(owner, request) {
    if (owner && owner !== state.agentId) {
      const result = await call("forward", { ownerAgentId: owner, text: request }).catch(() => ({ delivered: false }));
      if (result.delivered) { say(t("artifact.comment.sent")); return; }
      host.submitRequest(request);
      say(t("artifact.comment.here"));
      return;
    }
    host.submitRequest(request);
    say(t("artifact.comment.sent"));
  }

  async function exportArtifact(anchor) {
    const shown = current?.shown;
    if (!shown) return;
    const picture = body.querySelector(".artifact-picture img");
    const ext = viewers.extension(shown.version.path).slice(1) || "file";
    const native = () => call("export", { id: current.id, version: Number(shown.version.version), format: "native" });
    const run = async work => { try { const data = await work(); if (data?.output) say(data.output); } catch (error) { say(String(error.message || error)); } };
    if (!picture || ext === "png") { await run(native); return; }
    const menu = element("div", "artifact-menu");
    menu.setAttribute("role", "menu");
    const item = (label, work) => { const node = element("button", "artifact-menu-item", label); node.type = "button"; node.setAttribute("role", "menuitem"); node.addEventListener("click", () => { menu.remove(); void run(work); }); return node; };
    menu.append(item(t("artifact.export.native", "." + ext), native),
      item(t("artifact.export.png"), async () => call("export", { id: current.id, version: Number(shown.version.version), format: "png", dataUrl: await viewers.png(picture.src) })));
    const close = event => { if (!menu.contains(event.target) && event.target !== anchor) { menu.remove(); document.removeEventListener("pointerdown", close, true); } };
    document.addEventListener("pointerdown", close, true);
    menu.addEventListener("keydown", event => { if (event.key === "Escape") { menu.remove(); anchor.focus(); } });
    head.append(menu);
    menu.querySelector("button")?.focus();
  }

  async function fileAction(kind) {
    try { await call("action", { id: current.id, version: Number(current.shown.version.version), action: kind }); } catch (error) { say(String(error.message || error)); }
  }

  function copy() {
    const shown = current?.shown;
    if (!shown) return;
    const text = typeof shown.content === "string" && viewers.textual(shown.artifact.type) ? shown.content : shown.absolutePath;
    vscode.postMessage({ type: "message.copy", text });
    say(t("artifact.copied"));
  }

  // ---- project list ------------------------------------------------------------------------------------------------
  function showList() {
    setOpen(true);
    if (mode === "list") {
      if (current?.shown) renderView();
      return;
    }
    mode = "list";
    clearTimeout(statusTimer);
    status.textContent = "";
    commentSlot.replaceChildren();
    renderHead();
    renderComments();
    const container = element("div", "artifact-list-host");
    body.replaceChildren(container);
    list = artifactList.create({ container, t, components, locale: host.uiLocale?.(), selected: current?.id,
      request: args => call("list", args), onOpen: item => void open(item.id) });
    void list.refresh();
    list.focus();
  }

  panel.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (commentSlot.childElementCount) {
      commentSlot.replaceChildren();
      event.preventDefault();
    } else if ((mode === "diff" || mode === "list") && current?.shown) {
      renderView();
      event.preventDefault();
    }
  });
  version.addEventListener("change", () => void open(current.id, Number(version.value)));

  function settle(message) {
    const waiter = pending.get(message.requestId);
    if (!waiter) return;
    pending.delete(message.requestId);
    if (message.ok) waiter.resolve(message.data || {});
    else waiter.reject(new Error(message.error || "artifact"));
  }

  /** A version was added: the owner chat opens it; a chat already showing it or the list refreshes. */
  function changed(message) {
    for (const key of [...cache.keys()]) if (key.startsWith(message.id + "@")) cache.delete(key);
    const same = current?.id === message.id;
    if (message.open && !(same && mode === "edit")) void open(message.id);
    else if (!panel.hidden && same && mode === "view") void open(message.id, saved.version);
    else if (!panel.hidden && mode === "list") void list?.refresh();
  }

  function receive(message) {
    if (message.type === "artifact.reply") settle(message);
    else if (message.type === "artifact.changed") changed(message);
    else if (message.type === "artifact.request") host.submitRequest(message.text);
    else if (message.type === "artifact.reveal") void open(message.id, message.version);
    else {
      if (message.type === "session.bound" || message.type === "host.initialize") {
        watching = false;
        ensureWatch();
      }
      return false;
    }
    return true;
  }

  if (saved.open && saved.id) setTimeout(() => void open(saved.id, saved.version), 0);
  else setTimeout(ensureWatch, 0);
  return { receive, open, showList, setOpen };
};
