import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import type { ProtocolInfo } from './ports.ts';
import { assessProtocol } from './protocol-risk.ts';

const NOW = new Date('2026-12-03T00:00:00Z');
const monthsAgo = (months: number): Date => new Date(NOW.getTime() - months * 30.44 * 86_400_000);

const info = (over: Partial<ProtocolInfo> = {}): ProtocolInfo => ({
  slug: 'p',
  name: 'Protocol',
  category: 'Lending',
  tvlUsd: decimal('500000000'),
  tvlChange7d: decimal('1'),
  listedAt: monthsAgo(30),
  audits: 2,
  url: null,
  lastHack: null,
  ...over,
});

describe('assessProtocol', () => {
  it('keeps the curated blue chips with their own name and tab', () => {
    expect(assessProtocol('lido', info({ category: 'Liquid Staking' }), NOW)).toMatchObject({
      name: 'Lido',
      mechanism: 'staking',
      tier: 'blue-chip',
      excluded: null,
      notes: [],
    });
    expect(assessProtocol('steem-power', undefined, NOW)).toMatchObject({ tier: 'blue-chip', native: true });
  });

  it('calls established a large, old, audited protocol, its tab from the category', () => {
    expect(assessProtocol('euler-v2', info({ name: 'Euler V2' }), NOW)).toMatchObject({
      name: 'Euler V2',
      mechanism: 'lending',
      tier: 'established',
      excluded: null,
    });
    // Listed before DefiLlama recorded the date: old.
    expect(assessProtocol('x', info({ listedAt: null, category: 'Dexs' }), NOW)).toMatchObject({
      tier: 'established',
      mechanism: 'liquidity',
    });
  });

  it('shows the others as emerging, with every warning', () => {
    const young = assessProtocol(
      'x',
      info({ listedAt: monthsAgo(4), audits: 0, tvlUsd: decimal('40000000'), tvlChange7d: decimal('-30') }),
      NOW,
    );
    expect(young.tier).toBe('emerging');
    expect(young.excluded).toBeNull();
    expect(young.notes.map((n) => n.kind)).toEqual(['young', 'no-audit', 'small', 'tvl-drop']);
  });

  it('leaves out restricted assets, unknown categories, tiny and unknown protocols', () => {
    expect(assessProtocol('blackrock-buidl', info({ category: 'RWA' }), NOW).excluded).toBe('restricted');
    expect(assessProtocol('x', info({ category: 'Bridge' }), NOW).excluded).toBe('unsupported-category');
    expect(assessProtocol('x', info({ tvlUsd: decimal('5000000') }), NOW).excluded).toBe('too-small');
    expect(assessProtocol('nobody', undefined, NOW).excluded).toBe('unknown');
  });

  it('leaves out a protocol seriously hacked in the last year, blue chips too; other hacks are warnings', () => {
    const recent = { at: monthsAgo(3), lostUsd: decimal('10000000') };
    expect(assessProtocol('aave-v3', info({ lastHack: recent }), NOW).excluded).toBe('recent-hack');
    expect(assessProtocol('x', info({ lastHack: { at: monthsAgo(3), lostUsd: null } }), NOW).excluded).toBe(
      'recent-hack',
    );
    // 0.2% of the TVL: reported, not a reason to leave it out.
    const minor = assessProtocol('aave-v3', info({ lastHack: { at: monthsAgo(3), lostUsd: decimal('1000000') } }), NOW);
    expect(minor).toMatchObject({ tier: 'blue-chip', excluded: null });
    expect(minor.notes.map((n) => n.kind)).toEqual(['hack']);
    const old = assessProtocol('x', info({ lastHack: { at: monthsAgo(20), lostUsd: null } }), NOW);
    expect(old).toMatchObject({ tier: 'established', excluded: null });
    expect(old.notes.map((n) => n.kind)).toEqual(['hack']);
    expect(assessProtocol('x', info({ lastHack: { at: monthsAgo(48), lostUsd: null } }), NOW).notes).toEqual([]);
  });
});
