import { describe, expect, it } from 'vitest';
import { airdropAlerts, alertKey, rewardsView, type AlertCard, type RewardRow } from './airdrop-alerts.ts';

const NOW = new Date('2026-12-10T22:00:00Z');

const card = (over: Partial<AlertCard> = {}): AlertCard => ({
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Alpha',
  status: 'farming',
  deadlines: [],
  state: 'farming',
  ...over,
});

describe('airdropAlerts', () => {
  it('alerts a claim, a snapshot and the deadlines of the next 7 days, most urgent first', () => {
    const cards = [
      card({
        name: 'Gamma',
        id: '00000000-0000-4000-8000-000000000003',
        deadlines: [
          { what: 'Season ends', date: '2026-12-17' },
          { what: 'Too far', date: '2026-12-18' },
          { what: 'Gone', date: '2026-12-09' },
        ],
      }),
      card({ name: 'Beta', id: '00000000-0000-4000-8000-000000000002', status: 'snapshot' }),
      card({ status: 'claim', deadlines: [{ what: 'Claim closes', date: '2026-12-10' }] }),
    ];
    const alerts = airdropAlerts(cards, new Set(), NOW);
    expect(alerts.map((a) => [a.kind, a.name, a.deadline?.what ?? null])).toEqual([
      ['claim', 'Alpha', null],
      ['snapshot', 'Beta', null],
      ['deadline', 'Alpha', 'Claim closes'],
      ['deadline', 'Gamma', 'Season ends'],
    ]);
  });

  it('leaves out the cards skipped and the alerts dismissed', () => {
    const cards = [card({ status: 'claim' }), card({ id: 'x', status: 'claim', state: 'skipped' })];
    expect(airdropAlerts(cards, new Set([alertKey('claim', cards[0]!.id)]), NOW)).toEqual([]);
  });

  it('gives a deadline moved a new key', () => {
    const id = card().id;
    expect(alertKey('deadline', id, { what: 'TGE', date: '2026-12-12' })).not.toBe(
      alertKey('deadline', id, { what: 'TGE', date: '2026-12-13' }),
    );
  });
});

const row = (over: Partial<RewardRow> = {}): RewardRow => ({
  walletId: 'w1',
  walletLabel: 'Main',
  address: '0xd8da6bf26964af9d7eed9e03e53415d37aa96045',
  chainId: 'eip155:1',
  assetId: 'eip155:1/erc20:0xaaaa',
  symbol: 'ZARP',
  decimals: 18,
  claimable: '1930798206241000000',
  pending: '0',
  priceUsd: '0.5',
  checkedAt: NOW,
  ...over,
});

describe('rewardsView', () => {
  it('writes the amounts in token units and values them exactly, the biggest first', () => {
    const view = rewardsView(
      [
        row(),
        row({ symbol: 'NEW', priceUsd: null }),
        row({ symbol: 'MORPHO', claimable: '12000000', decimals: 6, pending: '500000', priceUsd: '2' }),
      ],
      new Map([['eip155:1', 'Ethereum']]),
    );
    expect(view.rewards.map((r) => [r.symbol, r.claimable, r.pending, r.valueUsd, r.chainName])).toEqual([
      ['MORPHO', '12', '0.5', '24', 'Ethereum'],
      ['ZARP', '1.930798206241', '0', '0.97', 'Ethereum'],
      ['NEW', '1.930798206241', '0', null, 'Ethereum'],
    ]);
    expect(view.rewardsValueUsd).toBe('24.97');
  });

  it('is worth nothing without rewards', () => {
    expect(rewardsView([], new Map())).toEqual({ rewards: [], rewardsValueUsd: '0' });
  });
});
