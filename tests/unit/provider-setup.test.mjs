import assert from "node:assert/strict";
import test from "node:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importTypeScript } from "../support/import-typescript.mjs";

const { setupLaunch, readFactoryDependencies, findFactoryExecutable } = await importTypeScript("src/infrastructure/agent-factory/providers/provider-setup.ts");
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");

test("one visible terminal runs each vendor's own installer in a fixed order and waits before closing", () => {
  const launch = setupLaunch(["antigravity", "codex"], { platform: "linux" });
  assert.equal(launch.file, "bash");
  assert.equal(launch.args[0], "-lc");
  const script = launch.args[1];
  assert.ok(script.indexOf("https://chatgpt.com/codex/install.sh") < script.indexOf("https://antigravity.google/cli/install.sh"));
  assert.doesNotMatch(script, /claude\.ai/);
  assert.match(script, /read -r -p 'Press Enter to close' _$/);
  const windows = setupLaunch(["claude"], { platform: "win32" });
  assert.equal(windows.file, "powershell.exe");
  assert.match(windows.args.at(-1), /irm https:\/\/claude\.ai\/install\.ps1 \| iex/);
});

test("Python, Git, Node.js and PyYAML have no system installer; they go to the recommended tools folder", () => {
  for (const target of ["python", "git", "node", "pyyaml"]) assert.equal(setupLaunch([target], { platform: "linux" }), undefined);
  assert.doesNotMatch(setupLaunch(["codex"], { platform: "linux" }).args[1], /apt-get|python/);
});

test("Chromium's Linux system libraries come from the Playwright the test tools use", () => {
  const playwright = { node: "/home/u/.agent-factory/tools/testing/node/bin/node", module: "/home/u/.agent-factory/tools/testing/node_modules/playwright" };
  assert.match(setupLaunch(["browser-libraries"], { platform: "linux", playwright }).args[1],
    /^sudo '\/home\/u\/\.agent-factory\/tools\/testing\/node\/bin\/node' '\/home\/u\/\.agent-factory\/tools\/testing\/node_modules\/playwright\/cli\.js' install-deps chromium \|\| echo/);
  assert.equal(setupLaunch(["browser-libraries"], { platform: "linux" }), undefined, "nothing to run before Playwright is known");
  assert.equal(setupLaunch(["browser-libraries"], { platform: "darwin", playwright }), undefined, "only Linux lacks the libraries");
});

test("setup requests carry only known targets, without duplicates", () => {
  assert.deepEqual(parseClientMessage({ type: "providers.setup", targets: ["codex", "browser-libraries", "codex"] }), { type: "providers.setup", targets: ["codex", "browser-libraries"] });
  assert.equal(parseClientMessage({ type: "providers.setup", targets: ["python"] }), undefined, "managed software is not a terminal install");
  assert.equal(parseClientMessage({ type: "providers.setup", targets: [] }), undefined);
  assert.equal(parseClientMessage({ type: "providers.setup", targets: ["rm -rf /"] }), undefined);
  assert.equal(parseClientMessage({ type: "providers.setup" }), undefined);
});

test("Agent Factory dependencies report each installed version and mark missing ones by importance", async () => {
  const calls = [];
  const answers = { "python3 --version": "Python 3.12.3\n", "git --version": "git version 2.43.0\n", "node --version": "v24.21.0\n" };
  const dependencies = await readFactoryDependencies(async (executable, args) => {
    calls.push([executable, ...args].join(" "));
    if (args[0] === "-c") throw new Error("No module named yaml");
    return answers[[executable, ...args].join(" ")];
  }, "linux", "python3", {}, async () => undefined);
  assert.deepEqual(dependencies, [
    { id: "python", kind: "software", required: true, version: "3.12.3" },
    { id: "git", kind: "software", required: true, version: "2.43.0" },
    { id: "node", kind: "software", required: false, version: "24.21.0" },
    { id: "npm", kind: "software", required: false },
    { id: "pyyaml", kind: "library", required: true }
  ]);
  assert.ok(calls.includes("python3 -c import yaml; print(yaml.__version__)"), "PyYAML is read with the runtime's Python");
  const windows = [];
  await readFactoryDependencies(async (executable, args) => { windows.push([executable, ...args].join(" ")); return undefined; }, "win32");
  assert.ok(windows.includes("python --version") && windows.includes("npm.cmd --version"));
  // A configured Python path is the one the runtime starts with, so its version and PyYAML are read from it.
  const configured = [];
  await readFactoryDependencies(async (executable, args) => { configured.push([executable, ...args].join(" ")); return undefined; }, "linux", "/opt/py/bin/python3.13");
  assert.ok(configured.includes("/opt/py/bin/python3.13 --version") && configured.includes("/opt/py/bin/python3.13 -c import yaml; print(yaml.__version__)"));
});

