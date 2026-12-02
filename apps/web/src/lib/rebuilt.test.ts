import { describe, expect, it } from 'vitest';
import { reasonText } from './rebuilt.ts';

describe('reasonText', () => {
  it('says what exactly does not add up', () => {
    expect(
      reasonText({
        chainName: 'Tron',
        reason: 'unexplained',
        assets: [{ symbol: 'TRX', amount: '123.4561', valueUsd: '41.15' }],
      }),
    ).toBe(
      'Tron: the balance held 123.456 TRX ($41.15) more than the transactions add up to: it came in without a transaction that can be read (staking or vote rewards, airdrops, or a transaction the provider does not list).',
    );
    expect(
      reasonText({
        chainName: 'Solana',
        reason: 'incomplete',
        assets: [{ symbol: 'USDC', amount: '-2', valueUsd: '2' }],
      }),
    ).toBe(
      'Solana: some old transactions could not be read entirely; the balance held 2 USDC ($2.00) less than the transactions add up to: it left without a transaction that can be read.',
    );
    expect(reasonText({ chainName: 'Gnosis', reason: 'no-history', assets: [] })).toMatch(/no transaction history/);
  });
});
