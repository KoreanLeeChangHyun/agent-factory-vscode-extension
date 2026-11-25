/* Model menus: family name descending, then numeric version descending (Human, 2026-11-19). */
globalThis.AgentFactoryModelOrder = (() => {
  "use strict";
  const descending = (a, b) => a === b ? 0 : a > b ? -1 : 1;
  function parts(model) {
    const id = model.replace(/^antigravity\//, "").toLowerCase();
    // Versions may precede the family (gpt-6.2-sol) or follow it (claude-sonnet-5-5).
    const match = /(?:^|-)(\d+(?:[.-]\d+)*)(?=-|$)/.exec(id);
    if (!match) return { family: id, version: [] };
    const family = (id.slice(0, match.index) + "-" + id.slice(match.index + match[0].length))
      .replace(/-+/g, "-").replace(/^-|-$/g, "");
    return { family: family || id, version: match[1].split(/[.-]/).map(value => BigInt(value)) };
  }
  return (left, right) => {
    const a = parts(left), b = parts(right);
    const family = descending(a.family, b.family);
    if (family) return family;
    for (let index = 0; index < Math.max(a.version.length, b.version.length); index++) {
      const version = descending(a.version[index] ?? 0n, b.version[index] ?? 0n);
      if (version) return version;
    }
    return descending(left, right);
  };
})();
