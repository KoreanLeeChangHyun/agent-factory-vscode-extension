"use strict";
// Sandboxed bridge: the bot page can only report pointer gestures and receive its display state.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktopBot", {
  onArtwork: callback => ipcRenderer.on("bot:artwork", (_event, svg) => callback(String(svg))),
  onSummary: callback => ipcRenderer.on("bot:summary", (_event, summary) => callback(summary)),
  onNotice: callback => ipcRenderer.on("bot:notice", (_event, text) => callback(String(text))),
  dragStart: () => ipcRenderer.send("bot:drag-start"),
  dragMove: (dx, dy) => ipcRenderer.send("bot:drag-move", Number(dx), Number(dy)),
  dragEnd: () => ipcRenderer.send("bot:drag-end"),
  click: () => ipcRenderer.send("bot:click"),
  menu: () => ipcRenderer.send("bot:menu")
});
