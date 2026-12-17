import type { ManagedWalletView, PortfolioResponse, WalletSummary } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  backupFileName,
  backupText,
  dayChangeUsd,
  goalCounts,
  goalLabel,
  minutesLeft,
  passphraseProblem,
  phraseLine,
  phraseWords,
  pickPositions,
  managedValues,
  readWalletsOf,
  sumDecimals,
} from './agents.ts';

function wallet(goal: ManagedWalletView['goal'], state: ManagedWalletView['state']): ManagedWalletView {
  return {
    id: crypto.randomUUID(),
    name: 'w',
    goal,
    origin: 'created',
    state,
    evmAddress: null,
    solanaAddress: null,
    createdAt: '2026-12-11T10:00:00.000Z',
    confirmedAt: null,
    lastExportedAt: null,
    pausedAt: null,
  };
}

describe('agents helpers', () => {
  it('splits a phrase into its words, whatever the spacing', () => {
    expect(phraseWords('  alpha  bravo\ncharlie ')).toEqual(['alpha', 'bravo', 'charlie']);
  });

  it('picks two distinct positions in range, in order', () => {
    expect(pickPositions(24, () => 0)).toEqual([1, 2]);
    expect(pickPositions(24, () => 0.999)).toEqual([23, 24]);
    const values = [0.5, 0.5];
    const [a, b] = pickPositions(24, () => values.shift() ?? 0);
    expect(a).not.toBe(b);
    for (let i = 0; i < 200; i++) {
      const [x, y] = pickPositions(24);
      expect(x).toBeGreaterThanOrEqual(1);
      expect(y).toBeLessThanOrEqual(24);
      expect(x).toBeLessThan(y ?? 0);
    }
  });

  it('counts the active wallets per goal only', () => {
    const counts = goalCounts([wallet('trading', 'active'), wallet('trading', 'active'), wallet('funding', 'pending')]);
    expect(counts).toEqual([{ goal: 'trading', label: 'Trading', count: 2, valueUsd: null }]);
    expect(goalLabel('airdrops')).toBe('Airdrops');
  });

  it('counts the minutes left, never below zero', () => {
    const now = Date.parse('2026-12-11T10:00:00Z');
    expect(minutesLeft('2026-12-11T10:29:01Z', now)).toBe(30);
    expect(minutesLeft('2026-12-11T09:00:00Z', now)).toBe(0);
  });

  it('asks for a long passphrase typed twice the same', () => {
    expect(passphraseProblem('short', 'short')).toMatch(/16/);
    expect(passphraseProblem('a'.repeat(16), 'b'.repeat(16))).toMatch(/differ/);
    expect(passphraseProblem('a'.repeat(16), 'a'.repeat(16))).toBeNull();
  });

  it('copies a phrase in order on one line, as wallet apps take it', () => {
    expect(phraseLine(' alpha\n bravo  charlie ')).toBe('alpha bravo charlie');
  });

  it('writes a backup with the words numbered in order, or the single key', () => {
    const text = backupText('Main', 'alpha bravo charlie');
    expect(text).toContain(' 1. alpha\n 2. bravo\n 3. charlie');
    expect(text).toContain('On one line:\nalpha bravo charlie');
    expect(backupText('Key', '0xabc')).toContain('Private key:\n0xabc');
    expect(backupFileName('Airdrop farming #1!')).toBe('defigents-airdrop-farming-1-backup.txt');
    expect(backupFileName('???')).toBe('defigents-wallet-backup.txt');
  });
});

function readWallet(id: string, managedWalletId: string | null): WalletSummary {
  return {
    id,
    family: 'eip155',
    address: `0x${id}`,
    label: 'w',
    tags: [],
    createdAt: '2026-12-11T10:00:00.000Z',
    chainsCheckedAt: null,
    activeChains: [],
    lastSnapshotAt: null,
    historyPending: [],
    managedWalletId,
  };
}

describe('values of the wallets of Agents (1b)', () => {
  it('adds decimal values exactly', () => {
    expect(sumDecimals(['0.1', '0.2'])).toBe('0.3');
    expect(sumDecimals(['1234.5678', '-34.5678', '0'])).toBe('1200');
    expect(sumDecimals(['-0.05', '0.01'])).toBe('-0.04');
    expect(sumDecimals([])).toBe('0');
    expect(sumDecimals(['99999999999999999999.99', '0.01'])).toBe('100000000000000000000');
  });

  it('values each managed wallet and each goal from its read wallets', () => {
    const trading = { ...wallet('trading', 'active'), id: 'm1' };
    const airdrops = { ...wallet('airdrops', 'active'), id: 'm2' };
    const wallets = [readWallet('a', 'm1'), readWallet('b', 'm1'), readWallet('c', null), readWallet('d', 'm2')];
    expect([...readWalletsOf(wallets).keys()]).toEqual(['m1', 'm2']);
    const byWallet: PortfolioResponse['byWallet'] = [
      { walletId: 'a', label: 'w', valueUsd: '10.5' },
      { walletId: 'b', label: 'w', valueUsd: '4.5' },
      { walletId: 'c', label: 'w', valueUsd: '1000' },
    ];
    // The perp account counts in its wallet (3-10f).
    const venues: PortfolioResponse['venues'] = [
      { managedWalletId: 'm1', venue: 'venue:hyperliquid', valueUsd: '20.25', at: '2026-12-16T22:00:00.000Z' },
    ];
    const values = managedValues({ byWallet, venues }, wallets);
    expect(values).toEqual(
      new Map([
        ['m1', '35.25'],
        ['m2', '0'],
      ]),
    );
    expect(goalCounts([trading, airdrops], values).map((g) => [g.goal, g.valueUsd])).toEqual([
      ['trading', '35.25'],
      ['airdrops', '0'],
    ]);
  });

  it('sums the 24h change of the coins that have one', () => {
    const coin = (change: string | null) => ({ change24hUsd: change }) as PortfolioResponse['coins'][number];
    expect(dayChangeUsd([coin('1.25'), coin(null), coin('-0.25')])).toBe('1');
  });
});
