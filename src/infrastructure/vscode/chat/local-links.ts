/** Parses file links from chat text into a path with an optional line and column. */
import { fileURLToPath } from "node:url";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { localize } from "../../../common/localization";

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
