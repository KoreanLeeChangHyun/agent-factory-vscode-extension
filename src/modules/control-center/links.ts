/**
 * Links in chat text (refactoring unit E10, the chat manager's "링크" section): which local paths a link may open, its
 * line and column, and the `link.open` request. Web and mail links go to the browser, archives are saved as copies, and
 * other files open in the editor. The chat manager hands this part the editor's open and save actions (`LinkPort`).
 */
import { fileURLToPath } from "node:url";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { describeLocalizedMessage, localize } from "../../common/localization";

/** External attachments are canonical paths captured by the host's file picker/drop handler. */
export interface LinkAttachment { readonly path: string; readonly folder: boolean }
export const LINK_ATTACHMENTS_PREFIX = "agentFactory.chat.linkAttachments.";

export async function resolveLocalLinkPath(path: string, roots: readonly string[], attachments: readonly LinkAttachment[] = []): Promise<string> {
  const target = await realpath(isAbsolute(path) ? path : resolve(roots[0] ?? ".", path));
  const within = (root: string) => {
    const child = relative(root, target);
    return child === "" || (child !== ".." && !child.startsWith(`..${sep}`) && !isAbsolute(child));
  };
  const allowedRoots = await Promise.all(roots.map(root => realpath(root).catch(() => undefined)));
  if (!allowedRoots.some(root => root !== undefined && within(root)) &&
      !attachments.some(item => item.folder ? within(item.path) : item.path === target)) throw new Error(localize("link.outside"));
  if (!(await stat(target)).isFile()) throw new Error(localize("link.notFile"));
  return target;
}

export function parseLocalLink(href: string): { path: string; line?: number; column?: number } {
  let path = href;
  let fragment = "";
  if (/^file:\/\//i.test(href)) {
    const url = new URL(href);
    fragment = url.hash.slice(1);
    url.hash = "";
    url.search = "";
    path = fileURLToPath(url);
  } else {
    const hashIndex = path.indexOf("#");
    if (hashIndex >= 0) {
      fragment = path.slice(hashIndex + 1);
      path = path.slice(0, hashIndex);
    }
    path = decodeURIComponent(path);
  }

  const fragmentLocation = fragment.match(/^L(\d+)(?:C(\d+))?$/i);
  if (fragmentLocation) {
    return { path, line: Number(fragmentLocation[1]), ...(fragmentLocation[2] ? { column: Number(fragmentLocation[2]) } : {}) };
  }
  const suffixLocation = path.match(/^(.*?):(\d+)(?::(\d+))?$/);
  if (suffixLocation) {
    return {
      path: suffixLocation[1]!,
      line: Number(suffixLocation[2]),
      ...(suffixLocation[3] ? { column: Number(suffixLocation[3]) } : {})
    };
  }
  return { path };
}

/** The link request this part answers (a protocol ClientMessage member). */
export interface LinkOpenRequest { readonly type: "link.open"; readonly href: string }

/** One chat as far as its links need it (the chat manager's panel). */
export interface LinkPanel {
  readonly state: { readonly panelId: string; readonly projectRoot?: string };
  readonly worktree?: { readonly workingDirectory: string };
  readonly linkAttachments?: ReadonlyMap<string, LinkAttachment>;
}

export interface LinkPort<P extends LinkPanel> {
  openExternal(href: string): PromiseLike<unknown>;
  /** The editor's workspace folders. */
  workspaceFolders(): readonly string[];
  /** The chat's stored attachment folders (images, uploads, pasted text). */
  attachmentFolders(panelId: string): readonly string[];
  /** Attachments the chat recorded in the workspace memory. */
  storedAttachments(panelId: string): Readonly<Record<string, LinkAttachment>> | undefined;
  /** Asks where to save a copy of the file and copies it; nothing when the Human cancels or picks the same file. */
  saveCopy(path: string): Promise<void>;
  /** Opens the file in the editor VS Code selects (or the text editor at a line and column). */
  open(path: string, at?: { readonly line: number; readonly column?: number }): Promise<void>;
  notice(panel: P, text: string): Promise<unknown>;
}

export class LinkHost<P extends LinkPanel> {
  public constructor(private readonly port: LinkPort<P>) {}

  public handles(message: { readonly type: string }): message is LinkOpenRequest {
    return message.type === "link.open";
  }

  public async handle(panel: P, message: LinkOpenRequest): Promise<void> {
    const href = message.href;
    try {
      if (/^(?:https?:\/\/|mailto:)/i.test(href)) {
        await this.port.openExternal(href);
        return;
      }
      const target = parseLocalLink(href);
      const folders = this.port.workspaceFolders();
      const workspaceRoot = panel.worktree?.workingDirectory ?? panel.state?.projectRoot ?? folders[0];
      const panelId = panel.state?.panelId;
      const roots = [...new Set([...(workspaceRoot ? [workspaceRoot] : []), ...folders, ...(panelId ? this.port.attachmentFolders(panelId) : [])])];
      const stored = panelId ? this.port.storedAttachments(panelId) : undefined;
      const filePath = await resolveLocalLinkPath(target.path, roots, [...Object.values(stored ?? {}), ...panel.linkAttachments?.values() ?? []]);
      // Archives are downloadable artifacts, not text documents or editor previews.
      if (/\.(?:zip|7z|rar|tar|tgz|gz|bz2|xz)$/i.test(filePath)) {
        await this.port.saveCopy(filePath);
        return;
      }
      // Let VS Code select the file's editor (including the remote image viewer); line links need a text editor.
      await this.port.open(filePath, target.line === undefined ? undefined : { line: target.line, ...(target.column !== undefined ? { column: target.column } : {}) });
    } catch (error) {
      await this.port.notice(panel, localize("ui.unable.to.open.the.link.0", error instanceof Error ? describeLocalizedMessage(error.message) ?? error.message : String(error)));
    }
  }
}
