/**
 * Owners' reservations (plugin unit P12, K19). The plugin's `background.py reservations` decides which reservation is
 * due, starts it by putting its start message on the owner's queue ledger (`dispatch-reservation-<id>`), lets one more
 * than a day overdue go, and says when to check again (`nextCheckSeconds`). The host's background timer only calls it;
 * the owner's chat takes what the ledger holds for its sessions as it takes reports.
 */

/** What `background.py reservations` answered beyond the common job fields. */
export interface ReservationOutcome {
  readonly fired?: readonly ReservationRecord[];
  readonly skipped?: readonly ReservationRecord[];
  readonly pending?: readonly ReservationRecord[];
  readonly nextCheckSeconds?: number;
}

export interface ReservationRecord {
  readonly id?: string;
  readonly room?: string;
  readonly owner?: string;
  readonly dueAt?: string;
  readonly note?: string;
  readonly importance?: string;
  readonly dispatchId?: string;
}

/** The owner sessions whose ledger the plugin just gave a reservation start. */
export function startedOwners(outcome: ReservationOutcome): readonly string[] {
  return [...new Set((outcome.fired ?? []).map(item => item.owner).filter((owner): owner is string => Boolean(owner)))];
}

/** When the plugin asks to be called again; undefined keeps the timer's own interval. */
export function reservationRecheckMs(outcome: ReservationOutcome): number | undefined {
  const seconds = outcome.nextCheckSeconds;
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}
