/**
 * Run and loop status vocabulary of the extension (refactoring unit E0). The sets live in the dual-loaded
 * static/js/rules/run-status.js so the host and the webview judge a status with the same list; nothing else lists
 * two or more run statuses (scripts/check-boundaries.mjs).
 */
type StatusList = readonly string[];
export interface RunStatusVocabulary {
  readonly terminal: StatusList;
  readonly settled: StatusList;
  readonly stopped: StatusList;
  readonly terminalOrError: StatusList;
  readonly taskTerminal: StatusList;
  readonly requestClosed: StatusList;
  readonly delivered: StatusList;
  readonly deliveryFinal: StatusList;
  readonly unsuccessful: StatusList;
  readonly closed: StatusList;
  readonly helperDone: StatusList;
  readonly failure: StatusList;
  readonly logFailure: StatusList;
  readonly attention: StatusList;
  readonly requestAccepted: StatusList;
  readonly taskAccepted: StatusList;
  readonly routeStopped: StatusList;
  readonly eventPhases: StatusList;
  readonly eventEnded: StatusList;
}

export const runStatus = require("../../static/js/rules/run-status.js") as RunStatusVocabulary;
