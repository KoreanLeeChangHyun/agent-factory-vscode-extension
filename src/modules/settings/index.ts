/**
 * Settings (refactoring unit E10, D13): the general settings and run notifications, and the service sign-in session the
 * settings screen shows. Other features and adapters import this file only.
 *
 *   general-settings.ts        the stored general settings, `general.set` and the notification a run raises
 *   service-authentication.ts  the Agent Factory service sign-in: providers, the stored session and its refresh
 */
export { SERVICE_AUTH_URL, SERVICE_SCOPES, SERVICE_SECRET_KEY, ServiceAuthentication } from "./service-authentication";
export type { ServiceAuthenticationPorts, ServiceSession, SocialProvider } from "./service-authentication";
export { GeneralSettingsHost } from "./general-settings";
export type { GeneralSettingRequest, GeneralSettingsHostMessage, GeneralSettingsPort, NotifiedPanel } from "./general-settings";
