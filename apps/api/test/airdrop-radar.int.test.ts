import type {
  AirdropCandidateResponse,
  AirdropCandidatesResponse,
  AirdropCandidateSummary,
  AirdropCardBody,
  AirdropProposalsResponse,
  AirdropSavedResponse,
  CreateInviteResponse,
} from '@defigents/api-contract';
import { recordAirdropPosts, saveAirdropReading } from '@defigents/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AirdropRadarRepository } from '../src/airdrops/airdrop-radar-repository.ts';
import {
  acceptInvite,
  errorCode,
  setupAccount,
  startApp,
  type Account,
  type TestApp,
  type TestClient,
} from './support/harness.ts';

const SOURCE = 'telegram:radartest';
const POSTED_AT = new Date('2026-11-20T10:00:00Z');

let t: TestApp;
/** The platform's own account: the only one with a radar. */
let alice: Account;
let bob: TestClient;

const project = (name: string, why = '') => ({
  name,
  ticker: null,
  category: 'perp_dex',
  chains: [],
  status: 'farming',
  raisedUsd: null,
  backers: [],
  cost: null,
  tasks: ['Trade'],
  deadlines: [],
  links: [],
  why,
});

/** A channel post read by the model, about a new candidate or one already there. */
async function channelPost(
  id: number,
  name: string,
  candidateId: string | null = null,
  postedAt: Date = POSTED_AT,
): Promise<void> {
  const db = t.database.db;
  const url = `https://t.me/x/${String(id)}`;
  await recordAirdropPosts(db, SOURCE, [
    { id, postedAt, text: `Post ${String(id)} about ${name}`, url, replyTo: null },
  ]);
  await saveAirdropReading(db, SOURCE, id, {
    kind: 'new_airdrop',
    summary: `Summary ${String(id)}`,
    proposals: [{ projectId: null, candidateId, name, project: project(name, `Why ${String(id)}`) }],
  });
}

async function radar(): Promise<AirdropCandidatesResponse> {
  const response = await alice.client.get('/api/operator/airdrop-candidates');
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as AirdropCandidatesResponse;
}

async function candidateNamed(name: string): Promise<AirdropCandidateSummary> {
  const found = (await radar()).candidates.find((c) => c.name === name);
  if (!found) throw new Error(`no candidate ${name}`);
  return found;
}

async function opened(id: string): Promise<AirdropCandidateResponse> {
  const response = await alice.client.get(`/api/operator/airdrop-candidates/${id}`);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as AirdropCandidateResponse;
}

const card = (name: string): AirdropCardBody => ({
  name,
  ticker: null,
  category: 'perp_dex',
  status: 'farming',
  chains: [],
  raisedUsd: null,
  backers: [],
  cost: null,
  why: 'A card.',
  links: [],
  deadlines: [],
  sourceUrl: null,
  defillama: null,
  coingecko: null,
  contracts: [],
  venue: null,
  tasks: [],
});

async function newCard(name: string): Promise<string> {
  const response = await alice.client.post('/api/operator/airdrops', card(name));
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return (response.body as AirdropSavedResponse).id;
}

beforeAll(async () => {
  t = await startApp();
  alice = await setupAccount(t.app, 'Alice radar');
  const invite = await alice.client.post('/api/invites', { note: 'Bob' });
  bob = (await acceptInvite(t.app, (invite.body as CreateInviteResponse).url, 'Bob radar')).client;
});

afterAll(async () => {
  await t.close();
});

