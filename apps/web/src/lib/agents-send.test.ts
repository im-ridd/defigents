import type {
  AssetHolding,
  ManagedWalletView,
  PortfolioResponse,
  WalletSummary,
  WithdrawalAddressView,
} from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  allowedDestinations,
  destinationLabel,
  feeCoin,
  fromBaseUnits,
  operationStatus,
  sendableAssets,
  toBaseUnits,
} from './agents-send.ts';

const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const READ_EVM = '00000000-0000-4000-8000-000000000001';
const READ_SOL = '00000000-0000-4000-8000-000000000002';
const OTHER = '00000000-0000-4000-8000-000000000003';

function holding(over: Partial<AssetHolding> & Pick<AssetHolding, 'assetId' | 'chainId'>): AssetHolding {
  return {
    symbol: 'X',
    name: null,
    logoUrl: null,
    spam: false,
    amount: '1',
    decimals: 18,
    priceUsd: null,
    valueUsd: null,
    change24hUsd: null,
    wallets: [{ walletId: READ_EVM, amount: '1', valueUsd: null }],
    ...over,
  };
}

function readWallet(id: string, family: WalletSummary['family']): WalletSummary {
  return {
    id,
    family,
    address: 'a',
    label: 'l',
    tags: [],
    createdAt: '2026-12-11T10:00:00.000Z',
    chainsCheckedAt: null,
    activeChains: [],
    lastSnapshotAt: null,
    historyPending: [],
    managedWalletId: OTHER,
  };
}

function managed(name: string, evm: string | null, sol: string | null, state: ManagedWalletView['state'] = 'active') {
  return {
    id: crypto.randomUUID(),
    name,
    goal: 'trading',
    origin: 'created',
    state,
    evmAddress: evm,
    solanaAddress: sol,
    archAddress: null,
    createdAt: '2026-12-11T10:00:00.000Z',
    confirmedAt: null,
    lastExportedAt: null,
    pausedAt: null,
  } satisfies ManagedWalletView;
}

function entry(family: WithdrawalAddressView['family'], address: string, label: string, active = true) {
  return {
    id: crypto.randomUUID(),
    family,
    address,
    label,
    walletId: null,
    activeFrom: '2026-12-11T10:00:00.000Z',
    active,
    createdAt: '2026-12-10T10:00:00.000Z',
  } satisfies WithdrawalAddressView;
}

