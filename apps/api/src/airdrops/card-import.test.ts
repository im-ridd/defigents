import { planCampaign } from '@defigents/api-contract';
import { CAMPAIGN_VENUES } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import { cardImport, newUpdates, withTaskIds } from './card-import.ts';

const KEPT = '00000000-0000-4000-8000-000000000001';

const GOAL = {
  volumeUsd: '2000',
  everyDays: 7,
  until: null,
  askedBy: 'us',
  campaign: 'arch',
  noPlan: null,
};

const CARD = {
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
      { title: 'Trade daily', url: null, repeat: 'daily', kind: 'trading', trading: GOAL },
    ],
  },
  updates: [
    { postedAt: '2026-12-01T10:00:00Z', text: 'Season 1 started', sourceUrl: 'https://t.me/c/1' },
    { postedAt: '2026-12-02T10:00:00Z', text: 'New line', sourceUrl: null },
  ],
};
const parsed = cardImport.parse(CARD);

describe('card import', () => {
  it('fills the defaults of a card written by hand: no state (kept), no referral, links and tasks of no kind', () => {
    expect(parsed.card.published).toBeUndefined();
    expect(parsed.card.referral).toBeNull();
    expect(parsed.card.links[0]?.kind).toBe('other');
    expect(parsed.card.tasks[0]?.kind).toBe('other');
    expect(parsed.logo).toBeNull();
  });

  it('offers a plan only for the campaigns the plans know', () => {
    expect(planCampaign.options).toEqual([...CAMPAIGN_VENUES]);
  });

  it.each([
    ['a plan and a reason for none', { ...GOAL, noPlan: 'Bots are banned.' }, 'trading'],
    ['neither of the two', { ...GOAL, campaign: null }, 'trading'],
    ['no volume', { ...GOAL, volumeUsd: '0' }, 'trading'],
    ['a volume on a task that is not trading', GOAL, 'social'],
  ])('refuses a trading task with %s', (_, trading, kind) => {
    const tasks = [{ title: 'Trade', url: null, repeat: 'weekly', kind, trading }];
    expect(cardImport.safeParse({ ...CARD, card: { ...CARD.card, tasks } }).success).toBe(false);
  });

  it('keeps the volume of a trading task, and gives none to the others', () => {
    expect(parsed.card.tasks.map((t) => t.trading)).toEqual([null, GOAL]);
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
