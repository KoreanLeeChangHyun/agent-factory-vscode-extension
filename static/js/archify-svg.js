(function () {
  "use strict";
  /**
   * Turns an Archify preview (svg + styles) into an inert data-image source: scripts, foreign objects, event handlers
   * and external references are removed, and the diagram follows the current VS Code theme.
   * Used by the control center's document viewer for its still preview; the Archify editor runs the official viewer.
   */
  globalThis.AgentFactoryArchifySvg = function (message) {
    const source = /^<svg\b[^>]*\bxmlns=/.test(message.svg) ? message.svg : message.svg.replace(/<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"');
    const svg = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
    if (svg.localName !== "svg" || svg.querySelector("parsererror, script, foreignObject")) throw new Error("SVG 형식을 읽을 수 없습니다.");
    for (const element of [svg, ...svg.querySelectorAll("*")]) {
      for (const attribute of [...element.attributes]) {
        if (/^on/i.test(attribute.name) || ((attribute.localName === "href" || attribute.localName === "src") && !attribute.value.startsWith("#") && !attribute.value.startsWith("data:image/"))) element.removeAttributeNode(attribute);
      }
    }
    svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    const highContrast = document.body.classList.contains("vscode-high-contrast") || document.body.classList.contains("vscode-high-contrast-light");
    svg.setAttribute("data-theme", document.body.classList.contains("vscode-light") || document.body.classList.contains("vscode-high-contrast-light") ? "light" : "dark");
    const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
    style.textContent = message.styles + (highContrast ? "\ntext[class]{fill:" + getComputedStyle(document.body).color + "!important}" : "");
    svg.prepend(style);
    const viewBox = svg.getAttribute("viewBox")?.split(/\s+/).map(Number);
    const size = viewBox?.length === 4 ? { width: viewBox[2], height: viewBox[3] } : undefined;
    if (size) {
      svg.setAttribute("width", String(size.width)); svg.setAttribute("height", String(size.height));
      const background = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      for (const [attribute, value] of Object.entries({ x: viewBox[0], y: viewBox[1], width: viewBox[2], height: viewBox[3] })) background.setAttribute(attribute, String(value));
      background.setAttribute("fill", "var(--bg)");
      style.after(background);
    }
    return { src: "data:image/svg+xml;base64," + btoa(Array.from(new TextEncoder().encode(new XMLSerializer().serializeToString(svg)), byte => String.fromCharCode(byte)).join("")), size };
  };
})();
