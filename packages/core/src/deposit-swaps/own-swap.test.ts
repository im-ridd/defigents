import { describe, expect, it } from 'vitest';
import { DEPOSIT_SWAP_COINS } from './coins.ts';
import {
  canSendGas,
  isOwnSwapChain,
  lookAtOwnSwapIn,
  nextOwnSwapStep,
  OWN_SWAP_SOLANA,
  type OwnHoldings,
  type OwnSwap,
  type OwnTransaction,
} from './own-swap.ts';

const { usdcArbitrum, ethArbitrum, usdcSolana, sol } = DEPOSIT_SWAP_COINS;
const START = Date.UTC(2026, 11, 30, 10);
const at = (minutes: number): Date => new Date(START + minutes * 60_000);
const NOTHING: OwnHoldings = { sell: 0n, buy: 0n, native: 0n, accounts: 0 };

const swapOf = (over: Partial<OwnSwap> = {}): OwnSwap => ({
  chain: 'eip155:42161' as OwnSwap['chain'],
  sell: usdcArbitrum.asset,
  buy: ethArbitrum.asset,
  sellAmount: 30_000_000n,
  keeps: null,
  repays: 0n,
  fromGasWallet: false,
  expiresAt: at(60),
  watchUntil: at(60 * 24 * 30),
  seenAt: null,
  missedAt: null,
  ignored: 0n,
  transactions: [],
  ...over,
});
const sent = (over: Partial<OwnTransaction>): OwnTransaction => ({
  purpose: 'swap',
  status: 'confirmed',
  amount: 30_000_000n,
  fee: 0n,
  before: null,
  hash: '0x1',
  sentAt: at(2),
  endedAt: over.status === 'pending' ? null : at(2),
  ...over,
});
const holds = (sell: bigint, over: Partial<OwnHoldings> = {}): OwnHoldings => ({ ...NOTHING, sell, ...over });
const FULL = holds(30_000_000n);

