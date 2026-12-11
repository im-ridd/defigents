import type { ManagedWalletView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  backupFileName,
  backupText,
  goalCounts,
  goalLabel,
  minutesLeft,
  passphraseProblem,
  phraseLine,
  phraseWords,
  pickPositions,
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
    expect(counts).toEqual([{ goal: 'trading', label: 'Trading', count: 2 }]);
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
