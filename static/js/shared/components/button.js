// Buttons (static/css/base/components/button.css), refactoring unit E12: one secondary, primary or ghost action, in the
// regular or small size, and an icon-only action. Screens keep their own data attributes and handlers.
(function (root) {
  "use strict";
  const components = root.AgentFactoryComponents || (root.AgentFactoryComponents = {});
  const VARIANTS = new Set(["primary", "ghost"]);

  /** The component classes for a variant and size, for markup a screen already has. */
  function buttonClass(variant, size) {
    return "af-button" + (VARIANTS.has(variant) ? " af-button--" + variant : "") + (size === "small" ? " af-button--small" : "");
  }

  function apply(node, settings) {
    if (settings.ariaLabel) node.setAttribute("aria-label", settings.ariaLabel);
    if (settings.title) node.title = settings.title;
    if (settings.disabled) node.disabled = true;
    for (const [key, value] of Object.entries(settings.dataset || {})) node.dataset[key] = value;
    if (settings.onClick) node.addEventListener("click", settings.onClick);
    return node;
  }

  /** options: { label, variant: "secondary"|"primary"|"ghost", size: "small", ariaLabel, title, disabled, dataset, onClick, className } */
  function button(options) {
    const settings = options || {};
    const node = document.createElement("button");
    node.type = settings.type || "button";
    node.className = buttonClass(settings.variant, settings.size) + (settings.className ? " " + settings.className : "");
    node.textContent = settings.label ?? "";
    return apply(node, settings);
  }

  /** options: { icon: Node|string, ariaLabel (required), title, disabled, dataset, onClick, className } */
  function iconButton(options) {
    const settings = options || {};
    const node = document.createElement("button");
    node.type = "button";
    node.className = "af-icon-button" + (settings.className ? " " + settings.className : "");
    if (typeof settings.icon === "string") node.textContent = settings.icon;
    else if (settings.icon) node.append(settings.icon);
    return apply(node, { title: settings.ariaLabel, ...settings });
  }

  components.buttonClass = buttonClass;
  components.button = button;
  components.iconButton = iconButton;
})(globalThis);