describe('the next step of a swap through an address of ours', () => {
  it('waits for the deposit, then for it to settle, then swaps', () => {
    expect(nextOwnSwapStep(swapOf(), NOTHING, at(1))).toEqual({ do: 'wait', stage: 'waiting' });
    const seen = swapOf({ seenAt: at(5) });
    expect(nextOwnSwapStep(seen, FULL, at(5.1))).toEqual({ do: 'wait', stage: 'received' });
    expect(nextOwnSwapStep(seen, FULL, at(5.2))).toEqual({ do: 'swap' });
    expect(nextOwnSwapStep(seen, holds(31_000_000n), at(5.2))).toEqual({ do: 'swap' });
  });

  it('sends the deposit itself, once, when it comes from the gas wallet', () => {
    const ours = (transactions: OwnTransaction[] = []) => swapOf({ fromGasWallet: true, transactions });
    const fund = (status: OwnTransaction['status']) => sent({ purpose: 'fund', status });
    expect(nextOwnSwapStep(ours(), NOTHING, at(1))).toEqual({ do: 'fund' });
    expect(nextOwnSwapStep(ours([fund('pending')]), NOTHING, at(1))).toMatchObject({ do: 'follow' });
    // The balance may lag behind.
    expect(nextOwnSwapStep(ours([fund('confirmed')]), NOTHING, at(3))).toEqual({ do: 'wait', stage: 'waiting' });
    for (const lost of ['failed', 'dropped'] as const) {
      expect(nextOwnSwapStep(ours([fund(lost)]), NOTHING, at(3))).toEqual({ do: 'rest', stage: 'expired' });
    }
    expect(nextOwnSwapStep(ours(), NOTHING, at(60))).toEqual({ do: 'rest', stage: 'expired' });
    const arrived = { ...ours([fund('confirmed')]), seenAt: at(3) };
    expect(nextOwnSwapStep(arrived, FULL, at(4))).toEqual({ do: 'swap' });
  });

  it('gives a deposit that is too small ten minutes, then sends back what arrived', () => {
    const short = swapOf({ seenAt: at(5) });
    expect(nextOwnSwapStep(short, holds(29_999_999n), at(14.9))).toEqual({ do: 'wait', stage: 'incomplete' });
    expect(nextOwnSwapStep(short, holds(29_999_999n), at(15))).toEqual({ do: 'refund', trouble: 'wrong-amount' });
    expect(nextOwnSwapStep(short, FULL, at(14.9))).toEqual({ do: 'swap' });
  });

  it('looks for the minimum for ten minutes, then sends the deposit back', () => {
    const missed = swapOf({ seenAt: at(5), missedAt: at(6) });
    expect(nextOwnSwapStep(missed, FULL, at(15.9))).toEqual({ do: 'swap' });
    expect(nextOwnSwapStep(missed, FULL, at(16))).toEqual({ do: 'refund', trouble: 'price-moved' });
  });

  it('never swaps what arrives too late', () => {
    expect(nextOwnSwapStep(swapOf(), NOTHING, at(60))).toEqual({ do: 'rest', stage: 'expired' });
    expect(nextOwnSwapStep(swapOf({ seenAt: at(59.9) }), FULL, at(60))).toEqual({ do: 'refund', trouble: 'too-late' });
  });

  describe('with a part for us', () => {
    const keeps = { amount: 40_000n, to: 'us' };
    const swapped = (...transactions: OwnTransaction[]): OwnSwap =>
      swapOf({ seenAt: at(1), keeps, transactions: [sent({}), ...transactions] });
    const fee = (status: OwnTransaction['status']): OwnTransaction => sent({ purpose: 'fee', status, endedAt: at(2) });
    const send = { do: 'fee', amount: 40_000n, to: 'us' };

    it('sends it once the swap went through, then sends back what is left', () => {
      expect(nextOwnSwapStep(swapped(), holds(40_000n), at(3))).toEqual(send);
      expect(nextOwnSwapStep(swapped(), holds(5_040_000n), at(3))).toEqual(send);
      expect(nextOwnSwapStep(swapped(), holds(39_999n), at(3))).toEqual({ ...send, amount: 39_999n });
      const paid = swapped(fee('confirmed'));
      expect(nextOwnSwapStep(paid, holds(5_000_000n), at(3))).toEqual({ do: 'refund', trouble: null });
      expect(nextOwnSwapStep(paid, NOTHING, at(3))).toEqual({ do: 'rest', stage: 'delivered' });
    });

    it('waits until whoever receives was paid, where that is a second step', () => {
      const solana = { chain: OWN_SWAP_SOLANA as OwnSwap['chain'], sell: usdcSolana.asset, buy: usdcArbitrum.asset };
      const both = holds(40_000n, { buy: 9n });
      expect(nextOwnSwapStep({ ...swapped(), ...solana }, both, at(3))).toMatchObject({ do: 'deliver' });
      const delivered = { ...swapped(sent({ purpose: 'deliver' })), ...solana };
      expect(nextOwnSwapStep(delivered, holds(40_000n), at(3))).toEqual(send);
      // Signed once: what the network lost cannot be signed again.
      const lost = { ...swapped(sent({ purpose: 'deliver' }), fee('dropped')), ...solana };
      expect(nextOwnSwapStep(lost, holds(40_000n), at(3))).toEqual({ do: 'refund', trouble: null });
    });

    it('tries again only what never went through, three times', () => {
      expect(nextOwnSwapStep(swapped(fee('dropped')), holds(40_000n), at(3))).toEqual(send);
      for (const over of [[fee('failed')], [fee('dropped'), fee('dropped'), fee('dropped')]]) {
        expect(nextOwnSwapStep(swapped(...over), holds(40_000n), at(3))).toEqual({ do: 'refund', trouble: null });
      }
    });

    describe('and the gas apart, for the gas wallet', () => {
      const both = (...transactions: OwnTransaction[]): OwnSwap => ({ ...swapped(...transactions), repays: 9_000n });
      const repaid = (status: OwnTransaction['status']): OwnTransaction => sent({ purpose: 'repay', status });
      const held = holds(49_000n);
      const back = { do: 'refund', trouble: null };

      it('takes the gas first, then our part, then sends back what is left', () => {
        expect(nextOwnSwapStep(both(), held, at(3))).toEqual({ do: 'repay', amount: 9_000n });
        expect(nextOwnSwapStep(both(), holds(8_999n), at(3))).toEqual({ do: 'repay', amount: 8_999n });
        expect(nextOwnSwapStep(both(repaid('confirmed')), holds(40_000n), at(3))).toEqual(send);
        expect(nextOwnSwapStep(both(repaid('confirmed'), fee('confirmed')), holds(5n), at(3))).toEqual(back);
      });

      it('goes on with the one when the other cannot be had', () => {
        expect(nextOwnSwapStep(both(repaid('failed')), held, at(3))).toEqual(send);
        expect(nextOwnSwapStep(both(repaid('failed'), fee('confirmed')), holds(9_000n), at(3))).toEqual(back);
        expect(nextOwnSwapStep(both(), held, at(3), ['repay'])).toEqual(send);
        expect(nextOwnSwapStep(both(), held, at(3), ['fee'])).toEqual({ do: 'repay', amount: 9_000n });
        expect(nextOwnSwapStep(both(), held, at(3), ['repay', 'fee'])).toEqual(back);
      });

      it('takes neither of a deposit that goes back', () => {
        const late = swapOf({ seenAt: at(59.9), keeps, repays: 9_000n });
        expect(nextOwnSwapStep(late, FULL, at(60))).toEqual({ do: 'refund', trouble: 'too-late' });
      });
    });

    it('takes nothing of a deposit that goes back', () => {
      const late = swapOf({ seenAt: at(59.9), keeps });
      expect(nextOwnSwapStep(late, FULL, at(60))).toEqual({ do: 'refund', trouble: 'too-late' });
      const refunded = swapOf({ seenAt: at(1), keeps, transactions: [sent({ purpose: 'refund' })] });
      expect(nextOwnSwapStep(refunded, holds(9n), at(3))).toEqual({ do: 'refund', trouble: null });
    });
  });

  describe('with gas left at the end', () => {
    const gas = sent({ purpose: 'gas', amount: 1000n });
    const swapped = sent({ fee: 300n });
    const done = (...transactions: OwnTransaction[]) => swapOf({ seenAt: at(1), transactions });
    const holdsGas = (native: bigint) => ({ ...NOTHING, native });
    const all = { do: 'sweep', amount: undefined };
    const rest = { do: 'rest', stage: 'delivered' };

    it('takes it back once the rest is done, after a swap or a refund', () => {
      expect(nextOwnSwapStep(done(gas, swapped), holdsGas(700n), at(3))).toEqual(all);
      const refund = done(gas, sent({ purpose: 'refund', fee: 300n }));
      expect(nextOwnSwapStep(refund, holdsGas(700n), at(3))).toEqual(all);
      // The balance may still be moving.
      expect(nextOwnSwapStep(refund, holdsGas(700n), at(2.05))).toEqual({ do: 'rest', stage: 'refunded' });
      expect(nextOwnSwapStep(done(gas, swapped), { ...holdsGas(700n), sell: 5n }, at(3))).toMatchObject({
        do: 'refund',
      });
    });

    it('takes only what we sent, and nothing where the deposit paid for itself', () => {
      expect(nextOwnSwapStep(done(gas, swapped), holdsGas(770n), at(3))).toEqual(all);
      expect(nextOwnSwapStep(done(gas, swapped), holdsGas(771n), at(3))).toEqual({ ...all, amount: 700n });
      expect(nextOwnSwapStep(done(swapped), holdsGas(771n), at(3))).toEqual(rest);
      expect(nextOwnSwapStep(done(gas, swapped), NOTHING, at(3))).toEqual(rest);
      const coin = { ...done(gas, swapped), sell: ethArbitrum.asset, buy: usdcArbitrum.asset };
      expect(nextOwnSwapStep(coin, holdsGas(700n), at(3))).toEqual(rest);
    });

    it('is done once, again only if the network never took it, and for three days', () => {
      const tried = (status: OwnTransaction['status']) => done(gas, swapped, sent({ purpose: 'sweep', status }));
      for (const over of ['confirmed', 'failed'] as const) {
        expect(nextOwnSwapStep(tried(over), holdsGas(700n), at(3))).toEqual(rest);
      }
      expect(nextOwnSwapStep(tried('dropped'), holdsGas(700n), at(3))).toEqual(all);
      const days = 24 * 60;
      expect(nextOwnSwapStep(done(gas, swapped), holdsGas(700n), at(3 * days + 59))).toEqual(all);
      expect(nextOwnSwapStep(done(gas, swapped), holdsGas(700n), at(3 * days + 60))).toEqual(rest);
    });
  });

  describe('with token accounts to open and to close', () => {
    const onSolana = (over: Partial<OwnSwap> = {}) =>
      swapOf({ chain: OWN_SWAP_SOLANA as OwnSwap['chain'], sell: usdcSolana.asset, buy: sol.asset, ...over });
    const waiting = { do: 'wait', stage: 'waiting' };
    const open = (accounts: number, native = 0n): OwnHoldings => ({ ...NOTHING, accounts, native });
    const account = (status: OwnTransaction['status'] = 'confirmed') => sent({ purpose: 'account', status });
    const swept = (status: OwnTransaction['status']) => sent({ purpose: 'sweep', status });
    const all = { do: 'sweep', amount: undefined };

    it('opens the one of the deposit at once, and never twice', () => {
      expect(nextOwnSwapStep(onSolana(), NOTHING, at(0.1))).toEqual({ do: 'account' });
      for (const status of ['confirmed', 'failed', 'dropped'] as const) {
        expect(nextOwnSwapStep(onSolana({ transactions: [account(status)] }), NOTHING, at(3))).toEqual(waiting);
      }
      // Whoever sends was faster, or has had the time to be.
      expect(nextOwnSwapStep(onSolana(), open(1), at(0.1))).toEqual(waiting);
      expect(nextOwnSwapStep(onSolana(), NOTHING, at(5))).toEqual(waiting);
    });

    it('opens none where nothing needs it', () => {
      expect(nextOwnSwapStep(swapOf(), NOTHING, at(0.1))).toEqual(waiting);
      expect(nextOwnSwapStep(onSolana({ sell: sol.asset, buy: usdcSolana.asset }), NOTHING, at(0.1))).toEqual(waiting);
      expect(nextOwnSwapStep(onSolana({ fromGasWallet: true }), NOTHING, at(0.1))).toEqual({ do: 'fund' });
      const dust = onSolana({ seenAt: at(0.1), ignored: 5n });
      expect(nextOwnSwapStep(dust, holds(5n), at(0.2))).toEqual(waiting);
    });

    it('closes it when nobody sent anything, and tells a wrong coin all the same', () => {
      const opened = onSolana({ transactions: [account()] });
      expect(nextOwnSwapStep(opened, open(1), at(59))).toEqual(waiting);
      expect(nextOwnSwapStep(opened, open(1), at(60))).toEqual(all);
      // With the gas sent for it.
      const gas = sent({ purpose: 'gas', amount: 1000n, endedAt: at(60) });
      const helped = onSolana({ transactions: [account(), gas] });
      expect(nextOwnSwapStep(helped, open(1), at(60.05))).toEqual({ do: 'rest', stage: 'expired' });
      expect(nextOwnSwapStep(helped, open(1, 1000n), at(61))).toEqual(all);
      const wrong = { do: 'rest', stage: 'failed', trouble: 'wrong-coin' };
      expect(nextOwnSwapStep(opened, open(1, 5n), at(60))).toEqual(wrong);
      expect(nextOwnSwapStep(opened, open(0), at(60))).toEqual({ do: 'rest', stage: 'expired' });
    });

    it('closes them at the end, up to three times, as long as the address is watched', () => {
      const gas = sent({ purpose: 'gas', amount: 1000n });
      const over = [account(), gas, sent({ fee: 200n }), sent({ purpose: 'deliver', fee: 100n })];
      const done = (...more: OwnTransaction[]) => onSolana({ seenAt: at(1), transactions: [...over, ...more] });
      const rest = { do: 'rest', stage: 'delivered' };
      expect(nextOwnSwapStep(done(), open(1, 700n), at(3))).toEqual(all);
      expect(nextOwnSwapStep(done(), open(1, 5000n), at(3))).toEqual({ do: 'sweep', amount: 700n });
      expect(nextOwnSwapStep(done(swept('confirmed')), NOTHING, at(3))).toEqual(rest);
      // One of before this was done: the gas is gone, and the account is still there.
      expect(nextOwnSwapStep(done(swept('confirmed')), open(1), at(3))).toEqual(all);
      expect(nextOwnSwapStep(done(swept('confirmed')), open(1, 700n), at(3))).toEqual(rest);
      const again = done(swept('confirmed'), { ...gas, amount: 929n });
      expect(nextOwnSwapStep(again, open(1, 929n), at(3))).toEqual(all);
      expect(nextOwnSwapStep(done(swept('dropped'), swept('dropped')), open(1, 700n), at(3))).toEqual(all);
      const thrice = done(swept('dropped'), swept('failed'), swept('confirmed'));
      expect(nextOwnSwapStep(thrice, open(1), at(3))).toEqual(rest);
      const days = 24 * 60;
      expect(nextOwnSwapStep(done(), open(1, 700n), at(20 * days))).toEqual(all);
      expect(nextOwnSwapStep(done(), open(1, 700n), at(30 * days))).toEqual(rest);
    });
  });

  it('decides nothing while a transaction is on its way, whatever the address holds', () => {
    const pending = sent({ status: 'pending' });
    const swap = swapOf({ seenAt: at(1), transactions: [sent({ purpose: 'gas' }), pending] });
    for (const held of [NOTHING, FULL]) {
      expect(nextOwnSwapStep(swap, held, at(90))).toEqual({ do: 'follow', transaction: pending });
    }
  });

  it('swaps again after a transaction that failed, and never after one that went through', () => {
    const failed = swapOf({ seenAt: at(1), transactions: [sent({ status: 'failed' })] });
    expect(nextOwnSwapStep(failed, FULL, at(3))).toEqual({ do: 'swap' });
    const thrice = { ...failed, transactions: [1, 2, 3].map(() => sent({ status: 'failed' })) };
    expect(nextOwnSwapStep(thrice, FULL, at(3))).toEqual({ do: 'refund', trouble: 'other' });
    const done = swapOf({ seenAt: at(1), transactions: [sent({})] });
    // The balance may still be the one of before: it is not a new deposit.
    expect(nextOwnSwapStep(done, FULL, at(2.05))).toEqual({ do: 'wait', stage: 'swapping' });
    expect(nextOwnSwapStep(done, NOTHING, at(3))).toEqual({ do: 'rest', stage: 'delivered' });
    // What is there later was sent on top: it goes back, it is not swapped.
    expect(nextOwnSwapStep(done, FULL, at(3))).toEqual({ do: 'refund', trouble: null });
  });

  it('leaves what is not worth sending, until something is added to it', () => {
    const done = swapOf({ seenAt: at(1), ignored: 5n, transactions: [sent({})] });
    expect(nextOwnSwapStep(done, holds(5n), at(3))).toEqual({ do: 'rest', stage: 'delivered' });
    expect(nextOwnSwapStep(done, holds(6n), at(3))).toEqual({ do: 'refund', trouble: null });
    const dust = swapOf({ seenAt: at(1), ignored: 5n });
    expect(nextOwnSwapStep(dust, holds(5n), at(20))).toEqual({ do: 'wait', stage: 'waiting' });
  });

  it('sends back also what arrives after a refund', () => {
    const back = swapOf({ seenAt: at(61), transactions: [sent({ purpose: 'refund', endedAt: at(62) })] });
    expect(nextOwnSwapStep(back, FULL, at(62.05))).toEqual({ do: 'rest', stage: 'refunded' });
    expect(nextOwnSwapStep(back, NOTHING, at(70))).toEqual({ do: 'rest', stage: 'refunded' });
    expect(nextOwnSwapStep(back, FULL, at(70))).toEqual({ do: 'refund', trouble: null });
  });

  it('asks again of its own transactions when the deposit is gone and none explains it', () => {
    const gone = swapOf({ seenAt: at(1), transactions: [sent({ status: 'dropped' })] });
    expect(nextOwnSwapStep(gone, NOTHING, at(3))).toEqual({ do: 'recheck' });
  });

  it('delivers on Solana in a second step: a token whole, and SOL without the gas that was there', () => {
    const chain = OWN_SWAP_SOLANA as OwnSwap['chain'];
    const swapped = sent({ before: 4_000_000n, fee: 20_000n });
    const token = swapOf({ chain, sell: sol.asset, buy: usdcSolana.asset, seenAt: at(1), transactions: [swapped] });
    expect(nextOwnSwapStep(token, NOTHING, at(3))).toEqual({ do: 'wait', stage: 'swapping' });
    expect(nextOwnSwapStep(token, holds(9n, { buy: 7n }), at(3))).toEqual({ do: 'deliver', amount: undefined });
    const coin = { ...token, sell: usdcSolana.asset, buy: sol.asset };
    const held = { ...NOTHING, buy: 203_980_000n, native: 203_980_000n };
    expect(nextOwnSwapStep(coin, held, at(3))).toEqual({ do: 'deliver', amount: 200_000_000n });
    const delivered = { ...coin, transactions: [swapped, sent({ purpose: 'deliver' })] };
    expect(nextOwnSwapStep(delivered, NOTHING, at(2.05))).toEqual({ do: 'wait', stage: 'delivered' });
    expect(nextOwnSwapStep(delivered, { ...held, native: 3_000_000n, buy: 3_000_000n }, at(3))).toEqual({
      do: 'rest',
      stage: 'delivered',
    });
  });

  it('looks often while something may happen, seldom after, and not for ever', () => {
    const step = (swap: OwnSwap, now: Date) => lookAtOwnSwapIn(swap, nextOwnSwapStep(swap, NOTHING, now), now);
    expect(step(swapOf(), at(1))).toBe(15_000);
    expect(step(swapOf(), at(61))).toBe(600_000);
    expect(step(swapOf(), at(60 * 48))).toBe(3_600_000);
    expect(step(swapOf(), at(60 * 24 * 30))).toBeNull();
    // A deposit is never left behind, however late it is.
    const late = swapOf({ seenAt: at(60 * 24 * 30) });
    const now = at(60 * 24 * 30);
    expect(lookAtOwnSwapIn(late, nextOwnSwapStep(late, FULL, now), now)).toBe(5000);
  });

  it('stops sending gas to an address that keeps asking for it', () => {
    const gas = (status: OwnTransaction['status'], times: number) =>
      swapOf({ transactions: Array.from({ length: times }, () => sent({ purpose: 'gas', status })) });
    expect(canSendGas(gas('confirmed', 3))).toBe(true);
    expect(canSendGas(gas('confirmed', 4))).toBe(false);
    expect(canSendGas(gas('dropped', 9))).toBe(true);
  });

  it('knows the networks of the signer', () => {
    expect(['eip155:1', 'eip155:42161', OWN_SWAP_SOLANA].every(isOwnSwapChain)).toBe(true);
    expect(isOwnSwapChain('eip155:8453')).toBe(false);
  });
});

describe('a deposit of another coin', () => {
  it('is told when the time is over, for the coins that are read', () => {
    const wrong = { do: 'rest', stage: 'failed', trouble: 'wrong-coin' };
    expect(nextOwnSwapStep(swapOf(), holds(0n, { native: 5n }), at(59))).toEqual({ do: 'wait', stage: 'waiting' });
    expect(nextOwnSwapStep(swapOf(), holds(0n, { native: 5n }), at(60))).toEqual(wrong);
    expect(nextOwnSwapStep(swapOf(), holds(0n, { buy: 5n }), at(60))).toEqual(wrong);
    // Gas of ours is no deposit of anybody.
    const helped = swapOf({ transactions: [sent({ purpose: 'gas' })] });
    expect(nextOwnSwapStep(helped, holds(0n, { native: 5n }), at(60))).toEqual({ do: 'sweep', amount: undefined });
  });
});
