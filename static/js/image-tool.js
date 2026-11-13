/* Settings image tool: pick an image, change its size and format in the webview, and save a new file in docs/output/.
   The original is only read; the host writes the result as a new file and never overwrites one. */
(function () {
  "use strict";
  const FORMATS = [["image/png", "PNG", ".png"], ["image/jpeg", "JPG", ".jpg"], ["image/webp", "WebP", ".webp"]];
  const ACCEPT = ["image/png", "image/jpeg", "image/webp", "image/gif"];
  const MAX_SIDE = 16384;
  globalThis.AgentFactoryImageTool = function ({ container, vscode, t }) {
    const node = (tag, text, className) => { const el = document.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; };
    const field = (label, control) => { const wrap = node("label", "", "image-tool-field"); wrap.append(node("span", label), control); return wrap; };
    let source, requestId = 0, pending, savedId;

    const heading = node("h2", t("imageTool.title"), "image-tool-heading"); heading.id = "image-tool-title";
    const input = node("input"); input.type = "file"; input.accept = ACCEPT.join(","); input.hidden = true;
    const pick = node("button", t("imageTool.pick"), "maestro-button image-tool-pick"); pick.type = "button";
    const thumb = node("img", "", "image-tool-preview"); thumb.alt = ""; thumb.hidden = true;
    const name = node("p", t("imageTool.empty"), "image-tool-name");
    const facts = node("p", "", "image-tool-facts");
    const fileInfo = node("div", "", "image-tool-file"); fileInfo.append(name, facts);
    const source_ = node("div", "", "image-tool-source"); source_.append(thumb, fileInfo, pick, input);

    const width = node("input"); width.type = "number"; width.min = "1"; width.max = String(MAX_SIDE); width.className = "image-tool-number";
    const height = node("input"); height.type = "number"; height.min = "1"; height.max = String(MAX_SIDE); height.className = "image-tool-number";
    const keep = node("input"); keep.type = "checkbox"; keep.checked = true;
    const keepLabel = node("label", "", "image-tool-keep"); keepLabel.append(keep, node("span", t("imageTool.keepRatio")));
    const format = node("select", "", "image-tool-format");
    for (const [mediaType, label] of FORMATS) { const option = node("option", label); option.value = mediaType; format.append(option); }
    const controls = node("div", "", "image-tool-controls");
    controls.append(field(t("imageTool.width"), width), field(t("imageTool.height"), height), keepLabel, field(t("imageTool.format"), format));

    const note = node("p", t("attachment.convert.loss.short"), "image-tool-note");
    const location = node("p", "", "image-tool-location");
    location.append(node("span", t("attachment.convert.destination")), node("code", "docs/output/"), node("span", t("attachment.convert.preserved")));
    const save = node("button", t("imageTool.save"), "maestro-button image-tool-save"); save.type = "button";
    const reveal = node("button", t("attachment.convert.reveal"), "maestro-button image-tool-reveal"); reveal.type = "button"; reveal.hidden = true;
    const status = node("p", "", "image-tool-status"); status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    const actions = node("div", "", "image-tool-actions"); actions.append(save, reveal, status);
    const editor = node("div", "", "image-tool-editor"); editor.append(controls, note, location, actions);
    container.replaceChildren(heading, source_, editor);

    const sideValue = input_ => { const value = Number(input_.value); return Number.isInteger(value) && value >= 1 && value <= MAX_SIDE ? value : 0; };
    const extensionOf = mediaType => FORMATS.find(([type]) => type === mediaType)?.[2] ?? ".png";
    const formatLabel = mediaType => FORMATS.find(([type]) => type === mediaType)?.[1] ?? "GIF";
    const bytes = size => size >= 1048576 ? (size / 1048576).toFixed(1) + " MB" : size >= 1024 ? Math.round(size / 1024) + " KB" : size + " B";
    const setStatus = (text, error = false) => { status.textContent = text; status.dataset.error = String(error); };

    function update() {
      const ready = Boolean(source) && pending === undefined;
      for (const control of [width, height, keep, format]) control.disabled = !ready;
      const w = sideValue(width), h = sideValue(height);
      const changed = source && (w !== source.width || h !== source.height || format.value !== source.mediaType);
      save.disabled = !ready || !w || !h || !changed;
      editor.dataset.empty = String(!source);
    }

    function load(file) {
      if (!file) return;
      if (!ACCEPT.includes(file.type)) { setStatus(t("imageTool.unsupported"), true); return; }
      const url = URL.createObjectURL(file), image = new Image();
      image.onload = () => {
        if (source) URL.revokeObjectURL(source.url);
        source = { file, url, image, width: image.naturalWidth, height: image.naturalHeight, mediaType: file.type };
        thumb.src = url; thumb.hidden = false;
        name.textContent = file.name; name.title = file.name;
        facts.textContent = image.naturalWidth + " × " + image.naturalHeight + " px · " + formatLabel(file.type) + " · " + bytes(file.size);
        width.value = String(image.naturalWidth); height.value = String(image.naturalHeight);
        // GIF cannot be written; a still PNG is the closest lossless result.
        format.value = file.type === "image/gif" ? "image/png" : file.type;
        reveal.hidden = true; savedId = undefined; setStatus("");
        update();
      };
      image.onerror = () => { URL.revokeObjectURL(url); setStatus(t("imageTool.unreadable"), true); };
      image.src = url;
    }

    pick.addEventListener("click", () => input.click());
    input.addEventListener("change", () => { load(input.files?.[0]); input.value = ""; });
    container.addEventListener("dragover", event => { if (event.dataTransfer?.types.includes("Files")) { event.preventDefault(); container.dataset.drop = "true"; } });
    container.addEventListener("dragleave", event => { if (!container.contains(event.relatedTarget)) delete container.dataset.drop; });
    container.addEventListener("drop", event => { if (!event.dataTransfer?.files.length) return; event.preventDefault(); delete container.dataset.drop; load(event.dataTransfer.files[0]); });
    width.addEventListener("input", () => {
      const w = sideValue(width);
      if (keep.checked && source && w) height.value = String(Math.max(1, Math.round(w * source.height / source.width)));
      update();
    });
    height.addEventListener("input", () => {
      const h = sideValue(height);
      if (keep.checked && source && h) width.value = String(Math.max(1, Math.round(h * source.width / source.height)));
      update();
    });
    keep.addEventListener("change", () => { if (keep.checked) width.dispatchEvent(new Event("input")); else update(); });
    format.addEventListener("change", update);
    reveal.addEventListener("click", () => { if (savedId) vscode.postMessage({ type: "image.tool.reveal", id: savedId }); });

    save.addEventListener("click", async () => {
      const w = sideValue(width), h = sideValue(height), mediaType = format.value;
      if (!source || !w || !h || pending !== undefined) return;
      pending = "image-tool-" + Date.now().toString(36) + "-" + (++requestId);
      reveal.hidden = true; setStatus(t("attachment.convert.busy")); update();
      const canvas = document.createElement("canvas");
      try {
        canvas.width = w; canvas.height = h;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("canvas");
        if (mediaType === "image/jpeg") { context.fillStyle = "#ffffff"; context.fillRect(0, 0, w, h); }
        context.imageSmoothingQuality = "high";
        context.drawImage(source.image, 0, 0, w, h);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, mediaType, 0.92));
        if (!blob || blob.type !== mediaType) throw new Error("encoder");
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(",") + 1));
          reader.onerror = reject; reader.onabort = reject;
          reader.readAsDataURL(blob);
        });
        const stem = source.file.name.replace(/\.[^.]*$/, "") || "image";
        const resized = w !== source.width || h !== source.height;
        vscode.postMessage({ type: "image.tool.save", id: pending, name: (resized ? stem + "-" + w + "x" + h : stem) + extensionOf(mediaType), mediaType, size: blob.size, data });
      } catch {
        pending = undefined; setStatus(t("attachment.convert.failed"), true); update();
      } finally { canvas.width = 0; canvas.height = 0; }
    });

    update();
    return {
      receive(message) {
        if (message.type !== "image.tool.saved" || message.id !== pending) return false;
        pending = undefined;
        if (message.path && !message.error) {
          savedId = message.id; reveal.hidden = false;
          setStatus(t("imageTool.saved", message.path.split(/[\\/]/).pop()));
        } else setStatus(message.error || t("attachment.convert.failed"), true);
        update();
        return true;
      }
    };
  };
})();
