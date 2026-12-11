import { TooManyAttemptsError } from '../errors.ts';

export interface AttemptLimiterOptions {
  /** Wrong passphrases accepted inside the window. */
  maxFailures: number;
  windowMs: number;
  now?: () => number;
}

export interface AttemptLimiter {
  /** Throws `TooManyAttemptsError` while the limit is reached. */
  check(): void;
  recordFailure(): void;
  reset(): void;
}

/**
 * Slows down guessing of the platform passphrase through the API: after `maxFailures` wrong
 * passphrases within `windowMs`, every attempt is refused until the oldest one leaves the window.
 * Argon2id already costs about a second per guess; this caps the rate even further.
 */
export function createAttemptLimiter(options: AttemptLimiterOptions): AttemptLimiter {
  const now = options.now ?? Date.now;
  let failures: number[] = [];
  const prune = (): void => {
    const since = now() - options.windowMs;
    failures = failures.filter((at) => at > since);
  };
  return {
    check() {
      prune();
      if (failures.length >= options.maxFailures) {
        throw new TooManyAttemptsError('too many wrong passphrases: try again later');
      }
    },
    recordFailure() {
      failures.push(now());
    },
    reset() {
      failures = [];
    },
  };
}
