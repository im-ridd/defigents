import { describe, expect, it } from 'vitest';
import { scanText } from './scan-text.ts';

describe('scanText', () => {
  it('tells a first check, then the networks whose history is being read, then nothing', () => {
    expect(scanText({ lastSnapshotAt: null, historyPending: [] })).toBe('looking for its networks and coins');
    expect(scanText({ lastSnapshotAt: '2026-12-05T10:00:00Z', historyPending: ['Solana', 'Ethereum'] })).toBe(
      'reading the history on Solana, Ethereum',
    );
    expect(scanText({ lastSnapshotAt: '2026-12-05T10:00:00Z', historyPending: [] })).toBeUndefined();
  });
});