describe('airdrop radar (A8c)', () => {
  it('is the platform account only', async () => {
    await channelPost(1, 'Radar Alpha');
    const { id } = await candidateNamed('Radar Alpha');
    expect(errorCode(await bob.get('/api/operator/airdrop-candidates'))).toBe('NOT_FOUND');
    expect(errorCode(await bob.get(`/api/operator/airdrop-candidates/${id}`))).toBe('NOT_FOUND');
    expect(errorCode(await bob.patch(`/api/operator/airdrop-candidates/${id}`, { state: 'ignored' }))).toBe(
      'NOT_FOUND',
    );
    expect((await candidateNamed('Radar Alpha')).state).toBe('new');
  });

  it('gathers the posts about a candidate, what the newest says first', async () => {
    const { id } = await candidateNamed('Radar Alpha');
    await channelPost(2, 'Radar Alpha', id, new Date(POSTED_AT.getTime() + 86_400_000));
    const summary = await candidateNamed('Radar Alpha');
    expect(summary).toMatchObject({
      state: 'new',
      note: '',
      projectId: null,
      posts: 2,
      firstPostedAt: POSTED_AT.toISOString(),
      summary: 'Summary 2',
      kind: 'new_airdrop',
      status: 'farming',
      category: 'perp_dex',
      why: 'Why 2',
      pasted: false,
    });
    const read = await opened(id);
    expect(read.signals.map((s) => [s.summary, s.postText, s.postUrl])).toEqual([
      ['Summary 2', 'Post 2 about Radar Alpha', 'https://t.me/x/2'],
      ['Summary 1', 'Post 1 about Radar Alpha', 'https://t.me/x/1'],
    ]);
  });

  it('keeps the decision and the note, and counts the posts that came after', async () => {
    const { id } = await candidateNamed('Radar Alpha');
    const response = await alice.client.patch(`/api/operator/airdrop-candidates/${id}`, {
      state: 'watch',
      note: '  Wait for season 2  ',
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(await candidateNamed('Radar Alpha')).toMatchObject({
      state: 'watch',
      note: 'Wait for season 2',
      newPosts: 0,
    });
    await channelPost(3, 'Radar Alpha', id, new Date(Date.now() + 60_000));
    expect(await candidateNamed('Radar Alpha')).toMatchObject({ state: 'watch', posts: 3, newPosts: 1 });
    expect(errorCode(await alice.client.patch(`/api/operator/airdrop-candidates/${id}`, {}))).toBe('INVALID_INPUT');
    expect(errorCode(await alice.client.patch(`/api/operator/airdrop-candidates/${id}`, { state: 'card' }))).toBe(
      'INVALID_INPUT',
    );
  });

  it('merges a duplicate into another candidate, its posts and note with it', async () => {
    await channelPost(10, 'RadarFlow');
    await channelPost(11, 'Radar Flowx');
    const main = await candidateNamed('RadarFlow');
    const duplicate = await candidateNamed('Radar Flowx');
    expect(duplicate.similarTo).toBe('RadarFlow');
    await alice.client.patch(`/api/operator/airdrop-candidates/${duplicate.id}`, { note: 'Same as RadarFlow' });
    const read = await opened(duplicate.id);
    expect(read.targets[0]).toEqual({ kind: 'candidate', id: main.id, name: 'RadarFlow', similar: true });
    const merged = await alice.client.post(`/api/operator/airdrop-candidates/${duplicate.id}/merge`, {
      into: 'candidate',
      id: main.id,
    });
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    expect((await radar()).candidates.some((c) => c.id === duplicate.id)).toBe(false);
    expect(await candidateNamed('RadarFlow')).toMatchObject({ posts: 2, note: 'Same as RadarFlow' });
    expect(
      errorCode(
        await alice.client.post(`/api/operator/airdrop-candidates/${main.id}/merge`, {
          into: 'candidate',
          id: main.id,
        }),
      ),
    ).toBe('NOT_FOUND');
  });

  it('merges a candidate into a card: its posts become news to review', async () => {
    const cardId = await newCard('Radar Card');
    await channelPost(20, 'Radar Card Exchange');
    const { id } = await candidateNamed('Radar Card Exchange');
    expect((await opened(id)).targets.find((target) => target.id === cardId)).toMatchObject({
      kind: 'card',
      similar: true,
    });
    const merged = await alice.client.post(`/api/operator/airdrop-candidates/${id}/merge`, {
      into: 'card',
      id: cardId,
    });
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    const inbox = (await alice.client.get('/api/operator/airdrop-proposals')).body as AirdropProposalsResponse;
    const news = inbox.groups.find((g) => g.projectId === cardId);
    expect(news).toMatchObject({ name: 'Radar Card', posts: 1 });
    await alice.client.post(`/api/operator/airdrop-proposals/${news?.id ?? ''}/dismiss`, { ids: [news?.id] });
  });

  it('closes a candidate on the card written from it, its posts approved into the card', async () => {
    await channelPost(30, 'Radar Omega');
    const { id } = await candidateNamed('Radar Omega');
    const cardId = await newCard('Radar Omega');
    const repository = new AirdropRadarRepository(t.database.db);
    expect(await repository.toCard((await bob.me()).user.id, id, cardId)).toBe(false);
    expect(await repository.toCard(alice.me.user.id, id, cardId)).toBe(true);
    expect(await candidateNamed('Radar Omega')).toMatchObject({ state: 'card', projectId: cardId });
    expect(errorCode(await alice.client.patch(`/api/operator/airdrop-candidates/${id}`, { state: 'new' }))).toBe(
      'NOT_FOUND',
    );
    const inbox = (await alice.client.get('/api/operator/airdrop-proposals')).body as AirdropProposalsResponse;
    expect(inbox.groups.some((g) => g.projectId === cardId)).toBe(false);
  });
});
