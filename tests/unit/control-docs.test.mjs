import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { DocumentLibrary, frontMatter } = await importTypeScript("src/infrastructure/vscode/windows/document-library.ts");
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");

async function tree(root, files) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

test("the document library splits global skills from every project document and stays inside its sources", async t => {
  const base = await mkdtemp(join(tmpdir(), "af-docs-")); t.after(() => rm(base, { recursive: true, force: true }));
  const project = join(base, "project"), plugin = join(base, "plugin"), codex = join(base, "codex", "skills");
  await tree(project, {
    "docs/skills/design-a/SKILL.md": "---\nname: design-a\ndescription: \"설계 A\"\n---\n\n# 설계 A\n",
    "docs/skills/design-a/metadata.yaml": "document-type: specification\n",
    "docs/skills/design-a/references/detail.md": "# 상세\n",
    "docs/refined/analysis/topic/SKILL.md": "---\nname: topic\n---\n# Topic\n",
    "docs/refined/history/old/SKILL.md": "# Old\n",
    "docs/refined/history/old/assets/flow.sequence.json": "{\"diagram_type\":\"sequence\"}",
    "docs/lessons-learned/errors/one.md": "---\nname: 첫 교훈\n---\n본문\n",
    "docs/lessons-learned/judgment-differences/two.md": "---\ntitle: 둘째 교훈\n---\n# 본문\n",
    "docs/artifact/output/report.md": "# 보고\n",
    "docs/note.md": "# 메모\n",
    "secret.md": "outside docs but inside the project\n"
  });
  await tree(plugin, { "skills/agent/SKILL.md": "---\nname: agent\ndescription: Dispatch\n---\n# Agent\n", "skills/agent/references/modes.md": "# Modes\n" });
  await tree(join(base, "codex"), { "skills/.system/imagegen/SKILL.md": "---\nname: imagegen\n---\n# Image\n", "auth.json": "{\"token\":\"secret\"}" });
  await utimes(join(project, "docs/skills/design-a/SKILL.md"), new Date(3_000_000), new Date(3_000_000));
  await utimes(join(project, "docs/skills/design-a/references/detail.md"), new Date(4_000_000), new Date(4_000_000));
  await writeFile(join(base, "outside.md"), "outside every source\n");
  await symlink(join(base, "outside.md"), join(project, "docs", "escape.md"));
  const library = new DocumentLibrary(async () => plugin, () => [{ source: "codex", root: codex }, { source: "claude", root: join(base, "missing") }]);

  const listed = await library.list(project);
  assert.deepEqual(listed.map(group => [group.scope, group.source, group.id, group.base]), [
    ["global", "plugin", "plugin", "skills"], ["global", "codex", "codex", ""],
    ["project", "project", "docs/artifact", "docs/artifact"], ["project", "project", "docs/lessons-learned", "docs/lessons-learned"],
    ["project", "project", "docs/refined", "docs/refined"], ["project", "project", "docs/skills", "docs/skills"], ["project", "project", "docs", "docs"]
  ], "a missing skill folder adds no group; loose docs files come last");
  const groups = Object.fromEntries(listed.map(group => [group.id, group.entries]));
  assert.deepEqual(groups["docs/skills"], [{ source: "project", path: "docs/skills/design-a/SKILL.md", title: "design-a", description: "설계 A", files: ["docs/skills/design-a/references/detail.md"], modified: 4_000_000 }]);
  assert.deepEqual(groups.plugin.map(entry => [entry.source, entry.path, entry.files]), [["plugin", "skills/agent/SKILL.md", ["skills/agent/references/modes.md"]]]);
  assert.deepEqual(groups.codex.map(entry => [entry.path, entry.title]), [[".system/imagegen/SKILL.md", "imagegen"]], "OpenAI's .system skills are listed");
  assert.deepEqual(groups["docs/refined"].map(entry => [entry.path, entry.record ?? false]), [["docs/refined/analysis/topic/SKILL.md", false], ["docs/refined/history/old/SKILL.md", true]]);
  assert.deepEqual(groups["docs/lessons-learned"].map(entry => [entry.title, entry.record]), [["첫 교훈", true], ["둘째 교훈", true]], "a lesson's title is its name, title or first heading");
  assert.deepEqual(groups["docs/artifact"].map(entry => entry.title), ["보고"]);
  assert.deepEqual(groups.docs.map(entry => entry.path), ["docs/note.md"], "the symlink out of the project is not listed");
  assert.deepEqual(await library.watched(project), [{ base: project, pattern: "docs/**" }, { base: plugin, pattern: "skills/**" },
    { base: codex, pattern: "**" }, { base: join(base, "missing"), pattern: "**" }]);

  const read = await library.read(project, "project", "docs/skills/design-a/SKILL.md");
  assert.match(read.text, /# 설계 A/);
  assert.equal(read.metadata, "document-type: specification\n", "a package's metadata.yaml comes with its SKILL.md");
  assert.equal((await library.read(project, "plugin", "skills/agent/references/modes.md")).metadata, undefined);
  assert.match((await library.read(project, "codex", ".system/imagegen/SKILL.md")).text, /# Image/);
  assert.equal(await library.diagram(project, "project", "docs/refined/history/old/assets/flow.sequence.json"), "{\"diagram_type\":\"sequence\"}");

  for (const path of ["../outside.md", "docs/escape.md", "/etc/hosts.md", "docs/skills/design-a/SKILL.txt"]) {
    await assert.rejects(library.read(project, "project", path), undefined, path);
  }
  await assert.rejects(library.read(project, "codex", "../auth.json"), /outside/, "a global source is confined to its skills folder");
  await assert.rejects(library.read(project, "claude", "a/SKILL.md"), undefined, "a missing skill folder is unreadable");
  await assert.rejects(library.diagram(project, "project", "docs/skills/design-a/SKILL.md"), /Archify/);
  await assert.rejects(new DocumentLibrary(async () => undefined, () => []).read(project, "plugin", "skills/agent/SKILL.md"), /plugin location/);
  assert.deepEqual((await new DocumentLibrary(async () => undefined, () => []).list(project)).filter(group => group.scope === "global"), [], "no global group without a located plugin or skills");
});

test("front matter yields only name, title, description and the body", () => {
  const head = frontMatter("---\nname: 'quoted'\ntitle: 제목\ndescription: one line\nother: x\n---\n# Body\n");
  assert.equal(head.name, "quoted"); assert.equal(head.title, "제목"); assert.equal(head.description, "one line"); assert.equal(head.body, "# Body\n");
  assert.deepEqual(frontMatter("# No front matter\n"), { body: "# No front matter\n" });
  const folded = frontMatter("---\nname: x\ndescription: >-\n  first line\n  second line\nother: y\n---\nbody");
  assert.equal(folded.description, "first line second line", "a folded block description is joined");
});

test("document messages carry a source-relative path only", () => {
  assert.deepEqual(parseClientMessage({ type: "docs.read.request", requestId: 3, source: "project", path: "docs/skills/a/SKILL.md" }),
    { type: "docs.read.request", requestId: 3, source: "project", path: "docs/skills/a/SKILL.md" });
  assert.deepEqual(parseClientMessage({ type: "docs.open", source: "plugin", path: "skills/agent/SKILL.md" }), { type: "docs.open", source: "plugin", path: "skills/agent/SKILL.md" });
  assert.deepEqual(parseClientMessage({ type: "docs.list.request", requestId: 1 }), { type: "docs.list.request", requestId: 1 });
  assert.deepEqual(parseClientMessage({ type: "docs.read.request", requestId: 2, source: "codex", path: ".system/imagegen/SKILL.md" }),
    { type: "docs.read.request", requestId: 2, source: "codex", path: ".system/imagegen/SKILL.md" });
  assert.deepEqual(parseClientMessage({ type: "control.view.open", view: "docs" }), { type: "control.view.open", view: "docs" });
  for (const bad of [{ source: "home", path: "a.md" }, { source: "project", path: "/etc/a.md" }, { source: "project", path: "C:/a.md" },
    { source: "project", path: "a\\b.md" }, { source: "project", path: "" }, { source: "project", path: "a\0.md" }]) {
    assert.equal(parseClientMessage({ type: "docs.read.request", requestId: 1, ...bad }), undefined, JSON.stringify(bad));
  }
  assert.equal(parseClientMessage({ type: "docs.diagram.request", source: "project", path: "a.sequence.json" }), undefined, "requests need an ID");
});
