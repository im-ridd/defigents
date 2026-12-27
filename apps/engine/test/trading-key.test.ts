import { ARCH, ARCH_VENUE, VenueRefusedError, type SignedAccountAction, type VenueKeyBook } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { SignerRefusedError, SignerUnavailableError, type SignedApproval } from '../src/signer-client.ts';
import { KeyKeeper } from '../src/trading-key.ts';
import { FakeVenue, harness, REF, T0 } from './fakes.ts';

const ACCOUNT = 'c'.repeat(64);
const OURS = 'a'.repeat(64);
const THEIRS = 'b'.repeat(64);
const DAY_MS = 86_400_000;
const inDays = (days: number): Date => new Date(T0.getTime() + days * DAY_MS);

class ArchLike extends FakeVenue {
  override readonly venue = ARCH;
}

function setup(...held: readonly [address: string, days: number][]) {
  const h = harness(new ArchLike(), ARCH_VENUE);
  h.store.wallets.set(REF.walletId, {
    ...REF,
    ...{ name: 'Trading', evmAddress: null, solanaAddress: null, archAddress: ACCOUNT, paused: true },
  });
  const book: { current: VenueKeyBook; reads: number } = {
    current: { nonce: 4, keys: held.map(([address, days]) => ({ address, validUntil: inDays(days) })) },
    reads: 0,
  };
  const asked: number[] = [];
  const changed: SignedAccountAction[] = [];
  const answers: { sign: () => SignedApproval; change: () => void } = {
    sign: () => ({
      action: { type: 'approve-key', body: { agent: OURS } },
      ...{ nonce: 5, signature: 'ab'.repeat(64), signer: ACCOUNT, expiresAfter: T0.getTime() + 300_000 },
    }),
    change: () => undefined,
  };
  const attempt = <T>(work: () => T): Promise<T> => Promise.resolve().then(work);
  const keeper = new KeyKeeper(
    {
      ...h.deps,
      keySigner: {
        signRenewal: (_wallet, nonce) => {
          asked.push(nonce);
          return attempt(answers.sign);
        },
      },
      keys: {
        read: () => {
          book.reads += 1;
          return Promise.resolve(book.current);
        },
        change: (signed) => {
          changed.push(signed);
          return attempt(answers.change);
        },
      },
    },
    REF,
  );
  return { ...h, keeper, book, asked, changed, answers };
}

describe('the trading key of a venue where it expires (ADR 0060)', () => {
  it('lives on when ten days are left, also while the wallet is paused', async () => {
    const early = setup([OURS, 11]);
    await early.keeper.run();
    expect(early.asked).toEqual([]);

    const due = setup([OURS, 9.5], [THEIRS, 1]);
    await due.keeper.run();
    // The signer signs with the next number of the one the exchange tells.
    expect(due.asked).toEqual([4]);
    expect(due.changed).toMatchObject([{ account: ACCOUNT, nonce: 5, action: { type: 'approve-key' } }]);
    expect(due.store.renewedKeys).toEqual([OURS]);
    expect(due.store.keyNotices).toEqual([]);
  });

  it('is looked at every six hours', async () => {
    const h = setup([OURS, 25]);
    await h.keeper.run();
    h.at(new Date(T0.getTime() + 5 * 3_600_000));
    await h.keeper.run();
    expect(h.book.reads).toBe(1);
    h.at(new Date(T0.getTime() + 6 * 3_600_000));
    await h.keeper.run();
    expect(h.book.reads).toBe(2);
  });

  it('leaves alone the keys made elsewhere, and a wallet that never had one', async () => {
    const theirs = setup([OURS, 25], [THEIRS, 1]);
    await theirs.keeper.run();
    expect(theirs.changed).toEqual([]);

    const none = setup([THEIRS, 1]);
    none.answers.sign = () => {
      throw new SignerRefusedError('NO_TRADING_KEY', 'none yet');
    };
    await none.keeper.run();
    expect(none.changed).toEqual([]);
    expect(none.store.keyNotices).toEqual([]);
  });

  it('tells the members only when it keeps failing, and tries again in an hour', async () => {
    const first = setup([OURS, 9.9]);
    first.answers.sign = () => {
      throw new SignerUnavailableError('the signer is locked');
    };
    await expect(first.keeper.run()).rejects.toBeInstanceOf(SignerUnavailableError);
    expect(first.store.keyNotices).toEqual([]);

    const later = setup([OURS, 3]);
    later.answers.change = () => {
      throw new VenueRefusedError('rejected', 'not now');
    };
    await expect(later.keeper.run()).rejects.toBeInstanceOf(VenueRefusedError);
    expect(later.store.keyNotices).toEqual([{ venueName: 'Arch', validUntil: inDays(3), reason: 'not now' }]);
    await later.keeper.run();
    expect(later.asked).toHaveLength(1);
    later.answers.change = () => undefined;
    later.at(new Date(T0.getTime() + 3_600_000));
    await later.keeper.run();
    expect(later.store.renewedKeys).toEqual([OURS]);
  });
});
