import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { selectMaestroModels, maestroForProvider, MAESTRO_CANDIDATES, modelProvider, modelVendor } = await importTypeScript("src/infrastructure/agent-factory/providers/models/maestro-selection.ts");
const all = ["gpt-6.1-sol", "gpt-6-astra", "gpt-6-luna", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-1", "gemini-4-argon", "gemini-3.8-flash"];
const pick = settings => Object.fromEntries(Object.entries(settings).map(([role, value]) => [role, value.model ? `${value.model}${value.reasoningEffort ? ":" + value.reasoningEffort : ""}` : "-"]));

test("every provider available: frontier Conductor/Expert, cheap Router/Explorer, value Worker/Scribe, cross-provider Verifier", () => {
  assert.deepEqual(pick(selectMaestroModels(all)), {
    resolver: "claude-fable-5-1:high", main: "gpt-6-astra:medium", router: "gpt-6-luna:low", work: "claude-opus-5-5:high",
    workLight: "claude-sonnet-5-5:medium", explore: "gpt-6-luna:medium", scribe: "claude-sonnet-5-5:medium", designer: "gpt-6.1-sol:medium", verification: "gpt-6-astra:high"
  });
});

test("the Designer takes only OpenAI or Google models, so a Claude-only host leaves it unset", () => {
  // Anthropic models have no image generator (Human request 2026-10-21, message c1c85ffb).
  assert.ok(MAESTRO_CANDIDATES.designer.length > 0 && MAESTRO_CANDIDATES.designer.every(candidate => ["openai", "google"].includes(modelVendor(candidate.model))));
  assert.deepEqual(selectMaestroModels(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]).designer, {});
  assert.equal(selectMaestroModels(["gemini-4-argon", "gemini-3.8-flash"]).designer.model, "gemini-3.8-flash");
});

test("the Resolver is the strongest model: Fable 5.1, else GPT-6 Astra, else the strongest available", () => {
  assert.deepEqual(selectMaestroModels(["claude-fable-5-1", "gpt-6-astra"]).resolver, { model: "claude-fable-5-1", reasoningEffort: "high", fast: false });
  assert.deepEqual(selectMaestroModels(["claude-opus-5-5", "gpt-6-astra"]).resolver, { model: "gpt-6-astra", reasoningEffort: "high", fast: false });
  assert.deepEqual(selectMaestroModels(["claude-opus-5-5", "gemini-4-argon"]).resolver, { model: "claude-opus-5-5", reasoningEffort: "high", fast: false },
    "without both, the strongest model available");
});

test("a single provider gets that provider's best model per role and a Verifier other than the Expert's model", () => {
  const codex = selectMaestroModels(["gpt-6.1-sol", "gpt-6-astra", "gpt-6-luna"]);
  assert.deepEqual(pick(codex), { resolver: "gpt-6-astra:high", main: "gpt-6-astra:medium", router: "gpt-6-luna:low", work: "gpt-6-astra:high",
    workLight: "gpt-6.1-sol:medium", explore: "gpt-6-luna:medium", scribe: "gpt-6.1-sol:low", designer: "gpt-6.1-sol:medium", verification: "gpt-6.1-sol:high" });
  const claude = selectMaestroModels(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]);
  assert.deepEqual([claude.router.model, claude.work.model, claude.verification.model], ["claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5"]);
  assert.equal(claude.router.reasoningEffort, undefined, "no effort is sent to a model without researched effort support");
  const gemini = selectMaestroModels(["gemini-4-argon", "gemini-3.8-flash"]);
  assert.deepEqual([gemini.main.model, gemini.workLight.model, gemini.router.model], ["gemini-4-argon", "gemini-3.8-flash", undefined],
    "The Router stays unset where the semantic transport has no provider");
});

test("unknown models are ignored and roles without a candidate stay unset", () => {
  assert.deepEqual(pick(selectMaestroModels(["some-other-model"])), { resolver: "-", main: "-", router: "-", work: "-", workLight: "-", explore: "-", scribe: "-", designer: "-", verification: "-" });
});

test("the policy is internally consistent", () => {
  assert.ok(MAESTRO_CANDIDATES.router.every(candidate => ["codex", "claude"].includes(modelProvider(candidate.model))));
  assert.equal(MAESTRO_CANDIDATES.editor, undefined, "the Output role was removed on 2026-11-09");
  for (const [role, candidates] of Object.entries(MAESTRO_CANDIDATES)) {
    assert.equal(new Set(candidates.map(candidate => candidate.model)).size, candidates.length, `${role} lists a model once`);
    // Only the per-message Router takes Luna's Fast tier (Human decision 2026-10-17, message 1f2fcf58).
    assert.ok(candidates.every(candidate => candidate.fast === (role === "router" && candidate.model === "gpt-6-luna")),
      `${role} enables a paid fast tier only where decided`);
  }
  const selected = selectMaestroModels(all);
  assert.deepEqual([selected.router.fast, selected.explore.fast], [true, false]);
  assert.equal(selectMaestroModels(["claude-opus-5-5", "claude-haiku-5-5"]).router.fast, false, "Haiku has no Fast tier in the semantic transport");
});

