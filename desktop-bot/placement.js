"use strict";
/** Window placement and saved state for the desktop bot. Pure functions plus a small JSON file. */

const fs = require("node:fs");
const path = require("node:path");

const MARGIN = 24;

function clampToArea(position, area, size) {
  return {
    x: Math.round(Math.max(area.x, Math.min(area.x + area.width - size.width, position.x))),
    y: Math.round(Math.max(area.y, Math.min(area.y + area.height - size.height, position.y)))
  };
}

function overlapArea(position, size, area) {
  const width = Math.min(position.x + size.width, area.x + area.width) - Math.max(position.x, area.x);
  const height = Math.min(position.y + size.height, area.y + area.height) - Math.max(position.y, area.y);
  return Math.max(0, width) * Math.max(0, height);
}

/** Restores a saved point on the monitor it overlaps most. A detached monitor falls back
 *  to the primary work area's lower right, so the bot never opens off-screen. */
function restorePosition(saved, displays, size) {
  const hasSaved = saved && Number.isFinite(saved.x) && Number.isFinite(saved.y);
  // Locked or powered-off outputs can report an empty work area; never place against one.
  const usable = displays.filter(display => fits(display.workArea, size));
  if (!usable.length) return hasSaved ? { x: Math.round(saved.x), y: Math.round(saved.y) } : { x: MARGIN, y: MARGIN };
  if (hasSaved) {
    let best, bestArea = 0;
    for (const display of usable) {
      const area = overlapArea(saved, size, display.workArea);
      if (area > bestArea) { best = display; bestArea = area; }
    }
    if (best) return clampToArea(saved, best.workArea, size);
  }
  const area = (usable.find(display => display.primary) || usable[0]).workArea;
  return { x: area.x + area.width - size.width - MARGIN, y: area.y + area.height - size.height - MARGIN };
}

function fits(area, size) {
  return !!area && area.width >= size.width && area.height >= size.height;
}

function readState(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return value && typeof value === "object" ? {
      x: Number.isFinite(value.x) ? value.x : undefined,
      y: Number.isFinite(value.y) ? value.y : undefined
    } : {};
  } catch {
    return {};
  }
}

function writeState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = file + ".tmp";
  fs.writeFileSync(temporary, JSON.stringify({ x: state.x, y: state.y }) + "\n", { mode: 0o600 });
  fs.renameSync(temporary, file);
}

module.exports = { clampToArea, fits, restorePosition, readState, writeState };
