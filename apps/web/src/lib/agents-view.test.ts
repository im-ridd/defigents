import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  agentHref,
  avatarColors,
  avatarSeed,
  chainInitials,
  chainLogo,
  heldNetworks,
  multiplyDecimals,
  receiveAddresses,
  subtractDecimals,
  walletGlance,
} from './agents-view.ts';

const EVM = `0x${'ab'.repeat(20)}`;
const SOLANA = 'So11111111111111111111111111111111111111112';

describe('agentHref', () => {
  it('opens the page of one managed wallet', () => {
    expect(agentHref('5b0c')).toBe('/agents/wallet?id=5b0c');
  });
});

describe('avatarColors', () => {
  it('gives the same address the same colours, whatever its case', () => {
    expect(avatarColors(EVM)).toEqual(avatarColors(EVM.toUpperCase()));
  });

  it('gives different addresses different colours, two hues apart', () => {
    const [first, second] = avatarColors(EVM);
    expect(first).not.toBe(second);
    expect(avatarColors(SOLANA)).not.toEqual(avatarColors(EVM));
    expect(first).toMatch(/^hsl\(\d+ 80% 60%\)$/u);
  });
});

describe('avatarSeed', () => {
  it('takes the EVM address, then Solana, then the id', () => {
    expect(avatarSeed({ id: 'w', evmAddress: EVM, solanaAddress: SOLANA })).toBe(EVM);
    expect(avatarSeed({ id: 'w', evmAddress: null, solanaAddress: SOLANA })).toBe(SOLANA);
    expect(avatarSeed({ id: 'w', evmAddress: null, solanaAddress: null })).toBe('w');
  });
});

describe('the logo of a network', () => {
  it('is one of our files, for the networks managed wallets live on', () => {
    const solana = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
    const bitcoin = 'bip122:000000000019d6689c085ae165831e93';
    const litecoin = 'bip122:12a765e31ffd4059bada1e25190f6e98';
    for (const id of ['eip155:1', 'eip155:8453', 'eip155:42161', solana, bitcoin, litecoin, 'tron:728126428']) {
      const path = chainLogo(id);
      expect(existsSync(new URL(`../../public${path ?? '/missing'}`, import.meta.url))).toBe(true);
    }
    expect(chainLogo('eip155:999999')).toBeUndefined();
  });

  it('gives way to its initials when there is none', () => {
    expect([chainInitials('Zora Network'), chainInitials('—')]).toEqual(['ZO', '?']);
  });
});

describe('heldNetworks', () => {
  it('keeps the networks with some value', () => {
    const byChain = [
      { chainId: 'eip155:8453', name: 'Base', valueUsd: '12.5' },
      { chainId: 'eip155:1', name: 'Ethereum', valueUsd: '0' },
      { chainId: 'eip155:10', name: 'Optimism', valueUsd: '0.00' },
    ];
    expect(heldNetworks({ byChain }).map((c) => c.name)).toEqual(['Base']);
  });
});

describe('multiplyDecimals', () => {
  it('multiplies exactly and cuts to cents', () => {
    expect(multiplyDecimals('0.1', '3')).toBe('0.30');
    expect(multiplyDecimals('1.23456789', '3456.78')).toBe('4267.62');
    expect(multiplyDecimals('2', '0.004')).toBe('0.00');
    expect(multiplyDecimals('123456789012345678.123456789', '1')).toBe('123456789012345678.12');
  });

  it('keeps the sign and writes other precisions', () => {
    expect(multiplyDecimals('-1.5', '2')).toBe('-3.00');
    expect(multiplyDecimals('-0.001', '2')).toBe('0.00');
    expect(multiplyDecimals('1.5', '2', 0)).toBe('3');
    expect(multiplyDecimals('7', '3', 4)).toBe('21.0000');
  });
});

describe('subtractDecimals', () => {
  it('subtracts exactly, whatever the decimals of each', () => {
    expect(subtractDecimals('0.3', '0.1')).toBe('0.2');
    expect(subtractDecimals('125', '100.000001')).toBe('24.999999');
    expect(subtractDecimals('1', '1.5')).toBe('-0.5');
    expect(subtractDecimals('7', '3')).toBe('4');
    expect(subtractDecimals('123456789012345678.000000000000000002', '0.000000000000000001')).toBe(
      '123456789012345678.000000000000000001',
    );
  });
});

describe('receiveAddresses', () => {
  it('lists one address per family the wallet has', () => {
    expect(receiveAddresses({ evmAddress: EVM, solanaAddress: SOLANA }).map((a) => [a.label, a.address])).toEqual([
      ['EVM', EVM],
      ['Solana', SOLANA],
    ]);
    expect(receiveAddresses({ evmAddress: null, solanaAddress: null })).toEqual([]);
  });
});

describe('walletGlance', () => {
  const asset = (chainId: string, valueUsd: string, change: string | null, wallets: [string, string][]) => ({
    chainId,
    valueUsd,
    change24hUsd: change,
    wallets: wallets.map(([walletId, value]) => ({ walletId, amount: '1', valueUsd: value })),
  });
  const portfolio = {
    byChain: [
      { chainId: 'eip155:8453', name: 'Base', valueUsd: '150' },
      { chainId: 'eip155:42161', name: 'Arbitrum', valueUsd: '40' },
    ],
    assets: [
      asset('eip155:42161', '40', '-4', [['mine', '40']]),
      // Half of it is another managed wallet's: half of the change is ours.
      asset('eip155:8453', '150', '10', [
        ['mine', '75'],
        ['other', '75'],
      ]),
      asset('eip155:1', '30', '3', [['other', '30']]),
    ],
  } as unknown as Parameters<typeof walletGlance>[0];

  it('lists the networks it holds value on, the largest first, and its share of the change', () => {
    const glance = walletGlance(portfolio, new Set(['mine']));
    expect(glance.chains.map((c) => c.name)).toEqual(['Base', 'Arbitrum']);
    expect(glance.changeUsd).toBe(1);
  });

  it('has no change and no networks when it holds nothing', () => {
    expect(walletGlance(portfolio, new Set(['none']))).toEqual({ chains: [], changeUsd: null });
  });
});
