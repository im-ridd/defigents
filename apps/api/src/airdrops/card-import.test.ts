import { describe, expect, it } from 'vitest';
import { cardImport, newUpdates, withTaskIds } from './card-import.ts';

const KEPT = '00000000-0000-4000-8000-000000000001';

const parsed = cardImport.parse({
  card: {
    name: 'Example',
    ticker: null,
    category: 'points_program',
    status: 'farming',
    chains: [],
    raisedUsd: null,
    backers: [],
    cost: null,
    why: 'Why.',
    links: [{ label: 'Site', url: 'https://example.com' }],
    deadlines: [],
    sourceUrl: null,
    defillama: null,
    coingecko: null,
    contracts: [],
    tasks: [
      { title: 'Deposit', url: null, repeat: 'once' },
      { title: 'Trade daily', url: null, repeat: 'daily', kind: 'trading' },
    ],
  },
  updates: [
    { postedAt: '2026-12-01T10:00:00Z', text: 'Season 1 started', sourceUrl: 'https://t.me/c/1' },
    { postedAt: '2026-12-02T10:00:00Z', text: 'New line', sourceUrl: null },
  ],
});

describe('card import', () => {
  it('fills the defaults of a card written by hand: no state (kept), no referral, links and tasks of no kind', () => {
    expect(parsed.card.published).toBeUndefined();
    expect(parsed.card.referral).toBeNull();
    expect(parsed.card.links[0]?.kind).toBe('other');
    expect(parsed.card.tasks[0]?.kind).toBe('other');
    expect(parsed.logo).toBeNull();
  });

  it('keeps the id of a task with the same title, so what workspaces checked stays checked', () => {
    const card = withTaskIds(parsed.card, { tasks: [{ id: KEPT, title: 'deposit ' }], updates: [] });
    expect(card.tasks.map((t) => t.id)).toEqual([KEPT, undefined]);
  });

  it('adds only the timeline lines the card does not have, by post or by text', () => {
    const existing = { tasks: [], updates: [{ text: 'Other text', sourceUrl: 'https://t.me/c/1' }] };
    expect(newUpdates(parsed.updates, existing).map((u) => u.text)).toEqual(['New line']);
    const byText = { tasks: [], updates: [{ text: 'new line', sourceUrl: null }] };
    expect(newUpdates(parsed.updates, byText).map((u) => u.text)).toEqual(['Season 1 started']);
  });
});
