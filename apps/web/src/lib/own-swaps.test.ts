import { describe, expect, it } from 'vitest';
import { gasAddresses, gasText, limitLines, ownSwapsText } from './own-swaps.ts';

const gas = (network: string, address: string, balance: string | null) => ({
  chain: network,
  network,
  symbol: 'ETH',
  decimals: 18,
  address,
  balance,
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

  it('tells how much of each limit is used', () => {
    const limits = { perSwap: '500', perDay: '2000', gasPerDay: '20', swappedToday: '125.5', gasToday: '0.4' };
    expect(limitLines(limits).map(({ value }) => value)).toEqual([
      '$125.50 of $2,000.00',
      '$0.40 of $20.00',
      '$500.00',
    ]);
  });
});