describe('send helpers', () => {
  it('turns a typed amount into exact base units, or refuses it', () => {
    expect(toBaseUnits('1.5', 6)).toBe('1500000');
    expect(toBaseUnits('1,5', 6)).toBe('1500000');
    expect(toBaseUnits('.000001', 6)).toBe('1');
    expect(toBaseUnits('0.1', 18)).toBe('100000000000000000');
    expect(toBaseUnits(' 12 ', 0)).toBe('12');
    for (const bad of ['', '.', '0', '0.000', '1.0000001', '-1', '1e3', 'abc', '1.2.3']) {
      expect(toBaseUnits(bad, 6), bad).toBeNull();
    }
  });

  it('shows base units as an exact decimal', () => {
    expect(fromBaseUnits('1500000', 6)).toBe('1.5');
    expect(fromBaseUnits('1', 18)).toBe('0.000000000000000001');
    expect(fromBaseUnits('42', 0)).toBe('42');
    expect(fromBaseUnits('100000000000000000000', 18)).toBe('100');
  });

  it('lists what a managed wallet can send: its coins and priced tokens, no spam, no junk, no other unit', () => {
    const portfolio: Pick<PortfolioResponse, 'assets' | 'byChain'> = {
      byChain: [{ chainId: 'eip155:42161', name: 'Arbitrum', valueUsd: '1' }],
      assets: [
        holding({ assetId: 'eip155:42161/slip44:60', chainId: 'eip155:42161', symbol: 'ETH' }),
        holding({ assetId: 'eip155:42161/erc20:0xspam', chainId: 'eip155:42161', spam: true, priceUsd: '1' }),
        // An airdropped token nobody prices: not offered.
        holding({ assetId: 'eip155:42161/erc20:0xjunk', chainId: 'eip155:42161', symbol: 'CLAIM' }),
        holding({
          assetId: 'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831',
          chainId: 'eip155:42161',
          symbol: 'USDC',
          decimals: 6,
          priceUsd: '1',
          logoUrl: 'https://logos.example/usdc.png',
          wallets: [{ walletId: READ_EVM, amount: '1', valueUsd: '1' }],
        }),
        holding({
          assetId: `${SOLANA}/slip44:501`,
          chainId: SOLANA,
          symbol: 'SOL',
          decimals: 9,
          wallets: [{ walletId: READ_SOL, amount: '0.25', valueUsd: null }],
        }),
        holding({
          assetId: 'eip155:8453/slip44:60',
          chainId: 'eip155:8453',
          wallets: [{ walletId: OTHER, amount: '3', valueUsd: null }],
        }),
        holding({ assetId: 'steem:x/slip44:135', chainId: 'steem:x', decimals: null }),
        holding({ assetId: 'eip155:1/slip44:60', chainId: 'eip155:1', decimals: null }),
        holding({
          assetId: 'eip155:10/slip44:60',
          chainId: 'eip155:10',
          wallets: [{ walletId: READ_EVM, amount: '0', valueUsd: null }],
        }),
      ],
    };
    const assets = sendableAssets(portfolio, [readWallet(READ_EVM, 'eip155'), readWallet(READ_SOL, 'solana')]);
    expect(assets).toEqual([
      {
        family: 'eip155',
        chain: 'eip155:42161',
        chainName: 'Arbitrum',
        asset: 'eip155:42161/slip44:60',
        symbol: 'ETH',
        decimals: 18,
        amount: '1',
        contract: null,
        logoUrl: null,
        priceUsd: null,
        valueUsd: null,
      },
      {
        family: 'eip155',
        chain: 'eip155:42161',
        chainName: 'Arbitrum',
        asset: 'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831',
        symbol: 'USDC',
        decimals: 6,
        amount: '1',
        contract: '0xaf88d065e77c8cc2239327c5edb3a432268e5831',
        logoUrl: 'https://logos.example/usdc.png',
        priceUsd: '1',
        valueUsd: '1',
      },
      {
        family: 'solana',
        chain: SOLANA,
        chainName: SOLANA,
        asset: `${SOLANA}/slip44:501`,
        symbol: 'SOL',
        decimals: 9,
        amount: '0.25',
        contract: null,
        logoUrl: null,
        priceUsd: null,
        valueUsd: null,
      },
    ]);
  });

  it('allows the other active managed wallets and the ready book entries, each once', () => {
    const from = managed('Trading', '0xAAA', 'SolA');
    const wallets = [
      from,
      managed('Farming', '0xBBB', 'SolB'),
      managed('Pending', null, null, 'pending'),
      managed('Solana only', null, 'SolC'),
    ];
    const book = [
      entry('eip155', '0xbbb', 'Same as Farming'),
      entry('eip155', '0xCCC', 'Ledger'),
      entry('eip155', '0xDDD', 'Tomorrow', false),
      entry('solana', 'SolL', 'Phantom'),
      entry('eip155', '0xaaa', 'Itself'),
    ];
    expect(allowedDestinations(from, 'eip155', wallets, book)).toEqual([
      { address: '0xBBB', label: 'Farming', kind: 'wallet' },
      { address: '0xCCC', label: 'Ledger', kind: 'book' },
    ]);
    expect(allowedDestinations(from, 'solana', wallets, book).map((d) => d.label)).toEqual([
      'Farming',
      'Solana only',
      'Phantom',
    ]);
  });

  it('names a destination in the log', () => {
    const wallets = [managed('Farming', '0xBBB', 'SolB')];
    const book = [entry('eip155', '0xCcC', 'Ledger'), entry('solana', 'SolL', 'Phantom')];
    expect(destinationLabel('0xbbb', wallets, book)).toBe('Farming');
    expect(destinationLabel('0xccc', wallets, book)).toBe('Ledger');
    expect(destinationLabel('SolL', wallets, book)).toBe('Phantom');
    expect(destinationLabel('soll', wallets, book)).toBeUndefined();
  });

  it('knows the coin of the fees and how a status reads', () => {
    expect(feeCoin('eip155:42161')).toEqual({ symbol: 'ETH', decimals: 18 });
    expect(feeCoin('eip155:137')).toEqual({ symbol: 'POL', decimals: 18 });
    expect(feeCoin(SOLANA)).toEqual({ symbol: 'SOL', decimals: 9 });
    expect(operationStatus('sent').done).toBe(false);
    expect(operationStatus('dropped')).toMatchObject({ done: true, tone: 'bad' });
  });
});
