/**
 * Work Units (refactoring unit E10): the branch name, its check, the merge targets and preview and the default-branch
 * evidence are the plugin's (`conductor/work_units.py` through `exec.py worktree branch|merge-preview|repositories`,
 * unit P15, K32, K33). The host shows the plugin's answers and asks the user. Adapters and other features import this file.
 *
 *   display.ts   conversation text carried into a unit chat, and the plugin's default-branch evidence for a checkout
 *   host.ts      the chat's unit status, creating and merging a unit, Work isolation and the default-branch notice
 */
export { defaultBranchEvidence, workUnitContextText } from "./display";
export { WorkUnitHost } from "./host";
export type { WorkUnitClient, WorkUnitConnection, WorkUnitHostMessage, WorkUnitHostPort, WorkUnitPanel, WorkUnitRequest } from "./host";
