import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { setupLaunch, findPackageManager } = await importTypeScript("src/infrastructure/agent-factory/providers/provider-setup.ts");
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

test("Python uses the package manager found on the machine and is skipped when none is known", () => {
  assert.match(setupLaunch(["python"], { platform: "linux", packageManager: "apt-get" }).args[1], /sudo apt-get install -y python3/);
  assert.match(setupLaunch(["python"], { platform: "darwin", packageManager: "brew" }).args[1], /brew install python/);
  assert.match(setupLaunch(["python"], { platform: "darwin" }).args[1], /xcode-select --install/);
  assert.match(setupLaunch(["python"], { platform: "win32" }).args.at(-1), /winget install -e --id Python\.Python\.3\.13/);
  assert.equal(setupLaunch(["python"], { platform: "linux" }), undefined);
  assert.doesNotMatch(setupLaunch(["codex", "python"], { platform: "linux" }).args[1], /python/);
});

test("the package manager search reads PATH only", async () => {
  assert.equal(await findPackageManager("linux", { PATH: "" }), undefined);
  assert.equal(await findPackageManager("win32", { PATH: "/usr/bin" }), undefined);
});

test("setup requests carry only known targets, without duplicates", () => {
  assert.deepEqual(parseClientMessage({ type: "providers.setup", targets: ["codex", "python", "codex"] }), { type: "providers.setup", targets: ["codex", "python"] });
  assert.equal(parseClientMessage({ type: "providers.setup", targets: [] }), undefined);
  assert.equal(parseClientMessage({ type: "providers.setup", targets: ["rm -rf /"] }), undefined);
  assert.equal(parseClientMessage({ type: "providers.setup" }), undefined);
});
