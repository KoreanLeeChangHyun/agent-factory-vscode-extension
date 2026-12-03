import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { importTypeScript, createTypeScriptBuilder } from "../support/import-typescript.mjs";

const { DocumentLibrary, frontMatter } = await importTypeScript("src/infrastructure/vscode/windows/document-library.ts");
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");

test("the document tab lists audit records and reads reports from their exact runtime identity", async () => {
  const require = createRequire(import.meta.url), module = { exports: {} };
  const bundle = await createTypeScriptBuilder({ format: "cjs", external: ["vscode"] })("src/infrastructure/vscode/windows/control-center-window.ts");
  runInNewContext(bundle, { module, exports: module.exports, require: name => name === "vscode" ? {} : require(name), console, process, Buffer, setTimeout, clearTimeout });
  const record = { messageId: "message-a", requestedAt: 1000, agentId: "main-a-c2", runId: "run-a", status: "completed" };
  const calls = [], replies = [];
  const team = { docsAudits: async root => root === "/project" ? [record] : [], runResult: async (...args) => { calls.push(args); return "## Findings\n\nOriginal report content."; } };
  const library = { list: async () => [], read: async () => { throw new Error("Virtual records must not read the project filesystem"); } };
  const windows = new module.exports.ControlCenterWindows({}, async () => [], async () => {}, undefined, undefined, team, undefined, undefined, undefined, { library });
  const center = { closed: false, panel: { webview: { postMessage: async reply => replies.push(reply) } } };
  // The documents tab's requests answer through modules/control-center documents.ts (unit E10).
  const route = (root, target, message) => windows.documentRequests.handle(root, message, reply => target.closed ? Promise.resolve() : target.panel.webview.postMessage(reply));
  await route("/project", center, { type: "docs.list.request", requestId: 1 });
  const group = replies.at(-1).groups[0];
  assert.equal(group.id, "docs-audit"); assert.equal(group.entries[0].record, true);
  assert.match(group.entries[0].title, /Completed/);
  const path = group.entries[0].path;
  await route("/project", center, { type: "docs.read.request", requestId: 2, source: "project", path });
  assert.match(replies.at(-1).text, /## Findings\n\nOriginal report content\./);
  assert.deepEqual(calls, [["/project", "main-a-c2", "run-a"]]);
  for (const [root, target] of [["/other-project", path], ["/project", "@docs-audit/not-recorded.md"], ["/project", "@docs-audit/../secret.md"]]) {
    await route(root, center, { type: "docs.read.request", requestId: 3, source: "project", path: target });
    assert.match(replies.at(-1).error, /record unavailable/);
  }
  assert.equal(calls.length, 1, "unrecorded identities cannot read runtime reports");
  delete record.runId; record.status = "pending";
  await route("/project", center, { type: "docs.read.request", requestId: 4, source: "project", path });
  assert.match(replies.at(-1).text, /Awaiting acceptance[\s\S]*No report/);
  assert.equal(calls.length, 1);
  record.runId = "run-a"; record.status = "completed";
  await route("/project", center, { type: "docs.list.request", requestId: 5, language: "ko" });
  assert.equal(replies.at(-1).groups[0].entries[0].title, "완료");
  await route("/project", center, { type: "docs.read.request", requestId: 6, source: "project", path, language: "ko" });
  assert.match(replies.at(-1).text, /문서 점검 기록[\s\S]*완료[\s\S]*Original report content\./, "UI labels follow the selected language; the report source stays unchanged");
});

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
  // The record roots are the plugin catalog's (`catalog_documents.py` recordRoots, K28), read through the runtime client.
  const plugin_ = fileURLToPath(new URL("../../../plugin/", import.meta.url));
  const environment = { ...process.env, PYTHONDONTWRITEBYTECODE: "1" };
  delete environment.AGENT_FACTORY_CODEX_POOL;
  const catalog = JSON.parse(execFileSync("python3", [join(plugin_, "scripts/catalog_documents.py"), "--project-root", project, "--documents-root", await mkdtemp(join(base, "empty-"))], { env: environment, encoding: "utf8" }));
  const library = new DocumentLibrary(async () => plugin, () => [{ source: "codex", root: codex }, { source: "claude", root: join(base, "missing") }], async () => catalog.recordRoots);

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

test("every artifact format is listed and resolves for its editor without reading binaries as document text", async t => {
  const root = await mkdtemp(join(tmpdir(), "af-artifacts-")); t.after(() => rm(root, { recursive: true, force: true }));
  const files = {
    "docs/artifact/output/report.md": "# 보고\n",
    "docs/artifact/media/image.png": Buffer.from([137, 80, 78, 71, 0, 255]),
    "docs/artifact/interactive/page.html": "<h1>Preview</h1>",
    "docs/artifact/evidence/check.zip": Buffer.from([80, 75, 0, 255]),
    "docs/artifact/data/values.csv": "name,value\na,1",
    "docs/artifact/diagram/flow.archify.json": "{}",
    "docs/artifact/software/SKILL.md": "# Artifact documentation\n",
    "docs/artifact/software/program.bin": Buffer.alloc(1024 * 1024, 255),
    "docs/artifact/software/dist/app.js": "console.log('artifact');",
    "docs/artifact/other/LICENSE": "License",
    "docs/artifact/release/package.vsix": Buffer.from([80, 75]),
    "docs/artifact/media/picture.svg": "<svg/>",
    "docs/artifact/output/notes.markdown": "# Notes\n"
  };
  await tree(root, {...files, "secret.bin": "outside artifacts", "docs/unlisted.html": "not an artifact"});
  await symlink(join(root, "secret.bin"), join(root, "docs/artifact/other/escape.bin"));
  const library = new DocumentLibrary(async () => undefined, () => []);
  const entries = (await library.list(root)).find(group => group.id === "docs/artifact").entries;
  assert.deepEqual(entries.map(entry => entry.path), Object.keys(files).sort((a, b) => a.localeCompare(b)));
  assert.equal(entries.find(entry => entry.path.endsWith("report.md")).title, "보고");
  assert.equal(entries.find(entry => entry.path.endsWith("program.bin")).title, "program.bin");
  assert.ok(entries.every(entry => entry.files.length === 0), "An artifact SKILL.md never hides neighboring artifacts inside a package");
  assert.equal(await library.diagram(root, "project", "docs/artifact/diagram/flow.archify.json"), "{}");
  await writeFile(join(root, "docs/artifact/diagram/flow.archify.json"), '{"diagram_type":"sequence"}');
  assert.equal(await library.diagram(root, "project", "docs/artifact/diagram/flow.archify.json"), '{"diagram_type":"sequence"}', "Document previews re-read the shared original after save");
  for (const path of Object.keys(files)) assert.equal(await library.resolve(root, "project", path), join(root, path));
  // Documents link images and datasets from docs/artifact/; the viewer draws them where they are linked.
  assert.deepEqual(await library.read(root, "project", "docs/artifact/media/image.png"),
    { source: "project", path: "docs/artifact/media/image.png", text: "", image: "data:image/png;base64," + Buffer.from([137, 80, 78, 71, 0, 255]).toString("base64") });
  assert.equal((await library.read(root, "project", "docs/artifact/data/values.csv")).text, "name,value\na,1");
  await assert.rejects(library.read(root, "project", "docs/artifact/software/program.bin"), /Unsupported document text/);
  for (const path of ["secret.bin", "docs/artifact/../../secret.bin", "docs/artifact/other/escape.bin", "docs/unlisted.html"]) {
    await assert.rejects(library.resolve(root, "project", path), undefined, path);
  }
  await mkdir(join(root, "docs/artifact/other/directory.png"));
  await assert.rejects(library.resolve(root, "project", "docs/artifact/other/directory.png"), /Unsupported document file/);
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


test('document title extraction preserves closing markers and long mixed heading content', async t => {
  const project = await mkdtemp(join(tmpdir(), 'af-docs-heading-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  const content = '제목' + ' #'.repeat(10000) + '!';
  await tree(project, { 'docs/long.md': '# ' + content, 'docs/closed.md': '# 제목 # #  ', 'docs/marks.md': '# ###' });
  const library = new DocumentLibrary(async () => undefined, () => []);
  const entries = (await library.list(project)).flatMap(group => group.entries);
  assert.equal(entries.find(entry => entry.path === 'docs/long.md').title, content);
  assert.equal(entries.find(entry => entry.path === 'docs/closed.md').title, '제목');
  assert.equal(entries.find(entry => entry.path === 'docs/marks.md').title, '#');
});
