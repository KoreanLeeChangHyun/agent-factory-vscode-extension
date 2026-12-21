(function () {
  "use strict";
  const ARCHIFY = /\.(?:archify|architecture|sequence|erd)\.json$/i;
  /** Images and CSV datasets a Document links (from docs/artifact/) are shown where they are linked. */
  const IMAGE = /\.(?:png|jpe?g|gif|webp|svg)$/i, CSV = /\.csv$/i;
  const ANCHOR = "#__af_anchor__:";
  /** Global holds installed skills; Project holds Documents and every artifact format under docs/. */
  const SCOPES = ["global", "project"];
  /** How many recently changed current documents the empty viewer offers. */
  const RECENT = 12;

  /** "a/b/c.md" + "../d.md#x" → { path: "a/d.md", anchor: "x" }; undefined when it climbs above the source root. */
  function resolveLink(base, href) {
    const [target, anchor] = href.split("#");
    if (!target) return { path: base, anchor: anchor ? decodeURIComponent(anchor) : "" };
    const parts = base.startsWith("@docs-audit/") ? [] : base.split("/").slice(0, -1);
    for (const part of decodeURIComponent(target).split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") { if (!parts.length) return undefined; parts.pop(); } else parts.push(part);
    }
    return { path: parts.join("/"), anchor: anchor ? decodeURIComponent(anchor) : "" };
  }
  /** Heading anchors as GitHub writes them: lower case, punctuation dropped, spaces to hyphens; Hangul is kept. */
  const slug = text => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
  /** Top-level YAML fields in order; nested lines stay with their field as dedented text. Nothing else is interpreted. */
  function fields(yaml) {
    const found = [];
    for (const line of yaml.split(/\r?\n/)) {
      const top = /^([A-Za-z0-9_.-]+):(.*)$/.exec(line);
      if (top) found.push({ key: top[1], value: top[2].trim(), block: [] });
      else if (found.length && (line.trim() || found.at(-1).block.length)) found.at(-1).block.push(line);
    }
    return found.map(({ key, value, block }) => {
      const indent = Math.min(...block.filter(line => line.trim()).map(line => /^[ \t]*/.exec(line)[0].length));
      const lines = block.map(line => line.slice(Number.isFinite(indent) ? indent : 0)).join("\n").trimEnd();
      if (/^[>|][+-]?$/.test(value)) return { key, value: value.startsWith(">") ? lines.replace(/\s+/g, space => space.includes("\n") ? " " : space) : lines };
      const scalar = value.replace(/^(["'])(.*)\1$/, "$2");
      return { key, value: lines ? (scalar ? scalar + "\n" : "") + lines : scalar, block: Boolean(lines) };
    });
  }
  /** RFC 4180 rows: quoted cells may hold commas, doubled quotes and line breaks. */
  function csvRows(text) {
    const rows = []; let row = [], cell = "", quoted = false;
    for (let index = 0; index < text.length; index++) {
      const char = text[index];
      if (quoted) { if (char === '"' && text[index + 1] === '"') { cell += '"'; index++; } else if (char === '"') quoted = false; else cell += char; }
      else if (char === '"') quoted = true;
      else if (char === ",") { row.push(cell); cell = ""; }
      else if (char === "\n" || char === "\r") { if (char === "\r" && text[index + 1] === "\n") index++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += char;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  /**
   * Read-only Document viewer: a grouped list on the left, the rendered document on the right. Relative links move
   * inside the viewer, linked Archify JSON renders as a diagram, and front matter and metadata.yaml stay folded.
   */
  globalThis.AgentFactoryControlDocs = function ({ container, vscode, t, language, saved, persist }) {
    const node = (tag, text, className) => { const element = document.createElement(tag); if (text !== undefined) element.textContent = text; if (className) element.className = className; return element; };
    const chevron = () => {
      if (typeof document.createElementNS !== "function") return node("span", undefined, "docs-chevron");
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("class", "docs-chevron");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.setAttribute("d", "M6 4l4 4-4 4"); svg.append(path); return svg;
    };
    // Tree rows keep the date short so file names keep their width; the row tooltip carries the full time.
    const brief = modified => new Date(modified).toLocaleString(language || undefined, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const when = modified => modified ? new Date(modified).toLocaleString(language || undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
    let groups, listError = "", visible = false, requested = false, sequence = 0, listRequest = 0, readRequest = 0;
    /** A reload after a file change keeps the reader's place instead of jumping to the anchor. */
    let keepScroll, rendered;
    let readStarted = false, readPending = false, reread = false;
    let listPending = false, relist = false;
    let current = saved?.current && typeof saved.current.path === "string" ? saved.current : undefined;
    let query = typeof saved?.query === "string" ? saved.query : "";
    let scope = SCOPES.includes(saved?.scope) ? saved.scope : "project";
    let mode = "documents";
    // Folders the reader unfolded or folded; others follow the default (roots open unless they hold only records).
    const expanded = new Set(Array.isArray(saved?.expanded) ? saved.expanded : []);
    const collapsed = new Set(Array.isArray(saved?.collapsed) ? saved.collapsed : []);
    const LIST_WIDTH = { min: 160, view: 240, step: 16 };
    let width = Number.isFinite(saved?.width) ? saved.width : undefined;
    const trail = [];
    const diagrams = new Map();
    /** Linked images and CSV files of the open document, each requested once and drawn at every link. */
    const assets = new Map();

    const toolbar = node("div", undefined, "logs-toolbar docs-toolbar");
    const search = node("input"); search.type = "search"; search.placeholder = t("docs.search");
    search.setAttribute("aria-label", t("docs.search")); search.value = query; search.spellcheck = false;
    toolbar.append(search);
    const refresh = node("button", undefined, "maestro-icon-button"); refresh.type = "button";
    refresh.setAttribute("aria-label", t("maestro.refresh")); refresh.title = t("maestro.refresh");
    const refreshIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg"); refreshIcon.setAttribute("viewBox", "0 0 16 16"); refreshIcon.setAttribute("aria-hidden", "true"); refreshIcon.setAttribute("focusable", "false");
    const refreshPath = document.createElementNS("http://www.w3.org/2000/svg", "path"); refreshPath.setAttribute("d", "M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3");
    refreshIcon.append(refreshPath); refresh.append(refreshIcon); toolbar.append(refresh);
    refresh.addEventListener("click", () => reload());
    // The explorer pane: the Global | Project tabs above the folder tree.
    const pane = node("div", undefined, "docs-pane");
    const tabs = node("div", undefined, "docs-scopes"); tabs.setAttribute("role", "tablist"); tabs.setAttribute("aria-label", t("docs.tab"));
    const scopeTabs = SCOPES.map(id => {
      const tab = node("button", t("docs.scope." + id), "docs-scope"); tab.type = "button"; tab.dataset.scope = id;
      tab.setAttribute("role", "tab"); tab.title = t("docs.scope." + id + ".about");
      tab.addEventListener("click", () => selectScope(id));
      tab.addEventListener("keydown", event => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault(); const next = SCOPES[(SCOPES.indexOf(id) + 1) % SCOPES.length]; selectScope(next); scopeTabs[SCOPES.indexOf(next)].focus();
      });
      tabs.append(tab); return tab;
    });
    const list = node("nav", undefined, "docs-list"); list.setAttribute("aria-label", t("docs.tab")); list.setAttribute("role", "tabpanel");
    pane.append(tabs, list);
    // The sash between the explorer and the document sets the explorer width; a double click restores the default.
    const sash = node("div", undefined, "docs-sash"); sash.tabIndex = 0;
    sash.setAttribute("role", "separator"); sash.setAttribute("aria-orientation", "vertical"); sash.setAttribute("aria-label", t("docs.resize"));
    const view = node("article", undefined, "docs-view"); view.tabIndex = -1;
    container.append(toolbar, pane, sash, view);
    const experience = globalThis.AgentFactoryControlExperience?.({ list, view, vscode, t, nextId: () => ++sequence,
      sync: { back: () => switchMode?.("documents"), reconcile: () => reconcileSync(), run: () => startSync("sync") } });
    const artifactMode = globalThis.AgentFactoryControlArtifacts?.({ view, vscode, t, language });
    let syncData, syncReadId, syncWriteId, syncWriteKind, syncOutcome, syncRefreshAgain = false, syncError = "";
    const syncTools = node("div", undefined, "docs-sync-tools"); syncTools.hidden = !experience;
    // The status chip opens the sync details: a state icon, the state and a chevron that turns while they are open.
    const svg = (className, paths) => {
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg"); icon.setAttribute("viewBox", "0 0 16 16");
      icon.setAttribute("aria-hidden", "true"); icon.setAttribute("focusable", "false"); icon.setAttribute("class", className);
      for (const d of paths) { const path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.setAttribute("d", d); icon.append(path); }
      return icon;
    };
    const SYNC_ICONS = {
      current: ["M8 2a6 6 0 1 1 0 12A6 6 0 0 1 8 2Z", "M5.5 8.2 7.2 10l3.3-3.6"],
      outdated: ["M8 2a6 6 0 1 1 0 12A6 6 0 0 1 8 2Z", "M8 5v5.5M5.7 8.4 8 10.7l2.3-2.3"],
      attention: ["M8 2.2 14.2 13H1.8L8 2.2Z", "M8 6.5v3", "M8 11.4v.1"],
      idle: ["M8 2a6 6 0 1 1 0 12A6 6 0 0 1 8 2Z", "M5.5 8h5"]
    };
    const syncStatus = node("button", undefined, "docs-sync-status"); syncStatus.type = "button";
    syncStatus.dataset.syncStatus = "true"; syncStatus.setAttribute("aria-expanded", "false");
    syncStatus.setAttribute("aria-label", t("sync.details")); syncStatus.title = t("sync.details");
    const syncLabel = node("span", t("sync.checking"), "docs-sync-label"); syncLabel.id = "docs-sync-label";
    syncLabel.setAttribute("aria-live", "polite"); syncStatus.setAttribute("aria-describedby", syncLabel.id);
    // Checking and syncing show the shared spinner (unit E10); the other states keep their state icon.
    const syncIcon = icon => icon === "busy" ? globalThis.AgentFactoryComponents.spinner() : svg("docs-sync-icon", SYNC_ICONS[icon]);
    syncStatus.append(syncIcon("busy"), syncLabel, svg("docs-sync-chevron", ["M4.5 6.5 8 10l3.5-3.5"]));
    const syncButton = node("button", t("sync.run"), "maestro-button"); syncButton.type = "button";
    syncButton.dataset.syncRun = "true"; syncButton.disabled = true;
    syncTools.append(syncStatus, syncButton);
    let switchMode;
    if (experience) {
      const modes = node("select"); modes.setAttribute("aria-label", t("experience.browse")); modes.dataset.experienceMode = "true";
      for (const id of ["documents", "runs", "lessons", ...(artifactMode ? ["artifacts"] : [])]) { const option = node("option", t("experience." + id)); option.value = id; modes.append(option); }
      toolbar.prepend(modes);
      const find = node("button", t("experience.search"), "maestro-button"); find.type = "button"; find.hidden = true;
      find.addEventListener("click", () => experience.search(search.value)); toolbar.append(find);
      switchMode = next => {
        if (mode === "artifacts" && next !== "artifacts") artifactMode.deactivate();
        mode = next; modes.value = mode === "sync-status" ? "documents" : mode;
        // The artifact list brings its own search and filters and takes the whole tab.
        tabs.hidden = mode !== "documents"; find.hidden = mode === "documents" || mode === "sync-status" || mode === "artifacts";
        search.hidden = mode === "sync-status" || mode === "artifacts";
        container.classList.toggle("docs-artifacts", mode === "artifacts");
        search.placeholder = t(mode === "documents" ? "docs.search" : "experience.search");
        search.setAttribute("aria-label", search.placeholder);
        syncStatus.setAttribute("aria-expanded", String(mode === "sync-status"));
        if (mode !== "sync-status") syncOutcome = undefined;
        if (mode === "sync-status") {
          showSync();
          if (!syncData) refreshSync();
        } else if (mode === "artifacts") { experience.deactivate(); artifactMode.activate(); }
        else if (mode !== "documents") experience.activate(mode, search.value);
        else { experience.deactivate(); listPending = readPending = false; rendered = undefined; reload(); renderList(); if (!current) renderHome(); }
      };
      modes.addEventListener("change", () => switchMode(modes.value));
      search.addEventListener("keydown", event => { if (mode !== "documents" && event.key === "Enter") { event.preventDefault(); experience.search(search.value); } });
    }
    toolbar.append(syncTools);
    syncStatus.addEventListener("click", () => switchMode?.(mode === "sync-status" ? "documents" : "sync-status"));
    syncButton.addEventListener("click", () => startSync("sync"));
    /** Both writes apply the plan the reader last saw; a reconcile also backs changed copies up first. */
    function startSync(kind) {
      if (syncWriteId !== undefined || syncReadId !== undefined || !syncData?.syncPlanId || !syncData.syncHosts?.length) return;
      syncWriteId = ++sequence; syncWriteKind = kind; syncError = ""; syncOutcome = undefined; renderSyncHeader();
      if (kind === "reconcile" || mode === "sync-status") showSync();
      vscode.postMessage({ type: "docs.sync.request", requestId: syncWriteId, planId: syncData.syncPlanId, ...(kind === "reconcile" ? { reconcile: true } : {}) });
    }
    function reconcileSync() { startSync("reconcile"); }
    function showSync() {
      experience.showSync(syncData || { hosts: [] }, syncOutcome?.error ? "" : syncError,
        { reconciling: syncWriteId !== undefined && syncWriteKind === "reconcile", busy: syncWriteId !== undefined || syncReadId !== undefined, outcome: syncOutcome });
    }
    function renderSyncHeader() {
      const states = (syncData?.hosts || []).filter(host => syncData?.syncHosts?.includes(host.host)).map(host => host.state);
      const conflict = states.some(state => ["conflict", "recovery-required", "partial"].includes(state));
      const state = syncWriteId !== undefined ? "syncing" : syncReadId !== undefined ? "checking" : conflict ? "conflict"
        : syncError || states.includes("error") ? "failed" : states.includes("source-missing") ? "sourceMissing"
          : !syncData?.syncHosts?.length ? "noTargets" : states.includes("outdated") ? "outdated" : "current";
      syncLabel.textContent = t("sync.header." + state);
      if (syncStatus.dataset.state !== state) {
        const icon = state === "syncing" || state === "checking" ? "busy" : state === "current" ? "current" : state === "outdated" ? "outdated"
          : state === "noTargets" ? "idle" : "attention";
        syncStatus.firstChild.replaceWith(syncIcon(icon));
      }
      syncStatus.dataset.state = state;
      syncButton.textContent = t(syncWriteId === undefined ? "sync.run" : "sync.running");
      syncButton.disabled = syncWriteId !== undefined || syncReadId !== undefined || !syncData?.syncPlanId || !syncData.syncHosts?.length;
      syncTools.setAttribute("aria-busy", String(syncWriteId !== undefined || syncReadId !== undefined));
    }
    function refreshSync() {
      if (!experience) return;
      if (syncWriteId !== undefined || syncReadId !== undefined) { syncRefreshAgain = true; return; }
      syncReadId = ++sequence; renderSyncHeader();
      vscode.postMessage({ type: "experience.request", requestId: syncReadId, action: "sync-status", input: {} });
    }
    function receiveSync(message) {
      if (message.type === "experience.result" && message.requestId === syncReadId) {
        syncReadId = undefined; syncError = message.error || "";
        syncData = message.error ? undefined : message.data;
        renderSyncHeader();
        if (mode === "sync-status") showSync();
        if (syncRefreshAgain) { syncRefreshAgain = false; refreshSync(); }
        return true;
      }
      if (message.type === "docs.sync.result" && message.requestId === syncWriteId) {
        const kind = syncWriteKind;
        syncWriteId = syncWriteKind = undefined; syncError = message.error || "";
        syncData = message.data; renderSyncHeader();
        const reconciled = message.data?.reconciled;
        syncOutcome = kind !== "reconcile" ? undefined : syncError ? { error: syncError }
          : { hosts: Array.isArray(reconciled?.hosts) ? reconciled.hosts.map(String) : [], backups: Array.isArray(reconciled?.backups) ? reconciled.backups.map(String) : [] };
        // A sync that leaves a conflict or fails opens the details, where the conflict can be resolved.
        if (syncError || syncStatus.dataset.state === "conflict" || kind === "reconcile") {
          if (mode === "sync-status") showSync(); else switchMode("sync-status");
        } else if (mode === "sync-status") showSync();
        else if (requested) reload(true);
        if (syncRefreshAgain || !syncData) { syncRefreshAgain = false; refreshSync(); }
        return true;
      }
      return false;
    }
    function markScope() {
      for (const tab of scopeTabs) { const on = tab.dataset.scope === scope; tab.setAttribute("aria-selected", String(on)); tab.tabIndex = on ? 0 : -1; }
    }
    markScope();
    /** Tabs switch the explorer and the recent list; an open document stays open. */
    function selectScope(next) {
      if (next === scope) return;
      scope = next; markScope(); saveTree(); list.scrollTop = 0; renderList(); renderHome();
    }
    // System categories directly under docs/ show in the user's language; the real folder name stays in paths and tooltips.
    const SYSTEM_GROUPS = ["artifact", "lessons-learned", "skills", "original", "refined"];
    const label = group => {
      if (group.id === "docs-audit") return t("docs.audit.history");
      if (group.scope === "global") return t("docs.source." + group.id);
      const name = group.base.split("/").pop();
      return group.base === "docs/" + name && SYSTEM_GROUPS.includes(name) ? t("docs.group." + name) : name;
    };
    // Files directly under docs/ sit at the top of the project tree, beside its folders, as in the explorer.
    const flat = group => group.scope === "project" && group.id === "docs";
    const allRecords = group => group.entries.length > 0 && group.entries.every(entry => entry.record);

    const save = () => persist({ current, query, scope, expanded: [...expanded], collapsed: [...collapsed], ...(width ? { width } : {}) });
    function saveTree() {
      save();
      vscode.postMessage({ type: "docs.tree.state", expanded: [...expanded], collapsed: [...collapsed], scope });
    }
    function applyWidth(next, store) {
      const limit = Math.max(LIST_WIDTH.min, container.clientWidth - LIST_WIDTH.view);
      width = next === undefined ? undefined : Math.round(Math.min(Math.max(next, LIST_WIDTH.min), limit));
      if (width) container.style.setProperty("--docs-list-width", width + "px"); else container.style.removeProperty("--docs-list-width");
      sash.setAttribute("aria-valuenow", String(Math.round(list.getBoundingClientRect().width)));
      if (store) save();
    }
    if (width) container.style.setProperty("--docs-list-width", width + "px");
    sash.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      event.preventDefault(); sash.setPointerCapture(event.pointerId); sash.classList.add("docs-sash-active");
      const left = list.getBoundingClientRect().left;
      const drag = moved => applyWidth(moved.clientX - left, false);
      const stop = () => { sash.classList.remove("docs-sash-active"); sash.removeEventListener("pointermove", drag); sash.removeEventListener("pointerup", stop); sash.removeEventListener("pointercancel", stop); save(); };
      sash.addEventListener("pointermove", drag); sash.addEventListener("pointerup", stop); sash.addEventListener("pointercancel", stop);
    });
    sash.addEventListener("dblclick", () => applyWidth(undefined, true));
    sash.addEventListener("keydown", event => {
      const step = event.key === "ArrowLeft" ? -LIST_WIDTH.step : event.key === "ArrowRight" ? LIST_WIDTH.step : 0;
      if (!step) return;
      event.preventDefault(); applyWidth(list.getBoundingClientRect().width + step, true);
    });
    function requestList() {
      if (listPending) { relist = true; return; }
      listRequest = ++sequence; requested = listPending = true;
      vscode.postMessage({ type: "docs.list.request", requestId: listRequest, language });
    }
    function reload(background = false) {
      if (!background) refreshSync();
      if (mode !== "documents") { if (!background && mode !== "sync-status") experience.search(search.value); return; }
      requestList();
      if (!current) return;
      if (readPending) { reread = true; return; }
      // Keep the rendered document and the reader's place until the new text arrives.
      keepScroll = view.querySelector(".docs-body") ? view.scrollTop : undefined;
      readRequest = ++sequence;
      readStarted = readPending = true;
      if (!background) globalThis.AgentFactoryLoading.refreshing(view, true);
      vscode.postMessage({ type: "docs.read.request", requestId: readRequest, source: current.source, path: current.path, language });
    }
    function requestDiagram(entry) {
      entry.requestId = ++sequence;
      vscode.postMessage({ type: "docs.diagram.request", requestId: entry.requestId, source: entry.source, path: entry.path });
    }
    function open(target, anchor = "", remember = true) {
      if (!/\.(?:md|markdown)$/i.test(target.path)) {
        vscode.postMessage({ type: "docs.open", source: target.source, path: target.path });
        return;
      }
      if (remember && current && (current.source !== target.source || current.path !== target.path)) trail.push(current);
      current = { source: target.source, path: target.path, anchor };
      rendered = undefined; keepScroll = undefined; diagrams.clear(); assets.clear();
      globalThis.AgentFactoryLoading.refreshing(view, false);
      readRequest = ++sequence; readStarted = readPending = true; reread = false; save(); renderList();
      view.replaceChildren(globalThis.AgentFactoryLoading.indicator(t("docs.reading"), "docs-status"));
      vscode.postMessage({ type: "docs.read.request", requestId: readRequest, source: target.source, path: target.path, language });
    }
    search.addEventListener("input", () => { query = search.value; save(); if (mode === "documents") renderList(); });
    function close() {
      current = rendered = keepScroll = undefined; diagrams.clear(); assets.clear(); trail.length = 0; readRequest = ++sequence;
      readStarted = readPending = reread = false;
      globalThis.AgentFactoryLoading.refreshing(view, false);
      save(); renderList(); renderHome();
    }

    const same = item => current && current.source === item.source && (item.members ? item.members.includes(current.path) : current.path === item.path);
    /** With no document open, the viewer lists the current documents changed most recently. */
    function renderHome() {
      if (current) return;
      if (listError || !groups) { view.replaceChildren(listError ? node("p", t("docs.select"), "docs-status") : globalThis.AgentFactoryLoading.indicator(t("docs.loading"), "docs-status")); return; }
      const recent = groups.filter(group => group.scope === scope)
        .flatMap(group => group.entries.filter(entry => entry.modified && !entry.record).map(entry => ({ group, entry })))
        .sort((a, b) => b.entry.modified - a.entry.modified).slice(0, RECENT);
      if (!recent.length) { view.replaceChildren(node("p", t("docs.select"), "docs-status")); return; }
      const home = node("section", undefined, "docs-home");
      home.append(node("h2", t("docs.recent." + scope), "docs-home-title"));
      const rows = node("ul", undefined, "docs-recent");
      for (const { group, entry } of recent) {
        const button = node("button", undefined, "docs-recent-entry"); button.type = "button";
        button.dataset.source = entry.source; button.dataset.path = entry.path; button.title = entry.path;
        const head = node("span", undefined, "docs-recent-head");
        head.append(node("span", entry.title, "docs-entry-title"), node("span", label(group) + " · " + when(entry.modified), "docs-recent-meta"));
        button.append(head);
        if (entry.description) button.append(node("span", entry.description, "docs-entry-description"));
        button.addEventListener("click", () => open(entry));
        const row = node("li"); row.append(button); rows.append(row);
      }
      home.append(rows);
      view.replaceChildren(home);
    }
    /**
     * The explorer tree: each group is a root folder, entry paths below the group's base become folders and files.
     * Records (history, lessons) list their files newest first; everything else is sorted by name, folders first.
     */
    function tree() {
      const roots = [];
      const needle = query.trim().toLowerCase();
      for (const group of groups.filter(item => item.scope === scope)) {
        const root = { key: "g:" + group.source + ":" + group.id, dir: group.base, label: label(group), group: group.id, count: 0, folders: new Map(), files: [], start: !allRecords(group), flat: flat(group) };
        const prefix = group.base ? group.base + "/" : "";
        for (const entry of group.entries) {
          const hit = !needle || root.label.toLowerCase().includes(needle) || group.base.toLowerCase().includes(needle) || [entry.title, entry.description, entry.path, ...entry.files].some(value => value && value.toLowerCase().includes(needle));
          if (!hit) continue;
          root.count++;
          const below = path => path === group.base ? [] : (path.startsWith(prefix) ? path.slice(prefix.length) : path).split("/");
          const place = folders => {
            let folder = root, dir = prefix.slice(0, -1);
            for (const part of folders) {
              dir = dir ? dir + "/" + part : part;
              let next = folder.folders.get(part);
              if (!next) { next = { key: entry.source + ":" + dir, dir, label: part, folders: new Map(), files: [] }; folder.folders.set(part, next); }
              folder = next;
            }
            return folder;
          };
          // A package is one document: its folder is a single row that opens SKILL.md, and its references open inside it.
          if (/(?:^|\/)SKILL\.md$/.test(entry.path)) {
            const parts = below(entry.path.slice(0, entry.path.lastIndexOf("/")));
            place(parts.slice(0, -1)).files.push({ key: entry.source + ":" + entry.path, label: parts.at(-1) || entry.title, source: entry.source, path: entry.path, entry, members: [entry.path, ...entry.files] });
            continue;
          }
          for (const path of [entry.path, ...entry.files]) {
            if (needle && path !== entry.path && !path.toLowerCase().includes(needle) && ![entry.title, entry.description].some(value => value && value.toLowerCase().includes(needle))) continue;
            const parts = below(path);
            const folder = place(parts.slice(0, -1));
            folder.files.push({ key: entry.source + ":" + path, label: group.id === "docs-audit" ? entry.title : parts.at(-1), source: entry.source, path, entry,
              modified: entry.record && path === entry.path ? entry.modified : undefined });
            if (entry.record) folder.records = true;
          }
        }
        if (!root.count && (group.id !== "docs-audit" || needle)) continue;
        const order = folder => {
          folder.children = [...folder.folders.values()].sort((a, b) => a.label.localeCompare(b.label)).map(order);
          folder.files.sort(folder.records ? (a, b) => (b.modified ?? 0) - (a.modified ?? 0) || a.label.localeCompare(b.label) : (a, b) => a.label.localeCompare(b.label));
          folder.children.push(...folder.files);
          return folder;
        };
        roots.push(order(root));
      }
      return roots;
    }
    const holdsCurrent = folder => folder.children.some(child => child.children ? holdsCurrent(child) : same(child));
    function renderList() {
      const scroll = list.scrollTop;
      const focused = list.contains(document.activeElement) ? document.activeElement.dataset.key : undefined;
      list.replaceChildren();
      if (listError) { list.append(node("p", t("docs.listError", listError), "docs-status")); return; }
      if (!groups) { list.append(globalThis.AgentFactoryLoading.skeleton(t("docs.loading"), 6, "docs-status")); return; }
      const roots = tree();
      if (!roots.length) { list.append(node("p", t(query.trim() ? "docs.noMatch" : "docs.empty"), "docs-status")); return; }
      const rows = node("div", undefined, "docs-tree"); rows.setAttribute("role", "tree"); rows.setAttribute("aria-label", t("docs.tab"));
      let first;
      const add = (item, level, parent) => {
        const folder = Boolean(item.children);
        // A search shows every match; the open document's folders are revealed, as in an editor's explorer.
        const open = folder && (Boolean(query.trim()) || expanded.has(item.key) || (!collapsed.has(item.key) && (item.start || holdsCurrent(item))));
        const row = node("div", undefined, "docs-row" + (level === 1 && folder ? " docs-root" : ""));
        row.setAttribute("role", "treeitem"); row.setAttribute("aria-level", String(level)); row.tabIndex = -1;
        row.dataset.key = item.key; if (parent) row.dataset.parent = parent;
        if (item.group) row.dataset.group = item.group;
        row.style.setProperty("--docs-level", String(level - 1));
        if (folder) { row.setAttribute("aria-expanded", String(open)); row.append(chevron()); }
        else { row.append(node("span", undefined, "docs-twistie")); row.dataset.source = item.source; row.dataset.path = item.path; row.setAttribute("aria-selected", String(Boolean(same(item)))); }
        row.append(node("span", item.label, "docs-row-label"));
        if (item.count !== undefined) row.append(node("span", String(item.count), "docs-count"));
        else if (item.modified) row.append(node("span", brief(item.modified), "docs-row-date"));
        const about = item.entry && (folder || item.path === item.entry.path) && (item.entry.title !== item.label || item.entry.description)
          ? [item.entry.title, item.entry.description].filter(Boolean).join("\n") + "\n" : "";
        row.title = about + (folder ? item.dir || "" : item.path) + (item.modified ? "\n" + when(item.modified) : "");
        row.addEventListener("click", () => { row.focus(); activate(row); });
        rows.append(row);
        if (!first) first = row;
        if (open) for (const child of item.children) add(child, level + 1, item.key);
      };
      for (const root of roots) if (root.flat) for (const child of root.children) add(child, 1); else add(root, 1);
      list.append(rows);
      const target = (focused && rows.querySelector(`[data-key="${CSS.escape(focused)}"]`)) || rows.querySelector('[aria-selected="true"]') || first;
      target.tabIndex = 0;
      if (focused) target.focus({ preventScroll: true });
      list.scrollTop = scroll;
    }
    /** A folder row folds or unfolds; a file row opens its document. */
    function activate(row, unfold) {
      const key = row.dataset.key;
      if (row.hasAttribute("aria-expanded")) {
        const next = unfold ?? row.getAttribute("aria-expanded") !== "true";
        if (query.trim()) return;
        if (next) { expanded.add(key); collapsed.delete(key); } else { expanded.delete(key); collapsed.add(key); }
        saveTree(); renderList();
      } else open({ source: row.dataset.source, path: row.dataset.path });
    }
    // Explorer keys: Up/Down move, Right unfolds then enters, Left folds then goes to the parent, Enter/Space activate.
    list.addEventListener("keydown", event => {
      const row = event.target.closest?.(".docs-row");
      if (!row) return;
      const rows = [...list.querySelectorAll(".docs-row")];
      const index = rows.indexOf(row);
      const move = next => { if (!next) return; row.tabIndex = -1; next.tabIndex = 0; next.focus(); next.scrollIntoView({ block: "nearest" }); };
      const folder = row.hasAttribute("aria-expanded"), open = row.getAttribute("aria-expanded") === "true";
      if (event.key === "ArrowDown") move(rows[index + 1]);
      else if (event.key === "ArrowUp") move(rows[index - 1]);
      else if (event.key === "Home") move(rows[0]);
      else if (event.key === "End") move(rows.at(-1));
      else if (event.key === "ArrowRight") { if (folder && !open) activate(row, true); else if (folder) move(rows[index + 1]); }
      else if (event.key === "ArrowLeft") { if (folder && open) activate(row, false); else move(list.querySelector(`[data-key="${CSS.escape(row.dataset.parent || "")}"]`)); }
      else if (event.key === "Enter" || event.key === " ") activate(row);
      else return;
      event.preventDefault();
    });

    function markdown(source, base, text) {
      const body = node("div", undefined, "docs-body markdown-body");
      if (!globalThis.markdownit) { body.textContent = text; return body; }
      const md = globalThis.markdownit({ html: false, linkify: false });
      const escape = md.utils.escapeHtml;
      // Inline <a id="..."></a> anchors become empty marker links before parsing, so they keep their place.
      // Whole-line HTML comments are authoring notes, not content.
      const prepared = text.replace(/^[ \t]*<!--[\s\S]*?-->[ \t]*$/gm, "").replace(/<a id="([^"<>]+)"><\/a>/g, (_, id) => `[](${ANCHOR}${id})`);
      md.renderer.rules.link_open = (tokens, index) => {
        const href = tokens[index].attrGet("href") || "";
        if (href.startsWith(ANCHOR)) return `<span class="docs-anchor" id="${escape(decodeURIComponent(href.slice(ANCHOR.length)))}">`;
        return `<a href="#" class="docs-link" data-href="${escape(href)}" title="${escape(href)}">`;
      };
      md.renderer.rules.link_close = (tokens, index) => {
        for (let open = index - 1; open >= 0; open--) if (tokens[open].type === "link_open") return (tokens[open].attrGet("href") || "").startsWith(ANCHOR) ? "</span>" : "</a>";
        return "</a>";
      };
      // An image becomes a link to its file; a linked image inside the document source is then drawn in its place.
      md.renderer.rules.image = (tokens, index) => `<a href="#" class="docs-link" data-image="true" data-href="${escape(tokens[index].attrGet("src") || "")}">${escape(tokens[index].content || tokens[index].attrGet("src") || "")}</a>`;
      body.innerHTML = md.render(prepared);
      for (const heading of body.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
        if (!heading.id) heading.id = slug(heading.textContent);
        // Links often name a numbered heading without its number ("5. 제품 요구사항" → #제품-요구사항).
        heading.dataset.anchor = slug(heading.textContent.replace(/^\s*\d+(?:\.\d+)*\.?\s+/, ""));
      }
      for (const table of body.querySelectorAll("table")) {
        const scroll = node("div", undefined, "docs-table"); scroll.tabIndex = 0;
        table.before(scroll); scroll.append(table);
      }
      for (const link of body.querySelectorAll("a.docs-link")) {
        const href = link.dataset.href;
        if (/^[a-z][a-z0-9+.-]*:/i.test(href)) { link.classList.add("docs-external"); link.title = `${t("docs.external")}: ${href}`; link.addEventListener("click", event => event.preventDefault()); continue; }
        const target = resolveLink(base, href);
        if (!target) { link.classList.add("docs-outside"); link.title = t("docs.outside"); link.addEventListener("click", event => event.preventDefault()); continue; }
        link.addEventListener("click", event => {
          event.preventDefault();
          if (target.path === base) { scrollTo(target.anchor); return; }
          if (/\.(?:md|markdown)$/i.test(target.path)) open({ source, path: target.path }, target.anchor);
          else vscode.postMessage({ type: "docs.open", source, path: target.path });
        });
        // A linked Archify diagram is drawn right after the paragraph or list item that links it.
        if (ARCHIFY.test(target.path)) {
          const block = link.closest("p, li, td") || link;
          const figure = node("figure", undefined, "docs-diagram"); figure.dataset.path = target.path;
          figure.append(globalThis.AgentFactoryLoading.indicator(t("docs.diagram.loading"), "docs-status"));
          if (block.tagName === "TD") block.append(figure); else block.after(figure);
          const key = source + "\0" + target.path;
          let entry = diagrams.get(key);
          if (!entry) { entry = { source, path: target.path, figures: [] }; diagrams.set(key, entry); }
          entry.figures.push(figure);
        } else if (IMAGE.test(target.path) || CSV.test(target.path)) {
          // An image replaces its own link; a dataset is drawn as a table after the block that links it.
          const block = link.closest("p, li, td") || link;
          const figure = node("figure", undefined, "docs-asset"); figure.dataset.path = target.path;
          figure.append(globalThis.AgentFactoryLoading.indicator(t("docs.asset.loading"), "docs-status"));
          if (link.dataset.image) { figure.dataset.alt = link.textContent; link.replaceWith(figure); }
          else if (block.tagName === "TD") block.append(figure); else block.after(figure);
          const key = source + "\0" + target.path;
          let entry = assets.get(key);
          if (!entry) { entry = { source, path: target.path, figures: [] }; assets.set(key, entry); }
          entry.figures.push(figure);
        }
      }
      return body;
    }
    function requestAsset(entry) {
      entry.requestId = ++sequence;
      vscode.postMessage({ type: "docs.read.request", requestId: entry.requestId, source: entry.source, path: entry.path, language });
    }
    function renderAsset(entry, message) {
      const signature = JSON.stringify([message.error, message.text, message.image]);
      if (entry.signature === signature) return;
      entry.signature = signature;
      for (const figure of entry.figures) {
        const open = node("button", undefined, "docs-asset-open"); open.type = "button"; open.title = entry.path;
        open.addEventListener("click", () => vscode.postMessage({ type: "docs.open", source: entry.source, path: entry.path }));
        if (message.error) figure.replaceChildren(node("p", t("docs.asset.error", message.error), "docs-status docs-error"));
        else if (message.image) {
          const image = node("img"); image.src = message.image; image.alt = figure.dataset.alt || entry.path.split("/").pop();
          open.append(image); figure.replaceChildren(open);
        } else {
          const rows = csvRows(message.text || "");
          const table = node("table"), head = node("thead"), body = node("tbody");
          rows.forEach((cells, index) => {
            const row = node("tr");
            for (const cell of cells) row.append(node(index ? "td" : "th", cell));
            (index ? body : head).append(row);
          });
          table.append(head, body);
          const scroll = node("div", undefined, "docs-table"); scroll.tabIndex = 0; scroll.append(table);
          open.textContent = entry.path.split("/").pop();
          const caption = node("figcaption"); caption.append(open);
          figure.replaceChildren(scroll, caption);
        }
      }
    }
    /** The package holding a document: the entry whose SKILL.md or reference list contains it. */
    function packageOf(source, path) {
      for (const group of groups || []) {
        for (const entry of group.entries) {
          if (entry.source === source && /(?:^|\/)SKILL\.md$/.test(entry.path) && (entry.path === path || entry.files.includes(path))) return entry;
        }
      }
      return undefined;
    }
    /** A package reads as one document: its overview and references are switched in place from one row of tabs. */
    function packageTabs(message) {
      const entry = packageOf(message.source, message.path);
      if (!entry || !entry.files.length) return undefined;
      const dir = entry.path.slice(0, entry.path.lastIndexOf("/") + 1);
      const nav = node("nav", undefined, "docs-scopes docs-package"); nav.setAttribute("aria-label", t("docs.package"));
      for (const path of [entry.path, ...[...entry.files].sort((a, b) => a.localeCompare(b))]) {
        const name = path === entry.path ? t("docs.package.entry") : path.slice(dir.length).replace(/^references\//, "").replace(/\.(?:md|markdown)$/i, "");
        const tab = node("button", name, "docs-scope docs-package-tab"); tab.type = "button"; tab.title = path;
        if (path === message.path) tab.setAttribute("aria-current", "page");
        tab.addEventListener("click", () => { if (path !== message.path) open({ source: message.source, path }); });
        nav.append(tab);
      }
      return nav;
    }
    /** Front matter and metadata.yaml as one list of fields; a field both repeat with the same value is shown once. */
    function metadataList(front, metadata) {
      const list = [...fields(front || ""), ...fields(metadata || "")]
        .filter((field, index, all) => all.findIndex(other => other.key === field.key && other.value === field.value) === index);
      if (!list.length) return undefined;
      const grid = node("dl", undefined, "docs-metadata"); grid.setAttribute("aria-label", t("docs.metadata"));
      for (const field of list) {
        grid.append(node("dt", field.key));
        const value = node("dd", field.value); if (field.block) value.classList.add("docs-metadata-block");
        grid.append(value);
      }
      return grid;
    }
    function scrollTo(anchor) {
      if (!anchor) { view.scrollTop = 0; return; }
      const target = view.querySelector(`[id="${CSS.escape(anchor)}"]`) || view.querySelector(`[id="${CSS.escape(slug(anchor))}"]`)
        || view.querySelector(`[data-anchor="${CSS.escape(slug(anchor))}"]`);
      if (target) target.scrollIntoView({ block: "start" });
    }
    function renderDocument(message) {
      rendered = message;
      diagrams.clear(); assets.clear();
      const header = node("header", undefined, "docs-head");
      // Only the file name is shown; the explorer already shows where it lives and the tooltip holds the full path.
      const path = node("span", message.path.startsWith("@docs-audit/") ? t("docs.audit.history") : message.path.split("/").pop(), "docs-path");
      path.title = (message.source !== "project" ? t("docs.source." + message.source) + " · " : "") + message.path;
      const actions = node("div", undefined, "docs-actions");
      if (trail.length) {
        const back = node("button", t("docs.back"), "maestro-button"); back.type = "button";
        back.addEventListener("click", () => { const previous = trail.pop(); if (previous) open(previous, previous.anchor, false); });
        actions.append(back);
      }
      const original = node("button", t("docs.openSource"), "maestro-button"); original.type = "button";
      original.addEventListener("click", () => vscode.postMessage({ type: "docs.open", source: message.source, path: message.path }));
      const shut = node("button", t("docs.close"), "maestro-button"); shut.type = "button";
      shut.addEventListener("click", close);
      actions.append(original, shut);
      if (experience && message.source === "project" && message.revision) {
        actions.prepend(experience.useButton({ kind: "document", path: message.path, revision: message.revision }));
      } else if (experience && message.evidenceError) {
        const unavailable = node("button", t("experience.use"), "maestro-button"); unavailable.type = "button";
        unavailable.disabled = true; unavailable.title = message.evidenceError; actions.prepend(unavailable);
      }
      header.append(path, actions);
      view.replaceChildren(header);
      const members = packageTabs(message);
      if (members) view.append(members);
      const head = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(message.text);
      // Front matter and metadata.yaml describe the document; they are listed as fields above its body.
      const meta = metadataList(head?.[1], message.metadata);
      if (meta) view.append(meta);
      view.append(markdown(message.source, message.path, head ? message.text.slice(head[0].length) : message.text));
      for (const entry of diagrams.values()) requestDiagram(entry);
      for (const entry of assets.values()) requestAsset(entry);
      if (keepScroll !== undefined) { view.scrollTop = keepScroll; keepScroll = undefined; } else scrollTo(current?.anchor);
    }

    return {
      setVisible(next) {
        visible = next;
        if (!visible) return;
        refreshSync();
        if (mode !== "documents") return;
        if (!requested) requestList();
        if (current && !readStarted) open(current, current.anchor, false);
        else if (!current) renderHome();
      },
      receive(message) {
        if (receiveSync(message)) return;
        if (message.type === "experience.result") { experience?.receive(message); return; }
        if (artifactMode?.receive(message)) return;
        if (message.type === "docs.changed" && visible) refreshSync();
        if (mode !== "documents" && message.type !== "control.docs.open") return;
        if (message.type === "control.docs.open") { if (mode !== "documents") switchMode("documents"); open(message);
        } else if (message.type === "docs.tree.state") {
          expanded.clear(); collapsed.clear();
          for (const key of message.expanded) expanded.add(key);
          for (const key of message.collapsed) collapsed.add(key);
          scope = message.scope; markScope(); save(); renderList(); renderHome();
        } else if (message.type === "docs.changed") {
          if (requested) reload(true);
        } else if (message.type === "docs.list") {
          if (message.requestId !== listRequest) return;
          listPending = false;
          const changed = listError !== (message.error || "") || !groups || (!message.error && JSON.stringify(groups) !== JSON.stringify(message.groups || []));
          listError = message.error || ""; if (!message.error) groups = message.groups || [];
          if (changed) {
            renderList(); renderHome();
            // The package tabs need the list; a document read before it arrived gains them now.
            if (rendered) {
              const old = view.querySelector(".docs-package"), members = packageTabs(rendered);
              if (old && members) old.replaceWith(members); else if (old) old.remove(); else if (members) view.querySelector(".docs-head")?.after(members);
            }
          }
          if (relist) { relist = false; requestList(); }
        } else if (message.type === "docs.read") {
          if (message.requestId !== readRequest) {
            const entry = [...assets.values()].find(item => item.requestId === message.requestId);
            if (entry) renderAsset(entry, message);
            return;
          }
          readPending = false;
          globalThis.AgentFactoryLoading.refreshing(view, false);
          if (message.error) {
            keepScroll = rendered = undefined; diagrams.clear(); assets.clear();
            view.replaceChildren(node("p", t("docs.readError", message.error), "docs-status docs-error"));
          } else if (rendered && rendered.source === message.source && rendered.path === message.path && rendered.text === message.text && rendered.metadata === message.metadata && rendered.revision === message.revision) {
            // A save anywhere in the watched roots is only an invalidation, not evidence this document changed.
            // Keep selection, expanded metadata and images; linked diagrams can have changed independently.
            keepScroll = undefined;
            for (const entry of diagrams.values()) requestDiagram(entry);
            for (const entry of assets.values()) requestAsset(entry);
          } else {
            if (keepScroll !== undefined) keepScroll = view.scrollTop;
            renderDocument(message);
          }
          if (reread) { reread = false; reload(true); }
        } else if (message.type === "docs.diagram") {
          const entry = diagrams.get(message.source + "\0" + message.path);
          if (!entry || message.requestId !== entry.requestId) return;
          const signature = JSON.stringify([message.error, message.diagram]);
          if (entry.signature === signature) return;
          entry.signature = signature;
          for (const figure of entry.figures) {
            try {
              if (message.error) throw new Error(message.error);
              const image = node("img"); const rendered = globalThis.AgentFactoryArchifySvg(message.diagram);
              image.src = rendered.src; image.alt = message.diagram.title;
              if (rendered.size) image.style.maxWidth = rendered.size.width + "px";
              // The preview stays a still image; choosing it opens the same diagram in the full interactive viewer tab.
              const open = node("button", undefined, "docs-diagram-open"); open.type = "button"; open.title = t("docs.diagram.open");
              open.setAttribute("aria-label", `${t("docs.diagram.open")}: ${message.diagram.title}`);
              open.append(image);
              open.addEventListener("click", () => vscode.postMessage({ type: "docs.open", source: message.source, path: message.path }));
              figure.replaceChildren(open, node("figcaption", message.diagram.title));
            } catch (error) {
              figure.replaceChildren(node("p", t("docs.diagram.error", error instanceof Error ? error.message : String(error)), "docs-status docs-error"));
            }
          }
        }
      }
    };
  };
})();
