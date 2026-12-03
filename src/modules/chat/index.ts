/**
 * The old chat bundle's public entry (refactoring unit E10). `modules/chat` is being taken apart into feature modules
 * (design-workspace-architecture, "목표 디렉터리"); until it is gone, adapters and other features import what they still
 * use from here instead of its files. New code does not go into this folder.
 */
export * from "./message-flow";
export * from "./output-presenter";
export * from "./provider-migration";
export * from "./session-controller";
export * from "./task-selection";
export * from "./user-shell-context";
