/**
 * Note attachments (refactoring unit E10, split from the notes screen): picking, pasting and dropping files, their copy
 * to the Host one at a time, the attachment tiles with retry and remove, the image preview dialog, and the Host's
 * `notes.attachment.result` replies. The notes screen (notes.js) owns the note itself and hands this part the open note
 * and its save actions (`ctx`).
 */
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.noteAttachments = function (ctx) {
  "use strict";

  const { vscode, t } = ctx;
  // The composer's clipboard, drop and image helpers; the note keeps its own list and storage.
  const { attachments: composerAttachments } = globalThis.AgentFactoryChat;
  const browserAttachments = composerAttachments({ vscode, t, state: { attachments: [] } });
  const attachmentRequests = new Map();
  let attachmentPending = null;
  // Pasted, dropped and picked files still being copied by the Host, or failed with a retry.
  let uploads = [], uploadRunning = false;
  const previews = new Map();
  let previewOwner = "", previewDialog = null;

  function uploadsBusy() { return uploads.some(upload => upload.status !== "failed"); }
  function attachmentBusy() { return Boolean(attachmentPending || uploadsBusy()); }
  function requestAttachment(action, attachment, element) {
    if (!ctx.draft() || (action === "add" && (attachmentPending || ctx.blocked()))) return;
    const requestId = crypto.randomUUID();
    attachmentRequests.set(requestId, { action, scope: ctx.draft().scope, id: ctx.draft().id, element });
    if (action === "add") attachmentPending = requestId;
    const reference = { scope: ctx.draft().scope, id: ctx.draft().id, requestId };
    if (action === "add") vscode.postMessage({ ...reference, type: "notes.attachment.add", revision: ctx.draft().revision });
    else if (action === "preview") vscode.postMessage({ ...reference, type: "notes.attachment.preview", attachmentId: attachment.id });
    else if (action === "open") vscode.postMessage({ ...reference, type: "notes.attachment.open", attachmentId: attachment.id });
    else if (action === "download") vscode.postMessage({ ...reference, type: "notes.attachment.download", attachmentId: attachment.id });
    ctx.refresh();
  }
  ctx.attachButton.addEventListener("click", () => requestAttachment("add"));

  function uriName(uri) {
    const name = String(uri).split(/[?#]/)[0].split("/").filter(Boolean).at(-1) || uri;
    try { return decodeURIComponent(name); } catch { return name; }
  }
  function queueUploads(sources) {
    if (!ctx.draft() || !sources.length) return;
    for (const source of sources) {
      const upload = { key: crypto.randomUUID(), scope: ctx.draft().scope, source, status: "queued",
        name: source.file ? source.file.name || "image" : uriName(source.uri), size: source.file?.size };
      if (source.file && (source.image || /^image\/(png|jpeg|gif|webp|bmp|avif)$/.test(source.file.type))) upload.previewUrl = URL.createObjectURL(source.file);
      uploads.push(upload);
    }
    renderAttachments(); ctx.refresh();
    // The files just added are where the user looks next, even in a long list.
    ctx.list.lastElementChild?.scrollIntoView({ block: "nearest" });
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
    const reference = { scope: upload.scope, id: ctx.draft()?.id || "", requestId };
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
      renderAttachments(); ctx.refresh();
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
  ctx.editor.addEventListener("paste", event => {
    if (!ctx.draft() || !event.clipboardData || (event.target !== ctx.body && event.target !== ctx.title)) return;
    const sources = clipboardSources(event.clipboardData);
    if (!sources.length) return;
    event.preventDefault();
    queueUploads(sources);
  });
  const dropOverlay = document.createElement("div");
  dropOverlay.className = "notes-drop-overlay"; dropOverlay.hidden = true;
  dropOverlay.textContent = t("notes.attachment.drop");
  ctx.editor.append(dropOverlay);
  function acceptsDrop(event) {
    return Boolean(ctx.draft()) && !ctx.dragging() && browserAttachments.hasAttachmentData(event.dataTransfer);
  }
  for (const type of ["dragenter", "dragover"]) ctx.editor.addEventListener(type, event => {
    if (!acceptsDrop(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    dropOverlay.hidden = false;
  }, true);
  ctx.editor.addEventListener("dragleave", event => {
    if (!ctx.editor.contains(event.relatedTarget)) dropOverlay.hidden = true;
  }, true);
  ctx.editor.addEventListener("drop", event => {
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
        upload.status = "queued"; renderAttachments(); ctx.refresh(); pumpUploads();
        ctx.list.querySelector('[data-upload-key="' + upload.key + '"] .notes-attachment-main')?.focus();
      });
      tile.row.insertBefore(retry, tile.error);
    }
    const remove = tileButton("remove", t(failed ? "notes.attachment.dismiss" : "notes.attachment.cancel"), upload.name, REMOVE_ICON);
    remove.addEventListener("click", () => {
      dropUpload(upload); renderAttachments(); ctx.refresh();
      (ctx.list.querySelector(".notes-attachment-main:not(:disabled)") || ctx.attachButton).focus();
    });
    tile.row.insertBefore(remove, tile.error);
    return tile.row;
  }
  function removeAttachment(attachmentId) {
    if (!ctx.draft()) return;
    const index = (ctx.draft().attachments || []).findIndex(item => item.id === attachmentId);
    if (index < 0) return;
    ctx.draft().attachments = ctx.draft().attachments.filter(item => item.id !== attachmentId);
    previews.delete(attachmentId);
    ctx.changed(); renderAttachments(); ctx.refresh();
    const rows = ctx.list.querySelectorAll(".notes-attachment-main:not(:disabled)");
    (rows[Math.min(index, rows.length - 1)] || ctx.attachButton).focus();
    ctx.save();
  }
  function renderAttachments() {
    const owner = ctx.draft() ? ctx.draft().scope + ":" + ctx.draft().id : "";
    if (owner !== previewOwner) { previews.clear(); previewOwner = owner; }
    const focused = ctx.list.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = focused && [focused.closest("[data-attachment-id], [data-upload-key]")?.dataset, focused.dataset.attachmentAction];
    ctx.list.replaceChildren();
    for (const attachment of ctx.draft()?.attachments || []) ctx.list.append(savedAttachmentTile(attachment));
    if (ctx.draft()) for (const upload of uploads) if (upload.scope === ctx.draft().scope) ctx.list.append(uploadTile(upload));
    ctx.list.hidden = !ctx.list.childElementCount;
    if (focusKey?.[0]) {
      const row = [...ctx.list.children].find(item => item.dataset.attachmentId ? item.dataset.attachmentId === focusKey[0].attachmentId : item.dataset.uploadKey === focusKey[0].uploadKey);
      (row?.querySelector('[data-attachment-action="' + focusKey[1] + '"]') || row?.querySelector(".notes-attachment-main"))?.focus();
    }
  }
  function closePreview(restoreFocus = true) {
    if (!previewDialog) return;
    const { element, trigger, attachmentId } = previewDialog;
    previewDialog = null; element.remove();
    if (!restoreFocus) return;
    const target = trigger?.isConnected ? trigger : ctx.list.querySelector('[data-attachment-id="' + attachmentId + '"] .notes-attachment-main');
    (target || ctx.attachButton).focus();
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
    ctx.panel.append(element);
    previewDialog = { element, trigger, attachmentId: attachment.id };
    actions.querySelector('[data-preview-action="close"]').focus();
  }

  /** One `notes.attachment.result` reply. */
  function receive(message) {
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
          if (ctx.draft()?.scope === message.scope && !(ctx.draft().attachments || []).some(item => item.id === message.attachment.id)) {
            ctx.draft().attachments = [...(ctx.draft().attachments || []), message.attachment];
            ctx.changed();
            ctx.saveSoon();
          }
        }
        renderAttachments(); ctx.refresh();
        return;
      }
      if (ctx.draft()?.id !== message.id || ctx.draft()?.scope !== message.scope) {
        if (request.action === "add") ctx.refresh();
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
      ctx.refresh();
      if (message.error) {
        if (request.element instanceof HTMLElement && request.element.isConnected) request.element.textContent = message.error;
        ctx.status.textContent = t("notes.failed", message.error);
      }
      if (request.action === "add" && message.uris?.length) queueUploads(message.uris.map(uri => ({ uri })));
      return;
  }

  return {
    busy: attachmentBusy,
    uploadsBusy,
    pending: () => attachmentPending,
    request: requestAttachment,
    render: renderAttachments,
    reset: resetUploads,
    receive
  };
};
