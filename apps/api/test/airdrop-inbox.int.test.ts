import type {
  AirdropApproveBody,
  AirdropCardBody,
  AirdropCardResponse,
  AirdropProposalGroupResponse,
  AirdropProposalsResponse,
  AirdropSavedResponse,
  CreateInviteResponse,
} from '@defigents/api-contract';
import { createDatabase, recordAirdropPosts, saveAirdropReading, schema } from '@defigents/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  acceptInvite,
  errorCode,
  setupAccount,
  startApp,
  type Account,
  type TestApp,
  type TestClient,
} from './support/harness.ts';

const SOURCE = 'telegram:inboxtest';
const POSTED_AT = new Date('2026-11-20T10:00:00Z');

let t: TestApp;
/** The platform's own account: the only one with an inbox. */
let alice: Account;
let aliceTenant: string;
let bob: TestClient;
let kickoffs = 0;

const project = (name: string) => ({
  name,
  ticker: null,
  category: 'perp_dex',
  chains: ['Arbitrum'],
  status: 'farming',
  raisedUsd: '5000000',
  backers: ['Some Fund'],
  cost: 'low',
  tasks: ['Trade weekly'],
  deadlines: [],
  links: ['https://example.com/inbox'],
  why: 'New perp DEX with points.',
});

/**
 * The new-card proposals of a post as they were before the radar (A8c): with no candidate. The worker
 * adopts such proposals into candidates; until then the inbox reviews them as before.
 */
async function beforeTheRadar(postId: number): Promise<void> {
  const owner = createDatabase({ connectionString: inject('ownerUrl'), maxConnections: 1, applicationName: 'test' });
  try {
    await owner.db.execute(
      sql`DELETE FROM airdrop_candidates WHERE id IN
            (SELECT candidate_id FROM airdrop_proposals WHERE source = ${SOURCE} AND post_id = ${postId})`,
    );
  } finally {
    await owner.close();
  }
}

/** A channel post read by the model, as the worker stores it. */
async function channelPost(id: number, names: readonly string[], projectId: string | null = null): Promise<void> {
  const db = t.database.db;
  await recordAirdropPosts(db, SOURCE, [
    {
      id,
      postedAt: POSTED_AT,
      text: `Post ${String(id)} https://example.com/inbox`,
      url: `https://t.me/x/${String(id)}`,
      replyTo: null,
    },
  ]);
  await saveAirdropReading(db, SOURCE, id, {
    kind: 'new_airdrop',
    summary: `Summary ${String(id)}`,
    proposals: names.map((name) => ({ projectId, candidateId: null, name, project: project(name) })),
  });
  if (projectId === null) await beforeTheRadar(id);
}

async function inbox(client: TestClient = alice.client): Promise<AirdropProposalsResponse> {
  const response = await client.get('/api/operator/airdrop-proposals');
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  const body = response.body as AirdropProposalsResponse;
  // The radar's tests share the database and leave news on their own cards (see airdrop-radar).
  return { ...body, groups: body.groups.filter((g) => !g.name.startsWith('Radar')) };
}

function idOf(list: AirdropProposalsResponse, name: string): string {
  const found = list.groups.find((g) => g.name === name);
  if (!found) throw new Error(`no proposal for ${name}`);
  return found.id;
}

async function group(id: string): Promise<AirdropProposalGroupResponse> {
  const response = await alice.client.get(`/api/operator/airdrop-proposals/${id}`);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as AirdropProposalGroupResponse;
}

const card = (name: string): AirdropCardBody => ({
  name,
  ticker: null,
  category: 'perp_dex',
  status: 'farming',
  chains: ['Arbitrum'],
  raisedUsd: '5000000',
  backers: ['Some Fund'],
  cost: 'low',
  why: 'New perp DEX with points.',
  links: [{ label: 'App', url: 'https://example.com/inbox' }],
  deadlines: [],
  sourceUrl: 'https://t.me/x/1',
  defillama: null,
  coingecko: null,
  contracts: [],
  venue: null,
  tasks: [{ title: 'Trade weekly', url: null, repeat: 'weekly' }],
});

