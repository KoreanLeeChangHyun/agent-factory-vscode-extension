globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.notes = function (host) {
  "use strict";

  const {
    saved, persist, vscode, t
  } = host;
  // Typing writes the screen state once input pauses; other changes keep the immediate write.
  const persistSoon = host.persistSoon || persist;
  // A note is saved after this pause in typing. Leaving the note, hiding the screen and
  // attachment, sharing and navigation actions write it at once.
  const TYPING_SAVE_DELAY = 1000;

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
  const notesEditor = document.getElementById("notes-editor");
  const insertButton = document.getElementById("notes-insert");
  const shareButton = document.getElementById("notes-share");
  const moreButton = document.getElementById("notes-more");
  const moreMenu = document.getElementById("notes-more-menu");
  function positionMoreMenu() {
    if (!moreMenu.matches(":popover-open")) return;
    if (!moreButton.getClientRects().length) { moreMenu.hidePopover(); return; }
    const anchor = moreButton.getBoundingClientRect();
    moreMenu.style.left = Math.max(8, Math.min(anchor.right - moreMenu.offsetWidth, innerWidth - moreMenu.offsetWidth - 8)) + "px";
    moreMenu.style.top = Math.max(8, Math.min(anchor.bottom + 4, innerHeight - moreMenu.offsetHeight - 8)) + "px";
  }
  moreMenu.addEventListener("toggle", event => {
    const open = event.newState === "open";
    moreButton.setAttribute("aria-expanded", String(open));
    if (open) {
      positionMoreMenu();
      moreMenu.querySelector("button:not([hidden])").focus();
    }
  });
  moreMenu.addEventListener("click", event => {
    if (!event.target.closest("button")) return;
    moreMenu.hidePopover();
    moreButton.focus();
  });
  new ResizeObserver(positionMoreMenu).observe(notesEditor);
  // The composer's clipboard, drop and image helpers; the note keeps its own list and storage.
  const { attachments: composerAttachments } = globalThis.AgentFactoryChat;
  const browserAttachments = composerAttachments({ vscode, t, state: { attachments: [] } });
  let explorerHidden = Boolean(saved?.notesExplorerHidden);
  let explorerWidth = Number.isFinite(saved?.notesExplorerWidth) ? saved.notesExplorerWidth : 230;
  const attachmentRequests = new Map();
  let attachmentPending = null;
  // Pasted, dropped and picked files still being copied by the Host, or failed with a retry.
  let uploads = [], uploadRunning = false;
  const previews = new Map();
  let previewOwner = "", previewDialog = null;
  let folderOperation = null, folderEdit = null;
  let notesLoaded = false, pendingStoredNote;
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
  let noteSaveTimer, noteAckTimer, noteSaveRequest, noteReconcileRequest;
  let noteFailed = false;
  let renderingFailedFolder = false;
  if (noteDraft) selectedNotesScope = noteDraft.scope;
  renderNotesScope();
  function explorerLimits() {
    const max = Math.max(60, Math.min(notesContent.clientWidth * 0.65, notesContent.clientWidth - 260));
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
    if (noteMoving || attachmentBusy() || folderOperation || folderEdit || tab.disabled || tab.dataset.notesScope === selectedNotesScope) return;
    if (noteSending || noteDirty) { whenSaved(() => selectNotesScope(tab)); return; }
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
  function createNote() {
    if (noteMoving || attachmentBusy() || folderOperation || folderEdit) return;
    if (noteSending || noteDirty) { whenSaved(createNote); return; }
    noteDraft = { folder: selectedNoteFolder, scope: selectedNotesScope, id: crypto.randomUUID(), title: "", body: "", revision: 0 };
    noteDirty = true;
    noteFailed = false;
    renderNoteEditor();
    saveNote();
    notesTitle.focus();
  }
  document.getElementById("notes-new").addEventListener("click", createNote);
  function closeNote() {
    if (attachmentBusy()) return;
    if (noteSending || noteDirty) { whenSaved(closeNote); return; }
    noteDraft = null;
    persist();
    loadNotes();
  }
  document.getElementById("notes-back").addEventListener("click", closeNote);
  // Each key only records the draft: the screen state and the note are written once typing pauses.
  for (const field of [notesTitle, notesBody]) field.addEventListener("input", function () {
    if (!noteDraft) return;
    noteDraft.title = notesTitle.value;
    noteDraft.body = notesBody.value;
    const wasDirty = noteDirty;
    noteDirty = true;
    persistSoon();
    if (!wasDirty) refreshNoteControls();
    clearTimeout(noteSaveTimer);
    noteSaveTimer = setTimeout(saveNote, TYPING_SAVE_DELAY);
  });
  // An action that leaves or changes the open note runs once its edits are acknowledged.
  // The controls stay enabled while typing is saved, so the list and toolbar do not dim on each save.
  // A failed or unconfirmed write keeps the note open and drops the action.
  let afterSave = null;
  function whenSaved(action) {
    if (noteFailed) { afterSave = null; notesStatus.textContent = t("notes.draft.busy"); return; }
    afterSave = action;
    saveNote();
  }
  function runAfterSave() {
    if (!afterSave || noteDirty || noteSending || noteFailed) return;
    const action = afterSave;
    afterSave = null;
    action();
  }
  document.getElementById("notes-copy").addEventListener("click", function () {
    // Copies only the body text; attachments travel with "Insert into input".
    vscode.postMessage({ type: "message.copy", text: notesBody.value });
    notesStatus.textContent = "";
  });
  let insertRequest;
  function toggleShare() {
    if (!noteDraft || noteMoving || attachmentBusy() || folderOperation || folderEdit) return;
    if (noteSending || noteDirty) { whenSaved(toggleShare); return; }
    noteDraft.shared = noteDraft.shared !== true;
    noteDirty = true;
    persist();
    saveNote();
  }
  shareButton.addEventListener("click", toggleShare);
  insertButton.addEventListener("click", function () {
    if (insertRequest || uploadsBusy()) return;
    insertRequest = crypto.randomUUID();
    this.disabled = true;
    const attachmentIds = (noteDraft?.attachments || []).map(item => item.id);
    vscode.postMessage({ type: "notes.insert", text: notesBody.value, requestId: insertRequest,
      ...(attachmentIds.length ? { scope: noteDraft.scope, attachmentIds } : {}) });
  });
  document.getElementById("notes-save-copy").addEventListener("click", function () {
    if (!noteDraft) return;
    clearTimeout(noteAckTimer);
    noteSending = null; noteSaveRequest = null; noteReconcileRequest = null;
    noteDraft.id = crypto.randomUUID();
    noteDraft.revision = 0;
    noteDraft.shared = false;
    noteDirty = true;
    noteFailed = false;
    saveNote();
  });
  function rememberNote(note) {
    const index = noteRecords.findIndex(item => item.id === note.id);
    if (index < 0) noteRecords.unshift(note);
    else noteRecords[index] = note;
  }
  function uploadsBusy() { return uploads.some(upload => upload.status !== "failed"); }
  function attachmentBusy() { return Boolean(attachmentPending || uploadsBusy()); }
  function requestAttachment(action, attachment, element) {
    if (!noteDraft || (action === "add" && (attachmentPending || noteMoving || folderOperation || folderEdit))) return;
    const requestId = crypto.randomUUID();
    attachmentRequests.set(requestId, { action, scope: noteDraft.scope, id: noteDraft.id, element });
    if (action === "add") attachmentPending = requestId;
    const reference = { scope: noteDraft.scope, id: noteDraft.id, requestId };
    if (action === "add") vscode.postMessage({ ...reference, type: "notes.attachment.add", revision: noteDraft.revision });
    else if (action === "preview") vscode.postMessage({ ...reference, type: "notes.attachment.preview", attachmentId: attachment.id });
    else if (action === "open") vscode.postMessage({ ...reference, type: "notes.attachment.open", attachmentId: attachment.id });
    else if (action === "download") vscode.postMessage({ ...reference, type: "notes.attachment.download", attachmentId: attachment.id });
    refreshNoteControls();
  }
  attachButton.addEventListener("click", () => requestAttachment("add"));

  function uriName(uri) {
    const name = String(uri).split(/[?#]/)[0].split("/").filter(Boolean).at(-1) || uri;
    try { return decodeURIComponent(name); } catch { return name; }
  }
  function queueUploads(sources) {
    if (!noteDraft || !sources.length) return;
    for (const source of sources) {
      const upload = { key: crypto.randomUUID(), scope: noteDraft.scope, source, status: "queued",
        name: source.file ? source.file.name || "image" : uriName(source.uri), size: source.file?.size };
      if (source.file && (source.image || /^image\/(png|jpeg|gif|webp|bmp|avif)$/.test(source.file.type))) upload.previewUrl = URL.createObjectURL(source.file);
      uploads.push(upload);
    }
    renderAttachments(); refreshNoteControls();
    // The files just added are where the user looks next, even in a long list.
    attachmentsList.lastElementChild?.scrollIntoView({ block: "nearest" });
    pumpUploads();
  }
  async function pumpUploads() {
    if (uploadRunning) return;
    uploadRunning = true;
    // One copy at a time keeps large pasted files out of memory together and preserves order.
    try { for (let upload; (upload = uploads.find(item => item.status === "queued"));) await sendUpload(upload); }
    finally { uploadRunning = false; }
  }
  function pastedName(name, mediaType, index) {
    if (name && !/^image\.(png|jpe?g|gif|webp|bmp)$/i.test(name)) return name;
    const stamp = new Date().toISOString().replace(/\..*$/, "").replace(/[-:]/g, "").replace("T", "-");
    return "image-" + stamp + (index ? "-" + (index + 1) : "") + "." + ({ "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" }[mediaType] || "png");
  }
  async function sendUpload(upload) {
    upload.status = "pending"; upload.error = "";
    renderAttachments();
    const requestId = crypto.randomUUID();
    const reference = { scope: upload.scope, id: noteDraft?.id || "", requestId };
    let message;
    try {
      const { file, uri } = upload.source;
      if (uri) message = { ...reference, uri, ...(upload.source.clipboard ? { clipboard: true } : {}) };
      else {
        if (upload.source.folder) throw new Error(t("notes.attachment.folder"));
        let blob = file, name = file.name;
        // Screenshots and copied pictures are normalized like the composer's; named files keep their bytes.
        if (upload.source.image) ({ blob, name } = await browserAttachments.prepareBrowserImage(file));
        if (upload.source.paste) name = pastedName(file.name ? name : "", blob.type, upload.source.index);
        if (!name || name.length > 255 || /[\\/\x00-\x1f]/.test(name) || name === "." || name === "..") throw new Error(t("ui.local.file.read.failed"));
        const data = await browserAttachments.readDataUrl(blob);
        upload.name = name; upload.size = blob.size;
        message = { ...reference, name, size: blob.size, data: data.slice(data.indexOf(",") + 1) };
      }
    } catch (error) {
      upload.status = "failed"; upload.error = error instanceof Error ? error.message : String(error);
      renderAttachments(); refreshNoteControls();
      return;
    }
    if (upload.status !== "pending") return;
    await new Promise(resolve => {
      attachmentRequests.set(requestId, { action: "import", scope: reference.scope, id: reference.id, upload, resolve });
      upload.requestId = requestId;
      vscode.postMessage({ ...message, type: "notes.attachment.import" });
    });
  }
  function dropUpload(upload) {
    uploads = uploads.filter(item => item !== upload);
    if (upload.previewUrl) URL.revokeObjectURL(upload.previewUrl);
    // A request already sent finishes in the Host; its late result is then ignored.
    upload.status = "removed";
  }
  function resetUploads() {
    for (const upload of [...uploads]) dropUpload(upload);
    previews.clear(); closePreview(false);
  }
  function clipboardSources(transfer) {
    const types = Array.from(transfer.types || [], type => type.toLowerCase());
    // Office and web selections carry a rendered picture beside their text: keep the text paste.
    if (transfer.getData("text/plain").trim() && types.includes("text/html")) return [];
    const files = browserAttachments.clipboardFiles(transfer);
    if (files.length) return files.map(({ file, image }, index) => ({ file, image: image && (!file.name || /^image\./i.test(file.name)), paste: true, index: files.length > 1 ? index : 0 }));
    // Linux file managers copy files as file: URIs only. Their paths are on the UI machine,
    // so the Host accepts them only when it runs there (checked by the Host).
    return fileUris(transfer.getData("text/uri-list"), /^file:/i).map(uri => ({ uri, clipboard: true }));
  }
  function fileUris(value, scheme) {
    return [...new Set(String(value || "").split(/\r?\n/).map(uri => uri.trim()).filter(uri => scheme.test(uri)))];
  }
  function dropSources(transfer) {
    const folders = new Set(Array.from(transfer.items || []).filter(item => item.kind === "file")
      .map(item => item.webkitGetAsEntry?.()).filter(entry => entry?.isDirectory).map(entry => entry.name));
    // OS files carry their bytes, which also works when the Host runs on SSH, WSL or a container.
    const files = Array.from(transfer.files || []);
    if (files.length) return files.map(file => ({ file, folder: folders.has(file.name) && !file.type }));
    return browserAttachments.droppedResourceUris(transfer).filter(uri => /^(file|vscode-remote):/i.test(uri)).map(uri => ({ uri }));
  }
  notesEditor.addEventListener("paste", event => {
    if (!noteDraft || !event.clipboardData || (event.target !== notesBody && event.target !== notesTitle)) return;
    const sources = clipboardSources(event.clipboardData);
    if (!sources.length) return;
    event.preventDefault();
    queueUploads(sources);
  });
  const dropOverlay = document.createElement("div");
  dropOverlay.className = "notes-drop-overlay"; dropOverlay.hidden = true;
  dropOverlay.textContent = t("notes.attachment.drop");
  notesEditor.append(dropOverlay);
  function acceptsDrop(event) {
    return Boolean(noteDraft) && !draggedItem && browserAttachments.hasAttachmentData(event.dataTransfer);
  }
  for (const type of ["dragenter", "dragover"]) notesEditor.addEventListener(type, event => {
    if (!acceptsDrop(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    dropOverlay.hidden = false;
  }, true);
  notesEditor.addEventListener("dragleave", event => {
    if (!notesEditor.contains(event.relatedTarget)) dropOverlay.hidden = true;
  }, true);
  notesEditor.addEventListener("drop", event => {
    dropOverlay.hidden = true;
    if (!acceptsDrop(event)) return;
    const sources = dropSources(event.dataTransfer);
    // A dropped web link has no file: the text field keeps its own drop.
    if (!sources.length) return;
    event.preventDefault(); event.stopPropagation();
    queueUploads(sources);
  }, true);

  function formatSize(size) {
    if (!Number.isFinite(size)) return "";
    if (size < 1024) return size.toLocaleString() + " B";
    const [value, unit] = size < 1024 * 1024 ? [size / 1024, "KB"] : size < 1024 ** 3 ? [size / 1024 / 1024, "MB"] : [size / 1024 ** 3, "GB"];
    return value.toLocaleString(undefined, { maximumFractionDigits: value < 10 ? 1 : 0 }) + " " + unit;
  }
  function isImage(attachment) { return /^image\/(png|jpeg|gif|webp|bmp|avif)$/.test(attachment.mediaType); }
  function svgIcon(paths) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
    for (const d of paths) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d); svg.append(path);
    }
    return svg;
  }
  const FILE_ICON = ["M4 1.5h5l3.5 3.5v9.5h-8.5z", "M9 1.5v3.5h3.5"];
  const DOWNLOAD_ICON = ["M8 2v8", "M4.5 7 8 10.5 11.5 7", "M3 13.5h10"];
  const REMOVE_ICON = ["M4 4l8 8", "M12 4l-8 8"];
  function tileButton(action, label, name, icon) {
    const button = document.createElement("button"); button.type = "button";
    button.className = "notes-attachment-icon"; button.dataset.attachmentAction = action;
    button.setAttribute("aria-label", label + ": " + name); button.title = label;
    if (icon) button.append(svgIcon(icon)); else button.textContent = label;
    return button;
  }
  function attachmentTile({ name, size, meta, thumb, main, status }) {
    const row = document.createElement("div"); row.className = "notes-attachment"; row.setAttribute("role", "listitem");
    const button = document.createElement("button"); button.type = "button"; button.className = "notes-attachment-main";
    button.title = name;
    const preview = document.createElement("span"); preview.className = "notes-attachment-thumb";
    preview.append(thumb || svgIcon(FILE_ICON));
    const text = document.createElement("span"); text.className = "notes-attachment-text";
    const label = document.createElement("span"); label.className = "notes-attachment-name"; label.textContent = name;
    const detail = document.createElement("span"); detail.className = "notes-attachment-meta"; detail.textContent = meta || formatSize(size);
    text.append(label, detail); button.append(preview, text);
    if (main) { button.dataset.attachmentAction = main.action; button.setAttribute("aria-label", main.label + ": " + name); button.addEventListener("click", main.run); }
    else button.disabled = true;
    const error = document.createElement("span"); error.className = "notes-attachment-error"; error.setAttribute("role", "status");
    if (status) row.dataset.status = status;
    row.append(button, error);
    return { row, button, preview, detail, error };
  }
  function savedAttachmentTile(attachment) {
    const image = isImage(attachment) ? document.createElement("img") : undefined;
    const tile = attachmentTile({ name: attachment.name, size: attachment.size, thumb: image,
      main: image ? { action: "preview", label: t("notes.attachment.zoom"), run: () => openPreview(attachment, tile.button) }
        : { action: "open", label: t("notes.attachment.open"), run: () => requestAttachment("open", attachment, tile.error) } });
    tile.row.dataset.attachmentId = attachment.id;
    if (image) {
      image.alt = ""; image.hidden = true;
      const fallback = svgIcon(FILE_ICON); tile.preview.append(fallback);
      image.addEventListener("load", () => { image.hidden = false; fallback.remove(); });
      image.addEventListener("error", () => { image.hidden = true; previews.delete(attachment.id); tile.error.textContent = t("notes.attachment.unavailable"); });
      if (previews.has(attachment.id)) image.src = previews.get(attachment.id);
      else requestAttachment("preview", attachment, { image, error: tile.error, attachment });
    }
    const download = tileButton("download", t("notes.attachment.download"), attachment.name, DOWNLOAD_ICON);
    download.addEventListener("click", () => requestAttachment("download", attachment, tile.error));
    const remove = tileButton("remove", t("notes.attachment.remove"), attachment.name, REMOVE_ICON);
    remove.addEventListener("click", () => removeAttachment(attachment.id));
    tile.row.insertBefore(download, tile.error); tile.row.insertBefore(remove, tile.error);
    return tile.row;
  }
  function uploadTile(upload) {
    let thumb;
    if (upload.previewUrl) { thumb = document.createElement("img"); thumb.alt = ""; thumb.src = upload.previewUrl; }
    const failed = upload.status === "failed";
    const tile = attachmentTile({ name: upload.name, status: failed ? "failed" : "pending", thumb,
      meta: failed ? t("notes.attachment.failed") : [formatSize(upload.size), t("notes.attachment.processing")].filter(Boolean).join(" · ") });
    tile.row.dataset.uploadKey = upload.key;
    if (!failed) tile.row.setAttribute("aria-busy", "true");
    tile.error.textContent = failed ? upload.error : "";
    if (failed) {
      const retry = tileButton("retry", t("notes.attachment.retry"), upload.name);
      retry.classList.add("notes-attachment-retry");
      retry.addEventListener("click", () => {
        upload.status = "queued"; renderAttachments(); refreshNoteControls(); pumpUploads();
        attachmentsList.querySelector('[data-upload-key="' + upload.key + '"] .notes-attachment-main')?.focus();
      });
      tile.row.insertBefore(retry, tile.error);
    }
    const remove = tileButton("remove", t(failed ? "notes.attachment.dismiss" : "notes.attachment.cancel"), upload.name, REMOVE_ICON);
    remove.addEventListener("click", () => {
      dropUpload(upload); renderAttachments(); refreshNoteControls();
      (attachmentsList.querySelector(".notes-attachment-main:not(:disabled)") || attachButton).focus();
    });
    tile.row.insertBefore(remove, tile.error);
    return tile.row;
  }
  function removeAttachment(attachmentId) {
    if (!noteDraft) return;
    const index = (noteDraft.attachments || []).findIndex(item => item.id === attachmentId);
    if (index < 0) return;
    noteDraft.attachments = noteDraft.attachments.filter(item => item.id !== attachmentId);
    previews.delete(attachmentId);
    noteDirty = true; persist(); renderAttachments(); refreshNoteControls();
    const rows = attachmentsList.querySelectorAll(".notes-attachment-main:not(:disabled)");
    (rows[Math.min(index, rows.length - 1)] || attachButton).focus();
    saveNote();
  }
  function renderAttachments() {
    const owner = noteDraft ? noteDraft.scope + ":" + noteDraft.id : "";
    if (owner !== previewOwner) { previews.clear(); previewOwner = owner; }
    const focused = attachmentsList.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = focused && [focused.closest("[data-attachment-id], [data-upload-key]")?.dataset, focused.dataset.attachmentAction];
    attachmentsList.replaceChildren();
    for (const attachment of noteDraft?.attachments || []) attachmentsList.append(savedAttachmentTile(attachment));
    if (noteDraft) for (const upload of uploads) if (upload.scope === noteDraft.scope) attachmentsList.append(uploadTile(upload));
    attachmentsList.hidden = !attachmentsList.childElementCount;
    if (focusKey?.[0]) {
      const row = [...attachmentsList.children].find(item => item.dataset.attachmentId ? item.dataset.attachmentId === focusKey[0].attachmentId : item.dataset.uploadKey === focusKey[0].uploadKey);
      (row?.querySelector('[data-attachment-action="' + focusKey[1] + '"]') || row?.querySelector(".notes-attachment-main"))?.focus();
    }
  }
  function closePreview(restoreFocus = true) {
    if (!previewDialog) return;
    const { element, trigger, attachmentId } = previewDialog;
    previewDialog = null; element.remove();
    if (!restoreFocus) return;
    const target = trigger?.isConnected ? trigger : attachmentsList.querySelector('[data-attachment-id="' + attachmentId + '"] .notes-attachment-main');
    (target || attachButton).focus();
  }
  function openPreview(attachment, trigger) {
    closePreview(false);
    const element = document.createElement("div"); element.className = "notes-preview";
    element.setAttribute("role", "dialog"); element.setAttribute("aria-modal", "true"); element.setAttribute("aria-label", attachment.name);
    const frame = document.createElement("div"); frame.className = "notes-preview-frame";
    const image = document.createElement("img"); image.alt = attachment.name;
    const error = document.createElement("p"); error.className = "notes-attachment-error"; error.setAttribute("role", "status");
    image.addEventListener("error", () => { image.hidden = true; error.textContent = t("notes.attachment.unavailable"); });
    if (previews.has(attachment.id)) image.src = previews.get(attachment.id);
    else { image.hidden = true; requestAttachment("preview", attachment, { image, error, attachment }); }
    const caption = document.createElement("div"); caption.className = "notes-preview-caption";
    const name = document.createElement("strong"); name.textContent = attachment.name;
    const size = document.createElement("span"); size.textContent = formatSize(attachment.size);
    caption.append(name, size);
    const actions = document.createElement("div"); actions.className = "notes-preview-actions";
    for (const action of ["open", "download", "close"]) {
      const button = document.createElement("button"); button.type = "button"; button.dataset.previewAction = action;
      button.textContent = t(action === "close" ? "ui.close" : "notes.attachment." + action);
      button.addEventListener("click", () => action === "close" ? closePreview() : requestAttachment(action, attachment, error));
      actions.append(button);
    }
    frame.append(image, error, caption, actions);
    element.append(frame);
    element.addEventListener("click", event => { if (event.target === element) closePreview(); });
    element.addEventListener("keydown", event => {
      if (event.key === "Escape" && !event.isComposing) { event.preventDefault(); event.stopPropagation(); closePreview(); return; }
      if (event.key !== "Tab") return;
      const buttons = [...actions.querySelectorAll("button")];
      const index = buttons.indexOf(document.activeElement);
      if (event.shiftKey ? index <= 0 : index === buttons.length - 1) {
        event.preventDefault(); buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
      }
    });
    notesPanel.append(element);
    previewDialog = { element, trigger, attachmentId: attachment.id };
    actions.querySelector('[data-preview-action="close"]').focus();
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
  // Only changed values are written, so a refresh does not restyle controls that keep their state.
  function setDisabled(element, disabled) { if (element.disabled !== disabled) element.disabled = disabled; }
  function notesBlocked() {
    // Unsaved typing is not a block: navigation waits for its save (whenSaved). A failed write is.
    return Boolean(noteFailed || noteMoving || attachmentBusy() || folderOperation || folderEdit);
  }
  function refreshNoteControls() {
    const pending = notesBlocked();
    setDisabled(document.getElementById("notes-new"), pending);
    setDisabled(notesFolderAdd, !notesLoaded || pending);
    setDisabled(notesSearch, Boolean(folderOperation || folderEdit));
    const folderInput = notesPanel.querySelector(".notes-folder-name-editor");
    if (folderInput) setDisabled(folderInput, Boolean(folderOperation));
    for (const tab of notesScopeTabs) setDisabled(tab, pending);
    setDisabled(document.getElementById("notes-back"), pending);
    // Typing continues while files are copied: imports never change the note revision.
    setDisabled(notesTitle, Boolean(attachmentPending || noteMoving || folderOperation || folderEdit));
    setDisabled(notesBody, Boolean(attachmentPending || noteMoving || folderOperation || folderEdit));
    setDisabled(attachButton, !noteDraft || Boolean(attachmentPending || noteMoving || folderOperation || folderEdit));
    setDisabled(insertButton, Boolean(insertRequest || uploadsBusy()));
    setDisabled(shareButton, !noteDraft || pending);
    // Display the acknowledged state, including when a sharing write fails.
    const shared = noteRecords.find(note => note.id === noteDraft?.id)?.shared === true;
    if (shareButton.getAttribute("aria-pressed") !== String(shared)) shareButton.setAttribute("aria-pressed", String(shared));
    const shareLabel = t(shared ? "notes.unshare" : "notes.share");
    if (shareButton.textContent !== shareLabel) shareButton.textContent = shareLabel;
    for (const button of notesList.querySelectorAll("[data-note-id]")) {
      setDisabled(button, pending);
      if (button.draggable === pending) button.draggable = !pending;
    }
    document.getElementById("notes-save-copy").hidden = !noteFailed;
  }
  let editorOwner = "";
  function renderNoteEditor() {
    moreMenu.hidePopover();
    const owner = noteDraft ? noteDraft.scope + ":" + noteDraft.id : "";
    // Failed copies belong to the note that received them. Pending copies block note changes.
    if (owner !== editorOwner) resetUploads();
    editorOwner = owner;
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
    // Reloading the same scope keeps its rows and scroll; another scope's list starts as a skeleton.
    const list = document.getElementById("notes-list");
    if (list.dataset.scope === selectedNotesScope && list.childElementCount) globalThis.AgentFactoryLoading.refreshing(list, true);
    else {
      delete list.dataset.scope;
      list.replaceChildren(globalThis.AgentFactoryLoading.skeleton(t("notes.loading"), 4));
    }
    notesStatus.textContent = "";
    vscode.postMessage({ type: "notes.list", scope: selectedNotesScope });
  }
  function saveNote() {
    clearTimeout(noteSaveTimer);
    if (!noteDraft || !noteDirty || noteSending || noteFailed) return;
    noteSending = { ...noteDraft };
    noteDirty = false;
    const { scope, ...note } = noteSending;
    noteSaveRequest = crypto.randomUUID();
    noteReconcileRequest = null;
    vscode.postMessage({ type: "notes.save", scope, note, requestId: noteSaveRequest });
    clearTimeout(noteAckTimer);
    noteAckTimer = setTimeout(reconcileNote, 30000);
    refreshNoteControls();
  }
  // A late acknowledgement does not prove a failed write. Read the serialized store
  // before choosing a revision; never retry an unknown write on a timer.
  function reconcileNote() {
    if (!noteSending) return;
    noteFailed = true;
    afterSave = null;
    notesStatus.textContent = t("notes.save.unconfirmed");
    refreshNoteControls();
    noteReconcileRequest ||= crypto.randomUUID();
    vscode.postMessage({ type: "notes.list", scope: noteSending.scope, requestId: noteReconcileRequest });
    noteAckTimer = setTimeout(reconcileNote, 30000);
  }
  window.addEventListener("pagehide", () => { saveNote(); clearTimeout(noteAckTimer); });
  // A hidden editor tab writes the paused note at once instead of waiting for the typing pause.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveNote(); });
  function addFolder() {
    if (!notesLoaded || attachmentBusy() || noteMoving || folderOperation || folderEdit) return;
    if (noteDirty || noteSending) { whenSaved(addFolder); return; }
    folderOperation = { kind: "create", requestId: crypto.randomUUID(), scope: selectedNotesScope };
    notesSearch.value = "";
    renderNoteFolders();
    refreshNoteControls();
    notesStatus.textContent = "";
    vscode.postMessage({ type: "notes.folder.create", requestId: folderOperation.requestId, scope: selectedNotesScope, parent: selectedNoteFolder, name: t("notes.folder.default") });
  }
  notesFolderAdd.addEventListener("click", addFolder);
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
    renderNoteFolders(); refreshNoteControls();
    notesStatus.textContent = "";
    focusFolder(folder);
  }
  function commitFolderName(input) {
    if (!folderEdit || folderOperation || renderingFailedFolder || !input.isConnected) return;
    folderEdit.name = input.value;
    const name = input.value.trim();
    if (!name || name === "." || name === ".." || /[\/\\\x00-\x1f]/.test(name)) {
      input.setAttribute("aria-invalid", "true");
      notesStatus.textContent = t("notes.folder.invalid");
      return;
    }
    if (name === folderEdit.folder.split("/").at(-1)) { cancelFolderEdit(); return; }
    folderOperation = { kind: "rename", requestId: crypto.randomUUID(), scope: selectedNotesScope, folder: folderEdit.folder };
    refreshNoteControls();
    notesStatus.textContent = "";
    vscode.postMessage({ type: "notes.folder.rename", requestId: folderOperation.requestId, scope: selectedNotesScope, folder: folderEdit.folder, name });
  }
  function moveNote(id, folder) {
    const note = noteRecords.find(n => n.id === id);
    if (!note || noteMoving || noteDirty || noteSending || attachmentBusy() || folderOperation || folderEdit || (note.folder || "") === folder) return;
    noteMoving = {id, scope: selectedNotesScope};
    refreshNoteControls();
    notesStatus.textContent = "";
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
    if (!notesLoaded || noteMoving || noteDirty || noteSending || attachmentBusy() || folderOperation || folderEdit) {
      // Unsaved typing is written now, so the next drag can start.
      event.preventDefault(); saveNote(); return;
    }
    finishNotesDrag();
    draggedItem = { ...item, scope: selectedNotesScope };
    notesListView.classList.add("notes-dragging");
    dragElement = event.currentTarget;
    event.dataTransfer.setData("application/x-agent-factory-" + item.kind, item.id || item.folder);
    event.dataTransfer.effectAllowed = "move";
    dragElement.classList.add("notes-drag-source");
  }
  function canDropItem(folder) {
    if (!draggedItem || draggedItem.scope !== selectedNotesScope || !notesLoaded || noteMoving || noteDirty || noteSending || attachmentBusy() || folderOperation || folderEdit) return false;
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
    refreshNoteControls();
    notesStatus.textContent = "";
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
      button.disabled = notesBlocked(); button.draggable = !button.disabled;
      button.setAttribute("aria-current", String(noteDraft?.id === note.id));
      button.addEventListener("dragstart", event => beginNotesDrag(event, { kind: "note", id: note.id }));
      button.addEventListener("click", () => {
        openStoredNote(selectedNotesScope, note.id);
      });
      row.append(button);
      containers.get(note.folder || "").append(row);
    }
    if (!list.childElementCount) list.textContent = t(query ? "notes.search.empty" : "notes.empty");
    notesListView.scrollTop = scrollTop;
  }
  function openStoredNote(scope, id) {
    pendingStoredNote = undefined;
    if (noteDraft?.scope === scope && noteDraft?.id === id) {
      notesBody.focus(); return true;
    }
    if (folderOperation || folderEdit || noteMoving || attachmentBusy() || noteFailed) {
      notesStatus.textContent = t("notes.draft.busy"); return false;
    }
    // Switching notes writes the open note now and opens the other one once the write is acknowledged.
    if (noteSending || noteDirty) { whenSaved(() => openStoredNote(scope, id)); return true; }
    pendingStoredNote = { scope, id };
    if (scope !== selectedNotesScope) {
      selectNotesScope(notesScopeTabs.find(tab => tab.dataset.notesScope === scope));
      return true;
    }
    if (!notesLoaded) return true;
    pendingStoredNote = undefined;
    const note = noteRecords.find(item => item.id === id);
    if (!note) { notesStatus.textContent = t("control.home.missing"); return false; }
    noteDraft = { ...note, scope }; selectedNoteFolder = note.folder || "";
    noteDirty = false; noteFailed = false;
    renderNoteEditor(); renderNoteFolders(); persist(); notesBody.focus();
    return true;
  }
  function acceptDraft(draft) {
    if (folderOperation || folderEdit || noteMoving || attachmentBusy()) {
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
      if (request.action === "import") {
        const { upload } = request;
        request.resolve();
        if (upload.status !== "pending") return;
        if (message.error || !message.attachment) {
          upload.status = "failed"; upload.error = message.error || t("notes.attachment.failed");
        } else {
          dropUpload(upload);
          // The draft that started the copy is still open: navigation waits for pending files.
          if (noteDraft?.scope === message.scope && !(noteDraft.attachments || []).some(item => item.id === message.attachment.id)) {
            noteDraft.attachments = [...(noteDraft.attachments || []), message.attachment];
            noteDirty = true; persist();
            clearTimeout(noteSaveTimer); noteSaveTimer = setTimeout(saveNote, 200);
          }
        }
        renderAttachments(); refreshNoteControls();
        return;
      }
      if (noteDraft?.id !== message.id || noteDraft?.scope !== message.scope) {
        if (request.action === "add") refreshNoteControls();
        return;
      }
      if (request.action === "preview") {
        const { image, error, attachment } = request.element;
        if (!message.error && message.preview) previews.set(attachment.id, message.preview);
        if (image.isConnected) {
          if (message.error || !message.preview) error.textContent = t("notes.attachment.unavailable");
          else image.src = message.preview;
        }
        if (previewDialog?.attachmentId === attachment.id && !message.error && message.preview) {
          const large = previewDialog.element.querySelector(".notes-preview-frame img");
          if (large) { large.src = message.preview; large.hidden = false; }
        }
        return;
      }
      refreshNoteControls();
      if (message.error) {
        if (request.element instanceof HTMLElement && request.element.isConnected) request.element.textContent = message.error;
        notesStatus.textContent = t("notes.failed", message.error);
      }
      if (request.action === "add" && message.uris?.length) queueUploads(message.uris.map(uri => ({ uri })));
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
      if (noteSending && message.requestId === noteReconcileRequest && message.scope === noteSending.scope) {
        if (message.error) { notesStatus.textContent = t("notes.save.unconfirmed"); return; }
        const stored = message.notes.find(note => note.id === noteSending.id);
        const sameContent = stored && ["title", "body", "folder"].every(key => (stored[key] || "") === (noteSending[key] || "")) &&
          (stored.shared === true) === (noteSending.shared === true) &&
          JSON.stringify(stored.attachments || []) === JSON.stringify(noteSending.attachments || []);
        if (sameContent && stored.revision === noteSending.revision + 1) {
          receiveNotes({ type: "notes.save.result", scope: message.scope, id: stored.id, note: stored, requestId: noteSaveRequest });
        } else {
          // The store does not confirm this exact write. Keep the draft and offer a
          // separate copy; an original late result can still reconcile this request.
          notesStatus.textContent = t("notes.save.unconfirmed");
          noteFailed = true; refreshNoteControls();
        }
        return;
      }
      if (message.requestId) {
        const operation = folderOperation;
        if (!operation || message.requestId !== operation.requestId || message.scope !== operation.scope) return;
        folderOperation = null;
        if (message.error || !message.folder) {
          // The replaced editor's blur during this re-render must not resubmit the rejected name.
          renderingFailedFolder = true;
          try { renderNoteFolders(); } finally { renderingFailedFolder = false; }
          refreshNoteControls();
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
        renderNoteFolders(false); refreshNoteControls(); notesStatus.textContent = "";
        if (folderEdit) focusFolderEditor(true); else focusFolder(message.folder);
        return;
      }
      if (folderOperation || folderEdit) return;
      if (message.scope !== selectedNotesScope) return;
      const list = document.getElementById("notes-list");
      const kept = list.dataset.scope === message.scope;
      globalThis.AgentFactoryLoading.refreshing(list, false);
      notesStatus.textContent = message.error ? t("notes.failed", message.error) : "";
      // A failed reload keeps the rows already shown usable; a failed first load leaves only the error.
      if (message.error) {
        if (kept) { notesLoaded = true; refreshNoteControls(); } else list.replaceChildren();
        return;
      }
      noteRecords = message.notes; noteFolders = message.folders || [];
      notesLoaded = true;
      // renderNoteFolders replaces the rows itself, keeping folder expansion and the list scroll.
      renderNoteFolders();
      list.dataset.scope = message.scope;
      refreshNoteControls();
      if (pendingStoredNote) openStoredNote(pendingStoredNote.scope, pendingStoredNote.id);
      return;
    }
    if (message.type !== "notes.save.result") return;
    if (noteMoving && message.scope === noteMoving.scope && message.id === noteMoving.id) {
      noteMoving = null;
      if (!message.error) noteRecords = noteRecords.map(note => note.id === message.id ? message.note : note);
      if (!message.error && noteDraft?.id === message.id) noteDraft = { ...message.note, scope: message.scope };
      renderNoteFolders(); refreshNoteControls();
      notesStatus.textContent = message.error ? t("notes.failed", message.error) : "";
      return;
    }
    if (!noteSending || message.scope !== noteSending.scope || message.id !== noteSending.id) return;
    if (message.requestId && message.requestId !== noteSaveRequest) return;
    if (!message.requestId && message.note && message.note.revision !== noteSending.revision + 1) return;
    clearTimeout(noteAckTimer); noteReconcileRequest = null; noteSaveRequest = null;
    noteSending = null;
    if (message.error) {
      noteDirty = true;
      noteFailed = true;
      notesStatus.textContent = t("notes.failed", message.error);
    } else {
      // A successful save leaves no notice and clears an earlier failure.
      noteFailed = false;
      notesStatus.textContent = "";
      noteDraft.revision = message.note.revision;
      const previous = noteRecords.find(note => note.id === message.note.id);
      rememberNote(message.note); updateNoteRow(message.note, previous);
      if (noteDirty) saveNote();
    }
    if (message.error) afterSave = null;
    persist();
    refreshNoteControls();
    runAfterSave();
  }
  // A content save changes at most one row's title. A new note, a folder change or a change
  // in what the current search shows still redraws the list.
  function updateNoteRow(note, previous) {
    if (!notesLoaded) return;
    const query = renderedNotesQuery;
    const matches = value => value.normalize("NFC").toLowerCase().includes(query);
    const title = note.title || t("notes.untitled");
    const shown = !query || matches(title) || matches(note.folder || "");
    const button = notesList.querySelector('[data-note-id="' + CSS.escape(note.id) + '"]');
    if (!previous || (previous.folder || "") !== (note.folder || "") || Boolean(button) !== shown) { renderNoteFolders(); return; }
    if (button && button.textContent !== title) button.textContent = title;
  }

  return {
    notesPanel, setNotesOpen, receiveNotes, acceptDraft, openStoredNote,
    get selectedNotesScope() { return selectedNotesScope; },
    get noteDraft() { return noteDraft; },
    get noteDirty() { return noteDirty; },
    get noteSending() { return noteSending; },
    get explorerHidden() { return explorerHidden; },
    get explorerWidth() { return explorerWidth; }
  };
};
