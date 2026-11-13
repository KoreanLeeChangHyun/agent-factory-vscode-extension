import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";

/** Where a document lives: the project checkout, the bound Agent Factory plugin, or an agent CLI's installed skills. */
export const DOCUMENT_SOURCES = ["project", "plugin", "codex", "claude", "antigravity", "agents"] as const;
export type DocumentSource = typeof DOCUMENT_SOURCES[number];
/** A global skill folder; its root is the skills folder itself, so nothing else in the CLI's home is readable. */
export interface SkillRoot { readonly source: Exclude<DocumentSource, "project" | "plugin">; readonly root: string }
/** Skills installed for every project: Codex (with OpenAI's .system skills), Claude, Antigravity and shared agent skills. */
export function installedSkillRoots(home = homedir(), env: NodeJS.ProcessEnv = process.env): readonly SkillRoot[] {
  return [
    { source: "codex", root: join(env.CODEX_HOME || join(home, ".codex"), "skills") },
    { source: "claude", root: join(env.CLAUDE_CONFIG_DIR || join(home, ".claude"), "skills") },
    { source: "antigravity", root: join(home, ".gemini", "antigravity-cli", "builtin", "skills") },
    { source: "agents", root: join(home, ".agents", "skills") }
  ];
}
/** One Document package, standalone Markdown file, or artifact of any file type. */
export interface DocumentEntry {
  readonly source: DocumentSource;
  /** Path below the source root with "/" separators, e.g. "docs/skills/design-main-chat/SKILL.md". */
  readonly path: string;
  readonly title: string;
  readonly description?: string;
  /** The package's other Markdown files, relative to the source root. */
  readonly files: readonly string[];
  /** The latest modification time (epoch ms) of the entry's Markdown files. */
  readonly modified?: number;
  /** A record (a lesson or a history document): listed newest first with its date, outside the recent documents. */
  readonly record?: true;
}
/**
 * One root folder of the viewer. Global groups are one per skill source; project groups are the top-level folders of
 * docs/ (loose files under docs/ form the "docs" group).
 */
export interface DocumentGroup {
  readonly id: string;
  readonly scope: "global" | "project";
  readonly source: DocumentSource;
  /** The group's folder below its source root; the viewer shows entry paths as a folder tree under it. */
  readonly base: string;
  readonly entries: readonly DocumentEntry[];
}
export interface DocumentText {
  readonly source: DocumentSource;
  readonly path: string;
  readonly text: string;
  /** A package's metadata.yaml beside its SKILL.md, shown with the front matter as the document's metadata. */
  readonly metadata?: string;
  /** A linked image as a data URI; the text is then empty. */
  readonly image?: string;
}

const READABLE = /\.(?:md|markdown|ya?ml|json|csv)$/i;
/** Images a Document links from docs/artifact/; the viewer shows them where they are linked. */
const IMAGES: Readonly<Record<string, string>> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };
const ARCHIFY = /\.(?:archify|architecture|sequence|erd)\.json$/i;
const SKIPPED = new Set([".git", "node_modules", "out", "dist", ".vscode-test"]);
const posix = (path: string) => path.split(sep).join("/");

