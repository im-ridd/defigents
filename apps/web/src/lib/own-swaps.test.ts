import { describe, expect, it } from 'vitest';
import {
  gasAddresses,
  gasText,
  keptLines,
  limitLines,
  ownSwapsText,
  refillCost,
  refillOf,
  refillProblem,
  refillWarning,
} from './own-swaps.ts';

const gas = (network: string, address: string, balance: string | null) => ({
  asset: `${network}/eth`,
  chain: network,
  network,
  symbol: 'ETH',
  decimals: 18,
  address,
  balance,
});

const CAPS = { perSwap: '500', perDay: '2000', gasPerDay: '20', fundPerDay: '50' };
const LIMITS = { ...CAPS, swappedToday: '125.5', gasToday: '0.4', fundedToday: '12' };

describe('the coins of the gas wallet, turned into gas', () => {
  const arbitrum = gas('Arbitrum', '0xa', '1');
  const usdc = {
    asset: 'Arbitrum/usdc',
    network: 'Arbitrum',
    symbol: 'USDC',
    decimals: 6,
    swaps: 1,
    gas: '1',
    fee: '0',
    sent: '0',
  };
  const ready = { state: 'ready' as const, gas: [gas('Ethereum', '0xa', '1'), arbitrum] };
  const refill = refillOf({ ...usdc, held: '60000000' }, ready)!;

  it('can be when the wallet holds some and swaps are on', () => {
    expect(refill).toMatchObject({ asset: 'Arbitrum/usdc', held: '60000000', into: { asset: 'Arbitrum/eth' } });
    expect(refillOf({ ...usdc, held: '0' }, ready)).toBeNull();
    expect(refillOf({ ...usdc, held: null }, ready)).toBeNull();
    expect(refillOf({ ...usdc, held: '1' }, { ...ready, state: 'paused' })).toBeNull();
    expect(refillOf({ ...usdc, asset: 'Arbitrum/eth', held: '1' }, ready)).toBeNull();
    expect(refillOf({ ...usdc, asset: 'Base/usdc', held: '1' }, ready)).toBeNull();
  });

  it('go within what the wallet holds and the limit of the day', () => {
    expect(refillProblem(refill, null, null, LIMITS)).toMatch(/^Type how much USDC/u);
    expect(refillProblem(refill, '60000001', '60', LIMITS)).toBe('The wallet holds 60 USDC.');
    expect(refillProblem(refill, '38000000', '38', LIMITS)).toBeNull();
    expect(refillProblem(refill, '39000000', '39', LIMITS)).toMatch(/At most \$50\.00 .* \$38\.00 are left/u);
    expect(refillProblem(refill, '39000000', null, LIMITS)).toBeNull();
  });

  it('tell what is lost, down to the smallest amounts', () => {
    expect(refillCost('0.12', '4.12')).toMatch(/^\$0\.0049/u);
    expect(refillCost('-0.3', '4.12')).toMatch(/^\$0(\.00)?$/u);
    expect(refillCost('0.12', null)).toBe('0.12%');
  });

  it('are better left there when the costs eat too much', () => {
    expect(refillWarning('1.2')).toBeNull();
    expect(refillWarning('12')).toMatch(/^12(\.00)?% of it goes in costs/u);
    expect(refillWarning(null)).toMatch(/do not know the market price/u);
  });
});

describe('the swaps we sign, for their operator', () => {
  it('asks for the phrase until one is confirmed', () => {
    const states = ['none', 'unconfirmed', 'ready', 'paused', 'locked', 'unreachable'] as const;
    expect(states.filter((state) => ownSwapsText(state).needsPhrase)).toEqual(['none', 'unconfirmed']);
    expect(states.filter((state) => ownSwapsText(state).good)).toEqual(['ready']);
  });

  it('tells an empty wallet from one that could not be read', () => {
    expect(gasText(gas('Ethereum', '0xa', '50000000000000000'))).toBe('0.05 ETH');
    expect(gasText(gas('Ethereum', '0xa', '0'))).toBe('Empty');
    expect(gasText(gas('Ethereum', '0xa', null))).toBe('Could not be read');
  });

  it('shows once an address good for more networks', () => {
    const all = [gas('Ethereum', '0xa', '1'), gas('Arbitrum', '0xa', '1'), gas('Solana', 'So', '1')];
    expect(gasAddresses(all)).toEqual([
      { address: '0xa', networks: 'Ethereum, Arbitrum' },
      { address: 'So', networks: 'Solana' },
    ]);
  });

  it('tells what came back of each coin, and the fee only once there is one', () => {
    const usdc = { asset: 'a', network: 'Arbitrum', symbol: 'USDC', decimals: 6, sent: '0' };
    const lines = keptLines([
      { ...usdc, swaps: 1, gas: '310000', fee: '0', held: '300000' },
      { ...usdc, swaps: 3, gas: '1000000', fee: '2500000', held: '0' },
      { ...usdc, swaps: 1, gas: '0', fee: '20000', held: null },
      // All of it went to the operator's wallet.
      { ...usdc, swaps: 1, gas: '0', fee: '0', sent: '5', held: '0' },
    ]);
    const line = { asset: 'a', label: 'USDC on Arbitrum' };
    expect(lines).toEqual([
      { ...line, gas: '0.31 USDC', fee: null, swaps: 'from 1 swap', held: 'wallet holds 0.3 USDC' },
      { ...line, gas: '1 USDC', fee: '2.5 USDC', swaps: 'from 3 swaps', held: 'wallet holds 0 USDC' },
      { ...line, gas: null, fee: '0.02 USDC', swaps: 'from 1 swap', held: null },
    ]);
  });

  it('tells how much of each limit is used', () => {
    expect(limitLines(LIMITS).map(({ value }) => value)).toEqual([
      '$125.50 of $2,000.00',
      '$0.40 of $20.00',
      '$12.00 of $50.00',
      '$500.00',
    ]);
  });
});
