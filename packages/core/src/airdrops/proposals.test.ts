import { describe, expect, it } from 'vitest';
import type { CardRef } from './identity.ts';
import type { PostExtraction, ReadProject } from './model.ts';
import { namedIn, proposalsOf, STALE_EVENT_MS, type ReadingContext } from './proposals.ts';

const project = (name: string, extra: Partial<ReadProject> = {}): ReadProject => ({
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
  role: 'opportunity',
  ...extra,
});

const post = (kind: PostExtraction['kind'], projects: ReadProject[]): PostExtraction => ({
  kind,
  summary: 'x',
  projects,
});

const CARDS: CardRef[] = [
  { id: 'card-hyper', name: 'Hyper Lend', links: [] },
  { id: 'card-var', name: 'Variational', links: ['https://variational.io'] },
  { id: 'card-imperial', name: 'Imperial', links: [] },
];

const NOW = new Date('2026-12-10T12:00:00Z');

const context = (text: string, extra: Partial<ReadingContext> = {}): ReadingContext => ({
  text,
  postedAt: NOW,
  now: NOW,
  cards: CARDS,
  candidates: [],
  answeredCards: [],
  ...extra,
});

const targets = (extraction: PostExtraction, ctx: ReadingContext) =>
  proposalsOf(extraction, ctx).map((d) => [d.project.name, d.projectId]);

describe('airdrop proposals', () => {
  it('proposes nothing for market talk, whatever the model listed', () => {
    expect(proposalsOf(post('market_or_trading', [project('Bitcoin')]), context('Bitcoin'))).toEqual([]);
    expect(proposalsOf(post('other', []), context('', { answeredCards: ['card-var'] }))).toEqual([]);
  });

  it('updates the card of the same name and proposes a new card for the others, once each', () => {
    const extraction = post('new_airdrop', [project('hyperlend'), project('Pacifica'), project('PACIFICA')]);
    expect(targets(extraction, context('HyperLend and Pacifica'))).toEqual([
      ['hyperlend', 'card-hyper'],
      ['PACIFICA', null],
    ]);
  });

  it('updates the card that is the same project under another name, by its site', () => {
    const text = 'Omni is live: https://omni.variational.io';
    const extraction = post('airdrop_update', [
      project('Variational Omni', { links: ['https://omni.variational.io'], role: 'news' }),
    ]);
    expect(targets(extraction, context(text))).toEqual([['Variational Omni', 'card-var']]);
  });

  it('takes a reply about one project, or none, as news about the card of the answered post', () => {
    const answered = { answeredCards: ['card-var'] };
    const named = proposalsOf(post('airdrop_update', [project('Variational Omni')]), context('', answered));
    expect(named.map((d) => d.projectId)).toEqual(['card-var']);
    const unnamed = proposalsOf(post('claim_or_tge', []), context('', answered));
    expect(unnamed).toMatchObject([{ projectId: 'card-var', project: { name: 'Variational', status: null } }]);
    const two = proposalsOf(
      post('new_airdrop', [project('Alpha'), project('Bravo')]),
      context('Alpha Bravo', answered),
    );
    expect(two.map((d) => d.projectId)).toEqual([null, null]);
  });

  it('keeps only the links the post really has, and not what the project is to the reader', () => {
    const text = 'Join Xenon here https://app.example/ref?code=1 now';
    const [draft] = proposalsOf(
      post('new_airdrop', [project('Xenon', { links: ['https://app.example/ref?code=1', 'https://phish.example'] })]),
      context(text),
    );
    expect(draft?.project.links).toEqual(['https://app.example/ref?code=1']);
    expect(draft?.project).not.toHaveProperty('role');
  });

  it('never gives a card the news of a post that does not name it (a known name the model reused)', () => {
    const text = 'EXTENDED - we have the tokenomics: 1 billion supply, 30% to the airdrop';
    expect(proposalsOf(post('airdrop_update', [project('Imperial', { role: 'news' })]), context(text))).toEqual([]);
  });

  it('makes a card only for something to do: news and what is not an airdrop are left out', () => {
    const text = 'Extended TGE on Nov 30. EtherFi cashback 20% with the card.';
    const extraction = post('claim_or_tge', [
      project('Extended', { role: 'news' }),
      project('EtherFi', { role: 'not_an_airdrop' }),
    ]);
    expect(proposalsOf(extraction, context(text))).toEqual([]);
    const forCard = post('airdrop_update', [project('Imperial', { role: 'not_an_airdrop' })]);
    expect(proposalsOf(forCard, context('Imperial refund for the hack'))).toEqual([]);
  });

  it('lets a roundup bring news to the cards, never make one', () => {
    const text = 'Season endings: Variational, Saturn, RE and Extended in December.';
    const extraction = post('claim_or_tge', [
      project('Variational'),
      project('Saturn'),
      project('RE'),
      project('Extended'),
    ]);
    expect(targets(extraction, context(text))).toEqual([['Variational', 'card-var']]);
  });

  it('leaves a claim long past on a project with no card to history', () => {
    const old = { postedAt: new Date(NOW.getTime() - STALE_EVENT_MS - 1) };
    const claim = post('claim_or_tge', [project('GRVT', { status: 'claim' })]);
    expect(proposalsOf(claim, context('GRVT claim is open', old))).toEqual([]);
    expect(targets(claim, context('GRVT claim is open'))).toEqual([['GRVT', null]]);
    const farming = post('new_airdrop', [project('TxFlow')]);
    expect(targets(farming, context('TxFlow points campaign', old))).toEqual([['TxFlow', null]]);
  });

  it('gives a candidate of the radar a signal from any post naming it, a roundup or news too (A8c)', () => {
    const candidates = [{ id: 'cand-saturn', name: 'Saturn', links: [] }];
    const text = 'Season endings: Variational, Saturn, RE and Extended in December.';
    const roundup = post('claim_or_tge', [
      project('Variational'),
      project('Saturn Finance', { role: 'news', status: 'claim' }),
      project('RE'),
      project('Extended'),
    ]);
    expect(proposalsOf(roundup, context(text, { candidates })).map((d) => [d.projectId, d.candidateId])).toEqual([
      ['card-var', null],
      [null, 'cand-saturn'],
    ]);
    const fresh = proposalsOf(post('new_airdrop', [project('TxFlow')]), context('TxFlow points', { candidates }));
    expect(fresh).toMatchObject([{ projectId: null, candidateId: null, project: { name: 'TxFlow' } }]);
  });
});

describe('namedIn', () => {
  it('finds a long name anywhere and a short one only as words', () => {
    expect(namedIn('Variational has opened the terms', project('Variational'))).toBe(true);
    expect(namedIn('vediamo TrueNorth oggi', project('True North'))).toBe(true);
    expect(namedIn('the rewards are here', project('RE'))).toBe(false);
    expect(namedIn('RE - season two news', project('RE'))).toBe(true);
    expect(namedIn('$VAR is coming', project('Variational', { ticker: 'VAR' }))).toBe(true);
  });

  it('accepts the site of a link of its own and the name of the card it matched', () => {
    const link = 'https://app.variational.io';
    expect(namedIn(`Go to ${link}`, project('Variational Omni', { links: [link] }))).toBe(true);
    expect(namedIn('Variational is live', project('Variational Omni'), CARDS[1] ?? null)).toBe(true);
  });
});