/** YAML front matter's `name`, `title` and `description`, single-line or a folded/literal block; nothing else is interpreted. */
export function frontMatter(text: string): { name?: string; title?: string; description?: string; body: string; header?: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return { body: text };
  const field = (key: string) => {
    const found = new RegExp(`^${key}:[ \\t]*(.*)$`, "m").exec(match[1]!);
    const line = found?.[1]?.trim();
    // "key: >-" or "key: |" continues on the following indented lines.
    if (found && /^[>|][+-]?$/.test(line ?? "")) {
      const rest = match[1]!.slice(found.index + found[0].length).split(/\r?\n/).slice(1);
      const block: string[] = [];
      for (const next of rest) { if (next.trim() && !/^[ \t]/.test(next)) break; block.push(next.trim()); }
      const text = (line!.startsWith(">") ? block.join(" ") : block.join("\n")).replace(/\s+/g, " ").trim();
      return text || undefined;
    }
    return line ? line.replace(/^(["'])(.*)\1$/, "$2") : undefined;
  };
  return { name: field("name"), title: field("title"), description: field("description"), body: text.slice(match[0].length), header: match[1] };
}

/** A standalone file's title: its front-matter name or title, else its first heading, else its file name. */
function titleOf(text: string, fallback: string): string {
  const head = frontMatter(text);
  if (head.name || head.title) return head.name || head.title!;
  const heading = /^#{1,6}[ \t]+(.+)$/m.exec(head.body)?.[1];
  if (!heading) return fallback;
  let end = heading.length;
  while (end > 1 && " \t#".includes(heading[end - 1]!)) end--;
  return heading.slice(0, end).trim() || fallback;
}

/**
 * Lists Documents and artifacts read-only. Every read resolves real paths and stays inside its source root,
 * so a link or symlink never reaches a file outside the project or plugin.
 */
export class DocumentLibrary {
  constructor(private readonly pluginRoot: () => Promise<string | undefined>, private readonly skillRoots: () => readonly SkillRoot[] = () => installedSkillRoots()) {}

  private async root(projectRoot: string, source: DocumentSource): Promise<string> {
    const root = source === "project" ? projectRoot : source === "plugin" ? await this.pluginRoot() : this.skillRoots().find(item => item.source === source)?.root;
    if (!root) throw new Error(source === "plugin" ? "The Agent Factory plugin location is unavailable." : `The ${source} skills location is unavailable.`);
    return realpath(root);
  }

  /** The absolute file for a source-relative path, after confinement; rejects traversal and escaping symlinks. */
  async resolve(projectRoot: string, source: DocumentSource, path: string): Promise<string> {
    const artifact = source === "project" && path.startsWith("docs/artifact/");
    if (!path || isAbsolute(path) || path.includes("\0") || (!READABLE.test(path) && !artifact)) throw new Error(`Unsupported document path: ${path}`);
    const root = await this.root(projectRoot, source);
    const target = await realpath(join(root, ...path.split("/")));
    const inside = relative(root, target);
    if (!inside || inside.startsWith("..") || isAbsolute(inside)) throw new Error(`The document is outside its source: ${path}`);
    if (!READABLE.test(path)) {
      const artifacts = await realpath(join(root, "docs", "artifact"));
      const within = relative(artifacts, target);
      if (!within || within.startsWith("..") || isAbsolute(within)) throw new Error(`The artifact is outside its source: ${path}`);
    }
    if (!(await stat(target)).isFile()) throw new Error(`Unsupported document file: ${path}`);
    return target;
  }

  /** Folders whose changes can alter the list or an open document, as base folder and glob below it. */
  async watched(projectRoot: string): Promise<readonly { readonly base: string; readonly pattern: string }[]> {
    const plugin = await this.pluginRoot().catch(() => undefined);
    return [{ base: projectRoot, pattern: "docs/**" }, ...(plugin ? [{ base: plugin, pattern: "skills/**" }] : []),
      ...this.skillRoots().map(item => ({ base: item.root, pattern: "**" }))];
  }

  async list(projectRoot: string): Promise<readonly DocumentGroup[]> {
    const groups: DocumentGroup[] = [];
    const plugin = await this.pluginRoot().then(root => root ? realpath(root) : undefined, () => undefined);
    if (plugin) groups.push({ id: "plugin", scope: "global", source: "plugin", base: "skills", entries: await this.packages(plugin, "plugin", join(plugin, "skills")) });
    for (const { source, root } of this.skillRoots()) {
      const real = await realpath(root).catch(() => undefined);
      const entries = real ? await this.packages(real, source, real) : [];
      if (entries.length) groups.push({ id: source, scope: "global", source, base: "", entries });
    }
    return [...groups, ...await this.project(await realpath(projectRoot))];
  }

  /**
   * Markdown under docs/ and every file under docs/artifact/, one group per top-level folder.
   * Artifacts are standalone entries; other files inside a folder holding SKILL.md belong to that package.
   */
  private async project(root: string): Promise<DocumentGroup[]> {
    const docs = join(root, "docs");
    const byGroup = new Map<string, DocumentEntry[]>();
    const packages = new Map<string, { skill: string; files: string[] }>();
    const loose: string[] = [];
    for (const file of await documentFiles(docs, join(docs, "artifact"))) {
      const path = posix(relative(root, file));
      if (path.startsWith("docs/artifact/")) { loose.push(file); continue; }
      const parts = path.split("/");
      // The nearest folder with SKILL.md owns the file; lessons and loose notes have none.
      let owner: string | undefined;
      for (let depth = parts.length - 1; depth > 1 && !owner; depth--) {
        const dir = parts.slice(0, depth).join("/");
        if (packages.has(dir) || await stat(join(root, dir, "SKILL.md")).then(info => info.isFile(), () => false)) owner = dir;
      }
      if (!owner) { loose.push(file); continue; }
      const item = packages.get(owner) ?? { skill: join(root, owner, "SKILL.md"), files: [] };
      packages.set(owner, item);
      if (file !== item.skill) item.files.push(file);
    }
    const add = (entry: DocumentEntry) => {
      const parts = entry.path.split("/");
      const id = parts.length > 2 ? parts.slice(0, 2).join("/") : "docs";
      byGroup.set(id, [...byGroup.get(id) ?? [], entry]);
    };
    for (const [dir, item] of packages) {
      const head = frontMatter(await readFile(item.skill, "utf8").catch(() => ""));
      const path = posix(relative(root, item.skill));
      add({ source: "project", path, title: head.name || dir.split("/").pop()!, ...(head.description ? { description: head.description } : {}),
        files: item.files.map(file => posix(relative(root, file))), ...await modified([item.skill, ...item.files]), ...record(path) });
    }
    for (const file of loose) {
      // Artifact binaries and other formats are listed by name without reading their contents.
      const text = /\.(?:md|markdown)$/i.test(file) ? await readFile(file, "utf8").catch(() => "") : "";
      const path = posix(relative(root, file));
      add({ source: "project", path, title: titleOf(text, path.split("/").pop()!.replace(/\.(?:md|markdown)$/i, "")), files: [], ...await modified([file]), ...record(path) });
    }
    return [...byGroup].sort(([a], [b]) => a === "docs" ? 1 : b === "docs" ? -1 : a.localeCompare(b))
      .map(([id, entries]) => ({ id, scope: "project" as const, source: "project" as const, base: id,
        entries: entries.sort((a, b) => a.path.localeCompare(b.path)) }));
  }

  async read(projectRoot: string, source: DocumentSource, path: string): Promise<DocumentText> {
    const mime = IMAGES[/\.([a-z]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ""];
    if (mime) return { source, path, text: "", image: `data:${mime};base64,` + (await readFile(await this.resolve(projectRoot, source, path))).toString("base64") };
    if (!READABLE.test(path)) throw new Error(`Unsupported document text: ${path}`);
    const file = await this.resolve(projectRoot, source, path);
    const text = await readFile(file, "utf8");
    const metadata = /(?:^|\/)SKILL\.md$/.test(path)
      ? await this.resolve(projectRoot, source, path.replace(/SKILL\.md$/, "metadata.yaml")).then(meta => readFile(meta, "utf8"), () => undefined)
      : undefined;
    return { source, path, text, ...(metadata !== undefined ? { metadata } : {}) };
  }

  /** The raw JSON of an Archify diagram linked from a document. */
  async diagram(projectRoot: string, source: DocumentSource, path: string): Promise<string> {
    if (!ARCHIFY.test(path)) throw new Error("Archify/ERD file names end in .archify.json, .architecture.json, .sequence.json or .erd.json.");
    return readFile(await this.resolve(projectRoot, source, path), "utf8");
  }

  /** Folders holding SKILL.md, each with its other Markdown files; a package's subfolders are not searched for packages. */
  private async packages(root: string, source: DocumentSource, base: string): Promise<DocumentEntry[]> {
    const entries: DocumentEntry[] = [];
    const visit = async (directory: string): Promise<void> => {
      const children = await readdir(directory, { withFileTypes: true }).catch(() => []);
      if (children.some(child => child.isFile() && child.name === "SKILL.md")) {
        const skill = join(directory, "SKILL.md");
        const head = frontMatter(await readFile(skill, "utf8"));
        const name = posix(relative(root, directory));
        const files = (await documentFiles(directory)).filter(file => file !== skill);
        entries.push({ source, path: posix(relative(root, skill)), title: head.name || name.split("/").pop() || name,
          ...(head.description ? { description: head.description } : {}),
          files: files.map(file => posix(relative(root, file))), ...await modified([skill, ...files]) });
        return;
      }
      for (const child of children) if (child.isDirectory() && !SKIPPED.has(child.name)) await visit(join(directory, child.name));
    };
    await visit(base);
    return entries.sort((a, b) => a.path.localeCompare(b.path));
  }
}

/** Lessons and history documents are records rather than current documents. */
const record = (path: string): { record?: true } => /^docs\/(?:lessons-learned|refined\/history)\//.test(path) ? { record: true } : {};

/** The latest modification time among files; unreadable files are skipped. */
async function modified(files: readonly string[]): Promise<{ modified?: number }> {
  const times = await Promise.all(files.map(file => stat(file).then(info => info.mtimeMs, () => 0)));
  const latest = Math.max(0, ...times);
  return latest ? { modified: Math.round(latest) } : {};
}

/** Markdown files, plus every artifact format when requested, without following symlinks. */
async function documentFiles(directory: string, artifactRoot?: string): Promise<string[]> {
  const found: string[] = [];
  const artifacts = artifactRoot !== undefined && (directory === artifactRoot || directory.startsWith(artifactRoot + sep));
  const children = await readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const child of children) {
    const path = join(directory, child.name);
    if (child.isDirectory() && (artifacts || !SKIPPED.has(child.name))) found.push(...await documentFiles(path, artifactRoot));
    else if (child.isFile() && (artifacts || /\.(?:md|markdown)$/i.test(child.name))) found.push(path);
  }
  return found.sort();
}
