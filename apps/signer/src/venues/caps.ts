import { parseUnits } from './decimal.ts';
import type { PlatformCaps } from './policy.ts';

/**
 * The platform's caps when the configuration sets none (ADR 0042: the last brake if the API or the
 * engine is compromised). Deliberately small for the first live tests; the operator raises them in
 * the signer's environment.
 */
export const DEFAULT_CAPS: PlatformCaps = {
  maxOrderNotional: parseUnits('500') ?? 0n,
  maxDailyNotional: parseUnits('2000') ?? 0n,
  maxOpeningPerMinute: 20,
};
