import { describe, expect, it } from 'vitest';
import { chainState, operatorScans, type ScanRow } from './operator-scans.ts';

const base: ScanRow = {
  tenantId: '00000000-0000-4000-8000-0000000000b1',
  tenantName: 'Bob workspace',
  ownerName: 'Bob',
  walletId: '00000000-0000-4000-8000-0000000000a1',
  walletLabel: 'Phantom',
  family: 'solana',
  managed: false,
  walletCreatedAt: new Date('2026-12-05T10:00:00Z'),
  chainsCheckedAt: new Date('2026-12-05T10:01:00Z'),
  lastSnapshotAt: new Date('2026-12-05T10:02:00Z'),
  chainId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
  chainName: 'Solana',
  historyComplete: false,
  historyError: null,
  historyUpdatedAt: new Date('2026-12-05T10:05:00Z'),
  historySyncedAt: null,
  transactions: 120,
};

describe('operator scans', () => {
  const now = Date.parse('2026-12-05T10:30:00Z');
  it('tells where each history stands', () => {
    const found = { chainsCheckedAt: new Date('2026-12-05T10:01:00Z') };
    expect(chainState({ ...found, historyComplete: null, historyError: null }, now)).toBe('not-started');
    // Hours after the networks were found, still no step: a network the app reads no history of.
    expect(chainState({ ...found, historyComplete: null, historyError: null }, now + 7_200_000)).toBe('none');
    expect(chainState({ ...found, historyComplete: false, historyError: null }, now)).toBe('reading');
    expect(chainState({ ...found, historyComplete: false, historyError: 'HTTP 429' }, now)).toBe('failing');
    expect(chainState({ ...found, historyComplete: true, historyError: null }, now)).toBe('complete');
  });

  it('groups the networks under their wallet; a wallet not checked yet has none', () => {
    const fresh: ScanRow = {
      ...base,
      walletId: '00000000-0000-4000-8000-0000000000a2',
      walletLabel: 'New',
      chainsCheckedAt: null,
      lastSnapshotAt: null,
      chainId: null,
      chainName: null,
      historyComplete: null,
      historyUpdatedAt: null,
      transactions: 0,
    };
    const result = operatorScans(
      [base, { ...base, chainId: 'eip155:1', chainName: 'Ethereum', historyComplete: true, transactions: 3 }, fresh],
      now,
    );
    expect(result.wallets).toHaveLength(2);
    expect(result.wallets[0]?.chains.map((c) => [c.name, c.state, c.transactions])).toEqual([
      ['Solana', 'reading', 120],
      ['Ethereum', 'complete', 3],
    ]);
    expect(result.wallets[1]).toMatchObject({ label: 'New', lastSnapshotAt: null, chains: [] });
  });
});