// Every provider combination the host can have (Human request 2026-10-17, message c83b1623).
const catalogs = {
  codex: ["gpt-6.1-sol", "gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"],
  claude: ["claude-opus-5-5", "claude-fable-5-1", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-haiku-4-5-20251001"],
  claudeWithoutFable: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  antigravity: ["gemini-4-argon", "gemini-3.8-flash", ...["low", "medium", "high"].flatMap(effort => [`antigravity/claude-opus-5-5-${effort}`, `antigravity/claude-sonnet-5-5-${effort}`]), "antigravity/gpt-oss-120b-medium"],
  antigravityFlashOnly: ["gemini-3.8-flash"]
};
const roles = ["main", "router", "work", "workLight", "explore", "scribe", "verification", "resolver"];
const row = names => { const s = selectMaestroModels(names.flatMap(name => catalogs[name])); return roles.map(role => s[role].model ?? "-"); };

test("each provider combination fills every role it can run", () => {
  const expected = {
    codex: ["gpt-6-astra", "gpt-6-luna", "gpt-6-astra", "gpt-6.1-sol", "gpt-6-luna", "gpt-6.1-sol", "gpt-6.1-sol", "gpt-6-astra"],
    claude: ["claude-opus-5-5", "claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-sonnet-5-5", "claude-sonnet-5-5", "claude-fable-5-1"],
    claudeWithoutFable: ["claude-opus-5-5", "claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-sonnet-5-5", "claude-sonnet-5-5", "claude-opus-5-5"],
    antigravity: ["antigravity/claude-opus-5-5-medium", "-", "antigravity/claude-opus-5-5-high", "antigravity/claude-sonnet-5-5-medium", "gemini-3.8-flash", "gemini-3.8-flash", "gemini-4-argon", "antigravity/claude-opus-5-5-high"],
    antigravityFlashOnly: ["gemini-3.8-flash", "-", "gemini-3.8-flash", "gemini-3.8-flash", "gemini-3.8-flash", "gemini-3.8-flash", "gemini-3.8-flash", "gemini-3.8-flash"],
    "codex+claude": ["gpt-6-astra", "gpt-6-luna", "claude-opus-5-5", "claude-sonnet-5-5", "gpt-6-luna", "claude-sonnet-5-5", "gpt-6-astra", "claude-fable-5-1"],
    "codex+antigravity": ["gpt-6-astra", "gpt-6-luna", "gpt-6-astra", "gpt-6.1-sol", "gpt-6-luna", "gpt-6.1-sol", "antigravity/claude-opus-5-5-high", "gpt-6-astra"],
    "claude+antigravity": ["claude-opus-5-5", "claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-sonnet-5-5", "gemini-4-argon", "claude-fable-5-1"],
    "codex+claude+antigravity": ["gpt-6-astra", "gpt-6-luna", "claude-opus-5-5", "claude-sonnet-5-5", "gpt-6-luna", "claude-sonnet-5-5", "gpt-6-astra", "claude-fable-5-1"],
    none: roles.map(() => "-")
  };
  for (const [combination, models] of Object.entries(expected)) {
    assert.deepEqual(row(combination === "none" ? [] : combination.split("+")), models, combination);
  }
});

test("the Verifier is another vendor's model whenever one exists, even when Antigravity runs the Expert's family", () => {
  for (const names of [["codex", "claude"], ["codex", "antigravity"], ["claude", "antigravity"], ["antigravity"], ["codex", "claude", "antigravity"]]) {
    const selected = selectMaestroModels(names.flatMap(name => catalogs[name]));
    assert.notEqual(modelVendor(selected.verification.model), modelVendor(selected.work.model), names.join("+"));
  }
  assert.deepEqual([modelVendor("antigravity/claude-opus-5-5-high"), modelVendor("gemini-4-argon"), modelVendor("gpt-6-astra")], ["anthropic", "google", "openai"]);
});

test("Antigravity's Claude candidates record the effort their ID fixes, so a copied set has one per role", () => {
  for (const candidates of Object.values(MAESTRO_CANDIDATES)) {
    for (const candidate of candidates.filter(item => item.model.startsWith("antigravity/"))) assert.equal(candidate.reasoningEffort, /-(low|medium|high)$/.exec(candidate.model)[1], candidate.model);
  }
  const only = selectMaestroModels(catalogs.antigravity);
  for (const role of ["main", "work", "verification"]) assert.ok(only[role].model && only[role].reasoningEffort, role);
});

test("in a provider-bound chat Maestro moves only the chat's own role onto that provider", () => {
  const selected = selectMaestroModels(all);
  const current = { model: "gpt-6-astra", reasoningEffort: "medium" };
  assert.deepEqual(selected.main, { model: "gpt-6-astra", reasoningEffort: "medium", fast: false }, "the Conductor defaults to Codex GPT-6 Astra at medium effort, Fast unset");
  const claude = maestroForProvider(selected, "main", "claude", all, current);
  assert.deepEqual(claude.main, { model: "claude-opus-5-5", reasoningEffort: "medium", fast: false });
  assert.deepEqual({ ...claude, main: selected.main }, selected, "other roles keep the host-wide selection");
  assert.equal(maestroForProvider(selected, "main", "codex", all, current), selected, "already on the bound provider");
  assert.deepEqual(maestroForProvider(selected, "main", "antigravity", catalogs.antigravity, current).main.model, "antigravity/claude-opus-5-5-medium");
  assert.deepEqual(maestroForProvider(selected, "main", "claude", ["gpt-6-astra"], current).main, current, "no candidate keeps the current model");
});

test("the Maestro preset ranks the same candidates as the plugin's fallback table (one table, unit E5)", async () => {
  // Maestro is a supplied set (decision Q2: sets stay extension input templates) and the plugin's automatic switch picks
  // from the same researched ranking (adapters/catalog.py FALLBACK_CANDIDATES). They may not drift apart.
  const { pluginSwitch } = await import("../support/plugin-switch.mjs");
  assert.deepEqual(JSON.parse(JSON.stringify(MAESTRO_CANDIDATES)), pluginSwitch().fallbackCandidates);
});
