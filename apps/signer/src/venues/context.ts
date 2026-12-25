import {
  ActionRefusedError,
  MandateRefusedError,
  PlatformLimitError,
  WalletNotFoundError,
  WalletPausedError,
} from '../errors.ts';
import type { SignatureRecord, VenuePurpose, VenueRef } from '../vault/key-store.ts';
import { parseUnits, wireDecimal } from './decimal.ts';
import { leverageVerdict, orderVerdict, type OrderLine, type Verdict } from './policy.ts';
import type { VenueDeps } from './types.ts';

/** What an action asks of the policy: orders (none when it only sets exits), or a market's leverage. */
export type Judged =
  | { kind: 'orders'; lines: readonly OrderLine[] }
  | { kind: 'leverage'; market: string; leverage: number; cross: boolean };

/** What a signature used of its mandate and of the caps. */
export type SignatureUsage = Partial<Pick<SignatureRecord, 'mandateId' | 'opening' | 'notional'>>;

/** What every venue's signing shares: the wallet's queue, its pause, the policy and the record. */
export interface VenueContext extends VenueDeps {
  inTurn<T>(ref: VenueRef, task: () => Promise<T>): Promise<T>;
  /** Paused or not; a wallet that is gone or not active yet signs nothing at all. */
  paused(ref: VenueRef): Promise<boolean>;
  refusePaused(ref: VenueRef): Promise<void>;
  /** Refuses what the mandate, the caps or the pause do not allow; returns what the action uses. */
  allow(ref: VenueRef, mandateId: string | null, judged: Judged, now: Date): Promise<SignatureUsage>;
  /** Written before the signature exists. */
  record(ref: VenueRef, purpose: VenuePurpose, at: Date, usage?: SignatureUsage): Promise<void>;
}

const DAY_MS = 86_400_000;

export function checkExpiry(expiresAfter: number | null, now: Date): void {
  if (expiresAfter === null) return;
  const ahead = expiresAfter - now.getTime();
  if (ahead <= 0 || ahead > DAY_MS) throw new ActionRefusedError('the action must expire within a day');
}

/** A positive USDC amount as the venue writes it; refused otherwise. */
export function positiveAmount(text: string): string {
  const amount = wireDecimal(text);
  if (amount === undefined || (parseUnits(amount) ?? 0n) === 0n) {
    throw new ActionRefusedError('the amount is not a positive decimal');
  }
  return amount;
}

function enforce(verdict: Verdict): asserts verdict is Extract<Verdict, { kind: 'allowed' }> {
  switch (verdict.kind) {
    case 'allowed':
      return;
    case 'paused':
      throw new WalletPausedError('this wallet is paused: only cancels and reduce-only orders are signed');
    case 'mandate':
      throw new MandateRefusedError(`outside the mandate: ${verdict.reasons.join(', ')}`);
    case 'limit':
      throw new PlatformLimitError(`over a limit of the platform: ${verdict.reasons.join(', ')}`);
  }
}

export function createVenueContext(deps: VenueDeps): VenueContext {
  const { store, settings, perWallet } = deps;

  const paused = async (ref: VenueRef): Promise<boolean> => {
    const context = await store.signingContext(ref, 'eip155');
    if (context.wallet === 'unavailable') throw new WalletNotFoundError('no active managed wallet here');
    return context.wallet === 'paused';
  };

  const verdictOf = async (ref: VenueRef, mandateId: string | null, judged: Judged, now: Date): Promise<Verdict> => {
    const isPaused = await paused(ref);
    const stored = mandateId === null ? undefined : await store.readMandate(mandateId);
    if (stored !== undefined && stored.kind !== 'orders') return { kind: 'mandate', reasons: ['kind'] };
    const mandate = stored;
    if (judged.kind === 'leverage') return leverageVerdict(judged, { scope: ref, mandate, paused: isPaused, now });
    const signed = await store.signedSoFar(ref, mandateId, now);
    return orderVerdict(judged.lines, { scope: ref, mandate, signed, caps: settings.caps, paused: isPaused, now });
  };

  return {
    ...deps,
    inTurn: (ref, task) => perWallet(`${ref.tenantId}:${ref.walletId}`, task),
    paused,
    async refusePaused(ref) {
      if (await paused(ref)) throw new WalletPausedError('this wallet is paused');
    },
    async allow(ref, mandateId, judged, now) {
      const verdict = await verdictOf(ref, mandateId, judged, now);
      enforce(verdict);
      const { opening, notional } = verdict;
      return opening > 0 ? { mandateId, opening, notional } : {};
    },
    record: (ref, purpose, at, usage = {}) =>
      store.recordSignature({
        ref,
        purpose,
        at,
        mandateId: usage.mandateId ?? null,
        opening: usage.opening ?? 0,
        notional: usage.notional ?? 0n,
        amount: 0n,
      }),
  };
}
