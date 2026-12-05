import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { assetId, evmChainId, nativeAssetId, type AssetId } from '../ids/caip.ts';
import type { LedgerMovement, LedgerTransaction } from '../ledger/model.ts';
import { evmMoves, type MoveAsset } from './evm-moves.ts';

const ETHEREUM = evmChainId(1);
const ETH = nativeAssetId(ETHEREUM, 60);
const USDC = assetId(ETHEREUM, 'erc20', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48');
const PEPE = assetId(ETHEREUM, 'erc20', '0x6982508145454ce325ddbe47a25d4ec3d2311933');
const SCAM = assetId(ETHEREUM, 'erc20', '0x000000000000000000000000000000000000dead');

const ASSETS = new Map<AssetId, MoveAsset>([
  [ETH, { decimals: 18, spam: false, price: decimal('3000') }],
  [USDC, { decimals: 6, spam: false, price: decimal('1') }],
  [PEPE, { decimals: 18, spam: false, price: undefined }],
  [SCAM, { decimals: 18, spam: true, price: decimal('5') }],
]);

function tx(kind: LedgerTransaction['kind'], movements: LedgerMovement[], status: 'success' | 'failed' = 'success') {
  return {
    chainId: ETHEREUM,
    hash: '0xabc',
    blockNumber: 1n,
    timestamp: new Date('2026-12-05T10:00:00Z'),
    status,
    movements,
    fee: null,
    feeAsset: ETH,
    counterparty: null,
    kind,
    complete: true,
    source: 'test',
  } satisfies LedgerTransaction;
}

const moves = (t: LedgerTransaction) => evmMoves(t, (a) => ASSETS.get(a));

describe('evmMoves', () => {
  it('turns a swap into "sold X, bought Y", even when the token bought has no price yet', () => {
    const swap = tx('swap', [
      { assetId: USDC, delta: -2_500_000_000n },
      { assetId: PEPE, delta: 10n ** 24n },
    ]);
    expect(moves(swap)).toEqual([
      { kind: 'swap', asset: USDC, quantity: '-2500', price: '1', value: '2500' },
      { kind: 'swap', asset: PEPE, quantity: '1000000', price: undefined, value: undefined },
    ]);
  });

  it('keeps sends and receives worth at least $100', () => {
    expect(moves(tx('receive', [{ assetId: ETH, delta: 10n ** 17n }]))).toEqual([
      { kind: 'receive', asset: ETH, quantity: '0.1', price: '3000', value: '300' },
    ]);
    expect(moves(tx('send', [{ assetId: USDC, delta: -99_990_000n }]))).toEqual([]);
  });

  it('leaves out spam, unpriced transfers, unknown assets, failures and other kinds', () => {
    expect(moves(tx('receive', [{ assetId: SCAM, delta: 10n ** 21n }]))).toEqual([]);
    expect(moves(tx('receive', [{ assetId: PEPE, delta: 10n ** 24n }]))).toEqual([]);
    const unknown = assetId(ETHEREUM, 'erc20', '0x1111111111111111111111111111111111111111');
    expect(moves(tx('receive', [{ assetId: unknown, delta: 10n ** 24n }]))).toEqual([]);
    expect(moves(tx('send', [{ assetId: ETH, delta: -(10n ** 18n) }], 'failed'))).toEqual([]);
    expect(moves(tx('contract', [{ assetId: ETH, delta: -(10n ** 18n) }]))).toEqual([]);
  });
});
