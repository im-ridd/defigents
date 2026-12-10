import { describe, expect, it } from 'vitest';
import type { ExtractedProject, PostExtraction } from './model.ts';
import { proposalsOf } from './proposals.ts';

const project = (name: string, extra: Partial<ExtractedProject> = {}): ExtractedProject => ({
  name,
  ticker: null,
  category: 'perp_dex',
  chains: [],
  status: 'farming',
  raisedUsd: null,
  backers: [],
  cost: null,
  tasks: [],
  deadlines: [],
  links: [],
  why: '',
  ...extra,
});

const post = (kind: PostExtraction['kind'], projects: ExtractedProject[]): PostExtraction => ({
  kind,
  summary: 'x',
  projects,
});

const CARDS = [
  { id: 'card-hyper', name: 'Hyper Lend', links: [] },
  { id: 'card-var', name: 'Variational', links: ['https://variational.io'] },
];

describe('airdrop proposals', () => {
  it('proposes nothing for market talk, whatever the model listed', () => {
    expect(proposalsOf(post('market_or_trading', [project('Bitcoin')]), '', CARDS, [])).toEqual([]);
    expect(proposalsOf(post('other', []), '', CARDS, ['card-var'])).toEqual([]);
  });

  it('updates the card of the same name and proposes a new card for the others, once each', () => {
    const drafts = proposalsOf(
      post('new_airdrop', [project('hyperlend'), project('Pacifica'), project('PACIFICA')]),
      '',
      CARDS,
      [],
    );
    expect(drafts.map((d) => [d.project.name, d.projectId])).toEqual([
      ['hyperlend', 'card-hyper'],
      ['PACIFICA', null],
    ]);
  });

  it('updates the card that is the same project under another name, by its site', () => {
    const text = 'Omni is live: https://omni.variational.io';
    const drafts = proposalsOf(
      post('airdrop_update', [project('Variational Omni', { links: ['https://omni.variational.io'] })]),
      text,
      CARDS,
      [],
    );
    expect(drafts.map((d) => d.projectId)).toEqual(['card-var']);
  });

  it('takes a reply about one project, or none, as news about the card of the answered post', () => {
    const named = proposalsOf(post('airdrop_update', [project('Variational Omni')]), '', CARDS, ['card-var']);
    expect(named.map((d) => d.projectId)).toEqual(['card-var']);
    const unnamed = proposalsOf(post('claim_or_tge', []), '', CARDS, ['card-var']);
    expect(unnamed).toMatchObject([{ projectId: 'card-var', project: { name: 'Variational', status: null } }]);
    const two = proposalsOf(post('airdrop_update', [project('A'), project('B')]), '', CARDS, ['card-var']);
    expect(two.map((d) => d.projectId)).toEqual([null, null]);
  });

  it('keeps only the links the post really has', () => {
    const text = 'Join here https://app.example/ref?code=1 now';
    const [draft] = proposalsOf(
      post('new_airdrop', [project('X', { links: ['https://app.example/ref?code=1', 'https://phish.example'] })]),
      text,
      [],
      [],
    );
    expect(draft?.project.links).toEqual(['https://app.example/ref?code=1']);
  });
});