beforeAll(async () => {
  t = await startApp(
    {},
    {
      airdropReadKickoff: () => {
        kickoffs++;
        return Promise.resolve();
      },
    },
  );
  alice = await setupAccount(t.app, 'Alice inbox');
  aliceTenant = alice.me.tenants[0]?.id ?? '';
  const invite = await alice.client.post('/api/invites', { note: 'Bob' });
  const accepted = await acceptInvite(t.app, (invite.body as CreateInviteResponse).url, 'Bob inbox');
  bob = accepted.client;
});

afterAll(async () => {
  await t.close();
});

describe('airdrop inbox (A2)', () => {
  it('is the platform account only', async () => {
    await channelPost(1, ['Inbox Perp']);
    expect(errorCode(await bob.get('/api/operator/airdrop-proposals'))).toBe('NOT_FOUND');
    const list = await inbox();
    const id = idOf(list, 'Inbox Perp');
    expect(errorCode(await bob.get(`/api/operator/airdrop-proposals/${id}`))).toBe('NOT_FOUND');
    expect(errorCode(await bob.post(`/api/operator/airdrop-proposals/${id}/dismiss`, { ids: [id] }))).toBe('NOT_FOUND');
    expect(errorCode(await bob.post('/api/operator/airdrop-posts', { text: 'hi', url: null }))).toBe('NOT_FOUND');
  });

  it('groups the posts about one new project, with their posts', async () => {
    await channelPost(2, ['INBOX PERP Protocol']);
    const list = await inbox();
    expect(list.groups).toEqual([
      expect.objectContaining({
        name: 'Inbox Perp',
        projectId: null,
        posts: 2,
        summary: 'Summary 2',
        status: 'farming',
        pasted: false,
      }),
    ]);
    const read = await group(idOf(list, 'Inbox Perp'));
    expect(read.proposals).toHaveLength(2);
    expect(read.proposals[0]).toMatchObject({
      kind: 'new_airdrop',
      summary: 'Summary 1',
      postedAt: POSTED_AT.toISOString(),
      source: SOURCE,
      postText: 'Post 1 https://example.com/inbox',
      postUrl: 'https://t.me/x/1',
      project: project('Inbox Perp'),
    });
    // Any of its proposals opens the group.
    expect((await group(read.proposals[1]?.id ?? '')).id).toBe(read.id);
  });

  it('approves a new card from the group, a timeline line per post', async () => {
    const read = await group(idOf(await inbox(), 'Inbox Perp'));
    const [first, second] = read.proposals.map((p) => p.id);
    const body: AirdropApproveBody = {
      projectId: null,
      card: card('Inbox Perp'),
      proposals: [
        { id: first ?? '', update: 'Listed: new perp DEX.' },
        { id: second ?? '', update: null },
      ],
    };
    expect(
      errorCode(await alice.client.post(`/api/operator/airdrop-proposals/${crypto.randomUUID()}/approve`, body)),
    ).toBe('NOT_FOUND');
    const response = await alice.client.post(`/api/operator/airdrop-proposals/${read.id}/approve`, body);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const { id } = response.body as AirdropSavedResponse;
    const view = (await alice.client.get(`/api/tenants/${aliceTenant}/airdrops/${id}`)).body as AirdropCardResponse;
    expect(view.name).toBe('Inbox Perp');
    expect(view.updates).toEqual([
      expect.objectContaining({
        text: 'Listed: new perp DEX.',
        postedAt: POSTED_AT.toISOString(),
        sourceUrl: 'https://t.me/x/1',
      }),
    ]);
    expect((await inbox()).groups).toEqual([]);
    expect(errorCode(await alice.client.post(`/api/operator/airdrop-proposals/${read.id}/approve`, body))).toBe(
      'NOT_FOUND',
    );
  });

  it('matches a later proposal to the card made since, by name', async () => {
    await channelPost(3, ['inbox perp']);
    const [only] = (await inbox()).groups;
    expect(only).toMatchObject({ name: 'Inbox Perp', projectName: 'Inbox Perp', posts: 1 });
    expect(only?.projectId).not.toBeNull();
  });

  it('updates the existing card, and keeps nothing when the card name is taken', async () => {
    const update = (await inbox()).groups.find((g) => g.projectName === 'Inbox Perp');
    const projectId = update?.projectId ?? null;
    await channelPost(4, ['Other Perp']);
    const other = idOf(await inbox(), 'Other Perp');
    const taken = await alice.client.post(`/api/operator/airdrop-proposals/${other}/approve`, {
      projectId: null,
      card: card('Inbox Perp'),
      proposals: [{ id: other, update: 'Should not stay.' }],
    });
    expect(errorCode(taken)).toBe('AIRDROP_EXISTS');
    expect((await inbox()).groups.map((g) => g.id)).toContain(other);

    const response = await alice.client.post(`/api/operator/airdrop-proposals/${update?.id ?? ''}/approve`, {
      projectId,
      card: { ...card('Inbox Perp'), status: 'snapshot' },
      proposals: [{ id: update?.id ?? '', update: null }],
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect((response.body as AirdropSavedResponse).id).toBe(projectId);
    const view = (await alice.client.get(`/api/tenants/${aliceTenant}/airdrops/${projectId ?? ''}`))
      .body as AirdropCardResponse;
    expect(view.status).toBe('snapshot');
    expect(view.updates).toHaveLength(1);
  });

  it('dismisses a group once, all or nothing', async () => {
    const id = idOf(await inbox(), 'Other Perp');
    const dismiss = (ids: string[]) => alice.client.post(`/api/operator/airdrop-proposals/${id}/dismiss`, { ids });
    expect(errorCode(await dismiss([id, crypto.randomUUID()]))).toBe('NOT_FOUND');
    expect((await inbox()).groups.map((g) => g.id)).toContain(id);
    expect((await dismiss([id])).status).toBe(200);
    expect(errorCode(await dismiss([id]))).toBe('NOT_FOUND');
    expect((await inbox()).groups).toEqual([]);
  });

  it('hints at the card a new group may be about, without matching it', async () => {
    await channelPost(5, ['Inbox']);
    const list = await inbox();
    expect(list.groups).toEqual([expect.objectContaining({ name: 'Inbox', projectId: null, similarTo: 'Inbox Perp' })]);
    const id = idOf(list, 'Inbox');
    const read = await group(id);
    expect(read.similarCards.map((c) => c.name)).toEqual(['Inbox Perp']);
    expect((await alice.client.post(`/api/operator/airdrop-proposals/${id}/dismiss`, { ids: [id] })).status).toBe(200);
  });

  it('stores a pasted post for the model and asks the worker to read it', async () => {
    const before = (await inbox()).pendingPosts;
    const response = await alice.client.post('/api/operator/airdrop-posts', {
      text: 'Found on X: Example Chain testnet, points for bridging.',
      url: 'https://x.com/example/status/1',
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect((await inbox()).pendingPosts).toBe(before + 1);
    expect(kickoffs).toBe(1);
    const [row] = await t.database.db
      .select({ source: schema.airdropPosts.source, state: schema.airdropPosts.state })
      .from(schema.airdropPosts)
      .where(eq(schema.airdropPosts.url, 'https://x.com/example/status/1'));
    expect(row).toEqual({ source: 'manual', state: 'pending' });
    expect(
      errorCode(await alice.client.post('/api/operator/airdrop-posts', { text: 'x', url: 'http://example.com' })),
    ).toBe('INVALID_INPUT');
  });
});
