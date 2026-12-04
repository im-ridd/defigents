import { decimal, type DecimalString } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { FeeRow } from './fee-repository.ts';
import { networkFees, type FeesInput } from './fees.ts';

const ETH = 'eip155:1/slip44:60';
const ARB_ETH = 'eip155:42161/slip44:60';
const SOL = 'solana:mainnet/slip44:501';
const NOW = new Date('2026-04-15T12:00:00Z');

const fee = (
  chainId: string,
  chainName: string,
  ts: string,
  raw: string,
  feeAssetId: string,
  failed = false,
): FeeRow => ({
  chainId,
  chainName,
  ts: new Date(ts),
  failed,
  fee: raw,
  feeAssetId,
});

/** ETH at 2,000 until March, 3,000 after; SOL never priced. */
function input(rows: FeeRow[]): FeesInput {
  const priceAt = (assetId: string, at: Date): DecimalString | undefined => {
    if (assetId === SOL) return undefined;
    return decimal(at < new Date('2026-03-01T00:00:00Z') ? '2000' : '3000');
  };
  return {
    rows,
    decimals: new Map([
      [ETH, 18],
      [ARB_ETH, 18],
      [SOL, 9],
    ]),
    priceAt,
    now: NOW,
  };
}

describe('network fees', () => {
  it('is empty without fees', () => {
    expect(networkFees(input([]))).toEqual({
      totalUsd: '0',
      transactions: 0,
      averageUsd: null,
      last30DaysUsd: '0',
      failed: { valueUsd: '0', transactions: 0 },
      unpriced: 0,
      since: null,
      networks: [],
      months: [],
    });
  });

  it('values each fee at the price of its day, per network and per month, months without fees at zero', () => {
    const result = networkFees(
      input([
        // 0.001 ETH at 2,000 = 2; 0.0005 ETH at 2,000 = 1 (failed); 0.002 ETH at 3,000 = 6; 0.0001 on Arbitrum at 3,000 = 0.3.
        fee('eip155:1', 'Ethereum', '2026-01-10T00:00:00Z', '1000000000000000', ETH),
        fee('eip155:1', 'Ethereum', '2026-01-20T00:00:00Z', '500000000000000', ETH, true),
        fee('eip155:1', 'Ethereum', '2026-04-01T00:00:00Z', '2000000000000000', ETH),
        fee('eip155:42161', 'Arbitrum One', '2026-04-10T00:00:00Z', '100000000000000', ARB_ETH),
      ]),
    );
    expect(result).toMatchObject({
      totalUsd: '9.3',
      transactions: 4,
      averageUsd: '2.325',
      last30DaysUsd: '6.3',
      failed: { valueUsd: '1', transactions: 1 },
      unpriced: 0,
      since: '2026-01-10T00:00:00.000Z',
    });
    expect(result.networks).toEqual([
      { chainId: 'eip155:1', name: 'Ethereum', valueUsd: '9', share: '96.77', transactions: 3 },
      { chainId: 'eip155:42161', name: 'Arbitrum One', valueUsd: '0.3', share: '3.23', transactions: 1 },
    ]);
    expect(result.months).toEqual([
      { month: '2026-01', valueUsd: '3' },
      { month: '2026-02', valueUsd: '0' },
      { month: '2026-03', valueUsd: '0' },
      { month: '2026-04', valueUsd: '6.3' },
    ]);
  });

  it('counts fees without a price apart, and leaves them out of every value', () => {
    const result = networkFees(
      input([
        fee('solana:mainnet', 'Solana', '2026-04-01T00:00:00Z', '5000', SOL),
        fee('eip155:1', 'Ethereum', '2026-04-02T00:00:00Z', '1000000000000000', ETH),
      ]),
    );
    expect(result).toMatchObject({ totalUsd: '3', transactions: 2, averageUsd: '3', unpriced: 1 });
    expect(result.networks.map((n) => [n.name, n.valueUsd, n.transactions])).toEqual([
      ['Ethereum', '3', 1],
      ['Solana', '0', 1],
    ]);
  });

  it('keeps a tenth of a cent of tiny fees', () => {
    const result = networkFees(input([fee('eip155:1', 'Ethereum', '2026-04-02T00:00:00Z', '200000000000', ETH)]));
    // 0.0000002 ETH at 3,000 = 0.0006.
    expect(result.totalUsd).toBe('0.0006');
    expect(result.averageUsd).toBe('0.0006');
  });
});
