/**
 * Artifacts (design-main-chat 33): the chat's artifact panel and the project artifact list show what the plugin's
 * `artifact.py` records. The webview side is static/js/chat/artifacts/ and static/js/viewers/artifacts/.
 *
 *   host.ts   runs `artifact.py` for the panel and the list, watches the records and does the editor-side actions
 */
export { ArtifactsHost, artifactOwners, listArguments } from "./host";
export type { ArtifactClient, ArtifactPorts } from "./host";
