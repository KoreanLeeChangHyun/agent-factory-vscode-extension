(function () {
  "use strict";
  /**
   * The findings of a failed diagram render, shared by the status page, the ERD viewer and the official viewer's bridge.
   * Each finding with a known line becomes a button (carrying data-line/data-column) that asks the host to open the JSON
   * at that line.
   */
  function render(container, message, reveal) {
    container.replaceChildren();
    const title = document.createElement("strong");
    title.className = "af-problems-title";
    title.textContent = message.message || "";
    const list = document.createElement("ul");
    list.className = "af-problems-list";
    for (const problem of Array.isArray(message.problems) ? message.problems : []) {
      const item = document.createElement("li");
      const text = document.createElement("span");
      text.className = "af-problems-text";
      text.textContent = String(problem.message || "");
      item.append(text);
      if (Number.isInteger(problem.line)) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "af-problems-line";
        button.textContent = `${problem.line}행으로 이동`;
        button.dataset.line = String(problem.line);
        if (Number.isInteger(problem.column)) button.dataset.column = String(problem.column);
        button.addEventListener("click", event => { event.stopPropagation(); reveal(problem.line, problem.column); });
        item.append(button);
      }
      list.append(item);
    }
    container.append(title, list);
  }
  globalThis.AgentFactoryArchifyProblems = { render };
})();
