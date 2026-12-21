/*
 * The Agent Factory icon set (Human 2026-11-11, message aab0ac32: "SVG 아이콘 통일 및 멋진 아이콘으로 개선").
 * Every role and screen icon is drawn once here on a 24-unit grid with round 1.5 strokes, and every place that shows the
 * same thing uses the same entry: the agent settings rows, the settings home tiles and tabs, and the editor tab files that
 * scripts/generate-icons.mjs writes from this file. Different things never share an icon.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AgentFactoryIcons = api;
})(globalThis, function () {
  "use strict";
  const paths = Object.freeze({
    // A figure raising a baton (Human 2026-11-09, message 9fd8dcee).
    conductor: "M7 5.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M4 21v-5a5.5 5.5 0 0 1 9-4.2M13 11.8 20 4M2.5 21h12",
    // The owner's baton and note (Human 2026-11-09, message 5ff6439d).
    owner: "M4 20 13.5 10.5M3.5 17.5l3 3M19 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm0 0V4l3 1.5",
    // One performer in the spotlight: the soloist works on its own.
    soloist: "M8 9a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M4.5 20.5a7 7 0 0 1 14 0M19 1.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z",
    performers: "M6 8a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 20v-1a6 6 0 0 1 12 0v1M15.5 5.2a3 3 0 0 1 0 5.6M18 14.2a6 6 0 0 1 3 5.2v.6",
    explore: "M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13Zm4.7 11.2L20 20",
    fix: "M15.5 4.5l4 4L9 19H5v-4L15.5 4.5ZM13 7l4 4",
    build: "M8 7.5 3.5 12 8 16.5M16 7.5l4.5 4.5-4.5 4.5M13.5 5l-3 14",
    docs: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5ZM14 3v5h5M9 13h6M9 17h4",
    image: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 16l5-5 4 4 3-3 6 6M14.5 9a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0",
    verify: "M12 3 4 6.5V12c0 4.5 3.5 7.6 8 9 4.5-1.4 8-4.5 8-9V6.5L12 3ZM8.5 12l2.5 2.5 4.5-5",
    handoff: "M14 4H4v16h10M9 12h12m-4-4 4 4-4 4",
    settings: "M4 6h8M16 6h4M4 12h2M10 12h10M4 18h10M18 18h2M14 4v4M8 10v4M16 16v4",
    // The settings tab as a whole: the gear at the end of the conductor's screen row (Human 2026-11-30). "settings" stays the
    // General section inside it.
    gear: "M10.3 5V2.6h3.4V5A7.2 7.2 0 0 1 15.7 5.8l1.7-1.6 2.4 2.4-1.6 1.7A7.2 7.2 0 0 1 19 10.3h2.4v3.4H19a7.2 7.2 0 0 1-.8 2l1.6 1.7-2.4 2.4-1.7-1.6a7.2 7.2 0 0 1-2 .8v2.4h-3.4V19a7.2 7.2 0 0 1-2-.8l-1.7 1.6-2.4-2.4 1.6-1.7a7.2 7.2 0 0 1-.8-2H2.6v-3.4H5a7.2 7.2 0 0 1 .8-2L4.2 6.6l2.4-2.4 1.7 1.6A7.2 7.2 0 0 1 10.3 5ZM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
    dashboard: "M4 18a8 8 0 1 1 16 0M12 18l3.5-4.5M4 21h16M11 18a1 1 0 1 0 2 0 1 1 0 1 0-2 0",
    logs: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM7 9l3 3-3 3M13 15h4",
    // A sticky note, so notes never look like documents.
    notes: "M6 4h12a1 1 0 0 1 1 1v10l-5 5H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM19 15h-4a1 1 0 0 0-1 1v4M9 9h6M9 12.5h4",
    tools: "M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.1-.6-.6-2.1 2.5-2.5Z",
    connections: "M9 3v4M15 3v4M6 7h12v3a6 6 0 0 1-12 0V7ZM12 16v5",
    providers: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
    // The Variables window (prompt shortcuts and secure keys): a variable, "(x)".
    secrets: "M8 21s-4-3-4-9 4-9 4-9M16 3s4 3 4 9-4 9-4 9M15 9l-6 6M9 9l6 6",
    status: "M3 12h4l2.5-6 5 12 2.5-6h4",
    bot: "M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM12 4v4M9 13v1M15 13v1M10 17h4"
  });
  /** Agent roles and setting groups to their icons. */
  const roles = Object.freeze({
    conductorGroup: "conductor", router: "conductor", performerGroup: "performers", main: "owner", direct: "soloist",
    editor: "handoff", work: "build", workLight: "fix", explore: "explore", scribe: "docs", designer: "image",
    verification: "verify", resolver: "tools"
  });
  /**
   * Action glyphs of the chat's icon buttons (Human 2026-12-08: one family for the single chat's icons). The same 24-unit
   * grid as the screen icons; `action` draws them with the shared line (.af-icon, base/components/button.css), so an arrow,
   * a close or a stop in the interview, the helper dock and a task row looks alike. The previous, next and close glyphs
   * match the template's back chevron and close cross; stop is the composer's stop square, filled by its button's CSS.
   */
  const actions = Object.freeze({
    previous: "M15 4.5 7.5 12l7.5 7.5",
    next: "M9 4.5 16.5 12 9 19.5",
    // A menu or list that opens below (the model picker, the message queue); rotated when it opens upward or is open.
    expand: "m6 9 6 6 6-6",
    close: "m6 6 12 12M18 6 6 18",
    stop: "M8 7h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z",
    answer: "M4.5 5.25h15v10.5h-9l-4.5 3.75v-3.75H4.5Z",
    restart: "M18.75 12a6.75 6.75 0 1 1-1.95-4.8M18.75 4.5v3.75H15",
    result: "M4.5 12h13.5M12.75 6.75 18 12l-5.25 5.25",
    delete: "M4.5 6.75h15M9.75 6.75V4.5h4.5v2.25M6.75 6.75l.9 12.75h8.7l.9-12.75M10.5 10.5v6M13.5 10.5v6",
    // The conversation's message actions: copy (a message, an answer, a code block or table), continue an answer in a new
    // chat, answer again, edit a sent message, and rewind the files and conversation to before a question (a clock turned back).
    copy: "M9 9h12v12H9z M6 15H3V3h12v3",
    fork: "M6 3v12 M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M18 9c0 6-12 3-12 9",
    regenerate: "M20 11a8 8 0 0 0-14.6-4.5L4 8 M4 3v5h5 M4 13a8 8 0 0 0 14.6 4.5L20 16 M20 21v-5h-5",
    edit: "m4 16 12-12 4 4-12 12H4v-4z M13 7l4 4",
    rewind: "M3 12a9 9 0 1 0 2.6-6.4L3 8 M3 3v5h5 M12 7.5V12l3 2",
    // A helper's detail tools (helper screen D): its request, its report, its log, its own chat, and its changed files.
    request: "M6.75 3h7.5l3 3v15h-10.5z M14.25 3v3h3 M9.75 11.25h4.5 M9.75 15h4.5",
    report: "M6.75 3h7.5l3 3v15h-10.5z M14.25 3v3h3 M9.75 14.25l1.5 1.5 3-3.75",
    logs: "M3.75 5.25h16.5v13.5H3.75z M7.5 9.75l2.25 2.25-2.25 2.25 M12 14.25h4.5",
    open: "M13.5 4.5h6v6 M19.5 4.5l-7.5 7.5 M18 13.5v6H4.5V6h6",
    changes: "M7.5 3.75v7.5 M3.75 7.5h7.5 M12.75 16.5h7.5 M18.75 3.75 5.25 20.25"
  });
  /**
   * One glyph per kind of recorded action (read, search, run, …), shared by every view that shows an activity row: the chat
   * timeline, the conductor board and the owner window (activity-model.js names the kinds). Drawn on the same 24-unit grid
   * as the rest of the set (they were 16-unit glyphs, scaled by 1.5 with the same shapes, 2026-12-08).
   */
  const activity = Object.freeze({
    read: "M6 3h9l4.5 4.5v13.5H6z M15 3v4.5h4.5 M9 12h7.5 M9 16.5h7.5",
    search: "M10.5 4.5a6 6 0 1 1 0 12a6 6 0 1 1 0-12z M15 15l6 6",
    list: "M3 6h7.5l1.5 3h9v10.5H3z",
    skill: "M4.5 4.5h6a3 3 0 0 1 1.5 1.5v15a3 3 0 0 0-1.5-1.5H4.5z M19.5 4.5H13.5a3 3 0 0 0-1.5 1.5v15a3 3 0 0 1 1.5-1.5h6z",
    git: "M7.5 4.5v15 M16.5 9a3 3 0 1 0 0-.15z M7.5 19.5a3 3 0 1 0 0-.15z M16.5 12c0 4.5-9 3-9 6",
    web: "M12 3a9 9 0 1 1 0 18a9 9 0 1 1 0-18z M3 12h18 M12 3c4.5 4.5 4.5 13.5 0 18 M12 3c-4.5 4.5-4.5 13.5 0 18",
    page: "M10.5 13.5l3-3 M9 9l3-3a3.75 3.75 0 0 1 6 6l-3 3 M15 15l-3 3a3.75 3.75 0 0 1-6-6l3-3",
    edit: "M4.5 19.5l1.5-4.5 10.5-10.5 3 3-10.5 10.5z M13.5 7.5l3 3",
    run: "M4.5 6l6 6-6 6 M12 18h7.5",
    test: "M9 3h6 M10.5 3v6l-6 10.5a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5l-6-10.5V3",
    tool: "M9 3v6 M15 3v6 M6 9h12v3a6 6 0 0 1-12 0z M12 18v3",
    think: "M12 3a6 6 0 0 1 4.5 10.5v3H7.5V13.5a6 6 0 0 1 4.5-10.5z M9 21h6"
  });
  function draw(d, className) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    if (className) element.setAttribute("class", className);
    element.setAttribute("viewBox", "0 0 24 24");
    element.setAttribute("aria-hidden", "true");
    element.setAttribute("focusable", "false");
    const path = document.createElementNS(element.namespaceURI, "path");
    path.setAttribute("d", d);
    element.append(path);
    return element;
  }
  /** The SVG element for one icon; colour and stroke come from CSS (currentColor). */
  function svg(name, className) {
    return draw(paths[name] || paths.conductor, className);
  }
  /** The SVG element for one action glyph, with the shared icon line (.af-icon). */
  function action(name, className) {
    if (!actions[name]) throw new Error("Unknown action icon: " + name);
    return draw(actions[name], "af-icon" + (className ? " " + className : ""));
  }
  /** The SVG element for one activity kind (an unknown kind is a tool call); its view's class sets the line. */
  function activityIcon(kind, className) {
    return draw(activity[kind] || activity.tool, className);
  }
  return Object.freeze({ paths, roles, actions, activity, svg, action, activityIcon });
});
