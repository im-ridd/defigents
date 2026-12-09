import { describe, expect, it } from 'vitest';
import { bodyOf, EMPTY_DRAFT } from './airdrop-draft.ts';

describe('airdrop draft', () => {
  it('turns what was typed into a card, dropping empty rows', () => {
    const body = bodyOf({
      ...EMPTY_DRAFT,
      name: ' Pacifica ',
      ticker: '$PCF',
      chains: 'Solana, ',
      raised: '12.5M',
      backers: 'Big Fund, Other',
      links: [
        { label: '', url: 'https://app.example' },
        { label: 'X', url: ' ' },
      ],
      deadlines: [
        { what: 'Snapshot', date: '2026-12-20' },
        { what: '', date: '2026-12-21' },
      ],
      tasks: [
        { id: 'a', title: 'Trade', url: '', repeat: 'weekly' },
        { title: ' ', url: '', repeat: 'once' },
      ],
    });
    expect(body.error).toBeNull();
    expect(body.body).toEqual({
      name: 'Pacifica',
      ticker: 'PCF',
      category: 'perp_dex',
      status: 'farming',
      chains: ['Solana'],
      raisedUsd: '12500000',
      backers: ['Big Fund', 'Other'],
      cost: null,
      why: '',
      links: [{ label: 'Link', url: 'https://app.example' }],
      deadlines: [{ what: 'Snapshot', date: '2026-12-20' }],
      sourceUrl: null,
      tasks: [{ id: 'a', title: 'Trade', url: null, repeat: 'weekly' }],
    });
  });

  it('says what is missing or unreadable', () => {
    expect(bodyOf(EMPTY_DRAFT)).toEqual({ body: null, error: 'The card needs a name.' });
    expect(bodyOf({ ...EMPTY_DRAFT, name: 'X', raised: 'a lot' }).body).toBeNull();
  });
});
