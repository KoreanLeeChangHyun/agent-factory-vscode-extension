/** Attachment domain of the main chat: staging, persistence and conversion of composer attachments. */
import type { AttachmentReference } from "../../../common/types/attachment";
import type { ClientMessageOf, ManagedPanel, PostMessage } from "./panels/managed-panel";
import { canStageImage, decodeBrowserImage, hasImageSignature } from "../../../common/image-input";
import { describeLocalizedMessage, localize } from "../../../common/localization";
import { extname, resolve } from "node:path";
import { constants as fsConstants } from "node:fs";
import { open as openFile, realpath, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { saveConvertedImage } from "../attachments/converted-image-store";
import * as vscode from "vscode";
import { writeNewImageAttachment } from "../attachments/image-attachment-store";
import { LINK_ATTACHMENTS_PREFIX, type LinkAttachment } from "../../../modules/control-center";

/** Composer attachments: file pickers, pasted text, image staging, conversion and cleanup for one host. */
export class ChatAttachments {
  private linkWrites: Promise<void> = Promise.resolve();
  public constructor(private readonly context: vscode.ExtensionContext, private readonly post: PostMessage) {}

  public async handleMessage(managed: ManagedPanel, message: ClientMessageOf<"attachments.pick" | "attachments.addUris" | "attachments.createText" | "attachments.createImage" | "attachments.createFile" | "attachments.restore" | "attachment.convert" | "attachment.converted" | "attachment.revealConverted" | "attachment.conversionFailed" | "attachment.open" | "attachment.remove">): Promise<void> {
    switch (message.type) {
      case "attachments.pick":
        await this.mutateImages(managed, () => this.pickAttachments(managed));
        return;
      case "attachments.addUris":
        await this.mutateImages(managed, () => this.addUriAttachments(managed, message.uris, message.requestId));
        return;
      case "attachments.createText":
        await this.createTextAttachment(managed, message.text);
        return;
      case "attachments.createImage":
        await this.mutateImages(managed, () => this.createImageAttachment(managed, message));
        return;
      case "attachments.createFile":
        await this.mutateImages(managed, () => this.createFileAttachment(managed, message));
        return;
      case "attachments.restore":
        await this.mutateImages(managed, () => this.restoreImageAttachments(managed, message.attachments));
        return;
      case "attachment.convert":
        await this.convertImageAttachment(managed, message.id, message.name, message.requestId, message.mediaType);
        break;
      case "attachment.converted":
        await this.finishImageConversion(managed, message);
        break;
      case "attachment.revealConverted": {
        const path = managed.convertedImages?.get(message.id);
        if (path) await vscode.commands.executeCommand("revealInExplorer", vscode.Uri.file(path));
        break;
      }
      case "attachment.conversionFailed":
        if (managed.imageConversions?.delete(message.id)) {
          await this.post(managed.panel, { type: "attachment.conversionResult", id: message.id, error: localize("attachment.convert.failed") });
        }
        break;
      case "attachment.open":
        await this.openImageAttachment(managed, message.id);
        return;
      case "attachment.remove":
        await this.mutateImages(managed, () => this.removeImageAttachment(managed, message.id));
        return;
    }
  }

  public async mutateImages(managed: ManagedPanel, action: () => Promise<void>): Promise<void> {
    const operation = managed.imageMutation.then(action, action);
    managed.imageMutation = operation.then(() => undefined, () => undefined);
    await operation;
  }

  private async pickAttachments(managed: ManagedPanel): Promise<void> {
    const uris = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      // Windows/Linux cannot select files and folders together: that opens a folder picker.
      canSelectFolders: false,
      canSelectMany: true,
      title: localize("ui.attach.files.to.chat"),
      openLabel: localize("ui.attach.to.chat")
    });
    if (!uris?.length) {
      return;
    }

    await this.prepareAttachmentUris(managed, uris);
  }

  /** Stages managed copies (note attachments) under their display names, keeping the composer's image limits. */
  public async addNamedFiles(managed: ManagedPanel, files: readonly { readonly uri: vscode.Uri; readonly name: string }[]): Promise<void> {
    await this.mutateImages(managed, () => this.prepareAttachmentUris(managed, files.map(file => file.uri), files.map(file => file.name)));
  }

  private async addUriAttachments(managed: ManagedPanel, values: readonly string[], requestId?: string): Promise<void> {
    const uris: vscode.Uri[] = [];
    try {
      for (const value of values) {
        const uri = vscode.Uri.parse(value, true);
        if (uri.scheme !== "file" && uri.scheme !== "vscode-remote") throw new Error(localize("ui.unable.to.prepare.attachments.0", value));
        uris.push(uri);
      }
    } catch (error) {
      await this.post(managed.panel, { type: "host.notice", level: "error", text: localize("ui.unable.to.prepare.attachments.0", error instanceof Error ? error.message : String(error)) });
      if (requestId) await this.post(managed.panel, { type: "attachments.add", attachments: [], requestId });
      return;
    }
    try { await this.prepareAttachmentUris(managed, uris, undefined, requestId); }
    catch (error) {
      if (requestId) await this.post(managed.panel, { type: "attachments.add", attachments: [], requestId });
      await this.post(managed.panel, { type: "host.notice", level: "error", text: localize("ui.unable.to.prepare.attachments.0", error instanceof Error ? error.message : String(error)) });
    }
  }

  private async prepareAttachmentUris(managed: ManagedPanel, uris: readonly vscode.Uri[], names?: readonly string[], requestId?: string): Promise<void> {
    const panel = managed.panel;
    const attachments: AttachmentReference[] = [];
    const createdImageIds: string[] = [];
    let imageCount = managed.imageAttachments.size;
    let imageBytes = [...managed.imageAttachments.values()].reduce((total, size) => total + size, 0);
    let rejectedImages = 0;
    try {
      for (const [index, uri] of uris.entries()) {
        const name = names?.[index] ?? uri.path.split("/").filter(Boolean).at(-1);
        let kind: AttachmentReference["kind"] = "file";
        const mediaType = imageMediaType(uri.fsPath);
        try {
          const stat = await vscode.workspace.fs.stat(uri);
          if ((stat.type & vscode.FileType.Directory) !== 0) {
            kind = "folder";
          } else if (mediaType) {
            kind = "image";
          }
        } catch {
          // The runtime performs the authoritative path validation before use.
        }
        const id = randomUUID();
        if (kind === "image" && mediaType) {
          const content = await readSafeImage(uri.fsPath);
          if (!canStageImage(imageCount, imageBytes, content.byteLength)) {
            rejectedImages += 1;
            continue;
          }
          const attachment = await this.persistImage(panel, managed.state.panelId, id, name ?? "image", mediaType, content);
          attachments.push(attachment);
          createdImageIds.push(id);
          managed.imageAttachments.set(id, content.byteLength);
          imageCount += 1;
          imageBytes += content.byteLength;
          continue;
        }
        attachments.push({
          id,
          name: name ?? uri.toString(),
          kind,
          uri: uri.toString(),
          ...(mediaType ? { mediaType } : {})
        });
      }
    } catch (error) {
      await Promise.all(createdImageIds.map(id => this.removeImageAttachment(managed, id, false)));
      await this.post(panel, { type: "host.notice", level: "error", text: localize("ui.unable.to.prepare.attachments.0", error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error)) });
      if (requestId) await this.post(managed.panel, { type: "attachments.add", attachments: [], requestId });
      return;
    }
    if (attachments.length || requestId) await this.postAttachments(managed, attachments, requestId);
    if (rejectedImages) await this.post(panel, { type: "host.notice", level: "warning", text: localize("ui.excluded.0.images.due.to.attachment.limits.up.to.8.images.10.mib.each.20.mib.total", rejectedImages) });
  }

  private async createFileAttachment(managed: ManagedPanel, message: Extract<import("../../../protocol/messages").ClientMessage, { type: "attachments.createFile" }>): Promise<void> {
    try {
      const directory = vscode.Uri.joinPath(this.storageRoot(), "uploaded-files", managed.state.panelId, randomUUID());
      const uri = vscode.Uri.joinPath(directory, message.name);
      await vscode.workspace.fs.createDirectory(directory);
      await vscode.workspace.fs.writeFile(uri, Buffer.from(message.data, "base64"));
      await this.postAttachments(managed, [{
        id: message.id, name: message.name, kind: "file", uri: uri.toString(), size: message.size
      }]);
    } catch (error) {
      await this.post(managed.panel, { type: "attachment.rejected", id: message.id });
      await this.post(managed.panel, { type: "host.notice", level: "error", text: localize("ui.unable.to.prepare.attachments.0", error instanceof Error ? error.message : String(error)) });
    }
  }

  private async postAttachments(managed: ManagedPanel, attachments: readonly AttachmentReference[], requestId?: string): Promise<void> {
    // Pin host-observed selections, including external files, so reload cannot broaden or lose their scope.
    const key = LINK_ATTACHMENTS_PREFIX + managed.state.panelId;
    const selected: Record<string, LinkAttachment> = {};
    for (const attachment of attachments) {
      if (!attachment.uri) continue;
      const path = await realpath(vscode.Uri.parse(attachment.uri).fsPath).catch(() => undefined);
      if (!path) continue;
      const reference = { path, folder: attachment.kind === "folder" };
      selected[attachment.id] = reference;
      (managed.linkAttachments ??= new Map()).set(attachment.id, reference);
    }
    const write = this.linkWrites.then(async () => {
      await this.context.workspaceState?.update(key, { ...this.context.workspaceState.get<Record<string, LinkAttachment>>(key), ...selected });
    });
    this.linkWrites = write.catch(() => undefined);
    await write;
    await this.post(managed.panel, { type: "attachments.add", attachments, ...(requestId ? { requestId } : {}) });
  }

  private async createTextAttachment(managed: ManagedPanel, text: string): Promise<void> {
    try {
      const directory = vscode.Uri.joinPath(
        this.storageRoot(),
        "pasted-text",
        managed.state.panelId
      );
      const uri = vscode.Uri.joinPath(directory, `${randomUUID()}.txt`);
      const contents = Buffer.from(text, "utf8");
      await vscode.workspace.fs.createDirectory(directory);
      await vscode.workspace.fs.writeFile(uri, contents);
      await this.postAttachments(managed, [{
          id: randomUUID(),
          name: "Pasted text.txt",
          kind: "file",
          uri: uri.toString(),
          mediaType: "text/plain",
          size: contents.byteLength
        }]);
    } catch (error) {
      await this.post(managed.panel, {
        type: "host.notice",
        level: "error",
        text: localize("ui.unable.to.create.a.file.from.pasted.text.0", error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error))
      });
    }
  }

  private async createImageAttachment(
    managed: ManagedPanel,
    message: Extract<import("../../../protocol/messages").ClientMessage, { type: "attachments.createImage" }>
  ): Promise<void> {
    try {
      const content = decodeBrowserImage(message.data, message.size, message.mediaType);
      const stagedBytes = [...managed.imageAttachments.values()].reduce((total, size) => total + size, 0);
      if (!canStageImage(managed.imageAttachments.size, stagedBytes, content.byteLength)) throw new Error(localize("ui.image.attachment.limit.exceeded"));
      const attachment = await this.persistImage(managed.panel, managed.state.panelId, message.id, message.name, message.mediaType, content);
      managed.imageAttachments.set(message.id, content.byteLength);
      await this.postAttachments(managed, [attachment]);
    } catch (error) {
      await this.post(managed.panel, { type: "attachment.rejected", id: message.id });
      await this.post(managed.panel, { type: "host.notice", level: "error", text: localize("ui.unable.to.save.the.image.attachment.0", error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error)) });
    }
  }

  private async restoreImageAttachments(managed: ManagedPanel, references: readonly { readonly id: string; readonly name: string; readonly target: "composer" | "history" }[]): Promise<void> {
    const attachments: (AttachmentReference & { readonly target: "composer" | "history" })[] = [];
    for (const reference of references) {
      const uri = await this.imageAttachmentPath(managed.state.panelId, reference.id);
      if (!uri) {
        await this.post(managed.panel, { type: "attachment.rejected", id: reference.id });
        continue;
      }
      const mediaType = imageMediaType(uri.fsPath);
      if (!mediaType) continue;
      const info = await vscode.workspace.fs.stat(uri);
      attachments.push({ id: reference.id, name: reference.name, kind: "image", uri: uri.toString(), previewUri: managed.panel.webview.asWebviewUri(uri).toString(), mediaType, size: info.size, target: reference.target });
      if (reference.target === "composer") managed.imageAttachments.set(reference.id, info.size);
    }
    if (attachments.length) await this.post(managed.panel, { type: "attachments.restored", attachments });
  }

  private async persistImage(panel: vscode.WebviewPanel, panelId: string, id: string, name: string, mediaType: string, content: Buffer): Promise<AttachmentReference> {
    assertAttachmentScopeId(panelId, "panel");
    assertAttachmentScopeId(id, "attachment");
    if (content.byteLength < 1 || !hasImageSignature(content, mediaType)) throw new Error(localize("ui.the.image.is.unsupported.or.too.large"));
    const suffix = imageSuffix(mediaType);
    const directory = vscode.Uri.joinPath(this.storageRoot(), "chat-images", panelId, id.slice(0, 2));
    await vscode.workspace.fs.createDirectory(directory);
    const uri = vscode.Uri.joinPath(directory, `${id}${suffix}`);
    await writeNewImageAttachment(uri.fsPath, content);
    return { id, name, kind: "image", uri: uri.toString(), previewUri: panel.webview.asWebviewUri(uri).toString(), mediaType, size: content.byteLength };
  }

  /**
   * Profile-enabled desktop hosts can expose global storage as `vscode-userdata:`. Attachments
   * are handed to CLIs as local paths, so use the equivalent `file:` URI for the same folder.
   */
  public storageRoot(): vscode.Uri {
    const root = this.context.globalStorageUri;
    return root.scheme === "vscode-userdata" ? vscode.Uri.file(root.fsPath) : root;
  }

  public async imageAttachmentPath(panelId: string, id: string): Promise<vscode.Uri | undefined> {
    assertAttachmentScopeId(panelId, "panel");
    assertAttachmentScopeId(id, "attachment");
    const base = vscode.Uri.joinPath(this.storageRoot(), "chat-images", panelId, id.slice(0, 2));
    for (const suffix of [".png", ".jpg", ".gif", ".webp"]) {
      const uri = vscode.Uri.joinPath(base, `${id}${suffix}`);
      try {
        const file = await openFile(uri.fsPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
        try { if ((await file.stat()).isFile()) return uri; } finally { await file.close(); }
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
    return undefined;
  }

  private async convertImageAttachment(managed: ManagedPanel, id: string, name: string, requestId: string, mediaType: string): Promise<void> {
    try {
      const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!root) throw new Error(localize("attachment.convert.workspace"));
      const uri = await this.imageAttachmentPath(managed.state.panelId, id);
      if (!uri) throw new Error(localize("ui.the.original.image.no.longer.exists"));
      const sourceType = imageMediaType(uri.fsPath);
      if (!["image/png", "image/jpeg", "image/webp"].includes(mediaType)) throw new Error(localize("attachment.convert.failed"));
      const file = await openFile(uri.fsPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
      let content: Buffer;
      try { content = await file.readFile(); } finally { await file.close(); }
      if (!sourceType || !hasImageSignature(content, sourceType)) throw new Error(localize("attachment.convert.failed"));
      (managed.imageConversions ??= new Map()).set(requestId, { root, name, mediaType: mediaType });
      await this.post(managed.panel, { type: "attachment.encode", id: requestId, name,
        source: `data:${sourceType};base64,${content.toString("base64")}`, mediaType: mediaType });
    } catch (error) {
      await this.post(managed.panel, { type: "attachment.conversionResult", id: requestId, error: error instanceof Error ? error.message : String(error) });
    }
  }

  private async finishImageConversion(managed: ManagedPanel, message: Extract<import("../../../protocol/messages").ClientMessage, { type: "attachment.converted" }>): Promise<void> {
    const pending = managed.imageConversions?.get(message.id);
    if (!pending) return;
    managed.imageConversions!.delete(message.id);
    try {
      if (pending.mediaType !== message.mediaType) throw new Error(localize("attachment.convert.failed"));
      const path = await saveConvertedImage(pending.root, pending.name, pending.mediaType, message.data, message.size);
      (managed.convertedImages ??= new Map()).set(message.id, path);
      await this.post(managed.panel, { type: "attachment.conversionResult", id: message.id, path });
    } catch (error) {
      await this.post(managed.panel, { type: "attachment.conversionResult", id: message.id, error: error instanceof Error ? error.message : String(error) });
    }
  }

  private async openImageAttachment(managed: ManagedPanel, id: string): Promise<void> {
    const uri = await this.imageAttachmentPath(managed.state.panelId, id);
    if (!uri) {
      await this.post(managed.panel, { type: "host.notice", level: "warning", text: localize("ui.the.original.image.no.longer.exists") });
      return;
    }
    await vscode.commands.executeCommand("vscode.open", uri);
  }

  public async removeImageAttachment(managed: ManagedPanel, id: string, report = true): Promise<void> {
    try {
      const uri = await this.imageAttachmentPath(managed.state.panelId, id);
      if (uri) await unlink(uri.fsPath);
      managed.imageAttachments.delete(id);
    } catch (error) {
      if (report) await this.post(managed.panel, { type: "host.notice", level: "warning", text: localize("ui.unable.to.clean.up.temporary.image.files.0", error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error)) });
    }
  }
}

export function imageMediaType(path: string): string | undefined {
  return ({
    ".gif": "image/gif",
    ".jpeg": "image/jpeg",
    ".jpg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp"
  } as Readonly<Record<string, string>>)[extname(path).toLowerCase()];
}

export function imageSuffix(mediaType: string): string {
  const suffix = ({ "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp" } as Record<string, string>)[mediaType];
  if (!suffix) throw new Error(localize("ui.unsupported.image.format"));
  return suffix;
}

export async function readSafeImage(path: string): Promise<Buffer> {
  if (await realpath(path) !== resolve(path)) throw new Error(localize("ui.symbolic.link.images.cannot.be.attached"));
  const file = await openFile(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size < 1) throw new Error(localize("ui.image.size.is.outside.the.allowed.range"));
    const content = await file.readFile();
    const after = await file.stat();
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error(localize("ui.the.image.changed.while.being.read"));
    return content;
  } finally { await file.close(); }
}

export function assertAttachmentScopeId(value: string, label: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) throw new Error(localize("ui.0.image.scope.is.invalid", label));
}

export function uniqueUris(uris: readonly vscode.Uri[]): vscode.Uri[] {
  return [...new Map(uris.map((uri) => [uri.toString(), uri])).values()];
}
