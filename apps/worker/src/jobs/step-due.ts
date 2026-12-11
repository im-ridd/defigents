/**
 * When a history that keeps growing gets its next step (the user's wallets, ADR 0017, and the
 * followed wallets, ADR 0032): a complete history is read again when its balances changed, which
 * the snapshots tell, and once a day in any case; a transfer that left the balances as they were
 * (in and out within the hour) still shows up.
 */

/** Where a history stands. */
export interface StepProgress {
  readonly complete: boolean;
  /** When a step last read the history up to that moment; undefined before the first one. */
  readonly syncedAt: Date | undefined;
  /** When the last step (or its error) was saved. */
  readonly updatedAt: Date;
  /** The last step failed. */
  readonly failing: boolean;
}

/** The daily pass of a complete history. */
export const SAFETY_PASS_MS = 24 * 3_600_000;
/** A failing history is tried again after this long, not at every plan (a provider out of quota). */
export const ERROR_PAUSE_MS = 3_600_000;

/** Whether a scheduled round gives this history a step now. */
export function isStepDue(progress: StepProgress | undefined, now: number): boolean {
  if (!progress) return true;
  if (progress.failing) return now - progress.updatedAt.getTime() >= ERROR_PAUSE_MS;
  // Still being filled: its steps follow one another; this restarts a chain that stopped.
  if (!progress.complete) return true;
  return progress.syncedAt === undefined || now - progress.syncedAt.getTime() >= SAFETY_PASS_MS;
}
