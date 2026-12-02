/**
 * Composer settings (refactoring unit E5; design-workspace-architecture "위치 표" row E5): the model, effort, Fast and
 * role settings the composer shows and changes, the automatic provider switch notice and the account windows. The plugin
 * owns the applied values and the switch rule (unit P11, `settings.py`); this module reads them and sends the host's
 * observations and the Human's changes. Named presets and sets stay this extension's input templates (decision Q2).
 */
export { ComposerSettings, VIEW_TTL_MS, switchNotice, type ComposerSettingsPorts, type ObservedCatalog, type QuotaHandoffRuntime, type RoleDefaults,
  type SwitchedSend } from "./settings-host";
export { PluginSettings, SettingsRefusal, readSettingsView, readSwitchState, type AccountWindows, type ExtensionSettingsPayload,
  type PluginSettingsView, type ProviderSwitch, type SettingsCommand, type SettingsPatch, type SettingsProcess, type SwitchNotice,
  type SwitchState } from "./plugin-settings";
export { NO_SWITCH, modelProvider, pluginFallback, quotaHandoffModel, switchedRoles, withSimulated } from "./switch-view";
