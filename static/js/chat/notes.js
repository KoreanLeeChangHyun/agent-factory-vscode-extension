globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.notes = function (host) {
  "use strict";

  const {
    saved, persist, vscode, t
  } = host;

  const notesPanel = document.getElementById("notes-panel");
  const notesScopeTabs = Array.from(document.querySelectorAll("[data-notes-scope]"));
  let selectedNotesScope = saved?.notesScope === "global" ? "global" : "workspace";
  try { const cached = localStorage.getItem("agentFactory.notes.scope"); if (cached === "global" || cached === "workspace") selectedNotesScope = cached; } catch { /* Persisted Webview state is the fallback. */ }
  let selectedNoteFolder = "", noteRecords = [], noteFolders = [], noteMoving = null;
  let noteDropMarker = null, draggedItem = null, dragElement = null, folderExpandTimer;
  let scrollFrame = 0, scrollSpeed = 0;

  const notesTitle = document.getElementById("notes-title");
  const notesBody = document.getElementById("notes-body");
  const notesStatus = document.getElementById("notes-status");
  const notesSearch = document.getElementById("notes-search");
  const notesFolderAdd = document.getElementById("notes-folder-add");
  const notesListView = document.getElementById("notes-list-view");
  const notesList = document.getElementById("notes-list");
  const notesContent = document.getElementById("notes-content");
  const explorerToggle = document.getElementById("notes-explorer-toggle");
  const explorerResize = document.getElementById("notes-explorer-resize");
  const attachmentsList = document.getElementById("notes-attachments");
  const attachButton = document.getElementById("notes-attach");
  let explorerHidden = Boolean(saved?.notesExplorerHidden);
  let explorerWidth = Number.isFinite(saved?.notesExplorerWidth) ? saved.notesExplorerWidth : 230;
  const attachmentRequests = new Map();
  let attachmentPending = null;
  let folderOperation = null, folderEdit = null;
  let notesLoaded = false;
  notesSearch.addEventListener("input", () => renderNoteFolders());
  notesListView.addEventListener("click", event => {
    if (!isNotesBackground(event) || folderOperation || folderEdit || noteMoving) return;
    selectedNoteFolder = "";
    renderNoteFolders();
  });
  folderDropTarget(notesListView, "");
  notesPanel.addEventListener("dragend", finishNotesDrag);
  notesListView.addEventListener("dragenter", updateDragScroll, true);
  notesListView.addEventListener("dragover", updateDragScroll, true);
  notesListView.addEventListener("dragleave", event => {
    const bounds = notesListView.getBoundingClientRect();
    // Scrolling can dispatch a child dragleave with no relatedTarget while the
    // pointer is still inside this viewport. Keep edge scrolling in that case.
    if (!notesListView.contains(event.relatedTarget) && (event.clientX < bounds.left || event.clientX >= bounds.right
      || event.clientY < bounds.top || event.clientY >= bounds.bottom)) { clearNoteDropTarget(); stopDragScroll(); }
  });
  let noteDraft = saved?.noteDraft || null;
  let noteSending = null;
  let noteDirty = Boolean(noteDraft);
  let noteSaveTimer;
  let noteFailed = false;
  if (noteDraft) selectedNotesScope = noteDraft.scope;
  renderNotesScope();
  function explorerLimits() {
    const max = Math.max(60, Math.min(notesContent.clientWidth * 0.65, notesContent.clientWidth - 230));
    return { min: Math.min(120, max), max };
  }
  function renderExplorer() {
    const { min, max } = explorerLimits();
    const width = Math.round(Math.max(min, Math.min(max, explorerWidth)));
    notesContent.style.setProperty("--notes-explorer-width", width + "px");
    notesContent.classList.toggle("notes-explorer-hidden", explorerHidden);
    notesListView.hidden = explorerHidden;
    explorerResize.hidden = explorerHidden;
    explorerToggle.setAttribute("aria-expanded", String(!explorerHidden));
    explorerResize.setAttribute("aria-valuemin", String(Math.round(min)));
    explorerResize.setAttribute("aria-valuemax", String(Math.round(max)));
    explorerResize.setAttribute("aria-valuenow", String(width));
  }
  explorerToggle.addEventListener("click", () => {
    explorerHidden = !explorerHidden;
    renderExplorer(); persist();
  });
  function resizeExplorer(value) {
    const { min, max } = explorerLimits();
    explorerWidth = Math.max(min, Math.min(max, value));
    renderExplorer(); persist();
  }
  let resizePointer;
  explorerResize.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    resizePointer = event.pointerId;
    explorerResize.setPointerCapture(event.pointerId);
    explorerResize.focus();
  });
  explorerResize.addEventListener("pointermove", event => {
    if (resizePointer === event.pointerId) resizeExplorer(event.clientX - notesContent.getBoundingClientRect().left);
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) explorerResize.addEventListener(type, () => { resizePointer = undefined; });
  explorerResize.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const { min, max } = explorerLimits();
    const current = Number(explorerResize.getAttribute("aria-valuenow"));
    resizeExplorer(event.key === "Home" ? min : event.key === "End" ? max : current + (event.key === "ArrowRight" ? 16 : -16));
  });
  new ResizeObserver(renderExplorer).observe(notesContent);
  renderExplorer();
  function renderNotesScope() {
    for (const tab of notesScopeTabs) {
      const selected = tab.dataset.notesScope === selectedNotesScope;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    document.getElementById("notes-content").setAttribute("aria-labelledby", "notes-tab-" + selectedNotesScope);
  }
  function selectNotesScope(tab) {
    if (noteSending || noteMoving || noteDirty || attachmentPending || folderOperation || folderEdit || tab.disabled || tab.dataset.notesScope === selectedNotesScope) return;
    selectedNotesScope = tab.dataset.notesScope;
    selectedNoteFolder = "";
    try { localStorage.setItem("agentFactory.notes.scope", selectedNotesScope); } catch { /* Webview state is also saved. */ }
    persist();
    renderNotesScope();
    loadNotes();
  }
  for (const [index, tab] of notesScopeTabs.entries()) {
    tab.addEventListener("click", () => selectNotesScope(tab));
    tab.addEventListener("keydown", function (event) {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? notesScopeTabs.length - 1
        : (index + (event.key === "ArrowRight" ? 1 : -1) + notesScopeTabs.length) % notesScopeTabs.length;
      if (notesScopeTabs[next].disabled) return;
      selectNotesScope(notesScopeTabs[next]);
      notesScopeTabs[next].focus();
    });
  }
  document.getElementById("notes-new").addEventListener("click", function () {
    if (noteMoving || attachmentPending || folderOperation || folderEdit) return;
    if (noteSending || noteDirty) return;
    noteDraft = { folder: selectedNoteFolder, scope: selectedNotesScope, id: crypto.randomUUID(), title: "", body: "", revision: 0 };
    noteDirty = true;
    noteFailed = false;
    renderNoteEditor();
    saveNote();
    notesTitle.focus();
  });
  document.getElementById("notes-back").addEventListener("click", function () {
    if (noteSending || noteDirty || attachmentPending) return;
    noteDraft = null;
    persist();
    loadNotes();
  });
  for (const field of [notesTitle, notesBody]) field.addEventListener("input", function () {
    if (!noteDraft) return;
    noteDraft.title = notesTitle.value;
    noteDraft.body = notesBody.value;
    noteDirty = true;
    persist();
    refreshNoteControls();
    clearTimeout(noteSaveTimer);
    noteSaveTimer = setTimeout(saveNote, 200);
  });
  document.getElementById("notes-copy").addEventListener("click", function () {
    vscode.postMessage({ type: "message.copy", text: notesBody.value });
  });
  let insertRequest;
  document.getElementById("notes-insert").addEventListener("click", function () {
    if (insertRequest) return;
    insertRequest = crypto.randomUUID();
    this.disabled = true;
    vscode.postMessage({ type: "notes.insert", text: notesBody.value, requestId: insertRequest });
  });
  document.getElementById("notes-save-copy").addEventListener("click", function () {
    if (!noteDraft) return;
    noteDraft.id = crypto.randomUUID();
    noteDraft.revision = 0;
    noteDirty = true;
    noteFailed = false;
    saveNote();
  });
  function rememberNote(note) {
    const index = noteRecords.findIndex(item => item.id === note.id);
    if (index < 0) noteRecords.unshift(note);
    else noteRecords[index] = note;
  }
  function requestAttachment(action, attachment, element) {
    if (!noteDraft || (action === "add" && (noteDirty || noteSending || attachmentPending || noteMoving || folderOperation || folderEdit || noteFailed))) return;
    const requestId = crypto.randomUUID();
    attachmentRequests.set(requestId, { action, scope: noteDraft.scope, id: noteDraft.id, element });
    if (action === "add") attachmentPending = requestId;
    const reference = { scope: noteDraft.scope, id: noteDraft.id, requestId };
    if (action === "add") vscode.postMessage({ ...reference, type: "notes.attachment.add", revision: noteDraft.revision });
    else if (action === "preview") vscode.postMessage({ ...reference, type: "notes.attachment.preview", attachmentId: attachment.id });
    else if (action === "open") vscode.postMessage({ ...reference, type: "notes.attachment.open", attachmentId: attachment.id });
    else if (action === "download") vscode.postMessage({ ...reference, type: "notes.attachment.download", attachmentId: attachment.id });
    refreshNoteControls(false);
  }
  attachButton.addEventListener("click", () => requestAttachment("add"));
  function renderAttachments() {
    attachmentsList.replaceChildren();
    for (const attachment of noteDraft?.attachments || []) {
      const row = document.createElement("div"); row.className = "notes-attachment";
      row.dataset.attachmentId = attachment.id;
      const info = document.createElement("div"); info.className = "notes-attachment-info";
      const name = document.createElement("span"); name.className = "notes-attachment-name";
      name.textContent = attachment.name + " (" + attachment.size.toLocaleString() + " B)";
      info.append(name);
      const error = document.createElement("span"); error.className = "notes-attachment-error";
      error.setAttribute("role", "status");
      for (const action of ["open", "download", "remove"]) {
        const button = document.createElement("button"); button.type = "button";
        button.textContent = t("notes.attachment." + action); button.dataset.attachmentAction = action;
        button.setAttribute("aria-label", button.textContent + ": " + attachment.name);
        button.addEventListener("click", () => {
          if (action !== "remove") { requestAttachment(action, attachment, error); return; }
          if (!noteDraft || noteDirty || noteSending || attachmentPending) return;
          noteDraft.attachments = noteDraft.attachments.filter(item => item.id !== attachment.id);
          noteDirty = true; persist(); renderAttachments(); saveNote();
        });
        info.append(button);
      }
      if (/^image\/(png|jpeg|gif|webp|bmp|avif)$/.test(attachment.mediaType)) {
        const image = document.createElement("img"); image.alt = attachment.name; image.hidden = true;
        image.addEventListener("error", () => { image.hidden = true; error.textContent = t("notes.attachment.unavailable"); });
        row.append(image);
        requestAttachment("preview", attachment, { image, error });
      }
      row.append(info, error); attachmentsList.append(row);
    }
  }
  function setNotesOpen(open) {
    notesPanel.hidden = !open;
    if (open) {
      if (folderOperation || folderEdit) { renderNoteFolders(); focusFolderEditor(); }
      else if (noteDraft) {
        renderNoteEditor(); if (noteDirty && !noteFailed) saveNote();
        if (!notesLoaded) vscode.postMessage({ type: "notes.list", scope: selectedNotesScope });
      }
      else loadNotes();
    } else { finishNotesDrag(); saveNote(); }
    renderExplorer();
  }
  function refreshNoteControls(updateStatus = true) {
    const pending = Boolean(noteSending || noteDirty || noteMoving || attachmentPending || folderOperation || folderEdit);
    document.getElementById("notes-new").disabled = pending;
    notesFolderAdd.disabled = !notesLoaded || pending || Boolean(noteMoving);
    notesSearch.disabled = Boolean(folderOperation || folderEdit);
    const folderInput = notesPanel.querySelector(".notes-folder-name-editor");
    if (folderInput) folderInput.disabled = Boolean(folderOperation);
    for (const tab of notesScopeTabs) tab.disabled = pending;
    document.getElementById("notes-back").disabled = pending;
    notesTitle.disabled = Boolean(attachmentPending || noteMoving || folderOperation || folderEdit);
    notesBody.disabled = Boolean(attachmentPending || noteMoving || folderOperation || folderEdit);
    attachButton.disabled = pending || !noteDraft || noteFailed;
    for (const button of notesList.querySelectorAll("[data-note-id]")) button.disabled = pending;
    for (const button of attachmentsList.querySelectorAll('[data-attachment-action="remove"]')) button.disabled = pending;
    document.getElementById("notes-save-copy").hidden = !noteFailed;
    if (updateStatus && !noteFailed && !folderOperation && !folderEdit) notesStatus.textContent = t(pending ? "notes.saving" : "notes.saved");
  }
  function renderNoteEditor() {
    notesSearch.hidden = false;
    notesFolderAdd.hidden = false;
    document.getElementById("notes-editor").hidden = !noteDraft;
    document.getElementById("notes-placeholder").hidden = Boolean(noteDraft);
    if (noteDraft) {
      selectedNotesScope = noteDraft.scope;
      renderNotesScope();
      notesTitle.value = noteDraft.title;
      notesBody.value = noteDraft.body;
    }
    for (const button of notesList.querySelectorAll("[data-note-id]")) button.setAttribute("aria-current", String(button.dataset.noteId === noteDraft?.id));
    renderAttachments(); renderExplorer();
    refreshNoteControls();
  }
  function loadNotes() {
    notesLoaded = false;
    noteDraft = null;
    noteDirty = false;
    noteFailed = false;
    renderNoteEditor();
    persist();
    document.getElementById("notes-list").replaceChildren();
    notesStatus.textContent = t("notes.loading");
    vscode.postMessage({ type: "notes.list", scope: selectedNotesScope });
  }
  function saveNote() {
    clearTimeout(noteSaveTimer);
    if (!noteDraft || !noteDirty || noteSending || noteFailed) return;
    noteSending = { ...noteDraft };
    noteDirty = false;
    const { scope, ...note } = noteSending;
    vscode.postMessage({ type: "notes.save", scope, note });
    refreshNoteControls();
  }
  notesFolderAdd.addEventListener("click", () => {
    if (!notesLoaded || noteDirty || noteSending || attachmentPending || noteMoving || folderOperation || folderEdit) return;
    folderOperation = { kind: "create", requestId: crypto.randomUUID(), scope: selectedNotesScope };
    notesSearch.value = "";
    renderNoteFolders();
    refreshNoteControls(false);
    notesStatus.textContent = t("notes.saving");
    vscode.postMessage({ type: "notes.folder.create", requestId: folderOperation.requestId, scope: selectedNotesScope, parent: selectedNoteFolder, name: t("notes.folder.default") });
  });
  function focusFolderEditor(select = false) {
    const input = notesPanel.querySelector(".notes-folder-name-editor");
    if (!notesPanel.hidden && input && !input.disabled) { input.focus(); if (select) input.select(); }
  }
  function focusFolder(folder) {
    if (!notesPanel.hidden) [...notesPanel.querySelectorAll("summary[data-folder]")].find(el => el.dataset.folder === folder)?.focus();
  }
  function cancelFolderEdit() {
    if (!folderEdit || folderOperation) return;
    const folder = folderEdit.folder;
    folderEdit = null;
    renderNoteFolders(); refreshNoteControls(false);
    notesStatus.textContent = "";
    focusFolder(folder);
  }
  function commitFolderName(input) {
    if (!folderEdit || folderOperation || !input.isConnected) return;
    folderEdit.name = input.value;
    const name = input.value.trim();
    if (!name || name === "." || name === ".." || /[\/\\\x00-\x1f]/.test(name)) {
      input.setAttribute("aria-invalid", "true");
      notesStatus.textContent = t("notes.folder.invalid");
      return;
    }
    if (name === folderEdit.folder.split("/").at(-1)) { cancelFolderEdit(); return; }
    folderOperation = { kind: "rename", requestId: crypto.randomUUID(), scope: selectedNotesScope, folder: folderEdit.folder };
    refreshNoteControls(false);
    notesStatus.textContent = t("notes.saving");
    vscode.postMessage({ type: "notes.folder.rename", requestId: folderOperation.requestId, scope: selectedNotesScope, folder: folderEdit.folder, name });
  }
  function moveNote(id, folder) {
    const note = noteRecords.find(n => n.id === id);
    if (!note || noteMoving || noteDirty || noteSending || attachmentPending || folderOperation || folderEdit || (note.folder || "") === folder) return;
    noteMoving = {id, scope: selectedNotesScope};
    refreshNoteControls(false);
    notesStatus.textContent = t("notes.saving");
    vscode.postMessage({type: "notes.save", scope: selectedNotesScope, note: {...note, folder}});
  }
  function isNotesBackground(event) {
    return event.target === notesListView || event.target === notesList;
  }
  function clearNoteDropTarget() {
    clearTimeout(folderExpandTimer);
    noteDropMarker?.classList.remove("notes-drop-target");
    noteDropMarker = null;
  }
  function finishNotesDrag() {
    clearNoteDropTarget(); stopDragScroll();
    notesListView.classList.remove("notes-dragging");
    dragElement?.classList.remove("notes-drag-source");
    dragElement = null; draggedItem = null;
  }
  function beginNotesDrag(event, item) {
    if (!notesLoaded || noteMoving || noteDirty || noteSending || attachmentPending || folderOperation || folderEdit) { event.preventDefault(); return; }
    finishNotesDrag();
    draggedItem = { ...item, scope: selectedNotesScope };
    notesListView.classList.add("notes-dragging");
    dragElement = event.currentTarget;
    event.dataTransfer.setData("application/x-agent-factory-" + item.kind, item.id || item.folder);
    event.dataTransfer.effectAllowed = "move";
    dragElement.classList.add("notes-drag-source");
  }
  function canDropItem(folder) {
    if (!draggedItem || draggedItem.scope !== selectedNotesScope || !notesLoaded || noteMoving || noteDirty || noteSending || attachmentPending || folderOperation || folderEdit) return false;
    if (draggedItem.kind === "note") return noteRecords.some(note => note.id === draggedItem.id && (note.folder || "") !== folder);
    const source = draggedItem.folder;
    const destination = [folder, source.split("/").at(-1)].filter(Boolean).join("/");
    return folder !== source && !folder.startsWith(source + "/") && destination !== source
      && !noteFolders.some(path => path === destination || path.startsWith(destination + "/"));
  }
  function stopDragScroll() {
    cancelAnimationFrame(scrollFrame); scrollFrame = 0; scrollSpeed = 0;
  }
  function updateDragScroll(event) {
    if (!draggedItem) return;
    const bounds = notesListView.getBoundingClientRect();
    const edge = Math.min(36, bounds.height / 4);
    scrollSpeed = event.clientY < bounds.top + edge ? -12 * (1 - (event.clientY - bounds.top) / edge)
      : event.clientY > bounds.bottom - edge ? 12 * (1 - (bounds.bottom - event.clientY) / edge) : 0;
    if (!scrollSpeed) { stopDragScroll(); return; }
    if (!scrollFrame) scrollFrame = requestAnimationFrame(scrollDuringDrag);
  }
  function scrollDuringDrag() {
    notesListView.scrollTop += scrollSpeed;
    scrollFrame = draggedItem && scrollSpeed ? requestAnimationFrame(scrollDuringDrag) : 0;
  }
  function moveFolder(folder, parent) {
    folderOperation = { kind: "move", requestId: crypto.randomUUID(), scope: selectedNotesScope, folder };
    refreshNoteControls(false);
    notesStatus.textContent = t("notes.saving");
    vscode.postMessage({ type: "notes.folder.move", scope: selectedNotesScope, requestId: folderOperation.requestId, folder, parent });
  }
  function folderDropTarget(element, folder, marker = element) {
    const over = event => {
      if (!draggedItem) return;
      event.preventDefault(); event.stopPropagation();
      if (!canDropItem(folder)) { event.dataTransfer.dropEffect = "none"; clearNoteDropTarget(); return; }
      event.dataTransfer.dropEffect = "move";
      if (noteDropMarker !== marker) {
        clearNoteDropTarget(); noteDropMarker = marker; marker.classList.add("notes-drop-target");
        if (element.tagName === "DETAILS" && !element.open) folderExpandTimer = setTimeout(() => {
          if (draggedItem && noteDropMarker === marker) element.open = true;
        }, 600);
      }
    };
    element.addEventListener("dragenter", over);
    element.addEventListener("dragover", over);
    element.addEventListener("dragleave", event => {
      if (noteDropMarker === marker && !element.contains(event.relatedTarget)) clearNoteDropTarget();
    });
    element.addEventListener("drop", event => {
      if (!draggedItem) return;
      event.preventDefault(); event.stopPropagation();
      const item = draggedItem, allowed = canDropItem(folder);
      finishNotesDrag();
      if (!allowed) return;
      if (item.kind === "folder") moveFolder(item.folder, folder);
      else moveNote(item.id, folder);
    });
  }
  const expandedNoteFolders = { global: new Set(), workspace: new Set() };
  let renderedNotesQuery = "";
  function renderNoteFolders(captureExpansion = true) {
    if (!notesLoaded) return;
    const scrollTop = notesListView.scrollTop;
    const query = notesSearch.value.trim().normalize("NFC").toLowerCase();
    const matches = value => value.normalize("NFC").toLowerCase().includes(query);
    const list = notesList;
    // A details toggle event can still be queued when search replaces its element.
    if (captureExpansion && !renderedNotesQuery) {
      for (const summary of list.querySelectorAll("summary[data-folder]")) {
        if (summary.parentElement.open) expandedNoteFolders[selectedNotesScope].add(summary.dataset.folder);
        else expandedNoteFolders[selectedNotesScope].delete(summary.dataset.folder);
      }
    }
    renderedNotesQuery = query;
    finishNotesDrag(); list.replaceChildren();
    const containers = new Map([["", list]]);
    const folders = new Set(noteFolders);
    function includeFolderParents(path, target) {
      const parts = path.split("/").filter(Boolean);
      for (let i = 1; i <= parts.length; i++) target.add(parts.slice(0, i).join("/"));
    }
    for (const path of [...noteFolders, ...noteRecords.map(note => note.folder || "")]) {
      includeFolderParents(path, folders);
    }
    const visibleNotes = query ? noteRecords.filter(note => matches(note.title || t("notes.untitled")) || matches(note.folder || "")) : noteRecords;
    const visibleFolders = query ? new Set() : folders;
    if (query) {
      for (const folder of folders) if (matches(folder)) includeFolderParents(folder, visibleFolders);
      for (const note of visibleNotes) includeFolderParents(note.folder || "", visibleFolders);
    }
    function selectFolder(folder) {
      selectedNoteFolder = folder;
      for (const summary of list.querySelectorAll("summary[data-folder]")) {
        summary.setAttribute("aria-current", String(summary.dataset.folder === folder));
      }
    }
    for (const folder of [...visibleFolders].sort()) {
      const branch = document.createElement("details"); branch.className = "notes-branch";
      branch.open = Boolean(query) || expandedNoteFolders[selectedNotesScope].has(folder);
      const summary = document.createElement("summary"); summary.className = "notes-folder";
      summary.textContent = folder.split("/").at(-1); summary.dataset.folder = folder;
      summary.draggable = !folderOperation && !folderEdit;
      summary.addEventListener("dragstart", event => beginNotesDrag(event, { kind: "folder", folder }));
      summary.addEventListener("click", event => {
        if (folderOperation || folderEdit) { event.preventDefault(); return; }
        selectFolder(folder);
      });
      if (folderEdit?.folder === folder) {
        const input = document.createElement("input");
        input.className = "notes-folder-name-editor"; input.value = folderEdit.name;
        input.setAttribute("aria-label", t("notes.folder.name")); input.disabled = Boolean(folderOperation);
        input.addEventListener("click", event => event.stopPropagation());
        input.addEventListener("input", () => { if (folderEdit?.folder === folder) folderEdit.name = input.value; input.removeAttribute("aria-invalid"); });
        input.addEventListener("keydown", event => {
          event.stopPropagation();
          if (event.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter") { event.preventDefault(); commitFolderName(input); }
          if (event.key === "Escape") { event.preventDefault(); cancelFolderEdit(); }
        });
        input.addEventListener("blur", () => commitFolderName(input));
        summary.replaceChildren(input);
      }
      const scope = selectedNotesScope;
      branch.addEventListener("toggle", () => {
        if (!branch.isConnected || query) return;
        if (branch.open) expandedNoteFolders[scope].add(folder);
        else expandedNoteFolders[scope].delete(folder);
      });
      // The nearest folder branch owns drops on its header, child notes and empty space.
      // Stopping propagation prevents nested folders from falling through to their parent or root.
      folderDropTarget(branch, folder, summary);
      const children = document.createElement("div"); children.className = "notes-children";
      branch.append(summary, children);
      containers.get(folder.split("/").slice(0, -1).join("/")).append(branch);
      containers.set(folder, children);
    }
    selectFolder(selectedNoteFolder);
    for (const note of visibleNotes) {
      const row = document.createElement("div"); row.className = "notes-entry";
      const button = document.createElement("button"); button.type = "button"; button.textContent = note.title || t("notes.untitled"); button.draggable = true; button.dataset.noteId = note.id;
      button.disabled = Boolean(folderOperation || folderEdit || noteDirty || noteSending || attachmentPending); button.draggable = !button.disabled;
      button.setAttribute("aria-current", String(noteDraft?.id === note.id));
      button.addEventListener("dragstart", event => beginNotesDrag(event, { kind: "note", id: note.id }));
      button.addEventListener("click", () => {
        if (noteMoving || noteSending || noteDirty || attachmentPending) return;
        noteDraft = {...note, scope:selectedNotesScope}; selectedNoteFolder = note.folder || "";
        noteDirty = false; noteFailed = false; renderNoteEditor(); persist(); notesBody.focus();
      });
      row.append(button);
      containers.get(note.folder || "").append(row);
    }
    if (!list.childElementCount) list.textContent = t(query ? "notes.search.empty" : "notes.empty");
    notesListView.scrollTop = scrollTop;
  }
  function acceptDraft(draft) {
    if (folderOperation || folderEdit || noteMoving || attachmentPending) {
      notesStatus.textContent = t("notes.draft.busy");
      return false;
    }
    if (noteDraft && (noteDirty || noteSending)) {
      if (["scope", "id", "title", "body", "revision", "folder"].every(key => (noteDraft[key] ?? "") === (draft[key] ?? ""))) return true;
      notesStatus.textContent = t("notes.draft.busy");
      return false;
    }
    noteDraft = { ...draft }; noteDirty = true; noteFailed = false;
    renderNoteEditor(); persist();
    return true;
  }
  function receiveNotes(message) {
    if (message.type === "notes.attachment.result") {
      const request = attachmentRequests.get(message.requestId);
      if (!request || request.scope !== message.scope || request.id !== message.id) return;
      attachmentRequests.delete(message.requestId);
      if (attachmentPending === message.requestId) attachmentPending = null;
      if (noteDraft?.id !== message.id || noteDraft?.scope !== message.scope) return;
      if (request.action === "preview") {
        const { image, error } = request.element;
        if (image.isConnected) {
          if (message.error || !message.preview) error.textContent = t("notes.attachment.unavailable");
          else { image.src = message.preview; image.hidden = false; }
        }
        return;
      }
      if (message.note) {
        noteDraft = { ...message.note, scope: message.scope }; rememberNote(message.note);
        renderAttachments(); renderNoteFolders(); persist();
      }
      refreshNoteControls(!message.error);
      if (message.error) notesStatus.textContent = t("notes.failed", message.error);
      return;
    }
    if (message.type === "notes.insert.result") {
      if (message.requestId !== insertRequest) return;
      insertRequest = undefined;
      document.getElementById("notes-insert").disabled = false;
      if (message.error) notesStatus.textContent = t("notes.failed", message.error);
      return;
    }
    if (message.type === "notes.list.result") {
      if (message.requestId) {
        const operation = folderOperation;
        if (!operation || message.requestId !== operation.requestId || message.scope !== operation.scope) return;
        folderOperation = null;
        if (message.error || !message.folder) {
          renderNoteFolders(); refreshNoteControls(false);
          notesStatus.textContent = t("notes.failed", message.error || "Folder update did not return a folder");
          focusFolderEditor();
          return;
        }
        noteRecords = message.notes; noteFolders = message.folders || []; notesLoaded = true;
        if (noteDraft && !noteDirty && !noteSending) {
          const updated = noteRecords.find(item => item.id === noteDraft.id);
          if (updated) noteDraft = { ...updated, scope: message.scope };
        }
        if (operation.kind === "move") {
          const expanded = expandedNoteFolders[message.scope];
          for (const path of [...expanded]) if (path === operation.folder || path.startsWith(operation.folder + "/")) {
            expanded.delete(path); expanded.add(message.folder + path.slice(operation.folder.length));
          }
        } else if (operation.folder) expandedNoteFolders[message.scope].delete(operation.folder);
        const parts = message.folder.split("/");
        for (let i = 1; i < parts.length; i++) expandedNoteFolders[message.scope].add(parts.slice(0, i).join("/"));
        selectedNoteFolder = message.folder;
        folderEdit = operation.kind === "create" ? { folder: message.folder, name: parts.at(-1) } : null;
        renderNoteFolders(false); refreshNoteControls(false); notesStatus.textContent = "";
        if (folderEdit) focusFolderEditor(true); else focusFolder(message.folder);
        return;
      }
      if (folderOperation || folderEdit) return;
      if (message.scope !== selectedNotesScope) return;
      const list = document.getElementById("notes-list");
      list.replaceChildren();
      notesStatus.textContent = message.error ? t("notes.failed", message.error) : "";
      if (message.error) return;
      noteRecords = message.notes; noteFolders = message.folders || [];
      notesLoaded = true;
      renderNoteFolders();
      refreshNoteControls(false);
      return;
    }
    if (message.type !== "notes.save.result") return;
    if (noteMoving && message.scope === noteMoving.scope && message.id === noteMoving.id) {
      noteMoving = null;
      if (!message.error) noteRecords = noteRecords.map(note => note.id === message.id ? message.note : note);
      if (!message.error && noteDraft?.id === message.id) noteDraft = { ...message.note, scope: message.scope };
      renderNoteFolders(); refreshNoteControls(false);
      notesStatus.textContent = message.error ? t("notes.failed", message.error) : "";
      return;
    }
    if (!noteSending || message.scope !== noteSending.scope || message.id !== noteSending.id) return;
    noteSending = null;
    if (message.error) {
      noteDirty = true;
      noteFailed = true;
      notesStatus.textContent = t("notes.failed", message.error);
    } else {
      noteDraft.revision = message.note.revision;
      rememberNote(message.note); renderNoteFolders();
      if (noteDirty) saveNote();
    }
    persist();
    refreshNoteControls();
  }

  return {
    notesPanel, setNotesOpen, receiveNotes, acceptDraft,
    get selectedNotesScope() { return selectedNotesScope; },
    get noteDraft() { return noteDraft; },
    get noteDirty() { return noteDirty; },
    get noteSending() { return noteSending; },
    get explorerHidden() { return explorerHidden; },
    get explorerWidth() { return explorerWidth; }
  };
};