test("manual software paths and the Python library environment are probed as exact argument arrays", async () => {
  for (const platform of ["linux", "darwin", "win32"]) {
    const root = platform === "win32" ? "C:\\Tools With Spaces" : "/opt/Tools With Spaces";
    const paths = Object.fromEntries(["python", "git", "node", "npm"].map(id => [id, root + "/" + id + (platform === "win32" ? ".exe" : "")]));
    const calls = [];
    const result = await readFactoryDependencies(async (file, args) => {
      calls.push([file, args]);
      return args[0] === "-c" ? "6.0.2" : "3.12.3";
    }, platform, "unused-python", paths);
    assert.deepEqual(calls.map(call => JSON.stringify(call)).sort(), [
      [paths.python, ["--version"]], [paths.git, ["--version"]], [paths.node, ["--version"]], [paths.npm, ["--version"]],
      [paths.python, ["-c", "import yaml; print(yaml.__version__)"]]
    ].map(call => JSON.stringify(call)).sort());
    assert.equal(result.at(-1).configuredPath, paths.python);
    assert.equal(result.at(-1).version, "6.0.2");
  }
});

test("dependency control messages reject libraries, unexpected tools and malformed paths", () => {
  for (const dependency of ["python", "git", "node", "npm"]) {
    const message = { type: "providers.dependencies.configure", dependency, path: "/opt/with spaces/tool" };
    assert.deepEqual(parseClientMessage(message), message);
    assert.deepEqual(parseClientMessage({ ...message, path: "" }), { ...message, path: "" });
    assert.deepEqual(parseClientMessage({ type: "providers.dependencies.pick", dependency }), { type: "providers.dependencies.pick", dependency });
  }
  for (const dependency of ["pyyaml", "shell", undefined]) {
    assert.equal(parseClientMessage({ type: "providers.dependencies.configure", dependency, path: "/tmp/tool" }), undefined);
    assert.equal(parseClientMessage({ type: "providers.dependencies.pick", dependency }), undefined);
  }
  for (const path of [null, "/tmp/a\nb", "a".repeat(4097)]) assert.equal(parseClientMessage({ type: "providers.dependencies.configure", dependency: "python", path }), undefined);
  assert.deepEqual(parseClientMessage({ type: "providers.dependencies.detect" }), { type: "providers.dependencies.detect" });
});

test("dependency paths come from the successful command, without inventing paths for missing software", async () => {
  const paths = { git: "/saved/git" };
  const probed = [];
  const result = await readFactoryDependencies(async command => {
    probed.push(command);
    return command.endsWith("/node") ? undefined : "3.12.3";
  }, "linux", "python3", paths,
    async command => command.startsWith("/") ? command : "/detected/" + command);
  assert.equal(result.find(item => item.id === "python").detectedPath, "/detected/python3");
  assert.equal(result.find(item => item.id === "git").configuredPath, "/saved/git");
  assert.equal(result.find(item => item.id === "git").detectedPath, "/saved/git");
  assert.equal(result.find(item => item.id === "npm").detectedPath, "/detected/npm");
  assert.equal(result.find(item => item.id === "node").detectedPath, undefined);
  assert.equal(result.find(item => item.id === "pyyaml").detectedPath, undefined);
  assert.ok(probed.includes("/detected/python3") && probed.includes("/detected/npm"), "Displayed paths are the executables actually probed");
});

test("dependency resolution respects PATH order, spaces, executable permission and missing commands", async t => {
  const root = await mkdtemp(join(tmpdir(), "af-dependency-path-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const first = join(root, "first tools"), second = join(root, "second");
  await mkdir(first);
  await mkdir(second);
  await mkdir(join(first, "git"));
  await writeFile(join(first, "node"), "not executable");
  for (const name of ["git", "node", "npm", "python3"]) {
    await writeFile(join(second, name), "#!/bin/sh\n");
    await chmod(join(second, name), 0o755);
    assert.equal(await findFactoryExecutable(name, "linux", { PATH: first + ":" + second }), join(second, name));
  }
  assert.equal(await findFactoryExecutable(join(second, "python3"), "linux", { PATH: "" }), join(second, "python3"));
  assert.equal(await findFactoryExecutable("missing", "linux", { PATH: second }), undefined);
});
