// A provider's task list as Claude Code shows it (design-main-chat 29.2, references/questions-todos-changes.md): one list
// per run in the conversation, redrawn in place as the provider updates it, each item with its state (○ waiting, ◐ in
// progress, ✓ done). The in-progress item shows the provider's present-tense wording. The helper dock's detail draws a
// helper's list with the same function. No fold and no coloured border.
globalThis.AgentFactoryTodoList = (function () {
  "use strict";

  const MARKS = { pending: "○", in_progress: "◐", completed: "✓" };

  function items(value) {
    return Array.isArray(value) ? value.filter(item => item && typeof item.text === "string" && MARKS[item.status]) : [];
  }

  /** Draws the list into `content`; `t` is the chat's localizer. */
  function render(content, value, t) {
    const list = items(value);
    content.classList.add("todo-list");
    const done = list.filter(item => item.status === "completed").length;
    const head = document.createElement("p");
    head.className = "todo-list-head";
    head.textContent = t("todos.title", done, list.length);
    const body = document.createElement("ul");
    body.className = "todo-list-items";
    body.setAttribute("aria-label", head.textContent);
    for (const item of list) {
      const row = document.createElement("li");
      row.className = "todo-list-item";
      row.dataset.status = item.status;
      const mark = document.createElement("span");
      mark.className = "todo-list-mark";
      mark.setAttribute("aria-hidden", "true");
      mark.textContent = MARKS[item.status];
      const text = document.createElement("span");
      text.className = "todo-list-text";
      text.textContent = item.status === "in_progress" && item.activeForm ? item.activeForm : item.text;
      row.setAttribute("aria-label", t("todos.status." + item.status) + ": " + text.textContent);
      row.append(mark, text);
      body.append(row);
    }
    content.append(head, body);
  }

  function key(value) {
    return JSON.stringify(items(value).map(item => [item.text, item.status, item.activeForm]));
  }

  return Object.freeze({ render, key, items });
})();
